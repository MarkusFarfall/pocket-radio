import { emptyEqualizerComparison, type EqualizerComparison, type EqualizerSettings } from "./equalizer";
import type { EqualizerAvailability } from "./player/types";
import type { SceneId } from "./ambientMeta";

export interface AmbientEngineHandle {
  readonly playing: boolean;
  readonly equalizerAvailability: EqualizerAvailability;
  readonly equalizerComparison: EqualizerComparison;
  onEqualizerChange?: () => void;
  prime(): void;
  start(scene: SceneId, volume: number): Promise<void>;
  stop(fadeSec?: number): void;
  setVolume(v: number): void;
  setEqualizer(settings: EqualizerSettings, bypass?: boolean): void;
  endEqualizerComparison(): void;
  getAnalyser(): { analyser: AnalyserNode; sampleRate: number } | null;
}

let engine: AmbientEngineHandle | null = null;
let pendingEq: { settings: EqualizerSettings; bypass: boolean } | null = null;
let pendingOnEqChange: (() => void) | undefined;
let loadingPromise: Promise<AmbientEngineHandle> | null = null;
let startGen = 0;
let pendingVolume: number | null = null;

/** Регистрирует загруженный Web Audio движок эмбиента и воспроизводит отложенное состояние EQ. */
export function registerAmbientEngine(instance: AmbientEngineHandle): void {
  engine = instance;
  if (pendingOnEqChange) instance.onEqualizerChange = pendingOnEqChange;
  if (pendingEq) instance.setEqualizer(pendingEq.settings, pendingEq.bypass);
}

/** Лениво подгружает движок эмбиента только при первом запуске фоновой сцены. */
export function loadAmbientEngine(): Promise<AmbientEngineHandle> {
  if (engine) return Promise.resolve(engine);
  if (!loadingPromise) {
    const p = import("./ambient")
      .then((mod) => {
        if (!engine) registerAmbientEngine(mod.ambient);
        return mod.ambient;
      })
      .finally(() => {
        loadingPromise = null;
      });
    loadingPromise = p;
    return p;
  }
  return loadingPromise;
}

/** Лёгкий фасад над Web Audio движком эмбиента — не тянет 27 КБ синтезатора в стартовый бандл. */
export const ambientBridge: AmbientEngineHandle = {
  get playing() {
    return engine?.playing ?? false;
  },
  get equalizerAvailability() {
    return engine?.equalizerAvailability ?? "idle";
  },
  get equalizerComparison() {
    return engine?.equalizerComparison ?? emptyEqualizerComparison();
  },
  get onEqualizerChange() {
    return pendingOnEqChange;
  },
  set onEqualizerChange(fn: (() => void) | undefined) {
    pendingOnEqChange = fn;
    if (engine) engine.onEqualizerChange = fn;
  },
  prime() {
    engine?.prime();
  },
  async start(scene: SceneId, volume: number) {
    const gen = ++startGen;
    const inst = await loadAmbientEngine();
    if (gen !== startGen) return;
    const targetVolume = pendingVolume ?? volume;
    pendingVolume = null;
    await inst.start(scene, targetVolume);
  },
  stop(fadeSec?: number) {
    startGen++;
    engine?.stop(fadeSec);
  },
  setVolume(v: number) {
    if (engine) {
      pendingVolume = null;
      engine.setVolume(v);
    } else {
      pendingVolume = v;
    }
  },
  setEqualizer(settings: EqualizerSettings, bypass = false) {
    pendingEq = { settings, bypass };
    engine?.setEqualizer(settings, bypass);
  },
  endEqualizerComparison() {
    if (pendingEq) pendingEq = { ...pendingEq, bypass: false };
    engine?.endEqualizerComparison();
  },
  getAnalyser() {
    return engine?.getAnalyser() ?? null;
  },
};
