/**
 * Отложенное прослушивание live-потока (time-shift).
 *
 * Поток читается fetch-ом и пишется в MediaSource, а аудиоэлемент играет с отставанием
 * в target секунд от «живого» края. Пока в буфере есть запас, короткие сбои сети
 * не слышны вообще: звук идёт из уже скачанного, а запись в буфер догоняет фоном
 * по лестнице бэкоффа. Скачок вперёд случается только если сеть молчала дольше
 * самой задержки (в буфере образовалась «дыра» — перепрыгиваем на живой край).
 *
 * Ограничения браузера, из-за которых движок может не стартовать (плеер тогда
 * откатывается к обычному воспроизведению):
 *  - байты потока должно быть можно читать из JS: нужен CORS у источника или same-origin прокси;
 *  - контейнер должен поддерживать MediaSource этого браузера (MP3, AAC/ADTS).
 */

export type DelayFailReason = "cors" | "codec" | "unsupported";

export interface DelayProgress {
  /** Сколько секунд звука в буфере впереди позиции воспроизведения. */
  ahead: number;
  target: number;
  /** true — идёт накопление буфера до целевой задержки (тишина до старта). */
  priming: boolean;
}

export interface DelayEvents {
  onProgress?(p: DelayProgress): void;
  onStarted?(): void;
}

export interface DelayHandle {
  stop(): void;
}

export type DelaySetup =
  | { ok: true; handle: DelayHandle }
  | { ok: false; reason: DelayFailReason };

const WRITE_RETRY = [1500, 3000, 5000, 8000, 10000];
const POLL_MS = 500;

/** Определяем контейнер по первым байтам: ID3/MP3-кадры или ADTS(AAC). */
function sniffMime(bytes: Uint8Array): "audio/mpeg" | "audio/aac" | null {
  let i = 0;
  if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
    i = 10 + size;
  }
  const limit = Math.min(bytes.length - 1, 8192);
  for (; i < limit; i++) {
    if (bytes[i] !== 0xff) continue;
    const b = bytes[i + 1];
    if ((b & 0xe0) !== 0xe0) continue;
    const layer = (b >> 1) & 0x03;
    if (layer === 0) return "audio/aac"; // ADTS
    return "audio/mpeg"; // MPEG audio (layer 1/2/3)
  }
  return null;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/**
 * Запускает отложенное воспроизведение: качает urls[0] (при failing —(urls[n]) по очереди)
 * в MediaSource и ведёт playhead на target секунд позади живого края.
 * Возвращает ok:false, если движок не смог стартовать (плеер plays normally).
 */
type MediaSourceCtor = typeof MediaSource;

function getMediaSourceCtor(): { MS: MediaSourceCtor; managed: boolean } | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { MediaSource?: MediaSourceCtor; ManagedMediaSource?: MediaSourceCtor };
  if (w.MediaSource && typeof w.MediaSource.isTypeSupported === "function") {
    return { MS: w.MediaSource, managed: false };
  }
  if (w.ManagedMediaSource && typeof w.ManagedMediaSource.isTypeSupported === "function") {
    return { MS: w.ManagedMediaSource, managed: true };
  }
  return null;
}

export async function startDelayed(
  el: HTMLAudioElement,
  urls: string[],
  target: number,
  events: DelayEvents = {}
): Promise<DelaySetup> {
  const ctor = getMediaSourceCtor();
  if (!ctor) return { ok: false, reason: "unsupported" };
  return run(el, urls, target, events, new AbortController(), ctor);
}

async function run(
  el: HTMLAudioElement,
  urls: string[],
  target: number,
  events: DelayEvents,
  ctl: AbortController,
  ctor: { MS: MediaSourceCtor; managed: boolean }
): Promise<DelaySetup> {
  const { MS, managed } = ctor;
  const source = new MS();
  if (managed) {
    try {
      (el as HTMLAudioElement & { disableRemotePlayback?: boolean }).disableRemotePlayback = true;
    } catch {
      /* ignore */
    }
  }
  const realObjectUrl = URL.createObjectURL(source);
  let stopped = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let sb: SourceBuffer | null = null;
  let monitor = 0;
  let started = false;
  let retryIdx = 0;
  let urlIndex = 0;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    ctl.abort();
    try {
      void reader?.cancel().catch(() => undefined);
    } catch {
      /* уже отменён */
    }
    if (monitor) clearInterval(monitor);
    try {
      el.removeAttribute("src");
      el.load();
    } catch {
      /* элемент уже разобран */
    }
    setTimeout(() => URL.revokeObjectURL(realObjectUrl), 5000);
  };

  const trimPlayed = (keepBehindSec: number) =>
    new Promise<void>((resolve) => {
      if (stopped || !sb || sb.updating || !el.buffered.length) {
        resolve();
        return;
      }
      const start = el.buffered.start(0);
      const cut = el.currentTime - keepBehindSec;
      if (cut <= start + 2) {
        resolve();
        return;
      }
      sb.addEventListener("updateend", () => resolve(), { once: true });
      try {
        sb.remove(start, cut);
      } catch {
        resolve();
      }
    });

  const appendRaw = (data: Uint8Array) =>
    new Promise<void>((resolve, reject) => {
      if (stopped || !sb) {
        resolve();
        return;
      }
      sb.addEventListener("updateend", () => resolve(), { once: true });
      try {
        sb.appendBuffer(data as BufferSource);
      } catch (e) {
        reject(e);
      }
    });

  const append = async (data: Uint8Array) => {
    if (stopped || !sb) return;
    // Не даём SourceBuffer разрастаться до QuotaExceededError при многочасовом эфире
    if (started && el.buffered.length && el.currentTime - el.buffered.start(0) > 40) {
      await trimPlayed(15);
    }
    try {
      await appendRaw(data);
    } catch (e) {
      if ((e as DOMException | undefined)?.name === "QuotaExceededError") {
        await trimPlayed(4);
        await appendRaw(data);
        return;
      }
      throw e;
    }
  };

  try {
    // --- Фаза 1: первый кусок → кодек ---
    let pending: Uint8Array | null = null;
    let mime: "audio/mpeg" | "audio/aac" | null = null;
    let connected = false;
    for (let attempt = 0; attempt < urls.length && !stopped && !mime; attempt++) {
      try {
        const res = await fetch(urls[attempt], { cache: "no-store", credentials: "omit", signal: ctl.signal });
        if (!res.ok || !res.body) throw new TypeError(String(res.status));
        urlIndex = attempt;
        connected = true;
        reader = res.body.getReader();
        let acc: Uint8Array = new Uint8Array(0);
        for (let probe = 0; probe < 6 && !mime; probe++) {
          const { done, value } = await reader.read();
          if (stopped) return { ok: false, reason: "unsupported" };
          if (done) break;
          acc = acc.length ? concat(acc, value) : value;
          mime = sniffMime(acc);
        }
        if (mime) pending = acc;
      } catch {
        /* пробуем следующий адрес */
      }
    }
    if (stopped) return { ok: false, reason: "unsupported" };
    if (!mime || !pending) return { ok: false, reason: connected ? "codec" : "cors" };
    if (!MS.isTypeSupported(mime)) return { ok: false, reason: "codec" };

    // --- Фаза 2: MediaSource → SourceBuffer → непрерывная запись ---
    const opened = new Promise<void>((resolve) => {
      source.addEventListener("sourceopen", () => resolve(), { once: true });
    });
    el.src = realObjectUrl;
    el.load();
    await opened;
    if (stopped) return { ok: false, reason: "unsupported" };
    sb = source.addSourceBuffer(mime);
    // Пока буфер копится, элемент держим на паузе: живой поток не может отдать
    // будущее аудио раньше времени, и если играть сразу — буфер съедается так же
    // быстро, как рождается, и задержка никогда не набирается.
    try {
      el.pause();
    } catch {
      /* ignore */
    }

    void (async () => {
      if (pending) {
        try {
          await append(pending);
        } catch {
          return;
        }
        pending = null;
      }
      while (!stopped) {
        try {
          const { done, value } = await reader!.read();
          if (stopped) return;
          if (done || !value?.length) throw new TypeError("stream ended");
          retryIdx = 0;
          await append(value);
        } catch {
          if (stopped) return;
          // сеть/сервер пропали: звук продолжается из буфера, запись догоняет позже
          await new Promise((r) => setTimeout(r, WRITE_RETRY[Math.min(retryIdx++, WRITE_RETRY.length - 1)]));
          if (stopped) return;
          try {
            reader = null;
            const res = await fetch(urls[urlIndex], { cache: "no-store", credentials: "omit", signal: ctl.signal });
            if (!res.ok || !res.body) throw new TypeError(String(res.status));
            reader = res.body.getReader();
          } catch {
            /* повторим по лестнице */
          }
        }
      }
    })();

    // --- Фаза 3: слежение за буфером: накопление → удержание отставания → прыжки через дырки ---
    monitor = window.setInterval(() => {
      if (stopped || !el.buffered.length) return;
      const start = el.buffered.start(0);
      const end = el.buffered.end(el.buffered.length - 1);
      const ahead = end - el.currentTime;
      if (!started) {
        // случайный play() мимо наших флагов — гасим, пока не набрана задержка
        if (!el.paused) {
          try {
            el.pause();
          } catch {
            /* ignore */
          }
        }
        events.onProgress?.({ ahead, target, priming: true });
        if (ahead >= target) {
          try {
            el.currentTime = Math.max(0, end - target);
          } catch {
            /* ещё не ищется */
          }
          started = true;
          void el
            .play()
            .then(() => events.onStarted?.())
            .catch(() => undefined);
        }
        return;
      }
      if (el.currentTime < start - 0.25) {
        try {
          el.currentTime = start + 0.05;
        } catch {
          /* ignore */
        }
      }
      if (ahead > target + 1.5 && end - target > start) {
        try {
          el.currentTime = end - target;
        } catch {
          /* ignore */
        }
      }
      events.onProgress?.({ ahead: end - el.currentTime, target, priming: false });
    }, POLL_MS);

    return { ok: true, handle: { stop } };
  } catch {
    stop();
    return { ok: false, reason: "unsupported" };
  }
}
