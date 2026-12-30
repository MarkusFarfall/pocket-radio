import { useEffect, useRef, useSyncExternalStore } from "react";
import { cn } from "../../utils/cn";
import {
  type DynamicBgPalette,
  type DynamicBgQuality,
  type DynamicBgSceneId,
  type MeshPresetMode,
  type PulsarShapeMode,
  setAppearance,
  useAppearance,
  useDynamicPalette,
} from "../theme";
import { player } from "../../lib/player";
import {
  AudioReactiveSampler,
  MESH_PRESET_NAMES,
  PULSAR_SHAPE_NAMES,
  SmoothPalette,
  TERRAIN_CAMERA_NAMES,
  createSceneEngine,
  lerpNum,
  type DynamicSceneEngine,
  type InputFrame,
  type QualityTier,
} from "../../lib/dynamicBg";
import { AutoFrameRate, FramePacer } from "../../lib/dynamicBg/framePacer";
import { toast } from "./Modal";

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const INTERACTIVE_UI_SEL =
  "button, a, input, select, textarea, label, [role='button'], [role='slider'], [data-dynbg-ui='true']";

let activeStageCount = 0;
const stageOverlayListeners = new Set<() => void>();

function notifyStageOverlayChange() {
  stageOverlayListeners.forEach((fn) => fn());
}

export const QUALITY_TIER_LABELS: Record<QualityTier, string> = {
  3: "Высокое",
  2: "Среднее",
  1: "Эко",
  0: "Ультра-Эко",
};

export interface DynamicBgTelemetry {
  tier: QualityTier;
  tierLabel: string;
  fps: number;
  state: "active" | "eco-bg" | "frozen";
  reason: "active" | "tab-hidden" | "window-blur" | "idle-paused" | "reduced-motion";
}

let currentTelemetry: DynamicBgTelemetry = {
  tier: 3,
  tierLabel: QUALITY_TIER_LABELS[3],
  fps: 30,
  state: "active",
  reason: "active",
};
const telemetryListeners = new Set<() => void>();

function publishTelemetry(next: Partial<DynamicBgTelemetry>) {
  const merged: DynamicBgTelemetry = {
    ...currentTelemetry,
    ...next,
    tierLabel: QUALITY_TIER_LABELS[next.tier ?? currentTelemetry.tier],
  };
  if (
    merged.tier === currentTelemetry.tier &&
    merged.fps === currentTelemetry.fps &&
    merged.state === currentTelemetry.state &&
    merged.reason === currentTelemetry.reason
  ) {
    return;
  }
  currentTelemetry = merged;
  if (telemetryListeners.size > 0) {
    telemetryListeners.forEach((fn) => fn());
  }
}

/** Живой статус автооптимизации и фоновой заморозки (обновляет подписчиков не чаще 1 раза в секунду). */
export function useDynamicBgStatus(): DynamicBgTelemetry {
  return useSyncExternalStore(
    (cb) => {
      telemetryListeners.add(cb);
      return () => telemetryListeners.delete(cb);
    },
    () => currentTelemetry,
    () => currentTelemetry
  );
}

let cachedHardwareBaseTier: QualityTier | null = null;
let cachedSoftwareRender: boolean | null = null;
const sessionAutoTier: Partial<Record<DynamicBgSceneId, QualityTier>> = {};

/** Программный WebGL (SwiftShader/llvmpipe и т.п.) или отсутствие WebGL: холст рендерим редко и дёшево. */
function isSoftwareRenderer(): boolean {
  if (cachedSoftwareRender !== null) return cachedSoftwareRender;
  detectHardwareBaseTier();
  return cachedSoftwareRender ?? false;
}

/** Однократно определяет базовый уровень GPU устройства и сразу отпускает временный контекст. */
function detectHardwareBaseTier(): QualityTier {
  if (cachedHardwareBaseTier !== null) return cachedHardwareBaseTier;
  if (typeof document === "undefined") return 2;

  let tier: QualityTier = 3;
  try {
    const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
    if (nav.connection?.saveData) {
      cachedHardwareBaseTier = 1;
      return 1;
    }
    const probe = document.createElement("canvas");
    probe.width = 1;
    probe.height = 1;
    const gl = (probe.getContext("webgl2") || probe.getContext("webgl")) as WebGLRenderingContext | null;
    if (!gl) {
      cachedSoftwareRender = true;
      cachedHardwareBaseTier = 0;
      return 0;
    }
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "") : "";
    gl.getExtension("WEBGL_lose_context")?.loseContext();

    if (/swiftshader|llvmpipe|software|basic render|offscreen|lavapipe/i.test(renderer)) {
      cachedSoftwareRender = true;
      cachedHardwareBaseTier = 0;
      return 0;
    }
    const cores = nav.hardwareConcurrency || 6;
    const mem = nav.deviceMemory || 8;
    const isSmallScreen = typeof window !== "undefined" && Math.min(window.innerWidth, window.innerHeight) < 760;
    if (cores <= 4 || mem <= 4 || isSmallScreen) {
      tier = 2;
    }
  } catch {
    tier = 2;
  }
  cachedHardwareBaseTier = tier;
  return tier;
}

function resolveFixedTier(q: DynamicBgQuality, scene: DynamicBgSceneId): QualityTier {
  if (q === "high") return 3;
  if (q === "medium") return 2;
  if (q === "low") return 1;
  return sessionAutoTier[scene] ?? detectHardwareBaseTier();
}

function resolveTierRenderSpec(
  scene: DynamicBgSceneId,
  variant: "shell" | "stage" | "preview",
  tier: QualityTier
): { maxDpr: number; maxEdge: number; fineQuality: number } {
  if (variant === "preview") {
    return scene === "aurora" || scene === "mesh"
      ? { maxDpr: 0.65, maxEdge: 280, fineQuality: 0.72 }
      : { maxDpr: 0.85, maxEdge: 340, fineQuality: 0.75 };
  }
  if (scene === "aurora" || scene === "mesh") {
    const isStage = variant === "stage";
    if (tier >= 3) return { maxDpr: isStage ? 0.85 : 0.65, maxEdge: isStage ? 1280 : 960, fineQuality: 1.0 };
    if (tier === 2) return { maxDpr: isStage ? 0.65 : 0.5, maxEdge: isStage ? 960 : 720, fineQuality: 0.82 };
    if (tier === 1) return { maxDpr: isStage ? 0.48 : 0.38, maxEdge: isStage ? 680 : 520, fineQuality: 0.62 };
    return { maxDpr: isStage ? 0.36 : 0.3, maxEdge: isStage ? 480 : 380, fineQuality: 0.45 };
  }
  const isStage = variant === "stage";
  if (tier >= 3) return { maxDpr: isStage ? 1.25 : 1.0, maxEdge: isStage ? 1680 : 1280, fineQuality: 1.0 };
  if (tier === 2) return { maxDpr: isStage ? 1.0 : 0.8, maxEdge: isStage ? 1280 : 960, fineQuality: 0.82 };
  if (tier === 1) return { maxDpr: isStage ? 0.82 : 0.66, maxEdge: isStage ? 960 : 720, fineQuality: 0.62 };
  return { maxDpr: isStage ? 0.58 : 0.48, maxEdge: isStage ? 640 : 500, fineQuality: 0.45 };
}

export interface DynamicBackgroundProps {
  variant: "shell" | "stage" | "preview";
  scene?: DynamicBgSceneId;
  palette?: DynamicBgPalette;
  pulsarShape?: PulsarShapeMode;
  meshPreset?: MeshPresetMode;
  reactivity?: number;
  paused?: boolean;
  /** Для превью в настройках — имитировать живую пульсацию даже без включённого трека */
  demoPulse?: boolean;
  /** В полноэкранном плеере разрешить тап-волны, заряд удержанием, вращение и морфинг двойным кликом */
  interactiveContainerRef?: React.RefObject<HTMLElement | null>;
  className?: string;
}

/**
 * Универсальный GPU-холст динамического фона:
 * - «shell»   — адаптивная подложка под всем интерфейсом приложения
 * - «stage»   — полноэкранный плеер с полным интерактивом (волны, заряд, вращение, зум, морфинг)
 * - «preview» — живая миниатюра сцены в карточке «Настроек»
 *
 * Включает многоступенчатую автооптимизацию по FPS (Высокое / Среднее / Эко / Ультра-Эко)
 * и глубокую заморозку (0 FPS, 0% GPU/CPU), когда вкладка уходит в фон, окно свёрнуто
 * или плеер стоит на паузе без активности.
 */
export function DynamicBackground({
  variant,
  scene: sceneProp,
  palette: paletteProp,
  pulsarShape: shapeProp,
  meshPreset: meshPresetProp,
  reactivity: reactivityProp,
  paused = false,
  demoPulse = false,
  interactiveContainerRef,
  className,
}: DynamicBackgroundProps) {
  const ap = useAppearance();
  const autoPalette = useDynamicPalette();

  const scene = sceneProp ?? ap.dynamicBgScene;
  const palette = paletteProp ?? autoPalette;
  const pulsarShape = shapeProp ?? ap.dynamicBgPulsarShape;
  const meshPreset = meshPresetProp ?? ap.dynamicBgMeshPreset;
  const reactivity = reactivityProp ?? ap.dynamicBgReactivity;
  const qualityMode = ap.dynamicBgQuality;

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const latestRef = useRef({
    pulsarShape,
    meshPreset,
    reactivity,
    qualityMode,
    fps: ap.dynamicBgFps,
    reduceMotion: ap.reduceMotion,
    demoPulse,
    paused,
  });
  latestRef.current = {
    pulsarShape,
    meshPreset,
    reactivity,
    qualityMode,
    fps: ap.dynamicBgFps,
    reduceMotion: ap.reduceMotion,
    demoPulse,
    paused,
  };
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const syncQualityModeRef = useRef<((mode: DynamicBgQuality) => void) | null>(null);

  // Подключаем Web Audio анализатор спектра плеера, когда включён основной или сценический динамический фон
  useEffect(() => {
    if (variant === "preview") return;
    if (!paused) {
      player.setVisualAnalyserWanted(true);
    }
  }, [variant, paused]);

  useEffect(() => {
    if (variant === "stage" && !paused) {
      activeStageCount++;
      notifyStageOverlayChange();
      wakeLoopRef.current?.();
      return () => {
        activeStageCount = Math.max(0, activeStageCount - 1);
        notifyStageOverlayChange();
      };
    }
    if (!paused) wakeLoopRef.current?.();
  }, [variant, paused]);

  const smoothPalRef = useRef<SmoothPalette | null>(null);
  if (!smoothPalRef.current) {
    smoothPalRef.current = new SmoothPalette(palette);
  }
  useEffect(() => {
    smoothPalRef.current?.setTarget(palette);
    wakeLoopRef.current?.();
  }, [palette]);

  useEffect(() => {
    syncQualityModeRef.current?.(qualityMode);
    wakeLoopRef.current?.();
  }, [qualityMode, ap.dynamicBgFps, ap.reduceMotion, pulsarShape, meshPreset, reactivity]);

  useEffect(() => {
    if (paused) return;
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const mountEngine = (engine: DynamicSceneEngine) => {
    const sampler = new AudioReactiveSampler();
    const smoothPal = smoothPalRef.current!;

    let tier: QualityTier =
      variant === "preview" ? 1 : resolveFixedTier(latestRef.current.qualityMode, scene);
    // Программный WebGL: даже «auto» стартует с самого лёгкого уровня — иначе первые секунды
    // рендер съедает весь кадровый бюджет (видно как рваные анимации интерфейса и клики).
    if (variant !== "preview" && latestRef.current.qualityMode === "auto" && isSoftwareRenderer()) {
      tier = 0;
    }
    let ceilingTier: QualityTier = 3;
    let ceilingUnlockAt = 0;
    let lastUpgradeAt = -99999;

    let cachedRectW = window.innerWidth;
    let cachedRectH = window.innerHeight;
    let cachedRectLeft = 0;
    let cachedRectTop = 0;
    let warmupUntil = performance.now() + 500;

    let fineQuality = 1;
    const applyTierAndSize = () => {
      const spec = resolveTierRenderSpec(scene, variant, tier);
      fineQuality = spec.fineQuality;
      engine.setQuality?.(fineQuality, tier);
      const rect = wrap.getBoundingClientRect();
      cachedRectLeft = rect.left;
      cachedRectTop = rect.top;
      cachedRectW = Math.max(2, Math.round(rect.width || window.innerWidth));
      cachedRectH = Math.max(2, Math.round(rect.height || window.innerHeight));
      const rawDpr = Math.min(window.devicePixelRatio || 1, spec.maxDpr);
      const longEdge = Math.max(cachedRectW, cachedRectH) * rawDpr;
      const edgeCap =
        longEdge > spec.maxEdge ? spec.maxEdge / Math.max(1, Math.max(cachedRectW, cachedRectH)) : rawDpr;
      const finalDpr = Math.max(0.28, Math.min(rawDpr, edgeCap));
      engine.resize(cachedRectW, cachedRectH, finalDpr);
      warmupUntil = performance.now() + 450;
    };

    applyTierAndSize();
    engine.setShapeMode?.(latestRef.current.pulsarShape);

    syncQualityModeRef.current = (nextMode) => {
      if (variant === "preview") return;
      ceilingTier = 3;
      ceilingUnlockAt = 0;
      const nextTier = resolveFixedTier(nextMode, scene);
      if (nextTier !== tier) {
        tier = nextTier;
        applyTierAndSize();
      }
      publishTelemetry({ tier });
    };

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(applyTierAndSize) : null;
    ro?.observe(wrap);

    // Спящий режим для карточек превью и отсечённых блоков за пределами экрана
    let inViewport = true;
    // Аудит v2 M7: превью в «Оформлении» — статичные постеры; оживают на 2,5 с после наведения
    let previewActiveUntil = 0;
    const previewWake = () => {
      previewActiveUntil = performance.now() + 2600;
      scheduleIfActive();
    };
    let scheduleIfActive = () => {};
    const io =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              if (entries[0]) {
                inViewport = entries[0].isIntersecting;
                if (inViewport) scheduleIfActive();
              }
            },
            { threshold: 0.01 }
          )
        : null;
    io?.observe(wrap);

    if (variant === "preview") {
      wrap.addEventListener("pointerenter", previewWake);
      wrap.addEventListener("pointermove", previewWake);
      wrap.addEventListener("pointerdown", previewWake);
      wrap.addEventListener("focusin", previewWake);
    }

    // Состояние видимости вкладки, заморозки страницы браузером и фокуса окна
    let pageLifecycleFrozen = false;
    let windowFocused = typeof document !== "undefined" ? document.hasFocus() : true;
    let windowBlurAt = windowFocused ? 0 : performance.now();
    let blurFreezeTimer = 0;

    const isAudioActive = () => {
      const st = player.getState().status;
      return st === "playing" || st === "loading" || st === "buffering";
    };

    // Ввод: курсор, тач, удержание, перетаскивание, колесо
    const ctrl = new AbortController();
    const ptrState = {
      targetU: 0.5,
      targetV: 0.5,
      u: 0.5,
      v: 0.5,
      lastAt: performance.now(),
      down: false,
      downAt: 0,
      downX: 0,
      downY: 0,
      dragging: false,
      lastX: 0,
      lastY: 0,
      accOrbitX: 0,
      accOrbitY: 0,
      zoom: 1,
      scrollOffset: 0,
      tiltX: 0,
      tiltY: 0,
    };

    const markUserActivity = () => {
      ptrState.lastAt = performance.now();
      if (!windowFocused) {
        windowFocused = true;
        windowBlurAt = 0;
      }
      scheduleIfActive();
    };

    const inputFrame: InputFrame = {
      u: 0.5,
      v: 0.5,
      nx: 0,
      ny: 0,
      presence: 0,
      charge: 0,
      scrollOffset: 0,
      tiltX: 0,
      tiltY: 0,
      orbitDeltaX: 0,
      orbitDeltaY: 0,
      zoom: 1,
      ripples: [],
    };

    const toLocalCoords = (clientX: number, clientY: number) => {
      const w = Math.max(1, cachedRectW);
      const h = Math.max(1, cachedRectH);
      const left = variant === "preview" ? wrap.getBoundingClientRect().left : cachedRectLeft;
      const top = variant === "preview" ? wrap.getBoundingClientRect().top : cachedRectTop;
      const u = clamp((clientX - left) / w, 0, 1);
      const v = clamp((clientY - top) / h, 0, 1);
      return { u, v, nx: u * 2 - 1, ny: 1 - v * 2 };
    };

    if (variant === "shell") {
      window.addEventListener(
        "pointermove",
        (e) => {
          const c = toLocalCoords(e.clientX, e.clientY);
          ptrState.targetU = c.u;
          ptrState.targetV = c.v;
          markUserActivity();
        },
        { passive: true, signal: ctrl.signal }
      );
      window.addEventListener(
        "wheel",
        (e) => {
          ptrState.scrollOffset = clamp(ptrState.scrollOffset + Math.sign(e.deltaY) * 0.12, -1.3, 1.3);
          markUserActivity();
        },
        { passive: true, signal: ctrl.signal }
      );
      window.addEventListener(
        "pointerdown",
        (e) => {
          const c = toLocalCoords(e.clientX, e.clientY);
          ptrState.targetU = c.u;
          ptrState.targetV = c.v;
          markUserActivity();
          engine.impulse?.(c.nx, c.ny, c.u, c.v, 0.72);
        },
        { passive: true, signal: ctrl.signal }
      );
      window.addEventListener("keydown", markUserActivity, { passive: true, signal: ctrl.signal });
    } else if (variant === "stage") {
      const targetEl = interactiveContainerRef?.current ?? window;
      const isUiEl = (t: EventTarget | null) =>
        t instanceof Element && Boolean(t.closest(INTERACTIVE_UI_SEL));

      targetEl.addEventListener(
        "pointerdown",
        (ev) => {
          const e = ev as PointerEvent;
          markUserActivity();
          if (isUiEl(e.target)) return;
          const c = toLocalCoords(e.clientX, e.clientY);
          ptrState.targetU = c.u;
          ptrState.targetV = c.v;
          ptrState.u = c.u;
          ptrState.v = c.v;
          ptrState.down = true;
          ptrState.dragging = false;
          ptrState.downAt = performance.now();
          ptrState.downX = e.clientX;
          ptrState.downY = e.clientY;
          ptrState.lastX = e.clientX;
          ptrState.lastY = e.clientY;
        },
        { passive: true, signal: ctrl.signal }
      );

      window.addEventListener(
        "pointermove",
        (e) => {
          const c = toLocalCoords(e.clientX, e.clientY);
          ptrState.targetU = c.u;
          ptrState.targetV = c.v;
          markUserActivity();
          if (ptrState.down) {
            const dx = e.clientX - ptrState.lastX;
            const dy = e.clientY - ptrState.lastY;
            ptrState.lastX = e.clientX;
            ptrState.lastY = e.clientY;
            const totalMove = Math.hypot(e.clientX - ptrState.downX, e.clientY - ptrState.downY);
            if (!ptrState.dragging && totalMove > 10) {
              ptrState.dragging = true;
            }
            if (ptrState.dragging && Math.abs(dx) > Math.abs(dy) * 0.75) {
              ptrState.accOrbitX += dx * 0.008;
              ptrState.accOrbitY += dy * 0.005;
            }
          }
        },
        { passive: true, signal: ctrl.signal }
      );

      const onUp = (e: PointerEvent) => {
        if (!ptrState.down) return;
        const heldSec = (performance.now() - ptrState.downAt) / 1000;
        const c = toLocalCoords(e.clientX, e.clientY);
        if (!ptrState.dragging) {
          const charge = clamp((heldSec - 0.18) / 1.4, 0, 1);
          const power = heldSec < 0.25 || charge < 0.05 ? 0.65 : 0.6 + charge * 1.75;
          engine.impulse?.(c.nx, c.ny, c.u, c.v, power);
        }
        ptrState.down = false;
        ptrState.dragging = false;
      };
      window.addEventListener("pointerup", onUp, { passive: true, signal: ctrl.signal });
      window.addEventListener("pointercancel", onUp, { passive: true, signal: ctrl.signal });

      targetEl.addEventListener(
        "wheel",
        (ev) => {
          const e = ev as WheelEvent;
          markUserActivity();
          if (isUiEl(e.target)) return;
          ptrState.scrollOffset = clamp(ptrState.scrollOffset + Math.sign(e.deltaY) * 0.15, -1.4, 1.4);
          ptrState.zoom = clamp(ptrState.zoom * Math.exp(-e.deltaY * 0.001), 0.55, 2.2);
        },
        { passive: true, signal: ctrl.signal }
      );

      targetEl.addEventListener(
        "dblclick",
        (ev) => {
          const e = ev as MouseEvent;
          if (isUiEl(e.target)) return;
          if (engine.nextMode) {
            const nextIdx = engine.nextMode(1);
            if (scene === "mesh") {
              const preset = (["obsidian", "silk", "contour"] as const)[nextIdx] ?? "obsidian";
              setAppearance({ dynamicBgMeshPreset: preset });
              toast(`Стиль сетки: ${MESH_PRESET_NAMES[nextIdx] ?? "Обсидиан"}`, "info");
            } else if (scene === "pulsar") {
              toast(`Форма «Пульсара»: ${PULSAR_SHAPE_NAMES[nextIdx]}`, "info");
            } else if (scene === "terrain") {
              toast(`Ракурс: ${TERRAIN_CAMERA_NAMES[nextIdx] ?? "Классический полёт"}`, "info");
            } else if (scene === "vinyl") {
              toast(`Симметрия резонанса: ${nextIdx}-лучевая`, "info");
            }
          }
        },
        { passive: true, signal: ctrl.signal }
      );
    } else if (variant === "preview") {
      wrap.addEventListener(
        "pointermove",
        (e) => {
          const c = toLocalCoords(e.clientX, e.clientY);
          ptrState.targetU = c.u;
          ptrState.targetV = c.v;
          markUserActivity();
        },
        { passive: true, signal: ctrl.signal }
      );
    }

    window.addEventListener(
      "deviceorientation",
      (e) => {
        if (e.gamma == null) return;
        ptrState.tiltX = clamp(e.gamma / 40, -1, 1);
        ptrState.tiltY = clamp(((e.beta ?? 45) - 45) / 40, -1, 1);
      },
      { passive: true, signal: ctrl.signal }
    );

    let rafId = 0;
    let lastRenderTs = performance.now();
    const pacer = new FramePacer();
    const autoFps = new AutoFrameRate();
    let previousTarget = 0;
    let lastSampleTs = lastRenderTs;
    let lastTelemetryTs = 0;
    let elapsed = Math.random() * 12;
    let fpsWindowElapsed = 0;
    let fpsWindowFrames = 0;
    let lagStreak = 0;
    let solidStreak = 0;
    let staticRendered = false;
    let idleSettledFrames = 0;
    // Аварийный ограничитель для очень слабых рендеров (SwiftShader, слабые телефоны):
    // если даже на tier 0 FPS < 10, рендерим фон не чаще 10 FPS, но НЕ останавливаем rAF —
    // страница остаётся отзывчивой, а холст просто обновляется реже.
    let lowFpsStreak = 0;
    let sustainedLowPerf = false;
    let lowPerfProbing = false;
    let lowPerfCapSince = 0;
    if (variant !== "preview" && isSoftwareRenderer()) {
      // SwiftShader/llvmpipe: сразу щадящий темп 10 FPS — страница остаётся отзывчивой.
      sustainedLowPerf = true;
      lowPerfCapSince = performance.now();
    }

    const resetFpsCounters = (now: number) => {
      fpsWindowElapsed = 0;
      fpsWindowFrames = 0;
      lagStreak = 0;
      solidStreak = 0;
      warmupUntil = now + 500;
    };

    const isPrimaryCanvas = () =>
      variant === "stage" || (variant === "shell" && activeStageCount === 0);

    const evaluateFreezeReason = (now: number): DynamicBgTelemetry["reason"] | null => {
      if (latestRef.current.paused) return "tab-hidden";
      if (pageLifecycleFrozen || document.visibilityState === "hidden") return "tab-hidden";
      if (!inViewport) return "tab-hidden";
      if (variant !== "stage" && activeStageCount > 0) return "tab-hidden";

      if (latestRef.current.reduceMotion && staticRendered && !smoothPal.transitioning) {
        return "reduced-motion";
      }

      // Превью сцен: статичный кадр до наведения — 4 живых WebGL-канваса не нужны (аудит v2 M7)
      if (variant === "preview" && staticRendered && now > previewActiveUntil && !smoothPal.transitioning) {
        return "idle-paused";
      }

      // Неактивное окно браузера (пользователь переключился в другое приложение):
      // в Эко-режиме или при паузе музыки — полная заморозка 0 FPS!
      const blurredForMs = !windowFocused ? now - windowBlurAt : 0;
      const playingNow = isAudioActive() || latestRef.current.demoPulse;
      if (variant !== "preview" && blurredForMs > 2500 && (tier <= 1 || !playingNow) && !smoothPal.transitioning && staticRendered) {
        return "window-blur";
      }

      // Пауза воспроизведения + отсутствие движений более 12 секунд — засыпаем в 0 FPS до первого клика или старта трека
      const idleSec = (now - ptrState.lastAt) / 1000;
      if (!playingNow && idleSec > 12 && !ptrState.down && !smoothPal.transitioning && idleSettledFrames >= 4) {
        return "idle-paused";
      }

      return null;
    };

    const stopLoopWithReason = (reason: DynamicBgTelemetry["reason"]) => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (isPrimaryCanvas()) {
        publishTelemetry({ tier, fps: 0, state: "frozen", reason });
      }
    };

    const tick = (now: number) => {
      const freezeReason = evaluateFreezeReason(now);
      if (freezeReason) {
        rafId = 0;
        lastRenderTs = now;
        if (isPrimaryCanvas()) {
          publishTelemetry({ tier, fps: 0, state: "frozen", reason: freezeReason });
        }
        return;
      }
      rafId = requestAnimationFrame(tick);

      const { reduceMotion, reactivity: sens, pulsarShape: pShape, meshPreset: mPreset, demoPulse: demo, qualityMode: qMode } =
        latestRef.current;
      const idleSec = (now - ptrState.lastAt) / 1000;
      const blurredForMs = !windowFocused ? now - windowBlurAt : 0;
      const isEcoBackgroundWindow = variant !== "preview" && blurredForMs > 2500;
      const playingNow = isAudioActive() || demo;

      const idleShell = variant === "shell" && !playingNow && !smoothPal.transitioning && idleSec > 2.5;
      const fpsMode = latestRef.current.fps;
      const activeFps = fpsMode === "auto" ? autoFps.target : fpsMode;
      let targetFps: number = variant === "preview" || idleShell ? 30 : activeFps;
      if (isEcoBackgroundWindow) targetFps = 12;
      if (sustainedLowPerf && !lowPerfProbing && qMode === "auto" && now - lowPerfCapSince >= 12_000) lowPerfProbing = true;
      if (sustainedLowPerf && !lowPerfProbing) targetFps = 10;

      if (previousTarget !== targetFps) {
        previousTarget = targetFps;
        resetFpsCounters(now);
      }
      const sinceLastMs = now - lastRenderTs;
      if (!pacer.ready(now, targetFps)) {
        // Между двумя кадрами 30 FPS читаем короткие атаки без второго прохода WebGL.
        if (targetFps === 30 && playingNow && !demo && !reduceMotion && variant !== "preview"
          && lastSampleTs === lastRenderTs && sinceLastMs >= 14) {
          sampler.sample(sinceLastMs / 1000, elapsed + sinceLastMs / 1000, sens, "capture");
          lastSampleTs = now;
        }
        return;
      }

      const frameElapsedSec = Math.max(0.001, sinceLastMs / 1000);
      const rawDt = Math.min(0.065, frameElapsedSec);
      lastRenderTs = now;

      const dt = reduceMotion ? rawDt * 0.15 : rawDt;
      elapsed += dt;

      const palState = smoothPal.update(rawDt);

      const active = idleSec < 3.5 || ptrState.down ? 1 : 0;
      inputFrame.presence += (active - inputFrame.presence) * (1 - Math.exp(-rawDt * (active ? 6 : 1.1)));

      const autoU = 0.5 + Math.sin(elapsed * 0.37) * 0.22;
      const autoV = 0.5 + Math.cos(elapsed * 0.29) * 0.18;
      ptrState.u += (lerpNum(autoU, ptrState.targetU, inputFrame.presence) - ptrState.u) * (1 - Math.exp(-rawDt * 8));
      ptrState.v += (lerpNum(autoV, ptrState.targetV, inputFrame.presence) - ptrState.v) * (1 - Math.exp(-rawDt * 8));

      inputFrame.u = ptrState.u;
      inputFrame.v = ptrState.v;
      inputFrame.nx = clamp((ptrState.u - 0.5) * 2 + ptrState.tiltX * 0.35, -1, 1);
      inputFrame.ny = clamp((0.5 - ptrState.v) * 2 - ptrState.tiltY * 0.35, -1, 1);
      inputFrame.tiltX = ptrState.tiltX;
      inputFrame.tiltY = ptrState.tiltY;
      inputFrame.charge =
        ptrState.down && !ptrState.dragging ? clamp(((now - ptrState.downAt) / 1000 - 0.18) / 1.4, 0, 1) : 0;
      inputFrame.scrollOffset = ptrState.scrollOffset;
      ptrState.scrollOffset *= Math.exp(-rawDt * 0.8);
      inputFrame.orbitDeltaX = ptrState.accOrbitX;
      inputFrame.orbitDeltaY = ptrState.accOrbitY;
      ptrState.accOrbitX = 0;
      ptrState.accOrbitY = 0;
      inputFrame.zoom = ptrState.zoom;

      const audio = sampler.sample((now - lastSampleTs) / 1000, elapsed, sens, demo ? "demo" : "draw");
      lastSampleTs = now;
      if (!audio.playing && !demo) idleSettledFrames++;
      else idleSettledFrames = 0;

      try {
        engine.render(dt, elapsed, audio, inputFrame, palState, {
          quality: fineQuality,
          tier,
          variant,
          pulsarShape: pShape,
          meshPreset: mPreset,
        });
      } catch (err) {
        console.warn("[dynamicBg] render error, stopping loop:", err);
        stopLoopWithReason("idle-paused");
        return;
      }
      staticRendered = true;

      // Замер реального FPS и интеллектуальная автооптимизация (работает и в Shell, и в Stage, без качелей туда-сюда!)
      if (variant !== "preview" && !reduceMotion && now >= warmupUntil && frameElapsedSec < 0.35) {
        fpsWindowElapsed += frameElapsedSec;
        fpsWindowFrames++;

        if (fpsWindowElapsed >= 0.85) {
          const measuredFps = fpsWindowFrames / fpsWindowElapsed;
          const expectedFps = targetFps;
          fpsWindowElapsed = 0;
          fpsWindowFrames = 0;

          // Аварийный ограничитель: на tier 0 всё ещё < 10 FPS — переходим в щадящий режим 10 FPS
          // с периодической пробой (раз в ~12 с), чтобы умеющие быстрее устройства возвращались к выбранной частоте.
          if (qMode === "auto" && !reduceMotion) {
            if (lowPerfProbing) {
              lowPerfProbing = false;
              lowPerfCapSince = now;
              if (measuredFps >= 18 || tier > 0) {
                lowFpsStreak = 0;
                sustainedLowPerf = false;
              }
            } else if (tier === 0 && measuredFps < 10) {
              if (++lowFpsStreak >= 2 && staticRendered && !sustainedLowPerf) {
                sustainedLowPerf = true;
                lowPerfCapSince = now;
              }
            } else if (measuredFps >= 18 || tier > 0) {
              lowFpsStreak = 0;
              sustainedLowPerf = false;
            }
          }

          if (isPrimaryCanvas() && now - lastTelemetryTs > 800) {
            lastTelemetryTs = now;
            publishTelemetry({
              tier,
              fps: Math.min(60, Math.round(measuredFps)),
              state: isEcoBackgroundWindow ? "eco-bg" : "active",
              reason: "active",
            });
          }

          if (fpsMode === "auto" && !idleShell && targetFps === activeFps) {
            autoFps.observe(measuredFps);
            // Сначала даём сцене шанс сохранить детализацию при 30 FPS.
            if (autoFps.target !== activeFps || (activeFps === 60 && measuredFps < 50)) return;
          }
          if (qMode === "auto" && !isEcoBackgroundWindow) {
            if (ceilingUnlockAt > 0 && now >= ceilingUnlockAt) {
              ceilingTier = 3;
              ceilingUnlockAt = 0;
            }

            const ratio = measuredFps / Math.max(12, expectedFps);
            if (ratio < 0.46 && tier > 0) {
              // Сильная просадка FPS — мгновенный сброс на 1–2 ступени вниз!
              const dropBy = measuredFps < 16 && tier >= 2 ? 2 : 1;
              const prevTier = tier;
              tier = Math.max(0, tier - dropBy) as QualityTier;
              if (now - lastUpgradeAt < 12000) {
                ceilingTier = Math.max(0, Math.min(ceilingTier, prevTier - 1)) as QualityTier;
                ceilingUnlockAt = now + 90000;
              }
              sessionAutoTier[scene] = tier;
              applyTierAndSize();
              lagStreak = 0;
              solidStreak = 0;
              publishTelemetry({ tier, fps: Math.round(measuredFps) });
            } else if (ratio < 0.78 && tier > 0) {
              solidStreak = 0;
              if (++lagStreak >= 2) {
                tier = (tier - 1) as QualityTier;
                if (now - lastUpgradeAt < 12000) {
                  ceilingTier = Math.min(ceilingTier, tier) as QualityTier;
                  ceilingUnlockAt = now + 90000;
                }
                sessionAutoTier[scene] = tier;
                applyTierAndSize();
                lagStreak = 0;
                publishTelemetry({ tier, fps: Math.round(measuredFps) });
              }
            } else if (ratio >= 0.94 && targetFps === activeFps && !idleShell && tier < ceilingTier) {
              lagStreak = 0;
              // Повышаем качество только после ~12 секунд абсолютно стабильной работы и не выше зафиксированного потолка
              if (++solidStreak >= 14) {
                tier = (tier + 1) as QualityTier;
                lastUpgradeAt = now;
                sessionAutoTier[scene] = tier;
                applyTierAndSize();
                solidStreak = 0;
                publishTelemetry({ tier, fps: Math.round(measuredFps) });
              }
            } else {
              lagStreak = Math.max(0, lagStreak - 1);
              solidStreak = 0;
            }
          }
        }
      }
    };

    scheduleIfActive = () => {
      const now = performance.now();
      const reason = evaluateFreezeReason(now);
      if (reason) {
        stopLoopWithReason(reason);
        return;
      }
      if (rafId === 0) {
        lastRenderTs = now;
        resetFpsCounters(now);
        rafId = requestAnimationFrame(tick);
      }
    };
    wakeLoopRef.current = scheduleIfActive;

    // События жизненного цикла вкладки и окна: мгновенная заморозка в фоне и мягкое пробуждение при возврате
    const onVisibilityOrLifecycle = () => {
      const now = performance.now();
      if (document.visibilityState === "hidden" || pageLifecycleFrozen) {
        stopLoopWithReason("tab-hidden");
      } else {
        resetFpsCounters(now);
        scheduleIfActive();
      }
    };

    const onPageFreeze = () => {
      pageLifecycleFrozen = true;
      stopLoopWithReason("tab-hidden");
    };

    const onPageResume = () => {
      pageLifecycleFrozen = false;
      onVisibilityOrLifecycle();
    };

    const onWindowFocus = () => {
      windowFocused = true;
      windowBlurAt = 0;
      if (blurFreezeTimer) {
        window.clearTimeout(blurFreezeTimer);
        blurFreezeTimer = 0;
      }
      ptrState.lastAt = performance.now();
      resetFpsCounters(performance.now());
      scheduleIfActive();
    };

    const onWindowBlur = () => {
      windowFocused = false;
      windowBlurAt = performance.now();
      if (blurFreezeTimer) window.clearTimeout(blurFreezeTimer);
      blurFreezeTimer = window.setTimeout(() => {
        blurFreezeTimer = 0;
        const reason = evaluateFreezeReason(performance.now());
        if (reason) stopLoopWithReason(reason);
      }, 2600);
    };

    document.addEventListener("visibilitychange", onVisibilityOrLifecycle, { signal: ctrl.signal });
    document.addEventListener("freeze", onPageFreeze, { signal: ctrl.signal });
    document.addEventListener("resume", onPageResume, { signal: ctrl.signal });
    window.addEventListener("pagehide", onPageFreeze, { signal: ctrl.signal });
    window.addEventListener("pageshow", onPageResume, { signal: ctrl.signal });
    window.addEventListener("focus", onWindowFocus, { signal: ctrl.signal });
    window.addEventListener("blur", onWindowBlur, { signal: ctrl.signal });

    // Пробуждаем холст мгновенно, когда пользователь запускает радио/трек (даже клавишей на наушниках!)
    const unsubPlayer = player.subscribe(() => {
      if (isAudioActive()) {
        idleSettledFrames = 0;
        ptrState.lastAt = performance.now();
        scheduleIfActive();
      }
    });

    if (variant !== "stage") stageOverlayListeners.add(scheduleIfActive);

    scheduleIfActive();

    return () => {
      wakeLoopRef.current = null;
      syncQualityModeRef.current = null;
      if (blurFreezeTimer) window.clearTimeout(blurFreezeTimer);
      if (rafId) cancelAnimationFrame(rafId);
      unsubPlayer();
      stageOverlayListeners.delete(scheduleIfActive);
      ctrl.abort();
      ro?.disconnect();
      io?.disconnect();
      if (variant === "preview") {
        wrap.removeEventListener("pointerenter", previewWake);
        wrap.removeEventListener("pointermove", previewWake);
        wrap.removeEventListener("pointerdown", previewWake);
        wrap.removeEventListener("focusin", previewWake);
      }
      engine.dispose();
    };
    };

    let disposed = false;
    let cleanupLoop: (() => void) | null = null;
    // Даём браузеру 1 кадр на завершение dispose()/loseContext() предыдущего WebGL-холста
    // перед созданием нового контекста — защищает GPU-процесс от крэша при быстром переключении сцен.
    const startRaf = requestAnimationFrame(() => {
      if (disposed) return;
      void createSceneEngine(scene, canvas, variant)
        .then((engine) => {
          if (disposed) {
            engine.dispose();
            return;
          }
          cleanupLoop = mountEngine(engine);
        })
        .catch(() => undefined);
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(startRaf);
      cleanupLoop?.();
      cleanupLoop = null;
    };
  }, [scene, variant, interactiveContainerRef, paused]);

  return (
    <div
      ref={wrapRef}
      aria-hidden="true"
      className={cn("pointer-events-none select-none overflow-hidden", paused && "invisible", className)}
      style={{ contain: "strict", transform: "translateZ(0)" }}
    >
      {!paused && <canvas key={scene} ref={canvasRef} className="block h-full w-full" />}
    </div>
  );
}
