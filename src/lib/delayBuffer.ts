import { LiveBuffer } from "./player/liveBuffer";
import { warmPrerollIfNeeded } from "./player/prerollGuard";

/**
 * «Машина времени» прямого эфира (Live Radio DVR / Time-Shift Engine).
 *
 * Поток читается fetch-ом (напрямую при наличии CORS или через same-origin релей /api/stream)
 * и непрерывно пишется в MediaSource (SourceBuffer), удерживая кольцевое окно до 90 секунд
 * позади живого края эфира. Звук стартует сразу, без тишины и без «набора буфера»;
 * позади слушателя каждую секунду копится история эфира (до 90 с): можно в любой момент
 * перемотать на −15 с / −30 с и вернуться кнопкой «В эфир» (jumpToLive).
 *  - «На краю» (atLiveEdge) — слушатель не отматывал эфир вручную. Естественный запас
 *    буфера впереди (~несколько секунд) — это не отмотка: при возврате в эфир и при
 *    перемотке вперёд позиция ставится на LIVE_LAG_SEC от свежего края данных.
 *  - Пауза — не забота буфера: плеер при паузе останавливает поток целиком (движок
 *    останавливают через handle.stop()), а «Play» подключается к свежему эфиру.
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
  /** Отставание слушателя от края эфира в секундах (0 — прямо в эфире, 30 — «−30 с»). */
  behind: number;
  /** Находится ли слушатель у живого края эфира (не отматывал вручную). */
  atLiveEdge: boolean;
  /** true — слушатель сам отмотал эфир (только после этого показываем «Запись эфира · −N с», аудит №23). */
  detached: boolean;
}

export interface DelayEvents {
  signal?: AbortSignal;
  onDisconnect?(): void;
  onProgress?(p: DelayProgress): void;
}

export interface StreamAudioSlice {
  bytes: Uint8Array;
  mime: string;
}

export interface DelayHandle {
  stop(): void;
  readonly disconnected: boolean;
  reconnect(): Promise<void>;
  cancelReconnect(): void;
  networkChanged(): void;
  /** Сдвинуть позицию в живом буфере (например, -30, -15, +15). Возвращает true, если буфер сдвинут. */
  seekBy(deltaSec: number): boolean;
  /** Перейти на заданное отставание позади живого края (0 = LIVE, 30 = -30 с). */
  seekBehindLive(behindSec: number): boolean;
  /** Вернуться на самый свежий край эфира. */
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
const MAX_RAW_RING_BYTES = 3_200_000;
const POLL_MS = 350;

/** Естественный запас буфера впереди на краю эфира, если он ещё не измерен. */
const DEFAULT_NATURAL_LAG = 2.5;
/** Верхняя граница естественного запаса: больше — уже не «на краю», догоняем. */
const NATURAL_LAG_MAX = 10;
/** Допуск «слушатель на краю» при перемотке вперёд. */
const EDGE_SLACK = 1.5;
/** Насколько естественный запас может превысить измеренный, прежде чем догоняем край. */
const CATCHUP_EXTRA = 6;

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
  events: DelayEvents = {}
): Promise<DelaySetup> {
  const ctor = getMediaSourceCtor();
  if (!ctor) return { ok: false, reason: "unsupported" };
  return run(el, urls, events, new AbortController(), ctor);
}

async function run(
  el: HTMLAudioElement,
  urls: string[],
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
  let disconnected = false;
  let lastDataAt = performance.now();
  let routeChangedAt = -Infinity;
  let reconnecting: AbortController | null = null;
  let activeFetchAbort: AbortController | null = null;
  let sbChain: Promise<unknown> = Promise.resolve();
  const enqueueSb = <T,>(fn: () => Promise<T>): Promise<T> => {
    const next = sbChain.then(fn, fn);
    sbChain = next.catch(() => undefined);
    return next;
  };
  const protection = new LiveBuffer();
  let played = false;
  let holdMs = 0;
  let releaseHold: (() => void) | null = null;
  const clearHold = () => {
    holdMs = 0;
    releaseHold?.();
  };
  const onPlaying = () => {
    played = true;
    clearHold();
  };
  const onWaiting = () => {
    if (!played || el.paused || el.seeking || userDetachedFromLive || releaseHold || holdMs) return;
    if (getBounds().end - el.currentTime < 0.4) holdMs = protection.underrun(performance.now());
  };
  let urlIndex = 0;
  /** Если пользователь сам отмотал эфир назад, не притягиваем его к живому краю (atLiveEdge=false). */
  let userDetachedFromLive = false;

  // Кольцо сжатых аудиочанков для мгновенного распознавания треков
  const rawRing: RawChunk[] = [];
  let rawRingBytes = 0;
  let initHeaderBytes: Uint8Array | null = null;
  let detectedMime: SupportedStreamMime | null = null;
  let lastMediaSec = 0;

  const pushRawChunk = (chunk: Uint8Array) => {
    if (stopped || !chunk.byteLength) return;
    const copy = new Uint8Array(chunk.byteLength);
    copy.set(chunk);
    if (!initHeaderBytes && detectedMime?.startsWith("audio/ogg")) {
      initHeaderBytes = copy.slice(0, Math.min(copy.byteLength, 24_576));
    }
    const streamSec = el.buffered.length ? el.buffered.end(el.buffered.length - 1) : lastMediaSec;
    lastMediaSec = Math.max(lastMediaSec, streamSec);
    rawRing.push({ streamSec: lastMediaSec, data: copy });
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

  /**
   * Естественный запас данных впереди на живом краю: измеряется, пока слушатель
   * «на краю» и ничего не двигал. Это и есть настоящая точка «прямого эфира»
   * (ahead ≈ naturalLag), а не ahead ≈ 0 — поэтому behind/atLiveEdge не зависят от target.
   */
  let naturalLag = DEFAULT_NATURAL_LAG;
  let lagSamples = 0;

  const computeSnapshot = (): DelayProgress => {
    const { start, end, hasBuffer } = getBounds();
    if (!hasBuffer) {
      return {
        ahead: 0,
        rewindable: 0,
        windowSec: 0,
        behind: 0,
        atLiveEdge: true,
        detached: false,
      };
    }
    const cur = Number.isFinite(el.currentTime) ? el.currentTime : end;
    const ahead = Math.max(0, end - cur);
    const rewindable = Math.max(0, cur - start);
    const windowSec = Math.max(0, end - start);
    const behind = Math.max(0, ahead - naturalLag);
    // Край эфира — это «слушатель не отматывал вручную и не на паузе»: естественный
    // запас впереди (ahead) — не отмотка, он есть always из-за скорости потока.
    const atLiveEdge = !userDetachedFromLive && !el.paused;
    return { ahead, rewindable, windowSec, behind, atLiveEdge, detached: userDetachedFromLive };
  };

  let lastEmitAt = 0;
  let lastAheadRound = -1;
  let lastWinRound = -1;
  let lastDetached: boolean | null = null;
  let lastAtLive: boolean | null = null;

  const emitSnapshot = (force = false) => {
    if (stopped) return;
    const snap = computeSnapshot();
    const now = performance.now();
    const aRound = Math.round(snap.ahead);
    const wRound = Math.round(snap.windowSec);
    const stateFlipped = snap.detached !== lastDetached || snap.atLiveEdge !== lastAtLive;
    if (!force && !stateFlipped) {
      if (now - lastEmitAt < 950) return;
      if (aRound === lastAheadRound && wRound === lastWinRound) return;
    }
    lastEmitAt = now;
    lastAheadRound = aRound;
    lastWinRound = wRound;
    lastDetached = snap.detached;
    lastAtLive = snap.atLiveEdge;
    events.onProgress?.({
      ...snap,
      ahead: Math.round(snap.ahead * 10) / 10,
      rewindable: Math.round(snap.rewindable * 10) / 10,
      windowSec: Math.round(snap.windowSec * 10) / 10,
      behind: Math.round(snap.behind * 10) / 10,
    });
  };

  let monitorVisibility: (() => void) | undefined;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    events.signal?.removeEventListener("abort", stop);
    rawRing.length = 0;
    rawRingBytes = 0;
    initHeaderBytes = null;
    ctl.abort();
    activeFetchAbort?.abort();
    reconnecting?.abort();
    clearHold();
    el.removeEventListener("playing", onPlaying);
    el.removeEventListener("waiting", onWaiting);
    el.removeEventListener("seeking", clearHold);
    if (monitorVisibility) document.removeEventListener("visibilitychange", monitorVisibility);
    try {
      void reader?.cancel().catch(() => undefined);
    } catch {
      /* уже отменён */
    }
    if (monitor) clearInterval(monitor);
    try {
      if (el.getAttribute("src") === realObjectUrl) {
        el.removeAttribute("src");
        el.load();
      }
    } catch {
      /* элемент уже разобран */
    }
    setTimeout(() => URL.revokeObjectURL(realObjectUrl), 5000);
  };

  /** Позиция у самого свежего края данных (с крошечным запасом на джиттер). */
  const edgePos = (end: number, start: number) => Math.max(start + 0.12, end - 0.35);

  /** Отставание позиции от края эфира с поправкой на естественный запас буфера («behind»). */
  const behindOf = (end: number, pos: number) => Math.max(0, end - pos - naturalLag);

  const seekBy = (deltaSec: number): boolean => {
    const { start, end, hasBuffer } = getBounds();
    if (stopped || !hasBuffer) return false;
    const liveTarget = edgePos(end, start);
    const cur = Number.isFinite(el.currentTime) ? el.currentTime : liveTarget;
    const clamped = Math.min(liveTarget, Math.max(start + 0.12, cur + deltaSec));
    try {
      el.currentTime = clamped;
      // Догоняем вперёд до самого свежего края — это всё ещё прямой эфир.
      userDetachedFromLive = behindOf(end, clamped) > EDGE_SLACK;
      emitSnapshot(true);
      return true;
    } catch {
      return false;
    }
  };

  const seekBehindLive = (behindSec: number): boolean => {
    const { start, end, hasBuffer } = getBounds();
    if (stopped || !hasBuffer) return false;
    // «Назад на N секунд» — от того места, где слушатель сейчас (на краю это ahead ≈ naturalLag).
    const desired = end - Math.max(0.35, behindSec + naturalLag);
    const clamped = Math.min(edgePos(end, start), Math.max(start + 0.12, desired));
    try {
      el.currentTime = clamped;
      userDetachedFromLive = behindOf(end, clamped) > EDGE_SLACK;
      emitSnapshot(true);
      return true;
    } catch {
      return false;
    }
  };

  const jumpToLive = (): boolean => {
    const { start, end, hasBuffer } = getBounds();
    if (stopped || !hasBuffer) return false;
    const livePos = edgePos(end, start);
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
    // Берём срез именно вокруг точки, которую сейчас слышит слушатель (в медиа-шкале буфера, с учётом перемотки назад!)
    const hearEndSec =
      Number.isFinite(el.currentTime) && el.buffered.length
        ? Math.min(latestSec, el.currentTime)
        : Math.max(0, latestSec - snap.ahead);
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

  const waitUpdateEnd = (buffer: SourceBuffer) =>
    new Promise<void>((resolve) => {
      if (stopped || !buffer.updating) {
        resolve();
        return;
      }
      const onUpdateEnd = () => {
        buffer.removeEventListener("updateend", onUpdateEnd);
        ctl.signal.removeEventListener("abort", onUpdateEnd);
        resolve();
      };
      buffer.addEventListener("updateend", onUpdateEnd, { once: true });
      ctl.signal.addEventListener("abort", onUpdateEnd, { once: true });
    });

  const trimOldHistory = () =>
    new Promise<void>((resolve) => {
      if (stopped || !sb || !el.buffered.length) {
        resolve();
        return;
      }
      const buffer = sb;
      const runRemove = () => {
        if (stopped || !sb || !el.buffered.length) {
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
        const onUpdateEnd = () => {
          buffer.removeEventListener("updateend", onUpdateEnd);
          ctl.signal.removeEventListener("abort", onUpdateEnd);
          resolve();
        };
        buffer.addEventListener("updateend", onUpdateEnd, { once: true });
        ctl.signal.addEventListener("abort", onUpdateEnd, { once: true });
        try {
          buffer.remove(start, cut);
        } catch {
          onUpdateEnd();
        }
      };
      if (buffer.updating) void waitUpdateEnd(buffer).then(runRemove);
      else runRemove();
    });

  const appendRaw = (data: Uint8Array) =>
    new Promise<void>((resolve, reject) => {
      if (stopped || !sb) {
        resolve();
        return;
      }
      const buffer = sb;
      const doAppend = () => {
        if (stopped || !sb) {
          resolve();
          return;
        }
        const onUpdateEnd = () => {
          buffer.removeEventListener("updateend", onUpdateEnd);
          ctl.signal.removeEventListener("abort", onUpdateEnd);
          resolve();
        };
        buffer.addEventListener("updateend", onUpdateEnd, { once: true });
        ctl.signal.addEventListener("abort", onUpdateEnd, { once: true });
        try {
          buffer.appendBuffer(data as BufferSource);
        } catch (err) {
          buffer.removeEventListener("updateend", onUpdateEnd);
          ctl.signal.removeEventListener("abort", onUpdateEnd);
          reject(err);
        }
      };
      if (buffer.updating) void waitUpdateEnd(buffer).then(doAppend);
      else doAppend();
    });

  let consecutiveAppendErrors = 0;

  const append = async (data: Uint8Array) => {
    if (stopped || !sb) return;
    // Во время короткой паузы fetch продолжает накапливать данные в потоке.
    if (holdMs) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(clearHold, holdMs);
        releaseHold = () => {
          clearTimeout(timer);
          releaseHold = null;
          resolve();
        };
      });
    }
    if (stopped || !sb) return;
    await enqueueSb(async () => {
      if (stopped || !sb) return;
      const { start, end, hasBuffer } = getBounds();
      if (hasBuffer && end - start > TIME_MACHINE_HISTORY_SEC + 14) {
        await trimOldHistory();
      }
      if (stopped || !sb) return;
      try {
        await appendRaw(data);
        pushRawChunk(data);
        consecutiveAppendErrors = 0;
      } catch (e) {
        if ((e as DOMException | undefined)?.name === "QuotaExceededError") {
          // Экстренная расчистка старого хвоста при нехватке квоты браузера (никогда не режем под головкой!)
          if (!stopped && sb && el.buffered.length) {
            await waitUpdateEnd(sb);
            if (!stopped && sb && el.buffered.length) {
              const s0 = el.buffered.start(0);
              const safeMax = el.currentTime - 2;
              const emergencyCut = Math.min(safeMax, Math.max(s0 + 10, el.currentTime - 32));
              if (emergencyCut > s0 + 1) {
                const buffer = sb;
                await new Promise<void>((r) => {
                  const onUpdateEnd = () => {
                    buffer.removeEventListener("updateend", onUpdateEnd);
                    ctl.signal.removeEventListener("abort", onUpdateEnd);
                    r();
                  };
                  buffer.addEventListener("updateend", onUpdateEnd, { once: true });
                  ctl.signal.addEventListener("abort", onUpdateEnd, { once: true });
                  try {
                    buffer.remove(s0, emergencyCut);
                  } catch {
                    onUpdateEnd();
                  }
                });
              }
            }
          }
          try {
            await appendRaw(data);
            pushRawChunk(data);
            consecutiveAppendErrors = 0;
          } catch (retryErr) {
            if ((retryErr as DOMException | undefined)?.name !== "QuotaExceededError") throw retryErr;
            // Квота всё ещё заполнена (например, на паузе/отмоте): пропускаем чанк вместо цикла разрыв↔реконнект.
          }
          return;
        }
        // На стыке pre-roll рекламы и основного эфира (или при битом фрейме Icecast)
        // MediaSource может бросить разовую ошибку декодера. Сбрасываем парсер через sb.abort()
        // и продолжаем принимать поток без разрыва соединения (до 2 ошибок подряд).
        consecutiveAppendErrors++;
        if (!stopped && sb && consecutiveAppendErrors < 3) {
          try {
            if (sb.updating) await waitUpdateEnd(sb);
            sb.abort();
          } catch {
            /* ignore */
          }
          return;
        }
        throw e;
      }
    });
  };

  try {
    events.signal?.addEventListener("abort", stop, { once: true });
    if (events.signal?.aborted) stop();
    // --- Фаза 1: первый кусок → определение контейнера ---
    let pending: Uint8Array | null = null;
    let mime: SupportedStreamMime | null = null;
    let connected = false;
    for (let attempt = 0; attempt < urls.length && !stopped && !mime; attempt++) {
      const probeAbort = new AbortController();
      activeFetchAbort = probeAbort;
      const onMainAbort = () => probeAbort.abort();
      ctl.signal.addEventListener("abort", onMainAbort, { once: true });
      const probeTimeoutMs = attempt === urls.length - 1 ? 7000 : 4500;
      const probeTimer = window.setTimeout(() => probeAbort.abort(), probeTimeoutMs);
      try {
        await warmPrerollIfNeeded(urls[attempt], probeAbort.signal);
        if (stopped) break;
        if (probeAbort.signal.aborted) continue;
        const res = await fetch(urls[attempt], { cache: "no-store", credentials: "omit", signal: probeAbort.signal });
        if (!res.ok || !res.body) throw new TypeError(String(res.status));
        if (res.headers.get("x-preroll-warmed") === "1") {
          console.info("[preroll] server confirmed skipAd");
        }
        // Дедлайн охватывает и чтение первых байтов после HTTP-заголовков.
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
        probeAbort.abort();
      } finally {
        clearTimeout(probeTimer);
        ctl.signal.removeEventListener("abort", onMainAbort);
        if (activeFetchAbort === probeAbort) activeFetchAbort = null;
      }
    }
    if (stopped) return { ok: false, reason: "unsupported" };
    if (!mime || !pending) {
      stop();
      return { ok: false, reason: connected ? "codec" : "cors" };
    }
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

    el.addEventListener("playing", onPlaying);
    el.addEventListener("waiting", onWaiting);
    el.addEventListener("seeking", clearHold);

    // Таймер и лимит повторов принадлежат плееру. При обрыве сохраняем
    // SourceBuffer, позицию и историю, меняем только сетевой reader.
    const disconnect = () => {
      if (stopped || disconnected) return;
      disconnected = true;
      void reader?.cancel().catch(() => undefined);
      reader = null;
      events.onDisconnect?.();
    };
    const pump = async (input: ReadableStreamDefaultReader<Uint8Array>) => {
      try {
        while (!stopped && reader === input) {
          const { done, value } = await input.read();
          if (stopped || reader !== input) return;
          if (done || !value?.length) throw new TypeError("stream ended");
          lastDataAt = performance.now();
          await append(value);
        }
      } catch {
        if (reader === input) disconnect();
      }
    };
    let reconnectedAt = 0;
    let preReconnectEnd = 0;
    const reconnect = async () => {
      if (stopped || !disconnected || reconnecting) throw new Error("Поток уже переключён");
      if (source.readyState !== "open" || !sb) throw new Error("MediaSource закрыт");
      const request = new AbortController();
      reconnecting = request;
      preReconnectEnd = getBounds().end;
      // Пробуем текущий URL, а при сбое — альтернативный (прямой ↔ /api/stream), с таймаутом на зависший сокет.
      const order = urls.length > 1 ? [urlIndex, ...urls.map((_, i) => i).filter((i) => i !== urlIndex)] : [urlIndex];
      let lastErr: unknown = new Error("Не удалось переподключиться");
      try {
        for (const candidateIdx of order) {
          if (stopped || request.signal.aborted) return;
          const attemptCtl = new AbortController();
          const onOuterAbort = () => attemptCtl.abort();
          request.signal.addEventListener("abort", onOuterAbort, { once: true });
          const attemptTimer = window.setTimeout(() => attemptCtl.abort(), 6500);
          try {
            await warmPrerollIfNeeded(urls[candidateIdx], attemptCtl.signal);
            if (stopped || request.signal.aborted) return;
            if (attemptCtl.signal.aborted) throw new Error("timeout");
            const res = await fetch(urls[candidateIdx], { cache: "no-store", credentials: "omit", signal: attemptCtl.signal });
            if (!res.ok || !res.body) throw new Error(String(res.status));
            const input = res.body.getReader();
            const { done, value } = await input.read();
            if (done || !value?.length || stopped) throw new Error("Поток завершён");
            clearTimeout(attemptTimer);
            request.signal.removeEventListener("abort", onOuterAbort);
            await append(value);
            if (stopped || request.signal.aborted) {
              void input.cancel().catch(() => undefined);
              return;
            }
            urlIndex = candidateIdx;
            reader = input;
            lastDataAt = performance.now();
            reconnectedAt = lastDataAt;
            disconnected = false;
            void pump(input);
            return;
          } catch (error) {
            clearTimeout(attemptTimer);
            request.signal.removeEventListener("abort", onOuterAbort);
            if (request.signal.aborted) return;
            attemptCtl.abort();
            lastErr = error;
          }
        }
        throw lastErr;
      } finally {
        reconnecting = null;
      }
    };
    await append(pending);
    pending = null;
    if (stopped || !reader) return { ok: false, reason: "unsupported" };
    const streamStartedAt = performance.now();
    lastDataAt = streamStartedAt;
    let initialBurstSkipped = false;
    let lastBurstEnd = 0;
    let lastBurstGrowthAt = 0;
    void pump(reader);

    // --- Фаза 3: слежение за окном «Машины времени» ---
    const tick = () => {
      if (stopped) return;
      const now = performance.now();
      const silenceLimit = lastDataAt <= routeChangedAt ? 2500 : 12000;
      if (!disconnected && now - lastDataAt > silenceLimit && getBounds().end - el.currentTime < 3) disconnect();
      if (!el.buffered.length) return;
      const start = el.buffered.start(0);
      const end = el.buffered.end(el.buffered.length - 1);
      const ahead = end - el.currentTime;

      if (el.paused) {
        if (!document.hidden) emitSnapshot();
        return;
      }

      // Если хвост буфера уехал вперёд текущей точки — мягко догоняем край хвоста
      if (el.currentTime < start - 0.25) {
        try {
          el.currentTime = start + 0.1;
        } catch {
          /* ignore */
        }
      }

      if (!userDetachedFromLive) {
        const reserve = protection.reserve(now);

        // Защита от стартового burst-on-connect / pre-roll рекламы (DFM Дискотека 90-х, hostingradio.ru и др.):
        // эти серверы за 1–3 секунды вливают в буфер 12–30 секунд рекламного ролика быстрее реального времени,
        // а затем переходят на живой эфир 1x. Как только стартовый burst выровнялся — сразу прыгаем к живому краю.
        if (!initialBurstSkipped) {
          const sinceStart = now - streamStartedAt;
          if (sinceStart > 7500) {
            initialBurstSkipped = true;
          } else if (ahead >= 9 && el.currentTime < 7) {
            if (end - lastBurstEnd > 1.2) {
              lastBurstEnd = end;
              lastBurstGrowthAt = now;
            } else if ((lastBurstGrowthAt > 0 && now - lastBurstGrowthAt >= 650) || sinceStart >= 4500) {
              initialBurstSkipped = true;
              const liveTarget = Math.max(start + 0.12, end - Math.max(2.0, reserve));
              if (liveTarget > el.currentTime + 2) {
                try {
                  el.currentTime = liveTarget;
                } catch {
                  /* ignore */
                }
              }
            }
          }
        }

        // После реконнекта Icecast/Shoutcast/hostingradio может снова прислать burst-on-connect или pre-roll.
        // Проскакиваем дубль/рекламу сразу, если в буфер влилось существенно больше обычного запаса.
        if (reconnectedAt > 0) {
          if (now - reconnectedAt > 6000) {
            reconnectedAt = 0;
          } else if (end - preReconnectEnd >= 9 && ahead > Math.max(naturalLag, reserve) + 4 && end - reserve > start) {
            reconnectedAt = 0;
            try {
              el.currentTime = end - Math.max(naturalLag, reserve);
            } catch {
              /* ignore */
            }
          }
        }
        // Калибруем естественный запас впереди, пока слушатель «на краю»: это и есть
        // точка прямого эфира. Меряем плавно (EMA), чтобы не ловить джитс.
        if (ahead > 0.2 && ahead < NATURAL_LAG_MAX) {
          naturalLag += (ahead - naturalLag) * 0.06;
          lagSamples++;
        }
        // Буфер раздулся сверх обычного запаса (устройство спало, вкладка тормозила) —
        // подтягиваем к краю. Ручную перемотку назад не трогаем: там userDetachedFromLive.
        if (lagSamples > 20 && ahead > Math.max(naturalLag, reserve) + CATCHUP_EXTRA && end - reserve > start) {
          try {
            el.currentTime = end - reserve;
          } catch {
            /* ignore */
          }
        }
      }

      if (!document.hidden) emitSnapshot();
    };
    monitorVisibility = () => {
      clearInterval(monitor);
      monitor = window.setInterval(tick, document.hidden ? 2000 : POLL_MS);
      if (!document.hidden) emitSnapshot(true);
    };
    document.addEventListener("visibilitychange", monitorVisibility);
    monitorVisibility();

    return {
      ok: true,
      handle: {
        stop,
        get disconnected() { return disconnected; },
        reconnect,
        cancelReconnect() { reconnecting?.abort(); },
        networkChanged() {
          routeChangedAt = performance.now();
          if (routeChangedAt - lastDataAt > 2000 && getBounds().end - el.currentTime < 3) disconnect();
        },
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
