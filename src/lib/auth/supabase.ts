import { STOCK_AVATARS, defaultAvatarIdFor, normalizeAvatarId } from "../avatars";
import { generateRecoveryCode, normalizeRecovery } from "./crypto";
import { AuthError, type AuthProvider, type AuthUser } from "./types";
import { validateLogin, validatePassword } from "./validation";
import { safeStorage } from "../safeStorage";

/**
 * Supabase Auth через открытый REST (GoTrue), без SDK.
 *
 * Авторизация работает строго по схеме «Логин + Пароль» без писем:
 * - новые логины без `@` прозрачно маппятся во внутренний технический идентификатор GoTrue
 *   `<slug>@login.pocketradio.app`, а исходный логин сохраняется в `user_metadata.login` и `public.profiles.login`;
 * - пользователи, ранее зарегистрированные по почте (`name@domain.com`), входят по этой же строке как по логину.
 */

/**
 * Примечание: Продакшен-ключи НЕ хранятся в репозитории.
 * Для облачной авторизации задайте VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY
 * в .env.local (или в окружении сборки). Без них supabaseConfigured = false.
 */
const DEFAULT_URL = "";
const DEFAULT_ANON = "";

const SYNTHETIC_DOMAIN = "login.pocketradio.app";

const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? "";
const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? "";
const hasOverrides = !!(envUrl || envKey);
const URL_ = (hasOverrides ? envUrl : DEFAULT_URL).replace(/\/+$/, "");
const KEY_ = hasOverrides ? envKey : DEFAULT_ANON;

function validEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    const isHttps = url.protocol === "https:";
    const isLocalHttp = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    return !!url.hostname && (isHttps || isLocalHttp);
  } catch {
    return false;
  }
}

const hasPlaceholder = (value: string) => /(?:xxxx|your[-_ ]?(?:project|url|key)|eyJ\.\.\.)/i.test(value);
export const supabaseConfigured =
  validEndpoint(URL_) && KEY_.length > 20 && !hasPlaceholder(URL_) && !hasPlaceholder(KEY_);
export const supabaseConfig = { url: URL_, key: KEY_ };

/**
 * Преобразует пользовательский логин во внутренний GoTrue-идентификатор.
 * Если в логине уже есть `@` (старый аккаунт, зарегистрированный по почте), используется как есть.
 */
export function loginToAuthIdentifier(rawLogin: string): string {
  const clean = rawLogin.trim().toLowerCase();
  if (clean.includes("@")) return clean;
  if (/^[a-z0-9](?:[a-z0-9._+-]*[a-z0-9])?$/.test(clean) && !clean.includes("..") && !clean.startsWith("u-")) {
    return `${clean}@${SYNTHETIC_DOMAIN}`;
  }
  const bytes = new TextEncoder().encode(clean);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `u-${hex}@${SYNTHETIC_DOMAIN}`;
}

function decodeSyntheticLocalPart(localPart: string): string {
  if (localPart.startsWith("u-") && /^[0-9a-f]+$/.test(localPart.slice(2)) && localPart.length % 2 === 0) {
    try {
      const hex = localPart.slice(2);
      const bytes = new Uint8Array(hex.length / 2);
      for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      }
      return new TextDecoder().decode(bytes);
    } catch {
      return localPart;
    }
  }
  return localPart;
}

interface SbUser {
  id: string;
  email?: string;
  created_at?: string;
  last_sign_in_at?: string;
  user_metadata?: { login?: string; display_name?: string; avatar?: string; hue?: number };
}
interface SbSession {
  access_token: string;
  refresh_token: string;
  /** секунды Unix */
  expires_at: number;
  user: SbUser;
}

const SKEY = "pr.sb";

function load(): SbSession | null {
  try {
    const raw = safeStorage.getItem(SKEY) ?? safeStorage.getSession(SKEY);
    return raw ? (JSON.parse(raw) as SbSession) : null;
  } catch {
    return null;
  }
}
function save(s: SbSession | null, remember = true) {
  safeStorage.removeItem(SKEY);
  safeStorage.removeSession(SKEY);
  if (!s) return;
  if (remember) safeStorage.setItem(SKEY, JSON.stringify(s));
  else safeStorage.setSession(SKEY, JSON.stringify(s));
}

function mapError(status: number, data: unknown): AuthError {
  const d = (data ?? {}) as { msg?: string; message?: string; error?: string; error_description?: string; error_code?: string };
  const raw = d.msg || d.error_description || d.message || d.error || "";
  const code = d.error_code || "";
  if (/invalid login credentials|invalid recovery/i.test(raw)) return new AuthError("credentials", "Неверный логин или пароль");
  if (/invalid_recovery_code/i.test(raw)) return new AuthError("credentials", "Неверный логин или код восстановления");
  if (/invalid_grant|invalid refresh token|refresh_token_not_found|session_not_found/i.test(raw) || code === "refresh_token_not_found" || code === "session_not_found") {
    return new AuthError("credentials", "Сессия недействительна. Войдите снова");
  }
  if (/email not confirmed/i.test(raw) || code === "email_not_confirmed") {
    return new AuthError("unsupported", "Для входа без почты выполните обновлённый SQL из supabase/schema.sql");
  }
  if (/already registered|already been registered/i.test(raw) || code === "user_already_exists") {
    return new AuthError("exists", "Этот логин уже занят");
  }
  if (/password should be|weak_password/i.test(raw) || code === "weak_password") {
    return new AuthError("validation", "Пароль не прошёл проверку сервера: сделайте его длиннее и сложнее");
  }
  if (status === 429 || /rate limit/i.test(raw)) {
    return new AuthError("locked", "Слишком много запросов. Подождите немного и повторите");
  }
  // Отсутствующая функция БД (миграция не применена) или её отключение — сырой PostgREST не показываем
  if (status === 404 || code === "PGRST202" || /could not find the function/i.test(raw)) {
    return new AuthError("unsupported", "Сервис восстановления временно недоступен, попробуйте позже");
  }
  if (status >= 500) {
    return new AuthError("unknown", "Сервер аккаунтов недоступен, попробуйте позже");
  }
  if (/invalid api key|invalid_api_key/i.test(raw) || code === "invalid_api_key") {
    return new AuthError("unsupported", "Сборка сайта содержит устаревший ключ сервера аккаунтов — нужен новый деплой после обновления переменных");
  }
  if (status === 401 || status === 403) return new AuthError("credentials", "Сессия недействительна. Войдите снова");
  if (raw) return new AuthError("unknown", "Сервер аккаунтов ответил ошибкой, попробуйте позже");
  return new AuthError("unknown", `Ошибка сервера (${status})`);
}

async function call<T>(path: string, o: { method?: string; body?: unknown; token?: string; timeout?: number } = {}): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeout ?? 15_000);
  let res: Response;
  try {
    res = await fetch(`${URL_}${path}`, {
      method: o.method ?? "GET",
      headers: { apikey: KEY_, "Content-Type": "application/json", ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}) },
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      signal: ctl.signal,
    });
  } catch {
    throw new AuthError("network", "Нет соединения с сервером аккаунтов");
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* не JSON */
  }
  if (!res.ok) throw mapError(res.status, data);
  return data as T;
}

function normalizeSession(raw: Record<string, unknown>): SbSession {
  const expiresIn = Number(raw.expires_in) || 3600;
  return {
    access_token: String(raw.access_token),
    refresh_token: String(raw.refresh_token),
    expires_at: Number(raw.expires_at) || Math.floor(Date.now() / 1000) + expiresIn,
    user: raw.user as SbUser,
  };
}

function extractUserLogin(u: SbUser): string {
  const metaLogin = u.user_metadata?.login?.trim();
  if (metaLogin) return metaLogin;
  const em = (u.email ?? "").trim();
  const suffix = `@${SYNTHETIC_DOMAIN}`;
  if (em.toLowerCase().endsWith(suffix)) {
    return decodeSyntheticLocalPart(em.slice(0, -suffix.length));
  }
  return em;
}

const toUser = (u: SbUser): AuthUser => {
  const login = extractUserLogin(u);
  const fallbackName = login.includes("@") ? login.split("@")[0] : login;
  return {
    id: u.id,
    login,
    displayName: u.user_metadata?.display_name || fallbackName || "Пользователь",
    avatar: normalizeAvatarId(u.user_metadata?.avatar) ?? defaultAvatarIdFor(login),
    hue: typeof u.user_metadata?.hue === "number" ? u.user_metadata.hue : 20,
    createdAt: u.created_at ? Date.parse(u.created_at) : Date.now(),
    lastLoginAt: u.last_sign_in_at ? Date.parse(u.last_sign_in_at) : undefined,
    provider: "supabase",
  };
};

let refreshInFlight: Promise<SbSession> | null = null;
let refreshTokenInFlight: string | null = null;
let sessionGen = 0;

function rememberSession(): boolean {
  try {
    return safeStorage.getItem(SKEY) !== null || safeStorage.getSession(SKEY) === null;
  } catch {
    return true;
  }
}

async function refresh(s: SbSession): Promise<SbSession> {
  if (refreshInFlight && refreshTokenInFlight === s.refresh_token) return refreshInFlight;
  const gen = sessionGen;
  const p = (async () => {
    const raw = await call<Record<string, unknown>>("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: s.refresh_token } });
    const next = normalizeSession(raw);
    if (gen === sessionGen && load()?.refresh_token === s.refresh_token) {
      save(next, rememberSession());
    }
    return next;
  })();
  refreshInFlight = p;
  refreshTokenInFlight = s.refresh_token;
  try {
    return await p;
  } finally {
    if (refreshInFlight === p) {
      refreshInFlight = null;
      refreshTokenInFlight = null;
    }
  }
}

/**
 * Действующий access-token (при необходимости обновляется).
 * В отличие от getAccessToken(), пробрасывает AuthError при сетевом/серверном сбое обновления,
 * чтобы cloud.ts и sync.ts не принимали временный офлайн за истёкшую сессию (401).
 */
export async function getAccessTokenStrict(): Promise<string | null> {
  const s = load();
  if (!s) return null;
  if (s.expires_at - Math.floor(Date.now() / 1000) > 60) return s.access_token;
  const gen = sessionGen;
  const next = await refresh(s);
  return gen === sessionGen ? next.access_token : null;
}

/** Принудительно обновляет access-token по refresh_token (например, при 401 после сна устройства). */
export async function forceRefreshAccessToken(): Promise<string | null> {
  const s = load();
  if (!s?.refresh_token) return null;
  const gen = sessionGen;
  const next = await refresh(s);
  return gen === sessionGen ? next.access_token : null;
}

/** Действующий access-token (при необходимости обновляется). Нужен для запросов к REST API. */
export async function getAccessToken(): Promise<string | null> {
  try {
    return await getAccessTokenStrict();
  } catch {
    return null;
  }
}
export function currentUserId(): string | null {
  return load()?.user.id ?? null;
}

/** Сохраняет код в БД; false — RPC нет (миграция не применена): код НИКОГДА не показывается, если не сохранён (аудит №26). */
async function persistCloudRecoveryCode(token: string, recoveryCode: string): Promise<boolean> {
  try {
    await call("/rest/v1/rpc/set_my_recovery_code", {
      method: "POST",
      token,
      body: { p_code: normalizeRecovery(recoveryCode) },
    });
    return true;
  } catch {
    return false;
  }
}

export const supabaseProvider: AuthProvider = {
  id: "supabase",
  label: "Облачный аккаунт (Supabase)",
  loginKind: "login",
  capabilities: { recoveryCode: true, changePassword: true, deleteAccount: true, cloudSync: true },

  async restore() {
    const s = load();
    if (!s) return null;
    try {
      const fresh = s.expires_at - Math.floor(Date.now() / 1000) > 60 ? s : await refresh(s);
      return toUser(fresh.user);
    } catch (e) {
      // без сети или при временном 5xx/rate-limit остаёмся в аккаунте по сохранённой сессии
      if (e instanceof AuthError && (e.code === "network" || e.code === "unknown" || e.code === "locked")) {
        return toUser(s.user);
      }
      save(null);
      return null;
    }
  },

  async signUp({ login, password, displayName, avatar, hue: inputHue, remember }) {
    const cleanLogin = login.trim();
    const lerr = validateLogin(cleanLogin);
    if (lerr) throw new AuthError("validation", lerr);
    const perr = validatePassword(password, cleanLogin);
    if (perr) throw new AuthError("validation", perr);

    const hue = typeof inputHue === "number" ? ((Math.round(inputHue) % 360) + 360) % 360 : Math.floor(Math.random() * 360);
    const resolvedAvatar = normalizeAvatarId(avatar) ?? defaultAvatarIdFor(cleanLogin);
    const defaultName = (displayName?.trim() || (cleanLogin.includes("@") ? cleanLogin.split("@")[0] : cleanLogin)).slice(0, 40);
    const raw = await call<Record<string, unknown>>("/auth/v1/signup", {
      method: "POST",
      body: {
        email: loginToAuthIdentifier(cleanLogin),
        password,
        data: { login: cleanLogin, display_name: defaultName, avatar: resolvedAvatar, hue },
      },
    });
    if (!raw.access_token) {
      throw new AuthError(
        "unsupported",
        "На сервере включено подтверждение почты. Выполните обновлённый SQL из supabase/schema.sql или отключите Confirm Email в Supabase."
      );
    }
    const s = normalizeSession(raw);
    save(s, remember);
    const recoveryCode = generateRecoveryCode();
    const saved = await persistCloudRecoveryCode(s.access_token, recoveryCode);
    // Код не сохранён сервером (RPC отсутствует) — не показываем его вовсе, регистрация не ломается
    return { user: toUser(s.user), recoveryCode: saved ? recoveryCode : undefined };
  },

  async signIn({ login, password, remember }) {
    const raw = await call<Record<string, unknown>>("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: { email: loginToAuthIdentifier(login), password },
    });
    const s = normalizeSession(raw);
    save(s, remember);
    return toUser(s.user);
  },

  async signOut() {
    const s = load();
    sessionGen++;
    refreshInFlight = null;
    refreshTokenInFlight = null;
    save(null);
    if (s) {
      try {
        await call("/auth/v1/logout", { method: "POST", token: s.access_token });
      } catch {
        /* локально мы уже вышли */
      }
    }
  },

  async updateProfile(_userId, patch) {
    const token = await getAccessToken();
    if (!token) throw new AuthError("credentials", "Сессия истекла. Войдите снова");
    const data: Record<string, unknown> = {};
    if (patch.displayName !== undefined) data.display_name = patch.displayName.trim().slice(0, 40);
    if (patch.avatar !== undefined) data.avatar = normalizeAvatarId(patch.avatar) ?? STOCK_AVATARS[0].id;
    if (patch.hue !== undefined) data.hue = patch.hue;
    const u = await call<SbUser>("/auth/v1/user", { method: "PUT", token, body: { data } });
    const s = load();
    if (s) save({ ...s, user: u }, rememberSession());
    return toUser(u);
  },

  async changePassword(_userId, current, next) {
    const s = load();
    if (!s?.user.email) throw new AuthError("credentials", "Сессия истекла. Войдите снова");
    const verified = await call<Record<string, unknown>>("/auth/v1/token?grant_type=password", { method: "POST", body: { email: s.user.email, password: current } });
    const fresh = normalizeSession(verified);
    save(fresh, rememberSession());
    await call("/auth/v1/user", { method: "PUT", token: fresh.access_token, body: { password: next } });
  },

  async newRecoveryCode(_userId, password) {
    const s = load();
    if (!s?.user.email) throw new AuthError("credentials", "Сессия истекла. Войдите снова");
    const verified = await call<Record<string, unknown>>("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: { email: s.user.email, password },
    });
    const fresh = normalizeSession(verified);
    save(fresh, rememberSession());
    const code = generateRecoveryCode();
    const saved = await persistCloudRecoveryCode(fresh.access_token, code);
    if (!saved) {
      throw new AuthError("unsupported", "Не удалось сохранить новый код восстановления. Код не показан — попробуйте позже");
    }
    return code;
  },

  async resetPassword({ login, recoveryCode, password }) {
    const cleanLogin = login.trim();
    const lerr = validateLogin(cleanLogin);
    if (lerr) throw new AuthError("validation", lerr);
    const perr = validatePassword(password, cleanLogin);
    if (perr) throw new AuthError("validation", perr);

    await call("/rest/v1/rpc/reset_password_with_recovery_code", {
      method: "POST",
      body: {
        p_login: cleanLogin,
        p_auth_email: loginToAuthIdentifier(cleanLogin),
        p_code: normalizeRecovery(recoveryCode),
        p_new_password: password,
      },
    });

    const raw = await call<Record<string, unknown>>("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: { email: loginToAuthIdentifier(cleanLogin), password },
    });
    const fresh = normalizeSession(raw);
    save(fresh, true);
    const nextCode = generateRecoveryCode();
    const savedNext = await persistCloudRecoveryCode(fresh.access_token, nextCode);
    if (!savedNext) {
      throw new AuthError("unsupported", "Новый код не удалось сохранить на сервере. Вход выполнен, но код не показан — попробуйте позже");
    }
    return { user: toUser(fresh.user), recoveryCode: nextCode };
  },

  async deleteAccount(_userId, password) {
    const s = load();
    if (!s?.user.email) throw new AuthError("credentials", "Сессия истекла. Войдите снова");
    const verified = await call<Record<string, unknown>>("/auth/v1/token?grant_type=password", { method: "POST", body: { email: s.user.email, password } });
    const fresh = normalizeSession(verified);
    save(fresh, rememberSession());
    await call("/rest/v1/rpc/delete_my_account", { method: "POST", token: fresh.access_token, body: {} });
    sessionGen++;
    refreshInFlight = null;
    refreshTokenInFlight = null;
    save(null);
  },

  async listKnown() {
    return [];
  },

  subscribe(cb) {
    const onStorage = async (e: StorageEvent) => {
      if (e.key !== SKEY) return;
      cb(await supabaseProvider.restore());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  },
};
