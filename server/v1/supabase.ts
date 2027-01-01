/**
 * Supabase по REST только с anon-ключом и JWT пользователя: доступ ограничивает RLS.
 * service_role здесь не используется и намеренно отклоняется. Тела, токены и пароли не логируются.
 */
import { loginToAuthIdentifier } from "../../src/lib/auth/identifier.js";
import { defaultAvatarIdFor, normalizeAvatarId } from "../../src/lib/avatars.js";
import { ApiError, createMemo, unauthorized, upstream } from "./http.js";
import type { Platform } from "./types.js";

export interface SupabaseConfig {
  url: string;
  key: string;
}

function isServiceKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;
  try {
    const payload = key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return (JSON.parse(atob(payload)) as { role?: string }).role === "service_role";
  } catch {
    return false;
  }
}

export function supabaseConfig(platform: Platform): SupabaseConfig {
  const url = (platform.env.SUPABASE_URL || platform.env.VITE_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const key = (platform.env.SUPABASE_ANON_KEY || platform.env.VITE_SUPABASE_ANON_KEY || "").trim();
  if (!url || !key || isServiceKey(key)) {
    throw new ApiError(502, "not_configured", "На сервере не настроены SUPABASE_URL и SUPABASE_ANON_KEY (anon, не service_role)");
  }
  return { url, key };
}

interface SbUser {
  id: string;
  email?: string;
  user_metadata?: { login?: string; display_name?: string; avatar?: string };
}

export interface ApiUser {
  id: string;
  login: string;
  display_name: string;
  avatar: string;
}

export function toApiUser(user: SbUser): ApiUser {
  const email = user.email ?? "";
  const login = user.user_metadata?.login?.trim() || email.replace(/@login\.pocketradio\.app$/i, "");
  return {
    id: user.id,
    login,
    display_name: user.user_metadata?.display_name || login.split("@")[0] || "Пользователь",
    avatar: normalizeAvatarId(user.user_metadata?.avatar) ?? defaultAvatarIdFor(login),
  };
}

async function authToken(config: SupabaseConfig, grant: "password" | "refresh_token", body: Record<string, string>) {
  const res = await upstream(`${config.url}/auth/v1/token?grant_type=${grant}`, {
    method: "POST",
    headers: { apikey: config.key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 429) throw new ApiError(429, "rate_limited", "Слишком много попыток входа, подождите", 60);
  if (res.status >= 500) throw new ApiError(502, "upstream_error", "Сервер аккаунтов недоступен");
  if (!res.ok) {
    throw unauthorized(grant === "password" ? "Неверный логин или пароль" : "refresh_token недействителен — войдите заново");
  }
  const data = (await res.json()) as { access_token: string; refresh_token: string; expires_in?: number; expires_at?: number; user: SbUser };
  const expiresIn = Number(data.expires_in) || 3600;
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    token_type: "bearer" as const,
    expires_in: expiresIn,
    expires_at: Number(data.expires_at) || Math.floor(Date.now() / 1000) + expiresIn,
    user: toApiUser(data.user),
  };
}

export const signIn = (config: SupabaseConfig, login: string, password: string) =>
  authToken(config, "password", { email: loginToAuthIdentifier(login), password });

export const refreshSession = (config: SupabaseConfig, refreshToken: string) =>
  authToken(config, "refresh_token", { refresh_token: refreshToken });

const userMemo = createMemo<ApiUser>(60_000, 500);

async function fetchUser(config: SupabaseConfig, token: string): Promise<ApiUser> {
  const res = await upstream(`${config.url}/auth/v1/user`, { headers: { apikey: config.key, Authorization: `Bearer ${token}` } });
  if (res.status >= 500) throw new ApiError(502, "upstream_error", "Сервер аккаунтов недоступен");
  if (res.status === 429) throw new ApiError(429, "rate_limited", "Сервер аккаунтов ограничил частоту запросов", 30);
  if (!res.ok) throw unauthorized("access_token недействителен или истёк");
  return toApiUser((await res.json()) as SbUser);
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Проверка токена. cached=true — для каталога (данные не пользовательские), минута памяти по хешу. */
export async function verifyToken(config: SupabaseConfig, token: string, cached = false): Promise<ApiUser> {
  if (!cached) return fetchUser(config, token);
  return userMemo(await sha256(token), () => fetchUser(config, token));
}

const PAGE = 1000; // предел строк PostgREST по умолчанию
const MAX_ROWS = 20_000;

/** SELECT под JWT пользователя с постраничной выборкой. */
export async function select<T>(config: SupabaseConfig, token: string, table: string, query: Record<string, string>): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; offset < MAX_ROWS; ) {
    const params = new URLSearchParams({ ...query, limit: String(PAGE), offset: String(offset) });
    const res = await upstream(`${config.url}/rest/v1/${table}?${params}`, {
      headers: { apikey: config.key, Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (res.status === 401 || res.status === 403) throw unauthorized("access_token недействителен или истёк");
    if (!res.ok) throw new ApiError(502, "upstream_error", "Не удалось прочитать данные аккаунта");
    const page = (await res.json()) as T[];
    if (!page.length) break;
    rows.push(...page);
    offset += page.length;
    // Проект может ограничивать страницу меньше PAGE: останавливаемся только на заведомо неполной.
    if (page.length < 100) break;
  }
  return rows;
}
