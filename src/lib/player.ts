import { useCallback, useRef, useSyncExternalStore } from "react";
import { db, setSetting, setSettingsBulk } from "./db";
import type { FallbackInfo, Station } from "./types";
import { ambientBridge as ambient } from "./ambientBridge";
import { toast } from "./toast";
import { LiveRecovery } from "./player/liveRecovery";
import { CrossfadeController } from "./player/crossfade";
import { HlsDvrController } from "./player/hlsDvr";
import { StreamCorsProbe } from "./player/corsProxy";
import { SleepTimer } from "./player/sleepTimer";
import { PlayerQueue } from "./player/queue";
import { AudioOutputGraph, bufferedAheadFor } from "./player/audioGraph";
import { StreamSourceController, isHlsStream, isInfiniteLiveRadio, type StreamAttachEnv } from "./player/streamAttach";
import { MetaPoller } from "./player/metaPoller";
import { PlaybackTimers, describeMediaErrorCode, isFiniteEndedTrack } from "./player/recovery";
import { parse7zTrackUrl } from "./sevenZipUrl";
import type { SevenZipStreamPlayer } from "./sevenZipStream";
import { loadProgress } from "./playlistModel";
import { fixText } from "./text";
import { markSyncKey } from "./syncBus";
import { stationDocKey, prefDocKey } from "./syncKeys";
import { connectivity } from "./connectivity";
import { isHardwareVolumeDevice, onHardwareVolumeModeChange } from "./deviceVolume";
import { isLanUrl, mixedContentRisk } from "./templates";
import {
  loadEqualizerSettings,
  normalizeEqualizerSettings,
  saveEqualizerPreset,
  saveEqualizerSettings,
  selectEqualizerPreset,
  setEqualizerBand,
  setEqualizerPreamp,
  deleteEqualizerPreset,
  emptyEqualizerComparison,
  type EqualizerSettings,
} from "./equalizer";
import { safeStorage } from "./safeStorage";
import { clearMediaSession, setupMediaSession, updateMediaPositionState, updateMediaSession } from "./player/mediaSession";
import { PlayStats } from "./player/stats";
import { describeMediaError } from "./mediaErrorText";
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

class Engine {
  private readonly output: AudioOutputGraph;
  private readonly queueStore = new PlayerQueue();
  private readonly stream = new StreamSourceController();
  private readonly metaPoller = new MetaPoller();
  private readonly timers = new PlaybackTimers();
  private readonly crossfade = new CrossfadeController();
  private readonly hlsDvr = new HlsDvrController();
  private readonly sleep = new SleepTimer();
  private readonly cors = new StreamCorsProbe();
  private sevenZip: SevenZipStreamPlayer | null = null;
  private readonly live = new LiveRecovery();
  private readonly playStats = new PlayStats();

  private state: PlayerState;
  private time: TimeState = { position: 0, duration: 0 };
  /** Отдельный стор для буфера «Машины времени»: тикает ~1 раз/с, не ре-рендерит всё дерево App (P1, v26). */
  private delayState: PlayerDelay | null = null;
  private listeners = new Set<() => void>();
  private timeListeners = new Set<() => void>();
  private delayListeners = new Set<() => void>();

  private token = 0;
  private unsubscribeRoute?: () => void;
  private unsubscribeVolume?: () => void;
  private healthTimer: number | null = null;
  private lastQueueTimer: number | null = null;
  private pendingLastQueue: string[] | null = null;
  private lastSavedQueueRef: string[] | null = null;
  private dialogOpenCheck: () => boolean = () => false;
  private progressSink: ((st: Station, pos: number) => void) | null = null;
  private fallbackStop: ((resume: boolean) => void) | null = null;
  /** Подгрузчик новой порции случайных станций, когда очередь «Удиви меня» исчерпана. */
  private surpriseRefill: ((excludeId?: string, excludeUrl?: string) => Promise<{ pick: Station; queue: string[] }>) | null = null;

  private playingSince = 0;
  private routeChangedAt = -Infinity;
  private playedDirectly = false;
  /** Показать тост «В эфире: …» при фактическом старте звука (для «Удиви меня» и автоперескока). */
  private announceOnPlay = false;
  private saveStationOnPlay = false;
  private bufferSince: number | null = null;
  private wasPlaying = false;
  private lastResumeSave = 0;
  private switching = false;
  private wantsPlayback = false;
  private hiddenWhilePlaying = false;
  private interruptedWhilePlaying = false;
  private lastPlayheadTime = -1;
  private stalledPlayheadChecks = 0;
  private equalizerFallbackToken: number | null = null;
  private visualAnalyserWanted = false;

  constructor() {
    const hwVol = isHardwareVolumeDevice();
    const savedVol = Number(safeStorage.getItem("radio.volume") ?? "0.8");
    const initialVol = hwVol ? 1 : isFinite(savedVol) ? Math.min(1, Math.max(0, savedVol)) : 0.8;
    const rawCf = safeStorage.getItem("radio.crossfade");
    const parsedCf = rawCf === null ? 2.5 : Number(rawCf);
    const initialCf = Number.isFinite(parsedCf) ? Math.min(8, Math.max(0, parsedCf)) : 2.5;
    this.output = new AudioOutputGraph({
      onPlaying: () => this.onPlaying(),
      onPause: () => this.onPause(),
      onWaiting: () => this.onWaiting(),
      onError: () => this.onError(),
      onEnded: () => this.handleEnded(),
      onTime: () => this.onTime(),
      onEqCanPlay: () => {
        if (this.state.equalizer.enabled) this.set({ equalizerAvailability: "available" });
      },
      onEqComparisonChange: (comparison) => {
        if (this.output.isEqActive && this.state.fallback?.kind !== "ambient") this.set({ equalizerComparison: comparison });
      },
      onEqFailure: () => {
        const station = this.state.station;
        if (station && this.output.isEqActive) void this.fallbackEqToNative(station, this.token, this.output.eqAudio.currentTime);
      },
      shouldKeepContextAwake: () => this.wantsPlayback && !this.state.fallback,
    });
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
      rate: this.output.podcastRate,
      equalizer: loadEqualizerSettings(),
      equalizerAvailability: "idle",
      equalizerBypass: false,
      equalizerComparison: emptyEqualizerComparison(),
      history: [],
      fallback: null,
      sourcePlaylistId: null,
      sourceContext: null,
    };
    this.applyAudioSettings(this.output.nativeAudio);
    ambient.setEqualizer(this.state.equalizer);
    ambient.onEqualizerChange = () => {
      if (this.state.fallback?.kind === "ambient") {
        this.set({
          equalizerAvailability: ambient.equalizerAvailability,
          equalizerComparison: ambient.equalizerComparison,
        });
      }
    };
    this.ensureTimers();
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
          blob: (this.output.audio.src || "").startsWith("blob:"),
        };
      };
      (window as unknown as { __prNet: () => unknown }).__prNet = () => ({ online: connectivity.isOnline() });
    }
    this.setupMediaSession();
  }

  private get audio(): HTMLAudioElement {
    return this.output.audio;
  }

  private currentOutputLevel(): number {
    return this.output.currentOutputLevel(this.state.volume, this.state.muted, this.sleep.gain);
  }

  private volumeOpts() {
    return {
      volume: this.state.volume,
      muted: this.state.muted,
      sleepGain: this.sleep.gain,
      incomingFade: this.crossfade.incomingFade,
      rampActive: this.crossfade.isAudioParamRampActive,
      syncNativeCrossfade: (master: number, muted: boolean) => this.crossfade.syncNativeOutputLevel(master, muted),
    };
  }

  private applyAudioSettings(audio: HTMLAudioElement) {
    this.output.applyAudioSettings(audio, this.state.station, this.volumeOpts());
  }

  private applyOutputVolume(audio: HTMLAudioElement) {
    this.output.applyOutputVolume(audio, this.volumeOpts());
  }

  private applyEqualizerGraph() {
    this.output.applyEqualizer(this.state.equalizer, this.state.equalizerBypass, this.currentOutputLevel());
  }

  private ensureEqualizerGraph(): boolean {
    return this.output.ensureEqualizerGraph(this.crossfade.incomingFade, () => this.applyEqualizerGraph());
  }

  private crossfadeHooks() {
    return {
      eqContext: this.output.eqContext,
      getMasterLevel: () => this.currentOutputLevel(),
      isMuted: () => this.state.muted,
      applyIncomingVolume: () => this.applyOutputVolume(this.audio),
      suspendContextIfNative: this.output.suspendIfNative,
    };
  }

  private disposeOutgoingDeck() {
    this.crossfade.dispose({ suspendContextIfNative: this.output.suspendIfNative });
  }

  /**
   * Сохраняет текущую играющую деку в `CrossfadeController` (без паузы во время сетевого коннекта новой станции)
   * и выделяет свежий аудиоэлемент для входящего потока.
   */
  private beginCrossfadeHandoff(): boolean {
    this.disposeOutgoingDeck();
    const deck = this.output.swapDeckForCrossfade();
    if (!deck) return false;
    const handed = this.stream.detachForCrossfade();
    this.hlsDvr.stopMonitor();
    this.metaPoller.stopPolling();
    this.crossfade.beginHandoff({ ...deck, ...handed }, this.crossfadeHooks());
    return true;
  }

  private runCrossfadeEnvelope() {
    this.crossfade.runEnvelope({
      ...this.crossfadeHooks(),
      crossfadeSec: this.state.crossfadeSec,
      incomingIsEq: this.output.isEqActive,
      incomingGain: this.output.activeEqDeckGain,
    });
  }

  private useAudioElement(audio: HTMLAudioElement) {
    this.output.useElement(audio, (a) => this.applyAudioSettings(a), this.crossfade.hasEqOutgoing);
  }

  private streamEnv(): StreamAttachEnv {
    return {
      cors: this.cors,
      hlsDvr: this.hlsDvr,
      getToken: () => this.token,
      isLive: () => this.state.isLive,
      isEqElement: (a) => a === this.output.eqAudio,
      isDataSaver: () => this.state.dataSaver,
      isTimeMachine: () => this.state.timeMachine,
      isEqEnabled: () => this.state.equalizer.enabled,
      wasPlaying: () => this.wasPlaying,
      playedDirectly: () => this.playedDirectly,
      wantsPlayback: () => this.wantsPlayback,
      getSourcePlaylistId: () => this.state.sourcePlaylistId,
      getSourceContext: () => this.state.sourceContext,
      prepareEqGraph: async (my) => {
        const eqGraph = this.output.eqGraph;
        if (!eqGraph) throw new Error("EQ не готов");
        try {
          await eqGraph.ready;
        } catch {
          if (my !== this.token) return false;
          // Worklet network/CSP failure can be an AbortError too; wrap so play() takes native fallback.
          throw new Error("Не удалось загрузить безопасный обработчик EQ");
        }
        if (my !== this.token) return false;
        if (eqGraph.failed) throw new Error("Обработка EQ недоступна");
        const comparison = this.output.resetComparison();
        if (comparison) this.set({ equalizerBypass: false, equalizerComparison: comparison });
        this.applyEqualizerGraph();
        return true;
      },
      hasCorsAccess: (url, my) => this.hasCorsAccess(url, my),
      onFromCache: () => this.set({ fromCache: true }),
      onMissingLocalFile: (st, my) => this.handleMissingLocalFile(st, my),
      onDelayState: (next) => this.setDelayState(next),
      onTimeMachineDisconnect: (st, my) => {
        if (!this.retryLive(st, my, true) && this.bufferedAhead() <= 1) this.fail("Не удалось восстановить эфир", my);
      },
      onHlsEqFallback: (st, my, pos) => void this.fallbackEqToNative(st, my, pos),
      onHlsLiveError: (st, my, details) => {
        if (!this.retryLive(st, my)) this.fail(details, my);
      },
      onHlsVodError: (details, msg, my) => {
        this.logEvent("error", `HLS: ${details}`);
        this.fail(msg, my);
      },
      onStartHlsDvr: () => this.startHlsDvrMonitor(),
      onLogError: (message) => this.logEvent("error", message),
    };
  }

  private handleMissingLocalFile(st: Station, my: number) {
    // Локальный файл добавлен на другом устройстве и отсутствует в кэше этого браузера.
    this.live.reset();
    const curQueue = this.state.queue;
    const idx = curQueue.indexOf(st.id);
    const orderedRest =
      idx >= 0
        ? [...curQueue.slice(idx + 1), ...curQueue.slice(0, idx)].filter((id) => id !== st.id)
        : curQueue.filter((id) => id !== st.id);
    const nextSt = orderedRest.map((id) => this.queueStore.lookup(id)).find((cand): cand is Station => Boolean(cand));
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
  }

  private teardownSource() {
    if (this.sevenZip) {
      this.sevenZip.destroy();
      this.sevenZip = null;
    }
    this.metaPoller.clearRevert();
    this.timers.clearEqProxyRetry();
    this.metaPoller.stopPolling();
    this.stream.teardown(
      this.audio,
      () => this.hlsDvr.stopMonitor(),
      () => this.setDelayState(null)
    );
  }

  private attach(st: Station, my: number, resumePosition: number | undefined = st.resumePos) {
    return this.stream.attach(this.audio, st, my, resumePosition, this.streamEnv());
  }

  /* ------------------------------ визуализация и EQ ------------------------------ */

  /** Включает честный Web Audio анализатор спектра для динамического фона на треках и потоках. */
  setVisualAnalyserWanted(wanted: boolean) {
    if (this.visualAnalyserWanted === wanted) return;
    this.visualAnalyserWanted = wanted;
    const st = this.state.station;
    if (
      wanted &&
      st &&
      st.kind !== "lan" &&
      !this.state.fallback &&
      this.output.isNativeActive &&
      this.equalizerFallbackToken !== this.token &&
      this.state.status === "playing"
    ) {
      void this.switchCurrentToEqualizer();
    }
  }

  /** Возвращает активный Web Audio AnalyserNode (если поток идёт через CORS/кэш/HLS/эмбиент). */
  getAudioAnalyser(): { analyser: AnalyserNode; sampleRate: number } | null {
    if (this.state.fallback?.kind === "ambient") return ambient.getAnalyser();
    return this.output.getAnalyser();
  }

  private notifyEqualizerUnavailable(url: string) {
    this.cors.notifyUnavailable(url, this.state.equalizer.enabled, (msg) => toast(msg, "info"));
  }

  private hasCorsAccess(url: string, my: number): Promise<boolean> {
    return this.cors.hasCorsAccess(url, {
      eqEnabled: this.state.equalizer.enabled,
      isOnline: () => connectivity.isOnline(),
      isCurrent: () => my === this.token,
    });
  }

  /* ------------------------------ жизненный цикл ------------------------------ */

  private handleNotAllowedError(opts?: { cancelLive?: boolean; alwaysMarkInterrupted?: boolean }) {
    if (opts?.cancelLive) this.live.cancel();
    if (opts?.alwaysMarkInterrupted || document.visibilityState === "hidden" || !document.hasFocus()) {
      this.interruptedWhilePlaying = true;
      if (document.visibilityState === "hidden") this.hiddenWhilePlaying = true;
    }
    this.set({ status: "paused" });
    this.updateMediaSession();
  }

  private markHidden = () => {
    const status = this.state.status;
    if (this.wantsPlayback && !this.state.fallback && (status === "playing" || status === "loading" || status === "buffering" || this.interruptedWhilePlaying)) {
      this.hiddenWhilePlaying = true;
    }
  };

  private scheduleLastQueueSave(queue: string[]) {
    this.pendingLastQueue = queue;
    if (this.lastQueueTimer !== null) clearTimeout(this.lastQueueTimer);
    this.lastQueueTimer = window.setTimeout(() => {
      this.lastQueueTimer = null;
      const q = this.pendingLastQueue;
      this.pendingLastQueue = null;
      if (q !== null) {
        this.lastSavedQueueRef = q;
        void setSetting("lastQueue", q);
      }
    }, 600);
  }

  private flushLastQueueSave() {
    if (this.lastQueueTimer !== null) {
      clearTimeout(this.lastQueueTimer);
      this.lastQueueTimer = null;
    }
    if (this.pendingLastQueue !== null) {
      const q = this.pendingLastQueue;
      this.pendingLastQueue = null;
      this.lastSavedQueueRef = q;
      void setSetting("lastQueue", q);
    }
  }

  private onPageHide = () => {
    this.markHidden();
    this.persistResume();
    this.flushLastQueueSave();
    void this.flush(false);
  };

  private onPageShow = () => this.recoverAfterBackground();

  private onWindowFocus = () => {
    if (this.wantsPlayback && !this.state.fallback) this.output.resumeContextIfSuspended();
    if (this.interruptedWhilePlaying || this.hiddenWhilePlaying) this.recoverAfterBackground();
  };

  private onVisibilityChange = () => {
    if (this.metaPoller.isPolling) {
      this.metaPoller.stopPolling();
      this.startMetaPolling(document.hidden ? 60_000 : 1500);
    }
    if (document.visibilityState === "hidden") {
      this.hlsDvr.stopMonitor();
      this.markHidden();
      this.persistResume();
      void this.flush(false);
      return;
    }
    // P3: DVR-монитор на скрытой вкладке молчал — обновляем окно сразу при возврате.
    if (this.stream.hls && this.state.isLive && !this.state.dataSaver) this.startHlsDvrMonitor();
    if ((this.stream.hls || this.stream.delayHandle) && this.state.isLive) this.syncLiveWindow();
    this.recoverAfterBackground();
  };

  private isFiniteEnded(): boolean {
    return isFiniteEndedTrack({
      isLive: this.state.isLive,
      station: this.state.station,
      audio: this.audio,
      hasDelay: !!this.stream.delayHandle,
      hasHls: !!this.stream.hls,
      observedInfiniteDuration: this.stream.observedInfiniteDuration,
      sourcePlaylistId: this.state.sourcePlaylistId,
      sourceContext: this.state.sourceContext,
    });
  }

  /** Восстанавливает очередь треков или живой радиоэфир после приостановки браузером/ОС в фоне. */
  private recoverAfterBackground() {
    const wasInterrupted = this.hiddenWhilePlaying || this.interruptedWhilePlaying;
    this.hiddenWhilePlaying = false;
    this.interruptedWhilePlaying = false;
    if (!wasInterrupted || !this.wantsPlayback || this.state.fallback || !this.state.station) return;
    this.output.resumeContextIfSuspended();
    if (this.isFiniteEnded() && this.audio.ended && !this.switching) {
      this.handleEnded();
      return;
    }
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
  bufferedAhead = () => bufferedAheadFor(this.audio);

  private setDelayState(next: PlayerDelay | null) {
    if (sameDelay(this.delayState, next)) return;
    this.delayState = next;
    this.delayListeners.forEach((f) => f());
  }

  private set(p: Partial<PlayerState>) {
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
    if ((p.position ?? this.time.position) === this.time.position && (p.duration ?? this.time.duration) === this.time.duration) return;
    this.time = { ...this.time, ...p };
    this.timeListeners.forEach((f) => f());
  }

  /* ------------------------------- очередь ------------------------------- */
  setEphemeral(list: Station[]) {
    this.queueStore.setEphemeral(list, this.state.station, this.state.queue);
  }

  pin(list: Station[]) {
    this.queueStore.pin(list);
  }

  setProgressSink(fn: (st: Station, pos: number) => void) {
    this.progressSink = fn;
  }

  queueItems(): Station[] {
    return this.queueStore.queueItems(this.state.queue);
  }

  hasNext(): boolean {
    return this.queueStore.hasNext(this.state.queue, this.state.station);
  }

  shuffleQueue(list: Station[]): string[] {
    return this.queueStore.shuffle(list);
  }

  setCatalog(list: Station[]) {
    const result = this.queueStore.setCatalog(list, this.state.station, this.state.queue, !!this.state.fallback);
    if (result.action === "stop") {
      this.stop();
      return;
    }
    if (result.action === "update") {
      this.set({ station: result.station, queue: result.queue });
      if (result.idChanged) {
        void setSettingsBulk([
          ["lastStationId", result.station.id],
          ["lastQueue", result.queue],
        ]);
      }
      if (result.urlChanged && this.state.status === "playing") {
        void this.play(result.station, result.queue, {
          sourcePlaylistId: this.state.sourcePlaylistId,
          sourceContext: this.state.sourceContext,
        });
      } else {
        this.updateMediaSession();
      }
    }
  }

  /** Восстановить последнюю станцию/позицию без автозапуска. */
  async restore() {
    this.ensureTimers();
    const restored = await this.queueStore.restoreLast();
    if (restored && !this.state.station) {
      this.audio.muted = false;
      this.lastSavedQueueRef = restored.queue;
      this.set({
        station: restored.station,
        status: "paused",
        isLive: restored.station.kind !== "vod",
        queue: restored.queue,
        sourcePlaylistId: restored.sourcePlaylistId,
        sourceContext: restored.sourceContext,
      });
      this.setTime({ position: restored.station.resumePos ?? 0, duration: 0 });
      this.updateMediaSession();
    }
  }

  setSurpriseRefill(fn: (excludeId?: string, excludeUrl?: string) => Promise<{ pick: Station; queue: string[] }>) {
    this.surpriseRefill = fn;
  }

  private armConnectWatchdog(station: Station, my: number) {
    if (station.kind === "vod" || station.id.startsWith("ambient:")) return;
    const initialMs = this.state.sourceContext?.kind === "surprise" ? 10_000 : 12_000;
    this.live.watch(this.wasPlaying, initialMs, () => this.connectionTimedOut(station, my));
  }

  private connectionTimedOut(station: Station, my: number) {
    if (my !== this.token || !this.wantsPlayback || this.state.fallback || this.state.station?.id !== station.id) return;
    if (this.state.status !== "loading" && this.state.status !== "buffering" && !this.stream.delayHandle?.disconnected) return;
    if (this.stream.delayHandle?.disconnected && this.state.status === "playing" && this.bufferedAhead() > 1) {
      this.stream.delayHandle.cancelReconnect();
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
    this.timers.clearAutoSkip();
    this.timers.clearPlaylistRetry();
    this.timers.clearInvoluntaryPause();
    const prevSt = this.state.station;
    this.persistResume();
    this.lastResumeSave = 0;
    const prevWasAudible =
      this.wasPlaying &&
      !this.audio.paused &&
      (this.state.status === "playing" || this.state.status === "buffering") &&
      !this.state.fallback;
    this.timers.playlistRetries = 0;
    this.wantsPlayback = true;
    this.interruptedWhilePlaying = false;
    this.timers.involuntaryPauseWindowAt = 0;
    this.wasPlaying = false;
    this.stream.observedInfiniteDuration = false;
    this.playedDirectly = false;
    this.routeChangedAt = -Infinity;
    this.hlsDvr.reset();
    if (!opts?.autoSkipped) {
      this.timers.resetSkipStreak();
      this.announceOnPlay = sourceContext?.kind === "surprise";
    }
    // «разбудить» звук прямо в обработчике нажатия — на iOS иначе эмбиент потом не запустится
    ambient.prime();
    const useEq = this.state.equalizer.enabled;
    const useWebAudio = useEq || (this.visualAnalyserWanted && station.kind !== "lan");
    const eqReady = useWebAudio && this.ensureEqualizerGraph();
    if (this.state.fallback && !opts?.fallback) this.fallbackStop?.(false);
    const my = ++this.token;
    this.equalizerFallbackToken = null;
    this.switching = true;
    void this.playStats.close();

    const wantCrossfade =
      this.state.crossfadeSec > 0.05 &&
      !isHardwareVolumeDevice() &&
      !opts?.fallback &&
      prevWasAudible &&
      !!prevSt &&
      prevSt.id !== station.id;

    if (!wantCrossfade || !this.beginCrossfadeHandoff()) {
      this.disposeOutgoingDeck();
      this.crossfade.resetIncomingFade();
      this.audio.pause();
      this.teardownSource();
    }

    this.useAudioElement(eqReady ? this.output.eqAudio : this.output.nativeAudio);
    this.stream.resetVodHlsRetries();
    this.timers.eqProxyRetries = 0;
    this.bufferSince = null;
    const q = queue ?? this.state.queue;
    const nextRate = station.kind === "vod" ? this.output.targetRateFor(station) : this.output.podcastRate;
    this.metaPoller.clearRevert();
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
      ["lastSourcePlaylistId", this.state.sourcePlaylistId],
      ["lastSourceContext", this.state.sourceContext],
    ];
    if (this.state.queue !== this.lastSavedQueueRef) {
      if (this.lastQueueTimer !== null) {
        clearTimeout(this.lastQueueTimer);
        this.lastQueueTimer = null;
      }
      this.pendingLastQueue = null;
      this.lastSavedQueueRef = this.state.queue;
      persistedSettings.push(["lastQueue", this.state.queue]);
    }
    this.saveStationOnPlay = !!opts?.autoSkipped;
    if (!station.id.startsWith("ambient:") && !this.saveStationOnPlay) {
      const now = Date.now();
      const snap = { ...station, lastPlayedAt: now };
      persistedSettings.push(["lastStationSnapshot", snap], ["lastPlayedStation", { station: snap, ts: now }]);
    }
    void setSettingsBulk(persistedSettings);
    this.updateMediaSession();
    let effectiveResumePos = station.resumePos;
    if (station.kind === "vod" && station.id.startsWith("pli:") && effectiveResumePos === undefined) {
      try {
        const loaded = await loadProgress([station.id.slice(4)]);
        if (my !== this.token) return;
        const saved = loaded.get(station.id.slice(4));
        if (saved && saved > 3) {
          effectiveResumePos = saved;
          this.setTime({ position: saved, duration: 0 });
        }
      } catch {
        /* ignore */
      }
    }
    const szRef = station.kind === "vod" ? parse7zTrackUrl(station.url) : null;
    if (szRef && szRef.codec === "zstd") {
      const { SevenZipStreamPlayer: SzPlayer } = await import("./sevenZipStream");
      if (my !== this.token) return;
      this.switching = false;
      const sz = new SzPlayer(
        szRef,
        {
          onStatus: (nextStatus, detail) => {
            if (my !== this.token || this.sevenZip !== sz) return;
            if (nextStatus === "loading") {
              this.set({ status: "loading", error: null });
            } else if (nextStatus === "playing") {
              this.timers.clearAll();
              this.set({ status: "playing", error: null });
              this.updateMediaSession();
            } else if (nextStatus === "paused") {
              this.set({ status: "paused", error: null });
              this.updateMediaSession();
            } else if (nextStatus === "ended") {
              this.sevenZip = null;
              this.step(1);
            } else if (nextStatus === "error") {
              this.fail(detail || "Не удалось открыть поток из .7z", my);
            }
          },
          onTime: (position, duration) => {
            if (my !== this.token || this.sevenZip !== sz) return;
            this.setTime({ position, duration });
            updateMediaPositionState(duration, position, 1);
            if (Date.now() - this.lastResumeSave > 15000 && position > 1) {
              this.persistResume();
            }
          },
        },
        this.state.volume,
        this.state.muted,
      );
      this.sevenZip = sz;
      await sz.start(effectiveResumePos ?? 0);
      return;
    }

    if (!opts?.fallback) this.armConnectWatchdog(station, my);
    try {
      await this.attach(station, my, effectiveResumePos);
      if (my !== this.token) return;
      this.switching = false;
      await this.playAudio();
    } catch (e) {
      if (my !== this.token) return;
      this.switching = false;
      if (!this.wantsPlayback) return;
      const err = e as DOMException;
      if (err?.name === "AbortError") return;
      if (err?.name === "NotAllowedError") {
        this.handleNotAllowedError();
        return;
      }
      if (this.equalizerFallbackToken === my) return;
      if (eqReady && this.output.isEqActive) {
        const position = station.kind === "vod" && Number.isFinite(this.output.eqAudio.currentTime) ? this.output.eqAudio.currentTime : station.resumePos;
        await this.fallbackEqToNative(station, my, position);
        return;
      }
      if (this.retryLive(station, my)) return;
      if (this.retryPlaylistTrack(station, my)) return;
      this.fail(describeMediaError(err?.message, station.url) || "Не удалось запустить поток", my);
    }
  }

  /** A CORS failure on the isolated EQ element must never silence the original native path. */
  private async fallbackEqToNative(station: Station, my: number, resumePosition?: number): Promise<void> {
    if (my !== this.token || !this.output.isEqActive || this.equalizerFallbackToken === my) return;
    this.equalizerFallbackToken = my;
    const resume = this.wantsPlayback && this.state.status !== "paused" && this.state.status !== "idle";
    this.switching = true;
    this.output.eqAudio.pause();
    void this.playStats.close();
    this.teardownSource();
    this.useAudioElement(this.output.nativeAudio);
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
      if (my !== this.token) return;
      this.switching = false;
      if (resume) await this.playAudio();
    } catch (error) {
      if (my !== this.token) return;
      this.switching = false;
      if (!this.wantsPlayback) return;
      const err = error as DOMException;
      if (err?.name === "NotAllowedError") {
        this.handleNotAllowedError();
        return;
      }
      if (this.retryLive(station, my)) return;
      if (this.retryPlaylistTrack(station, my)) return;
      this.fail(describeMediaError(err?.message, station.url), my);
    }
  }

  private async switchCurrentToEqualizer() {
    const station = this.state.station;
    const wantWebAudio = this.state.equalizer.enabled || this.visualAnalyserWanted;
    if (!station || this.state.fallback || !this.output.isNativeActive || !wantWebAudio) return;
    if (
      !this.state.equalizer.enabled &&
      isInfiniteLiveRadio(station, this.state.sourcePlaylistId, this.state.sourceContext) &&
      station.kind !== "lan" &&
      !isHlsStream(station)
    ) {
      let probeUrl = station.url;
      if ((station.kind === "http" || station.kind === "shoutcast") && mixedContentRisk(probeUrl)) {
        probeUrl = probeUrl.replace(/^http:\/\//i, "https://");
      }
      const checkToken = this.token;
      const corsOk = !this.cors.needsProxy(station.url) && (await this.hasCorsAccess(probeUrl, checkToken));
      if (checkToken !== this.token) return;
      if (!corsOk) {
        this.equalizerFallbackToken = checkToken;
        return;
      }
    }
    if (!this.ensureEqualizerGraph()) {
      if (this.state.equalizer.enabled) this.set({ equalizerAvailability: "unsupported" });
      return;
    }

    const my = ++this.token;
    const resume = this.wantsPlayback && ["playing", "buffering", "loading"].includes(this.state.status);
    const position = !this.state.isLive && Number.isFinite(this.output.nativeAudio.currentTime) ? this.output.nativeAudio.currentTime : station.resumePos;
    this.switching = true;
    void this.playStats.close();
    this.output.nativeAudio.pause();
    this.teardownSource();
    this.useAudioElement(this.output.eqAudio);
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
      if (!this.wantsPlayback) return;
      const err = error as DOMException;
      if (err?.name === "AbortError") return;
      if (err?.name === "NotAllowedError") {
        this.handleNotAllowedError();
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
    this.timers.involuntaryPauseWindowAt = 0;
    this.disposeOutgoingDeck();
    this.crossfade.resetIncomingFade();
    if (this.output.isEqActive) this.output.suspendContext();
    this.live.reset();
    this.timers.clearAll();
    this.hiddenWhilePlaying = false;
    this.interruptedWhilePlaying = false;
    if (!this.state.station) return;
    this.persistResume();
    const fb = this.state.fallback;
    if (fb) {
      this.fallbackStop?.(false);
      if (fb.kind === "ambient") return;
    }
    if (this.sevenZip) {
      void this.sevenZip.pause();
      this.set({ status: "paused", error: null });
      this.updateMediaSession();
      return;
    }
    if (this.state.isLive) {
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
    const my = this.token;
    this.wantsPlayback = true;
    this.hiddenWhilePlaying = false;
    this.interruptedWhilePlaying = false;
    this.timers.clearInvoluntaryPause();
    if (this.sevenZip) {
      await this.sevenZip.resume();
      return;
    }
    if (this.state.isLive && (this.stream.delayHandle || this.stream.hls) && this.audio.src && !this.audio.error) {
      try {
        await this.playAudio();
        if (my !== this.token || !this.wantsPlayback) return;
        this.jumpToLive();
        this.syncLiveWindow();
        return;
      } catch {
        if (my !== this.token || !this.wantsPlayback) return;
      }
    }
    if (this.state.isLive || !this.audio.src || this.audio.error) {
      await this.play(st, this.state.queue, { sourcePlaylistId: this.state.sourcePlaylistId, sourceContext: this.state.sourceContext });
    } else {
      try {
        await this.playAudio();
      } catch {
        /* ignore */
      }
    }
  }

  /* ----------------------- режим «нет интернета» (см. resilience.ts) ----------------------- */

  setFallbackStop(fn: (resume: boolean) => void) {
    this.fallbackStop = fn;
  }

  setDialogOpenCheck(fn: () => boolean) {
    this.dialogOpenCheck = fn;
  }

  enterFallback(info: FallbackInfo, station?: Station, status: Status = "playing") {
    this.disposeOutgoingDeck();
    this.crossfade.resetIncomingFade();
    this.live.reset();
    this.timers.clearAll();
    this.token++;
    this.switching = true;
    void this.playStats.close();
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
    this.timers.involuntaryPauseWindowAt = 0;
    this.disposeOutgoingDeck();
    this.crossfade.resetIncomingFade();
    this.output.suspendContext();
    this.live.reset();
    this.timers.clearAll();
    this.announceOnPlay = false;
    this.hiddenWhilePlaying = false;
    this.interruptedWhilePlaying = false;
    if (this.state.fallback) this.fallbackStop?.(false);
    this.token++;
    void this.playStats.close();
    this.audio.pause();
    this.teardownSource();
    this.set({
      station: null,
      status: "idle",
      meta: null,
      error: null,
      fallback: null,
      sourcePlaylistId: null,
      sourceContext: null,
      equalizerAvailability: "idle",
      equalizerBypass: false,
      equalizerComparison: emptyEqualizerComparison(),
    });
    clearMediaSession();
    if (this.lastQueueTimer !== null) {
      clearTimeout(this.lastQueueTimer);
      this.lastQueueTimer = null;
    }
    this.pendingLastQueue = null;
    this.lastSavedQueueRef = [];
    void setSetting("lastStationId", null);
    void setSetting("lastStationSnapshot", null);
    void setSetting("lastQueue", []);
    void setSetting("lastSourcePlaylistId", null);
    void setSetting("lastSourceContext", null);
  }

  step(dir: 1 | -1) {
    const next = this.queueStore.stepTarget(this.state.queue, this.state.station, dir);
    if (next) void this.play(next, this.state.queue, { sourcePlaylistId: this.state.sourcePlaylistId, sourceContext: this.state.sourceContext });
  }

  updateSourceContext(sourceContext: PlayerSourceContext, queue: string[]) {
    const currentId = this.state.station?.id;
    const nextQueue = currentId && !queue.includes(currentId) ? [currentId, ...queue] : queue;
    this.set({ sourcePlaylistId: null, sourceContext, queue: nextQueue });
    this.scheduleLastQueueSave(nextQueue);
    void setSetting("lastSourcePlaylistId", null);
  }

  clearSourceContext(sourceContext: PlayerSourceContext) {
    if (this.state.sourcePlaylistId || this.state.sourceContext?.kind !== sourceContext.kind || this.state.sourceContext.title !== sourceContext.title) return;
    this.set({ sourceContext: null });
  }

  /** Убирает станцию/трек из текущей очереди (текущий играющий элемент не трогает). */
  removeFromQueue(id: string) {
    if (!id || id === this.state.station?.id) return;
    const nextQueue = this.state.queue.filter((qid) => qid !== id);
    if (nextQueue.length === this.state.queue.length) return;
    this.set({ queue: nextQueue });
    this.scheduleLastQueueSave(nextQueue);
  }

  /** Переставляет трек из очереди сразу после текущего играющего. */
  playNextInQueue(id: string) {
    const curId = this.state.station?.id;
    if (!curId || !id || id === curId) return;
    const without = this.state.queue.filter((qid) => qid !== id);
    if (without.length === this.state.queue.length) return;
    const curIdx = without.indexOf(curId);
    const nextQueue = curIdx >= 0
      ? [...without.slice(0, curIdx + 1), id, ...without.slice(curIdx + 1)]
      : [curId, id, ...without];
    this.set({ queue: nextQueue });
    this.scheduleLastQueueSave(nextQueue);
  }

  /** Перемешивает оставшиеся элементы очереди, оставляя текущий трек на месте. */
  shuffleRemainingQueue() {
    const curId = this.state.station?.id;
    const rest = this.state.queue.filter((qid) => qid !== curId);
    if (rest.length <= 1) return;
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    const nextQueue = curId ? [curId, ...rest] : rest;
    this.set({ queue: nextQueue });
    this.scheduleLastQueueSave(nextQueue);
  }

  /** Очищает очередь воспроизведения, оставляя только текущий трек (если он играет). */
  clearQueue() {
    const curId = this.state.station?.id;
    const nextQueue = curId ? [curId] : [];
    if (nextQueue.length === this.state.queue.length) return;
    this.set({ queue: nextQueue });
    this.scheduleLastQueueSave(nextQueue);
  }

  /* ------------------------------ настройки и перемотка ------------------------------ */

  toggleMute() {
    if (isHardwareVolumeDevice()) return;
    this.set({ muted: !this.state.muted });
    this.applyAudioSettings(this.audio);
    this.sevenZip?.setVolume(this.state.volume, this.state.muted);
  }

  setRate(r: number) {
    const clean = this.output.setRateValue(this.state.station, r);
    this.set({ rate: clean });
    if (!this.state.isLive) {
      this.output.applyPlaybackRate(this.audio, clean);
      updateMediaPositionState(this.audio.duration, this.audio.currentTime, clean);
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

  setVolume(v: number) {
    if (isHardwareVolumeDevice()) {
      if (this.state.volume !== 1 || this.state.muted) {
        this.set({ volume: 1, muted: false });
        this.applyAudioSettings(this.audio);
        this.sevenZip?.setVolume(1, false);
      }
      return;
    }
    const vol = Math.min(1, Math.max(0, v));
    safeStorage.setItem("radio.volume", String(vol));
    this.set({ volume: vol, ...(vol > 0 && this.state.muted ? { muted: false } : {}) });
    this.applyAudioSettings(this.audio);
    this.sevenZip?.setVolume(vol, this.state.muted);
  }

  seek(sec: number) {
    if (this.sevenZip) {
      void this.sevenZip.seek(sec);
      return;
    }
    if (this.state.isLive || !isFinite(this.audio.duration)) return;
    this.audio.currentTime = Math.min(this.audio.duration, Math.max(0, sec));
    this.onTime();
  }

  skip(delta: number) {
    if (this.sevenZip) {
      void this.sevenZip.seek(this.sevenZip.currentTime + delta);
      return;
    }
    if (!this.state.isLive) {
      this.seek(this.audio.currentTime + delta);
      return;
    }
    if (this.stream.delayHandle) {
      this.stream.delayHandle.seekBy(delta);
      return;
    }
    if (this.stream.hls && this.hlsDvr.seekBy(this.stream.hls, this.audio, delta)) {
      this.syncLiveWindow();
    }
  }

  seekBehindLive(behindSec: number) {
    if (!this.state.isLive) return;
    if (this.stream.delayHandle) {
      this.stream.delayHandle.seekBehindLive(behindSec);
      return;
    }
    if (this.stream.hls && this.hlsDvr.seekBehindLive(this.stream.hls, this.audio, behindSec)) {
      this.syncLiveWindow();
    }
  }

  jumpToLive() {
    if (!this.state.isLive) return;
    if (this.stream.delayHandle) {
      this.stream.delayHandle.jumpToLive();
      if (this.audio.paused) void this.resume();
      return;
    }
    if (this.stream.hls && this.audio.buffered.length) {
      if (this.hlsDvr.jumpToLive(this.stream.hls, this.audio)) this.syncLiveWindow();
      if (this.audio.paused) void this.resume();
      return;
    }
    if (this.state.station && this.state.status === "paused") void this.resume();
  }

  private syncLiveWindow() {
    if (this.stream.delayHandle) {
      this.setDelayState(this.stream.delayHandle.getSnapshot());
      return;
    }
    if (this.stream.hls && this.state.isLive) {
      const snap = this.hlsDvr.computeSnapshot(this.stream.hls, this.audio);
      if (snap) this.setDelayState(snap);
    }
  }

  private startHlsDvrMonitor() {
    this.hlsDvr.startMonitor(
      () => Boolean(this.stream.hls && this.state.isLive),
      () => this.syncLiveWindow()
    );
  }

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
    if (this.stream.hls) {
      this.stream.hls.autoLevelCapping = v ? 0 : -1;
      if (v) this.stream.hls.nextLevel = 0;
    }
  }

  private async playAudio(): Promise<void> {
    if (!this.wantsPlayback) return;
    if (this.output.isEqActive && this.output.eqContext && this.output.eqContext.state !== "running") {
      const my = this.token;
      await this.output.eqContext.resume().catch(() => undefined);
      if (my !== this.token || !this.wantsPlayback) return;
    }
    await this.audio.play();
  }

  /* ------------------------------ эквалайзер и сон ------------------------------ */

  updateEqualizer(settings: EqualizerSettings) {
    const previous = this.state.equalizer;
    const next = normalizeEqualizerSettings(settings);
    const enabling = !previous.enabled && next.enabled;
    const ambientActive = this.state.fallback?.kind === "ambient";
    const hasStation = !!this.state.station;
    const graphReady =
      !next.enabled ||
      !hasStation ||
      ambientActive ||
      (!!this.output.eqGraph && !this.output.eqGraph.failed) ||
      this.ensureEqualizerGraph();
    const processingChanged =
      previous.enabled !== next.enabled ||
      previous.preampDb !== next.preampDb ||
      previous.autoHeadroom !== next.autoHeadroom ||
      previous.matchLevel !== next.matchLevel ||
      previous.gainsDb.some((gain, index) => gain !== next.gainsDb[index]);
    const bypass = next.enabled && !processingChanged ? this.state.equalizerBypass : false;
    let availability = this.state.equalizerAvailability;
    if (ambientActive) availability = ambient.equalizerAvailability;
    else if (!hasStation) availability = "idle";
    else if (next.enabled && !graphReady) availability = "unsupported";
    else if (enabling && this.output.isNativeActive && graphReady) availability = "checking";
    else if (this.output.isEqActive && this.output.eqAudio.readyState >= 2 && !this.output.eqGraph?.failed) availability = "available";
    else if (!next.enabled && this.output.isNativeActive && availability === "checking") availability = "idle";
    this.set({ equalizer: next, equalizerBypass: bypass, equalizerAvailability: availability });
    saveEqualizerSettings(next);
    ambient.setEqualizer(next, bypass);
    this.applyEqualizerGraph();
    if (enabling && hasStation && !ambientActive && this.output.isNativeActive && graphReady) {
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
    if (!this.state.equalizer.enabled || (ambientActive ? ambient.equalizerAvailability !== "available" : (!this.output.isEqActive || this.state.equalizerAvailability !== "available"))) return;
    const comparison = ambientActive ? ambient.equalizerComparison : this.output.eqGraph?.comparison;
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
    this.output.resetComparison();
    this.applyEqualizerGraph();
    ambient.endEqualizerComparison();
  }

  setSleep(minutes: number | null) {
    this.sleep.set(minutes, {
      onSleepAt: (at) => this.set({ sleepAt: at }),
      onGainChange: () => this.applyOutputVolume(this.audio),
      onExpire: () => {
        this.pause();
        this.applyOutputVolume(this.audio);
        this.set({ sleepAt: null });
        toast("Таймер сна сработал — воспроизведение остановлено", "info");
      },
    });
  }

  /* ------------------------------ таймеры и разрушение ------------------------------ */

  /**
   * Идемпотентно поднимает фоновые интервалы движка (сброс статистики и сторож живого эфира).
   * Нужен после destroy() (HMR/StrictMode в dev, аудит H-1).
   */
  ensureTimers() {
    if (this.healthTimer !== null) return;
    this.unsubscribeVolume = onHardwareVolumeModeChange(() => {
      if (isHardwareVolumeDevice()) {
        this.set({ volume: 1, muted: false });
      } else {
        const v = Number(safeStorage.getItem("radio.volume") ?? "0.8");
        this.set({ volume: isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.8 });
      }
      this.applyAudioSettings(this.audio);
    });
    window.addEventListener("pagehide", this.onPageHide);
    window.addEventListener("pageshow", this.onPageShow);
    window.addEventListener("focus", this.onWindowFocus);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.unsubscribeRoute = connectivity.onRouteChange(this.onRouteChange);
    let lastFlush = Date.now();
    this.healthTimer = window.setInterval(() => {
      this.checkLiveHealth();
      if (Date.now() - lastFlush >= (document.hidden ? 30_000 : 10_000)) {
        lastFlush = Date.now();
        void this.flush(false);
      }
    }, 5000);
  }

  destroy() {
    this.wantsPlayback = false;
    this.token++;
    if (this.healthTimer !== null) clearInterval(this.healthTimer);
    this.healthTimer = null;
    void this.playStats.close();
    this.unsubscribeRoute?.();
    this.unsubscribeVolume?.();
    window.removeEventListener("pagehide", this.onPageHide);
    window.removeEventListener("pageshow", this.onPageShow);
    window.removeEventListener("focus", this.onWindowFocus);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.live.reset();
    this.timers.clearAll();
    this.sleep.clear();
    this.disposeOutgoingDeck();
    this.teardownSource();
    this.output.dispose();
  }

  /* ------------------------------ события audio и восстановление ------------------------------ */

  private onPlaying = () => {
    const st = this.state.station;
    if (!st || !this.wantsPlayback || this.state.fallback?.kind === "ambient") return;
    if (this.audio.duration === Infinity) this.stream.observedInfiniteDuration = true;
    if (!this.wasPlaying) this.live.reset();
    else if (!this.stream.delayHandle?.disconnected) this.live.cancel();
    this.timers.clearAutoSkip();
    this.runCrossfadeEnvelope();
    if (this.bufferSince) {
      const ms = Date.now() - this.bufferSince;
      if (ms > 400) this.logEvent("buffer", undefined, ms);
      this.bufferSince = null;
    }
    this.stream.resetVodHlsRetries();
    this.playingSince = Date.now();
    if (!this.wasPlaying) this.playStats.recordPlay(st);
    this.wasPlaying = true;
    this.playedDirectly = !this.stream.delayHandle;
    this.timers.resetSkipStreak();
    if (!this.state.isLive) this.timers.eqProxyRetries = 0;
    this.interruptedWhilePlaying = false;
    this.timers.clearInvoluntaryPause();
    this.lastPlayheadTime = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : -1;
    this.stalledPlayheadChecks = 0;
    if (this.saveStationOnPlay && !st.id.startsWith("ambient:")) {
      this.saveStationOnPlay = false;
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
      ...(this.output.isEqActive && this.state.equalizer.enabled ? { equalizerAvailability: "available" as const } : {}),
    });
    this.playStats.start(st, this.state.fromCache || st.kind === "lan" || isLanUrl(st.url));
    this.startMetaPolling();
    this.updateMediaSession();
    if (this.stream.delayHandle?.disconnected && !this.live.active) this.retryLive(st, this.token, true);
  };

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
        getRecentSlice: (sec) => this.stream.delayHandle?.getRecentAudioBytes(sec) ?? null,
        getWebAudioTap: () => this.output.getVisualTap(),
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
        this.set({ meta: { title, artist: artist || undefined }, history });
        this.updateMediaSession();
      }
    }
    return outcome;
  }

  private onPause = () => {
    this.pauseTrack();
    if (this.switching || this.audio.ended || this.state.fallback || this.state.status === "error" || this.live.active) return;
    if (this.wantsPlayback && this.state.station) {
      if (this.timers.canAutoResumePause(3)) {
        const my = this.token;
        const st = this.state.station;
        this.timers.clearInvoluntaryPause();
        this.timers.involuntaryPauseTimer = window.setTimeout(() => {
          this.timers.involuntaryPauseTimer = null;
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
                this.handleNotAllowedError({ alwaysMarkInterrupted: true });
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
      void this.flush(false);
      return;
    }
    if (this.state.status === "playing" || this.state.status === "buffering") {
      if (!this.state.isLive) this.set({ status: "paused" });
    }
    this.updateMediaSession();
    void this.flush(false);
  };

  private onWaiting = () => {
    if (this.state.status === "playing" && this.wasPlaying && !this.state.fallback) {
      this.bufferSince = Date.now();
      this.pauseTrack();
      this.set({ status: "buffering" });
      const st = this.state.station;
      const afterHandover = !this.stream.delayHandle && Date.now() - this.routeChangedAt < 8000;
      if (
        st &&
        this.state.isLive &&
        (this.stream.delayHandle?.disconnected || afterHandover) &&
        !this.live.active &&
        !this.retryLive(st, this.token, afterHandover)
      ) {
        this.fail("Не удалось восстановить эфир", this.token);
      }
    }
  };

  private retryPlaylistTrack(station: Station, my: number): boolean {
    if (this.state.isLive || !station.id.startsWith("pli:") || my !== this.token || this.state.station?.id !== station.id || !this.wantsPlayback) return false;
    if (this.timers.playlistRetryToken === my || this.timers.playlistRetryInProgressToken === my) return true;
    if (this.timers.playlistRetries >= 2) return false;

    const attempt = ++this.timers.playlistRetries;
    this.timers.playlistRetryToken = my;
    this.set({ status: "loading", error: null });
    this.timers.playlistRetryTimer = window.setTimeout(() => {
      this.timers.playlistRetryTimer = null;
      if (this.timers.playlistRetryToken === my) this.timers.playlistRetryToken = null;
      if (my !== this.token) return;
      if (!this.wantsPlayback) {
        this.set({ status: "paused" });
        return;
      }
      this.timers.playlistRetryInProgressToken = my;
      void this.retryPlaylistTrackAttempt(station, my);
    }, 300 * attempt);
    return true;
  }

  private async retryPlaylistTrackAttempt(station: Station, my: number) {
    const finish = () => {
      if (this.timers.playlistRetryInProgressToken === my) this.timers.playlistRetryInProgressToken = null;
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
    } catch (error) {
      if (my !== this.token) return;
      this.switching = false;
      const err = error as DOMException;
      if (err?.name === "AbortError") return;
      if (!this.wantsPlayback) {
        this.set({ status: "paused" });
        return;
      }
      if (err?.name === "NotAllowedError") {
        this.handleNotAllowedError();
        return;
      }
      finish();
      if (this.output.isEqActive) {
        const currentPosition = !this.state.isLive && Number.isFinite(this.output.eqAudio.currentTime) ? this.output.eqAudio.currentTime : station.resumePos;
        await this.fallbackEqToNative(station, my, currentPosition);
        return;
      }
      if (this.retryPlaylistTrack(station, my)) return;
      this.fail(describeMediaError(err?.message, station.url) || "Не удалось запустить трек", my);
    } finally {
      finish();
    }
  }

  private retryLive(st: Station, my: number, fastFirst = false): boolean {
    if (my !== this.token || !this.state.isLive || this.state.fallback || this.state.status === "error" || this.state.station?.id !== st.id || !this.wantsPlayback) return false;
    if (this.live.waiting) return true;
    const nextUntried = this.queueStore.nextUntriedInQueue(this.state.queue, st.id, this.timers.failedIds);
    const initialLimit = this.wasPlaying || this.state.sourceContext?.kind === "surprise" ? 0 : nextUntried ? 1 : 2;
    const queued = this.live.schedule(
      this.wasPlaying,
      initialLimit,
      fastFirst,
      () => void this.retryLiveAttempt(st, my),
      () => this.connectionTimedOut(st, my)
    );
    if (!queued) return false;
    this.timers.clearInvoluntaryPause();
    this.timers.handledEndedToken = null;
    if (!this.canRefill()) {
      this.set({ status: "loading" });
      if (this.wasPlaying && this.live.count === 2) toast(`Переподключаемся к «${st.name}»…`, "info", undefined, "player-skip");
    }
    return true;
  }

  private canRefill() {
    return this.wasPlaying && this.stream.delayHandle?.disconnected && !this.audio.ended && !this.audio.error;
  }

  private async retryLiveAttempt(st: Station, token: number) {
    if (token !== this.token || !this.wantsPlayback || this.state.fallback || this.state.station?.id !== st.id) return;
    const buffer = this.canRefill() ? this.stream.delayHandle : null;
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
        this.handleNotAllowedError({ cancelLive: true, alwaysMarkInterrupted: true });
        return;
      }
      if (this.retryLive(st, my)) return;
      this.live.cancel();
      if (!buffer && this.output.isEqActive) {
        await this.fallbackEqToNative(st, my);
        return;
      }
      if (buffer && this.state.status === "playing" && this.bufferedAhead() > 1) return;
      this.fail(err?.message || "Не удалось восстановить эфир", my);
    }
  }

  private onRouteChange = () => {
    this.cors.clearOriginCache();
    const { station, status, isLive, fallback } = this.state;
    if (!this.wantsPlayback || !isLive || !station || fallback || station.kind === "lan" || isLanUrl(station.url)) return;
    if (status !== "playing" && status !== "loading" && status !== "buffering") return;
    this.routeChangedAt = Date.now();
    this.stream.delayHandle?.networkChanged();
    if (status === "buffering" && !this.live.active && !this.stream.delayHandle) {
      if (!this.retryLive(station, this.token)) this.fail("Не удалось восстановить эфир", this.token);
    }
    this.live.expedite();
  };

  private checkLiveHealth = () => {
    if (!this.wantsPlayback || !this.state.station || this.state.fallback || this.switching) return;
    this.output.resumeContextIfSuspended();
    if (!this.state.isLive || this.live.active) return;

    const st = this.state.station;
    if (this.state.status === "buffering" && this.bufferSince !== null) {
      if (Date.now() - this.bufferSince > 14_000 && connectivity.isOnline()) {
        this.bufferSince = Date.now();
        this.logEvent("error", "Зависание буфера потока");
        if (!this.retryLive(st, this.token)) this.fail("Поток перестал передавать данные", this.token, false);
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
            if (!this.retryLive(st, this.token)) this.fail("Соединение со станцией зависло", this.token, false);
          }
        } else {
          if (!this.stream.delayHandle?.disconnected && Date.now() - this.playingSince >= 10_000) {
            this.live.reset();
            this.timers.eqProxyRetries = 0;
          }
          this.lastPlayheadTime = curTime;
          this.stalledPlayheadChecks = 0;
        }
      }
    }
  };

  private onError = () => {
    const my = this.token;
    if (!this.wantsPlayback || !this.audio.getAttribute("src") || this.live.waiting || this.state.status === "error") return;
    if (this.output.isEqActive && this.state.station) {
      const st = this.state.station;
      const position = !this.state.isLive && Number.isFinite(this.output.eqAudio.currentTime) ? this.output.eqAudio.currentTime : st.resumePos;
      const code = this.output.eqAudio.error?.code;
      if (this.cors.needsProxy(st.url) && (code === 2 || code === 4) && this.timers.eqProxyRetries < 3) {
        this.timers.eqProxyRetries++;
        if (this.state.isLive) {
          if (!this.retryLive(st, my)) void this.fallbackEqToNative(st, my, position);
          return;
        }
        this.timers.handledEndedToken = null;
        this.set({ status: "loading" });
        this.timers.clearEqProxyRetry();
        this.timers.eqProxyRetryTimer = window.setTimeout(async () => {
          this.timers.eqProxyRetryTimer = null;
          if (my !== this.token || !this.wantsPlayback) return;
          try {
            this.switching = true;
            this.teardownSource();
            await this.attach(st, my, position);
            if (my !== this.token) return;
            this.switching = false;
            await this.playAudio();
          } catch {
            if (my !== this.token) return;
            this.switching = false;
            if (this.wantsPlayback) void this.fallbackEqToNative(st, my, position);
          }
        }, 800 * this.timers.eqProxyRetries);
        return;
      }
      void this.fallbackEqToNative(st, my, position);
      return;
    }
    if (this.stream.hls) return;
    const msg = describeMediaErrorCode(this.audio.error?.code, this.state.station?.url ?? "");
    const station = this.state.station;
    if (station && this.retryPlaylistTrack(station, my)) return;
    this.logEvent("error", msg);
    if (station && this.retryLive(station, my)) return;
    this.fail(msg, my, false);
  };

  private handleEnded() {
    if (
      this.switching ||
      this.timers.handledEndedToken === this.token ||
      this.timers.playlistRetryToken === this.token ||
      this.timers.playlistRetryInProgressToken === this.token
    ) {
      return;
    }
    this.timers.handledEndedToken = this.token;
    this.pauseTrack();
    if (!this.isFiniteEnded()) {
      const st = this.state.station;
      this.timers.handledEndedToken = null;
      if (st && this.retryLive(st, this.token, true)) return;
      this.logEvent("error", "Поток завершился");
      this.fail("Поток завершился", this.token, false);
      return;
    }
    const st = this.state.station;
    if (st) {
      if (!st.id.startsWith("pli:")) {
        void db.stations.update(st.id, { resumePos: 0, resumeUpdatedAt: Date.now() }).then((updated) => {
          if (updated) markSyncKey(stationDocKey(st.syncId ?? st.id));
        });
      }
      this.progressSink?.(st, 0);
    }
    this.set({ status: "paused" });
    this.setTime({ position: 0 });
    if (this.wantsPlayback && this.hasNext()) this.step(1);
  }

  private onTime = () => {
    const a = this.audio;
    if (a.duration === Infinity) this.stream.observedInfiniteDuration = true;
    const dur = isFinite(a.duration) ? a.duration : 0;
    this.setTime({ position: a.currentTime, duration: dur });
    const st = this.state.station;
    if (!this.state.isLive && st && Date.now() - this.lastResumeSave > 15000 && a.currentTime > 1) {
      this.persistResume();
      updateMediaPositionState(dur, a.currentTime, a.playbackRate > 0 ? a.playbackRate : this.state.rate);
    }
  };

  private persistResume() {
    const st = this.state.station;
    if (!st || this.state.isLive) return;
    const pos = this.sevenZip ? this.sevenZip.currentTime : this.audio.currentTime;
    if (!Number.isFinite(pos) || pos <= 1) return;
    if (Date.now() - this.lastResumeSave < 1000) return;
    this.lastResumeSave = Date.now();
    if (!st.id.startsWith("pli:")) {
      void db.stations.update(st.id, { resumePos: Math.floor(pos), resumeUpdatedAt: Date.now() }).then((updated) => {
        if (updated) markSyncKey(stationDocKey(st.syncId ?? st.id));
      });
    }
    this.progressSink?.(st, pos);
  }

  private fail(msg: string, my: number, log = true) {
    if (my !== this.token) return;
    this.disposeOutgoingDeck();
    this.crossfade.resetIncomingFade();
    this.live.reset();
    this.timers.clearAutoSkip();
    if (log) this.logEvent("error", msg);
    this.metaPoller.stopPolling();
    this.pauseTrack();
    this.set({ status: "error", error: msg });
    this.updateMediaSession();
    void this.flush(false);

    const failedSt = this.state.station;
    if (!failedSt || !this.wantsPlayback || this.state.fallback) return;
    const failedId = failedSt.id;
    this.timers.failedIds.add(failedId);
    if (failedId.startsWith("audius:")) {
      import("./audius").then((m) => m.markAudiusTrackDead(failedId)).catch(() => undefined);
    }

    const isPlaylistTrack = failedId.startsWith("pli:");
    const isSurprise = this.state.sourceContext?.kind === "surprise";
    const isLocalTrack = isPlaylistTrack && (this.state.fromCache || failedSt.url.startsWith("blob:"));
    if (!isPlaylistTrack && !isSurprise) return;
    if (this.state.noAutoSkip) return;
    if (!isLocalTrack && this.dialogOpenCheck()) return;

    const maxSkips = isSurprise ? 10 : 3;
    const lookupNext = () =>
      isPlaylistTrack
        ? this.hasNext()
          ? this.queueStore.nextUntriedInQueue(this.state.queue, failedId, this.timers.failedIds)
          : undefined
        : this.queueStore.nextUntriedInQueue(this.state.queue, failedId, this.timers.failedIds);
    const nextCandidate = lookupNext();
    const canRefillSurprise = !nextCandidate && isSurprise && !!this.surpriseRefill;

    if ((nextCandidate || canRefillSurprise) && this.timers.skipStreak < maxSkips) {
      const alive = () =>
        this.state.status === "error" && !this.state.fallback && this.state.station?.id === failedId && this.wantsPlayback;
      const delay = isSurprise ? 150 : 600;
      this.timers.autoSkipTimer = window.setTimeout(() => {
        this.timers.autoSkipTimer = null;
        if (!alive()) return;
        void (isLocalTrack ? Promise.resolve(true) : connectivity.probe()).then(async (online) => {
          if (!online || !alive()) return;
          const next = lookupNext();
          if (next) {
            this.timers.skipStreak++;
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
              this.timers.skipStreak++;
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
    } else if ((nextCandidate || isPlaylistTrack || (isSurprise && this.timers.skipStreak > 0)) && this.timers.skipStreak >= maxSkips) {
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

  /* ------------------------------- метаданные ------------------------------- */
  private startMetaPolling(delay = 1500) {
    this.metaPoller.startPolling(delay, {
      getToken: () => this.token,
      getStation: () => this.state.station,
      canPoll: () => !!this.state.station && this.state.isLive && this.state.station.kind !== "hls" && !this.state.fallback,
      isPlaying: () => this.state.status === "playing",
      isDataSaver: () => this.state.dataSaver,
      getCurrentMeta: () => this.state.meta,
      onMeta: (st, cleanMeta, title, artist) => {
        const history = title
          ? [{ title, artist: artist || undefined, ts: Date.now(), stationId: st.id, stationName: st.name, logo: st.logo }, ...this.state.history].slice(0, 30)
          : this.state.history;
        this.set({ meta: cleanMeta, history });
        this.updateMediaSession();
      },
    });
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

export function shallowEqual<T extends Record<string, unknown>>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.is(a[k], b[k])) return false;
  }
  return true;
}

export function usePlayerSelector<T>(
  selector: (state: PlayerState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is
): T {
  const selectorRef = useRef(selector);
  const isEqualRef = useRef(isEqual);
  selectorRef.current = selector;
  isEqualRef.current = isEqual;
  const cacheRef = useRef<{ has: boolean; state?: PlayerState; value?: T }>({ has: false });
  const getSnapshot = useCallback(() => {
    const state = player.getState();
    if (cacheRef.current.has && cacheRef.current.state === state) {
      return cacheRef.current.value as T;
    }
    const next = selectorRef.current(state);
    if (cacheRef.current.has && isEqualRef.current(cacheRef.current.value as T, next)) {
      cacheRef.current.state = state;
      return cacheRef.current.value as T;
    }
    cacheRef.current = { has: true, state, value: next };
    return next;
  }, []);
  return useSyncExternalStore(player.subscribe, getSnapshot);
}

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
