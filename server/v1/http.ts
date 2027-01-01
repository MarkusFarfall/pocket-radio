/** HTTP-утилиты ядра: единый формат ошибок, таймауты, память-кэш. */

export class ApiError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 422 | 429 | 502,
    public code: string,
    message: string,
    public retryAfter?: number,
  ) {
    super(message);
  }
}

export const unauthorized = (message = "Нужен действующий access_token: Authorization: Bearer <token>") =>
  new ApiError(401, "unauthorized", message);
export const notFound = (message = "Не найдено") => new ApiError(404, "not_found", message);
export const badRequest = (message: string) => new ApiError(400, "bad_request", message);

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

export function errorResponse(error: ApiError, headers: Record<string, string> = {}): Response {
  return json({ error: { code: error.code, message: error.message } }, error.status, {
    ...headers,
    ...(error.retryAfter ? { "Retry-After": String(error.retryAfter) } : {}),
    ...(error.status === 401 ? { "WWW-Authenticate": "Bearer" } : {}),
  });
}

export const UPSTREAM_TIMEOUT_MS = 7_000;
export const USER_AGENT = "PocketRadio/1.0 (api v1)";

/** fetch к доверенному (захардкоженному) upstream с таймаутом; сеть/таймаут → 502. */
export async function upstream(url: string, init: RequestInit = {}, timeoutMs = UPSTREAM_TIMEOUT_MS): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new ApiError(502, timedOut ? "upstream_timeout" : "upstream_error", timedOut ? "Внешний сервис не ответил вовремя" : "Внешний сервис недоступен");
  }
}

export async function upstreamJson<T>(url: string, init: RequestInit = {}, timeoutMs = UPSTREAM_TIMEOUT_MS): Promise<T> {
  const res = await upstream(url, { ...init, headers: { Accept: "application/json", "User-Agent": USER_AGENT, ...(init.headers as Record<string, string> | undefined) } }, timeoutMs);
  if (res.status === 404) throw notFound();
  if (res.status === 429) throw new ApiError(429, "rate_limited", "Внешний сервис ограничил частоту запросов", 30);
  if (!res.ok) throw new ApiError(502, "upstream_error", `Внешний сервис ответил ${res.status}`);
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError(502, "upstream_error", "Внешний сервис вернул не JSON");
  }
}

/** Память-кэш инстанса с TTL и склейкой одновременных запросов. Ошибки не кэшируются. */
export function createMemo<T>(ttlMs: number, limit = 200) {
  const store = new Map<string, { at: number; value: Promise<T> }>();
  const memo = (key: string, load: () => Promise<T>): Promise<T> => {
    const hit = store.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = load();
    store.delete(key);
    store.set(key, { at: Date.now(), value });
    while (store.size > limit) store.delete(store.keys().next().value as string);
    value.catch(() => {
      if (store.get(key)?.value === value) store.delete(key);
    });
    return value;
  };
  memo.clear = () => store.clear();
  return memo;
}

export async function mapLimit<T, R>(items: T[], limit: number, run: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await run(items[i], i);
      }
    }),
  );
  return out;
}

export function intParam(params: URLSearchParams, name: string, fallback: number, min: number, max: number): number {
  const raw = params.get(name);
  if (raw === null || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) throw badRequest(`Параметр ${name} должен быть целым неотрицательным числом`);
  return Math.min(max, Math.max(min, Number(raw)));
}
