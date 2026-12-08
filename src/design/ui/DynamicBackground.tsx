import { useEffect, useRef } from "react";
import { cn } from "../../utils/cn";
import {
  type DynamicBgPalette,
  type DynamicBgSceneId,
  type PulsarShapeMode,
  useAppearance,
  useDynamicPalette,
} from "../theme";
import { player } from "../../lib/player";
import {
  AudioReactiveSampler,
  PULSAR_SHAPE_NAMES,
  SmoothPalette,
  createSceneEngine,
  lerpNum,
  type InputFrame,
} from "../../lib/dynamicBg";
import { toast } from "./Modal";

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const INTERACTIVE_UI_SEL =
  "button, a, input, select, textarea, label, [role='button'], [role='slider'], [data-dynbg-ui='true']";

let activeStageCount = 0;
const stageOverlayListeners = new Set<() => void>();

function notifyStageOverlayChange() {
  stageOverlayListeners.forEach((fn) => fn());
}

export interface DynamicBackgroundProps {
  variant: "shell" | "stage" | "preview";
  scene?: DynamicBgSceneId;
  palette?: DynamicBgPalette;
  pulsarShape?: PulsarShapeMode;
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
 */
export function DynamicBackground({
  variant,
  scene: sceneProp,
  palette: paletteProp,
  pulsarShape: shapeProp,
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
  const reactivity = reactivityProp ?? ap.dynamicBgReactivity;

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const latestRef = useRef({
    palette,
    pulsarShape,
    reactivity,
    reduceMotion: ap.reduceMotion,
    demoPulse,
    paused,
  });
  latestRef.current = {
    palette,
    pulsarShape,
    reactivity,
    reduceMotion: ap.reduceMotion,
    demoPulse,
    paused,
  };
  const wakeLoopRef = useRef<(() => void) | null>(null);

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
  } else {
    smoothPalRef.current.setTarget(palette);
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const engine = createSceneEngine(scene, canvas, variant);
    const sampler = new AudioReactiveSampler();
    const smoothPal = smoothPalRef.current!;

    let quality = variant === "preview" ? 0.75 : 1;
    // Для «Жидкой Авроры» шейдер рисует плавные шёлковые облака без мелких 1px-деталей:
    // рендеринг в умеренном внутреннем разрешении с аппаратным билинейным апскейлом и дитерингом
    // визуально на 100% неотличим от 4K/Retina, но снижает нагрузку на фрагментный шейдер в 8–14 раз!
    const baseMaxDpr =
      scene === "aurora"
        ? variant === "stage"
          ? 0.85
          : variant === "shell"
            ? 0.65
            : 0.75
        : variant === "stage"
          ? 1.45
          : variant === "shell"
            ? 1.15
            : 1.0;

    const maxLongEdge =
      scene === "aurora"
        ? variant === "stage"
          ? 1280
          : variant === "shell"
            ? 960
            : 300
        : variant === "stage"
          ? 2048
          : variant === "shell"
            ? 1560
            : 420;

    let cachedRectW = window.innerWidth;
    let cachedRectH = window.innerHeight;
    let cachedRectLeft = 0;
    let cachedRectTop = 0;

    const updateSize = () => {
      const rect = wrap.getBoundingClientRect();
      cachedRectLeft = rect.left;
      cachedRectTop = rect.top;
      cachedRectW = Math.max(2, Math.round(rect.width || window.innerWidth));
      cachedRectH = Math.max(2, Math.round(rect.height || window.innerHeight));
      const rawDpr = Math.min(window.devicePixelRatio || 1, baseMaxDpr) * quality;
      const longEdge = Math.max(cachedRectW, cachedRectH) * rawDpr;
      const edgeCap = longEdge > maxLongEdge ? maxLongEdge / Math.max(1, Math.max(cachedRectW, cachedRectH)) : rawDpr;
      const finalDpr = Math.max(0.32, Math.min(rawDpr, edgeCap));
      engine.resize(cachedRectW, cachedRectH, finalDpr);
    };
    updateSize();
    engine.setShapeMode?.(latestRef.current.pulsarShape);

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateSize) : null;
    ro?.observe(wrap);

    // Спящий режим для карточек превью, когда они прокручены за пределы экрана
    let inViewport = true;
    let scheduleIfActive = () => {};
    const io =
      variant === "preview" && typeof IntersectionObserver !== "undefined"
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

    // Ввод: курсор, тач, удержание, перетаскивание, колесо
    const ctrl = new AbortController();
    const ptrState = {
      targetU: 0.5,
      targetV: 0.5,
      u: 0.5,
      v: 0.5,
      lastAt: -9999,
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

    // Без вызова getBoundingClientRect() на каждый mousemove (используем закэшированные размеры из ResizeObserver!)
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
          ptrState.lastAt = performance.now();
        },
        { passive: true, signal: ctrl.signal }
      );
      window.addEventListener(
        "wheel",
        (e) => {
          ptrState.scrollOffset = clamp(ptrState.scrollOffset + Math.sign(e.deltaY) * 0.12, -1.3, 1.3);
          ptrState.lastAt = performance.now();
        },
        { passive: true, signal: ctrl.signal }
      );
    } else if (variant === "stage") {
      const targetEl = interactiveContainerRef?.current ?? window;
      const isUiEl = (t: EventTarget | null) =>
        t instanceof Element && Boolean(t.closest(INTERACTIVE_UI_SEL));

      targetEl.addEventListener(
        "pointerdown",
        (ev) => {
          const e = ev as PointerEvent;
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
          ptrState.lastAt = performance.now();
        },
        { passive: true, signal: ctrl.signal }
      );

      window.addEventListener(
        "pointermove",
        (e) => {
          const c = toLocalCoords(e.clientX, e.clientY);
          ptrState.targetU = c.u;
          ptrState.targetV = c.v;
          ptrState.lastAt = performance.now();
          if (ptrState.down) {
            const dx = e.clientX - ptrState.lastX;
            const dy = e.clientY - ptrState.lastY;
            ptrState.lastX = e.clientX;
            ptrState.lastY = e.clientY;
            const totalMove = Math.hypot(e.clientX - ptrState.downX, e.clientY - ptrState.downY);
            if (!ptrState.dragging && totalMove > 10) {
              ptrState.dragging = true;
            }
            // Горизонтальный жест крутит 3D-облако, не мешая вертикальному свайпу закрытия шторки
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
          if (isUiEl(e.target)) return;
          ptrState.scrollOffset = clamp(ptrState.scrollOffset + Math.sign(e.deltaY) * 0.15, -1.4, 1.4);
          ptrState.zoom = clamp(ptrState.zoom * Math.exp(-e.deltaY * 0.001), 0.55, 2.2);
          ptrState.lastAt = performance.now();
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
            toast(`Форма «Пульсара»: ${PULSAR_SHAPE_NAMES[nextIdx]}`, "info");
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
          ptrState.lastAt = performance.now();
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
    let elapsed = Math.random() * 12;
    let fpsSum = 0;
    let fpsFrames = 0;
    let goodStreak = 0;
    let staticRendered = false;

    const shouldSleep = () =>
      latestRef.current.paused ||
      document.visibilityState === "hidden" ||
      !inViewport ||
      (variant !== "stage" && activeStageCount > 0);

    const tick = (now: number) => {
      if (shouldSleep()) {
        rafId = 0;
        lastRenderTs = now;
        return;
      }
      rafId = requestAnimationFrame(tick);

      const { reduceMotion, reactivity: sens, pulsarShape: pShape, demoPulse: demo } = latestRef.current;
      const idleSec = (now - ptrState.lastAt) / 1000;

      // Умный пейсинг кадров:
      // - Stage (полный экран): честные 60+ FPS
      // - Shell (подложка под интерфейсом): 60 FPS во время смены цвета/станции или движения мыши, 36 FPS в спокойном фоне
      // - Preview (миниатюра в настройках): 30 FPS
      const minFrameMs =
        variant === "preview"
          ? 32
          : variant === "shell" && !smoothPal.transitioning && idleSec > 1.8
            ? 26
            : 0;

      const sinceLastMs = now - lastRenderTs;
      if (minFrameMs > 0 && sinceLastMs < minFrameMs) return;

      const rawDt = Math.min(0.08, Math.max(0.0005, sinceLastMs / 1000));
      lastRenderTs = now;

      // При включённом «Меньше анимаций» плавно доводим палитру до целевой без постоянного рендера
      const dt = reduceMotion ? rawDt * 0.15 : rawDt;
      elapsed += dt;

      const palState = smoothPal.update(rawDt);

      if (reduceMotion && staticRendered && !smoothPal.transitioning) {
        return;
      }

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

      const audio = sampler.sample(dt, elapsed, sens, demo);

      engine.render(dt, elapsed, audio, inputFrame, palState, {
        quality,
        variant,
        pulsarShape: pShape,
      });
      staticRendered = true;

      // Автоматическая адаптация качества только при несдерживаемом 60 FPS рендере (Stage / активный Shell)
      if (minFrameMs === 0 && variant !== "preview" && !reduceMotion) {
        fpsSum += rawDt;
        fpsFrames++;
        if (fpsSum >= 1.2) {
          const fps = fpsFrames / fpsSum;
          fpsSum = 0;
          fpsFrames = 0;
          if (fps < 44 && quality > 0.45) {
            quality = Math.max(0.45, quality - 0.16);
            engine.setQuality?.(quality);
            updateSize();
            goodStreak = 0;
          } else if (fps > 57 && quality < 1) {
            if (++goodStreak >= 5) {
              quality = Math.min(1, quality + 0.1);
              engine.setQuality?.(quality);
              updateSize();
              goodStreak = 0;
            }
          } else {
            goodStreak = 0;
          }
        }
      }
    };

    scheduleIfActive = () => {
      if (rafId === 0 && !shouldSleep()) {
        lastRenderTs = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };
    wakeLoopRef.current = scheduleIfActive;
    document.addEventListener("visibilitychange", scheduleIfActive, { signal: ctrl.signal });
    if (variant !== "stage") stageOverlayListeners.add(scheduleIfActive);

    scheduleIfActive();

    return () => {
      wakeLoopRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      stageOverlayListeners.delete(scheduleIfActive);
      ctrl.abort();
      ro?.disconnect();
      io?.disconnect();
      engine.dispose();
    };
  }, [scene, variant, interactiveContainerRef]);

  return (
    <div
      ref={wrapRef}
      aria-hidden="true"
      className={cn("pointer-events-none select-none overflow-hidden", paused && "invisible", className)}
      style={{ contain: "strict", transform: "translateZ(0)" }}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
