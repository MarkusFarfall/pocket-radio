import type { IncomingMessage, ServerResponse } from "node:http";
import net from "node:net";
import tls from "node:tls";
import { Readable } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";

// Keep this serverless function self-contained; Vercel bundles `api/` separately from the Vite client.
//
// Same-origin поток-прокси для эквалайзера, «Машины времени» и распознавания треков:
// браузер запрещает Web Audio и MediaSource читать cross-origin звук без CORS-заголовков.
// Прокси отдаёт чистый аудиопоток (Icy-MetaData: 0) с нашего домена, а также умеет
// читать старые серверы Shoutcast v1 («ICY 200 OK»), на которых падает стандартный fetch().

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

/** Фолбэк для классических Shoutcast DNAS v1 («ICY 200 OK»), которые отвергает парсер HTTP в fetch(). */
function pipeLegacyIcyStream(target: URL, res: ServerResponse): Promise<boolean> {
  return new Promise((resolve) => {
    const isTls = target.protocol === "https:";
    const port = target.port ? Number(target.port) : isTls ? 443 : 80;
    const path = (target.pathname || "/") + (target.search || "");
    const sock = isTls
      ? tls.connect({ host: target.hostname, port, servername: target.hostname, rejectUnauthorized: false })
      : net.connect({ host: target.hostname, port });

    let settled = false;
    let headerBuf = Buffer.alloc(0);
    let headersParsed = false;

    const fail = () => {
      if (!settled) {
        settled = true;
        try { sock.destroy(); } catch { /* ignore */ }
        resolve(false);
      }
    };

    sock.setTimeout(8000, () => {
      if (!headersParsed) fail();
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
        if (!res.writableEnded) res.write(chunk);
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
      sock.setTimeout(0);
      const rawHead = headerBuf.subarray(0, sepPos).toString("latin1");
      const lines = rawHead.split(/\r?\n/);
      const statusLine = lines[0] ?? "";
      if (!/(?:HTTP\/\d\.\d|ICY)\s+200/i.test(statusLine)) {
        fail();
        return;
      }
      let contentType = "audio/mpeg";
      for (let i = 1; i < lines.length; i++) {
        const m = /^content-type\s*:\s*(.+)$/i.exec(lines[i]);
        if (m) contentType = m[1].trim();
      }
      settled = true;
      res.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
        "X-Content-Type-Options": "nosniff",
        "X-Accel-Buffering": "no",
      });
      const bodyRest = headerBuf.subarray(sepPos + sepLen);
      headerBuf = Buffer.alloc(0);
      if (bodyRest.length > 0) res.write(bodyRest);
      res.on("close", () => {
        try { sock.destroy(); } catch { /* ignore */ }
      });
    });

    sock.on("end", () => {
      if (!headersParsed) fail();
      else if (!res.writableEnded) res.end();
    });
    sock.on("error", () => {
      if (!headersParsed) fail();
      else if (!res.writableEnded) res.end();
    });
  });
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
      "User-Agent": "PocketRadio/1.0 (stream relay)",
      Accept: "*/*",
      "Icy-MetaData": "0",
    };
    const range = req.headers.range;
    if (range) headers.Range = range;
    const upstream = await fetch(target, { headers, redirect: "follow" });
    const out: Record<string, string> = {
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
      "X-Accel-Buffering": "no",
    };
    for (const name of PASSTHROUGH_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) out[name] = value;
    }
    if (!out["content-type"] || out["content-type"] === "application/octet-stream") {
      out["content-type"] = "audio/mpeg";
    }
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
      res.on("close", () => {
        try { pipe.destroy(); } catch { /* ignore */ }
        resolve();
      });
    });
  } catch {
    if (!res.headersSent) {
      const legacyOk = await pipeLegacyIcyStream(target, res);
      if (legacyOk) return;
      res.writeHead(502, { "content-type": "text/plain" });
    }
    if (!res.writableEnded) res.end("upstream failed");
  }
}
