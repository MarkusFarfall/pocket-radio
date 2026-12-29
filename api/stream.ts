import type { IncomingMessage, ServerResponse } from "node:http";
import net from "node:net";
import tls from "node:tls";
import { Readable } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import { GuardError, guardedFetch, resolvePublicAddress } from "./_net.js";
import { isBlockedProxyType, isProxyableUrl } from "../src/lib/netGuard.js";

// Same-origin поток-прокси для эквалайзера, «Машины времени» и распознавания треков:
// браузер запрещает Web Audio и MediaSource читать cross-origin звук без CORS-заголовков.
// Прокси отдаёт чистый аудиопоток (Icy-MetaData: 0) с нашего домена, а также умеет
// читать старые серверы Shoutcast v1 («ICY 200 OK»), на которых падает стандартный fetch().
//
// Безопасность (аудит №1/6/7/133): SSRF закрыт резолвом DNS с проверкой КАЖДОГО адреса
// (включая IPv4-mapped ::ffff:, CGNAT, ULA) и соединением уже с проверенным IP;
// редиректы проходят вручную с повторной проверкой каждого хопа; методы — только GET/HEAD;
// ответы не-аудио content-type — 415; CORS-заголовка нет (клиент same-origin);
// u=probe отдаёт 204 без обращения к сети (диагностика клиента, не лог-шум).

import { PASSTHROUGH_HEADERS } from "../src/lib/streamCommon.js";

export function isProxyable(target: URL): boolean {
  return isProxyableUrl(target);
}

/** Фолбэк для классических Shoutcast DNAS v1 («ICY 200 OK»), которые отвергает парсер HTTP в fetch().
 *  Вход только после того, как основной путь упал на parse-error/ICY; TLS-сертификат не отключается. */
function pipeLegacyIcyStream(target: URL, res: ServerResponse, headOnly = false): Promise<boolean> {
  return new Promise((resolve) => {
    void (async () => {
      let addr: { ip: string; family: 4 | 6 };
      try {
        addr = await resolvePublicAddress(target.hostname);
      } catch {
        resolve(false);
        return;
      }
      if (res.destroyed || res.writableEnded) {
        resolve(true);
        return;
      }
      const isTls = target.protocol === "https:";
      const port = target.port ? Number(target.port) : isTls ? 443 : 80;
      const path = (target.pathname || "/") + (target.search || "");
      const sock = isTls
        ? tls.connect({ host: addr.ip, port, servername: target.hostname, rejectUnauthorized: true })
        : net.connect({ host: addr.ip, port });

      let settled = false;
      let headerBuf = Buffer.alloc(0);
      let headersParsed = false;

      const onClientClose = () => {
        try { sock.destroy(); } catch { /* ignore */ }
        if (!settled) {
          settled = true;
          resolve(true);
        }
      };
      const cleanup = () => {
        res.off("close", onClientClose);
      };
      res.once("close", onClientClose);

      const fail = () => {
        cleanup();
        if (!settled) {
          settled = true;
          try { sock.destroy(); } catch { /* ignore */ }
          resolve(false);
        }
      };

      const writeWithBackpressure = (chunk: Buffer) => {
        if (res.destroyed || res.writableEnded || !chunk.length) return;
        const ok = res.write(chunk);
        if (!ok && !sock.destroyed) {
          sock.pause();
          res.once("drain", () => {
            if (!sock.destroyed && !res.destroyed) sock.resume();
          });
        }
      };

      sock.setTimeout(8000, () => {
        if (!headersParsed) fail();
        else {
          cleanup();
          try { sock.destroy(); } catch { /* ignore */ }
          if (!res.writableEnded) res.end();
        }
      });

      sock.once("connect", () => {
        const reqLines = [
          `GET ${path} HTTP/1.0`,
          `Host: ${target.host}`,
          `User-Agent: PocketRadio/1.0`,
          `Accept: */*`,
          `Icy-MetaData: 0`,
          `Connection: close`,
          "",
          "",
        ].join("\r\n");
        sock.write(reqLines);
      });

      sock.on("data", (chunk: Buffer) => {
        if (headersParsed) {
          writeWithBackpressure(chunk);
          return;
        }
        headerBuf = Buffer.concat([headerBuf, chunk]);
        const idx = headerBuf.indexOf("\r\n\r\n");
        const altIdx = idx < 0 ? headerBuf.indexOf("\n\n") : -1;
        const sepPos = idx >= 0 ? idx : altIdx;
        const sepLen = idx >= 0 ? 4 : altIdx >= 0 ? 2 : 0;
        if (sepPos < 0) {
          if (headerBuf.length > 16384) fail();
          return;
        }
        headersParsed = true;
        sock.setTimeout(30_000);
        const rawHead = headerBuf.subarray(0, sepPos).toString("latin1");
        const lines = rawHead.split(/\r?\n/);
        const statusLine = lines[0] ?? "";
        if (!/(?:HTTP\/\d.\d|ICY)\s+200/i.test(statusLine)) {
          fail();
          return;
        }
        let contentType = "audio/mpeg";
        for (let i = 1; i < lines.length; i++) {
          const m = /^content-type\s*:\s*(.+)$/i.exec(lines[i]);
          if (m) contentType = m[1].trim();
        }
        if (isBlockedProxyType(contentType)) {
          fail();
          return;
        }
        if (res.destroyed || res.writableEnded) {
          cleanup();
          settled = true;
          try { sock.destroy(); } catch { /* ignore */ }
          resolve(true);
          return;
        }
        settled = true;
        res.writeHead(200, {
          "Content-Type": contentType,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "X-Accel-Buffering": "no",
        });
        if (headOnly) {
          cleanup();
          try { sock.destroy(); } catch { /* ignore */ }
          res.end();
          resolve(true);
          return;
        }
        const bodyRest = headerBuf.subarray(sepPos + sepLen);
        headerBuf = Buffer.alloc(0);
        if (bodyRest.length > 0) writeWithBackpressure(bodyRest);
      });

      sock.on("end", () => {
        if (!headersParsed) fail();
        else {
          cleanup();
          if (!res.writableEnded) res.end();
        }
      });
      sock.on("error", () => {
        if (!headersParsed) fail();
        else {
          cleanup();
          if (!res.writableEnded) res.end();
        }
      });
    })();
  });
}

const HEADERS = { "content-type": "text/plain" } as const;

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://proxy.local");
  const raw = url.searchParams.get("u");
  // Диагностический зонд клиента: без сети, без ошибки в консоли (аудит №117/133).
  if (raw === "probe") {
    res.writeHead(204, { "Cache-Control": "no-store" });
    res.end();
    return;
  }
  if (!raw) {
    res.writeHead(400, HEADERS);
    res.end("missing u");
    return;
  }
  // Релей — только для чтения аудио: GET/HEAD (аудит №7).
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, HEADERS);
    res.end("method not allowed");
    return;
  }
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    res.writeHead(400, HEADERS);
    res.end("bad u");
    return;
  }
  if (!isProxyable(target)) {
    res.writeHead(403, HEADERS);
    res.end("forbidden");
    return;
  }
  try {
    const headers: Record<string, string> = {
      "User-Agent": "PocketRadio/1.0 (stream relay)",
      Accept: "*/*",
      "Icy-MetaData": "0",
    };
    const range = req.headers.range;
    if (range) headers.Range = range;

    // Серверный прогрев pre-roll (DFM / hostingradio.ru / radiodigital и др.) с того же самого IP:
    // читаем первые ~20 КБ (или до 1.1 с) первого GET, закрываем сокет и открываем чистый эфир.
    const wantSkipAd = req.method === "GET" && !range && url.searchParams.get("skipAd") === "1";
    let warmed = false;
    if (wantSkipAd) {
      try {
        const warmRes = await guardedFetch(target, { headers, headerTimeoutMs: 4_000, idleTimeoutMs: 4_000 });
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

    // SSRF-guard: DNS → проверка всех IP → соединение с проверенным → ручные редиректы (аудит №1/6).
    const upstream = await guardedFetch(target, { headers, headerTimeoutMs: 10_000, idleTimeoutMs: 30_000 });
    const ct = upstream.headers.get("content-type") ?? "";
    if ((upstream.status === 200 || upstream.status === 206) && isBlockedProxyType(ct)) {
      try { await upstream.body?.cancel(); } catch { /* ignore */ }
      res.writeHead(415, HEADERS);
      res.end("not an audio resource");
      return;
    }
    const out: Record<string, string> = {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Accel-Buffering": "no",
      ...(warmed ? { "X-Preroll-Warmed": "1" } : {}),
    };
    for (const name of PASSTHROUGH_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) out[name] = value;
    }
    if (!out["content-type"] || out["content-type"] === "application/octet-stream") {
      out["content-type"] = "audio/mpeg";
    }
    res.writeHead(upstream.status, out);
    if (!upstream.body || req.method === "HEAD") {
      try { await upstream.body?.cancel(); } catch { /* ignore */ }
      res.end();
      return;
    }
    await new Promise<void>((resolve) => {
      const pipe = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream<Uint8Array>);
      pipe.on("error", () => {
        try { res.end(); } catch { /* уже закрыт */ }
        resolve();
      });
      pipe.pipe(res);
      res.on("close", () => {
        try { pipe.destroy(); } catch { /* ignore */ }
        resolve();
      });
    });
  } catch (e) {
    // Легаси-Shoutcast: только когда парсер HTTP споткнулся (ICY 200 OK / HPE_*), не на любой ошибке (аудит №36).
    const code = String((e as { code?: unknown })?.code ?? "");
    const msg = e instanceof Error ? e.message : String(e);
    const parseLike = /parse error|hpe_|icy/i.test(`${code} ${msg}`);
    if (!res.headersSent && parseLike) {
      const legacyOk = await pipeLegacyIcyStream(target, res, req.method === "HEAD");
      if (legacyOk) return;
      res.writeHead(502, HEADERS);
      res.end("upstream failed");
      return;
    }
    if (!res.headersSent) {
      const status = e instanceof GuardError ? 403 : 502;
      res.writeHead(status, HEADERS);
    }
    if (!res.writableEnded) res.end(e instanceof GuardError ? e.code : "upstream failed");
  }
}
