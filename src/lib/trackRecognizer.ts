import type { RecognizedTrackPayload } from "../../api/recognize";
import { safeStorage } from "./safeStorage";

export type { RecognizedTrackPayload };

export type RecognizeStage = "capturing" | "matching";

export interface RecognizeProgress {
  stage: RecognizeStage;
  /** 0..100 */
  pct: number;
  label: string;
}

export type RecognizeOutcome =
  | { status: "matched"; track: RecognizedTrackPayload }
  | { status: "no_matches" }
  | { status: "silent" }
  | { status: "cancelled" }
  | { status: "error"; message: string };

const AUDD_TOKEN_KEY = "pr.auddToken";

export function getAuddToken(): string {
  try {
    return safeStorage.getItem(AUDD_TOKEN_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function setAuddToken(token: string): void {
  try {
    const clean = token.trim();
    if (clean) safeStorage.setItem(AUDD_TOKEN_KEY, clean);
    else safeStorage.removeItem(AUDD_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

/* ---------------- IEEE 802.3 CRC32 & Base64 без внешних пакетов ---------------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/* ---------------- 2048-point Real FFT + Hanning + Shazam Signature ---------------- */

class RealFft2048 {
  private cos = new Float64Array(1024);
  private sin = new Float64Array(1024);
  private rev = new Uint16Array(2048);

  constructor() {
    for (let i = 0; i < 1024; i++) {
      const a = (-2 * Math.PI * i) / 2048;
      this.cos[i] = Math.cos(a);
      this.sin[i] = Math.sin(a);
    }
    for (let i = 0; i < 2048; i++) {
      let r = 0;
      let t = i;
      for (let j = 0; j < 11; j++) {
        r = (r << 1) | (t & 1);
        t >>= 1;
      }
      this.rev[i] = r;
    }
  }

  process(inp: Float64Array, outRe: Float64Array, outIm: Float64Array): void {
    const re = new Float64Array(2048);
    const im = new Float64Array(2048);
    for (let i = 0; i < 2048; i++) re[this.rev[i]] = inp[i];
    for (let len = 2; len <= 2048; len <<= 1) {
      const half = len >> 1;
      const step = 2048 / len;
      for (let i = 0; i < 2048; i += len) {
        for (let j = 0; j < half; j++) {
          const idx = j * step;
          const uRe = re[i + j];
          const uIm = im[i + j];
          const vRe = re[i + j + half];
          const vIm = im[i + j + half];
          const c = this.cos[idx];
          const s = this.sin[idx];
          const tRe = vRe * c - vIm * s;
          const tIm = vRe * s + vIm * c;
          re[i + j] = uRe + tRe;
          im[i + j] = uIm + tIm;
          re[i + j + half] = uRe - tRe;
          im[i + j + half] = uIm - tIm;
        }
      }
    }
    for (let i = 0; i < 1025; i++) {
      outRe[i] = re[i];
      outIm[i] = im[i];
    }
  }
}

// Shazam reference window: np.hanning(2050)[1:-1] — length 2048, denominator 2049, offset i+1
const HANNING_2048 = (() => {
  const w = new Float64Array(2048);
  for (let i = 0; i < 2048; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * (i + 1)) / 2049));
  return w;
})();

const NEIGHBOR_OFFSETS = [-10, -7, -4, -3, 1, 2, 5, 8] as const;
const OTHER_OFFSETS = [-53, -45, 165, 172, 179, 186, 193, 200, 214, 221, 228, 235, 242, 249] as const;

export function buildShazamSignatureFromPcm16k(pcm16k: Int16Array): { uri: string; sampleMs: number } {
  const maxSamples = 12 * 16_000;
  const s16 =
    pcm16k.length > maxSamples
      ? pcm16k.subarray(pcm16k.length - maxSamples)
      : pcm16k;

  const ring = new Int16Array(2048);
  let ringIdx = 0;
  const reord = new Float64Array(2048);
  const cRe = new Float64Array(1025);
  const cIm = new Float64Array(1025);
  const ffts = Array.from({ length: 256 }, () => new Float64Array(1025));
  const spreads = Array.from({ length: 256 }, () => new Float64Array(1025));
  let fftIdx = 0;
  let spreadIdx = 0;
  let numDone = 0;
  const fft = new RealFft2048();
  const peaks: Array<Array<{ pass: number; mag: number; bin: number }>> = [[], [], [], []];
  const MAX_PEAKS = 255;
  let totalPeaks = 0;
  let consumedSamples = 0;

  const nChunks = Math.floor(s16.length / 128);
  for (let c = 0; c < nChunks; c++) {
    // Reference stops consuming input once the signature has MAX_PEAKS peaks
    if (totalPeaks >= MAX_PEAKS) break;
    ring.set(s16.subarray(c * 128, (c + 1) * 128), ringIdx);
    ringIdx = (ringIdx + 128) & 2047;
    for (let i = 0; i < 2048; i++) {
      reord[i] = ring[(i + ringIdx) & 2047] * HANNING_2048[i];
    }
    fft.process(reord, cRe, cIm);
    const out = ffts[fftIdx];
    const denom = 1 << 17;
    for (let i = 0; i < 1025; i++) {
      out[i] = Math.max((cRe[i] * cRe[i] + cIm[i] * cIm[i]) / denom, 1e-10);
    }
    fftIdx = (fftIdx + 1) & 255;

    const prev = ffts[(fftIdx - 1) & 255];
    const sp = spreads[spreadIdx];
    sp.set(prev);
    for (let p = 0; p <= 1022; p++) {
      sp[p] = Math.max(sp[p], sp[p + 1], sp[p + 2]);
    }
    const copy = new Float64Array(sp);
    // Reference cascade: r1=spread[-1], r2=spread[-3], r3=spread[-6]; r2←max(r2,r1), r3←max(r3,r2)
    const r1 = spreads[(spreadIdx - 1) & 255];
    const r2 = spreads[(spreadIdx - 3) & 255];
    const r3 = spreads[(spreadIdx - 6) & 255];
    for (let p = 0; p <= 1024; p++) {
      const v = copy[p];
      if (v > r1[p]) r1[p] = v;
      if (r1[p] > r2[p]) r2[p] = r1[p];
      if (r2[p] > r3[p]) r3[p] = r2[p];
    }
    spreadIdx = (spreadIdx + 1) & 255;
    numDone++;
    consumedSamples = (c + 1) * 128;

    if (numDone >= 46) {
      const f46 = ffts[(fftIdx - 46) & 255];
      const f49 = spreads[(spreadIdx - 49) & 255];
      for (let bin = 10; bin <= 1014; bin++) {
        if (f46[bin] >= 1 / 64 && f46[bin] >= f49[bin - 1]) {
          let maxN = 0;
          for (const no of NEIGHBOR_OFFSETS) {
            if (f49[bin + no] > maxN) maxN = f49[bin + no];
          }
          if (f46[bin] > maxN) {
            let maxO = maxN;
            for (const oo of OTHER_OFFSETS) {
              const v = spreads[(spreadIdx + oo) & 255][bin - 1];
              if (v > maxO) maxO = v;
            }
            if (f46[bin] > maxO) {
              const pass = numDone - 46;
              const minMag = 1 / 64;
              // Reference: floor the LINEAR value at 1/64 BEFORE taking the log
              const pm = Math.log(Math.max(f46[bin], minMag)) * 1477.3 + 6144;
              const pmB = Math.log(Math.max(f46[bin - 1], minMag)) * 1477.3 + 6144;
              const pmA = Math.log(Math.max(f46[bin + 1], minMag)) * 1477.3 + 6144;
              const v1 = pm * 2 - pmB - pmA;
              const v2 = v1 > 0 ? ((pmA - pmB) * 32) / v1 : 0;
              const corrF = bin * 64 + v2;
              const hz = corrF * (16_000 / 2 / 1024 / 64);
              const band =
                hz >= 250 && hz < 520
                  ? 0
                  : hz >= 520 && hz < 1450
                    ? 1
                    : hz >= 1450 && hz < 3500
                      ? 2
                      : hz >= 3500 && hz <= 5500
                        ? 3
                        : -1;
              if (band >= 0) {
                peaks[band].push({ pass, mag: (pm | 0) & 65535, bin: (corrF | 0) & 65535 });
                totalPeaks++;
              }
            }
          }
        }
      }
    }
  }

  const buf: number[] = [];
  const u8 = (v: number) => buf.push(v & 255);
  const u32 = (v: number) => buf.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255);
  const setU32 = (o: number, v: number) => {
    buf[o] = v & 255;
    buf[o + 1] = (v >> 8) & 255;
    buf[o + 2] = (v >> 16) & 255;
    buf[o + 3] = (v >>> 24) & 255;
  };

  u32(0xcafe2580);
  u32(0);
  u32(0);
  u32(0x94119c00);
  u32(0);
  u32(0);
  u32(0);
  u32(3 << 27); // 16000 Hz
  u32(0);
  u32(0);
  u32(Math.floor(consumedSamples + 16_000 * 0.24));
  u32((15 << 19) + 0x40000);
  u32(0x40000000);
  u32(0);

  for (let b = 0; b < 4; b++) {
    if (!peaks[b].length) continue;
    const pb: number[] = [];
    let last = 0;
    for (const pk of peaks[b]) {
      if (pk.pass - last >= 255) {
        pb.push(255, pk.pass & 255, (pk.pass >> 8) & 255, (pk.pass >> 16) & 255, (pk.pass >>> 24) & 255);
        last = pk.pass;
      }
      pb.push((pk.pass - last) & 255, pk.mag & 255, (pk.mag >> 8) & 255, pk.bin & 255, (pk.bin >> 8) & 255);
      last = pk.pass;
    }
    u32(0x60030040 + b);
    u32(pb.length);
    for (const x of pb) buf.push(x);
    for (let p = 0; p < (4 - (pb.length % 4)) % 4; p++) u8(0);
  }

  const sz = buf.length - 48;
  setU32(8, sz);
  setU32(52, sz);
  // CRC over bytes[8..] — compute BEFORE snapshotting buf into the final array
  const pre = new Uint8Array(buf);
  setU32(4, crc32(pre.subarray(8)));
  const arr = new Uint8Array(buf);

  return {
    uri: `data:audio/vnd.shazam.sig;base64,${bytesToBase64(arr)}`,
    sampleMs: Math.round((consumedSamples / 16_000) * 1000),
  };
}

function encodeWav16kBase64(pcm16k: Int16Array): string {
  const maxSamples = Math.min(pcm16k.length, 8 * 16_000);
  const slice = pcm16k.subarray(pcm16k.length - maxSamples);
  const dataLen = slice.length * 2;
  const wav = new Uint8Array(44 + dataLen);
  const dv = new DataView(wav.buffer);
  const writeAscii = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) wav[off + i] = s.charCodeAt(i);
  };
  writeAscii(0, "RIFF");
  dv.setUint32(4, 36 + dataLen, true);
  writeAscii(8, "WAVEfmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, 1, true); // mono
  dv.setUint32(24, 16_000, true);
  dv.setUint32(28, 32_000, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  writeAscii(36, "data");
  dv.setUint32(40, dataLen, true);
  for (let i = 0; i < slice.length; i++) {
    dv.setInt16(44 + i * 2, slice[i], true);
  }
  return bytesToBase64(wav);
}

/** Выравнивает срез середины MP3/ADTS-потока на валидный заголовок фрейма, чтобы decodeAudioData не падал. */
function alignStreamFrames(bytes: Uint8Array, mime: string): Uint8Array {
  if (mime.startsWith("audio/ogg")) return bytes;
  const limit = Math.min(bytes.length - 4, 8192);
  for (let i = 0; i < limit; i++) {
    if (bytes[i] !== 0xff) continue;
    const b1 = bytes[i + 1];
    if ((b1 & 0xe0) !== 0xe0) continue;
    const ver = (b1 >> 3) & 0x03;
    if (ver === 1) continue;
    return i === 0 ? bytes : bytes.subarray(i);
  }
  return bytes;
}

async function decodeBytesToPcm16k(bytes: Uint8Array, mime: string): Promise<Int16Array | null> {
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) return null;
  const aligned = alignStreamFrames(bytes, mime);
  const copy = new ArrayBuffer(aligned.byteLength);
  new Uint8Array(copy).set(aligned);

  const ac = new Ctor();
  try {
    const audioBuf = await ac.decodeAudioData(copy);
    const takeSec = Math.min(10.5, audioBuf.duration);
    if (takeSec < 2.2) return null;
    const startSec = Math.max(0, audioBuf.duration - takeSec);
    const outSamples = Math.floor(takeSec * 16_000);
    const off = new OfflineAudioContext(1, outSamples, 16_000);
    const src = off.createBufferSource();
    src.buffer = audioBuf;
    src.connect(off.destination);
    src.start(0, startSec, takeSec);
    const rendered = await off.startRendering();
    const f32 = rendered.getChannelData(0);
    const pcm = new Int16Array(f32.length);
    for (let i = 0; i < f32.length; i++) {
      pcm[i] = Math.max(-32768, Math.min(32767, Math.round(f32[i] * 32767)));
    }
    return pcm;
  } catch {
    return null;
  } finally {
    void ac.close().catch(() => undefined);
  }
}

function measureRms(pcm: Int16Array): number {
  if (!pcm.length) return 0;
  let sum = 0;
  const step = Math.max(1, Math.floor(pcm.length / 8000));
  let count = 0;
  for (let i = 0; i < pcm.length; i += step) {
    const n = pcm[i] / 32768;
    sum += n * n;
    count++;
  }
  return Math.sqrt(sum / Math.max(1, count));
}

async function captureFromWebAudioTap(
  tap: { context: AudioContext; node: AudioNode },
  durationSec: number,
  signal: AbortSignal,
  onProgress?: (p: RecognizeProgress) => void
): Promise<Int16Array | null> {
  const { context, node } = tap;
  if (context.state !== "running") {
    try { await context.resume(); } catch { /* ignore */ }
  }
  if (signal.aborted) return null;
  const sr = context.sampleRate;
  const targetFrames = Math.ceil(sr * durationSec);
  const collected = new Float32Array(targetFrames);
  let writePos = 0;

  return new Promise((resolve) => {
    // ScriptProcessorNode универсально работает на любом узле графа без регистрации отдельного worklet-файла
    const proc = context.createScriptProcessor(4096, 2, 1);
    const muteGain = context.createGain();
    muteGain.gain.value = 0;
    let done = false;

    const cleanup = () => {
      if (done) return;
      done = true;
      clearTimeout(captureTimer);
      signal.removeEventListener("abort", onAbort);
      try { node.disconnect(proc); } catch { /* ignore */ }
      try { proc.disconnect(); } catch { /* ignore */ }
      try { muteGain.disconnect(); } catch { /* ignore */ }
    };

    const onAbort = () => {
      cleanup();
      resolve(null);
    };
    const captureTimer = window.setTimeout(() => {
      cleanup();
      resolve(null);
    }, Math.ceil((durationSec + 6) * 1000));
    signal.addEventListener("abort", onAbort, { once: true });

    proc.onaudioprocess = (ev) => {
      if (done) return;
      const ch0 = ev.inputBuffer.getChannelData(0);
      const ch1 = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : ch0;
      const remain = targetFrames - writePos;
      const n = Math.min(remain, ch0.length);
      for (let i = 0; i < n; i++) {
        collected[writePos + i] = (ch0[i] + ch1[i]) * 0.5;
      }
      writePos += n;
      const pct = Math.min(82, Math.round((writePos / targetFrames) * 82));
      const leftSec = Math.max(1, Math.ceil(((targetFrames - writePos) / sr)));
      onProgress?.({
        stage: "capturing",
        pct,
        label: `Слушаем эфир… осталось ${leftSec} с`,
      });
      if (writePos >= targetFrames) {
        cleanup();
        void (async () => {
          try {
            const audioBuf = context.createBuffer(1, targetFrames, sr);
            audioBuf.getChannelData(0).set(collected);
            const outLen = Math.floor(durationSec * 16_000);
            const off = new OfflineAudioContext(1, outLen, 16_000);
            const src = off.createBufferSource();
            src.buffer = audioBuf;
            src.connect(off.destination);
            src.start(0);
            const rendered = await off.startRendering();
            const f32 = rendered.getChannelData(0);
            const pcm = new Int16Array(f32.length);
            for (let i = 0; i < f32.length; i++) {
              pcm[i] = Math.max(-32768, Math.min(32767, Math.round(f32[i] * 32767)));
            }
            resolve(pcm);
          } catch {
            resolve(null);
          }
        })();
      }
    };

    try {
      node.connect(proc);
      proc.connect(muteGain);
      muteGain.connect(context.destination);
    } catch {
      cleanup();
      resolve(null);
    }
  });
}

async function captureFromStreamRelay(
  streamUrl: string,
  durationSec: number,
  signal: AbortSignal,
  onProgress?: (p: RecognizeProgress) => void
): Promise<Int16Array | null> {
  const relayUrl = `/api/stream?u=${encodeURIComponent(streamUrl)}`;
  const localAbort = new AbortController();
  const onOuterAbort = () => localAbort.abort();
  signal.addEventListener("abort", onOuterAbort, { once: true });
  const relayTimer = window.setTimeout(() => localAbort.abort(), Math.ceil((durationSec + 8) * 1000));

  const chunks: Uint8Array[] = [];
  let total = 0;
  const startedAt = performance.now();
  let contentType = "audio/mpeg";

  try {
    const res = await fetch(relayUrl, { cache: "no-store", signal: localAbort.signal });
    if (!res.ok || !res.body) return null;
    contentType = res.headers.get("content-type") || "audio/mpeg";
    const reader = res.body.getReader();
    while (!signal.aborted && !localAbort.signal.aborted) {
      const elapsed = (performance.now() - startedAt) / 1000;
      if (elapsed >= durationSec && total >= 24_000) {
        try { await reader.cancel(); } catch { /* ignore */ }
        break;
      }
      const pct = Math.min(82, Math.round((elapsed / durationSec) * 82));
      const leftSec = Math.max(1, Math.ceil(durationSec - elapsed));
      onProgress?.({
        stage: "capturing",
        pct,
        label: `Слушаем поток… осталось ${leftSec} с`,
      });
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      total += value.byteLength;
      if (total > 1_200_000) break;
    }
  } catch {
    if (signal.aborted) return null;
  } finally {
    clearTimeout(relayTimer);
    signal.removeEventListener("abort", onOuterAbort);
    localAbort.abort();
  }

  if (signal.aborted || total < 8192) return null;
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  return decodeBytesToPcm16k(merged, contentType);
}

export interface RecognizeBroadcastSource {
  getRecentSlice: (sec: number) => { bytes: Uint8Array; mime: string } | null;
  getWebAudioTap: () => { context: AudioContext; node: AudioNode } | null;
  streamUrl: string | null;
}

export async function recognizeCurrentBroadcast(
  source: RecognizeBroadcastSource,
  signal: AbortSignal,
  onProgress?: (p: RecognizeProgress) => void
): Promise<RecognizeOutcome> {
  if (signal.aborted) return { status: "cancelled" };

  /** Один «заход»: захват фрагмента (буфер → WebAudio → релей) и запрос к сервису. */
  const attempt = async (retry: boolean): Promise<RecognizeOutcome> => {
    let pcm16k: Int16Array | null = null;

    // 1. Мгновенный путь (0 сек ожидания!) — берём уже буферизованный звук из «Машины времени»
    const recent = source.getRecentSlice(10);
    if (recent && recent.bytes.byteLength >= 28_000) {
      onProgress?.({ stage: "capturing", pct: 45, label: retry ? "Пробуем ещё раз — снимаем новый фрагмент…" : "Снимаем отпечаток из буфера эфира…" });
      const decoded = await decodeBytesToPcm16k(recent.bytes, recent.mime);
      if (signal.aborted) return { status: "cancelled" };
      if (decoded && decoded.length >= 16_000 * 4 && measureRms(decoded) > 0.0006) {
        pcm16k = decoded;
      }
    }

    // 2. Прямой съём из WebAudio-узла плеера (работает для HLS, Ogg, локальных и любых треков, даже без звука)
    if (!pcm16k) {
      const tap = source.getWebAudioTap();
      if (tap) {
        onProgress?.({ stage: "capturing", pct: 8, label: retry ? "Пробуем ещё раз… 8 с" : "Слушаем эфир… 8 с" });
        const captured = await captureFromWebAudioTap(tap, 8, signal, onProgress);
        if (signal.aborted) return { status: "cancelled" };
        if (captured && captured.length >= 16_000 * 3.5 && measureRms(captured) > 0.0006) {
          pcm16k = captured;
        }
      }
    }

    // 3. Резервный захват 10 с напрямую через серверный релей потока (/api/stream)
    if (!pcm16k && source.streamUrl && /^https?:\/\//i.test(source.streamUrl)) {
      onProgress?.({ stage: "capturing", pct: 10, label: retry ? "Пробуем ещё раз… 10 с" : "Слушаем поток… 10 с" });
      const captured = await captureFromStreamRelay(source.streamUrl, 10, signal, onProgress);
      if (signal.aborted) return { status: "cancelled" };
      if (captured && captured.length >= 16_000 * 3.5) {
        pcm16k = captured;
      }
    }

    if (signal.aborted) return { status: "cancelled" };
    if (!pcm16k) {
      return {
        status: "error",
        message: "Не удалось снять аудиофрагмент с этого потока. Включите «Машину времени» на 15+ секунд и попробуйте снова — она пишет эфир в буфер.",
      };
    }

    if (measureRms(pcm16k) <= 0.0004) {
      return { status: "silent" };
    }

    onProgress?.({ stage: "matching", pct: 88, label: "Ищем трек по акустическому отпечатку…" });
    const { uri, sampleMs } = buildShazamSignatureFromPcm16k(pcm16k);
    const auddToken = getAuddToken();
    const wavBase64 = auddToken ? encodeWav16kBase64(pcm16k) : undefined;

    try {
      const res = await fetch("/api/recognize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signatureUri: uri,
          sampleMs,
          ...(auddToken ? { auddToken, wavBase64 } : {}),
        }),
        signal,
      });
      if (signal.aborted) return { status: "cancelled" };
      const data = (await res.json().catch(() => null)) as
        | { status: "matched"; track: RecognizedTrackPayload }
        | { status: "no_matches" }
        | { status: "error"; message?: string }
        | null;

      if (!res.ok || !data) {
        return {
          status: "error",
          message: (data && "message" in data && data.message) || `Ошибка сервиса распознавания (${res.status})`,
        };
      }
      if (data.status === "matched" && data.track) {
        onProgress?.({ stage: "matching", pct: 100, label: "Трек найден!" });
        return { status: "matched", track: data.track };
      }
      if (data.status === "no_matches") {
        return { status: "no_matches" };
      }
      return { status: "error", message: ("message" in data && data.message) || "Не удалось определить трек" };
    } catch (e) {
      if (signal.aborted || (e as DOMException | undefined)?.name === "AbortError") {
        return { status: "cancelled" };
      }
      return { status: "error", message: "Нет связи с сервисом распознавания" };
    }
  };

  // Первая попытка; при «не узнали» — автоматически слушаем заново ещё 10 с и пробуем второй раз
  const first = await attempt(false);
  if (first.status === "no_matches" && !signal.aborted) {
    const second = await attempt(true);
    return second;
  }
  return first;
}
