import { player } from "../player";
import type { AudioFrame } from "./types";

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const damp = (cur: number, tgt: number, rate: number, dt: number) =>
  cur + (tgt - cur) * (1 - Math.exp(-Math.min(dt, 0.08) * rate));

/**
 * Аудио-анализатор для динамического фона:
 * 1) Когда доступен Web Audio AnalyserNode (CORS-поток, HLS, локальный/скачанный трек, эмбиент) —
 *    считает честный спектр по 4 полосам (sub 20–60 Гц, bass 60–250 Гц, mid 250–2000 Гц, high 2–13 кГц)
 *    и ловит биты со скользящим средним и защитным интервалом.
 * 2) Если радиосервер не отдаёт CORS-заголовки и звук идёт через нативный <audio> —
 *    бесшовно синтезирует живую музыкальную пульсацию, подстроенную под жанр станции.
 * 3) В паузе / ожидании плавно уходит в спокойное медитативное «дыхание».
 */
export class AudioReactiveSampler {
  private freqBuf = new Uint8Array(1024);
  private history = new Float32Array(44).fill(0.14);
  private histIdx = 0;
  private clock = 0;
  private lastBeat = -9;
  private pulseEnv = 0;
  private bins = new Float32Array(64);

  private frame: AudioFrame = {
    sub: 0.08,
    bass: 0.09,
    mid: 0.07,
    high: 0.05,
    energy: 0.08,
    beat: false,
    pulse: 0,
    playing: false,
    liveFft: false,
    bins: this.bins,
  };

  private bandAverage(minHz: number, maxHz: number, binHz: number, len: number): number {
    const a = Math.max(1, Math.floor(minHz / binHz));
    const b = Math.min(len - 1, Math.max(a, Math.ceil(maxHz / binHz)));
    let sum = 0;
    for (let i = a; i <= b; i++) sum += this.freqBuf[i];
    return sum / ((b - a + 1) * 255);
  }

  sample(dt: number, elapsed: number, sensitivity: number, forceDemo = false): AudioFrame {
    this.clock += dt;
    const pState = player.getState();
    const isPlaying = forceDemo || pState.status === "playing";
    const tap = !forceDemo && isPlaying ? player.getAudioAnalyser() : null;

    let rSub = 0.06 + 0.035 * Math.sin(elapsed * 0.95);
    let rBass = 0.07 + 0.04 * Math.sin(elapsed * 1.28 + 0.8);
    let rMid = 0.06 + 0.035 * Math.sin(elapsed * 1.7 + 1.6);
    let rHigh = 0.04 + 0.025 * Math.sin(elapsed * 2.3 + 2.4);
    let liveFft = false;

    if (tap) {
      const binCount = tap.analyser.frequencyBinCount;
      if (this.freqBuf.length !== binCount) {
        this.freqBuf = new Uint8Array(binCount);
      }
      tap.analyser.getByteFrequencyData(this.freqBuf);
      // Проверяем, не пустой ли буфер (например, в первые миллисекунды старта потока)
      let nonZero = 0;
      for (let i = 2; i < Math.min(180, binCount); i += 3) nonZero += this.freqBuf[i];
      if (nonZero > 12) {
        liveFft = true;
        const binHz = tap.sampleRate / 2 / binCount;
        rSub = clamp(Math.pow(this.bandAverage(20, 60, binHz, binCount), 1.3) * sensitivity * 1.4, 0, 1.35);
        rBass = clamp(Math.pow(this.bandAverage(60, 250, binHz, binCount), 1.3) * sensitivity * 1.45, 0, 1.35);
        rMid = clamp(Math.pow(this.bandAverage(250, 2000, binHz, binCount) * 1.15, 1.3) * sensitivity * 1.35, 0, 1.3);
        rHigh = clamp(Math.pow(this.bandAverage(2000, 13000, binHz, binCount) * 1.7, 1.3) * sensitivity * 1.35, 0, 1.3);
        for (let i = 0; i < 64; i++) {
          const idx = Math.min(binCount - 1, 1 + Math.floor(Math.pow(i / 63, 1.85) * binCount * 0.62));
          this.bins[i] = clamp((this.freqBuf[idx] / 255) * sensitivity, 0, 1.25);
        }
      }
    }

    // Органический музыкальный грув, если поток играет без CORS или включено превью в настройках
    if (!liveFft && isPlaying) {
      const genreHint = `${pState.station?.genre ?? ""} ${pState.station?.mood ?? ""}`.toLowerCase();
      const bpm = /techno|house|dance|dnb|electro|электрон|рок|rock/.test(genreHint)
        ? 126
        : /классик|ambient|эмбиент|chill|piano|дождь/.test(genreHint)
          ? 76
          : 106;
      const beatPhase = (elapsed * bpm) / 60;
      const kickEnv = Math.pow(Math.max(0, 1 - (beatPhase % 1) * 2.7), 2.2);
      const offEnv = Math.pow(Math.max(0, 1 - ((beatPhase + 0.5) % 1) * 3.4), 2.0);
      const swell = 0.55 + 0.45 * Math.sin(elapsed * 0.42);
      const s = clamp(sensitivity, 0.4, 2.0);
      rSub = clamp((0.16 + kickEnv * 0.58 * swell) * s, 0, 1.25);
      rBass = clamp((0.18 + kickEnv * 0.52 + offEnv * 0.16) * s, 0, 1.25);
      rMid = clamp((0.15 + (0.22 + 0.18 * Math.sin(elapsed * 2.9)) * swell + offEnv * 0.18) * s, 0, 1.15);
      rHigh = clamp((0.1 + offEnv * 0.34 + 0.1 * Math.abs(Math.sin(elapsed * 6.7))) * s, 0, 1.1);
      for (let i = 0; i < 64; i++) {
        const u = i / 63;
        this.bins[i] = clamp(
          (u < 0.25 ? rBass : u < 0.65 ? rMid : rHigh) * (0.65 + 0.35 * Math.sin(elapsed * 4.2 + i * 0.42)),
          0,
          1.15
        );
      }
    } else if (!isPlaying) {
      for (let i = 0; i < 64; i++) {
        this.bins[i] = damp(this.bins[i], 0.04 + 0.025 * Math.sin(elapsed * 1.4 + i * 0.25), 4, dt);
      }
    }

    const f = this.frame;
    f.sub = damp(f.sub, rSub, rSub > f.sub ? 26 : 5.5, dt);
    f.bass = damp(f.bass, rBass, rBass > f.bass ? 24 : 5.2, dt);
    f.mid = damp(f.mid, rMid, rMid > f.mid ? 20 : 6.0, dt);
    f.high = damp(f.high, rHigh, rHigh > f.high ? 22 : 7.5, dt);
    f.energy = f.sub * 0.28 + f.bass * 0.34 + f.mid * 0.24 + f.high * 0.14;
    f.playing = isPlaying;
    f.liveFft = liveFft;

    // Детект битов
    const lowE = rSub * 0.52 + rBass * 0.48;
    let avg = 0;
    for (let i = 0; i < this.history.length; i++) avg += this.history[i];
    avg /= this.history.length;
    this.history[this.histIdx] = lowE;
    this.histIdx = (this.histIdx + 1) % this.history.length;

    f.beat = false;
    if (isPlaying && lowE > avg * 1.28 && lowE > 0.16 && this.clock - this.lastBeat > 0.23) {
      f.beat = true;
      this.lastBeat = this.clock;
      this.pulseEnv = 1;
    }
    this.pulseEnv *= Math.exp(-Math.min(dt, 0.08) * 5.2);
    f.pulse = damp(f.pulse, this.pulseEnv, this.pulseEnv > f.pulse ? 38 : 11, dt);

    return f;
  }
}
