import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import { Readable } from "node:stream";
import { isPrivateIpLiteral, isProxyableUrl, isPrivateHostname, fetchWithGuardedRedirects } from "../src/lib/netGuard.js";
import type { IncomingMessage } from "node:http";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";

/**
 * Node-часть guard'а: резолвит имя, отклоняет приватные адреса ДО соединения
 * и соединяется уже с проверенным IP (lookup-pinned) — DNS rebinding и редиректы
 * в приватную сеть исключены. Сертификаты не отключаются никогда.
 */

export class GuardError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

/** Резолвит hostname и возвращает первый публичный адрес. Любой приватный в ответе DNS — отказ. */
export async function resolvePublicAddress(hostname: string): Promise<{ ip: string; family: 4 | 6 }> {
  if (isPrivateHostname(hostname)) throw new GuardError("forbidden_host");
  // литеральный IP (в Node URL.hostname для IPv6 сохраняет квадратные скобки)
  const bare = hostname.replace(/^\[|\]$/g, "");
  if (/^[0-9a-f:.]+$/i.test(bare) && (bare.includes(":") || /^\d{1,3}(\.\d{1,3}){3}$/.test(bare))) {
    if (isPrivateIpLiteral(bare)) throw new GuardError("forbidden_host");
    const family = bare.includes(":") ? 6 : 4;
    return { ip: bare, family };
  }
  const all = await new Promise<dns.LookupAddress[]>((resolve, reject) => {
    dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => (err ? reject(err) : resolve(addresses)));
  });
  if (!all.length) throw new GuardError("dns_empty");
  for (const a of all) {
    if (a.family !== 4 && a.family !== 6) throw new GuardError("forbidden_host");
    if (isPrivateIpLiteral(a.address)) throw new GuardError("forbidden_host");
  }
  const pick = all.find((a) => a.family === 4) ?? all[0];
  return { ip: pick.address, family: pick.family as 4 | 6 };
}

interface GuardedOptions {
  method?: string;
  headers?: Record<string, string>;
  headerTimeoutMs?: number; // сколько ждём заголовки ответа
  idleTimeoutMs?: number; // максимум тишины в потоке
  signal?: AbortSignal;
}

interface GuardedResponse {
  status: number;
  headers: IncomingMessage["headers"];
  req: http.ClientRequest;
  res: IncomingMessage;
}

function toHeaders(raw: IncomingMessage["headers"]): Headers {
  const headers = new Headers();
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string") headers.set(k, v);
    else if (Array.isArray(v)) headers.set(k, v.join(", "));
  }
  return headers;
}

/** http(s).request с фиксированным (проверенным) IP и ручными редиректами ≤3. */
function requestPinned(
  target: URL,
  addr: { ip: string; family: 4 | 6 },
  opts: GuardedOptions,
  onRes: (r: GuardedResponse) => void,
  onErr: (e: Error) => void,
): void {
  if (opts.signal?.aborted) {
    onErr(new GuardError("aborted"));
    return;
  }
  const isTls = target.protocol === "https:";
  const port = target.port ? Number(target.port) : isTls ? 443 : 80;
  const lib = isTls ? https : http;
  const path = (target.pathname || "/") + (target.search || "");
  const headers = { ...(opts.headers ?? {}) };
  if (!headers.Host) headers.Host = target.host;
  const req = lib.request({
    host: addr.ip,
    family: addr.family,
    port,
    path,
    method: opts.method ?? "GET",
    headers,
    // TLS: SNI и проверка сертификата по настоящему имени (не по IP)
    ...(isTls ? { servername: target.hostname } : {}),
  });
  let activeRes: IncomingMessage | null = null;
  const onAbort = () => {
    const err = new GuardError("aborted");
    if (activeRes) activeRes.destroy(err);
    req.destroy(err);
  };
  const detachAbort = () => {
    opts.signal?.removeEventListener("abort", onAbort);
  };
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  req.setTimeout(opts.headerTimeoutMs ?? 10_000, () => {
    req.destroy(new GuardError("header_timeout"));
  });
  req.on("error", (e) => {
    detachAbort();
    onErr(e);
  });
  req.on("response", (res) => {
    activeRes = res;
    res.once("close", detachAbort);
    res.once("end", detachAbort);
    res.once("error", detachAbort);
    res.setTimeout(opts.idleTimeoutMs ?? 0, () => {
      res.destroy(new GuardError("idle_timeout"));
    });
    onRes({ status: res.statusCode ?? 0, headers: res.headers, req, res });
  });
  req.end();
}

function toNodeWeb(res: IncomingMessage): ReadableStream<Uint8Array> {
  return Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * fetch-подобный запрос с полной защитой: isProxyableUrl → резолв+проверка всех IP →
 * соединение с проверенным адресом → редиректы вручную с повторной проверкой.
 * Возвращает WHATWG Response (тело — поток с node-деструктором).
 */
export async function guardedFetch(target: URL, opts: GuardedOptions = {}): Promise<Response> {
  if (!isProxyableUrl(target)) throw new GuardError("forbidden_host");
  let current = new URL(target.href);
  for (let hop = 0; hop <= 3; hop++) {
    if (!isProxyableUrl(current)) throw new GuardError("forbidden_redirect");
    const addr = await resolvePublicAddress(current.hostname);
    const result = await new Promise<GuardedResponse>((resolve, reject) => {
      requestPinned(current, addr, opts, resolve, reject);
    });
    if (REDIRECT_STATUSES.has(result.status)) {
      const loc = result.headers.location;
      if (!loc) {
        // 3xx без Location — отдадим как есть (пустое тело)
        result.res.destroy();
        return new Response(null, { status: result.status, headers: toHeaders(result.headers) });
      }
      result.res.destroy();
      let next: URL;
      try {
        next = new URL(loc, current);
      } catch {
        throw new GuardError("bad_redirect");
      }
      current = next;
      continue;
    }
    const res = result.res;
    const headerTimeout = setTimeout(() => {
      try { res.destroy(new GuardError("first_byte_timeout")); } catch { /* ignore */ }
    }, opts.headerTimeoutMs ?? 10_000);
    const clearHeaderTimeout = () => clearTimeout(headerTimeout);
    res.once("data", clearHeaderTimeout);
    res.once("end", clearHeaderTimeout);
    res.once("error", clearHeaderTimeout);
    res.once("close", clearHeaderTimeout);
    const headers = toHeaders(result.headers);
    const status = result.status;
    const web = toNodeWeb(res);
    return new Response(status === 204 || status === 304 ? null : (web as unknown as BodyInit), { status, headers });
  }
  throw new GuardError("too_many_redirects");
}

/** То же, но тело целиком в памяти (JSON/текст-пробы), с жёстким капом байт. */
export async function guardedFetchText(target: URL, opts: GuardedOptions = {}, maxBytes = 512_000): Promise<Response> {
  const res = await guardedFetch(target, opts);
  if (!res.body) return res;
  const reader = (res.body as unknown as NodeWebReadableStream<Uint8Array>).getReader
    ? (res.body as ReadableStream<Uint8Array>).getReader()
    : null;
  if (!reader) return res;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      try { await reader.cancel(); } catch { /* ignore */ }
      throw new GuardError("payload_too_large");
    }
    chunks.push(value);
  }
  const body = Buffer.concat(chunks);
  return new Response(body, { status: res.status, headers: res.headers });
}

/** Достаёт IP клиента для rate-limit (x-forwarded-for на проксирующих платформах, иначе socket). */
export function clientKey(req: { headers: Record<string, unknown>; socket?: { remoteAddress?: string } }): string {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) return fwd.split(",")[0].trim();
  return req.socket?.remoteAddress ?? "unknown";
}

export { fetchWithGuardedRedirects, isProxyableUrl, isPrivateHostname, isPrivateIpLiteral };
