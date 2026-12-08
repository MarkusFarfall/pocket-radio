import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type Connect } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";

const radioGardenProxy = {
  target: "https://radio.garden",
  changeOrigin: true,
  secure: true,
  rewrite: (path: string) => path.replace(/^\/api\/radio-garden/, "/api"),
};

function rewriteRadioBrowser(path: string): string {
  const url = new URL(path, "http://vite.local");
  const route = url.pathname.replace(/^\/api\/radio-browser\/?/, "");
  const upstreamRoute: Record<string, string> = {
    search: "/json/stations/search",
    tags: "/json/tags",
    countries: "/json/countries",
    languages: "/json/languages",
  };
  if (route === "click") {
    const uuid = url.searchParams.get("uuid") ?? "";
    return /^[0-9a-f-]{20,}$/i.test(uuid) ? `/json/url/${uuid}` : "/json/url/invalid";
  }
  const target = upstreamRoute[route];
  return target ? `${target}${url.search}` : path;
}

const radioBrowserProxy = {
  target: "https://all.api.radio-browser.info",
  changeOrigin: true,
  secure: true,
  rewrite: rewriteRadioBrowser,
  headers: { "User-Agent": "PocketRadio/1.0 (radio discovery)" },
};

function rewriteArchiveFile(path: string): string {
  const url = new URL(path, "http://vite.local");
  if (url.pathname !== "/api/archive-file") return path;
  const identifier = url.searchParams.get("identifier") ?? "";
  const file = url.searchParams.get("file") ?? "";
  if (!identifier || !file) return path;
  const encodedFile = file.split("/").map((part) => encodeURIComponent(part)).join("/");
  return `/download/${encodeURIComponent(identifier)}/${encodedFile}`;
}

const archiveFileProxy = {
  target: "https://archive.org",
  changeOrigin: true,
  // Archive.org redirects file downloads to CDN hosts; follow server-side to keep the browser same-origin.
  followRedirects: true,
  secure: true,
  rewrite: rewriteArchiveFile,
};

const proxy = {
  "/api/radio-browser": radioBrowserProxy,
  "/api/radio-garden": radioGardenProxy,
  "/api/archive-file": archiveFileProxy,
};

/* Same-origin поток-прокси для эквалайзера (prod-вариант — api/stream.ts):
   браузер не даёт Web Audio обрабатывать cross-origin звук без CORS, поэтому
   при провале CORS-пробы EQ-элемент играет поток через /api/stream?u=… */
const PRIVATE_HOST = /^(localhost|127\.|0\.|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]|\[fc|f[cd][0-9a-f]{2}:)/i;
const STREAM_PASSTHROUGH = ["content-type", "content-length", "accept-ranges", "content-range", "icy-name", "icy-genre", "icy-br", "icy-url"];

async function streamProxyMiddleware(req: IncomingMessage, res: ServerResponse, next: Connect.NextFunction): Promise<void> {
  if (!req.url?.startsWith("/api/stream")) return next();
  const raw = new URL(req.url, "http://proxy.local").searchParams.get("u");
  if (!raw) {
    res.writeHead(400).end("missing u");
    return;
  }
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    res.writeHead(400).end("bad u");
    return;
  }
  if (!/^https?:$/.test(target.protocol) || PRIVATE_HOST.test(target.hostname)) {
    res.writeHead(400).end("forbidden");
    return;
  }
  try {
    const headers: Record<string, string> = { "User-Agent": "PocketRadio/1.0 (equalizer proxy)", Accept: "*/*" };
    if (req.headers.range) headers.Range = req.headers.range;
    const upstream = await fetch(target, { headers, redirect: "follow" });
    const out: Record<string, string> = { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" };
    for (const name of STREAM_PASSTHROUGH) {
      const value = upstream.headers.get(name);
      if (value) out[name] = value;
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
      res.on("close", () => resolve());
    });
  } catch {
    if (!res.headersSent) res.writeHead(502);
    res.end("upstream failed");
  }
}

function streamProxyPlugin(): Plugin {
  return {
    name: "pr-stream-proxy",
    configureServer(server) {
      server.middlewares.use(streamProxyMiddleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(streamProxyMiddleware);
    },
  };
}

export default defineConfig({
  plugins: [streamProxyPlugin(), react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("/react/") || id.includes("/react-dom/") || id.includes("/scheduler/")) return "vendor-react";
            if (id.includes("/dexie")) return "vendor-db";
            if (id.includes("/lucide-react/")) return "vendor-icons";
            if (id.includes("/hls.js/")) return "vendor-hls";
            if (id.includes("/qrcode/")) return "vendor-qr";
          }
        },
      },
    },
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: true,
    proxy,
  },
  preview: {
    host: "0.0.0.0",
    allowedHosts: true,
    proxy,
  },
});
