/**
 * Виртуальный адрес и gapless Web Audio стример для треков внутри .7z архивов
 * Archive.org (Copy / ZSTD RAW_BLOCK), которые сам Archive.org отдаёт как 0 байт.
 */

export interface SevenZipTrackRef {
  identifier: string;
  file: string;
  start: number;
  end: number;
  codec: "copy" | "zstd";
  ext: string;
  size: number;
}

const HASH_PREFIX = "pocket-radio-7z=";

export function make7zTrackUrl(
  archiveDownloadUrl: string,
  ref: { start: number; end: number; codec: "copy" | "zstd"; ext: string; size: number },
): string {
  const url = new URL(archiveDownloadUrl);
  url.hash = `${HASH_PREFIX}${ref.codec},${ref.start},${ref.end},${encodeURIComponent(ref.ext)},${ref.size}`;
  return url.toString();
}

export function parse7zTrackUrl(rawUrl: string): SevenZipTrackRef | null {
  try {
    const url = new URL(rawUrl);
    if (!url.hash.startsWith(`#${HASH_PREFIX}`)) return null;
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length < 3 || parts[0] !== "download") return null;
    const identifier = decodeURIComponent(parts[1]);
    const file = parts.slice(2).map(decodeURIComponent).join("/");
    if (!identifier || !file) return null;
    const payload = url.hash.slice(HASH_PREFIX.length + 1);
    const m = payload.match(/^(copy|zstd),(\d+),(\d+),([a-z0-9]+),(\d+)$/i);
    if (!m) return null;
    const codec = m[1].toLowerCase() as "copy" | "zstd";
    const start = Number(m[2]);
    const end = Number(m[3]);
    const ext = decodeURIComponent(m[4]).toLowerCase();
    const size = Number(m[5]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) return null;
    return { identifier, file, start, end, codec, ext, size };
  } catch {
    return null;
  }
}

export function sevenZipCopyStreamUrl(ref: SevenZipTrackRef): string {
  const params = new URLSearchParams({
    mode: "7zcopy",
    identifier: ref.identifier,
    file: ref.file,
    start: String(ref.start),
    end: String(ref.end),
    ext: ref.ext,
  });
  return `/api/archive-file?${params.toString()}`;
}

/* --------------------- Поиск границы последнего целого FLAC-фрейма --------------------- */

function flacCrc8(data: Uint8Array, start: number, end: number): number {
  let crc = 0;
  for (let i = start; i < end; i++) {
    crc ^= data[i];
    for (let b = 0; b < 8; b++) {
      crc = (crc & 0x80) !== 0 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}

function readUtf8IntEnd(buf: Uint8Array, i: number): number {
  if (i >= buf.length) return -1;
  const b0 = buf[i];
  let n = 0;
  if (b0 < 0x80) n = 0;
  else if ((b0 & 0xe0) === 0xc0) n = 1;
  else if ((b0 & 0xf0) === 0xe0) n = 2;
  else if ((b0 & 0xf8) === 0xf0) n = 3;
  else if ((b0 & 0xfc) === 0xf8) n = 4;
  else if ((b0 & 0xfe) === 0xfc) n = 5;
  else if (b0 === 0xfe) n = 6;
  else return -1;
  const end = i + 1 + n;
  if (end >= buf.length) return -1;
  for (let k = i + 1; k < end; k++) {
    if ((buf[k] & 0xc0) !== 0x80) return -1;
  }
  return end;
}

function findLastFlacFrameBoundary(buf: Uint8Array, b2: number, b3: number): number {
  const minPos = Math.max(0, buf.length - 160_000);
  for (let i = buf.length - 16; i > minPos; i--) {
    if (buf[i] !== 0xff || (buf[i + 1] & 0xfe) !== 0xf8) continue;
    if (buf[i + 2] !== b2 || buf[i + 3] !== b3) continue;
    const crcPos = readUtf8IntEnd(buf, i + 4);
    if (crcPos < 0 || crcPos >= buf.length) continue;
    if (flacCrc8(buf, i, crcPos) === buf[crcPos]) return i;
  }
  return -1;
}

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (!a.length) return b;
  if (!b.length) return a;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

export interface SevenZipCallbacks {
  onStatus: (status: "loading" | "playing" | "paused" | "ended" | "error", detail?: string) => void;
  onTime: (position: number, duration: number) => void;
}

/** Оценивает длительность файла по размеру и расширению (для индикатора прогресса и seek). */
export function estimate7zAudioDuration(size: number, ext: string): number {
  const bytesPerSec =
    ext === "flac" ? 120_000 :
    ext === "wav" ? 176_400 :
    ext === "mp3" || ext === "mp2" ? 24_000 :
    ext === "ogg" || ext === "oga" || ext === "opus" ? 20_000 :
    ext === "m4a" || ext === "aac" || ext === "mp4" ? 24_000 :
    96_000;
  return Math.max(10, Math.round(size / bytesPerSec));
}

/**
 * Gapless Web Audio плеер для потокового чтения RAW-блоков ZSTD внутри .7z архива.
 * Каждый чанк ~1.4 МБ (8–11 сек FLAC) запрашивается отдельным stateless-запросом,
 * поэтому нет 60-секундного таймаута Vercel и звук стартует за ~1–2 секунды.
 */
export class SevenZipStreamPlayer {
  private ref: SevenZipTrackRef;
  private cb: SevenZipCallbacks;
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private volume = 1;
  private muted = false;
  private activeSources = new Set<AudioBufferSourceNode>();
  private abortCtl: AbortController | null = null;
  private loopTimer: number | null = null;
  private tickTimer: number | null = null;

  private destroyed = false;
  private paused = false;
  private playingStarted = false;
  private endedFetching = false;
  private pumping = false;

  private cursor: number;
  private needSync = true;
  private flacHeader: Uint8Array | null = null;
  private flacSig2 = 0;
  private flacSig3 = 0;
  private leftover: Uint8Array = new Uint8Array(0);

  private scheduledUntil = 0;
  private basePosition = 0;
  private anchorCtxTime = 0;
  private lastKnownDuration: number;
  private seekGen = 0;

  constructor(ref: SevenZipTrackRef, cb: SevenZipCallbacks, initialVolume = 1, muted = false) {
    this.ref = ref;
    this.cb = cb;
    this.cursor = ref.start;
    this.volume = initialVolume;
    this.muted = muted;
    this.lastKnownDuration = estimate7zAudioDuration(ref.size, ref.ext);
  }

  get duration(): number {
    return this.lastKnownDuration;
  }

  get currentTime(): number {
    if (!this.ctx || !this.playingStarted || this.paused) return this.basePosition;
    return Math.min(this.lastKnownDuration, Math.max(0, this.basePosition + (this.ctx.currentTime - this.anchorCtxTime)));
  }

  setVolume(vol: number, muted = this.muted) {
    this.volume = Math.max(0, Math.min(1, vol));
    this.muted = muted;
    if (this.gain && this.ctx) {
      this.gain.gain.setValueAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime);
    }
  }

  async start(startAtSec = 0): Promise<void> {
    if (this.destroyed) return;
    const gen = this.seekGen;
    this.cb.onStatus("loading");
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctx();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.muted ? 0 : this.volume;
      this.gain.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") {
      await this.ctx.resume().catch(() => undefined);
    }
    if (gen !== this.seekGen || this.destroyed) return;
    if (startAtSec > 0) {
      const frac = Math.min(0.98, Math.max(0, startAtSec / this.lastKnownDuration));
      this.cursor = Math.floor(this.ref.start + frac * (this.ref.end - this.ref.start));
      this.basePosition = startAtSec;
    } else {
      this.cursor = this.ref.start;
      this.basePosition = 0;
    }
    this.needSync = true;
    this.endedFetching = false;
    this.leftover = new Uint8Array(0);
    this.paused = false;
    this.playingStarted = false;
    this.scheduledUntil = 0;

    this.startTick();
    await this.pump();
  }

  async pause(): Promise<void> {
    if (this.destroyed || this.paused) return;
    this.basePosition = this.currentTime;
    this.paused = true;
    if (this.ctx && this.ctx.state === "running") {
      await this.ctx.suspend().catch(() => undefined);
    }
    this.cb.onStatus("paused");
    this.cb.onTime(this.basePosition, this.lastKnownDuration);
  }

  async resume(): Promise<void> {
    if (this.destroyed || !this.paused) return;
    this.paused = false;
    if (this.ctx) {
      await this.ctx.resume().catch(() => undefined);
      this.anchorCtxTime = this.ctx.currentTime;
    }
    this.cb.onStatus(this.playingStarted ? "playing" : "loading");
    void this.pump();
  }

  async seek(targetSec: number): Promise<void> {
    if (this.destroyed) return;
    this.seekGen++;
    const clamped = Math.max(0, Math.min(Math.max(0, this.lastKnownDuration - 5), targetSec));
    this.basePosition = clamped;
    this.cb.onTime(clamped, this.lastKnownDuration);
    this.abortCtl?.abort();
    this.abortCtl = null;
    if (this.loopTimer !== null) {
      clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }
    for (const s of this.activeSources) {
      try { s.stop(); } catch { /* ignore */ }
      try { s.disconnect(); } catch { /* ignore */ }
    }
    this.activeSources.clear();
    this.pumping = false;
    await this.start(clamped);
  }

  destroy() {
    this.destroyed = true;
    this.seekGen++;
    this.abortCtl?.abort();
    this.abortCtl = null;
    if (this.loopTimer !== null) {
      clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const s of this.activeSources) {
      try { s.stop(); } catch { /* ignore */ }
      try { s.disconnect(); } catch { /* ignore */ }
    }
    this.activeSources.clear();
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
      this.gain = null;
    }
  }

  private startTick() {
    if (this.tickTimer !== null) clearInterval(this.tickTimer);
    this.tickTimer = window.setInterval(() => {
      if (this.destroyed) return;
      this.cb.onTime(this.currentTime, this.lastKnownDuration);
      if (!this.paused && this.endedFetching && this.activeSources.size === 0 && this.playingStarted) {
        this.cb.onStatus("ended");
        this.destroy();
      }
    }, 250);
  }

  private async pump(): Promise<void> {
    if (this.destroyed || this.pumping || this.endedFetching || this.paused) return;
    const ctx = this.ctx;
    const gain = this.gain;
    if (!ctx || !gain) return;

    const bufferedAhead = this.scheduledUntil > ctx.currentTime ? this.scheduledUntil - ctx.currentTime : 0;
    if (bufferedAhead > 18) {
      this.loopTimer = window.setTimeout(() => void this.pump(), 1500);
      return;
    }

    if (this.cursor >= this.ref.end) {
      this.endedFetching = true;
      return;
    }

    const gen = this.seekGen;
    this.pumping = true;
    const ctl = new AbortController();
    this.abortCtl = ctl;

    try {
      const params = new URLSearchParams({
        mode: "7zraw",
        identifier: this.ref.identifier,
        file: this.ref.file,
        start: String(this.cursor),
        end: String(this.ref.end),
        len: "1400000",
        sync: this.needSync ? "1" : "0",
        ext: this.ref.ext,
      });
      const r = await fetch(`/api/archive-file?${params.toString()}`, { signal: ctl.signal });
      if (gen !== this.seekGen || this.destroyed || ctl.signal.aborted) return;
      if (!r.ok) throw new Error(`7z-поток ответил ${r.status}`);

      const nextOff = Number(r.headers.get("X-7z-Next-Offset")) || this.cursor + 1_400_000;
      const hitComp = r.headers.get("X-7z-Hit-Comp") === "1";
      const isEnd = r.headers.get("X-7z-End") === "1";
      const hdrB64 = r.headers.get("X-7z-Flac-Header");
      if (hdrB64) {
        this.flacHeader = decodeBase64(hdrB64);
      }

      const chunk = new Uint8Array(await r.arrayBuffer());
      if (gen !== this.seekGen || this.destroyed || ctl.signal.aborted) return;

      this.cursor = nextOff;
      if (isEnd) this.endedFetching = true;

      if (!chunk.length) {
        if (hitComp && !isEnd) {
          this.needSync = true;
          this.leftover = new Uint8Array(0);
          this.cursor = Math.min(this.ref.end, this.cursor + 65_536);
          this.pumping = false;
          this.loopTimer = window.setTimeout(() => void this.pump(), 50);
          return;
        }
        if (!this.playingStarted) {
          throw new Error("Не удалось найти воспроизводимый фрагмент в .7z");
        }
        this.endedFetching = true;
        return;
      }

      if (this.needSync && this.ref.ext === "flac" && chunk.length > 4) {
        this.flacSig2 = chunk[2];
        this.flacSig3 = chunk[3];
      }
      this.needSync = false;

      let combined = concatBytes(this.leftover, chunk);
      let decodable: Uint8Array = combined;

      if (this.ref.ext === "flac" && this.flacHeader) {
        if (!isEnd && !hitComp && combined.length > 180_000) {
          const cut = findLastFlacFrameBoundary(combined, this.flacSig2, this.flacSig3);
          if (cut > 0) {
            this.leftover = combined.slice(cut);
            decodable = combined.subarray(0, cut);
          } else {
            this.leftover = new Uint8Array(0);
          }
        } else {
          this.leftover = new Uint8Array(0);
        }
        combined = concatBytes(this.flacHeader, decodable);
      } else {
        this.leftover = new Uint8Array(0);
      }

      if (hitComp) {
        this.needSync = true;
        this.leftover = new Uint8Array(0);
      }

      const copy = new ArrayBuffer(combined.byteLength);
      new Uint8Array(copy).set(combined);
      let decoded: AudioBuffer | null = null;
      try {
        decoded = await ctx.decodeAudioData(copy);
      } catch {
        if (gen !== this.seekGen || this.destroyed || ctl.signal.aborted) return;
        // Если на границе попал неполный/битый кадр — тихо пересинхронизируемся на следующем чанке
        this.needSync = true;
        this.leftover = new Uint8Array(0);
      }
      if (gen !== this.seekGen || this.destroyed || ctl.signal.aborted) return;

      if (decoded && decoded.duration > 0) {
        const src = ctx.createBufferSource();
        src.buffer = decoded;
        src.connect(gain);
        const now = ctx.currentTime;
        const when = Math.max(now + 0.04, this.scheduledUntil || now + 0.04);
        this.scheduledUntil = when + decoded.duration;
        this.activeSources.add(src);
        src.onended = () => {
          this.activeSources.delete(src);
          try { src.disconnect(); } catch { /* ignore */ }
        };
        src.start(when);

        if (!this.playingStarted) {
          this.playingStarted = true;
          this.anchorCtxTime = when;
          this.cb.onStatus("playing");
        }
      }

      if (!this.endedFetching && !this.paused) {
        const delay = this.scheduledUntil - ctx.currentTime > 12 ? 900 : 120;
        this.loopTimer = window.setTimeout(() => void this.pump(), delay);
      }
    } catch (e) {
      if (gen !== this.seekGen || this.destroyed || ctl.signal.aborted) return;
      if (!this.playingStarted) {
        this.cb.onStatus("error", (e as Error).message || "Ошибка потока .7z");
      } else {
        this.loopTimer = window.setTimeout(() => void this.pump(), 1500);
      }
    } finally {
      if (gen === this.seekGen) {
        this.pumping = false;
      }
      if (this.abortCtl === ctl) this.abortCtl = null;
    }
  }
}
