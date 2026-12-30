import { currentUserId, forceRefreshAccessToken, getAccessTokenStrict, supabaseConfig } from "./auth/supabase";
import { AuthError } from "./auth/types";

/**
 * Тонкий слой над REST Supabase — без SDK.
 *
 * Ошибки размечены кодами, чтобы интерфейс мог отличить «сервер ещё не настроен»
 * от «нет интернета» и от «сессия истекла».
 */

const TIMEOUT = 20000;

export type CloudErrorCode = "auth" | "network" | "table" | "notfound" | "server";

export class CloudError extends Error {
  constructor(message: string, readonly code: CloudErrorCode, readonly status = 0) {
    super(message);
  }
}

export const cloudUserId = () => currentUserId();

function classify(status: number, text: string): CloudError {
  if (status === 401 || status === 403) return new CloudError("Сессия истекла. Войдите снова", "auth", status);
  if (/could not find the table|relation .* does not exist|schema cache/i.test(text)) {
    return new CloudError("На сервере нет таблицы sync_docs — выполните supabase/schema.sql", "table", status);
  }
  if (status === 404) return new CloudError("Объект не найден", "notfound", status);
  if (status >= 500) return new CloudError("Сервер облака временно недоступен", "server", status);
  return new CloudError(text || `Ошибка облака (${status})`, "server", status);
}

async function token(forceRefresh = false): Promise<string> {
  try {
    const value = forceRefresh ? await forceRefreshAccessToken() : await getAccessTokenStrict();
    if (!value) throw new CloudError("Войдите в облачный аккаунт", "auth", 401);
    return value;
  } catch (err) {
    if (err instanceof CloudError) throw err;
    if (err instanceof AuthError) {
      if (err.code === "network") throw new CloudError(err.message, "network", 0);
      if (err.code === "credentials") throw new CloudError(err.message, "auth", 401);
      throw new CloudError(err.message, "server", 503);
    }
    throw new CloudError("Нет соединения с сервером аккаунтов", "network", 0);
  }
}

export interface CloudRequest {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  timeout?: number;
  keepalive?: boolean;
}

async function request(path: string, init: CloudRequest = {}, retriedAuth = false): Promise<Response> {
  if (!supabaseConfig.url) {
    throw new CloudError("Облачный адрес не настроен (VITE_SUPABASE_URL)", "table", 0);
  }
  const access = await token(retriedAuth);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeout ?? TIMEOUT);
  try {
    const serialized = init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body);
    // keepalive в браузерах ограничен 64 КБ — включаем его только для небольших запросов (например, при pagehide).
    const useKeepalive = Boolean(init.keepalive && (!serialized || serialized.length <= 56_000));
    const res = await fetch(`${supabaseConfig.url}${path}`, {
      method: init.method ?? "GET",
      body: serialized,
      keepalive: useKeepalive || undefined,
      headers: {
        apikey: supabaseConfig.key,
        Authorization: `Bearer ${access}`,
        ...(init.body !== undefined && typeof init.body !== "string" ? { "Content-Type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
      signal: controller.signal,
    });
    if (res.status === 401 && !retriedAuth) {
      void res.body?.cancel().catch(() => undefined);
      clearTimeout(timer);
      return request(path, init, true);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw classify(res.status, text);
    }
    return res;
  } catch (error) {
    if (error instanceof CloudError) throw error;
    if ((error as Error)?.name === "AbortError") throw new CloudError("Облачный запрос превысил лимит времени", "network");
    throw new CloudError("Нет соединения с облаком", "network");
  } finally {
    // Не abort-им успешный запрос: тело ответа читается уже после возврата из request().
    clearTimeout(timer);
  }
}

export async function restJson<T>(path: string, init: CloudRequest = {}): Promise<T> {
  const res = await request(`/rest/v1${path}`, init);
  const text = await res.text();
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new CloudError("Облако вернуло некорректные данные", "server");
  }
}

/* ------------------------------- готовность ------------------------------- */

export interface CloudReadiness {
  docs: boolean;
}

export async function probeDocs(): Promise<boolean> {
  try {
    await restJson<unknown[]>("/sync_docs?select=key&limit=1");
    return true;
  } catch (error) {
    if (error instanceof CloudError && error.code === "table") return false;
    throw error;
  }
}
