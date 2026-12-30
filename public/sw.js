/* Эфир — Service Worker.
 * Стратегии (в духе Workbox):
 *  - навигация / оболочка:  NetworkFirst с откатом в кэш → приложение открывается офлайн;
 *  - same-origin статика:   StaleWhileRevalidate;
 *  - аудио и кросс-доменные потоки: НЕ перехватываются (идут напрямую, в т.ч. LAN).
 * Каталог, избранное и статистика лежат в IndexedDB и от SW не зависят. */
const VERSION = "v45"; // мгновенный кэш значков и обложек (Cache-First + proxy)
const SHELL = "radio-shell-" + VERSION;
const SHELL_LIMIT = 120;
const AUDIO_CACHE = "radio-audio-v1";
const IMG_CACHE = "radio-img-v3";
const IMG_LIMIT = 600;

// Картинки (логотипы станций, проксированные favicon /api/*, обложки паков и подкастов):
// Cache-First — если значок уже в кэше, отдаём мгновенно без лишнего сетевого шторма.
// Важно: opaque-ответ нельзя отдавать на CORS-запрос (<img crossorigin="anonymous">).
async function imageStrategy(req) {
  const cache = await caches.open(IMG_CACHE);
  const hit = await cache.match(req, { ignoreVary: true });
  const usableHit = hit && !(req.mode === "cors" && hit.type === "opaque") ? hit : null;
  if (usableHit) return usableHit;
  try {
    const res = await fetch(req);
    if (res && (res.ok || (res.type === "opaque" && req.mode !== "cors"))) {
      if (res.type !== "opaque" || !hit || hit.type === "opaque") {
        try {
          await cache.put(req, res.clone());
          const keys = await cache.keys();
          if (keys.length > IMG_LIMIT) {
            await Promise.all(keys.slice(0, keys.length - IMG_LIMIT).map((k) => cache.delete(k)));
          }
        } catch {
          /* переполнение квоты не должно ломать показ обложек в онлайне */
        }
      }
    }
    return res;
  } catch {
    return Response.error();
  }
}
// v34: тяжёлые иконки для установки PWA (512 png) в precache не кладём — манифест тянет их сам при установке.
const PRECACHE = ["./", "manifest-assets.json", "manifest.webmanifest", "favicon-32.png", "apple-touch-icon-180.png", "icon-192.png", "logo-160.jpg"].filter((u) => u !== "manifest-assets.json");

// Список хешированных ассетов сборки инжектится билд-скриптом в dist/manifest-assets.json (аудит №3):
// без него офлайн-перезагрузка после УСТАНОВКИ показывала белый экран — /assets/* попадали в кэш
// только со второго визита. Мелкие иконки вместо тяжёлого icon-512.jpg (аудит №80).

async function trimShellCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= SHELL_LIMIT) return;
  const removable = keys.filter((k) => {
    const p = new URL(k.url).pathname;
    return p.startsWith("/assets/");
  });
  const drop = removable.slice(0, Math.max(0, keys.length - SHELL_LIMIT));
  if (drop.length) await Promise.all(drop.map((k) => cache.delete(k)));
}

async function precacheBuildAssets(cache) {
  try {
    const res = await fetch("manifest-assets.json", { cache: "no-store" });
    if (!res || !res.ok) return;
    const list = await res.json();
    if (!Array.isArray(list)) return;
    await Promise.all(list.map((u) => cache.add(new URL(u, self.location.href)).catch(() => null)));
  } catch {
    /* dev-сервер или файл не отдался — оболочка кэшируется по мере визитов */
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => Promise.all(PRECACHE.map((u) => c.add(u).catch(() => null))).then(() => precacheBuildAssets(c)))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => (k.startsWith("radio-shell-") && k !== SHELL) || k === "radio-img-v1" || k === "radio-img-v2")
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isExpectedAssetMime(req, url, type) {
  if (!type) return true;
  const isHtml = type.includes("text/html");
  if (req.destination === "script" || /\.m?js$/i.test(url.pathname)) return type.includes("javascript");
  if (req.destination === "style" || /\.css$/i.test(url.pathname)) return type.includes("css");
  if (req.destination === "image") return type.startsWith("image/");
  if (req.destination === "font") return type.includes("font") || type.includes("octet-stream");
  if (req.destination === "manifest" || /\.webmanifest$|\.json$/i.test(url.pathname)) return type.includes("json");
  // SPA _redirects отдаёт 200 text/html на отсутствующие ассеты — не кэшируем HTML как статику.
  if (isHtml && !/\.html?$/i.test(url.pathname) && url.pathname !== "/") return false;
  return true;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (req.destination === "image" && (url.origin !== self.location.origin || url.pathname.startsWith("/api/"))) {
    event.respondWith(imageStrategy(req));
    return;
  }
  if (url.origin !== self.location.origin) return;
  // Heartbeat and API endpoints must always hit the network directly and never pollute the app shell cache.
  if (url.pathname === "/connectivity.txt" || url.pathname === "/api" || url.pathname.startsWith("/api/")) return;
  if (req.destination === "audio" || req.destination === "video" || req.headers.has("range")) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            event.waitUntil(caches.open(SHELL).then((c) => c.put("./", copy)).catch(() => undefined));
          }
          return res;
        })
        .catch(() =>
          caches
            .match("./", { ignoreVary: true })
            .then((r) => r || caches.match(req, { ignoreVary: true }))
            .then((r) => r || Response.error())
        )
    );
    return;
  }

  event.respondWith(
    caches.open(SHELL).then((cache) =>
      cache.match(req, { ignoreVary: true }).then((hit) => {
        const net = fetch(req)
          .then(async (res) => {
            const cc = (res?.headers.get("cache-control") ?? "").toLowerCase();
            const volatile = /no-cache|no-store|max-age\s*=\s*0/.test(cc);
            const type = (res?.headers.get("content-type") ?? "").toLowerCase();
            const mimeOk = isExpectedAssetMime(req, url, type);
            if (res && res.ok && !volatile && mimeOk) {
              try {
                await cache.put(req, res.clone());
                await trimShellCache(cache);
              } catch {
                /* переполнение квоты не должно ломать успешный сетевой ответ */
              }
            }
            return res;
          })
          .catch(() => hit || Response.error());
        if (hit) {
          event.waitUntil(net);
          return hit;
        }
        return net;
      })
    )
  );
});

self.addEventListener("message", (e) => {
  if (e.data === "skipWaiting") self.skipWaiting();
  if (e.data === "clearAudio") caches.delete(AUDIO_CACHE);
  if (e.data === "clearImages") caches.delete(IMG_CACHE);
});
