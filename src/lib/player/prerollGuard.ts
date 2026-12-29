import { safeStorage } from "../safeStorage";

/**
 * Умная защита от серверной pre-roll рекламы (DFM / hostingradio.ru, radiodigital,
 * emgsound.ru, 101.ru, pcradio, revma.com, zeno.fm, Triton/StreamTheWorld и др.)
 * с самообучением по действиям пользователя.
 *
 * Как работает:
 * 1. Для прокси-маршрута (`/api/stream`): передаём `&skipAd=1`, и сам сервер на том же IP
 *    читает первые ~20 КБ (до 1.1 с) первого GET, закрывает сокет и сразу отдаёт чистый эфир.
 *    Это исключает проблему разных исходящих IP на Cloudflare/Vercel.
 * 2. Для прямого маршрута (без прокси): короткий GET с IP браузера (~750 мс) снимает cap.
 * 3. Самообучение: если пользователь перезапустил любую живую станцию в первые 25 секунд,
 *    её хост автоматически сохраняется в `pr.prerollHosts` и в следующий раз прогревается сам.
 */

const PREROLL_HOST_RE =
  /(?:^|\.)(?:hostingradio\.ru|emgsound\.ru|radiodigital\.[a-z]{2,}|digitalradio\.[a-z]{2,}|101\.ru|pcradio\.ru|streamtheworld\.com|tritondigital\.com|revma\.com|zeno\.fm|adswizz\.com|radiorecord\.ru|dfm\.ru|rusradio\.ru|europaplus\.ru|streamguys1?\.com)$/i;

const PREROLL_SUBSTR_RE = /radiodigital/i;

const LEARNED_KEY = "pr.prerollHosts.v1";
const LEARNED_LIMIT = 40;
/** Как долго считаем, что frequency-cap на хосте уже снят (4 минуты). */
const WARM_TTL_MS = 4 * 60_000;
const DIRECT_WARM_HOLD_MS = 750;
const DIRECT_WARM_TIMEOUT_MS = 1_600;
/** Окно быстрого перезапуска пользователем, по которому учим новый pre-roll хост (25 с). */
const QUICK_RESTART_WINDOW_MS = 25_000;

const warmedAt = new Map<string, number>();

function loadLearnedHosts(): Set<string> {
  const set = new Set<string>();
  try {
    const raw = safeStorage.getItem(LEARNED_KEY);
    if (!raw) return set;
    const arr = JSON.parse(raw) as unknown;
    if (Array.isArray(arr)) {
      for (const h of arr) {
        if (typeof h === "string" && h) set.add(h.toLowerCase());
      }
    }
  } catch {
    /* ignore */
  }
  return set;
}

const learnedHosts = loadLearnedHosts();

function persistLearnedHosts() {
  try {
    safeStorage.setItem(LEARNED_KEY, JSON.stringify([...learnedHosts].slice(-LEARNED_LIMIT)));
  } catch {
    /* ignore */
  }
}

let lastStartedHost = "";
let lastStartedAt = 0;

function unwrapStreamUrl(url: string): { rawUrl: string; viaProxy: boolean } {
  try {
    const parsed = new URL(url, typeof location !== "undefined" ? location.href : "http://localhost");
    if (parsed.pathname === "/api/stream") {
      const inner = parsed.searchParams.get("u");
      if (inner) return { rawUrl: inner, viaProxy: true };
    }
    return { rawUrl: parsed.href, viaProxy: false };
  } catch {
    return { rawUrl: url, viaProxy: false };
  }
}

function hostOf(url: string): string {
  const { rawUrl } = unwrapStreamUrl(url);
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function isPrerollHost(url: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  return PREROLL_HOST_RE.test(host) || PREROLL_SUBSTR_RE.test(host) || learnedHosts.has(host);
}

/** Запоминает старт живой станции для детекции быстрого ручного перезапуска (самообучение). */
export function recordLiveStationStart(url: string): void {
  const host = hostOf(url);
  if (!host) return;
  const now = Date.now();
  // Если пользователь повторно нажал на ту же станцию/хост в первые 25 секунд — учим хост!
  if (host === lastStartedHost && now - lastStartedAt > 1_200 && now - lastStartedAt < QUICK_RESTART_WINDOW_MS) {
    learnPrerollHost(host);
  }
  lastStartedHost = host;
  lastStartedAt = now;
}

/** Вызывается при ручном resume() после паузы: если пауза+старт случились в первые 25 с, учим хост. */
export function recordLiveStationQuickRestart(url: string): void {
  const host = hostOf(url);
  if (!host) return;
  const now = Date.now();
  if (host === lastStartedHost && now - lastStartedAt < QUICK_RESTART_WINDOW_MS) {
    learnPrerollHost(host);
  }
}

function learnPrerollHost(host: string): void {
  if (!host || PREROLL_HOST_RE.test(host) || PREROLL_SUBSTR_RE.test(host) || learnedHosts.has(host)) return;
  learnedHosts.add(host);
  persistLearnedHosts();
  console.info(`[preroll] learned host from quick restart: ${host}`);
}

/** Нужно ли добавить `&skipAd=1` к `/api/stream?u=...` для серверного прогрева с одного IP. */
export function shouldUseServerSkipAd(rawUrl: string): boolean {
  const host = hostOf(rawUrl);
  if (!host || !isPrerollHost(rawUrl)) return false;
  const cacheKey = `proxy:${host}`;
  const last = warmedAt.get(cacheKey) ?? 0;
  if (Date.now() - last < WARM_TTL_MS) return false;
  warmedAt.set(cacheKey, Date.now());
  console.info(`[preroll] server skipAd=1 -> ${host}`);
  return true;
}

/**
 * Клиентский прогрев для прямых потоков (без `/api/stream`).
 * Если URL идёт через `/api/stream`, клиентский прогрев не нужен — его делает сервер по `&skipAd=1`.
 */
export async function warmPrerollIfNeeded(targetUrl: string, signal?: AbortSignal): Promise<void> {
  if (!targetUrl || signal?.aborted) return;
  const { rawUrl, viaProxy } = unwrapStreamUrl(targetUrl);
  if (viaProxy) return;

  const host = hostOf(rawUrl);
  if (!host || !isPrerollHost(rawUrl)) return;

  const cacheKey = `direct:${host}`;
  const last = warmedAt.get(cacheKey) ?? 0;
  if (Date.now() - last < WARM_TTL_MS) return;

  const ctl = new AbortController();
  const onOuterAbort = () => ctl.abort();
  signal?.addEventListener("abort", onOuterAbort, { once: true });
  const timer = window.setTimeout(() => ctl.abort(), DIRECT_WARM_TIMEOUT_MS);
  const started = performance.now();

  try {
    await fetch(targetUrl, {
      method: "GET",
      mode: "no-cors",
      cache: "no-store",
      credentials: "omit",
      signal: ctl.signal,
    });
    // Держим соединение ~750 мс после ответа, чтобы сервер успел отдать начало ролика и выставить IP cap.
    await new Promise<void>((r) => setTimeout(r, DIRECT_WARM_HOLD_MS));
    ctl.abort();
    warmedAt.set(cacheKey, Date.now());
    console.info(`[preroll] direct warm done -> ${host} (${Math.round(performance.now() - started)}ms)`);
    if (!signal?.aborted) {
      await new Promise<void>((r) => setTimeout(r, 150));
    }
  } catch {
    /* таймаут или отмена — не мешаем основному воспроизведению */
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }
}
