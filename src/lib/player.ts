import { useSyncExternalStore } from "react";
import type Hls from "hls.js";
import { db, getSetting, setSetting, setSettingsBulk } from "./db";
import { itemStationId, itemToStation, loadProgress } from "./playlistModel";
import type { FallbackInfo, Playlist, Station } from "./types";
import { ambient } from "./ambient";
import { toast } from "./toast";
import { LiveRecovery } from "./player/liveRecovery";
import { RETRY_BACKOFF_MS } from "./net/backoff";
import { fixText } from "./text";
import { cachedBlobUrl } from "./offline";
import { markSyncKey } from "./syncBus";
import { stationDocKey, prefDocKey } from "./syncKeys";
import { fetchCddaWav, parseCddaTrackUrl } from "./cdda";
import { connectivity } from "./connectivity";
import { isHardwareVolumeDevice, onHardwareVolumeModeChange } from "./deviceVolume";
import { isLanUrl, mixedContentRisk } from "./templates";
import { artworkUrl } from "./artwork";
import {
  applyEqualizerGraph,
  createEqualizerGraph,
  loadEqualizerSettings,
  normalizeEqualizerSettings,
  saveEqualizerPreset,
  saveEqualizerSettings,
  selectEqualizerPreset,
  setEqualizerBand,
  setEqualizerPreamp,
  deleteEqualizerPreset,
  resetEqualizerComparison,
  emptyEqualizerComparison,
  type EqualizerGraph,
  type EqualizerSettings,
} from "./equalizer";

import { safeStorage } from "./safeStorage";
import { setupMediaSession, updateMediaSession } from "./player/mediaSession";
import { PlayStats } from "./player/stats";
import { fetchMeta, fetchMetaViaApi } from "./player/meta";
import { describeHlsDetails, describeMediaError } from "./mediaErrorText";
import {
  type Status,
  type EqualizerAvailability,
  type Meta,
  type PlayerSourceContext,
  type TrackEntry,
  type PlayerState,
  type TimeState,
  type PlayerDelay,
  sameDelay,
} from "./player/types";
export type { Status, EqualizerAvailability, Meta, PlayerSourceContext, TrackEntry, PlayerState, TimeState, PlayerDelay };


const FADE_MS = 20000;

/** Допуск «слушатель на краю эфира» для HLS DVR (сек). */
const HLS_EDGE_SLACK = 2.5;

interface OutgoingDeck {
  el: HTMLAudioElement;
  isEq: boolean;
  eqSource: MediaElementAudioSourceNode | null;
  eqGain: GainNode | null;
  hls: Hls | null;
  delayHandle: import("./delayBuffer").DelayHandle | null;
  blobUrl: string | null;
  duckLevel: number;
  holdTimer: number | null;
  rampTimer: number | null;
}

function enablePitchPreservation(el: HTMLAudioElement) {
  try {
    el.preservesPitch = true;
    const ext = el as HTMLAudioElement & { mozPreservesPitch?: boolean; webkitPreservesPitch?: boolean };
    ext.mozPreservesPitch = true;
    ext.webkitPreservesPitch = true;
  } catch {
    /* ignore */
  }
}

class Engine {
  /** Active output: native playback stays untouched for streams which do not grant CORS. */
  private audio = new Audio();
  private nativeAudio = this.audio;
  private eqAudio = new Audio();
  private eqContext: AudioContext | null = null;
  private eqInputBus: GainNode | null = null;
  private activeEqSource: MediaElementAudioSourceNode | null = null;
  private activeEqDeckGain: GainNode | null = null;
  private eqGraph: EqualizerGraph | null = null;
  private outgoingDeck: OutgoingDeck | null = null;
  private incomingFade = 1;
  private podcastRate = Math.min(2.5, Math.max(0.5, Number(safeStorage.getItem("radio.rate")) || 1));
  private musicVodRate = Math.min(2.5, Math.max(0.5, Number(safeStorage.getItem("radio.musicRate")) || 1));
  private hlsDvrTimer: number | null = null;
  private hlsDetachedFromLive = false;
  private sleepGain = 1;
  private hls: Hls | null = null;
  private state: PlayerState;
  private time: TimeState = { position: 0, duration: 0 };
  /** Отдельный стор для буфера «Машины времени»: он тикает ~1 раз/с, и держать его в основном
   *  состоянии — значит ре-рендерить всё дерево App каждую секунду (см. P1, v26). */
  private delayState: PlayerDelay | null = null;
  private listeners = new Set<() => void>();
  private timeListeners = new Set<() => void>();
  private delayListeners = new Set<() => void>();
  private catalog = new Map<string, Station>();
  /** Станции из «Обзора»: можно слушать, не добавляя в каталог. */
  private ephemeral = new Map<string, Station>();
  private token = 0;
  private readonly live = new LiveRecovery();
  private unsubscribeRoute?: () => void;
  private vodHlsRetries = 0;
  private playingSince = 0;
  private routeChangedAt = -Infinity;
  private playedDirectly = false;
  /** Отложенный автопереход к следующей станции при недоступности текущей. */
  private autoSkipTimer: number | null = null;
  /** Сколько недоступных треков/станций подряд мы перепрыгнули в текущей серии. */
  private skipStreak = 0;
  /** Станции, которые уже не ответили в рамках текущей серии автоперебора (защита от зацикливания). */
  private failedIds = new Set<string>();
  /** Показать тост «В эфире: …» при фактическом старте звука (для «Удиви меня» и автоперескока). */
  private announceOnPlay = false;
  /** Подгрузчик новой порции случайных станций, когда очередь «Удиви меня» исчерпана. */
  private surpriseRefill: ((excludeId?: string, excludeUrl?: string) => Promise<{ pick: Station; queue: string[] }>) | null = null;
  private playlistRetries = 0;
  private playlistRetryTimer: number | null = null;
  private playlistRetryToken: number | null = null;
  private playlistRetryInProgressToken: number | null = null;
  private bufferSince: number | null = null;
  private wasPlaying = false;
  private playStats = new PlayStats();
  private blobUrl: string | null = null;
  private loadAbort: AbortController | null = null;
  private seekAbort: AbortController | null = null;
  private metaTimer: number | null = null;
  private timers: number[] = [];
  /** Отложенный возврат названия станции после переопределения метаданных распознаванием. */
  private metaRevertTimer: number | null = null;
  private sleepTimer: number | null = null;
  private lastResumeSave = 0;
  private switching = false;
  private wantsPlayback = false;
  private hiddenWhilePlaying = false;
  private interruptedWhilePlaying = false;
  private involuntaryPauseTimer: number | null = null;
  private involuntaryPauseCount = 0;
  private involuntaryPauseWindowAt = 0;
  private lastPlayheadTime = -1;
  private stalledPlayheadChecks = 0;
  private handledEndedToken: number | null = null;
  private equalizerFallbackToken: number | null = null;
  private visualAnalyserWanted = false;
  private delayHandle: import("./delayBuffer").DelayHandle | null = null;

  constructor() {
    const hwVol = isHardwareVolumeDevice();
    const savedVol = Number(safeStorage.getItem("radio.volume") ?? "0.8");
    const initialVol = hwVol ? 1 : isFinite(savedVol) ? Math.min(1, Math.max(0, savedVol)) : 0.8;
    const rawCf = safeStorage.getItem("radio.crossfade");
    const parsedCf = rawCf === null ? 2.5 : Number(rawCf);
    const initialCf = Number.isFinite(parsedCf) ? Math.min(8, Math.max(0, parsedCf)) : 2.5;
    this.state = {
      station: null,
      status: "idle",
      error: null,
      volume: initialVol,
      muted: false,
      isLive: true,
      meta: null,
      sleepAt: null,
      queue: [],
      dataSaver: safeStorage.getItem("radio.dataSaver") === "1",
      timeMachine: safeStorage.getItem("radio.timeMachine") !== "0",
      noAutoSkip: safeStorage.getItem("radio.noautoskip") === "1",
      crossfadeSec: initialCf,
      fromCache: false,
      rate: this.podcastRate,
      equalizer: loadEqualizerSettings(),
      equalizerAvailability: "idle",
      equalizerBypass: false,
      equalizerComparison: emptyEqualizerComparison(),
      history: [],
      fallback: null,
      sourcePlaylistId: null,
      sourceContext: null,
    };
    this.nativeAudio.preload = "none";
    this.eqAudio.preload = "none";
    this.eqAudio.crossOrigin = "anonymous";
    enablePitchPreservation(this.nativeAudio);
    enablePitchPreservation(this.eqAudio);
    this.bindAudioEvents(this.nativeAudio);
    this.bindAudioEvents(this.eqAudio);
    this.applyAudioSettings(this.nativeAudio);
    onHardwareVolumeModeChange(() => {
      if (isHardwareVolumeDevice()) {
        this.set({ volume: 1, muted: false });
      } else {
        const v = Number(safeStorage.getItem("radio.volume") ?? "0.8");
        this.set({ volume: isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.8 });
      }
      this.applyAudioSettings(this.audio);
    });
    ambient.setEqualizer(this.state.equalizer);
    ambient.onEqualizerChange = () => {
      if (this.state.fallback?.kind === "ambient") this.set({
        equalizerAvailability: ambient.equalizerAvailability,
        equalizerComparison: ambient.equalizerComparison,
      });
    };
    this.ensureTimers();
    window.addEventListener("pagehide", this.onPageHide);
    // Диагностика (только при pr.debug): снапшот состояния для поддержки и e2e.
    if (safeStorage.getItem("pr.debug") === "1") {
      (window as unknown as { __prState: () => unknown }).__prState = () => {
        const s = this.state;
        return {
          status: s.status,
          error: s.error,
          station: s.station?.id ?? null,
          kind: s.station?.kind ?? null,
          fb: s.fallback?.kind ?? null,
          delay: this.delayState,
          muted: s.muted,
          blob: (this.audio.src || "").startsWith("blob:"),
        };
      };
      import("./connectivity").then(({ connectivity }) => {
        (window as unknown as { __prNet: () => unknown }).__prNet = () => ({ online: connectivity.isOnline() });
      });
    }
    window.addEventListener("pageshow", this.onPageShow);
    window.addEventListener("focus", this.onWindowFocus);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.setupMediaSession();
  }

  private bindAudioEvents(audio: HTMLAudioElement) {
    const active = (fn: () => void) => () => {
      if (this.audio === audio) fn();
    };
    audio.addEventListener("playing", active(this.onPlaying));
    audio.addEventListener("pause", active(this.onPause));
    audio.addEventListener("waiting", active(this.onWaiting));
    audio.addEventListener("error", active(this.onError));
    audio.addEventListener("ended", active(this.onEnded));
    audio.addEventListener("timeupdate", active(this.onTime));
    audio.addEventListener("durationchange", active(this.onTime));
    audio.addEventListener("canplay", active(() => {
      if (audio === this.eqAudio && this.state.equalizer.enabled) this.set({ equalizerAvailability: "available" });
    }));
  }

  private currentOutputLevel(): number {
    if (isHardwareVolumeDevice()) return 1 * this.sleepGain;
    return this.state.muted ? 0 : this.state.volume * this.sleepGain;
  }

  private isPodcastStation(st: Station | null = this.state.station): boolean {
    if (!st || st.kind !== "vod") return false;
    if (st.id.startsWith("pc-") || st.id.startsWith("pli:pc-")) return true;
    return /подкаст|podcast|выпуск|шоу|лекци|интервью|аудиокниг|разговор/i.test(
      `${st.genre ?? ""} ${st.name ?? ""} ${st.city ?? ""}`
    );
  }

  private targetRateFor(st: Station | null = this.state.station): number {
    if (!st || st.kind !== "vod") return 1;
    return this.isPodcastStation(st) ? this.podcastRate : this.musicVodRate;
  }

  private applyAudioSettings(audio: HTMLAudioElement) {
    enablePitchPreservation(audio);
    const rate = this.targetRateFor(this.state.station);
    audio.defaultPlaybackRate = rate;
    audio.playbackRate = rate;
    this.applyOutputVolume(audio);
  }

  private applyOutputVolume(audio: HTMLAudioElement) {
    const fade = Math.max(0, Math.min(1, this.incomingFade));
    if (audio === this.eqAudio) {
      // Web Audio owns master volume/mute; per-deck GainNode owns crossfade envelope.
      audio.volume = 1;
      audio.muted = false;
      if (this.activeEqDeckGain && this.eqContext) {
        try {
          this.activeEqDeckGain.gain.setTargetAtTime(fade, this.eqContext.currentTime, 0.018);
        } catch {
          this.activeEqDeckGain.gain.value = fade;
        }
      }
      this.setEqualizerOutputLevel();
    } else if (isHardwareVolumeDevice()) {
      audio.volume = 1 * this.sleepGain;
      audio.muted = false;
    } else {
      audio.volume = Math.max(0, Math.min(1, this.state.volume * this.sleepGain * fade));
      audio.muted = this.state.muted;
    }
  }

  private createFreshNativeAudio(): HTMLAudioElement {
    const el = new Audio();
    el.preload = "none";
    enablePitchPreservation(el);
    this.bindAudioEvents(el);
    return el;
  }

  private createFreshEqDeck(): { el: HTMLAudioElement; src: MediaElementAudioSourceNode; gain: GainNode } | null {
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
      this.bindAudioEvents(el);
      return { el, src, gain };
    } catch {
      return null;
    }
  }

  private disposeOutgoingDeck() {
    const d = this.outgoingDeck;
    if (!d) return;
    this.outgoingDeck = null;
    if (d.holdTimer !== null) window.clearTimeout(d.holdTimer);
    if (d.rampTimer !== null) window.clearInterval(d.rampTimer);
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
      try { d.eqSource.disconnect(); } catch { /* ignore */ }
    }
    if (d.eqGain) {
      try { d.eqGain.disconnect(); } catch { /* ignore */ }
    }
    if (this.audio === this.nativeAudio) {
      void this.eqContext?.suspend().catch(() => undefined);
    }
  }

  private setOutgoingDeckGain(d: OutgoingDeck, factor: number) {
    const f = Math.max(0, Math.min(1, factor));
    if (d.isEq && d.eqGain) {
      if (this.eqContext) {
        try {
          d.eqGain.gain.setTargetAtTime(f, this.eqContext.currentTime, 0.02);
          return;
        } catch {
          /* fallback below */
        }
      }
      d.eqGain.gain.value = f;
      return;
    }
    const master = this.currentOutputLevel();
    d.el.muted = this.state.muted;
    d.el.volume = Math.max(0, Math.min(1, master * f));
  }

  /**
   * Сохраняет текущую играющую деку в `outgoingDeck` (без паузы во время сетевого коннекта новой станции!)
   * и выделяет свежий аудиоэлемент для входящего потока.
   */
  private beginCrossfadeHandoff(): boolean {
    this.disposeOutgoingDeck();
    const oldEl = this.audio;
    const isEq = oldEl === this.eqAudio;
    let freshEq: { el: HTMLAudioElement; src: MediaElementAudioSourceNode; gain: GainNode } | null = null;
    if (isEq) {
      freshEq = this.createFreshEqDeck();
      if (!freshEq) return false;
    }

    const deck: OutgoingDeck = {
      el: oldEl,
      isEq,
      eqSource: isEq ? this.activeEqSource : null,
      eqGain: isEq ? this.activeEqDeckGain : null,
      hls: this.hls,
      delayHandle: this.delayHandle,
      blobUrl: this.blobUrl,
      duckLevel: 0.85,
      holdTimer: null,
      rampTimer: null,
    };

    // Отвязываем ресурсы старой деки от активного движка, чтобы teardownSource() их не убил раньше конца фейда
    this.hls = null;
    this.delayHandle = null;
    this.blobUrl = null;
    this.stopHlsDvrMonitor();
    this.loadAbort?.abort();
    this.loadAbort = null;
    this.seekAbort?.abort();
    this.seekAbort = null;
    this.stopMetaPolling();

    if (isEq && freshEq) {
      this.eqAudio = freshEq.el;
      this.activeEqSource = freshEq.src;
      this.activeEqDeckGain = freshEq.gain;
    } else {
      this.nativeAudio = this.createFreshNativeAudio();
    }

    this.outgoingDeck = deck;
    this.incomingFade = 0.015;
    this.setOutgoingDeckGain(deck, deck.duckLevel);

    // Защитный таймер: если новая станция буферизуется дольше 4.2 с или упала — мягко гасим старую деку
    deck.holdTimer = window.setTimeout(() => {
      if (this.outgoingDeck !== deck) return;
      deck.holdTimer = null;
      const fadeStart = performance.now();
      const fadeMs = 650;
      deck.rampTimer = window.setInterval(() => {
        if (this.outgoingDeck !== deck) return;
        const k = Math.min(1, (performance.now() - fadeStart) / fadeMs);
        this.setOutgoingDeckGain(deck, deck.duckLevel * (1 - k));
        if (k >= 1) {
          this.incomingFade = 1;
          this.applyOutputVolume(this.audio);
          this.disposeOutgoingDeck();
        }
      }, 30);
    }, 4200);

    return true;
  }

  /** Запускает S-образный кроссфейд в точную миллисекунду старта звука новой станции (`onPlaying`). */
  private runCrossfadeEnvelope() {
    const deck = this.outgoingDeck;
    const cfSec = this.state.crossfadeSec;
    if (!deck || cfSec <= 0.05) {
      this.incomingFade = 1;
      this.applyOutputVolume(this.audio);
      this.disposeOutgoingDeck();
      return;
    }
    if (deck.holdTimer !== null) {
      window.clearTimeout(deck.holdTimer);
      deck.holdTimer = null;
    }
    if (deck.rampTimer !== null) {
      window.clearInterval(deck.rampTimer);
      deck.rampTimer = null;
    }
    const durationMs = Math.max(250, Math.round(cfSec * 1000));
    const startedAt = performance.now();
    const startOut = deck.duckLevel;

    deck.rampTimer = window.setInterval(() => {
      if (this.outgoingDeck !== deck) return;
      const t = Math.min(1, (performance.now() - startedAt) / durationMs);
      // Equal-power синус/косинус кривая: без провала громкости в середине перехода!
      const angle = t * Math.PI * 0.5;
      this.incomingFade = Math.sin(angle);
      const outGain = Math.cos(angle) * startOut;
      this.applyOutputVolume(this.audio);
      this.setOutgoingDeckGain(deck, outGain);
      if (t >= 1) {
        this.incomingFade = 1;
        this.applyOutputVolume(this.audio);
        this.disposeOutgoingDeck();
      }
    }, 30);
  }

  private setEqualizerOutputLevel() {
    if (!this.eqGraph || !this.eqContext) return;
    const param = this.eqGraph.outputGain.gain;
    const level = this.currentOutputLevel();
    try {
      param.cancelScheduledValues(this.eqContext.currentTime);
      param.setTargetAtTime(level, this.eqContext.currentTime, 0.025);
    } catch {
      param.value = level;
    }
  }

  /** Потоки, для которых EQ-элемент уже провалился: тост показываем один раз на URL. */
  private eqUnavailableNotified = new Set<string>();

  /** Потоки, которые EQ-элемент играет через same-origin прокси /api/stream (сервер без CORS). */
  private eqProxyNeeded = new Set<string>();

  /** Кэш поддержки CORS по origin, чтобы повторные переключения станций и треков шли с нулевой задержкой. */
  private corsOriginCache = new Map<string, boolean>();

  /** Доступность прокси-эндпоинта: true/false после первой проверки, null — ещё не проверяли. */
  private eqProxyEndpointOk: boolean | null = null;

  /** Число авто-переподключений проксированного потока подряд (сбрасывается в onPlaying/new play). */
  private eqProxyRetries = 0;

  /** Same-origin адрес потока через прокси: для Web Audio это «свой» источник, тейнтинга нет. */
  private proxyUrlFor(url: string): string {
    return `/api/stream?u=${encodeURIComponent(url)}`;
  }

  /** Доступен ли прокси-эндпоинт (на Vercel — функция; на статическом хостинге — 404). */
  private async ensureProxyEndpoint(): Promise<boolean> {
    if (this.eqProxyEndpointOk !== null) return this.eqProxyEndpointOk;
    try {
      const response = await fetch("/api/stream?u=probe", { cache: "no-store" });
      void response.body?.cancel().catch(() => undefined);
      // 400 валидации = эндпоинт жив; 404/501 = хостинг без серверных функций.
      this.eqProxyEndpointOk = response.status !== 404 && response.status !== 501;
    } catch {
      this.eqProxyEndpointOk = false;
    }
    return this.eqProxyEndpointOk;
  }

  /** Одноразовый честный сигнал, когда EQ-элемент реально не смог (CORS/сеть/worklet). */
  private notifyEqualizerUnavailable(url: string) {
    if (!this.state.equalizer.enabled) return;
    if (!this.eqUnavailableNotified.has(url)) {
      this.eqUnavailableNotified.add(url);
      toast("Эквалайзер не смог обработать этот поток — воспроизведение продолжается без изменений.", "info");
    }
  }

  /** Включает честный Web Audio анализатор спектра для динамического фона на треках и потоках. */
  setVisualAnalyserWanted(wanted: boolean) {
    if (this.visualAnalyserWanted === wanted) return;
    this.visualAnalyserWanted = wanted;
    if (wanted) void this.ensureProxyEndpoint();
    const st = this.state.station;
    if (
      wanted &&
      st &&
      st.kind !== "lan" &&
      !this.state.fallback &&
      this.audio === this.nativeAudio &&
      this.equalizerFallbackToken !== this.token &&
      this.state.status === "playing"
    ) {
      void this.switchCurrentToEqualizer();
    }
  }

  /** Возвращает активный Web Audio AnalyserNode (если поток идёт через CORS/кэш/HLS/эмбиент). */
  getAudioAnalyser(): { analyser: AnalyserNode; sampleRate: number } | null {
    if (this.state.fallback?.kind === "ambient") return ambient.getAnalyser();
    if (this.audio === this.eqAudio && this.eqGraph?.analyser && this.eqContext && this.eqContext.state === "running") {
      return { analyser: this.eqGraph.analyser, sampleRate: this.eqContext.sampleRate };
    }
    return null;
  }

  private applyEqualizerGraph() {
    if (this.eqGraph && this.eqContext) {
      applyEqualizerGraph(this.eqGraph, this.eqContext, this.state.equalizer, this.state.equalizerBypass, this.currentOutputLevel());
    }
  }

  /** Create the graph only after a user gesture, and only on its isolated CORS-capable audio element. */
  private ensureEqualizerGraph(): boolean {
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
      context = new Ctor();
      this.eqAudio.crossOrigin = "anonymous";
      if (!context.audioWorklet) throw new Error("AudioWorklet недоступен");
      const bus = context.createGain();
      bus.gain.value = 1;
      const source = context.createMediaElementSource(this.eqAudio);
      const deckGain = context.createGain();
      deckGain.gain.value = this.incomingFade;
      source.connect(deckGain);
      deckGain.connect(bus);
      this.eqInputBus = bus;
      this.activeEqSource = source;
      this.activeEqDeckGain = deckGain;
      this.eqGraph = createEqualizerGraph(context, bus, context.destination);
      this.eqContext = context;
      this.eqGraph.onComparisonChange = (comparison) => {
        if (this.audio === this.eqAudio && this.state.fallback?.kind !== "ambient") this.set({ equalizerComparison: comparison });
      };
      this.eqGraph.onFailure = () => {
        const station = this.state.station;
        if (station && this.audio === this.eqAudio) void this.fallbackEqToNative(station, this.token, this.eqAudio.currentTime);
      };
      const ac = context;
      ac.addEventListener("statechange", () => {
        if (
          this.eqContext === ac &&
          this.wantsPlayback &&
          this.audio === this.eqAudio &&
          !this.state.fallback &&
          (ac.state === "suspended" || (ac.state as string) === "interrupted")
        ) {
          void ac.resume().catch(() => undefined);
        }
      });
      this.applyEqualizerGraph();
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

  private useAudioElement(audio: HTMLAudioElement) {
    this.audio = audio;
    this.applyAudioSettings(audio);
    if (audio === this.nativeAudio && !this.outgoingDeck?.isEq) {
      void this.eqContext?.suspend().catch(() => undefined);
    }
  }

  private clearInvoluntaryPauseTimer() {
    if (this.involuntaryPauseTimer !== null) {
      window.clearTimeout(this.involuntaryPauseTimer);
      this.involuntaryPauseTimer = null;
    }
  }

  /**
   * Отличает реальный конечный файл (VOD или mp3/flac в плейлисте/альбоме) от живой радиостанции.
   * На chunked HTTP-радиопотоках без Content-Length браузер при закрытии соединения сервером/прокси
   * выставляет конечный audio.duration = currentTime и шлёт ended — для радио это обрыв эфира, а не конец трека!
   */
  private isFiniteEndedTrack(): boolean {
    if (!this.state.isLive) return true;
    const st = this.state.station;
    if (!st || !this.audio.ended || !Number.isFinite(this.audio.duration) || this.audio.duration <= 0) return false;
    return (
      st.id.startsWith("pli:") ||
      this.state.sourcePlaylistId !== null ||
      this.state.sourceContext?.kind === "playlist" ||
      this.state.sourceContext?.kind === "album"
    );
  }

  private markHidden = () => {
    const status = this.state.status;
    if (this.wantsPlayback && !this.state.fallback && (status === "playing" || status === "loading" || status === "buffering" || this.interruptedWhilePlaying)) {
      this.hiddenWhilePlaying = true;
    }
  };

  private onPageHide = () => {
    this.markHidden();
    this.persistResume();
    void this.flush(false);
  };

  private onPageShow = () => this.recoverAfterBackground();

  private onWindowFocus = () => {
    if (this.audio === this.eqAudio && this.eqContext && this.wantsPlayback && !this.state.fallback && this.eqContext.state !== "running") {
      void this.eqContext.resume().catch(() => undefined);
    }
    if (this.interruptedWhilePlaying || this.hiddenWhilePlaying) {
      this.recoverAfterBackground();
    }
  };

  private onVisibilityChange = () => {
    if (this.metaTimer !== null) {
      this.stopMetaPolling();
      this.startMetaPolling(document.hidden ? 60_000 : 1500);
    }
    if (document.visibilityState === "hidden") {
      this.stopHlsDvrMonitor();
      this.markHidden();
      this.persistResume();
      void this.flush(false);
      return;
    }
    // P3: DVR-монитор на скрытой вкладке молчал — обновляем окно сразу при возврате.
    if (this.hls && this.state.isLive && !this.state.dataSaver) this.startHlsDvrMonitor();
    if ((this.hls || this.delayHandle) && this.state.isLive) this.syncLiveWindow();
    this.recoverAfterBackground();
  };

  /** Восстанавливает очередь треков или живой радиоэфир, если браузер/ОС приостановили звук в фоне или на втором мониторе. */
  private recoverAfterBackground() {
    const wasInterrupted = this.hiddenWhilePlaying || this.interruptedWhilePlaying;
    this.hiddenWhilePlaying = false;
    this.interruptedWhilePlaying = false;
    if (!wasInterrupted) return;
    if (!this.wantsPlayback || this.state.fallback || !this.state.station) return;
    if (this.audio === this.eqAudio && this.eqContext && this.eqContext.state !== "running") {
      void this.eqContext.resume().catch(() => undefined);
    }
    if (this.isFiniteEndedTrack() && this.audio.ended && !this.switching) {
      this.handleEnded();
      return;
    }
    // Если браузер заморозил/приостановил медиаэлемент или поток оборвался в фоне — перезапускаем эфир/трек.
    if ((this.state.status === "paused" || this.audio.paused || this.audio.ended) && !this.switching && !this.live.active) {
      void this.resume();
    }
  }

  /* ------------------------------- store ------------------------------- */
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = () => this.state;
  subscribeTime = (fn: () => void) => {
    this.timeListeners.add(fn);
    return () => this.timeListeners.delete(fn);
  };
  getTime = () => this.time;
  subscribeDelay = (fn: () => void) => {
    this.delayListeners.add(fn);
    return () => this.delayListeners.delete(fn);
  };
  getDelay = () => this.delayState;
  bufferedAhead = () => {
    const ranges = this.audio.buffered;
    const position = this.audio.currentTime;
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= position && ranges.end(i) >= position) return ranges.end(i) - position;
    }
    return 0;
  };

  /** Обновляет стор delay и будит подписчиков только при реальном изменении полей. */
  private setDelayState(next: PlayerDelay | null) {
    if (sameDelay(this.delayState, next)) return;
    this.delayState = next;
    this.delayListeners.forEach((f) => f());
  }

  private set(p: Partial<PlayerState>) {
    // no-op, если все значения патча совпадают с текущими (P1: гасим лишние ре-рендеры)
    let changed = false;
    for (const k of Object.keys(p) as (keyof PlayerState)[]) {
      if (!Object.is(this.state[k], p[k])) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    this.state = { ...this.state, ...p };
    this.listeners.forEach((f) => f());
  }
  private setTime(p: Partial<TimeState>) {
    this.time = { ...this.time, ...p };
    this.timeListeners.forEach((f) => f());
  }

  /** Каталог нужен для next/prev и обновления карточки текущей станции. */
  setEphemeral(list: Station[]) {
    const next = new Map<string, Station>();
    const cur = this.state.station;
    if (cur && this.ephemeral.has(cur.id)) next.set(cur.id, this.ephemeral.get(cur.id)!);
    for (const qid of this.state.queue) {
      const prev = this.ephemeral.get(qid);
      if (prev) next.set(qid, prev);
    }
    for (const s of list) next.set(s.id, s);
    if (cur && !this.catalog.has(cur.id) && !this.pinned.has(cur.id) && !cur.id.startsWith("ambient:") && !next.has(cur.id)) {
      next.set(cur.id, cur);
    }
    this.ephemeral = next;
  }

  /** Очередь воспроизведения (плейлист, серии подкаста): не зависит от того, что сейчас показывают экраны. */
  private pinned = new Map<string, Station>();
  private progressSink: ((st: Station, pos: number) => void) | null = null;

  pin(list: Station[]) {
    this.pinned = new Map(list.map((s) => [s.id, s]));
  }

  /** Получатель позиции воспроизведения (для «продолжить с того же места» у треков плейлистов). */
  setProgressSink(fn: (st: Station, pos: number) => void) {
    this.progressSink = fn;
  }

  private lookup(id: string): Station | undefined {
    return this.catalog.get(id) ?? this.pinned.get(id) ?? this.ephemeral.get(id);
  }

  /** Снимок очереди для интерфейса «Далее». */
  queueItems(): Station[] {
    return this.state.queue.map((id) => this.lookup(id)).filter((s): s is Station => !!s);
  }

  /** Есть ли в очереди следующий трек (без зацикливания). */
  hasNext(): boolean {
    const { queue, station } = this.state;
    if (!station) return false;
    const ids = queue.filter((id) => this.lookup(id));
    const i = ids.indexOf(station.id);
    return i >= 0 && i < ids.length - 1;
  }

  setCatalog(list: Station[]) {
    this.catalog = new Map(list.map((s) => [s.id, s]));
    const cur = this.state.station;
    if (cur) {
      const clean = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();
      const curUrl = cur.url ? clean(cur.url) : "";
      const fresh =
        this.catalog.get(cur.id) ??
        (!cur.id.startsWith("pli:") && !cur.id.startsWith("ambient:") && curUrl
          ? list.find((s) => s.url && clean(s.url) === curUrl)
          : undefined);
      if (!fresh) {
        // эмбиент, предпросмотр и треки плейлистов не лежат в каталоге — их не трогаем
        if (!this.lookup(cur.id) && !this.state.fallback) this.stop();
      } else if (fresh !== cur) {
        const idChanged = fresh.id !== cur.id;
        const urlChanged = clean(fresh.url) !== curUrl;
        const nextQueue = idChanged
          ? this.state.queue.map((qid) => (qid === cur.id ? fresh.id : qid))
          : this.state.queue;
        this.set({ station: fresh, queue: nextQueue });
        if (idChanged) {
          void setSettingsBulk([
            ["lastStationId", fresh.id],
            ["lastQueue", nextQueue],
          ]);
        }
        if (urlChanged && this.state.status === "playing") {
          void this.play(fresh, nextQueue, { sourcePlaylistId: this.state.sourcePlaylistId, sourceContext: this.state.sourceContext });
        } else {
          this.updateMediaSession();
        }
      }
    }
  }

  /** Восстановить последнюю станцию/позицию без автозапуска. */
  async restore() {
    this.ensureTimers();
    const [id, savedQueue, savedPlaylistId, savedSnapshot, savedSourceContext] = await Promise.all([
      getSetting<string | null>("lastStationId", null),
      getSetting<string[]>("lastQueue", []),
      getSetting<string | null>("lastSourcePlaylistId", null),
      getSetting<Station | null>("lastStationSnapshot", null),
      getSetting<PlayerSourceContext | null>("lastSourceContext", null),
    ]);
    let queue = Array.isArray(savedQueue) ? savedQueue.filter((x): x is string => typeof x === "string") : [];
    let sourcePlaylistId = savedPlaylistId;
    let sourceContext: PlayerSourceContext | null = savedSourceContext ?? null;
    if (sourcePlaylistId) {
      try {
        const row = await db.settings.get(`pl:${sourcePlaylistId}`);
        const playlist = row?.value as Playlist | undefined;
        if (playlist?.id === sourcePlaylistId) sourceContext = { kind: "playlist", title: fixText(playlist.name) };
      } catch {
        // Старый или удалённый плейлист не должен мешать восстановлению станции.
      }
    }
    let st = id ? this.catalog.get(id) : undefined;

    // Плейлистовые станции (`pli:*`) не входят в каталог, поэтому их нужно собрать из сохранённого плейлиста.
    if (id?.startsWith("pli:") && !st) {
      try {
        const rows = await db.settings.where(":id").startsWith("pl:").toArray();
        const playlists = rows.map((row) => row.value as Playlist).filter((playlist) => playlist && typeof playlist.id === "string" && Array.isArray(playlist.items));
        const containsCurrent = (playlist: Playlist) => playlist.items.some((item) => typeof item?.id === "string" && itemStationId(item.id) === id);
        const playlist = (sourcePlaylistId ? playlists.find((item) => item.id === sourcePlaylistId && containsCurrent(item)) : undefined)
          ?? playlists.find(containsCurrent);
        if (playlist) {
          const items = playlist.items.filter((item) => item && typeof item.id === "string" && typeof item.url === "string");
          const progress = await loadProgress(items.map((item) => item.id));
          const stations = items.map((item) =>
            itemToStation({ ...item, logo: artworkUrl(item.logo) || artworkUrl(playlist.cover) || artworkUrl(playlist.follow?.art) }, progress.get(item.id))
          );
          const byId = new Map(stations.map((item) => [item.id, item]));
          st = byId.get(id);
          if (st) {
            this.pin(stations);
            const validQueue = queue.filter((queueId) => byId.has(queueId));
            queue = validQueue.length ? validQueue : stations.map((item) => item.id);
            if (!queue.includes(id)) queue = [id, ...queue];
            sourcePlaylistId = playlist.id;
            sourceContext = { kind: "playlist", title: fixText(playlist.name) };
          }
        }
      } catch {
        // Повреждённый/удалённый плейлист не должен ломать восстановление обычной станции.
      }
    }

    // Если последняя станция не добавлялась в каталог (Обзор, M3U, «Удиви меня»), восстанавливаем из сохранённого снимка.
    if (!st && id && !id.startsWith("ambient:") && savedSnapshot && savedSnapshot.id === id && typeof savedSnapshot.url === "string") {
      st = savedSnapshot;
      this.pin([st]);
    }

    if (st && !this.state.station) {
      if (!queue.includes(st.id)) queue = [st.id, ...queue];
      this.audio.muted = false;
      this.set({ station: st, status: "paused", isLive: st.kind !== "vod", queue, sourcePlaylistId, sourceContext });
      this.setTime({ position: st.resumePos ?? 0, duration: 0 });
      this.updateMediaSession();
    }
  }

  /** Регистрирует генератор новой случайной подборки для бесшовного добора при битых потоках. */
  setSurpriseRefill(fn: (excludeId?: string, excludeUrl?: string) => Promise<{ pick: Station; queue: string[] }>) {
    this.surpriseRefill = fn;
  }

  private clearAutoSkip() {
    if (this.autoSkipTimer !== null) {
      window.clearTimeout(this.autoSkipTimer);
      this.autoSkipTimer = null;
    }
  }

  /** Следующая ещё не опробованная станция в текущей очереди (без возврата на уже упавшие). */
  private nextUntriedInQueue(fromId: string): Station | undefined {
    const ids = this.state.queue.filter((id) => this.lookup(id));
    if (ids.length <= 1) return undefined;
    const startIdx = ids.indexOf(fromId);
    const base = startIdx >= 0 ? startIdx : 0;
    for (let offset = 1; offset < ids.length; offset++) {
      const candidateId = ids[(base + offset) % ids.length];
      if (candidateId !== fromId && !this.failedIds.has(candidateId)) {
        const found = this.lookup(candidateId);
        if (found) return found;
      }
    }
    return undefined;
  }

  private armConnectWatchdog(station: Station, my: number) {
    if (station.kind === "vod" || station.id.startsWith("ambient:")) return;
    const initialMs = this.state.sourceContext?.kind === "surprise" ? 10_000 : 12_000;
    this.live.watch(this.wasPlaying, initialMs, () => this.connectionTimedOut(station, my));
  }

  private connectionTimedOut(station: Station, my: number) {
    if (my !== this.token || !this.wantsPlayback || this.state.fallback || this.state.station?.id !== station.id) return;
    if (this.state.status !== "loading" && this.state.status !== "buffering" && !this.delayHandle?.disconnected) return;
    // Пока слышна запись, тайм-аут затрагивает только сетевую часть.
    if (this.delayHandle?.disconnected && this.state.status === "playing" && this.bufferedAhead() > 1) {
      this.delayHandle.cancelReconnect();
      this.retryLive(station, my);
      return;
    }
    const next = ++this.token;
    this.switching = true;
    this.audio.pause();
    this.teardownSource();
    this.switching = false;
    if (this.wasPlaying && this.retryLive(station, next)) return;
    this.fail(this.wasPlaying ? "Не удалось восстановить эфир" : "Станция не ответила вовремя", next);
  }

  /* ------------------------------ управление ------------------------------ */
  async play(
    station: Station,
    queue?: string[],
    opts?: { fallback?: FallbackInfo; sourcePlaylistId?: string | null; sourceContext?: PlayerSourceContext | null; autoSkipped?: boolean }
  ) {
    const sourcePlaylistId = opts?.sourcePlaylistId ?? null;
    const sourceContext: PlayerSourceContext | null = opts?.sourceContext ?? (sourcePlaylistId ? { kind: "playlist", title: "Плейлист" } : null);
    this.live.reset();
    this.clearAutoSkip();
    this.clearPlaylistRetry();
    this.clearInvoluntaryPauseTimer();
    const prevSt = this.state.station;
    // P4: уходя с выпуска на другую станцию, сохраняем его позицию, не дожидаясь 15-секундного тика.
    this.persistResume();
    const prevWasAudible =
      this.wasPlaying &&
      !this.audio.paused &&
      (this.state.status === "playing" || this.state.status === "buffering") &&
      !this.state.fallback;
    this.playlistRetries = 0;
    this.wantsPlayback = true;
    this.interruptedWhilePlaying = false;
    this.wasPlaying = false;
    this.playedDirectly = false;
    this.routeChangedAt = -Infinity;
    this.hlsDetachedFromLive = false;
    if (!opts?.autoSkipped) {
      this.skipStreak = 0;
      this.failedIds.clear();
      this.announceOnPlay = sourceContext?.kind === "surprise";
    }
    // «разбудить» звук прямо в обработчике нажатия — на iOS иначе эмбиент потом не запустится
    ambient.prime();
    const useEq = this.state.equalizer.enabled;
    // Когда включён динамический фон (visualAnalyserWanted) или эквалайзер, ведём треки/потоки через изолированный
    // Web Audio граф (с кэшем CORS по origin и мгновенным same-origin прокси /api/stream при отсутствии CORS),
    // чтобы визуализатор реагировал на РЕАЛЬНУЮ музыку, а не на синтетический метроном.
    const useWebAudio = useEq || (this.visualAnalyserWanted && station.kind !== "lan");
    // Создаём и будим контекст только по запросу пользователя. Нативный элемент не подключаем к Web Audio.
    const eqReady = useWebAudio && this.ensureEqualizerGraph();
    // обычный запуск станции выключает режим «нет интернета» (эмбиент останавливается)
    if (this.state.fallback && !opts?.fallback) this.fallbackStop?.(false);
    const my = ++this.token;
    this.equalizerFallbackToken = null;
    this.switching = true;
    await this.closeTrack();
    if (my !== this.token) return;

    const wantCrossfade =
      this.state.crossfadeSec > 0.05 &&
      !isHardwareVolumeDevice() &&
      !opts?.fallback &&
      prevWasAudible &&
      !!prevSt &&
      prevSt.id !== station.id;

    if (!wantCrossfade || !this.beginCrossfadeHandoff()) {
      this.disposeOutgoingDeck();
      this.incomingFade = 1;
      this.audio.pause();
      this.teardownSource();
    }

    this.useAudioElement(eqReady ? this.eqAudio : this.nativeAudio);
    this.vodHlsRetries = 0;
    this.eqProxyRetries = 0;
    this.bufferSince = null;
    const q = queue ?? this.state.queue;
    const nextRate = station.kind === "vod" ? this.targetRateFor(station) : this.podcastRate;
    if (this.metaRevertTimer !== null) {
      window.clearTimeout(this.metaRevertTimer);
      this.metaRevertTimer = null;
    }
    this.set({
      station,
      status: "loading",
      error: null,
      meta: null,
      isLive: station.kind !== "vod",
      rate: nextRate,
      queue: q.includes(station.id) ? q : [station.id, ...q],
      fromCache: false,
      fallback: opts?.fallback ?? null,
      sourcePlaylistId,
      sourceContext,
      equalizerAvailability: useEq ? (eqReady ? "checking" : "unsupported") : "idle",
      equalizerBypass: false,
      equalizerComparison: emptyEqualizerComparison(),
    });
    this.setTime({ position: station.resumePos ?? 0, duration: 0 });
    this.setDelayState(null);
    this.applyAudioSettings(this.audio);
    const persistedSettings: Array<readonly [string, unknown]> = [
      ["lastStationId", station.id],
      ["lastQueue", this.state.queue],
      ["lastSourcePlaylistId", this.state.sourcePlaylistId],
      ["lastSourceContext", this.state.sourceContext],
    ];
    if (!station.id.startsWith("ambient:") && !opts?.autoSkipped) {
      const now = Date.now();
      const snap = { ...station, lastPlayedAt: now };
      persistedSettings.push(["lastStationSnapshot", snap], ["lastPlayedStation", { station: snap, ts: now }]);
    }
    void setSettingsBulk(persistedSettings);
    this.updateMediaSession();
    if (!opts?.fallback) this.armConnectWatchdog(station, my);
    try {
      await this.attach(station, my);
      if (my !== this.token) return;
      this.switching = false;
      await this.playAudio();
    } catch (e) {
      if (my !== this.token) return;
      this.switching = false;
      const err = e as DOMException;
      if (err?.name === "AbortError") return;
      if (err?.name === "NotAllowedError") {
        if (document.visibilityState === "hidden" || !document.hasFocus()) {
          this.interruptedWhilePlaying = true;
          if (document.visibilityState === "hidden") this.hiddenWhilePlaying = true;
        }
        this.set({ status: "paused" });
        this.updateMediaSession();
        return;
      }
      if (this.equalizerFallbackToken === my) return;
      if (eqReady && this.audio === this.eqAudio) {
        const position = station.kind === "vod" && Number.isFinite(this.eqAudio.currentTime) ? this.eqAudio.currentTime : station.resumePos;
        if (await this.fallbackEqToNative(station, my, position)) this.recordPlay(station);
        return;
      }
      if (this.retryLive(station, my)) return;
      if (this.retryPlaylistTrack(station, my)) return;
      this.fail(describeMediaError(err?.message, station.url) || "Не удалось запустить поток", my);
      return;
    }
    if (my !== this.token) return;
    this.switching = false;
    this.recordPlay(station);
  }

  private recordPlay(station: Station) {
    this.playStats.recordPlay(station);
  }


  /** A CORS failure on the isolated EQ element must never silence the original native path. */
  private async fallbackEqToNative(station: Station, my: number, resumePosition?: number): Promise<boolean> {
    if (my !== this.token || this.audio !== this.eqAudio || this.equalizerFallbackToken === my) return false;
    this.equalizerFallbackToken = my;
    const resume = this.wantsPlayback && this.state.status !== "paused" && this.state.status !== "idle";
    this.switching = true;
    this.eqAudio.pause();
    await this.closeTrack();
    if (my !== this.token) return false;
    this.teardownSource();
    this.useAudioElement(this.nativeAudio);
    if (this.live.waiting) this.live.cancel();
    this.bufferSince = null;
    this.notifyEqualizerUnavailable(station.url);
    this.set({
      equalizerAvailability: this.state.equalizer.enabled ? "unavailable" : "idle",
      equalizerBypass: false,
      equalizerComparison: emptyEqualizerComparison(),
      status: resume ? "loading" : "paused",
      error: null,
    });
    this.setTime({ position: !this.state.isLive && Number.isFinite(resumePosition) ? resumePosition! : 0, duration: 0 });
    if (resume && !this.live.active) this.armConnectWatchdog(station, my);
    try {
      await this.attach(station, my, resumePosition);
      if (my !== this.token) return false;
      this.switching = false;
      if (resume) await this.playAudio();
      return true;
    } catch (error) {
      this.switching = false;
      if (my !== this.token) return false;
      const err = error as DOMException;
      if (err?.name === "NotAllowedError") {
        if (document.visibilityState === "hidden" || !document.hasFocus()) {
          this.interruptedWhilePlaying = true;
          if (document.visibilityState === "hidden") this.hiddenWhilePlaying = true;
        }
        this.set({ status: "paused" });
        this.updateMediaSession();
        return false;
      }
      if (this.retryLive(station, my)) return true;
      if (this.retryPlaylistTrack(station, my)) return false;
      this.fail(describeMediaError(err?.message, station.url), my);
      return false;
    }
  }

  private async switchCurrentToEqualizer() {
    const station = this.state.station;
    const wantWebAudio = this.state.equalizer.enabled || this.visualAnalyserWanted;
    if (!station || this.state.fallback || this.audio !== this.nativeAudio || !wantWebAudio) return;
    // Если эквалайзер выключен (нужен только анализатор фона), проверяем CORS ДО остановки
    // уже играющего нативного потока, чтобы не устраивать секундную паузу на радио без CORS.
    const isHlsSource = station.kind === "hls" || /\.m3u8(\?|$)/i.test(station.url);
    const isInfiniteLiveRadio =
      station.kind !== "vod" &&
      !station.id.startsWith("pli:") &&
      this.state.sourcePlaylistId === null &&
      this.state.sourceContext?.kind !== "playlist" &&
      this.state.sourceContext?.kind !== "album";
    if (!this.state.equalizer.enabled && isInfiniteLiveRadio && station.kind !== "lan" && !isHlsSource) {
      let probeUrl = station.url;
      if ((station.kind === "http" || station.kind === "shoutcast") && mixedContentRisk(probeUrl)) {
        probeUrl = probeUrl.replace(/^http:\/\//i, "https://");
      }
      const checkToken = this.token;
      const corsOk = !this.eqProxyNeeded.has(station.url) && (await this.hasCorsAccess(probeUrl, checkToken));
      if (checkToken !== this.token) return;
      if (!corsOk) {
        this.equalizerFallbackToken = checkToken;
        // Аудит v2 (EQ UX): поток без CORS играет нативно — не оставляем availability в «checking»
        if (this.state.equalizer.enabled) {
          this.set({ equalizerAvailability: "unavailable", equalizerBypass: false, equalizerComparison: emptyEqualizerComparison() });
        }
        return;
      }
    }
    if (!this.ensureEqualizerGraph()) {
      if (this.state.equalizer.enabled) this.set({ equalizerAvailability: "unsupported" });
      return;
    }

    const my = ++this.token;
    const resume = this.wantsPlayback && ["playing", "buffering", "loading"].includes(this.state.status);
    const position = !this.state.isLive && Number.isFinite(this.nativeAudio.currentTime) ? this.nativeAudio.currentTime : station.resumePos;
    this.switching = true;
    await this.closeTrack();
    if (my !== this.token) return;
    this.nativeAudio.pause();
    this.teardownSource();
    this.useAudioElement(this.eqAudio);
    this.set({
      status: resume ? "loading" : "paused",
      error: null,
      equalizerAvailability: this.state.equalizer.enabled ? "checking" : this.state.equalizerAvailability,
      equalizerBypass: false,
    });
    this.setTime({ position: !this.state.isLive && Number.isFinite(position) ? position! : 0, duration: 0 });
    if (resume) this.armConnectWatchdog(station, my);
    try {
      await this.attach(station, my, position);
      if (my !== this.token) return;
      this.switching = false;
      if (resume) await this.playAudio();
      this.updateMediaSession();
    } catch (error) {
      if (my !== this.token) return;
      this.switching = false;
      const err = error as DOMException;
      if (err?.name === "AbortError") return;
      if (err?.name === "NotAllowedError") {
        if (document.visibilityState === "hidden" || !document.hasFocus()) {
          this.interruptedWhilePlaying = true;
          if (document.visibilityState === "hidden") this.hiddenWhilePlaying = true;
        }
        this.set({ status: "paused" });
        this.updateMediaSession();
        return;
      }
      await this.fallbackEqToNative(station, my, position);
    }
  }

  toggle() {
    const { status, station } = this.state;
    if (!station) return;
    if (status === "playing" || status === "buffering" || status === "loading") this.pause();
    else void this.resume();
  }

  pause() {
    this.wantsPlayback = false;
    this.disposeOutgoingDeck();
    this.incomingFade = 1;
    if (this.audio === this.eqAudio) void this.eqContext?.suspend().catch(() => undefined);
    this.live.reset();
    this.clearAutoSkip();
    this.clearPlaylistRetry();
    this.clearInvoluntaryPauseTimer();
    this.hiddenWhilePlaying = false;
    this.interruptedWhilePlaying = false;
    if (!this.state.station) return;
    // P4: пауза — надёжная точка сохранения позиции выпуска (тик onTime стал реже — 15 с).
    this.persistResume();
    const fb = this.state.fallback;
    if (fb) {
      this.fallbackStop?.(false);
      // эмбиент полностью остановлен; у офлайн-станции из библиотеки пауза выполняется ниже как обычно
      if (fb.kind === "ambient") return;
    }
    if (this.state.isLive) {
      // Живой эфир на паузе не удерживаем и в фоне не пишем: отпускаем поток целиком
      // (соединение, MSE-буфер «Машины времени», HLS). «Play» подключится к свежему эфиру.
      this.token++;
      this.audio.pause();
      this.teardownSource();
      this.set({ status: "paused", error: null });
      this.updateMediaSession();
    } else {
      this.audio.pause();
      if (this.state.status === "loading") this.set({ status: "paused", error: null });
    }
  }

  async resume() {
    const st = this.state.station;
    if (!st) return;
    this.wantsPlayback = true;
    this.hiddenWhilePlaying = false;
    this.interruptedWhilePlaying = false;
    this.clearInvoluntaryPauseTimer();
    if (this.state.isLive && (this.delayHandle || this.hls) && this.audio.src && !this.audio.error) {
      try {
        if (this.audio === this.eqAudio) await this.eqContext?.resume();
        await this.playAudio();
        // Поток ещё жив (например, элемент приостановил браузер) — возвращаемся на край эфира.
        this.jumpToLive();
        this.syncLiveWindow();
        return;
      } catch {
        /* поток уже не пригоден — переподключимся ниже */
      }
    }
    if (this.state.isLive || !this.audio.src) {
      await this.play(st, this.state.queue, { sourcePlaylistId: this.state.sourcePlaylistId, sourceContext: this.state.sourceContext });
    } else {
      try {
        if (this.audio === this.eqAudio) await this.eqContext?.resume();
        await this.playAudio();
      } catch {
        /* ignore */
      }
    }
  }

  /* ----------------------- режим «нет интернета» (см. resilience.ts) ----------------------- */

  private fallbackStop: ((resume: boolean) => void) | null = null;

  /** Обработчик, который останавливает эмбиент; регистрируется модулем resilience. */
  setFallbackStop(fn: (resume: boolean) => void) {
    this.fallbackStop = fn;
  }

  /** Заменяет эфир фоновым звуком: источник отпускаем, но станция в плеере остаётся (или подменяется). */
  enterFallback(info: FallbackInfo, station?: Station, status: Status = "playing") {
    this.disposeOutgoingDeck();
    this.incomingFade = 1;
    this.live.reset();
    this.clearAutoSkip();
    this.clearPlaylistRetry();
    this.clearInvoluntaryPauseTimer();
    this.token++;
    this.switching = true;
    void this.closeTrack();
    this.audio.pause();
    this.teardownSource();
    this.switching = false;
    this.set({
      station: station ?? this.state.station,
      fallback: info,
      status,
      error: null,
      isLive: true,
      fromCache: false,
      meta: { title: info.title, artist: info.manual ? "Pocket Radio" : "Нет интернета" },
      sourcePlaylistId: info.manual ? null : this.state.sourcePlaylistId,
      sourceContext: info.manual ? null : this.state.sourceContext,
    });
    if (info.kind === "ambient") {
      ambient.endEqualizerComparison();
      this.set({ equalizerBypass: false, equalizerAvailability: ambient.equalizerAvailability, equalizerComparison: ambient.equalizerComparison });
    }
    this.setTime({ position: 0, duration: 0 });
    this.updateMediaSession();
  }

  leaveFallback(status: Status = "paused") {
    if (!this.state.fallback) return;
    this.set({ fallback: null, status, meta: null });
    this.updateMediaSession();
  }

  stop() {
    this.wantsPlayback = false;
    this.disposeOutgoingDeck();
    this.incomingFade = 1;
    void this.eqContext?.suspend().catch(() => undefined);
    this.live.reset();
    this.clearAutoSkip();
    this.clearPlaylistRetry();
    this.clearInvoluntaryPauseTimer();
    this.announceOnPlay = false;
    this.hiddenWhilePlaying = false;
    this.interruptedWhilePlaying = false;
    if (this.state.fallback) this.fallbackStop?.(false);
    this.token++;
    void this.closeTrack();
    this.audio.pause();
    this.teardownSource();
    this.set({ station: null, status: "idle", meta: null, error: null, fallback: null, sourcePlaylistId: null, sourceContext: null, equalizerAvailability: "idle", equalizerBypass: false, equalizerComparison: emptyEqualizerComparison() });
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";
    }
    void setSetting("lastStationId", null);
    void setSetting("lastStationSnapshot", null);
    void setSetting("lastQueue", []);
    void setSetting("lastSourcePlaylistId", null);
    void setSetting("lastSourceContext", null);
  }

  step(dir: 1 | -1) {
    const { queue, station } = this.state;
    if (!station) return;
    const ids = queue.filter((id) => this.lookup(id));
    if (!ids.length) return;
    const i = ids.indexOf(station.id);
    const next = this.lookup(ids[(i + dir + ids.length) % ids.length]);
    if (next && next.id !== station.id) void this.play(next, queue, { sourcePlaylistId: this.state.sourcePlaylistId, sourceContext: this.state.sourceContext });
  }

  /** Update the return target without restarting when the current track is selected from another open list. */
  updateSourceContext(sourceContext: PlayerSourceContext, queue: string[]) {
    const currentId = this.state.station?.id;
    const nextQueue = currentId && !queue.includes(currentId) ? [currentId, ...queue] : queue;
    this.set({ sourcePlaylistId: null, sourceContext, queue: nextQueue });
    void setSetting("lastQueue", nextQueue);
    void setSetting("lastSourcePlaylistId", null);
  }

  clearSourceContext(sourceContext: PlayerSourceContext) {
    if (this.state.sourcePlaylistId || this.state.sourceContext?.kind !== sourceContext.kind || this.state.sourceContext.title !== sourceContext.title) return;
    this.set({ sourceContext: null });
  }

  toggleMute() {
    if (isHardwareVolumeDevice()) return;
    const m = !this.state.muted;
    this.set({ muted: m });
    this.applyAudioSettings(this.audio);
  }

  setRate(r: number) {
    const clean = Math.min(2.5, Math.max(0.5, Math.round(r * 100) / 100));
    const st = this.state.station;
    if (st && st.kind === "vod" && !this.isPodcastStation(st)) {
      this.musicVodRate = clean;
      try { safeStorage.setItem("radio.musicRate", String(clean)); } catch { /* ignore */ }
    } else {
      this.podcastRate = clean;
      try { safeStorage.setItem("radio.rate", String(clean)); } catch { /* ignore */ }
    }
    this.set({ rate: clean });
    if (!this.state.isLive) {
      enablePitchPreservation(this.audio);
      this.audio.defaultPlaybackRate = clean;
      this.audio.playbackRate = clean;
      const dur = isFinite(this.audio.duration) ? this.audio.duration : 0;
      if ("mediaSession" in navigator && dur > 0) {
        try {
          navigator.mediaSession.setPositionState({
            duration: dur,
            position: Math.min(this.audio.currentTime, dur),
            playbackRate: clean > 0 ? clean : 1,
          });
        } catch {
          /* ignore */
        }
      }
    }
  }

  setCrossfade(sec: number) {
    const clean = Math.min(8, Math.max(0, Math.round(sec * 2) / 2));
    if (clean === this.state.crossfadeSec) return;
    try { safeStorage.setItem("radio.crossfade", String(clean)); } catch { /* ignore */ }
    this.set({ crossfadeSec: clean });
  }

  setTimeMachine(enabled: boolean) {
    if (enabled === this.state.timeMachine) return;
    try { safeStorage.setItem("radio.timeMachine", enabled ? "1" : "0"); } catch { /* ignore */ }
    this.set({ timeMachine: enabled });
    const s = this.state;
    if (s.station && s.isLive && s.status !== "idle" && !s.fallback && (s.status === "playing" || s.status === "loading" || s.status === "buffering")) {
      void this.play(s.station, s.queue, { sourcePlaylistId: s.sourcePlaylistId, sourceContext: s.sourceContext });
    }
  }

  /** Случайная станция из списка (не текущая). */
  shuffleQueue(list: Station[]): string[] {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a.map((s) => s.id);
  }

  setVolume(v: number) {
    if (isHardwareVolumeDevice()) {
      if (this.state.volume !== 1 || this.state.muted) {
        this.set({ volume: 1, muted: false });
        this.applyAudioSettings(this.audio);
      }
      return;
    }
    const vol = Math.min(1, Math.max(0, v));
    safeStorage.setItem("radio.volume", String(vol));
    this.set({ volume: vol, ...(vol > 0 && this.state.muted ? { muted: false } : {}) });
    this.applyAudioSettings(this.audio);
  }

  seek(sec: number) {
    if (this.state.isLive || !isFinite(this.audio.duration)) return;
    this.audio.currentTime = Math.min(this.audio.duration, Math.max(0, sec));
    this.onTime();
  }

  skip(delta: number) {
    if (!this.state.isLive) {
      this.seek(this.audio.currentTime + delta);
      return;
    }
    if (this.delayHandle) {
      this.delayHandle.seekBy(delta);
      return;
    }
    if (this.hls && this.audio.buffered.length) {
      const start = this.audio.buffered.start(0);
      const end = this.audio.buffered.end(this.audio.buffered.length - 1);
      if (end > start + 0.5) {
        const next = Math.min(end - 0.35, Math.max(start + 0.12, this.audio.currentTime + delta));
        try {
          this.audio.currentTime = next;
          this.hlsDetachedFromLive = this.hlsBehind(next) > HLS_EDGE_SLACK;
          this.syncLiveWindow();
        } catch {
          /* ignore */
        }
      }
    }
  }

  /** Отставание позиции HLS от живого края (по подсказке hls.js liveSyncPosition). */
  private hlsBehind(pos: number): number {
    const b = this.audio.buffered;
    const end = b.length ? b.end(b.length - 1) : pos;
    const edge = this.hls?.liveSyncPosition ?? Math.max(0, end - 0.5);
    return Math.max(0, edge - pos);
  }

  seekBehindLive(behindSec: number) {
    if (!this.state.isLive) return;
    if (this.delayHandle) {
      this.delayHandle.seekBehindLive(behindSec);
      return;
    }
    if (this.hls && this.audio.buffered.length) {
      const start = this.audio.buffered.start(0);
      const end = this.audio.buffered.end(this.audio.buffered.length - 1);
      if (end > start + 0.5) {
        const clamped = Math.min(end - 0.3, Math.max(start + 0.12, end - Math.max(0.3, behindSec)));
        try {
          this.audio.currentTime = clamped;
          this.hlsDetachedFromLive = this.hlsBehind(clamped) > HLS_EDGE_SLACK;
          this.syncLiveWindow();
        } catch {
          /* ignore */
        }
      }
    }
  }

  jumpToLive() {
    if (!this.state.isLive) return;
    if (this.delayHandle) {
      this.delayHandle.jumpToLive();
      if (this.audio.paused) void this.resume();
      return;
    }
    if (this.hls && this.audio.buffered.length) {
      const start = this.audio.buffered.start(0);
      const end = this.audio.buffered.end(this.audio.buffered.length - 1);
      const syncPos = this.hls.liveSyncPosition;
      const targetPos = syncPos && syncPos > start ? syncPos : Math.max(start + 0.1, end - 0.4);
      try {
        this.audio.currentTime = targetPos;
        this.hlsDetachedFromLive = false;
        this.syncLiveWindow();
      } catch {
        /* ignore */
      }
      if (this.audio.paused) void this.resume();
      return;
    }
    if (this.state.station && this.state.status === "paused") {
      void this.resume();
    }
  }

  private syncLiveWindow() {
    if (this.delayHandle) {
      this.setDelayState(this.delayHandle.getSnapshot());
      return;
    }
    if (this.hls && this.state.isLive && this.audio.buffered.length) {
      const start = this.audio.buffered.start(0);
      const end = this.audio.buffered.end(this.audio.buffered.length - 1);
      const cur = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : end;
      const ahead = Math.max(0, end - cur);
      const rewindable = Math.max(0, cur - start);
      const windowSec = Math.max(0, end - start);
      const behind = this.hlsBehind(cur);
      const atLiveEdge = !this.hlsDetachedFromLive && behind <= HLS_EDGE_SLACK && !this.audio.paused;
      // P3: 0.1 с — как в delayBuffer.emitSnapshot; стор не уведомляет, пока значения не изменились.
      const r1 = (v: number) => Math.round(v * 10) / 10;
      this.setDelayState({
        ahead: r1(ahead),
        rewindable: r1(rewindable),
        windowSec: r1(windowSec),
        behind: r1(behind),
        atLiveEdge,
        detached: this.hlsDetachedFromLive,
      });
    }
  }

  private startHlsDvrMonitor() {
    this.stopHlsDvrMonitor();
    if (document.hidden) return;
    this.hlsDvrTimer = window.setInterval(() => {
      if (!this.hls || !this.state.isLive) {
        this.stopHlsDvrMonitor();
        return;
      }
      // P3: на скрытой вкладке окно DVR никому не видно — не тикаем; догоним при возврате (onVisibilityChange).
      if (document.hidden) return;
      this.syncLiveWindow();
    }, 1000);
  }

  private stopHlsDvrMonitor() {
    if (this.hlsDvrTimer !== null) {
      window.clearInterval(this.hlsDvrTimer);
      this.hlsDvrTimer = null;
    }
  }

  /** Аудит №76: настройка «не переключать автоматически» при сбоях треков/подборок. */
  setNoAutoSkip(v: boolean) {
    if (v === this.state.noAutoSkip) return;
    try { safeStorage.setItem("radio.noautoskip", v ? "1" : "0"); } catch { /* ignore */ }
    markSyncKey(prefDocKey("app"));
    this.set({ noAutoSkip: v });
  }

  setDataSaver(v: boolean) {
    if (v === this.state.dataSaver) return;
    safeStorage.setItem("radio.dataSaver", v ? "1" : "0");
    markSyncKey(prefDocKey("app"));
    this.set({ dataSaver: v });
    if (this.hls) {
      this.hls.autoLevelCapping = v ? 0 : -1;
      if (v) this.hls.nextLevel = 0;
    }
  }

  private stopDelayEngine() {
    this.delayHandle?.stop();
    this.delayHandle = null;
    this.stopHlsDvrMonitor();
    this.setDelayState(null);
  }

  /** Запуск воспроизведения активного элемента. */
  private async playAudio(): Promise<void> {
    if (this.audio === this.eqAudio && this.eqContext && this.eqContext.state !== "running") {
      const my = this.token;
      await this.eqContext.resume().catch(() => undefined);
      if (my !== this.token || !this.wantsPlayback) return;
    }
    await this.audio.play();
  }

  /**
   * Попытка вести поток через буфер «Машины времени» (MediaSource).
   * Работает как на nativeAudio, так и на eqAudio (blob: MediaSource — same-origin, без CORS-тейнтинга!),
   * автоматически подключая /api/stream при отсутствии CORS у радиосервера.
   */
  private async maybeAttachDelayed(a: HTMLAudioElement, st: Station, url: string, my: number): Promise<boolean> {
    // После обрыва используем уже работавший прямой путь без повторной пробы MSE.
    if (this.playedDirectly || !this.state.timeMachine || this.state.dataSaver) return false;
    if (st.kind !== "http" && st.kind !== "icecast" && st.kind !== "shoutcast" && st.kind !== "lan") return false;

    const candidates: string[] = [];
    if (/^\/api\/stream\b/i.test(url) || isLanUrl(url)) {
      candidates.push(url);
    } else {
      let origin = "";
      try { origin = new URL(url, location.href).origin; } catch { /* ignore */ }
      const knownNoCors = this.eqProxyNeeded.has(st.url) || (origin ? this.corsOriginCache.get(origin) === false : false);
      const proxyOk = await this.ensureProxyEndpoint();
      if (my !== this.token) return false;
      if (knownNoCors && proxyOk) {
        candidates.push(this.proxyUrlFor(url));
      } else if (proxyOk) {
        candidates.push(url, this.proxyUrlFor(url));
      } else {
        candidates.push(url);
      }
    }

    const { startDelayed } = await import("./delayBuffer");
    if (my !== this.token) return false;
    const controller = new AbortController();
    this.loadAbort = controller;
    const result = await startDelayed(a, candidates, {
      signal: controller.signal,
      onDisconnect: () => {
        if (my !== this.token || !this.wantsPlayback || !this.delayHandle) return;
        void connectivity.probe();
        if (!this.retryLive(st, my, true) && this.bufferedAhead() <= 1) this.fail("Не удалось восстановить эфир", my);
      },
      onProgress: (p) => {
        if (my !== this.token) return;
        this.setDelayState(p);
      },
    });
    if (this.loadAbort === controller) this.loadAbort = null;
    if (my !== this.token) {
      if (result.ok) result.handle.stop();
      return false;
    }
    if (result.ok) {
      this.delayHandle = result.handle;
      return true;
    }
    return false;
  }

  updateEqualizer(settings: EqualizerSettings) {
    const previous = this.state.equalizer;
    const next = normalizeEqualizerSettings(settings);
    const enabling = !previous.enabled && next.enabled;
    const ambientActive = this.state.fallback?.kind === "ambient";
    const hasStation = !!this.state.station;
    const graphReady = !next.enabled || !hasStation || ambientActive || (!!this.eqGraph && !this.eqGraph.failed) || this.ensureEqualizerGraph();
    const processingChanged = previous.enabled !== next.enabled || previous.preampDb !== next.preampDb ||
      previous.autoHeadroom !== next.autoHeadroom || previous.matchLevel !== next.matchLevel ||
      previous.gainsDb.some((gain, index) => gain !== next.gainsDb[index]);
    const bypass = next.enabled && !processingChanged ? this.state.equalizerBypass : false;
    // Availability belongs to the SOURCE, not the preset. Do not wait for a new
    // canplay/playing event when coefficients change on an already loaded element.
    let availability = this.state.equalizerAvailability;
    if (ambientActive) availability = ambient.equalizerAvailability;
    else if (!hasStation) availability = "idle";
    else if (next.enabled && !graphReady) availability = "unsupported";
    else if (enabling && this.audio === this.nativeAudio && graphReady) availability = "checking";
    else if (this.audio === this.eqAudio && this.eqAudio.readyState >= 2 && !this.eqGraph?.failed) availability = "available";
    else if (!next.enabled && this.audio === this.nativeAudio && availability === "checking") availability = "idle";
    this.set({ equalizer: next, equalizerBypass: bypass, equalizerAvailability: availability });
    saveEqualizerSettings(next);
    ambient.setEqualizer(next, bypass);
    this.applyEqualizerGraph();
    if (enabling && hasStation && !ambientActive && this.audio === this.nativeAudio && graphReady) {
      void this.switchCurrentToEqualizer();
    }
  }

  selectEqualizerPreset(id: string) {
    this.updateEqualizer(selectEqualizerPreset(this.state.equalizer, id));
  }

  setEqualizerBand(index: number, gainDb: number) {
    this.updateEqualizer(setEqualizerBand(this.state.equalizer, index, gainDb));
  }

  setEqualizerPreamp(preampDb: number) {
    this.updateEqualizer(setEqualizerPreamp(this.state.equalizer, preampDb));
  }

  saveEqualizerPreset(name: string) {
    const next = saveEqualizerPreset(this.state.equalizer, name);
    if (next === this.state.equalizer) return false;
    this.updateEqualizer(next);
    return true;
  }

  deleteEqualizerPreset(id: string) {
    this.updateEqualizer(deleteEqualizerPreset(this.state.equalizer, id));
  }

  setEqualizerBypass(bypass: boolean) {
    const ambientActive = this.state.fallback?.kind === "ambient";
    if (!this.state.equalizer.enabled || (ambientActive ? ambient.equalizerAvailability !== "available" : (this.audio !== this.eqAudio || this.state.equalizerAvailability !== "available"))) return;
    const comparison = ambientActive ? ambient.equalizerComparison : this.eqGraph?.comparison;
    if (bypass && this.state.equalizer.matchLevel && !comparison?.ready && !comparison?.locked) {
      toast("Для сравнения нужна секунда звучащего аудио после настройки", "info");
      return;
    }
    this.set({ equalizerBypass: bypass });
    this.applyEqualizerGraph();
    ambient.setEqualizer(this.state.equalizer, bypass);
  }

  endEqualizerComparison() {
    this.set({ equalizerBypass: false });
    if (this.eqGraph) resetEqualizerComparison(this.eqGraph);
    this.applyEqualizerGraph();
    ambient.endEqualizerComparison();
  }

  setSleep(minutes: number | null) {
    this.clearSleepTimers();
    this.sleepGain = 1;
    this.applyOutputVolume(this.audio);
    if (!minutes) {
      this.set({ sleepAt: null });
      return;
    }
    const at = Date.now() + minutes * 60000;
    this.set({ sleepAt: at });
    const finish = () => {
      this.clearSleepTimers();
      this.pause();
      this.sleepGain = 1;
      this.applyOutputVolume(this.audio);
      this.set({ sleepAt: null });
      toast("Таймер сна сработал — воспроизведение остановлено", "info");
    };
    // До окна затухания (20 с) не тикаем вовсе — один setTimeout; 500-мс interval нужен только для плавного fade.
    this.sleepTimer = window.setTimeout(() => {
      this.sleepTimer = null;
      const left = at - Date.now();
      if (left <= 0) { finish(); return; }
      this.sleepTimer = window.setInterval(() => {
        const rest = at - Date.now();
        if (rest <= 0) finish();
        else if (rest < FADE_MS) {
          this.sleepGain = rest / FADE_MS;
          this.applyOutputVolume(this.audio);
        }
      }, 500);
    }, Math.max(0, at - Date.now() - FADE_MS));
  }

  private clearSleepTimers() {
    if (this.sleepTimer) {
      window.clearInterval(this.sleepTimer);
      window.clearTimeout(this.sleepTimer);
      this.sleepTimer = null;
    }
  }

  /* ------------------------------- источник ------------------------------- */
  private async hasCorsAccess(url: string, my: number): Promise<boolean> {
    if (/^(?:blob:|data:)/i.test(url)) return true;
    let origin = "";
    try {
      const parsed = new URL(url, location.href);
      origin = parsed.origin;
      if (origin === location.origin) return true;
      if (/(?:^|\.)archive\.org$/i.test(parsed.hostname)) return true;
    } catch {
      return false;
    }
    const cached = this.corsOriginCache.get(origin);
    if (cached !== undefined) return cached;
    const controller = new AbortController();
    const probeMs = this.state.equalizer.enabled ? 2_200 : 750;
    const timeout = window.setTimeout(() => controller.abort(), probeMs);
    try {
      const response = await fetch(url, { method: "GET", mode: "cors", cache: "no-store", signal: controller.signal });
      if (my !== this.token) return false;
      const allowed = response.ok || response.status === 206;
      void response.body?.cancel().catch(() => undefined);
      this.corsOriginCache.set(origin, allowed);
      return allowed;
    } catch {
      if (my === this.token && connectivity.isOnline()) {
        this.corsOriginCache.set(origin, false);
      }
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }


  /**
   * Идемпотентно поднимает фоновые интервалы движка: сброс статистики раз в 10 c (30 c в фоне)
   * и watchdog живого эфира раз в 5 c. Нужен после destroy() (HMR/StrictMode в dev),
   * иначе статистика и health-чек молча умирают до перезагрузки страницы (аудит H-1).
   */
  ensureTimers() {
    if (this.timers.length) return;
    this.unsubscribeRoute = connectivity.onRouteChange(this.onRouteChange);
    let lastFlush = Date.now();
    this.timers.push(window.setInterval(() => {
      this.checkLiveHealth();
      if (Date.now() - lastFlush >= (document.hidden ? 30_000 : 10_000)) {
        lastFlush = Date.now();
        void this.flush(false);
      }
    }, 5000));
  }

  destroy() {
    this.loadAbort?.abort();
    this.seekAbort?.abort();
    this.timers.forEach((id) => { try { window.clearInterval(id); window.clearTimeout(id); } catch { /* ignore */ } });
    this.timers = [];
    this.stopMetaPolling();
    this.live.reset();
    this.unsubscribeRoute?.();
    this.token++;
    if (this.involuntaryPauseTimer) { window.clearTimeout(this.involuntaryPauseTimer); this.involuntaryPauseTimer = null; }
    if (this.playlistRetryTimer) { window.clearTimeout(this.playlistRetryTimer); this.playlistRetryTimer = null; }
    if (this.autoSkipTimer) { window.clearTimeout(this.autoSkipTimer); this.autoSkipTimer = null; }
    if (this.metaRevertTimer) { window.clearTimeout(this.metaRevertTimer); this.metaRevertTimer = null; }
    this.clearSleepTimers();
    if (this.hlsDvrTimer) { window.clearInterval(this.hlsDvrTimer); this.hlsDvrTimer = null; }
    this.stopDelayEngine();
    this.stopHlsDvrMonitor();
    if (this.clearInvoluntaryPauseTimer) this.clearInvoluntaryPauseTimer();
    if (this.hls) { try { this.hls.destroy(); } catch { /* ignore */ } this.hls = null; }
    if (this.audio) { try { this.audio.removeAttribute("src"); this.audio.load(); } catch { /* ignore */ } }
    if (this.blobUrl) { try { URL.revokeObjectURL(this.blobUrl); } catch { /* ignore */ } this.blobUrl = null; }
    window.removeEventListener("pagehide", this.onPageHide);
    this.disposeOutgoingDeck();
  }

  private teardownSource() {
    this.loadAbort?.abort();
    this.loadAbort = null;
    this.seekAbort?.abort();
    this.seekAbort = null;
    this.stopDelayEngine();
    this.stopMetaPolling();
    const hls = this.hls;
    this.hls = null;
    hls?.destroy();
    this.audio.removeAttribute("src");
    this.audio.load();
    if (this.blobUrl) {
      URL.revokeObjectURL(this.blobUrl);
      this.blobUrl = null;
    }
  }

  private async attach(st: Station, my: number, resumePosition: number | undefined = st.resumePos) {
    const a = this.audio;
    if (a === this.eqAudio) {
      if (!this.eqGraph) throw new Error("EQ не готов");
      try {
        await this.eqGraph.ready;
      } catch {
        if (my !== this.token) return;
        // A worklet network/CSP failure can be an AbortError too. It is NOT a
        // user-cancelled track load: wrap it so play() takes the native fallback.
        throw new Error("Не удалось загрузить безопасный обработчик EQ");
      }
      if (my !== this.token) return;
      if (this.eqGraph.failed) throw new Error("Обработка EQ недоступна");
      resetEqualizerComparison(this.eqGraph);
      this.set({ equalizerBypass: false, equalizerComparison: this.eqGraph.comparison });
      this.applyEqualizerGraph();
    }
    let url = st.url;

    if (st.kind === "vod") {
      const blob = await cachedBlobUrl(st);
      if (my !== this.token) {
        if (blob) URL.revokeObjectURL(blob);
        return;
      }
      if (blob) {
        this.blobUrl = blob;
        url = blob;
        this.set({ fromCache: true });
      } else if (/^https?:\/\/local\.pocket-radio\.invalid\//i.test(st.url)) {
        // Локальный файл добавлен на другом устройстве и отсутствует в кэше этого браузера:
        // не обращаемся к несуществующему домену и не пишем ложную ошибку потока.
        this.live.reset();
        const curQueue = this.state.queue;
        const idx = curQueue.indexOf(st.id);
        const orderedRest =
          idx >= 0
            ? [...curQueue.slice(idx + 1), ...curQueue.slice(0, idx)].filter((id) => id !== st.id)
            : curQueue.filter((id) => id !== st.id);
        const nextSt = orderedRest.map((id) => this.lookup(id)).find((cand): cand is Station => Boolean(cand));
        if (nextSt) {
          toast(`«${st.name}» на другом устройстве — пропускаем`, "info");
          const filteredQueue = curQueue.filter((id) => id !== st.id);
          queueMicrotask(() => {
            if (my === this.token) {
              void this.play(nextSt, filteredQueue, {
                sourcePlaylistId: this.state.sourcePlaylistId,
                sourceContext: this.state.sourceContext,
                autoSkipped: true,
              });
            }
          });
        } else {
          this.wantsPlayback = false;
          this.set({ status: "idle", error: null, station: null, queue: [] });
          toast(`Файл «${st.name}» хранится на другом устройстве — привяжите его в плейлисте`, "info");
        }
        throw new DOMException("Missing local device file", "AbortError");
      } else if (parseCddaTrackUrl(st.url)) {
        const controller = new AbortController();
        this.loadAbort = controller;
        try {
          const wav = await fetchCddaWav(st.url, controller.signal);
          if (my !== this.token) return;
          this.blobUrl = URL.createObjectURL(wav);
          url = this.blobUrl;
        } finally {
          if (this.loadAbort === controller) this.loadAbort = null;
        }
      }
    }
    if (st.kind === "shoutcast") {
      try {
        const u = new URL(url);
        if (u.pathname === "/" || u.pathname === "") {
          u.pathname = "/;";
          url = u.toString();
        }
      } catch {
        /* ignore */
      }
    }

    // http-поток на https-странице браузер блокирует (mixed content). Radio Browser
    // хранит много популярных станций только с http-адресом, поэтому пробуем https —
    // у большинства таких серверов он есть. Если нет, сработает обычный путь ошибки.
    if ((st.kind === "hls" || st.kind === "http" || st.kind === "shoutcast") && mixedContentRisk(url)) {
      url = url.replace(/^http:\/\//i, "https://");
    }

    const isHlsSource = st.kind === "hls" || /\.m3u8(\?|$)/i.test(st.url);

    // 1. Живой аудиопоток через «Машину времени» (MediaSource):
    //    даёт перемотку до 90 с назад, паузу эфира, мгновенное Shazam-распознавание и same-origin звук для EQ/DynamicBG!
    const attachedViaTimeMachine = !isHlsSource && (await this.maybeAttachDelayed(a, st, url, my));
    if (my !== this.token) return;

    if (!attachedViaTimeMachine) {
      if (a === this.eqAudio) {
        // MediaElementAudioSourceNode can silently output zero for a cross-origin source without CORS.
        const elementPlaysDirectly = st.kind !== "lan" && !isHlsSource;
        if (elementPlaysDirectly && (this.eqProxyNeeded.has(st.url) || !(await this.hasCorsAccess(url, my)))) {
          const isInfiniteLiveRadio =
            st.kind !== "vod" &&
            !st.id.startsWith("pli:") &&
            this.state.sourcePlaylistId === null &&
            this.state.sourceContext?.kind !== "playlist" &&
            this.state.sourceContext?.kind !== "album";
          if (!this.state.equalizer.enabled && isInfiniteLiveRadio) {
            if (my !== this.token) return;
            throw new Error("Live-поток без CORS воспроизводится напрямую через нативный элемент");
          }
          if (await this.ensureProxyEndpoint()) {
            url = this.proxyUrlFor(url);
            this.eqProxyNeeded.add(st.url);
          } else {
            if (my !== this.token) return;
            throw new Error("Источник не разрешает безопасную обработку звука (CORS)");
          }
        }
        if (my !== this.token) return;
      }

      if (isHlsSource && !a.canPlayType("application/vnd.apple.mpegurl")) {
        const { default: HlsLib } = await import("hls.js/light");
        if (my !== this.token) return;
        if (!HlsLib.isSupported()) throw new Error("HLS не поддерживается в этом браузере");
        const ds = this.state.dataSaver;
        const hls = new HlsLib({
          startLevel: ds ? 0 : -1,
          capLevelToPlayerSize: true,
          maxBufferLength: ds ? 12 : 30,
          backBufferLength: ds ? 15 : 90,
          liveBackBufferLength: ds ? 15 : 90,
          enableWorker: true,
        });
        if (ds) hls.autoLevelCapping = 0;
        this.hls = hls;
        hls.on(HlsLib.Events.ERROR, (_e, d) => {
          if (!d.fatal || my !== this.token || this.hls !== hls) return;
          if (this.audio === this.eqAudio && this.state.station) {
            const position = !this.state.isLive && Number.isFinite(this.eqAudio.currentTime) ? this.eqAudio.currentTime : this.state.station.resumePos;
            void this.fallbackEqToNative(this.state.station, my, position);
            return;
          }
          if (this.state.isLive && (d.type === HlsLib.ErrorTypes.NETWORK_ERROR || d.type === HlsLib.ErrorTypes.MEDIA_ERROR)) {
            if (!this.retryLive(st, my)) this.fail(describeHlsDetails(d.details), my);
            return;
          }
          const hlsMaxRetries = this.wasPlaying
            ? RETRY_BACKOFF_MS.length
            : this.state.sourceContext?.kind === "surprise"
              ? 0
              : 1;
          if (d.type === HlsLib.ErrorTypes.NETWORK_ERROR && this.vodHlsRetries < hlsMaxRetries) {
            this.vodHlsRetries++;
            this.logEvent("error", `HLS сеть: ${d.details}`);
            setTimeout(() => my === this.token && hls.startLoad(), RETRY_BACKOFF_MS[this.vodHlsRetries - 1]);
          } else if (d.type === HlsLib.ErrorTypes.MEDIA_ERROR && this.vodHlsRetries < 3) {
            this.vodHlsRetries++;
            hls.recoverMediaError();
          } else {
            this.logEvent("error", `HLS: ${d.details}`);
            this.fail(describeHlsDetails(d.details), my);
          }
        });
        hls.loadSource(url);
        hls.attachMedia(a);
        if (st.kind !== "vod" && !ds) this.startHlsDvrMonitor();
      } else {
        a.src = url;
        a.load();
      }
    }
    if (st.kind === "vod" && resumePosition && resumePosition > 3) {
      const pos = resumePosition;
      const seekCtrl = new AbortController();
      this.seekAbort = seekCtrl;
      a.addEventListener(
        "loadedmetadata",
        () => {
          if (my !== this.token) return;
          a.currentTime = Math.min(pos, Math.max(0, (a.duration || pos) - 1));
        },
        { once: true, signal: seekCtrl.signal }
      );
    }
  }

  /* ------------------------------ события audio ------------------------------ */
  private onPlaying = () => {
    const st = this.state.station;
    if (!st || !this.wantsPlayback || this.state.fallback?.kind === "ambient") return;
    if (!this.wasPlaying) this.live.reset();
    else if (!this.delayHandle?.disconnected) this.live.cancel();
    this.clearAutoSkip();
    this.runCrossfadeEnvelope();
    if (this.bufferSince) {
      const ms = Date.now() - this.bufferSince;
      if (ms > 400) this.logEvent("buffer", undefined, ms);
      this.bufferSince = null;
    }
    this.vodHlsRetries = 0;
    this.playingSince = Date.now();
    this.wasPlaying = true;
    this.playedDirectly = !this.delayHandle;
    this.skipStreak = 0;
    this.failedIds.clear();
    if (!this.state.isLive) this.eqProxyRetries = 0;
    this.involuntaryPauseCount = 0;
    this.interruptedWhilePlaying = false;
    this.clearInvoluntaryPauseTimer();
    this.lastPlayheadTime = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : -1;
    this.stalledPlayheadChecks = 0;
    if (!st.id.startsWith("ambient:")) {
      const now = Date.now();
      const snap = { ...st, lastPlayedAt: now };
      void setSettingsBulk([
        ["lastStationSnapshot", snap],
        ["lastPlayedStation", { station: snap, ts: now }],
      ]);
    }
    if (this.announceOnPlay) {
      this.announceOnPlay = false;
      toast(`В эфире: ${st.name}`, "ok", undefined, "player-skip");
    }
    this.set({
      status: "playing",
      error: null,
      ...(this.audio === this.eqAudio && this.state.equalizer.enabled ? { equalizerAvailability: "available" as const } : {}),
    });
    this.playStats.start(st, this.state.fromCache || st.kind === "lan" || isLanUrl(st.url));
    this.startMetaPolling();
    this.updateMediaSession();
    // Короткий ответ мог завершиться ещё до первого события playing.
    if (this.delayHandle?.disconnected && !this.live.active) this.retryLive(st, this.token, true);
  };

  /**
   * Запускает акустическое распознавание играющего прямо сейчас эфира/трека (Shazam / AudD)
   * без использования микрофона — напрямую из буфера «Машины времени», WebAudio или релея потока.
   */
  async recognizeTrack(
    signal: AbortSignal,
    onProgress?: (p: import("./trackRecognizer").RecognizeProgress) => void
  ): Promise<import("./trackRecognizer").RecognizeOutcome> {
    const st = this.state.station;
    if (!st || this.state.fallback || st.id.startsWith("ambient:")) {
      return { status: "error", message: "Включите радиостанцию или трек для распознавания" };
    }
    const { recognizeCurrentBroadcast } = await import("./trackRecognizer");
    let cleanUrl = st.url;
    if ((st.kind === "hls" || st.kind === "http" || st.kind === "shoutcast") && mixedContentRisk(cleanUrl)) {
      cleanUrl = cleanUrl.replace(/^http:\/\//i, "https://");
    }
    const outcome = await recognizeCurrentBroadcast(
      {
        getRecentSlice: (sec) => this.delayHandle?.getRecentAudioBytes(sec) ?? null,
        getWebAudioTap: () => {
          if (this.audio === this.eqAudio && this.eqContext && this.eqGraph && !this.audio.paused) {
            return { context: this.eqContext, node: this.eqGraph.visualTapGain };
          }
          return null;
        },
        streamUrl: st.kind === "lan" || st.kind === "hls" ? null : cleanUrl,
      },
      signal,
      onProgress
    );

    if (outcome.status === "matched" && this.state.station?.id === st.id) {
      const title = fixText(outcome.track.title);
      const artist = fixText(outcome.track.artist);
      if (title) {
        const alreadySame =
          this.state.history[0]?.title.toLowerCase() === title.toLowerCase() &&
          (this.state.history[0]?.artist ?? "").toLowerCase() === artist.toLowerCase();
        const history = alreadySame
          ? this.state.history
          : [
              {
                title,
                artist: artist || undefined,
                ts: Date.now(),
                stationId: st.id,
                stationName: st.name,
                logo: outcome.track.coverUrl || st.logo,
              },
              ...this.state.history,
            ].slice(0, 30);
        const nextMeta = this.state.meta?.title ? this.state.meta : { title, artist: artist || undefined };
        this.set({ meta: nextMeta, history });
        this.updateMediaSession();
        // Название трека показывается ~9 секунд, затем плавно возвращаем реальные
        // данные эфира (или название станции) — трек «проходит», и заголовок не залипает.
        this.scheduleMetaRevert(st, 9000);
      }
    }
    return outcome;
  }

  private onPause = () => {
    this.pauseTrack();
    if (this.switching || this.audio.ended || this.state.fallback || this.state.status === "error" || this.live.active) return;
    // Если пользователь сам паузу НЕ нажимал (wantsPlayback === true), а браузер или ОС
    // приостановили элемент (свёрнутый браузер, вкладка на втором мониторе, переключение аудиоустройства,
    // фоновый троттлинг сокета) — автоматически поднимаем воспроизведение с защитой от зацикливания.
    if (this.wantsPlayback && this.state.station) {
      const now = Date.now();
      if (now - this.involuntaryPauseWindowAt > 20_000) {
        this.involuntaryPauseCount = 0;
        this.involuntaryPauseWindowAt = now;
      }
      if (this.involuntaryPauseCount < 3) {
        this.involuntaryPauseCount++;
        const my = this.token;
        const st = this.state.station;
        this.clearInvoluntaryPauseTimer();
        this.involuntaryPauseTimer = window.setTimeout(() => {
          this.involuntaryPauseTimer = null;
          if (my !== this.token || !this.wantsPlayback || !this.audio.paused || this.switching || this.state.fallback) return;
          void (async () => {
            try {
              if (this.state.isLive && (this.audio.error || this.audio.ended || this.audio.readyState < 2)) {
                if (!this.retryLive(st, my)) {
                  this.interruptedWhilePlaying = true;
                  this.set({ status: "paused" });
                  this.updateMediaSession();
                }
                return;
              }
              await this.playAudio();
            } catch (err) {
              if (my !== this.token || !this.wantsPlayback) return;
              const e = err as DOMException;
              if (e?.name === "NotAllowedError") {
                this.interruptedWhilePlaying = true;
                if (document.visibilityState === "hidden") this.hiddenWhilePlaying = true;
                this.set({ status: "paused" });
                this.updateMediaSession();
                return;
              }
              if (this.state.isLive && this.retryLive(st, my)) return;
              this.interruptedWhilePlaying = true;
              this.set({ status: "paused" });
              this.updateMediaSession();
            }
          })();
        }, 250);
        return;
      }
      this.interruptedWhilePlaying = true;
      if (document.visibilityState === "hidden") this.hiddenWhilePlaying = true;
      this.set({ status: "paused" });
      this.updateMediaSession();
      this.flush(false);
      return;
    }
    if (this.state.status === "playing" || this.state.status === "buffering") {
      if (!this.state.isLive) this.set({ status: "paused" });
    }
    this.updateMediaSession();
    this.flush(false);
  };

  private onWaiting = () => {
    if (this.state.status === "playing" && this.wasPlaying && !this.state.fallback) {
      this.bufferSince = Date.now();
      this.pauseTrack();
      this.set({ status: "buffering" });
      const st = this.state.station;
      const afterHandover = !this.delayHandle && Date.now() - this.routeChangedAt < 8000;
      if (st && this.state.isLive && (this.delayHandle?.disconnected || afterHandover) &&
          !this.live.active && !this.retryLive(st, this.token, afterHandover)) {
        this.fail("Не удалось восстановить эфир", this.token);
      }
    }
  };

  private clearPlaylistRetry() {
    if (this.playlistRetryTimer !== null) window.clearTimeout(this.playlistRetryTimer);
    this.playlistRetryTimer = null;
    this.playlistRetryToken = null;
  }

  /** Retry a transient launch error for an offline-playlist item before treating it as a bad track. */
  private retryPlaylistTrack(station: Station, my: number): boolean {
    if (this.state.isLive || !station.id.startsWith("pli:") || my !== this.token || this.state.station?.id !== station.id || !this.wantsPlayback) return false;
    if (this.playlistRetryToken === my || this.playlistRetryInProgressToken === my) return true;
    if (this.playlistRetries >= 2) return false;

    const attempt = ++this.playlistRetries;
    this.playlistRetryToken = my;
    this.set({ status: "loading", error: null });
    this.playlistRetryTimer = window.setTimeout(() => {
      this.playlistRetryTimer = null;
      if (this.playlistRetryToken === my) this.playlistRetryToken = null;
      if (my !== this.token) return;
      if (!this.wantsPlayback) {
        this.set({ status: "paused" });
        return;
      }
      this.playlistRetryInProgressToken = my;
      void this.retryPlaylistTrackAttempt(station, my);
    }, 300 * attempt);
    return true;
  }

  private async retryPlaylistTrackAttempt(station: Station, my: number) {
    const finish = () => {
      if (this.playlistRetryInProgressToken === my) this.playlistRetryInProgressToken = null;
    };
    if (my !== this.token) {
      finish();
      return;
    }
    if (!this.wantsPlayback) {
      this.set({ status: "paused" });
      finish();
      return;
    }

    const position = !this.state.isLive && Number.isFinite(this.audio.currentTime) && this.audio.currentTime > 1
      ? this.audio.currentTime
      : station.resumePos;
    this.switching = true;
    this.audio.pause();
    this.teardownSource();
    try {
      await this.attach(station, my, position);
      if (my !== this.token) return;
      this.switching = false;
      if (!this.wantsPlayback) {
        this.audio.pause();
        this.set({ status: "paused" });
        return;
      }
      await this.playAudio();
      if (this.audio.error) throw new Error("Не удалось запустить аудиофайл");
      if (my === this.token) this.recordPlay(station);
    } catch (error) {
      if (my !== this.token) return;
      this.switching = false;
      const err = error as DOMException;
      if (err?.name === "AbortError") return;
      if (!this.wantsPlayback || err?.name === "NotAllowedError") {
        this.set({ status: "paused" });
        return;
      }
      finish();
      if (this.audio === this.eqAudio) {
        const currentPosition = !this.state.isLive && Number.isFinite(this.eqAudio.currentTime) ? this.eqAudio.currentTime : station.resumePos;
        if (await this.fallbackEqToNative(station, my, currentPosition)) this.recordPlay(station);
        return;
      }
      if (this.retryPlaylistTrack(station, my)) return;
      this.fail(describeMediaError(err?.message, station.url) || "Не удалось запустить трек", my);
    } finally {
      finish();
    }
  }

  /** Единственный вход для обрывов HTTP, HLS, прокси и загрузки MediaSource. */
  private retryLive(st: Station, my: number, fastFirst = false): boolean {
    if (my !== this.token || !this.state.isLive || this.state.fallback || this.state.status === "error" || this.state.station?.id !== st.id || !this.wantsPlayback) return false;
    if (this.live.waiting) return true;
    const initialLimit = this.wasPlaying || this.state.sourceContext?.kind === "surprise" ? 0 : this.nextUntriedInQueue(st.id) ? 1 : 2;
    const queued = this.live.schedule(this.wasPlaying, initialLimit, fastFirst,
      () => void this.retryLiveAttempt(st, my),
      () => this.connectionTimedOut(st, my));
    if (!queued) return false;
    this.clearInvoluntaryPauseTimer();
    this.handledEndedToken = null;
    if (!this.canRefill()) {
      this.set({ status: "loading" });
      if (this.wasPlaying && this.live.count === 2) toast(`Переподключаемся к «${st.name}»…`, "info", undefined, "player-skip");
    }
    return true;
  }

  private canRefill() {
    return this.wasPlaying && this.delayHandle?.disconnected && !this.audio.ended && !this.audio.error;
  }

  private async retryLiveAttempt(st: Station, token: number) {
    if (token !== this.token || !this.wantsPlayback || this.state.fallback || this.state.station?.id !== st.id) return;
    const buffer = this.canRefill() ? this.delayHandle : null;
    const my = buffer ? token : ++this.token;
    this.armConnectWatchdog(st, my);
    try {
      if (buffer) {
        await buffer.reconnect();
        if (this.token === my && !buffer.disconnected && this.state.status === "playing") {
          this.live.cancel();
          this.playingSince = Date.now();
        }
        return;
      }
      this.switching = true;
      this.teardownSource();
      await this.attach(st, my);
      if (my !== this.token) return;
      this.switching = false;
      await this.playAudio();
    } catch (error) {
      if (my !== this.token || !this.wantsPlayback) return;
      this.switching = false;
      const err = error as DOMException;
      if (err?.name === "NotAllowedError") {
        this.live.cancel();
        this.interruptedWhilePlaying = true;
        if (document.visibilityState === "hidden") this.hiddenWhilePlaying = true;
        this.set({ status: "paused" });
        this.updateMediaSession();
        return;
      }
      if (!buffer && this.audio === this.eqAudio && !this.live.waiting) {
        await this.fallbackEqToNative(st, my);
        return;
      }
      if (!this.retryLive(st, my)) {
        this.live.cancel();
        if (buffer && this.state.status === "playing" && this.bufferedAhead() > 1) return;
        this.fail(err?.message || "Не удалось восстановить эфир", my);
      }
    }
  }

  private onRouteChange = () => {
    const { station, status, isLive, fallback } = this.state;
    if (!this.wantsPlayback || !isLive || !station || fallback || station.kind === "lan" || isLanUrl(station.url)) return;
    if (status !== "playing" && status !== "loading" && status !== "buffering") return;
    // События change могут означать только смену оценки скорости. Здоровый поток оставляем играть.
    this.routeChangedAt = Date.now();
    this.delayHandle?.networkChanged();
    if (status === "buffering" && !this.live.active && !this.delayHandle) {
      if (!this.retryLive(station, this.token)) this.fail("Не удалось восстановить эфир", this.token);
    }
    this.live.expedite();
  };

  /**
   * Фоновый сторож живого эфира (работает каждые 5 с даже при фоновом троттлинге вкладок до 1 Гц):
   * 1) будит случайно уснувший AudioContext эквалайзера;
   * 2) вытаскивает поток из вечного «buffering» (> 14 с), когда интернет в порядке, но TCP-сокет радио завис;
   * 3) ловит «тихое замерзание» декодера/сокета, когда статус = playing, а currentTime перестал двигаться (> 15 с).
   */
  private checkLiveHealth = () => {
    if (!this.wantsPlayback || !this.state.station || this.state.fallback || this.switching) return;
    if (this.audio === this.eqAudio && this.eqContext && (this.eqContext.state === "suspended" || (this.eqContext.state as string) === "interrupted")) {
      void this.eqContext.resume().catch(() => undefined);
    }
    if (!this.state.isLive || this.live.active) return;

    const st = this.state.station;
    if (this.state.status === "buffering" && this.bufferSince !== null) {
      if (Date.now() - this.bufferSince > 14_000 && connectivity.isOnline()) {
        this.bufferSince = Date.now();
        this.logEvent("error", "Зависание буфера потока");
        if (!this.retryLive(st, this.token)) {
          this.fail("Поток перестал передавать данные", this.token, false);
        }
      }
      return;
    }

    if (this.state.status === "playing") {
      if (this.audio.paused) {
        this.onPause();
        return;
      }
      const curTime = this.audio.currentTime;
      if (Number.isFinite(curTime)) {
        if (this.lastPlayheadTime >= 0 && Math.abs(curTime - this.lastPlayheadTime) < 0.02) {
          if (++this.stalledPlayheadChecks >= 3 && connectivity.isOnline()) {
            this.stalledPlayheadChecks = 0;
            this.logEvent("error", "Остановка продвижения живого потока");
            if (!this.retryLive(st, this.token)) {
              this.fail("Соединение со станцией зависло", this.token, false);
            }
          }
        } else {
          // Краткий playing между обрывами не обнуляет лимит попыток.
          if (!this.delayHandle?.disconnected && Date.now() - this.playingSince >= 10_000) {
            this.live.reset();
            this.eqProxyRetries = 0;
          }
          this.lastPlayheadTime = curTime;
          this.stalledPlayheadChecks = 0;
        }
      }
    }
  };

  private onError = () => {
    const my = this.token;
    if (!this.audio.getAttribute("src") || this.live.waiting || this.state.status === "error") return;
    if (this.audio === this.eqAudio && this.state.station) {
      const st = this.state.station;
      const position = !this.state.isLive && Number.isFinite(this.eqAudio.currentTime) ? this.eqAudio.currentTime : st.resumePos;
      const code = this.eqAudio.error?.code;
      // Проксированный поток оборвался (сеть/лимит длительности функции) — переподключаемся
      // через прокси, а при неудаче откатываем на нативный элемент вместо тишины.
      if (this.eqProxyNeeded.has(st.url) && (code === 2 || code === 4) && this.eqProxyRetries < 3) {
        this.eqProxyRetries++;
        if (this.state.isLive) {
          if (!this.retryLive(st, my)) void this.fallbackEqToNative(st, my, position);
          return;
        }
        this.handledEndedToken = null;
        this.set({ status: "loading" });
        setTimeout(async () => {
          if (my !== this.token || !this.wantsPlayback) return;
          try {
            this.switching = true;
            this.teardownSource();
            await this.attach(st, my, position);
            if (my !== this.token) return;
            this.switching = false;
            await this.playAudio();
          } catch {
            this.switching = false;
            if (my === this.token) void this.fallbackEqToNative(st, my, position);
          }
        }, 800 * this.eqProxyRetries);
        return;
      }
      void this.fallbackEqToNative(st, my, position);
      return;
    }
    if (this.hls) return;
    const code = this.audio.error?.code;
    let msg = "Не удалось воспроизвести поток";
    if (code === 2) msg = "Сетевая ошибка — поток недоступен";
    else if (code === 3) msg = "Ошибка декодирования аудио";
    else if (code === 4) {
      const url = this.state.station?.url ?? "";
      msg = mixedContentRisk(url)
        ? "Браузер блокирует http-поток на https-странице. Используйте https-адрес"
        : "Формат не поддерживается или адрес недоступен";
    }
    const station = this.state.station;
    if (station && this.retryPlaylistTrack(station, my)) return;
    // navigator.onLine can briefly flip to false while Android reroutes traffic after VPN changes.
    // The global connectivity monitor decides whether the whole network is down; a stream error alone
    // should stay station-specific and still get the usual reconnect attempts.
    this.logEvent("error", msg);
    if (station && this.retryLive(station, my)) return;
    this.fail(msg, my, false);
  };

  private onEnded = () => this.handleEnded();

  private handleEnded() {
    if (this.switching || this.handledEndedToken === this.token || this.playlistRetryToken === this.token || this.playlistRetryInProgressToken === this.token) return;
    this.handledEndedToken = this.token;
    this.pauseTrack();
    if (!this.isFiniteEndedTrack()) {
      const st = this.state.station;
      // Живая радиостанция закрыла HTTP-поток с чистым EOF (например, ротация чанка сервера или лимит /api/stream):
      // НЕ ставим радио на паузу, а мгновенно переподключаем эфир!
      this.handledEndedToken = null;
      if (st && this.retryLive(st, this.token, true)) return;
      this.logEvent("error", "Поток завершился");
      this.fail("Поток завершился", this.token, false);
      return;
    }
    const st = this.state.station;
    if (st) {
      void db.stations.update(st.id, { resumePos: 0, resumeUpdatedAt: Date.now() }).then((updated) => {
        if (updated && !st.id.startsWith("pli:")) markSyncKey(stationDocKey(st.syncId ?? st.id));
      });
      this.progressSink?.(st, 0);
    }
    this.set({ status: "paused" });
    this.setTime({ position: 0 });
    // дальше по очереди (серии подкаста, плейлист) — до последнего трека, без зацикливания
    if (this.wantsPlayback && this.hasNext()) this.step(1);
  }

  private onTime = () => {
    const a = this.audio;
    const dur = isFinite(a.duration) ? a.duration : 0;
    this.setTime({ position: a.currentTime, duration: dur });
    const st = this.state.station;
    if (!this.state.isLive && st && Date.now() - this.lastResumeSave > 15000 && a.currentTime > 1) {
      this.lastResumeSave = Date.now();
      void db.stations.update(st.id, { resumePos: Math.floor(a.currentTime), resumeUpdatedAt: Date.now() }).then((updated) => {
        if (updated && !st.id.startsWith("pli:")) markSyncKey(stationDocKey(st.syncId ?? st.id));
      });
      this.progressSink?.(st, a.currentTime);
      if ("mediaSession" in navigator && dur) {
        try {
          const rate = a.playbackRate > 0 ? a.playbackRate : this.state.rate > 0 ? this.state.rate : 1;
          navigator.mediaSession.setPositionState({ duration: dur, position: Math.min(a.currentTime, dur), playbackRate: rate });
        } catch {
          /* ignore */
        }
      }
    }
  };

  /** P4: записать позицию выпуска/подкаста в IndexedDB — на паузе, уходе со страницы и скрытии вкладки.
   *  В onTime теперь реже (15 с вместо 5 с), так что данные не теряются, а запись IDB втрое реже. */
  private persistResume() {
    const st = this.state.station;
    if (!st || this.state.isLive) return;
    const pos = this.audio.currentTime;
    if (!Number.isFinite(pos) || pos <= 1) return;
    if (Date.now() - this.lastResumeSave < 1000) return;
    this.lastResumeSave = Date.now();
    void db.stations.update(st.id, { resumePos: Math.floor(pos), resumeUpdatedAt: Date.now() }).then((updated) => {
      if (updated && !st.id.startsWith("pli:")) markSyncKey(stationDocKey(st.syncId ?? st.id));
    });
    this.progressSink?.(st, pos);
  }

  private fail(msg: string, my: number, log = true) {
    if (my !== this.token) return;
    this.disposeOutgoingDeck();
    this.incomingFade = 1;
    this.live.reset();
    this.clearAutoSkip();
    if (log) this.logEvent("error", msg);
    this.stopMetaPolling();
    this.pauseTrack();
    this.set({ status: "error", error: msg });
    this.updateMediaSession();
    this.flush(false);

    const failedSt = this.state.station;
    if (!failedSt || !this.wantsPlayback || this.state.fallback) return;
    const failedId = failedSt.id;
    this.failedIds.add(failedId);
    // Аудит №109: битые треки Audius больше не предлагаются в ленте в этой сессии
    if (failedId.startsWith("audius:")) {
      import("./audius").then((m) => m.markAudiusTrackDead(failedId)).catch(() => undefined);
    }

    const isPlaylistTrack = failedId.startsWith("pli:");
    const isSurprise = this.state.sourceContext?.kind === "surprise";
    // Локальный офлайн-трек (играется из кэша/blob) не зависит от сети: перебор не должен
    // требовать подтверждения связности и блокироваться открытым плеером-«диалогом».
    const isLocalTrack = isPlaylistTrack && (this.state.fromCache || failedSt.url.startsWith("blob:"));
    // Аудит №24: при ручном запуске станции автоперебор отключён — показываем карточку ошибки
    // («Повторить»/«Эмбиент» в плеере), пользователь решает сам, что включать дальше.
    if (!isPlaylistTrack && !isSurprise) return;
    // Аудит №76: перебор не срабатывает при открытом меню/диалоге и выключен настройкой.
    if (this.state.noAutoSkip) return;
    if (!isLocalTrack && document.querySelector('[role="dialog"]:not([data-closing="true"])')) return;

    const maxSkips = isSurprise ? 10 : isPlaylistTrack ? 3 : 5;
    const nextCandidate = isPlaylistTrack ? (this.hasNext() ? this.nextUntriedInQueue(failedId) : undefined) : this.nextUntriedInQueue(failedId);
    const canRefillSurprise = !nextCandidate && isSurprise && !!this.surpriseRefill;

    if ((nextCandidate || canRefillSurprise) && this.skipStreak < maxSkips) {
      const alive = () =>
        this.state.status === "error" && !this.state.fallback && this.state.station?.id === failedId && this.wantsPlayback;
      const delay = isSurprise ? 150 : isPlaylistTrack ? 600 : 300;
      this.autoSkipTimer = window.setTimeout(() => {
        this.autoSkipTimer = null;
        if (!alive()) return;
        void (isLocalTrack ? Promise.resolve(true) : connectivity.probe()).then(async (online) => {
          if (!online || !alive()) return;
          const next = isPlaylistTrack
            ? (this.hasNext() ? this.nextUntriedInQueue(failedId) : undefined)
            : this.nextUntriedInQueue(failedId);
          if (next) {
            this.skipStreak++;
            this.announceOnPlay = true;
            toast(
              isPlaylistTrack
                ? "Трек недоступен — включаем следующий"
                : `«${failedSt.name}» не отвечает — включаем следующую…`,
              "info",
              undefined,
              "player-skip"
            );
            void this.play(next, this.state.queue, {
              sourcePlaylistId: this.state.sourcePlaylistId,
              sourceContext: this.state.sourceContext,
              autoSkipped: true,
            });
          } else if (canRefillSurprise && this.surpriseRefill) {
            try {
              const { pick, queue } = await this.surpriseRefill(failedId, failedSt.url);
              if (!alive()) return;
              this.skipStreak++;
              this.announceOnPlay = true;
              toast(`«${failedSt.name}» не отвечает — ищем другую станцию…`, "info", undefined, "player-skip");
              void this.play(pick, queue, {
                sourceContext: this.state.sourceContext,
                autoSkipped: true,
              });
            } catch {
              /* если каталог не дал новых кандидатов — оставляем честный статус ошибки */
            }
          }
        });
      }, delay);
    } else if ((nextCandidate || isPlaylistTrack || (isSurprise && this.skipStreak > 0)) && this.skipStreak >= maxSkips) {
      toast(
        isPlaylistTrack
          ? "Следующие треки в очереди тоже не отвечают — очередь остановлена"
          : "Несколько станций подряд не ответили — перебор остановлен",
        "info",
        undefined,
        "player-skip"
      );
    }
  }

  /* ------------------------------- статистика ------------------------------- */
  private pauseTrack() {
    this.playStats.pause();
  }

  private logEvent(type: "error" | "buffer", message?: string, ms?: number) {
    this.playStats.logEvent(this.state.station, type, message, ms);
  }


  flush(final: boolean): Promise<unknown> {
    return this.playStats.flush(final);
  }

  private async closeTrack() {
    await this.playStats.close();
  }

  /* ------------------------------- метаданные ------------------------------- */
  /**
   * Плавный возврат к реальным метаданным эфира после распознавания: через ms секунд
   * спрашиваем поток снова; если он отдал свежий трек — показываем его, если нет —
   * возвращаем null (интерфейс покажет название станции). Историю не трогаем.
   */
  private scheduleMetaRevert(st: Station, ms: number) {
    if (this.metaRevertTimer !== null) window.clearTimeout(this.metaRevertTimer);
    const my = this.token;
    const sid = st.id;
    this.metaRevertTimer = window.setTimeout(() => {
      this.metaRevertTimer = null;
      void (async () => {
        if (my !== this.token) return;
        const cur = this.state.station;
        if (!cur || cur.id !== sid) return;
        const fresh = (await fetchMetaViaApi(cur)) ?? (await fetchMeta(cur));
        if (my !== this.token || this.state.station?.id !== sid) return;
        const clean =
          fresh && fixText(fresh.title)
            ? { title: fixText(fresh.title), artist: fresh.artist ? fixText(fresh.artist) : undefined }
            : null;
        if ((this.state.meta?.title ?? null) === (clean?.title ?? null)) return;
        this.set({ meta: clean });
        this.updateMediaSession();
      })();
    }, ms);
  }

  private stopMetaPolling() {
    if (this.metaTimer !== null) clearTimeout(this.metaTimer);
    this.metaTimer = null;
  }

  private startMetaPolling(delay = 1500) {
    const st = this.state.station;
    if (this.metaTimer !== null || !st || !this.state.isLive || st.kind === "hls" || this.state.fallback) return;
    const my = this.token;
    const timer = window.setTimeout(async () => {
      const current = () => my === this.token && this.metaTimer === timer;
      try {
        if (!current() || this.state.status !== "playing" || this.state.dataSaver || !connectivity.isOnline()) return;
        const meta = (await fetchMetaViaApi(st)) ?? (current() ? await fetchMeta(st) : null);
        if (!current() || !meta) return;
        const cur = this.state.meta;
        if (cur?.title !== meta.title || cur?.artist !== meta.artist) {
          const title = fixText(meta.title);
          const artist = fixText(meta.artist);
          const cleanMeta = title ? { title, artist: artist || undefined } : null;
          const history = title
            ? [{ title, artist: artist || undefined, ts: Date.now(), stationId: st.id, stationName: st.name, logo: st.logo }, ...this.state.history].slice(0, 30)
            : this.state.history;
          this.set({ meta: cleanMeta, history });
          this.updateMediaSession();
        }
      } catch {
        // Некоторые серверы обрывают ответ с метаданными, пока сам эфир работает.
      } finally {
        if (current()) {
          this.metaTimer = null;
          this.startMetaPolling(document.hidden ? 60_000 : 20_000);
        }
      }
    }, delay);
    this.metaTimer = timer;
  }

  /* ------------------------------- Media Session ------------------------------- */
  private setupMediaSession() {
    setupMediaSession({
      resume: () => this.resume(),
      pause: () => this.pause(),
      step: (dir) => this.step(dir),
      skip: (delta) => this.skip(delta),
      seek: (sec) => this.seek(sec),
    });
  }

  private updateMediaSession() {
    updateMediaSession(this.state);
  }

}

export const player = new Engine();

export function usePlayer(): PlayerState {
  return useSyncExternalStore(player.subscribe, player.getState);
}
export function usePlayerTime(): TimeState {
  return useSyncExternalStore(player.subscribeTime, player.getTime);
}
/** Буфер «Машины времени» — отдельная подписка, чтобы тик ~1 раз/с не ре-рендерил весь App. */
export function usePlayerDelay(): PlayerDelay | null {
  return useSyncExternalStore(player.subscribeDelay, player.getDelay);
}

