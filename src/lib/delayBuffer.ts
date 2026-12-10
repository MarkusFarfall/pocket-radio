/**
 * «Машина времени» прямого эфира (Live Radio DVR / Time-Shift Engine).
 *
 * Поток читается fetch-ом (напрямую при наличии CORS или через same-origin релей /api/stream)
 * и непрерывно пишется в MediaSource (SourceBuffer), удерживая кольцевое окно до 90 секунд
 * позади живого края эфира:
 *  - При обычном включении (target = 0) звук стартует СРАЗУ без тишины (priming = false),
 *    а позади слушателя каждую секунду копится история эфира (до 90 с): можно в любой момент
 *    перемотать на −15 с / −30 с / −60 с, поставить живое радио на паузу (буфер продолжает
 *    писать эфир!) или перетащить ползунок времени и вернуться кнопкой «В ЭФИР (LIVE)».
 *  - При заданной целевой задержке (target > 0 в Настройках) дополнительно держит запас
 *    впереди позиции воспроизведения для защиты от провалов мобильной сети.
 *  - Параллельно хранит компактное кольцо сжатых фреймов с временными метками (~1.5–3 МБ),
 *    чтобы «Распознавание трека» мгновенно (за 0 сек ожидания!) брало чистый цифровой срез
 *    именно того момента эфира, который сейчас слышит пользователь — даже если он отмотал
 *    эфир на 30 секунд назад, чтобы поймать уже закончившийся трек!
 */

export type DelayFailReason = "cors" | "codec" | "unsupported";

export type SupportedStreamMime =
  | "audio/mpeg"
  | "audio/aac"
  | 'audio/ogg; codecs="opus"'
  | 'audio/ogg; codecs="vorbis"';

export interface DelayProgress {
  /** Сколько секунд звука в буфере впереди текущей точки воспроизведения (= отставание от живого края). */
  ahead: number;
  /** Сколько секунд истории доступно позади текущей точки для перемотки назад. */
  rewindable: number;
  /** Общая длительность доступного окна «Машины времени» (rewindable + ahead). */
  windowSec: number;
  /** Целевая анти-джиттер задержка из настроек (0 — живой край). */
  target: number;
  /** true — идёт первичное накопление целевой задержки (только если target > 1). */
  priming: boolean;
  /** Находится ли слушатель у живого края эфира (с учётом target). */
  atLiveEdge: boolean;
  /** true — слушатель сам отмотал эфир (только после этого показываем «Запись эфира · −N с», аудит №23). */
  detached: boolean;
}

export interface DelayEvents {
  onProgress?(p: DelayProgress): void;
  onStarted?(): void;
}

export interface StreamAudioSlice {
  bytes: Uint8Array;
  mime: string;
}

export interface DelayHandle {
  stop(): void;
  /** Сдвинуть позицию в живом буфере (например, -30, -15, +15). Возвращает true, если буфер сдвинут. */
  seekBy(deltaSec: number): boolean;
  /** Перейти на заданное отставание позади живого края (0 = LIVE, 30 = -30 с). */
  seekBehindLive(behindSec: number): boolean;
  /** Вернуться на самый свежий край эфира (с учётом target). */
  jumpToLive(): boolean;
  /** Текущий снимок окна «Машины времени». */
  getSnapshot(): DelayProgress;
  /** Получить срез сырых аудио-байтов вокруг текущей точки прослушивания для Shazam-распознавания. */
  getRecentAudioBytes(durationSec?: number): StreamAudioSlice | null;
}

export type DelaySetup =
  | { ok: true; handle: DelayHandle }
  | { ok: false; reason: DelayFailReason };

/** Глубина истории «Машины времени» позади живого края (в секундах). */
export const TIME_MACHINE_HISTORY_SEC = 90;
const MAX_PAUSED_AHEAD_SEC = 120;
const MAX_RAW_RING_BYTES = 3_200_000;
const WRITE_RETRY = [1200, 2500, 4500, 7500, 10000];
const POLL_MS = 350;

interface RawChunk {
  /** Монотонное время получения чанка (сек от старта потока). */
  streamSec: number;
  data: Uint8Array;
}

/** Определяем контейнер по первым байтам: ID3/MP3-кадры, ADTS(AAC) или Ogg (Opus/Vorbis). */
function sniffMime(bytes: Uint8Array, isSupported: (m: string) => boolean): SupportedStreamMime | null {
  if (bytes.length > 36 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    const headStr = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 512)));
    if (headStr.includes("OpusHead") && isSupported('audio/ogg; codecs="opus"')) {
      return 'audio/ogg; codecs="opus"';
    }
    if (headStr.includes("vorbis") && isSupported('audio/ogg; codecs="vorbis"')) {
      return 'audio/ogg; codecs="vorbis"';
    }
    if (isSupported('audio/ogg; codecs="opus"')) return 'audio/ogg; codecs="opus"';
    if (isSupported('audio/ogg; codecs="vorbis"')) return 'audio/ogg; codecs="vorbis"';
    return null;
  }

  let i = 0;
  if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
    i = 10 + size;
  }
  const limit = Math.min(bytes.length - 4, 12288);
  for (; i < limit; i++) {
    if (bytes[i] !== 0xff) continue;
    const b1 = bytes[i + 1];
    if ((b1 & 0xe0) !== 0xe0) continue;
    const mpegVer = (b1 >> 3) & 0x03;
    if (mpegVer === 1) continue; // reserved
    const layer = (b1 >> 1) & 0x03;
    if (layer === 0) {
      return isSupported("audio/aac") ? "audio/aac" : null;
    }
    const bitrateIdx = (bytes[i + 2] >> 4) & 0x0f;
    const srIdx = (bytes[i + 2] >> 2) & 0x03;
    if (bitrateIdx === 0x0f || srIdx === 0x03) continue;
    return isSupported("audio/mpeg") ? "audio/mpeg" : null;
  }
  return null;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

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
  return run(el, urls, Math.max(0, target), events, new AbortController(), ctor);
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
  let started = target <= 0.5;
  let retryIdx = 0;
  let urlIndex = 0;
  /** Если пользователь сам отмотал эфир назад или поставил на паузу, не притягиваем его к target. */
  let userDetachedFromLive = false;

  // Кольцо сжатых аудиочанков для мгновенного распознавания треков
  const rawRing: RawChunk[] = [];
  let rawRingBytes = 0;
  let initHeaderBytes: Uint8Array | null = null;
  let detectedMime: SupportedStreamMime | null = null;
  const startedWallMs = performance.now();

  const pushRawChunk = (chunk: Uint8Array) => {
    if (!chunk.byteLength) return;
    const copy = new Uint8Array(chunk.byteLength);
    copy.set(chunk);
    if (!initHeaderBytes && detectedMime?.startsWith("audio/ogg")) {
      initHeaderBytes = copy.slice(0, Math.min(copy.byteLength, 24_576));
    }
    const streamSec = (performance.now() - startedWallMs) / 1000;
    rawRing.push({ streamSec, data: copy });
    rawRingBytes += copy.byteLength;
    while (rawRing.length > 2 && rawRingBytes > MAX_RAW_RING_BYTES) {
      const dropped = rawRing.shift()!;
      rawRingBytes -= dropped.data.byteLength;
    }
  };

  const getBounds = () => {
    if (!el.buffered.length) return { start: 0, end: 0, hasBuffer: false };
    const start = el.buffered.start(0);
    const end = el.buffered.end(el.buffered.length - 1);
    return { start, end, hasBuffer: end > start };
  };

  const computeSnapshot = (): DelayProgress => {
    const { start, end, hasBuffer } = getBounds();
    if (!hasBuffer) {
      return {
        ahead: 0,
        rewindable: 0,
        windowSec: 0,
        target,
        priming: !started && target > 0.5,
        atLiveEdge: true,
        detached: false,
      };
    }
    const cur = Number.isFinite(el.currentTime) ? el.currentTime : end;
    const ahead = Math.max(0, end - cur);
    const rewindable = Math.max(0, cur - start);
    const windowSec = Math.max(0, end - start);
    const priming = !started && target > 0.5;
    const liveRef = Math.max(0, target);
    const atLiveEdge = !userDetachedFromLive && Math.abs(ahead - liveRef) <= 2.4 && !el.paused;
    return { ahead, rewindable, windowSec, target, priming, atLiveEdge, detached: userDetachedFromLive };
  };

  let lastEmitAt = 0;
  let lastAheadRound = -1;
  let lastWinRound = -1;
  let lastPriming: boolean | null = null;
  let lastAtLive: boolean | null = null;

  const emitSnapshot = (force = false) => {
    if (stopped) return;
    const snap = computeSnapshot();
    const now = performance.now();
    const aRound = Math.round(snap.ahead);
    const wRound = Math.round(snap.windowSec);
    const stateFlipped = snap.priming !== lastPriming || snap.atLiveEdge !== lastAtLive;
    if (!force && !stateFlipped) {
      if (now - lastEmitAt < 950) return;
      if (aRound === lastAheadRound && wRound === lastWinRound) return;
    }
    lastEmitAt = now;
    lastAheadRound = aRound;
    lastWinRound = wRound;
    lastPriming = snap.priming;
    lastAtLive = snap.atLiveEdge;
    events.onProgress?.({
      ...snap,
      ahead: Math.round(snap.ahead * 10) / 10,
      rewindable: Math.round(snap.rewindable * 10) / 10,
      windowSec: Math.round(snap.windowSec * 10) / 10,
    });
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    rawRing.length = 0;
    rawRingBytes = 0;
    initHeaderBytes = null;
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

  const seekBy = (deltaSec: number): boolean => {
    const { start, end, hasBuffer } = getBounds();
    if (stopped || !hasBuffer) return false;
    const liveTarget = Math.max(start, end - Math.max(0.28, target));
    const cur = Number.isFinite(el.currentTime) ? el.currentTime : liveTarget;
    const clamped = Math.min(liveTarget, Math.max(start + 0.12, cur + deltaSec));
    try {
      el.currentTime = clamped;
      userDetachedFromLive = liveTarget - clamped > 1.8;
      emitSnapshot(true);
      return true;
    } catch {
      return false;
    }
  };

  const seekBehindLive = (behindSec: number): boolean => {
    const { start, end, hasBuffer } = getBounds();
    if (stopped || !hasBuffer) return false;
    const minBehind = Math.max(0.25, target);
    const desired = end - Math.max(minBehind, behindSec);
    const clamped = Math.min(end - minBehind, Math.max(start + 0.12, desired));
    try {
      el.currentTime = clamped;
      userDetachedFromLive = end - clamped > Math.max(1.8, target + 1.5);
      emitSnapshot(true);
      return true;
    } catch {
      return false;
    }
  };

  const jumpToLive = (): boolean => {
    const { start, end, hasBuffer } = getBounds();
    if (stopped || !hasBuffer) return false;
    const livePos = Math.max(start + 0.08, end - Math.max(0.32, target));
    try {
      el.currentTime = livePos;
      userDetachedFromLive = false;
      emitSnapshot(true);
      return true;
    } catch {
      return false;
    }
  };

  const getRecentAudioBytes = (durationSec = 10): StreamAudioSlice | null => {
    if (!detectedMime || rawRing.length === 0) return null;
    const snap = computeSnapshot();
    const latestSec = rawRing[rawRing.length - 1].streamSec;
    // Берём срез именно вокруг точки, которую сейчас слышит слушатель (с учётом перемотки назад!)
    const hearEndSec = Math.max(0, latestSec - snap.ahead);
    const hearStartSec = Math.max(0, hearEndSec - durationSec);
    let selected = rawRing.filter((c) => c.streamSec >= hearStartSec - 0.5 && c.streamSec <= hearEndSec + 0.8);
    if (selected.length < 2) {
      // Если только что включили станцию — берём последние накопленные чанки
      const fallbackStart = Math.max(0, latestSec - durationSec);
      selected = rawRing.filter((c) => c.streamSec >= fallbackStart);
    }
    if (!selected.length) return null;

    const needOggHeader = detectedMime.startsWith("audio/ogg") && initHeaderBytes && selected[0] !== rawRing[0];
    let totalLen = needOggHeader ? initHeaderBytes!.byteLength : 0;
    for (const c of selected) totalLen += c.data.byteLength;
    if (totalLen < 4096) return null;

    const out = new Uint8Array(totalLen);
    let offset = 0;
    if (needOggHeader && initHeaderBytes) {
      out.set(initHeaderBytes, 0);
      offset += initHeaderBytes.byteLength;
    }
    for (const c of selected) {
      out.set(c.data, offset);
      offset += c.data.byteLength;
    }
    return { bytes: out, mime: detectedMime };
  };

  const trimOldHistory = () =>
    new Promise<void>((resolve) => {
      if (stopped || !sb || sb.updating || !el.buffered.length) {
        resolve();
        return;
      }
      const start = el.buffered.start(0);
      const end = el.buffered.end(el.buffered.length - 1);
      // Храним полные 90+ секунд позади живого края (но не режем впереди текущей точки слушателя!)
      const maxKeepCut = end - (TIME_MACHINE_HISTORY_SEC + 8);
      const safeBeforePlayhead = el.currentTime - 6;
      const cut = Math.min(maxKeepCut, safeBeforePlayhead);
      if (cut <= start + 4) {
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
      if (sb.updating) {
        sb.addEventListener(
          "updateend",
          () => {
            if (stopped || !sb) {
              resolve();
              return;
            }
            sb.addEventListener("updateend", () => resolve(), { once: true });
            try {
              sb.appendBuffer(data as BufferSource);
            } catch (err) {
              reject(err);
            }
          },
          { once: true }
        );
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
    pushRawChunk(data);
    const { start, end, hasBuffer } = getBounds();
    if (started && hasBuffer && end - start > TIME_MACHINE_HISTORY_SEC + 14) {
      await trimOldHistory();
    }
    try {
      await appendRaw(data);
    } catch (e) {
      if ((e as DOMException | undefined)?.name === "QuotaExceededError") {
        // Экстренная расчистка старого хвоста при нехватке квоты браузера
        if (!stopped && sb && !sb.updating && el.buffered.length) {
          const s0 = el.buffered.start(0);
          const emergencyCut = Math.max(s0 + 10, el.currentTime - 32);
          if (emergencyCut > s0 + 1) {
            await new Promise<void>((r) => {
              sb!.addEventListener("updateend", () => r(), { once: true });
              try {
                sb!.remove(s0, emergencyCut);
              } catch {
                r();
              }
            });
          }
        }
        await appendRaw(data);
        return;
      }
      throw e;
    }
  };

  try {
    // --- Фаза 1: первый кусок → определение контейнера ---
    let pending: Uint8Array | null = null;
    let mime: SupportedStreamMime | null = null;
    let connected = false;
    for (let attempt = 0; attempt < urls.length && !stopped && !mime; attempt++) {
      const probeAbort = new AbortController();
      const onMainAbort = () => probeAbort.abort();
      ctl.signal.addEventListener("abort", onMainAbort, { once: true });
      const probeTimer = window.setTimeout(() => probeAbort.abort(), 4500);
      try {
        const res = await fetch(urls[attempt], { cache: "no-store", credentials: "omit", signal: probeAbort.signal });
        if (!res.ok || !res.body) throw new TypeError(String(res.status));
        clearTimeout(probeTimer);
        ctl.signal.removeEventListener("abort", onMainAbort);
        urlIndex = attempt;
        connected = true;
        reader = res.body.getReader();
        let acc: Uint8Array = new Uint8Array(0);
        for (let probe = 0; probe < 7 && !mime; probe++) {
          const { done, value } = await reader.read();
          if (stopped) return { ok: false, reason: "unsupported" };
          if (done) break;
          acc = acc.length ? concat(acc, value) : value;
          mime = sniffMime(acc, (m) => MS.isTypeSupported(m));
        }
        if (mime) pending = acc;
        else {
          try { await reader.cancel(); } catch { /* ignore */ }
          reader = null;
        }
      } catch {
        clearTimeout(probeTimer);
        ctl.signal.removeEventListener("abort", onMainAbort);
        /* пробуем следующий адрес (например, /api/stream релей) */
      }
    }
    if (stopped) return { ok: false, reason: "unsupported" };
    if (!mime || !pending) return { ok: false, reason: connected ? "codec" : "cors" };
    detectedMime = mime;

    // --- Фаза 2: MediaSource → SourceBuffer → непрерывная запись ---
    const opened = await new Promise<boolean>((resolve) => {
      const t = window.setTimeout(() => resolve(false), 1500);
      source.addEventListener(
        "sourceopen",
        () => {
          clearTimeout(t);
          resolve(true);
        },
        { once: true }
      );
      el.src = realObjectUrl;
      el.load();
    });
    if (!opened || stopped) {
      stop();
      return { ok: false, reason: "unsupported" };
    }
    sb = source.addSourceBuffer(mime);
    if (mime === "audio/mpeg" || mime === "audio/aac") {
      try {
        sb.mode = "sequence";
      } catch {
        /* segments mode тоже работает */
      }
    }

    if (!started) {
      try {
        el.pause();
      } catch {
        /* ignore */
      }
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
          // Если слушатель поставил живой эфир на долгую паузу и буфер уже накопил 120 с впереди —
          // притормаживаем чтение, чтобы не переполнять память.
          if (el.paused && started) {
            const { end, hasBuffer } = getBounds();
            if (hasBuffer && end - el.currentTime > MAX_PAUSED_AHEAD_SEC) {
              userDetachedFromLive = true;
              await new Promise((r) => setTimeout(r, 600));
              continue;
            }
          }
          const { done, value } = await reader!.read();
          if (stopped) return;
          if (done || !value?.length) throw new TypeError("stream ended");
          retryIdx = 0;
          await append(value);
        } catch {
          if (stopped) return;
          await new Promise((r) => setTimeout(r, WRITE_RETRY[Math.min(retryIdx++, WRITE_RETRY.length - 1)]));
          if (stopped) return;
          try {
            reader = null;
            const res = await fetch(urls[urlIndex], { cache: "no-store", credentials: "omit", signal: ctl.signal });
            if (!res.ok || !res.body) throw new TypeError(String(res.status));
            reader = res.body.getReader();
          } catch {
            /* повторим по лестнице бэкоффа */
          }
        }
      }
    })();

    // --- Фаза 3: слежение за окном «Машины времени» ---
    monitor = window.setInterval(() => {
      if (stopped || !el.buffered.length) return;
      const start = el.buffered.start(0);
      const end = el.buffered.end(el.buffered.length - 1);
      const ahead = end - el.currentTime;

      if (!started) {
        if (!el.paused) {
          try {
            el.pause();
          } catch {
            /* ignore */
          }
        }
        emitSnapshot();
        if (ahead >= target) {
          try {
            el.currentTime = Math.max(0, end - target);
          } catch {
            /* ignore */
          }
          started = true;
          void el
            .play()
            .then(() => events.onStarted?.())
            .catch(() => undefined);
        }
        return;
      }

      if (el.paused) {
        if (ahead > 2.2) userDetachedFromLive = true;
        emitSnapshot();
        return;
      }

      // Если из-за долгой паузы хвост буфера уехал вперёд текущей точки — мягко догоняем край хвоста
      if (el.currentTime < start - 0.25) {
        try {
          el.currentTime = start + 0.1;
        } catch {
          /* ignore */
        }
      }

      // Если пользователь НЕ отматывал эфир вручную, а только задал фиксированный target > 0,
      // корректируем сильный дрейф (> target + 6 с), не мешая ручной перемотке назад!
      if (!userDetachedFromLive && target > 0 && ahead > target + 6 && end - target > start) {
        try {
          el.currentTime = end - target;
        } catch {
          /* ignore */
        }
      }

      emitSnapshot();
    }, POLL_MS);

    return {
      ok: true,
      handle: {
        stop,
        seekBy,
        seekBehindLive,
        jumpToLive,
        getSnapshot: computeSnapshot,
        getRecentAudioBytes,
      },
    };
  } catch {
    stop();
    return { ok: false, reason: "unsupported" };
  }
}
