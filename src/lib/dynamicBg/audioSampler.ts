import { player } from "../player";
import type { AudioFrame } from "./types";

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const damp = (cur: number, tgt: number, rate: number, dt: number) =>
  cur + (tgt - cur) * (1 - Math.exp(-Math.min(dt, 0.08) * rate));

/** Мягкое насыщение верхнего края вместо жёсткого отсечения, чтобы динамика не «залипала» на громких припевах. */
function softSaturate(x: number): number {
  if (x <= 0) return 0;
  if (x <= 0.84) return x;
  const over = x - 0.84;
  return 0.84 + (0.51 * over) / (0.51 + over);
}

interface BandAgc {
  floorDb: number;
  ceilDb: number;
  readonly initFloor: number;
  readonly initCeil: number;
  readonly minSpan: number;
  prevDb: number;
}

function makeBandAgc(initFloor: number, initCeil: number, minSpan: number): BandAgc {
  return {
    floorDb: initFloor,
    ceilDb: initCeil,
    initFloor,
    initCeil,
    minSpan,
    prevDb: initFloor,
  };
}

/**
 * Аудио-анализатор для динамического фона (откалиброван на реальном спектре музыки, в т.ч. «Кино — Хочу перемен!»):
 * 1) Читает честный спектр мощности в дБ через `getFloatFrequencyData` (снимается ДО регулятора громкости).
 * 2) Для каждой из 4 музыкальных полос (sub 32–85 Гц, bass 85–240 Гц, mid 250–2500 Гц, high 2.6–11.5 кГц)
 *    ведёт адаптивный коридор громкости (AGC floor/ceiling): тихие куплеты, динамичные том-томы и плотные
 *    припевы одинаково выразительно раскрываются в диапазоне 0..1 без залипания в потолке.
 * 3) Ловит ударные транзиенты (бочка, томы, малый барабан, тарелки) по положительному спектральному потоку
 *    (spectral flux в дБ до сжатия), поэтому детектор битов остаётся точным на любой громкости и чувствительности.
 * 4) Если открыт демо-превью в настройках на паузе или поток играет на статическом хостинге без CORS —
 *    бесшовно генерирует живой музыкальный грув под жанр станции.
 */
export class AudioReactiveSampler {
  constructor(private readonly engine: Pick<typeof player, "getState" | "getAudioAnalyser"> = player) {}

  private floatBuf = new Float32Array(0);
  private bins = new Float32Array(64);
  private clock = 0;
  private lastBeat = -9;
  private pulseEnv = 0;
  private fluxMean = 1.1;
  private fluxPeak = 5.5;
  private lastStationId: string | null = null;
  private warmupSec = 0;
  private pendingBeat = 0;
  private binIndices = new Uint16Array(64);

  private subAgc = makeBandAgc(-57, -33, 15);
  private bassAgc = makeBandAgc(-53, -32, 14.5);
  private midAgc = makeBandAgc(-60, -42, 13.5);
  private highAgc = makeBandAgc(-78, -52, 16);

  private frame: AudioFrame = {
    sub: 0.06,
    bass: 0.07,
    mid: 0.06,
    high: 0.04,
    energy: 0.06,
    beat: false,
    beatPower: 0,
    pulse: 0,
    playing: false,
    liveFft: false,
    bins: this.bins,
  };

  private resetAgcForNewTrack() {
    for (const b of [this.subAgc, this.bassAgc, this.midAgc, this.highAgc]) {
      b.floorDb = b.floorDb * 0.35 + b.initFloor * 0.65;
      b.ceilDb = b.ceilDb * 0.35 + b.initCeil * 0.65;
      b.prevDb = b.floorDb;
    }
    this.fluxMean = 1.1;
    this.fluxPeak = 5.5;
    this.warmupSec = 4 / 60;
    this.pendingBeat = this.pulseEnv = this.frame.pulse = 0;
    this.lastBeat = -9;
  }

  private static readonly LN10_OVER_10 = Math.LN10 * 0.1;
  private tmpNorm = 0;
  private tmpDelta = 0;

  /** Считает среднеквадратичную мощность полосы в дБ (10·log10 среднего линейной мощности по бинам). */
  private bandPowerDb(minHz: number, maxHz: number, binHz: number, len: number): number {
    const a = Math.max(1, Math.floor(minHz / binHz));
    const b = Math.min(len - 1, Math.max(a, Math.ceil(maxHz / binHz)));
    let powerSum = 0;
    let valid = 0;
    for (let i = a; i <= b; i++) {
      const db = this.floatBuf[i];
      if (Number.isFinite(db) && db > -135) {
        powerSum += Math.exp(db * AudioReactiveSampler.LN10_OVER_10);
        valid++;
      }
    }
    if (valid === 0 || powerSum <= 0) return -105;
    return 10 * Math.log10(powerSum / valid);
  }

  /** Нормализует дБ полосы через плавающий коридор floor..ceil с защитой от шума в паузах (zero-alloc). */
  private normalizeBand(agc: BandAgc, db: number, dt: number): void {
    const clampedDb = clamp(db, -92, -6);
    const deltaDb = this.warmupSec > 0 ? 0 : Math.max(0, clampedDb - agc.prevDb);
    agc.prevDb = clampedDb;

    // Не даём цифровой тишине увести пол слишком низко, иначе малейший шорох даст ложный всплеск
    const floorTarget = Math.max(-84, Math.min(clampedDb, agc.ceilDb - agc.minSpan));
    if (clampedDb < agc.floorDb) {
      agc.floorDb = damp(agc.floorDb, Math.max(-84, clampedDb), 3.4, dt);
    } else {
      agc.floorDb = damp(agc.floorDb, floorTarget, 0.34, dt);
    }

    if (clampedDb > agc.ceilDb) {
      agc.ceilDb = damp(agc.ceilDb, clampedDb, 7.8, dt);
    } else {
      const relaxedCeil = Math.max(agc.floorDb + agc.minSpan, clampedDb + 3.0);
      agc.ceilDb = damp(agc.ceilDb, relaxedCeil, 0.28, dt);
    }

    const span = Math.max(agc.minSpan, agc.ceilDb - agc.floorDb);
    this.tmpNorm = clamp((clampedDb - agc.floorDb) / span, 0, 1);
    this.tmpDelta = deltaDb;
  }

  sample(dt: number, elapsed: number, sensitivity: number, mode: "draw" | "capture" | "demo" = "draw"): AudioFrame {
    const forceDemo = mode === "demo";
    const render = mode !== "capture";
    if (dt > 0.1) this.pendingBeat = 0;
    const safeDt = clamp(dt, 0.002, 0.08);
    this.clock += safeDt;

    const pState = this.engine.getState();
    const curId = pState.station?.id ?? null;
    if (curId !== this.lastStationId) {
      this.lastStationId = curId;
      this.resetAgcForNewTrack();
    }

    const isPlaying = forceDemo || (pState.status === "playing" && !pState.muted);
    const tap = !forceDemo && isPlaying ? this.engine.getAudioAnalyser() : null;
    const s = clamp(sensitivity, 0.4, 2.0);
    const gamma = clamp(1.34 - (s - 1.0) * 0.36, 0.76, 1.62);
    const gain = 0.56 + 0.48 * s;

    let rSub = 0.045 + 0.025 * Math.sin(elapsed * 0.85);
    let rBass = 0.055 + 0.03 * Math.sin(elapsed * 1.15 + 0.8);
    let rMid = 0.05 + 0.028 * Math.sin(elapsed * 1.5 + 1.6);
    let rHigh = 0.035 + 0.02 * Math.sin(elapsed * 2.05 + 2.4);
    let liveFft = false;
    let beatTriggered = false;
    let beatPower = 0;

    if (tap) {
      const binCount = tap.analyser.frequencyBinCount;
      if (this.floatBuf.length !== binCount) {
        this.floatBuf = new Float32Array(binCount);
        for (let i = 0; i < 64; i++) {
          this.binIndices[i] = Math.min(binCount - 1, 1 + Math.floor(Math.pow(i / 63, 1.85) * binCount * 0.58));
        }
      }
      tap.analyser.getFloatFrequencyData(this.floatBuf);

      // Проверяем, идёт ли реальный сигнал выше шумовой полки (-96 дБ)
      let activeBins = 0;
      const checkLim = Math.min(200, binCount);
      for (let i = 2; i < checkLim; i += 3) {
        const v = this.floatBuf[i];
        if (Number.isFinite(v) && v > -96) activeBins++;
        if (activeBins >= 4) break;
      }

      if (activeBins >= 4) {
        liveFft = true;
        const binHz = tap.sampleRate / 2 / binCount;
        const subDb = this.bandPowerDb(32, 85, binHz, binCount);
        const bassDb = this.bandPowerDb(85, 240, binHz, binCount);
        const midDb = this.bandPowerDb(250, 2500, binHz, binCount);
        const highDb = this.bandPowerDb(2600, 11500, binHz, binCount);

        this.normalizeBand(this.subAgc, subDb, safeDt);
        const subNorm = this.tmpNorm;
        const subDelta = this.tmpDelta;
        this.normalizeBand(this.bassAgc, bassDb, safeDt);
        const bassNorm = this.tmpNorm;
        const bassDelta = this.tmpDelta;
        this.normalizeBand(this.midAgc, midDb, safeDt);
        const midNorm = this.tmpNorm;
        const midDelta = this.tmpDelta;
        this.normalizeBand(this.highAgc, highDb, safeDt);
        const highNorm = this.tmpNorm;
        const highDelta = this.tmpDelta;
        this.warmupSec = Math.max(0, this.warmupSec - safeDt);

        rSub = softSaturate(Math.pow(subNorm, gamma) * gain);
        rBass = softSaturate(Math.pow(bassNorm, gamma) * gain * 1.03);
        rMid = softSaturate(Math.pow(midNorm, gamma * 0.96) * gain * 0.96);
        rHigh = softSaturate(Math.pow(highNorm, gamma * 0.94) * gain * 0.94);

        if (render) {
          // 64 логарифмических бина спектра с адаптивной привязкой и быстрым атака/бархатным спадом
          const globalFloor = this.midAgc.floorDb * 0.55 + this.highAgc.floorDb * 0.45 - 6;
          const globalSpan = Math.max(22, this.bassAgc.ceilDb - globalFloor);
          for (let i = 0; i < 64; i++) {
            const rawDb = this.floatBuf[this.binIndices[i]];
            const nBin = Number.isFinite(rawDb) ? clamp((rawDb - globalFloor) / globalSpan, 0, 1) : 0;
            const target = softSaturate(Math.pow(nBin, gamma) * gain);
            const cur = this.bins[i];
            this.bins[i] = damp(cur, target, target > cur ? 30 : 9.0, safeDt);
          }
        }

        // Спектральный поток (spectral flux) ударных: опираемся на фундаментальный удар бочки/том-томов
        // и плотный щелчок малого барабана, не срабатывая на каждую восьмую ноту хай-хэта (хэты сияют через uHigh).
        const lowFlux = subDelta * 0.62 + bassDelta * 0.38;
        const snareFlux = Math.min(midDelta, highDelta);
        const onsetFlux = lowFlux + snareFlux * 0.35;

        this.fluxMean = damp(this.fluxMean, onsetFlux, onsetFlux > this.fluxMean ? 2.6 : 5.0, safeDt);
        this.fluxPeak = Math.max(onsetFlux, Math.max(4.2, this.fluxPeak * Math.exp(-safeDt * 0.85)));

        const threshScale = clamp(1.24 - (s - 1.0) * 0.28, 0.74, 1.5);
        const minFlux = Math.max(2.85, this.fluxMean * 2.42) * threshScale;
        const hasDrumBody =
          subNorm > 0.34 || bassNorm > 0.38 || (midNorm > 0.46 && highNorm > 0.46 && snareFlux > 3.6);

        if (hasDrumBody && onsetFlux > minFlux && this.clock - this.lastBeat > 0.285) {
          beatTriggered = true;
          beatPower = clamp(0.54 + (onsetFlux / this.fluxPeak) * 0.58, 0.56, 1.12);
        }
      }
    }

    // Органический музыкальный грув для демо-карточек в настройках (или потоков без CORS на статике)
    if (!tap && isPlaying) {
      const genreHint = `${pState.station?.genre ?? ""} ${pState.station?.mood ?? ""} ${pState.station?.name ?? ""}`.toLowerCase();
      const bpm = /techno|house|dance|dnb|electro|электрон|рок|rock|кино/.test(genreHint)
        ? 121
        : /классик|ambient|эмбиент|chill|piano|дождь/.test(genreHint)
          ? 76
          : 104;
      const beatPos = (elapsed * bpm) / 60;
      const barPhase = beatPos % 4;
      const beatFrac = beatPos % 1;
      const kickEnv = Math.pow(Math.max(0, 1 - beatFrac * 2.85), 2.15);
      // Синкопированный том/снейр на второй и четвёртой долях + лёгкий подхват восьмой
      const snareEnv =
        (barPhase >= 1 && barPhase < 2) || barPhase >= 3
          ? Math.pow(Math.max(0, 1 - beatFrac * 3.1), 2.0)
          : Math.pow(Math.max(0, 1 - ((beatFrac + 0.5) % 1) * 3.8), 2.4) * 0.45;
      const phraseSwell = 0.58 + 0.42 * Math.sin(elapsed * 0.38);

      rSub = softSaturate((0.1 + kickEnv * 0.68 * phraseSwell) * (0.65 + 0.35 * s));
      rBass = softSaturate((0.12 + kickEnv * 0.56 + snareEnv * 0.22) * (0.65 + 0.35 * s));
      rMid = softSaturate((0.14 + (0.24 + 0.18 * Math.sin(elapsed * 2.35)) * phraseSwell + snareEnv * 0.2) * (0.65 + 0.35 * s));
      rHigh = softSaturate((0.08 + snareEnv * 0.46 + 0.1 * Math.abs(Math.sin(elapsed * 6.2))) * (0.65 + 0.35 * s));

      if (beatFrac < 0.09 && this.clock - this.lastBeat > 0.24) {
        beatTriggered = true;
        beatPower = 0.68 + 0.24 * phraseSwell;
      }

      if (render) {
        for (let i = 0; i < 64; i++) {
          const u = i / 63;
          // Гармонические пики: бочка (0.10), голос/снейр (0.44), воздух/хэты (0.82)
          const dKick = (u - 0.1) * 5.2;
          const dMid = (u - 0.44) * 4.4;
          const dAir = (u - 0.82) * 5.0;
          const target = clamp(
            rBass * Math.exp(-dKick * dKick) * 1.1 +
              rMid * Math.exp(-dMid * dMid) * (0.78 + 0.22 * Math.sin(elapsed * 3.8 + i * 0.32)) +
              rHigh * Math.exp(-dAir * dAir) * (0.65 + 0.35 * Math.abs(Math.sin(elapsed * 6.4 + i * 0.5))),
            0,
            1.15
          );
          const cur = this.bins[i];
          this.bins[i] = damp(cur, target, target > cur ? 28 : 9.0, safeDt);
        }
      }
    } else if (!liveFft) {
      for (let i = 0; i < 64; i++) {
        this.bins[i] = damp(this.bins[i], 0.035 + 0.02 * Math.sin(elapsed * 1.3 + i * 0.25), 4, safeDt);
      }
    }

    // Быстрая музыкальная атака (транзиенты не запаздывают за барабанами) и бархатный спад без дёрганья
    const f = this.frame;
    f.sub = damp(f.sub, rSub, rSub > f.sub ? 34 : 6.4, safeDt);
    f.bass = damp(f.bass, rBass, rBass > f.bass ? 32 : 6.2, safeDt);
    f.mid = damp(f.mid, rMid, rMid > f.mid ? 22 : 6.8, safeDt);
    f.high = damp(f.high, rHigh, rHigh > f.high ? 28 : 8.5, safeDt);
    f.energy = f.sub * 0.27 + f.bass * 0.33 + f.mid * 0.25 + f.high * 0.15;
    f.playing = isPlaying;
    f.liveFft = liveFft;

    // Короткий удар между отрисовками передаём сцене один раз. Сила удара
    // независима от сглаженной огибающей, которая достигает пика позднее.
    this.pulseEnv *= Math.exp(-safeDt * 5.8);
    if (!isPlaying) this.pendingBeat = 0;
    if (isPlaying && beatTriggered) {
      this.pendingBeat = beatPower;
      this.lastBeat = this.clock;
      this.pulseEnv = Math.max(this.pulseEnv, beatPower);
    }
    f.beatPower = render ? this.pendingBeat : 0;
    f.beat = f.beatPower > 0;
    if (render) this.pendingBeat = 0;
    f.pulse = damp(f.pulse, this.pulseEnv, this.pulseEnv > f.pulse ? 44 : 11.5, safeDt);

    return f;
  }
}
