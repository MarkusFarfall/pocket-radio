import { safeStorage } from "../safeStorage";

/**
 * Точечная защита от серверной pre-roll рекламы только для подтверждённых хостов
 * с IP frequency-cap (DFM / hostingradio.ru, emgsound.ru, radiodigital, 101.ru и др.).
 *
 * Работает исключительно на стороне прокси (`/api/stream?u=...&skipAd=1`) ДО начала
 * воспроизведения в браузере: никаких клиентских «прогревов», авто-обучения на ложных
 * паузах и прыжков `currentTime` во время уже идущей музыки.
 */

const VERIFIED_PREROLL_HOST_RE =
  /(?:^|\.)(?:hostingradio\.ru|emgsound\.ru|radiodigital\.[a-z]{2,}|digitalradio\.[a-z]{2,}|101\.ru|pcradio\.ru|dfm\.ru|rusradio\.ru|europaplus\.ru)$/i;

const PREROLL_SUBSTR_RE = /radiodigital/i;

const LEGACY_LEARNED_KEY = "pr.prerollHosts.v1";
/** Как долго считаем, что frequency-cap на хосте уже снят (4 минуты). */
const WARM_TTL_MS = 4 * 60_000;

const warmedAt = new Map<string, number>();

// Очищаем старый список «самообученных» хостов, чтобы обычные станции не замедлялись.
try {
  safeStorage.removeItem(LEGACY_LEARNED_KEY);
} catch {
  /* ignore */
}

function hostOf(url: string): string {
  try {
    const parsed = new URL(url, typeof location !== "undefined" ? location.href : "http://localhost");
    if (parsed.pathname === "/api/stream") {
      const inner = parsed.searchParams.get("u");
      if (inner) return new URL(inner).hostname.toLowerCase();
    }
    return parsed.hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function isPrerollHost(url: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  return VERIFIED_PREROLL_HOST_RE.test(host) || PREROLL_SUBSTR_RE.test(host);
}

/** Нужно ли добавить `&skipAd=1` к `/api/stream?u=...` для серверного прогрева с одного IP. */
export function shouldUseServerSkipAd(rawUrl: string): boolean {
  const host = hostOf(rawUrl);
  if (!host || !isPrerollHost(rawUrl)) return false;
  const cacheKey = `proxy:${host}`;
  const last = warmedAt.get(cacheKey) ?? 0;
  if (Date.now() - last < WARM_TTL_MS) return false;
  warmedAt.set(cacheKey, Date.now());
  return true;
}

/** Убирает `&skipAd=1` из URL прокси для последующих реконнектов. */
export function stripSkipAdParam(url: string): string {
  if (!url.includes("skipAd=1")) return url;
  return url.replace(/[?&]skipAd=1\b/g, (m) => (m.startsWith("?") ? "?" : "")).replace(/\?&/, "?").replace(/\?$/, "");
}
