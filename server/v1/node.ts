/** Адаптер Node (Vercel, dev-сервер Vite): DNS-пиннинг из api/_net + IncomingMessage ↔ Request. */
import type { IncomingMessage, ServerResponse } from "node:http";
import { guardedFetch, resolvePublicAddress } from "../../api/_net.js";
import { probeNowPlaying } from "../../api/nowplaying.js";
import { isProxyableUrl } from "../../src/lib/netGuard.js";
import { handleApiRequest } from "./router.js";
import type { Platform } from "./types.js";

export function nodePlatform(env: Record<string, string | undefined>): Platform {
  return {
    env,
    safeFetch: (url, options) =>
      guardedFetch(url, {
        headers: { "User-Agent": "PocketRadio/1.0 (api v1)", ...options.headers },
        headerTimeoutMs: options.timeoutMs,
        idleTimeoutMs: options.timeoutMs,
      }),
    async assertPublicUrl(url) {
      if (!isProxyableUrl(url)) throw new Error("forbidden_host");
      await resolvePublicAddress(url.hostname);
    },
    nowPlaying: probeNowPlaying,
  };
}

const header = (req: IncomingMessage, name: string) => {
  const value = req.headers[name];
  return (Array.isArray(value) ? value[0] : value)?.split(",")[0].trim() ?? "";
};

async function readRawBody(req: IncomingMessage): Promise<string> {
  // Vercel может разобрать тело заранее и положить его в req.body.
  try {
    const parsed = (req as IncomingMessage & { body?: unknown }).body;
    if (parsed !== undefined) {
      if (typeof parsed === "string") return parsed;
      return Buffer.isBuffer(parsed) ? parsed.toString("utf8") : JSON.stringify(parsed);
    }
  } catch {
    return "invalid";
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 32_000) break;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createNodeHandler(env: () => Record<string, string | undefined> = () => process.env) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const host = header(req, "x-forwarded-host") || header(req, "host") || "localhost";
    const proto = header(req, "x-forwarded-proto") || "http";
    const url = new URL(req.url ?? "/", `${proto}://${host}`);
    // Vercel: rewrite /api/v1/:path* → /api/v1?__path=:path*
    let path = url.pathname.replace(/^\/api\/v1(?=\/|$)/, "");
    if (!path || path === "/" || path === "/index") path = url.searchParams.get("__path") ?? "";
    url.searchParams.delete("__path");
    url.searchParams.delete("path");

    const method = req.method ?? "GET";
    const headers = new Headers();
    const authorization = header(req, "authorization") && (req.headers.authorization as string);
    if (authorization) headers.set("authorization", authorization);
    const request = new Request(url, { method, headers, body: method === "POST" ? await readRawBody(req) : undefined });

    const response = await handleApiRequest(request, nodePlatform(env()), {
      base: url.origin,
      path,
      clientIp: header(req, "x-real-ip") || header(req, "x-forwarded-for") || req.socket?.remoteAddress || "unknown",
    });
    res.statusCode = response.status;
    response.headers.forEach((value, name) => res.setHeader(name, value));
    res.end(method === "HEAD" ? undefined : Buffer.from(await response.arrayBuffer()));
  };
}
