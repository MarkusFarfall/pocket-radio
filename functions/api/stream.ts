// Cloudflare Pages Function: GET /api/stream?u=<url>
// Порт same-origin поток-релея (исходник — api/stream.ts под Vercel/Node).
// Проксирует аудиопоток с нашего домена (нужно Web Audio/MSE без CORS),
// плюс фолбэк для классических Shoutcast v1 («ICY 200 OK») через cloudflare:sockets.

import { PASSTHROUGH_HEADERS } from "../../src/lib/streamCommon";

import { isProxyableUrl, isBlockedProxyType, fetchWithGuardedRedirects } from "../../src/lib/netGuard";

// DNS-пиннинг в workerd недоступен, но платформа Cloudflare сама блокирует внутренние адреса;
// литеральные приватные/служебные хосты отсекает общий guard (та же логика, что в api/).
function isProxyable(target: URL): boolean {
  return isProxyableUrl(target);
}

type SocketsModule = typeof import("cloudflare:sockets");

/** Фолбэк для классических Shoutcast DNAS v1 («ICY 200 OK»), которые отвергает парсер fetch(). */
async function pipeLegacyIcyStream(target: URL): Promise<Response | null> {
  let sockets: SocketsModule | null = null;
  try {
    sockets = await import("cloudflare:sockets");
  } catch {
    return null; // не в рантайме Cloudflare
  }

  const isTls = target.protocol === "https:";
  const port = target.port ? Number(target.port) : isTls ? 443 : 80;
  const path = (target.pathname || "/") + (target.search || "");

  let socket: ReturnType<SocketsModule["connect"]>;
  try {
    socket = sockets.connect({ hostname: target.hostname, port }, { secureTransport: isTls ? "on" : "off", allowHalfOpen: true });
  } catch {
    return null;
  }

  const reqText = [`GET ${path} HTTP/1.0`, `Host: ${target.host}`, "User-Agent: PocketRadio/1.0", "Accept: */*", "Icy-MetaData: 0", "Connection: close", "", ""].join("\r\n");
  try {
    const writer = socket.writable.getWriter();
    await writer.write(new TextEncoder().encode(reqText));
    writer.releaseLock();
  } catch {
    return null;
  }

  // Читаем заголовки вручную (латиница-1: позиции байт = позиции символов).
  const reader = socket.readable.getReader();
  const latin = new TextDecoder("latin1");
  let headerBuf = new Uint8Array(0);
  let sepPos = -1;
  let sepLen = 0;
  try {
    while (sepPos < 0) {
      const { done, value } = await reader.read();
      if (done) break;
      const merged = new Uint8Array(headerBuf.length + value.length);
      merged.set(headerBuf);
      merged.set(value, headerBuf.length);
      headerBuf = merged;
      const text = latin.decode(headerBuf);
      const i4 = text.indexOf("\r\n\r\n");
      const i2 = i4 < 0 ? text.indexOf("\n\n") : -1;
      if (i4 >= 0) {
        sepPos = i4;
        sepLen = 4;
      } else if (i2 >= 0) {
        sepPos = i2;
        sepLen = 2;
      } else if (headerBuf.length > 16384) {
        break;
      }
    }
  } catch {
    return null;
  }
  if (sepPos < 0) {
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
    return null;
  }

  const head = latin.decode(headerBuf.subarray(0, sepPos));
  const lines = head.split(/\r?\n/);
  const statusLine = lines[0] ?? "";
  if (!/(?:HTTP\/\d\.\d|ICY)\s+200/i.test(statusLine)) {
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
    return null;
  }
  let contentType = "audio/mpeg";
  for (let i = 1; i < lines.length; i++) {
    const m = /^content-type\s*:\s*(.+)$/i.exec(lines[i]);
    if (m) contentType = m[1].trim();
  }
  if (isBlockedProxyType(contentType)) {
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
    return null;
  }
  const bodyRest = headerBuf.subarray(sepPos + sepLen);

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (bodyRest.length) controller.enqueue(bodyRest.slice());
      const pump = async () => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            controller.enqueue(value);
          }
        } catch {
          /* сокет закрылся/ошибка — завершаем поток */
        }
        try {
          controller.close();
        } catch {
          /* уже закрыт */
        }
      };
      void pump();
    },
    cancel() {
      void reader.cancel().catch(() => undefined);
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;
  const url = new URL(request.url);
  const raw = url.searchParams.get("u");
  // Диагностический зонд клиента — без сети и без 400 в консоли.
  if (raw === "probe") return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  if (!raw) return new Response("missing u", { status: 400, headers: { "content-type": "text/plain" } });
  // Релей — только чтение аудио: GET/HEAD (аудит №7).
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("method not allowed", { status: 405, headers: { "content-type": "text/plain" } });
  }

  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return new Response("bad u", { status: 400, headers: { "content-type": "text/plain" } });
  }
  if (!isProxyable(target)) return new Response("forbidden", { status: 403, headers: { "content-type": "text/plain" } });

  const headers: Record<string, string> = {
    "User-Agent": "PocketRadio/1.0 (stream relay)",
    Accept: "*/*",
    "Icy-MetaData": "0",
  };
  const range = request.headers.get("range");
  if (range) headers.Range = range;

  const wantSkipAd = request.method === "GET" && !range && url.searchParams.get("skipAd") === "1";

  try {
    let warmed = false;
    if (wantSkipAd) {
      try {
        const warmRes = await fetchWithGuardedRedirects(fetch, target, { headers, signal: AbortSignal.timeout(3_500) });
        if (warmRes.body) {
          const reader = warmRes.body.getReader();
          const deadline = Date.now() + 1_100;
          let got = 0;
          try {
            while (got < 20_480 && Date.now() < deadline) {
              const remain = Math.max(50, deadline - Date.now());
              const chunk = await Promise.race([
                reader.read(),
                new Promise<{ done: true; value: undefined }>((r) => setTimeout(() => r({ done: true, value: undefined }), remain)),
              ]);
              if (chunk.done || !chunk.value) break;
              got += chunk.value.byteLength;
            }
          } finally {
            await reader.cancel().catch(() => undefined);
          }
          warmed = got > 0;
        }
        if (warmed) await new Promise<void>((r) => setTimeout(r, 120));
      } catch {
        /* прогрев не критичен — продолжаем обычное подключение */
      }
    }

    // Редиректы — вручную с перепроверкой каждого хопа общим guard'ом (аудит №6).
    const upstream = await fetchWithGuardedRedirects(fetch, target, {
      method: request.method,
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    const out: Record<string, string> = {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(warmed ? { "X-Preroll-Warmed": "1" } : {}),
    };
    for (const name of PASSTHROUGH_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) out[name] = value;
    }
    if (!out["content-type"] || out["content-type"] === "application/octet-stream") {
      out["content-type"] = "audio/mpeg";
    }
    // Не-аудио контент через релей не ходит (аудит №7).
    if ((upstream.status === 200 || upstream.status === 206) && isBlockedProxyType(out["content-type"] ?? "")) {
      try { await upstream.body?.cancel(); } catch { /* ignore */ }
      return new Response("not an audio resource", { status: 415, headers: { "content-type": "text/plain" } });
    }
    if (request.method === "HEAD" || !upstream.body) {
      try { await upstream.body?.cancel(); } catch { /* ignore */ }
      return new Response(null, { status: upstream.status, headers: out });
    }
    return new Response(upstream.body, { status: upstream.status, headers: out });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "forbidden_redirect" || msg === "bad_redirect" || msg === "too_many_redirects") {
      return new Response("forbidden redirect", { status: 403, headers: { "content-type": "text/plain" } });
    }
    if (request.method !== "HEAD") {
      const legacy = await pipeLegacyIcyStream(target);
      if (legacy) return legacy;
    }
    return new Response("upstream failed", { status: 502, headers: { "content-type": "text/plain" } });
  }
}
