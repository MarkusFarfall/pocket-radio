import type Hls from "hls.js";
import type { DelayHandle } from "../delayBuffer";

export interface OutgoingDeckInput {
  el: HTMLAudioElement;
  isEq: boolean;
  eqSource: MediaElementAudioSourceNode | null;
  eqGain: GainNode | null;
  hls: Hls | null;
  delayHandle: DelayHandle | null;
  blobUrl: string | null;
  cleanupListeners?: () => void;
}

interface OutgoingDeck extends OutgoingDeckInput {
  duckLevel: number;
  currentGain: number;
  holdTimer: number | null;
  rampTimer: number | null;
}

export interface HandoffHooks {
  eqContext: AudioContext | null;
  getMasterLevel: () => number;
  isMuted: () => boolean;
  applyIncomingVolume: () => void;
  suspendContextIfNative?: () => void;
}

export interface EnvelopeOptions extends HandoffHooks {
  crossfadeSec: number;
  incomingIsEq: boolean;
  incomingGain: GainNode | null;
}

const CURVE_POINTS = 64;

/**
 * Контроллер переключения и плавного equal-power кроссфейда между уходящей и входящей деками.
 * Для EQ→EQ переходов использует точное планирование Web Audio `AudioParam` (`setValueCurveAtTime`),
 * а для нативных `<audio>` или смешанных переходов — fallback на 30-мс JS-интервал.
 */
export class CrossfadeController {
  private deck: OutgoingDeck | null = null;
  private _incomingFade = 1;
  private _audioParamRampActive = false;
  private activeIncomingGain: GainNode | null = null;
  private activeContext: AudioContext | null = null;

  get incomingFade(): number {
    return this._incomingFade;
  }

  get hasEqOutgoing(): boolean {
    return Boolean(this.deck?.isEq);
  }

  get isAudioParamRampActive(): boolean {
    return this._audioParamRampActive;
  }

  resetIncomingFade(): void {
    if (this._audioParamRampActive && this.activeIncomingGain && this.activeContext) {
      try {
        const now = this.activeContext.currentTime;
        this.activeIncomingGain.gain.cancelScheduledValues(now);
        this.activeIncomingGain.gain.setValueAtTime(1, now);
      } catch {
        this.activeIncomingGain.gain.value = 1;
      }
    }
    this._audioParamRampActive = false;
    this.activeIncomingGain = null;
    this.activeContext = null;
    this._incomingFade = 1;
  }

  dispose(opts?: { suspendContextIfNative?: () => void }): void {
    const d = this.deck;
    if (!d) return;
    this.deck = null;
    if (this._audioParamRampActive && this.activeIncomingGain && this.activeContext) {
      try {
        const now = this.activeContext.currentTime;
        this.activeIncomingGain.gain.cancelScheduledValues(now);
        this.activeIncomingGain.gain.setValueAtTime(this._incomingFade, now);
      } catch {
        /* ignore */
      }
    }
    this._audioParamRampActive = false;
    this.activeIncomingGain = null;
    this.activeContext = null;
    if (d.holdTimer !== null) window.clearTimeout(d.holdTimer);
    if (d.rampTimer !== null) {
      window.clearTimeout(d.rampTimer);
      window.clearInterval(d.rampTimer);
    }
    d.cleanupListeners?.();
    try {
      d.el.pause();
    } catch {
      /* ignore */
    }
    try {
      d.delayHandle?.stop();
    } catch {
      /* ignore */
    }
    try {
      d.hls?.destroy();
    } catch {
      /* ignore */
    }
    try {
      d.el.removeAttribute("src");
      d.el.load();
    } catch {
      /* ignore */
    }
    if (d.blobUrl) {
      URL.revokeObjectURL(d.blobUrl);
    }
    if (d.eqSource) {
      try {
        d.eqSource.disconnect();
      } catch {
        /* ignore */
      }
    }
    if (d.eqGain) {
      try {
        d.eqGain.disconnect();
      } catch {
        /* ignore */
      }
    }
    opts?.suspendContextIfNative?.();
  }

  /** Обновляет громкость/mute нативной уходящей деки при изменении мастер-уровня во время фейда. */
  syncNativeOutputLevel(masterLevel: number, muted: boolean): void {
    const d = this.deck;
    if (!d || d.isEq) return;
    d.el.muted = muted;
    d.el.volume = Math.max(0, Math.min(1, masterLevel * d.currentGain));
  }

  private setDeckGain(d: OutgoingDeck, factor: number, eqContext: AudioContext | null, masterLevel: number, muted: boolean): void {
    const f = Math.max(0, Math.min(1, factor));
    d.currentGain = f;
    if (d.isEq && d.eqGain) {
      if (eqContext) {
        try {
          d.eqGain.gain.setTargetAtTime(f, eqContext.currentTime, 0.02);
          return;
        } catch {
          /* fallback below */
        }
      }
      d.eqGain.gain.value = f;
      return;
    }
    d.el.muted = muted;
    d.el.volume = Math.max(0, Math.min(1, masterLevel * f));
  }

  /**
   * Сохраняет текущую играющую деку (без паузы во время сетевого коннекта новой станции)
   * и включает защитный таймер на случай зависания входящего потока.
   */
  beginHandoff(input: OutgoingDeckInput, hooks: HandoffHooks): void {
    this.dispose({ suspendContextIfNative: hooks.suspendContextIfNative });
    const deck: OutgoingDeck = {
      ...input,
      duckLevel: 0.85,
      currentGain: 0.85,
      holdTimer: null,
      rampTimer: null,
    };
    this.deck = deck;
    this._incomingFade = 0.015;
    this._audioParamRampActive = false;
    this.activeIncomingGain = null;
    this.activeContext = null;
    this.setDeckGain(deck, deck.duckLevel, hooks.eqContext, hooks.getMasterLevel(), hooks.isMuted());

    // Защитный таймер: если новая станция буферизуется дольше 4.2 с или упала — мягко гасим старую деку
    deck.holdTimer = window.setTimeout(() => {
      if (this.deck !== deck) return;
      deck.holdTimer = null;
      const fadeStart = performance.now();
      const fadeMs = 650;
      deck.rampTimer = window.setInterval(() => {
        if (this.deck !== deck) return;
        const k = Math.min(1, (performance.now() - fadeStart) / fadeMs);
        this.setDeckGain(deck, deck.duckLevel * (1 - k), hooks.eqContext, hooks.getMasterLevel(), hooks.isMuted());
        if (k >= 1) {
          this._incomingFade = 1;
          hooks.applyIncomingVolume();
          this.dispose({ suspendContextIfNative: hooks.suspendContextIfNative });
        }
      }, 30);
    }, 4200);
  }

  /** Запускает equal-power кроссфейд в точную миллисекунду старта звука новой станции (`onPlaying`). */
  runEnvelope(opts: EnvelopeOptions): void {
    const deck = this.deck;
    if (!deck || opts.crossfadeSec <= 0.05) {
      this.resetIncomingFade();
      opts.applyIncomingVolume();
      this.dispose({ suspendContextIfNative: opts.suspendContextIfNative });
      return;
    }
    if (deck.holdTimer !== null) {
      window.clearTimeout(deck.holdTimer);
      deck.holdTimer = null;
    }
    if (deck.rampTimer !== null) {
      window.clearTimeout(deck.rampTimer);
      window.clearInterval(deck.rampTimer);
      deck.rampTimer = null;
    }

    const durationMs = Math.max(250, Math.round(opts.crossfadeSec * 1000));
    const startOut = deck.currentGain;

    if (
      deck.isEq &&
      deck.eqGain &&
      opts.incomingIsEq &&
      opts.incomingGain &&
      opts.eqContext &&
      opts.eqContext.state === "running"
    ) {
      try {
        const now = opts.eqContext.currentTime;
        const durSec = durationMs / 1000;
        const startIn = Math.min(1, Math.max(0.001, this._incomingFade));
        const inCurve = new Float32Array(CURVE_POINTS);
        const outCurve = new Float32Array(CURVE_POINTS);
        for (let i = 0; i < CURVE_POINTS; i++) {
          const angle = (i / (CURVE_POINTS - 1)) * Math.PI * 0.5;
          inCurve[i] = startIn + (1 - startIn) * Math.sin(angle);
          outCurve[i] = Math.cos(angle) * startOut;
        }
        opts.incomingGain.gain.cancelScheduledValues(now);
        opts.incomingGain.gain.setValueAtTime(inCurve[0], now);
        opts.incomingGain.gain.setValueCurveAtTime(inCurve, now, durSec);

        deck.eqGain.gain.cancelScheduledValues(now);
        deck.eqGain.gain.setValueAtTime(startOut, now);
        deck.eqGain.gain.setValueCurveAtTime(outCurve, now, durSec);

        this._audioParamRampActive = true;
        this.activeIncomingGain = opts.incomingGain;
        this.activeContext = opts.eqContext;

        deck.rampTimer = window.setTimeout(() => {
          if (this.deck !== deck) return;
          this._audioParamRampActive = false;
          this.activeIncomingGain = null;
          this.activeContext = null;
          this._incomingFade = 1;
          opts.applyIncomingVolume();
          this.dispose({ suspendContextIfNative: opts.suspendContextIfNative });
        }, durationMs + 30);
        return;
      } catch {
        this._audioParamRampActive = false;
        this.activeIncomingGain = null;
        this.activeContext = null;
      }
    }

    const startedAt = performance.now();
    deck.rampTimer = window.setInterval(() => {
      if (this.deck !== deck) return;
      const t = Math.min(1, (performance.now() - startedAt) / durationMs);
      // Equal-power синус/косинус кривая: без провала громкости в середине перехода!
      const angle = t * Math.PI * 0.5;
      this._incomingFade = Math.sin(angle);
      const outGain = Math.cos(angle) * startOut;
      opts.applyIncomingVolume();
      this.setDeckGain(deck, outGain, opts.eqContext, opts.getMasterLevel(), opts.isMuted());
      if (t >= 1) {
        this._incomingFade = 1;
        opts.applyIncomingVolume();
        this.dispose({ suspendContextIfNative: opts.suspendContextIfNative });
      }
    }, 30);
  }
}
