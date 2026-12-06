import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";

// Keep this serverless function self-contained; Vercel bundles `api/` separately from the Vite client.
//
// Same-origin поток-прокси для эквалайзера: браузер запрещает Web Audio обработку
// cross-origin звука без CORS-заголовков сервера. Прокси отдаёт поток с нашего
// домена — тейнтинга нет, EQ обрабатывает ЛЮБОЙ поток. Ведёт себя как труба:
// диапазонные запросы (VOD-сик) и icecast-потоки проходят насквозь.

const PASSTHROUGH_HEADERS = [
  "content-type",
  "content-length",
  "accept-ranges",
  "content-range",
  "icy-name",
  "icy-genre",
  "icy-br",
  "icy-url",
] as const;

const PRIVATE_HOST = /^(localhost|127\.|0\.|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]|\[fc|f[cd][0-9a-f]{2}:)/i;

export function isProxyable(target: URL): boolean {
  if (!/^https?:$/.test(target.protocol)) return false;
  if (PRIVATE_HOST.test(target.hostname)) return false;
  return true;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const raw = new URL(req.url ?? "/", "http://proxy.local").searchParams.get("u");
  if (!raw) {
    res.writeHead(400, { "content-type": "text/plain" });
    res.end("missing u");
    return;
  }
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    res.writeHead(400, { "content-type": "text/plain" });
    res.end("bad u");
    return;
  }
  if (!isProxyable(target)) {
    res.writeHead(400, { "content-type": "text/plain" });
    res.end("forbidden");
    return;
  }
  try {
    const headers: Record<string, string> = {
      "User-Agent": "PocketRadio/1.0 (equalizer proxy)",
      Accept: "*/*",
    };
    const range = req.headers.range;
    if (range) headers.Range = range;
    const upstream = await fetch(target, { headers, redirect: "follow" });
    const out: Record<string, string> = {
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    };
    for (const name of PASSTHROUGH_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) out[name] = value;
    }
    if (!out["content-type"]) out["content-type"] = "audio/mpeg";
    res.writeHead(upstream.status, out);
    if (!upstream.body) {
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
      res.on("close", () => resolve());
    });
  } catch {
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
    res.end("upstream failed");
  }
}
