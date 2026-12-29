/**
 * Прогрев сессии для радиохостов с серверным pre-roll (DFM / hostingradio.ru, radiodigital,
 * emgsound.ru, revma.com, zeno.fm, Triton/StreamTheWorld и др.).
 *
 * Эти серверы вставляют 15–30 с рекламы в реальном времени 1x при первом GET-подключении
 * с данного IP за последние несколько минут, сразу фиксируя frequency-cap на этот IP.
 * Короткий предварительный GET (получение заголовков + немедленное закрытие сокета)
 * снимает первичный pre-roll, и основной поток стартует сразу с живого эфира.
 */

const PREROLL_HOST_RE =
  /(?:^|\.)(?:hostingradio\.ru|emgsound\.ru|radiodigital\.[a-z]{2,}|digitalradio\.[a-z]{2,}|streamtheworld\.com|tritondigital\.com|revma\.com|zeno\.fm|adswizz\.com|radiorecord\.ru|dfm\.ru|rusradio\.ru|europaplus\.ru)$/i;

const PREROLL_SUBSTR_RE = /radiodigital/i;

/** Как долго считаем, что frequency-cap на хосте уже снят (4 минуты). */
const WARM_TTL_MS = 4 * 60_000;
const WARM_TIMEOUT_MS = 1_200;

const warmedAt = new Map<string, number>();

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

export function isPrerollHost(url: string): boolean {
  const { rawUrl } = unwrapStreamUrl(url);
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return PREROLL_HOST_RE.test(host) || PREROLL_SUBSTR_RE.test(host);
  } catch {
    return false;
  }
}

/**
 * Делает одноразовый короткий GET к pre-roll хосту, чтобы сервер засчитал первичное
 * подключение и отдал основной поток сразу с живого эфира.
 * Безопасен: не бросает ошибок, ограничен 1.2 с, кэшируется на 4 минуты на пару (маршрут + хост).
 */
export async function warmPrerollIfNeeded(targetUrl: string, signal?: AbortSignal): Promise<void> {
  if (!targetUrl || signal?.aborted) return;
  const { rawUrl, viaProxy } = unwrapStreamUrl(targetUrl);
  let host = "";
  try {
    host = new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return;
  }
  if (!PREROLL_HOST_RE.test(host) && !PREROLL_SUBSTR_RE.test(host)) return;

  const cacheKey = `${viaProxy ? "proxy" : "direct"}:${host}`;
  const last = warmedAt.get(cacheKey) ?? 0;
  if (Date.now() - last < WARM_TTL_MS) return;

  const ctl = new AbortController();
  const onOuterAbort = () => ctl.abort();
  signal?.addEventListener("abort", onOuterAbort, { once: true });
  const timer = window.setTimeout(() => ctl.abort(), WARM_TIMEOUT_MS);

  try {
    const res = await fetch(targetUrl, {
      method: "GET",
      mode: viaProxy ? "same-origin" : "no-cors",
      cache: "no-store",
      credentials: "omit",
      signal: ctl.signal,
    });
    if (viaProxy && res.body) {
      const reader = res.body.getReader();
      try {
        await Promise.race([
          reader.read(),
          new Promise<void>((r) => setTimeout(r, 250)),
        ]);
      } finally {
        void reader.cancel().catch(() => undefined);
      }
    } else {
      // Для opaque no-cors ответа заголовки 200 OK уже получены; даём серверу 180 мс зафиксировать сессию.
      await new Promise<void>((r) => setTimeout(r, 180));
      ctl.abort();
    }
    warmedAt.set(cacheKey, Date.now());
    if (!signal?.aborted) {
      await new Promise<void>((r) => setTimeout(r, 120));
    }
  } catch {
    /* таймаут или отмена — не мешаем основному воспроизведению */
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }
}
