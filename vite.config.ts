import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type Connect } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import streamHandler from "./api/stream";
import recognizeHandler from "./api/recognize";
import nowPlayingHandler from "./api/nowplaying";
import logoHandler from "./api/logo";
import { createNodeHandler } from "./server/v1/node";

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
    byuuid: "/json/stations/byuuid",
    byurl: "/json/stations/byurl",
    tags: "/json/tags",
    countries: "/json/countries",
    languages: "/json/languages",
    add: "/json/add",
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
  if (url.searchParams.get("mode") === "cover") {
    const id = url.searchParams.get("identifier") ?? "";
    return id ? `/services/img/${encodeURIComponent(id)}` : path;
  }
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

const openverseProxy = {
  target: "https://api.openverse.org",
  changeOrigin: true,
  secure: true,
  rewrite: (path: string) => path.replace(/^\/api\/openverse/, "/v1/audio/"),
};

const proxy = {
  "/api/radio-browser": radioBrowserProxy,
  "/api/openverse": openverseProxy,
  "/api/radio-garden": radioGardenProxy,
  "/api/archive-file": archiveFileProxy,
};

// Переменные .env.local попадают в API так же, как process.env на хостинге.
let apiEnv: Record<string, string | undefined> = process.env;
const apiV1Handler = createNodeHandler(() => apiEnv);

async function localApiMiddleware(req: IncomingMessage, res: ServerResponse, next: Connect.NextFunction): Promise<void> {
  const url = req.url ?? "";
  if (url.startsWith("/api/v1/")) {
    await apiV1Handler(req, res);
    return;
  }
  if (url.startsWith("/api/stream")) {
    await streamHandler(req, res);
    return;
  }
  if (url.startsWith("/api/recognize")) {
    await recognizeHandler(req, res);
    return;
  }
  if (url.startsWith("/api/nowplaying")) {
    await nowPlayingHandler(req, res);
    return;
  }
  if (url.startsWith("/api/logo")) {
    await logoHandler(req, res);
    return;
  }
  next();
}

function localApiPlugin(): Plugin {
  return {
    name: "pr-local-api",
    configureServer(server) {
      apiEnv = { ...server.config.env, ...process.env };
      server.middlewares.use(localApiMiddleware);
    },
    configurePreviewServer(server) {
      apiEnv = { ...server.config.env, ...process.env };
      server.middlewares.use(localApiMiddleware);
    },
  };
}

export default defineConfig({
  plugins: [localApiPlugin(), react(), tailwindcss()],
  // Модульные воркеры (парсинг слепка городов вне main-потока) требуют es-формата при code-splitting.
  worker: {
    format: "es",
  },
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
            if (id.includes("/tailwind-merge/")) return "vendor-twmerge";
            return undefined;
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
