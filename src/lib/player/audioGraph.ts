import type { Station } from "../types";
import { isHardwareVolumeDevice } from "../deviceVolume";
import { safeStorage } from "../safeStorage";
import {
  applyEqualizerGraph,
  createEqualizerGraph,
  resetEqualizerComparison,
  type EqualizerGraph,
  type EqualizerSettings,
} from "../equalizer";
import type { EqualizerComparison } from "../equalizer";

export function enablePitchPreservation(el: HTMLAudioElement) {
  try {
    el.preservesPitch = true;
    const ext = el as HTMLAudioElement & { mozPreservesPitch?: boolean; webkitPreservesPitch?: boolean };
    ext.mozPreservesPitch = true;
    ext.webkitPreservesPitch = true;
  } catch {
    /* ignore */
  }
}

export function isPodcastStation(st: Station | null): boolean {
  if (!st || st.kind !== "vod") return false;
  if (st.id.startsWith("pc-") || st.id.startsWith("pli:pc-")) return true;
  return /подкаст|podcast|выпуск|шоу|лекци|интервью|аудиокниг|разговор/i.test(
    `${st.genre ?? ""} ${st.name ?? ""} ${st.city ?? ""}`
  );
}

export function bufferedAheadFor(audio: HTMLAudioElement): number {
  const ranges = audio.buffered;
  const position = audio.currentTime;
  for (let i = 0; i < ranges.length; i++) {
    if (ranges.start(i) <= position && ranges.end(i) >= position) return ranges.end(i) - position;
  }
  return 0;
}

export interface AudioGraphHandlers {
  onPlaying: () => void;
  onPause: () => void;
  onWaiting: () => void;
  onError: () => void;
  onEnded: () => void;
  onTime: () => void;
  onEqCanPlay: () => void;
  onEqComparisonChange: (comparison: EqualizerComparison) => void;
  onEqFailure: () => void;
  shouldKeepContextAwake: () => boolean;
}

export interface CrossfadeDeckSnapshot {
  el: HTMLAudioElement;
  isEq: boolean;
  eqSource: MediaElementAudioSourceNode | null;
  eqGain: GainNode | null;
  cleanupListeners?: () => void;
}

/**
 * Владеет парой аудиовыходов (нативный для потоков без CORS + изолированный Web Audio с EQ/анализатором),
 * скоростью воспроизведения, громкостью и переключением дек для бесшовного кроссфейда.
 */
export class AudioOutputGraph {
  /** Active output: native playback stays untouched for streams which do not grant CORS. */
  audio: HTMLAudioElement = new Audio();
  nativeAudio: HTMLAudioElement = this.audio;
  eqAudio: HTMLAudioElement = new Audio();
  eqContext: AudioContext | null = null;
  eqGraph: EqualizerGraph | null = null;
  activeEqDeckGain: GainNode | null = null;
  podcastRate = Math.min(2.5, Math.max(0.5, Number(safeStorage.getItem("radio.rate")) || 1));
  musicVodRate = Math.min(2.5, Math.max(0.5, Number(safeStorage.getItem("radio.musicRate")) || 1));

  private eqInputBus: GainNode | null = null;
  private activeEqSource: MediaElementAudioSourceNode | null = null;
  private nativeCleanup?: () => void;
  private eqCleanup?: () => void;
  private readonly handlers: AudioGraphHandlers;

  constructor(handlers: AudioGraphHandlers) {
    this.handlers = handlers;
    this.nativeAudio.preload = "none";
    this.eqAudio.preload = "none";
    this.eqAudio.crossOrigin = "anonymous";
    enablePitchPreservation(this.nativeAudio);
    enablePitchPreservation(this.eqAudio);
    this.nativeCleanup = this.bindAudioEvents(this.nativeAudio);
    this.eqCleanup = this.bindAudioEvents(this.eqAudio);
  }

  get isEqActive(): boolean {
    return this.audio === this.eqAudio;
  }

  get isNativeActive(): boolean {
    return this.audio === this.nativeAudio;
  }

  private bindAudioEvents(audio: HTMLAudioElement): () => void {
    const ctrl = new AbortController();
    const opts = { signal: ctrl.signal };
    const active = (fn: () => void) => () => {
      if (this.audio === audio) fn();
    };
    audio.addEventListener("playing", active(this.handlers.onPlaying), opts);
    audio.addEventListener("pause", active(this.handlers.onPause), opts);
    audio.addEventListener("waiting", active(this.handlers.onWaiting), opts);
    audio.addEventListener("error", active(this.handlers.onError), opts);
    audio.addEventListener("ended", active(this.handlers.onEnded), opts);
    audio.addEventListener("timeupdate", active(this.handlers.onTime), opts);
    audio.addEventListener("durationchange", active(this.handlers.onTime), opts);
    audio.addEventListener(
      "canplay",
      active(() => {
        if (audio === this.eqAudio) this.handlers.onEqCanPlay();
      }),
      opts
    );
    return () => ctrl.abort();
  }

  targetRateFor(st: Station | null): number {
    if (!st || st.kind !== "vod") return 1;
    return isPodcastStation(st) ? this.podcastRate : this.musicVodRate;
  }

  setRateValue(st: Station | null, r: number): number {
    const clean = Math.min(2.5, Math.max(0.5, Math.round(r * 100) / 100));
    if (st && st.kind === "vod" && !isPodcastStation(st)) {
      this.musicVodRate = clean;
      try { safeStorage.setItem("radio.musicRate", String(clean)); } catch { /* ignore */ }
    } else {
      this.podcastRate = clean;
      try { safeStorage.setItem("radio.rate", String(clean)); } catch { /* ignore */ }
    }
    return clean;
  }

  applyPlaybackRate(audio: HTMLAudioElement, rate: number) {
    enablePitchPreservation(audio);
    audio.defaultPlaybackRate = rate;
    audio.playbackRate = rate;
  }

  currentOutputLevel(volume: number, muted: boolean, sleepGain: number): number {
    if (isHardwareVolumeDevice()) return 1 * sleepGain;
    return muted ? 0 : volume * sleepGain;
  }

  applyAudioSettings(
    audio: HTMLAudioElement,
    station: Station | null,
    opts: {
      volume: number;
      muted: boolean;
      sleepGain: number;
      incomingFade: number;
      rampActive: boolean;
      syncNativeCrossfade: (masterLevel: number, muted: boolean) => void;
    }
  ) {
    this.applyPlaybackRate(audio, this.targetRateFor(station));
    this.applyOutputVolume(audio, opts);
  }

  applyOutputVolume(
    audio: HTMLAudioElement,
    opts: {
      volume: number;
      muted: boolean;
      sleepGain: number;
      incomingFade: number;
      rampActive: boolean;
      syncNativeCrossfade: (masterLevel: number, muted: boolean) => void;
    }
  ) {
    const fade = Math.max(0, Math.min(1, opts.incomingFade));
    const level = this.currentOutputLevel(opts.volume, opts.muted, opts.sleepGain);
    if (audio === this.eqAudio) {
      // Web Audio owns master volume/mute; per-deck GainNode owns crossfade envelope.
      audio.volume = 1;
      audio.muted = false;
      if (this.activeEqDeckGain && this.eqContext && !opts.rampActive) {
        try {
          this.activeEqDeckGain.gain.setTargetAtTime(fade, this.eqContext.currentTime, 0.018);
        } catch {
          this.activeEqDeckGain.gain.value = fade;
        }
      }
      this.setEqualizerOutputLevel(level);
    } else if (isHardwareVolumeDevice()) {
      audio.volume = 1 * opts.sleepGain;
      audio.muted = false;
    } else {
      audio.volume = Math.max(0, Math.min(1, opts.volume * opts.sleepGain * fade));
      audio.muted = opts.muted;
    }
    opts.syncNativeCrossfade(level, opts.muted);
  }

  private setEqualizerOutputLevel(level: number) {
    if (!this.eqGraph || !this.eqContext) return;
    const param = this.eqGraph.outputGain.gain;
    try {
      param.cancelScheduledValues(this.eqContext.currentTime);
      param.setTargetAtTime(level, this.eqContext.currentTime, 0.025);
    } catch {
      param.value = level;
    }
  }

  applyEqualizer(settings: EqualizerSettings, bypass: boolean, level: number) {
    if (this.eqGraph && this.eqContext) {
      applyEqualizerGraph(this.eqGraph, this.eqContext, settings, bypass, level);
    }
  }

  resetComparison(): EqualizerComparison | null {
    if (!this.eqGraph) return null;
    resetEqualizerComparison(this.eqGraph);
    return this.eqGraph.comparison;
  }

  /** Create the graph only after a user gesture, and only on its isolated CORS-capable audio element. */
  ensureEqualizerGraph(incomingFade: number, applyNow: () => void): boolean {
    if (this.eqGraph?.failed) return false;
    if (this.eqGraph && this.eqContext) {
      // Queue resume even if a preceding suspend() has not resolved yet.
      void this.eqContext.resume().catch(() => undefined);
      return true;
    }
    const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    if (!Ctor) return false;
    let context: AudioContext | null = null;
    try {
      try {
        context = new Ctor({ latencyHint: "playback" });
      } catch {
        context = new Ctor();
      }
      this.eqAudio.crossOrigin = "anonymous";
      if (!context.audioWorklet) throw new Error("AudioWorklet недоступен");
      const bus = context.createGain();
      bus.gain.value = 1;
      const source = context.createMediaElementSource(this.eqAudio);
      const deckGain = context.createGain();
      deckGain.gain.value = incomingFade;
      source.connect(deckGain);
      deckGain.connect(bus);
      this.eqInputBus = bus;
      this.activeEqSource = source;
      this.activeEqDeckGain = deckGain;
      this.eqGraph = createEqualizerGraph(context, bus, context.destination);
      this.eqContext = context;
      this.eqGraph.onComparisonChange = (comparison) => this.handlers.onEqComparisonChange(comparison);
      this.eqGraph.onFailure = () => this.handlers.onEqFailure();
      const ac = context;
      let lastAutoResumeAt = 0;
      ac.addEventListener("statechange", () => {
        // Не перехватываем аудиофокус при OS-прерывании ("interrupted": звонок, навигатор, Bluetooth в машине),
        // иначе возникает пинг-понг с системой и сброс Bluetooth-профиля.
        if (
          this.eqContext === ac &&
          this.audio === this.eqAudio &&
          this.handlers.shouldKeepContextAwake() &&
          ac.state === "suspended" &&
          Date.now() - lastAutoResumeAt > 1500
        ) {
          lastAutoResumeAt = Date.now();
          void ac.resume().catch(() => undefined);
        }
      });
      applyNow();
      if (context.state === "suspended") void context.resume().catch(() => undefined);
      return true;
    } catch {
      if (context) void context.close().catch(() => undefined);
      this.eqContext = null;
      this.eqInputBus = null;
      this.activeEqSource = null;
      this.activeEqDeckGain = null;
      this.eqGraph = null;
      return false;
    }
  }

  private createFreshNativeAudio(): { el: HTMLAudioElement; cleanup: () => void } {
    const el = new Audio();
    el.preload = "none";
    enablePitchPreservation(el);
    const cleanup = this.bindAudioEvents(el);
    return { el, cleanup };
  }

  private createFreshEqDeck(): {
    el: HTMLAudioElement;
    src: MediaElementAudioSourceNode;
    gain: GainNode;
    cleanup: () => void;
  } | null {
    if (!this.eqContext || !this.eqInputBus) return null;
    try {
      const el = new Audio();
      el.preload = "none";
      el.crossOrigin = "anonymous";
      enablePitchPreservation(el);
      const src = this.eqContext.createMediaElementSource(el);
      const gain = this.eqContext.createGain();
      gain.gain.value = 1;
      src.connect(gain);
      gain.connect(this.eqInputBus);
      const cleanup = this.bindAudioEvents(el);
      return { el, src, gain, cleanup };
    } catch {
      return null;
    }
  }

  /** Выделяет новую деку для входящего потока и возвращает снимок старой для CrossfadeController. */
  swapDeckForCrossfade(): CrossfadeDeckSnapshot | null {
    const oldEl = this.audio;
    const isEq = oldEl === this.eqAudio;
    let freshEq: ReturnType<AudioOutputGraph["createFreshEqDeck"]> = null;
    if (isEq) {
      freshEq = this.createFreshEqDeck();
      if (!freshEq) return null;
    }
    const snapshot: CrossfadeDeckSnapshot = {
      el: oldEl,
      isEq,
      eqSource: isEq ? this.activeEqSource : null,
      eqGain: isEq ? this.activeEqDeckGain : null,
      cleanupListeners: isEq ? this.eqCleanup : this.nativeCleanup,
    };
    if (isEq && freshEq) {
      this.eqAudio = freshEq.el;
      this.eqCleanup = freshEq.cleanup;
      this.activeEqSource = freshEq.src;
      this.activeEqDeckGain = freshEq.gain;
    } else {
      const freshNative = this.createFreshNativeAudio();
      this.nativeAudio = freshNative.el;
      this.nativeCleanup = freshNative.cleanup;
    }
    return snapshot;
  }

  useElement(audio: HTMLAudioElement, applySettings: (a: HTMLAudioElement) => void, hasEqOutgoing: boolean) {
    this.audio = audio;
    applySettings(audio);
    if (audio === this.nativeAudio && !hasEqOutgoing) {
      this.suspendContext();
    }
  }

  suspendIfNative = () => {
    if (this.audio === this.nativeAudio) this.suspendContext();
  };

  suspendContext() {
    void this.eqContext?.suspend().catch(() => undefined);
  }

  resumeContextIfSuspended() {
    if (this.audio === this.eqAudio && this.eqContext && (this.eqContext.state === "suspended" || (this.eqContext.state as string) === "interrupted")) {
      void this.eqContext.resume().catch(() => undefined);
    }
  }

  getAnalyser(): { analyser: AnalyserNode; sampleRate: number } | null {
    if (this.audio === this.eqAudio && this.eqGraph?.analyser && this.eqContext && this.eqContext.state === "running") {
      return { analyser: this.eqGraph.analyser, sampleRate: this.eqContext.sampleRate };
    }
    return null;
  }

  getVisualTap(): { context: AudioContext; node: AudioNode } | null {
    if (this.audio === this.eqAudio && this.eqContext && this.eqGraph && !this.audio.paused) {
      return { context: this.eqContext, node: this.eqGraph.visualTapGain };
    }
    return null;
  }

  dispose() {
    this.eqGraph?.dispose();
    this.eqGraph = null;
    void this.eqContext?.close().catch(() => undefined);
    this.eqContext = null;
    this.eqInputBus = null;
    this.activeEqSource = null;
    this.activeEqDeckGain = null;
    this.nativeCleanup?.();
    this.eqCleanup?.();
  }
}
