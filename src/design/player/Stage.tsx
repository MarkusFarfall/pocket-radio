import { isMotionReduced } from "../../lib/deleteMotion";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AudioLines, BookmarkPlus, Check, ChevronDown, Copy, Ellipsis, ExternalLink, Eye, EyeOff, FileText, Gauge, Heart, ListPlus, ListStart, Maximize2, Minimize2, Moon, Pencil, QrCode, Radio, RotateCcw, RotateCw,
  Shuffle, SkipBack, SkipForward, SlidersHorizontal, Sparkles, Trash2, Volume1, Volume2, VolumeX, Plus, TriangleAlert, X, Search } from "lucide-react";
import { player } from "../../lib/player";
import { resilience } from "../../lib/resilience";
import type { RecognizedTrackPayload } from "../../../api/recognize";
import type { RecognizeProgress } from "../../lib/trackRecognizer";
import { cn } from "../../utils/cn";
import type { Station } from "../types";
import type { PlayerActions, PlayerSnapshot } from "../contracts";
import { useHardwareVolumeOnly } from "../../lib/deviceVolume";
import {
  DYNAMIC_BG_PALETTES,
  DYNAMIC_BG_SCENES,
  type DynamicBgQuality,
  type PulsarShapeMode,
  setAppearance,
  useAppearance,
  useDynamicPalette,
} from "../theme";
import { Cover } from "../ui/Cover";
import { DynamicBackground, useDynamicBgStatus } from "../ui/DynamicBackground";
import { toast } from "../ui/Modal";
import { Eq, Segmented, Slider, Toggle } from "../ui/primitives";
import { fmtClock, kindChipBitrate, kindChipLabel, plural } from "../util";
import { useOverlayStep } from "../../lib/appHistory";
import { artistOfMeta } from "../../lib/text";
import { safeStorage } from "../../lib/safeStorage";
import { INTERACTIVE_SELECTOR, useOverlayFocus, useOverlayLock } from "../ui/overlayKernel";
import { LiveBadge, PlayPause, Ribbon, Waveform, useNow } from "./bits";

function StageQualityRow({ quality }: { quality: DynamicBgQuality }) {
  const status = useDynamicBgStatus();
  const label =
    status.state === "frozen"
      ? "0% GPU"
      : quality === "auto"
        ? `Авто: ${status.tierLabel} · ${status.fps} FPS`
        : `${status.tierLabel} · ${status.fps} FPS`;
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="eyebrow">Качество</span>
        <span className="text-[0.65rem] font-semibold text-muted tnum">{label}</span>
      </div>
      <div className="grid grid-cols-4 gap-1">
        {(
          [
            ["auto", "Авто"],
            ["high", "Высок."],
            ["medium", "Средн."],
            ["low", "Эко"],
          ] as [DynamicBgQuality, string][]
        ).map(([id, text]) => (
          <button
            type="button"
            key={id}
            onClick={() => setAppearance({ dynamicBgQuality: id })}
            className={cn("chip justify-center !h-7 !px-1.5 !text-[0.7rem]", quality === id && "is-on")}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

export interface StageProps {
  open: boolean;
  /** границы острова — из них вырастает сцена */
  origin: DOMRect | null;
  p: PlayerSnapshot;
  a: PlayerActions;
  onClose: () => void;
  onEdit: (s: Station) => void;
  onMenu: (s: Station) => void;
  onQr: (s: Station) => void;
  onEqualizer: () => void;
  onAddToPlaylist: (s: Station) => void;
  onSaveTrack: (track?: { title: string; artist?: string; logo?: string }) => void;
  onAddToCatalog: (s: Station) => void;
  onPlayStation: (s: Station) => void;
  onGoSource?: () => void;
  /** Найти исполнителя играющего трека в ленте («Найти»). */
  onSearchArtist?: (q: string) => void;
  /** Похожие станции из каталога: жанр/город/страна/теги (вкладка «Похожие»). */
  similar?: Station[];
}

function copyToClipboard(text: string, okMsg: string) {
  navigator.clipboard
    .writeText(text)
    .then(() => toast(okMsg, "ok"))
    .catch(() => toast("Не удалось скопировать", "error"));
}

/**
 * «Сцена» — полноэкранный плеер. Цвет фона = оттенок станции (меняется плавно при переключении).
 * Обложка с кольцами / дрейфом, большая живая лента вместо перемотки, крупные кнопки,
 * справа (на телефоне — ниже) панель «Далее / Об источнике / История».
 */
export function Stage(props: StageProps) {
  const { open, p, a, onClose } = props;
  const ap = useAppearance();
  const dynPalette = useDynamicPalette();
  const hardwareVolumeOnly = useHardwareVolumeOnly();
  const root = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [present, setPresent] = useState(open);
  const [bgReady, setBgReady] = useState(false);
  const [zen, setZen] = useState(false);
  const [vizMenuOpen, setVizMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const ran = useRef(false);
  const [dy, setDy] = useState(0);
  const dyRef = useRef(0);
  const drag = useRef<{ startY: number; pointerId: number; captured: boolean } | null>(null);
  const lastStation = useRef(p.station);
  if (p.station) lastStation.current = p.station;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useOverlayStep(open, () => closeRef.current(), { overlay: false });
  useOverlayLock(open);
  useOverlayFocus(root, open && present);

  if (open && !present) setPresent(true);

  // Откладываем тяжёлую инициализацию второго WebGL-контекста до окончания 220ms анимации открытия;
  // сбрасываем только после полного закрытия (!present), чтобы фон не моргал во время анимации закрытия.
  useEffect(() => {
    if (!present) {
      setBgReady(false);
      return;
    }
    if (!open) return;
    const delay = isMotionReduced() ? 0 : 230;
    const t = window.setTimeout(() => setBgReady(true), delay);
    return () => clearTimeout(t);
  }, [open, present]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    let fallbackTimer = 0;
    let cancelled = false;
    let closeAnim: Animation | null = null;

    if (open && present && !ran.current) {
      ran.current = true;
      dyRef.current = 0;
      setDy(0);
      el.getAnimations().forEach((anim) => anim.cancel());
      inner.current?.getAnimations().forEach((anim) => anim.cancel());
      const reduced = isMotionReduced(); // аудит v2 A11Y-17: общая логика auto/off/on
      if (!reduced) {
        el.animate(
          [
            { opacity: 0, transform: "translate3d(0, 28px, 0) scale(0.985)" },
            { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
          ],
          {
            duration: 220,
            easing: "cubic-bezier(.2,.9,.2,1)",
          }
        );
      }
    } else if (!open && present) {
      ran.current = false;
      el.getAnimations().forEach((anim) => anim.cancel());
      inner.current?.getAnimations().forEach((anim) => anim.cancel());
      const reduced = isMotionReduced(); // аудит v2 A11Y-17: общая логика auto/off/on
      if (reduced) {
        dyRef.current = 0;
        setPresent(false);
        setDy(0);
      } else {
        const an = el.animate(
          [
            { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
            { opacity: 0, transform: "translate3d(0, 24px, 0) scale(0.985)" },
          ],
          {
            duration: 170,
            easing: "cubic-bezier(.4,0,.2,1)",
            fill: "forwards",
          }
        );
        closeAnim = an;
        const finish = () => {
          if (cancelled) return;
          cancelled = true;
          clearTimeout(fallbackTimer);
          dyRef.current = 0;
          setPresent(false);
          setDy(0);
        };
        an.onfinish = finish;
        fallbackTimer = window.setTimeout(finish, 200);
      }
    }
    return () => {
      cancelled = true;
      clearTimeout(fallbackTimer);
      if (closeAnim) closeAnim.onfinish = null;
    };
  }, [open, present]);

  const keyStateRef = useRef({
    a,
    volume: p.volume,
    isLive: p.isLive,
    vizMenuOpen,
    zen,
    dynamicBg: ap.dynamicBg,
    hardwareVolumeOnly,
  });
  keyStateRef.current = {
    a,
    volume: p.volume,
    isLive: p.isLive,
    vizMenuOpen,
    zen,
    dynamicBg: ap.dynamicBg,
    hardwareVolumeOnly,
  };

  useEffect(() => {
    if (!open) {
      setZen(false);
      setVizMenuOpen(false);
      if (document.fullscreenElement && document.fullscreenElement === root.current) {
        void document.exitFullscreen?.().catch(() => undefined);
      }
      return;
    }
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (document.querySelector('[role="dialog"]:not([data-closing="true"]):not(.stage)')) return;
      const st = keyStateRef.current;
      if (e.key === "Escape") {
        if (st.vizMenuOpen) {
          setVizMenuOpen(false);
          return;
        }
        if (st.zen) {
          setZen(false);
          return;
        }
        closeRef.current();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === "Space" && !target?.closest("button, a, [role='button']")) {
        e.preventDefault();
        st.a.toggle();
      } else if (e.code === "KeyP") {
        e.preventDefault();
        closeRef.current();
      } else if (e.code === "KeyM" && !st.hardwareVolumeOnly) {
        e.preventDefault();
        st.a.toggleMute();
      } else if (e.code === "KeyF") {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.code === "KeyH" && st.dynamicBg) {
        e.preventDefault();
        setZen((z) => !z);
      } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !target?.closest("[role='slider']")) {
        e.preventDefault();
        if (!st.isLive) st.a.seekBy(e.key === "ArrowRight" ? 30 : -15);
        else if (e.key === "ArrowRight") st.a.next();
        else st.a.prev();
      } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !st.hardwareVolumeOnly && !target?.closest("[role='slider']")) {
        // Аудит v2 A11Y-02: громкость сцены доступна с клавиатуры
        e.preventDefault();
        const step = e.shiftKey ? 0.1 : 0.05;
        const next = Math.min(1, Math.max(0, Number((st.volume + (e.key === "ArrowUp" ? step : -step)).toFixed(2))));
        st.a.setVolume(next);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggleFullscreen = () => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void>;
    };
    const el = (root.current ?? document.documentElement) as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    };
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      const exit = doc.exitFullscreen?.bind(doc) ?? doc.webkitExitFullscreen?.bind(doc);
      if (exit) void Promise.resolve(exit()).catch(() => undefined);
    } else {
      const req = el.requestFullscreen?.bind(el) ?? el.webkitRequestFullscreen?.bind(el);
      if (req) {
        void Promise.resolve(req()).catch(() => toast("Полноэкранный режим недоступен в этом окне", "info"));
      } else {
        toast("Полноэкранный режим не поддерживается браузером", "info");
      }
    }
  };

  const s = p.station ?? lastStation.current;
  if (!present || !s) return null;

  const isSynthetic = s.id.startsWith("pli:") || s.id.startsWith("ambient:");
  const isAmbient = s.id.startsWith("ambient:");
  const canEdit = !p.preview && !isSynthetic;

  const onDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if ((root.current?.scrollTop ?? 0) > 2) return;
    if ((e.target as HTMLElement | null)?.closest(INTERACTIVE_SELECTOR)) return;
    drag.current = { startY: e.clientY, pointerId: e.pointerId, captured: false };
  };

  const onMove = (e: React.PointerEvent<HTMLElement>) => {
    const cur = drag.current;
    if (!cur || cur.pointerId !== e.pointerId) return;
    const delta = e.clientY - cur.startY;
    if (!cur.captured) {
      if (delta <= 8) return;
      cur.captured = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
    const nextDy = Math.max(0, delta);
    dyRef.current = nextDy;
    setDy(nextDy);
  };

  const onUp = (e: React.PointerEvent<HTMLElement>) => {
    const cur = drag.current;
    if (!cur || cur.pointerId !== e.pointerId) return;
    drag.current = null;
    if (cur.captured) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      if (dyRef.current > 120) onClose();
      else {
        dyRef.current = 0;
        setDy(0);
      }
    } else {
      dyRef.current = 0;
      setDy(0);
    }
  };

  const playing = p.status === "playing";
  const loading = p.status === "loading";
  const error = p.status === "error";
  const hasTrack = !!p.meta?.title;
  const title = hasTrack ? p.meta!.title! : s.name;
  const artist = hasTrack ? p.meta!.artist || "" : p.isLive ? "Прямой эфир" : s.genre;
  const stationMeta = [s.name, s.city].filter(Boolean).join(" · ");
  const compactSub = hasTrack ? [p.meta?.artist, s.name].filter(Boolean).join(" · ") : artist;
  // настоящий исполнитель для поиска: отдельное поле или «Исполнитель — Трек»
  const artistQuery = artistOfMeta(p.meta);
  const stageDynActive = ap.dynamicBg;

  const stageStyle: React.CSSProperties = {
    ...(stageDynActive ? ({ ["--dyn-stage-bg" as string]: dynPalette.bg } as React.CSSProperties) : {}),
    ...(dy
      ? { transform: `translateY(${dy}px) scale(${1 - dy / 2400})`, borderRadius: 28, transition: "none" }
      : { transition: "transform .4s var(--ease), background-color .55s ease, color .45s ease" }),
  };

  return createPortal(
    <div
      ref={root}
      tabIndex={-1}
      aria-hidden={!open}
      role={open ? "dialog" : undefined}
      aria-modal={open ? true : undefined}
      aria-label={open ? `${s.name} — полноэкранный плеер` : undefined}
      data-dynbg={stageDynActive ? "on" : "off"}
      data-dynbg-light={stageDynActive && dynPalette.isLight ? "true" : "false"}
      className={cn("stage fixed inset-0 z-[70] overflow-y-auto overflow-x-hidden", !open && "pointer-events-none")}
      style={stageStyle}
      onScroll={(e) => {
        const next = e.currentTarget.scrollTop > 12;
        setScrolled((prev) => (prev === next ? prev : next));
      }}
    >
      {stageDynActive ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-0"
            style={{
              background: `radial-gradient(85vmax 70vmax at 30% 25%, ${dynPalette.primary}40, transparent 60%), radial-gradient(80vmax 65vmax at 75% 75%, ${dynPalette.secondary}35, transparent 65%), ${dynPalette.bg}`,
            }}
          />
          {bgReady && (
            <DynamicBackground
              variant="stage"
              paused={!present}
              interactiveContainerRef={root}
              className="fixed inset-0 z-0 animate-in fade-in duration-300"
            />
          )}
          <div
            aria-hidden="true"
            className={cn(
              "pointer-events-none fixed inset-0 z-[1] transition-opacity duration-500",
              zen ? "opacity-5" : dynPalette.isLight ? "opacity-25" : "opacity-30"
            )}
            style={{
              background: dynPalette.isLight
                ? "radial-gradient(85vmax 70vmax at 50% 45%, rgba(255,255,255,0.45), rgba(240,244,252,0.72))"
                : "radial-gradient(85vmax 70vmax at 50% 45%, rgba(6,8,16,0.22), rgba(4,5,12,0.68))",
            }}
          />
        </>
      ) : (
        <div className="stage-glow pointer-events-none fixed inset-0" />
      )}

      <div ref={inner} className="relative z-10 mx-auto flex min-h-full max-w-[1240px] flex-col px-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] lg:px-10">
        {/* верхняя панель (за свободное место тянем вниз, чтобы закрыть) */}
        <header
          className={cn(
            "sticky top-0 z-20 -mx-5 flex select-none touch-none items-center gap-1 px-5 pb-2 pt-[calc(env(safe-area-inset-top)+0.75rem)] transition-[background-color,backdrop-filter,box-shadow] duration-200 lg:-mx-10 lg:px-10 lg:pt-6",
            scrolled && "rounded-b-3xl bg-[color-mix(in_oklab,var(--st-bg)_68%,transparent)] shadow-[0_10px_28px_-14px_rgba(0,0,0,0.45)] backdrop-blur-xl"
          )}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <button
            type="button"
            className="stage-btn relative z-10"
            onClick={() => {
              if (isFullscreen) {
                toggleFullscreen();
              }
              onClose();
            }}
            aria-label="Свернуть плеер"
            title="Свернуть плеер (Esc)"
          >
            <ChevronDown size={26} />
          </button>
          <div className={cn("min-w-0 flex-1 px-2 text-center transition-opacity duration-300", zen && stageDynActive && "opacity-0 pointer-events-none")}>
            {props.onGoSource ? (
              <button
                type="button"
                onClick={props.onGoSource}
                className="mx-auto inline-flex max-w-full flex-col items-center rounded-xl px-3 py-0.5 transition hover:bg-current/10 active:scale-[0.98]"
                title="Перейти к источнику"
              >
                <span className="eyebrow whitespace-nowrap !text-current opacity-75">Сейчас играет</span>
                <span className="max-w-full truncate text-[0.85rem] font-semibold">{s.name}</span>
              </button>
            ) : (
              <>
                <div className="eyebrow whitespace-nowrap !text-current opacity-75">Сейчас играет</div>
                <div className="truncate text-[0.85rem] font-semibold">{s.name}</div>
              </>
            )}
          </div>

          {/* Быстрое управление динамическим фоном прямо из полноэкранного плеера */}
          <div className="relative z-20" data-dynbg-ui="true" onPointerDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              className={cn("stage-btn", stageDynActive && "is-on")}
              onClick={() => setVizMenuOpen((v) => !v)}
              aria-label="Динамический фон"
              aria-expanded={vizMenuOpen}
              title="Динамический фон и палитры"
            >
              <Sparkles size={19} />
            </button>
            {vizMenuOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setVizMenuOpen(false)} />
                <div
                  role="dialog"
                  aria-label="Настройки динамического фона"
                  className="absolute right-0 top-[calc(100%+0.5rem)] z-20 max-h-[75dvh] w-[min(21rem,calc(100vw-2rem))] overflow-y-auto rounded-3xl border border-line bg-surface/95 p-4 text-ink shadow-[0_24px_60px_-16px_rgb(0_0_0/0.55)] backdrop-blur-md max-lg:fixed max-lg:inset-x-3 max-lg:bottom-[calc(0.75rem+env(safe-area-inset-bottom))] max-lg:top-auto max-lg:max-h-[68dvh] max-lg:w-auto max-lg:transform-none"
                  style={{ animation: "pop-in .18s var(--ease-out) both", transformOrigin: "top right" }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-bold">Динамический фон</div>
                      <div className="text-[0.7rem] text-muted">Реагирует на звук, касания и тему</div>
                    </div>
                    <Toggle
                      checked={ap.dynamicBg}
                      onChange={(v) => {
                        if (!v) setZen(false);
                        setAppearance({ dynamicBg: v });
                      }}
                      label="Динамический фон"
                    />
                  </div>

                  {ap.dynamicBg && (
                    <div className="mt-3.5 space-y-3 border-t border-line pt-3">
                      <div>
                        <div className="eyebrow mb-1.5">Сцена</div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {DYNAMIC_BG_SCENES.map((sc) => (
                            <button
                              type="button"
                              key={sc.id}
                              onClick={() => setAppearance({ dynamicBgScene: sc.id })}
                              className={cn(
                                "rounded-xl border px-2.5 py-2 text-left transition active:scale-95",
                                ap.dynamicBgScene === sc.id
                                  ? "border-ink bg-tint-soft font-bold"
                                  : "border-line hover:bg-surface-2"
                              )}
                            >
                              <div className="truncate text-xs font-bold">{sc.name}</div>
                              <div className="truncate text-[0.65rem] text-muted">{sc.badge}</div>
                            </button>
                          ))}
                        </div>
                      </div>

                      {ap.dynamicBgScene === "pulsar" && (
                        <div>
                          <div className="eyebrow mb-1.5">Форма облака</div>
                          <div className="grid grid-cols-4 gap-1">
                            {(
                              [
                                ["auto", "Авто"],
                                ["sphere", "Сфера"],
                                ["galaxy", "Галактика"],
                                ["torus", "Тор-узел"],
                              ] as [PulsarShapeMode, string][]
                            ).map(([id, label]) => (
                              <button
                                type="button"
                                key={id}
                                onClick={() => setAppearance({ dynamicBgPulsarShape: id })}
                                className={cn("chip justify-center !h-7 !px-1.5 !text-[0.7rem]", ap.dynamicBgPulsarShape === id && "is-on")}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div>
                        <div className="eyebrow mb-1.5">Палитра и тема</div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setAppearance({ dynamicBgPalette: "station" })}
                            className={cn("chip !h-7 !px-2.5 !text-xs", ap.dynamicBgPalette === "station" && "is-on")}
                          >
                            По станции
                          </button>
                          {DYNAMIC_BG_PALETTES.map((pal) => (
                            <button
                              type="button"
                              key={pal.id}
                              onClick={() => setAppearance({ dynamicBgPalette: pal.id })}
                              title={`${pal.name} (${pal.hint})`}
                              aria-label={pal.name}
                              aria-pressed={ap.dynamicBgPalette === pal.id}
                              className={cn(
                                "grid h-7 w-7 place-items-center rounded-full ring-2 ring-offset-2 ring-offset-surface transition hover:scale-110 active:scale-95",
                                ap.dynamicBgPalette === pal.id ? "ring-ink" : "ring-transparent"
                              )}
                              style={{
                                background: `linear-gradient(135deg, ${pal.bg} 25%, ${pal.primary} 62%, ${pal.secondary})`,
                              }}
                            >
                              {ap.dynamicBgPalette === pal.id && (
                                <Check size={13} strokeWidth={3} className={pal.isLight ? "text-slate-900" : "text-white"} />
                              )}
                            </button>
                          ))}
                        </div>
                      </div>

                      <StageQualityRow quality={ap.dynamicBgQuality} />
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          {stageDynActive && (
            <button
              type="button"
              className={cn("stage-btn relative z-10", zen && "is-on")}
              onClick={() => setZen((z) => !z)}
              aria-label={zen ? "Вернуть интерфейс плеера" : "Режим погружения"}
              title={zen ? "Показать элементы плеера (H)" : "Режим погружения — только живой фон и музыка (H)"}
            >
              {zen ? <EyeOff size={19} /> : <Eye size={19} />}
            </button>
          )}

          <button
            type="button"
            className={cn("stage-btn relative z-10 hidden sm:grid", isFullscreen && "is-on")}
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? "Выйти из полного экрана" : "Во весь экран"}
            title={isFullscreen ? "Выйти из полного экрана (F)" : "Развернуть на весь экран (F)"}
          >
            {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>

          {canEdit && !zen && (
            <button type="button" className="stage-btn relative z-10" onClick={() => props.onEdit(s)} aria-label="Редактировать" title="Редактировать">
              <Pencil size={19} />
            </button>
          )}
          {!zen && (
            <button type="button" className="stage-btn relative z-10" onClick={() => props.onMenu(s)} aria-label="Действия" title="Действия">
              <Ellipsis size={22} />
            </button>
          )}
        </header>

        {zen && stageDynActive ? (
          <div className="flex flex-1 flex-col justify-end pb-2 pt-6" data-dynbg-ui="false">
            <div className="pointer-events-none mb-auto text-center text-xs font-semibold opacity-55">
              {ap.dynamicBgScene === "pulsar"
                ? "Касание — ударная волна · Удержание — притяжение · Двойной клик — смена формы"
                : ap.dynamicBgScene === "terrain"
                  ? "Курсор — вираж камеры · Касание — волна по рельефу · Удержание — гиперскорость · Двойной клик — ракурс"
                  : ap.dynamicBgScene === "vinyl"
                    ? "Курсор — смещение резонанса · Касание — акустическая волна · Колесо / двойной клик — симметрия"
                    : "Движение курсора и касания преломляют потоки авроры"}
            </div>
            <div
              data-dynbg-ui="true"
              className="mx-auto flex w-full max-w-xl items-center gap-3 rounded-[26px] border border-current/15 bg-current/[0.08] p-3 pl-3.5 backdrop-blur-md"
              style={{ animation: "rise .22s var(--ease-out) both" }}
            >
              <Cover s={s} size={48} radius={24} playing={playing} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-sm font-bold">{title}</div>
                <div className="truncate text-xs opacity-70">{compactSub}</div>
              </div>
              <button type="button" className="stage-btn !h-10 !w-10 shrink-0" onClick={a.prev} aria-label="Предыдущая">
                <SkipBack size={19} fill="currentColor" strokeWidth={2} />
              </button>
              <button
                type="button"
                className="stage-play relative h-12 w-12 shrink-0"
                onClick={error ? a.retry : a.toggle}
                aria-label={playing ? "Пауза" : "Играть"}
              >
                <PlayPause playing={playing || loading} size={22} />
              </button>
              <button type="button" className="stage-btn !h-10 !w-10 shrink-0" onClick={a.next} aria-label="Следующая">
                <SkipForward size={19} fill="currentColor" strokeWidth={2} />
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex min-h-[calc(100dvh-5.25rem)] flex-1 flex-col justify-between gap-3 pb-2 pt-0.5 sm:gap-4 lg:grid lg:min-h-0 lg:grid-cols-2 lg:items-center lg:gap-16 lg:pb-4 lg:pt-0">
              {/* обложка с живой физикой play/pause и мягким свечением */}
              <div className="stage-in my-auto flex justify-center lg:my-0 lg:justify-end">
                <div className="w-[min(62vw,25dvh)] sm:w-[min(58vw,29dvh)] lg:w-[min(100%,58dvh)]" style={{ ["--i" as string]: 0 }}>
                  <div
                    className={cn(
                      "relative transition-transform duration-500 motion-reduce:transition-none",
                      playing ? "scale-100" : "scale-[0.93] opacity-90"
                    )}
                    style={{ transitionTimingFunction: "var(--ease-out)" }}
                  >
                    <div
                      aria-hidden
                      className={cn(
                        "pointer-events-none absolute -inset-4 -z-10 rounded-[36px] opacity-0 blur-2xl transition-opacity duration-700",
                        playing && "opacity-45"
                      )}
                      style={{
                        background:
                          "radial-gradient(circle, oklch(0.68 0.18 var(--tint-h) / 0.65), transparent 72%)",
                      }}
                    />
                    <div className="overflow-hidden rounded-[22px] shadow-[0_24px_56px_-18px_rgba(0,0,0,0.58)] ring-1 ring-current/15 lg:rounded-[28px]">
                      <Cover
                        s={s}
                        size="fill"
                        radius={0}
                        motion
                        glass
                        playing={playing}
                        className="transition-transform duration-700"
                      />
                    </div>
                    {p.fromCache && <span className="absolute left-2.5 top-2.5 z-10 rounded-full bg-black/60 px-2.5 py-0.5 text-[0.62rem] font-bold uppercase tracking-wider text-white backdrop-blur">из кэша</span>}
                  </div>
                </div>
              </div>

              {/* информация и управление */}
              <div
                className={cn(
                  "stage-in flex min-w-0 flex-col gap-2.5 sm:gap-3.5 lg:gap-6",
                  stageDynActive && "rounded-[26px] p-3 sm:p-4 lg:rounded-[28px] lg:border lg:border-current/10 lg:bg-current/[0.06] lg:p-5"
                )}
                style={
                  stageDynActive && !dynPalette.isLight
                    ? { textShadow: "0 2px 14px rgba(0, 0, 0, 0.65)" }
                    : undefined
                }
              >
                {p.preview && (
                  <div className="flex items-center gap-3 rounded-2xl bg-current/[0.08] p-2.5 pl-3.5 backdrop-blur-md" style={{ ["--i" as string]: 1 }}>
                    <div className="min-w-0 flex-1 text-xs sm:text-sm"><b className="font-bold">Предпросмотр.</b> <span className="opacity-70">Станции нет в каталоге.</span></div>
                    <button type="button" className="btn btn-sm shrink-0 bg-[var(--st-fg)] text-[var(--st-bg)]" onClick={() => props.onAddToCatalog(s)}><Plus size={15} /> В каталог</button>
                  </div>
                )}

            <div style={{ ["--i" as string]: 1 }}>
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[0.68rem] font-semibold opacity-80 lg:mb-3 lg:gap-2 lg:text-[0.72rem]">
                {error ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-current/10 px-2 py-[2px] text-[0.6rem] font-extrabold uppercase tracking-[0.12em]"><TriangleAlert size={11} /> Нет соединения</span>
                ) : p.isLive ? <LiveBadge /> : <span className="rounded-full bg-current/10 px-2 py-[2px] text-[0.6rem] font-extrabold uppercase tracking-[0.12em]">Выпуск</span>}
                {/* «Запись эфира» — только после ручного отмота (аудит №23); у живого края чипа нет */}
                {p.isLive && p.delay && (p.delay.detached ?? !p.delay.atLiveEdge) && (
                  <span
                    className="rounded-full bg-current/12 px-2 py-[2px] text-[0.6rem] font-extrabold uppercase tracking-[0.08em] tnum"
                    title={`Вы слушаете эфир с отставанием −${Math.round(p.delay.behind)} с (буфер «Машины времени»)`}
                  >
                    Запись · −{Math.round(p.delay.behind)} с
                  </span>
                )}
                {!error && <span className="rounded-full bg-current/10 px-2 py-[2px] uppercase tracking-wider">{kindChipLabel(s)}{kindChipBitrate(s)}</span>}
                {p.equalizerOn && <span className="inline-flex items-center gap-1 rounded-full bg-current/10 px-2 py-[2px] uppercase tracking-wider"><SlidersHorizontal size={11} /> EQ</span>}
                {p.meta?.title && (
                  <button
                    type="button"
                    onClick={() => props.onSaveTrack({ title: p.meta!.title!, artist: p.meta!.artist })}
                    className="inline-flex items-center gap-1 rounded-full bg-current/14 px-2.5 py-[2px] uppercase tracking-wider transition hover:bg-current/22"
                    title="Запомнить текущий трек"
                  >
                    <BookmarkPlus size={12} /> В треки
                  </button>
                )}
              </div>
              <h1 key={title} className="line-clamp-2 font-display text-[1.32rem] font-bold leading-[1.14] tracking-[-0.03em] sm:text-[1.55rem] lg:line-clamp-3 lg:text-[2.7rem]" style={{ animation: "rise .5s var(--ease) both" }}>{title}</h1>
              {(error || artist) && (
                <p className="mt-1 truncate text-[0.94rem] font-medium opacity-75 sm:text-base lg:mt-2 lg:text-lg">{error ? <span className="inline-flex items-center gap-1.5"><TriangleAlert size={16} /> Поток не отвечает</span> : artist}</p>
              )}
              {((!error && hasTrack) || (artistQuery && props.onSearchArtist)) && (
                <div className="mt-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar lg:mt-3 lg:flex-wrap lg:gap-2">
                  {!error && hasTrack && (
                    props.onGoSource ? (
                      <button
                        type="button"
                        onClick={props.onGoSource}
                        className="inline-flex max-w-[65%] shrink-0 items-center gap-1.5 rounded-full bg-current/[0.08] px-2.5 py-1 text-[0.75rem] font-semibold opacity-85 transition hover:bg-current/[0.15] hover:opacity-100 lg:max-w-full lg:px-3 lg:py-2 lg:text-[0.82rem]"
                        title="Перейти к станции"
                      >
                        <Radio size={13} className="shrink-0 opacity-85" />
                        <span className="truncate">{stationMeta}</span>
                      </button>
                    ) : (
                      <div className="inline-flex max-w-[65%] shrink-0 items-center gap-1.5 rounded-full bg-current/[0.08] px-2.5 py-1 text-[0.75rem] font-semibold opacity-80 lg:max-w-full lg:px-3 lg:py-2 lg:text-[0.82rem]">
                        <Radio size={13} className="shrink-0 opacity-85" />
                        <span className="truncate">{stationMeta}</span>
                      </div>
                    )
                  )}
                  {artistQuery && props.onSearchArtist && (
                    <button
                      type="button"
                      onClick={() => props.onSearchArtist?.(artistQuery)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-current/20 bg-current/10 px-3 py-1 text-[0.75rem] font-bold opacity-90 transition hover:opacity-100 active:scale-[0.97] lg:px-4 lg:py-2 lg:text-[0.85rem]"
                    >
                      <Search size={13} /> Найти «{artistQuery}»
                    </button>
                  )}
                </div>
              )}
              {/* Аудит №24: при ошибке — явные действия вместо автоперебора станций */}
              {error && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button type="button" className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-[var(--st-fg)] px-4 text-sm font-bold text-[var(--st-bg)] transition active:scale-[0.97]" onClick={a.retry}>
                    <RotateCcw size={15} /> Повторить
                  </button>
                  <button type="button" className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full border border-current/20 bg-current/10 px-4 text-sm font-bold transition hover:bg-current/15 active:scale-[0.97]" onClick={() => void resilience.startFailureAmbient(s)}>
                    <AudioLines size={15} /> Эмбиент
                  </button>
                </div>
              )}
              {/* аудит №102: показываем конкретную причину сбоя */}
              {error && p.error && (
                <p className="mt-1.5 text-xs font-medium opacity-65">
                  {p.error}
                  <span className="sr-only"> Причина: {p.error}</span>
                </p>
              )}
            </div>

            <div style={{ ["--i" as string]: 2 }} className="flex flex-col gap-2">
              {p.isLive ? (
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1"><Ribbon active={playing} loading={loading} height={42} /></div>
                  {!isAmbient && p.delay && p.delay.windowSec >= 1.5 && (
                    <TimeMachineChip
                      delay={p.delay}
                      paused={p.status === "paused"}
                      onSeekBehind={a.seekBehindLive}
                      onJumpToLive={a.jumpToLive}
                    />
                  )}
                  <span className="shrink-0 text-xs font-bold uppercase tracking-widest opacity-75">
                    {error ? "Нет соединения" : loading ? "Связь…" : playing ? null : "Пауза"}
                  </span>
                </div>
              ) : (
                <>
                  <Waveform seed={s.id} position={p.position} duration={p.duration} onSeek={a.seekTo} />
                  {!isAmbient && <VodSpeedControl rate={p.rate} onRate={a.setRate} />}
                </>
              )}
            </div>

            {/* Распознавание эфира (Shazam) нужно только на живом радио, а не на треках/выпусках */}
            {p.isLive && !isAmbient && !error && (
              <div style={{ ["--i" as string]: 2.5 }}>
                <TrackRecognizerCard
                  stationId={s.id}
                  disabled={loading}
                  onSaveTrack={props.onSaveTrack}
                />
              </div>
            )}

            {/* транспорт — всегда в пределах первого экрана на телефоне */}
            <div className="flex items-center justify-around gap-1 py-0.5 lg:justify-start lg:gap-3 lg:py-0" style={{ ["--i" as string]: 3 }}>
              <button type="button" className="stage-btn !h-12 !w-12 lg:!h-14 lg:!w-14" onClick={a.prev} aria-label="Предыдущая"><SkipBack size={23} fill="currentColor" strokeWidth={2.2} /></button>
              {!p.isLive ? (
                <button type="button" className="stage-btn relative !h-12 !w-12 lg:!h-14 lg:!w-14" onClick={() => a.seekBy(-15)} aria-label="Назад на 15 секунд"><RotateCcw size={21} /><span className="absolute text-[0.52rem] font-extrabold">15</span></button>
              ) : p.delay && p.delay.windowSec >= 3 ? (
                <button
                  type="button"
                  className="stage-btn relative !h-12 !w-12 disabled:opacity-35 lg:!h-14 lg:!w-14"
                  onClick={() => a.seekBy(-15)}
                  disabled={p.delay.rewindable < 1}
                  aria-label="Назад на 15 секунд"
                  title="Назад на 15 секунд"
                >
                  <RotateCcw size={21} />
                  <span className="absolute text-[0.52rem] font-extrabold">15</span>
                </button>
              ) : null}
              <button type="button" className="stage-play relative h-[4.4rem] w-[4.4rem] shadow-[0_14px_34px_-10px_rgba(0,0,0,0.5)] ring-1 ring-current/15 lg:h-24 lg:w-24" onClick={error ? a.retry : a.toggle} aria-label={playing ? "Пауза" : "Играть"}>
                {loading && <span className="absolute -inset-1.5 animate-spin rounded-full border-[3px] border-transparent border-t-[var(--st-fg)] opacity-75" />}
                <PlayPause playing={playing || loading} size={32} />
              </button>
              {!p.isLive ? (
                <button type="button" className="stage-btn relative !h-12 !w-12 lg:!h-14 lg:!w-14" onClick={() => a.seekBy(30)} aria-label="Вперёд на 30 секунд"><RotateCw size={21} /><span className="absolute text-[0.52rem] font-extrabold">30</span></button>
              ) : p.delay && p.delay.windowSec >= 3 ? (
                <button
                  type="button"
                  className="stage-btn relative !h-12 !w-12 disabled:opacity-35 lg:!h-14 lg:!w-14"
                  onClick={() => a.seekBy(15)}
                  disabled={p.delay.atLiveEdge}
                  aria-label="Вперёд на 15 секунд"
                  title="Вперёд на 15 секунд"
                >
                  <RotateCw size={21} />
                  <span className="absolute text-[0.52rem] font-extrabold">15</span>
                </button>
              ) : null}
              <button type="button" className="stage-btn !h-12 !w-12 lg:!h-14 lg:!w-14" onClick={a.next} aria-label="Следующая"><SkipForward size={23} fill="currentColor" strokeWidth={2.2} /></button>
            </div>

            {/* вторичные действия — на мобильных единая стеклянная капсула */}
            <div className="grid grid-cols-5 gap-1 rounded-[22px] border border-current/12 bg-current/[0.06] px-1.5 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] lg:max-w-md lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none" style={{ ["--i" as string]: 4 }}>
              <Action icon={Heart} label="Избранное" on={s.favorite} onClick={a.toggleFavorite} fill disabled={isAmbient} />
              <SleepAction sleepAt={p.sleepAt} setSleep={a.setSleep} />
              <Action icon={SlidersHorizontal} label="Эквалайзер" on={p.equalizerOn} onClick={props.onEqualizer} />
              <Action icon={ListPlus} label="В плейлист" onClick={() => props.onAddToPlaylist(s)} disabled={isAmbient} />
              <Action icon={QrCode} label="QR-код" onClick={() => props.onQr(s)} disabled={isAmbient} />
            </div>

            {!hardwareVolumeOnly && (
              <div
                className="flex items-center gap-3 lg:max-w-md"
                style={{ ["--i" as string]: 5 }}
                onWheel={(e) => {
                  e.preventDefault();
                  const base = p.muted ? 0 : p.volume;
                  const step = e.deltaY < 0 ? 0.05 : -0.05;
                  a.setVolume(Math.min(1, Math.max(0, Math.round((base + step) * 100) / 100)));
                }}
              >
                <button type="button" className="stage-btn !h-9 !w-9 shrink-0" onClick={a.toggleMute} aria-label={p.muted || p.volume <= 0 ? "Включить звук" : "Выключить звук"}>
                  {p.muted || p.volume <= 0 ? <VolumeX size={19} /> : p.volume < 0.5 ? <Volume1 size={19} /> : <Volume2 size={19} />}
                </button>
                <Slider stage label="Громкость" value={p.muted ? 0 : Math.round(p.volume * 100)} onChange={(v) => a.setVolume(v / 100)} />
                <span className="w-9 shrink-0 text-right text-xs font-bold opacity-60 tnum">{Math.round((p.muted ? 0 : p.volume) * 100)}</span>
              </div>
            )}
          </div>
        </div>

        <StagePanel {...props} s={s} playing={playing} canEdit={canEdit} isAmbient={isAmbient} dynBg={stageDynActive} />
        </>
        )}
      </div>
    </div>,
    document.body
  );
}

function Action({ icon: I, label, on, onClick, fill, disabled }: { icon: typeof Heart; label: string; on?: boolean; onClick: () => void; fill?: boolean; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} aria-pressed={on} className={cn("group flex min-w-0 flex-col items-center gap-1 rounded-2xl py-1 text-[0.6rem] font-semibold sm:text-[0.68rem] lg:py-1.5", disabled && "pointer-events-none opacity-35")}>
      <span className={cn("stage-btn !h-10 !w-10 lg:!h-11 lg:!w-11", on && "is-on")}><I size={19} fill={on && fill ? "currentColor" : "none"} className={cn(on && fill && "animate-[bounce-in_.5s_var(--spring)]")} /></span>
      <span className="max-w-full truncate whitespace-nowrap opacity-75">{label}</span>
    </button>
  );
}

function SleepAction({ sleepAt, setSleep }: { sleepAt: number | null; setSleep: (m: number | null) => void }) {
  const [open, setOpen] = useState(false);
  const now = useNow(!!sleepAt);
  const left = sleepAt ? Math.max(0, Math.ceil((sleepAt - now) / 1000)) : 0;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);
  return (
    <div className="relative min-w-0">
      <button type="button" onClick={() => setOpen(!open)} aria-pressed={!!sleepAt} aria-expanded={open} aria-haspopup="dialog" className="flex w-full min-w-0 flex-col items-center gap-1 rounded-2xl py-1 text-[0.6rem] font-semibold sm:text-[0.68rem] lg:py-1.5">
        <span className={cn("stage-btn !h-10 !w-10 lg:!h-11 lg:!w-11", sleepAt && "is-on")}><Moon size={19} fill={sleepAt ? "currentColor" : "none"} /></span>
        <span className="tnum max-w-full truncate whitespace-nowrap opacity-75">{sleepAt ? fmtClock(left) : "Сон"}</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="dialog" aria-label="Таймер сна" className="absolute bottom-full left-0 z-40 mb-2 w-60 max-w-[calc(100vw-2rem)] rounded-3xl border border-line bg-surface/95 p-3.5 text-ink shadow-[0_24px_60px_-20px_rgb(0_0_0/0.5)] backdrop-blur-md sm:left-1/2 sm:-translate-x-1/2" style={{ animation: "pop-in .4s var(--spring) both", transformOrigin: "bottom center" }}>
            <div className="eyebrow mb-2.5 px-1">Таймер сна</div>
            <div className="grid grid-cols-3 gap-1.5">
              {[15, 30, 45, 60, 90, 120].map((m) => (
                <button type="button" key={m} className="chip justify-center !px-0" onClick={() => { setSleep(m); setOpen(false); toast(`Остановится через ${m} ${plural(m, "минуту", "минуты", "минут")}`, "ok"); }}>{m} мин</button>
              ))}
            </div>
            {sleepAt && <button type="button" className="btn btn-danger btn-sm mt-2.5 w-full" onClick={() => { setSleep(null); setOpen(false); }}>Выключить · {fmtClock(left)}</button>}
            <p className="mt-2.5 px-1 text-[0.7rem] leading-snug text-muted">Звук плавно затихает последние 20 секунд.</p>
          </div>
        </>
      )}
    </div>
  );
}

const STAGE_PANEL_TAB_KEY = "pr.stagePanelTab";
type StagePanelTab = "queue" | "similar" | "about" | "history";
const STAGE_PANEL_TABS: readonly StagePanelTab[] = ["queue", "similar", "about", "history"];
const QUEUE_PAGE_SIZE = 24;

function readStagePanelTab(): StagePanelTab {
  try {
    const saved = safeStorage.getItem(STAGE_PANEL_TAB_KEY) as StagePanelTab | null;
    if (saved && STAGE_PANEL_TABS.includes(saved)) return saved;
  } catch {
    /* ignore */
  }
  return "queue";
}

function StagePanel({ s, p, playing, canEdit, isAmbient, dynBg, similar, onPlayStation, onSaveTrack, onEdit, onQr, onAddToCatalog, onAddToPlaylist, onGoSource, onSearchArtist }: StageProps & { s: Station; playing: boolean; canEdit: boolean; isAmbient: boolean; dynBg?: boolean }) {
  const [tab, setTabState] = useState<StagePanelTab>(readStagePanelTab);
  const [queueLimit, setQueueLimit] = useState(QUEUE_PAGE_SIZE);
  const [queueQ, setQueueQ] = useState("");
  const similarList = similar ?? [];

  const setTab = (next: StagePanelTab) => {
    setTabState(next);
    try {
      safeStorage.setItem(STAGE_PANEL_TAB_KEY, next);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    setQueueLimit(QUEUE_PAGE_SIZE);
  }, [s.id, queueQ]);

  useEffect(() => {
    if (p.queue.length === 0 && queueQ) setQueueQ("");
  }, [p.queue.length, queueQ]);

  const trimmedQ = queueQ.trim().toLowerCase();
  const filteredQueue = trimmedQ
    ? p.queue.filter((q) => `${q.name} ${q.genre ?? ""} ${q.city ?? ""} ${q.note ?? ""}`.toLowerCase().includes(trimmedQ))
    : p.queue;
  const visibleQueue = filteredQueue.slice(0, queueLimit);
  const remainingQueue = filteredQueue.length - visibleQueue.length;
  const visibleHistory = p.history.slice(0, 40);

  return (
    <section
      data-dynbg-ui="true"
      className={cn(
        "rise mb-2 rounded-[28px] p-4 lg:p-5",
        dynBg ? "border border-current/12 bg-current/[0.085]" : "bg-current/[0.065]"
      )}
      style={{ ["--i" as string]: 6, animationDelay: ".45s" }}
    >
      <Segmented
        ariaLabel="Панель плеера"
        className="mb-3 w-full"
        value={tab}
        onChange={setTab}
        options={[
          { id: "queue", label: p.queue.length ? `Далее · ${p.queue.length}` : "Далее" },
          { id: "similar", label: "Похожие" },
          { id: "about", label: "Об источнике" },
          { id: "history", label: "История" },
        ]}
      />
      {tab === "similar" && (
        <ul className="space-y-1 page-enter" key="sim">
          {similarList.length === 0 && <li className="px-3 py-6 text-center text-sm opacity-65">Похожих станций в каталоге пока нет. Добавьте станции с тем же жанром или из того же города.</li>}
          {similarList.map((q) => (
            <li key={q.id} className="group flex items-center gap-1 rounded-2xl transition hover:bg-current/[0.07]">
              <button type="button" onClick={() => onPlayStation(q)} className="flex min-w-0 flex-1 items-center gap-3 p-2.5 text-left">
                <Cover s={q} size={44} radius={26} />
                <div className="min-w-0 flex-1"><div className="truncate text-[0.92rem] font-semibold">{q.name}</div><div className="truncate text-xs opacity-65">{[q.genre, q.city].filter(Boolean).join(" · ") || "—"}</div></div>
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-current/0 opacity-0 transition group-hover:bg-current/10 group-hover:opacity-100"><PlayPause playing={false} size={14} /></span>
              </button>
              <button
                type="button"
                aria-label={`Включить следующей: ${q.name}`}
                title="Включить следующей"
                onClick={() => {
                  if (player.enqueue(q, true)) toast(`«${q.name}» играет следующей`, "ok");
                }}
                className="mr-1.5 grid h-9 w-9 shrink-0 place-items-center rounded-full text-current/70 transition hover:bg-current/12 hover:text-current active:scale-95"
              >
                <ListStart size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {tab === "queue" && (
        <div key="q" className="space-y-2">
          {(p.sourceLabel || onGoSource || p.queue.length > 0) && (
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="min-w-0 truncate text-xs font-semibold opacity-70">
                {p.sourceLabel || "Очередь"}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {p.queue.length > 1 && (
                  <button
                    type="button"
                    aria-label="Перемешать очередь"
                    title="Перемешать оставшиеся"
                    onClick={() => {
                      player.shuffleRemainingQueue();
                      toast("Очередь перемешана", "ok");
                    }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-current/10 transition hover:bg-current/18 active:scale-95"
                  >
                    <Shuffle size={12} />
                  </button>
                )}
                {p.queue.length > 0 && (
                  <button
                    type="button"
                    aria-label="Очистить очередь"
                    title="Очистить очередь"
                    onClick={() => {
                      const prevQueue = p.queue.map((x) => x.id);
                      player.clearQueue();
                      toast("Очередь очищена", "info", {
                        label: "Вернуть",
                        run: () => player.restoreQueue(prevQueue),
                      });
                    }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-current/10 transition hover:bg-bad/20 hover:text-bad active:scale-95"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
                {onGoSource && (
                  <button
                    type="button"
                    onClick={onGoSource}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-current/10 px-2.5 py-1 text-[0.7rem] font-bold transition hover:bg-current/18 active:scale-95"
                  >
                    <ExternalLink size={12} /> Открыть
                  </button>
                )}
              </div>
            </div>
          )}
          {p.queue.length >= 12 && (
            <div className="relative px-0.5">
              <Search size={14} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 opacity-55" />
              <input
                type="text"
                value={queueQ}
                onChange={(e) => setQueueQ(e.target.value)}
                aria-label="Поиск в очереди"
                placeholder="Найти в очереди…"
                className="h-9 w-full rounded-full border border-current/12 bg-current/[0.06] pl-9 pr-8 text-xs font-medium text-current placeholder:text-current/50 focus:border-current/30 focus:outline-none"
              />
              {queueQ && (
                <button
                  type="button"
                  aria-label="Сбросить поиск в очереди"
                  onClick={() => setQueueQ("")}
                  className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full opacity-65 transition hover:bg-current/15 hover:opacity-100"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          )}
          <ul className="space-y-1">
            <li className="flex items-center gap-3 rounded-2xl bg-current/10 p-2.5">
              <Cover s={s} size={44} radius={26} />
              <div className="min-w-0 flex-1"><div className="truncate text-[0.92rem] font-bold">{s.name}</div><div className="truncate text-xs opacity-65">{[s.genre, s.city].filter(Boolean).join(" · ") || "—"}</div></div>
              <Eq active={playing} className="mr-2" />
            </li>
            {p.queue.length === 0 && <li className="px-3 py-6 text-center text-sm opacity-65">В очереди больше ничего нет. Добавьте станции в избранное или запустите плейлист.</li>}
            {p.queue.length > 0 && trimmedQ && filteredQueue.length === 0 && (
              <li className="px-3 py-5 text-center text-sm opacity-75">
                <div>По запросу в очереди ничего не найдено</div>
                <button type="button" className="btn btn-sm btn-pill mt-2.5 bg-current/12 hover:bg-current/20" onClick={() => setQueueQ("")}>
                  Сбросить
                </button>
              </li>
            )}
            {visibleQueue.map((q, i) => (
              <li key={q.id} className="group flex items-center gap-1 rounded-2xl pr-1 transition hover:bg-current/[0.07]">
                <button type="button" onClick={() => onPlayStation(q)} className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-2.5 text-left">
                  <Cover s={q} size={44} radius={26} />
                  <div className="min-w-0 flex-1"><div className="truncate text-[0.92rem] font-semibold">{q.name}</div><div className="truncate text-xs opacity-65">{[q.genre, q.city].filter(Boolean).join(" · ") || "—"}</div></div>
                </button>
                <div className="flex shrink-0 items-center gap-0.5 opacity-80 sm:opacity-0 sm:transition-opacity sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                  {(i > 0 || trimmedQ.length > 0) && (
                    <button
                      type="button"
                      className="stage-btn !h-8 !w-8"
                      title="Включить следующим"
                      aria-label={`Включить «${q.name}» следующим`}
                      onClick={() => {
                        player.playNextInQueue(q.id);
                        toast("Поставлено следующим", "ok");
                      }}
                    >
                      <ListStart size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="stage-btn !h-8 !w-8 hover:!text-bad"
                    title="Убрать из очереди"
                    aria-label={`Убрать «${q.name}» из очереди`}
                    onClick={() => player.removeFromQueue(q.id)}
                  >
                    <X size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {remainingQueue > 0 && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                className="btn btn-sm btn-pill bg-current/10 hover:bg-current/18"
                onClick={() => setQueueLimit((n) => n + 40)}
              >
                Показать ещё {Math.min(40, remainingQueue)} из {remainingQueue}
              </button>
            </div>
          )}
        </div>
      )}
      {tab === "about" && (
        <div key="a" className="page-enter">
          <dl className="divide-y divide-current/10 text-sm">
            {([["Название", s.name], ["Тип", `${kindChipLabel(s)}${kindChipBitrate(s) ?? ""}`], ["Жанр", s.genre], ["Настроение", s.mood], ["Город", s.city]] as const).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 py-2.5"><dt className="opacity-60">{k}</dt><dd className="min-w-0 truncate text-right font-semibold">{v || "—"}</dd></div>
            ))}
            {!isAmbient && (
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="opacity-60">Адрес</dt>
                <dd className="flex min-w-0 items-center gap-2"><span className="truncate font-mono text-xs">{s.url}</span>
                  <button type="button" className="stage-btn !h-8 !w-8 shrink-0" aria-label="Копировать адрес" onClick={() => copyToClipboard(s.url, "Адрес потока скопирован")}><Copy size={15} /></button></dd>
              </div>
            )}
            {s.note && <div className="py-2.5 text-sm leading-relaxed opacity-80">{s.note}</div>}
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            {(Array.isArray(s.tags) ? s.tags : []).map((t) =>
              onSearchArtist ? (
                <button
                  type="button"
                  key={t}
                  onClick={() => onSearchArtist(t)}
                  className="rounded-full bg-current/10 px-2.5 py-1 text-xs font-semibold transition hover:bg-current/18 active:scale-95"
                  title={`Искать «${t}»`}
                >
                  #{t}
                </button>
              ) : (
                <span key={t} className="rounded-full bg-current/10 px-2.5 py-1 text-xs font-semibold">#{t}</span>
              )
            )}
          </div>
          {!isAmbient && (
            <div className="mt-4 flex gap-2">
              {p.preview ? (
                <button type="button" className="btn btn-sm flex-1 bg-[var(--st-fg)] text-[var(--st-bg)]" onClick={() => onAddToCatalog(s)}><Plus size={15} /> Добавить в каталог</button>
              ) : canEdit ? (
                <button type="button" className="btn btn-sm flex-1 bg-current/10" onClick={() => onEdit(s)}><Pencil size={15} /> Изменить</button>
              ) : (
                <button type="button" className="btn btn-sm flex-1 bg-current/10" onClick={() => onAddToPlaylist(s)}><ListPlus size={15} /> В плейлист</button>
              )}
              <button type="button" className="btn btn-sm bg-current/10" onClick={() => onQr(s)}><QrCode size={15} /> QR</button>
            </div>
          )}
        </div>
      )}
      {tab === "history" && (
        <ul key="h" className="page-enter divide-y divide-current/10">
          {p.history.length === 0 && <li className="px-3 py-6 text-center text-sm opacity-65">Здесь появятся треки, которые вы услышали в эфире.</li>}
          {visibleHistory.map((h, i) => (
            <li key={`${h.ts}-${i}`} className="flex items-center gap-2 py-2.5">
              <span className="w-10 shrink-0 text-xs font-bold opacity-50 tnum">{new Date(h.ts).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })}</span>
              <div className="min-w-0 flex-1"><div className="truncate text-[0.9rem] font-semibold">{h.title}</div>{h.artist && <div className="truncate text-xs opacity-65">{h.artist}</div>}</div>
              {onSearchArtist && (
                <button type="button" className="stage-btn !h-9 !w-9" aria-label="Найти в ленте" title="Найти в ленте" onClick={() => onSearchArtist(h.artist || h.title)}><Search size={15} /></button>
              )}
              <button type="button" className="stage-btn !h-9 !w-9" aria-label="Сохранить трек" title="Сохранить трек" onClick={() => onSaveTrack({ title: h.title, artist: h.artist })}><BookmarkPlus size={17} /></button>
              <button type="button" className="stage-btn !h-9 !w-9" aria-label="Копировать" title="Копировать" onClick={() => copyToClipboard(h.artist ? `${h.artist} — ${h.title}` : h.title, "Скопировано")}><Copy size={16} /></button>
            </li>
          ))}
          <li className="pt-3 text-center text-xs opacity-55"><Check size={12} className="mr-1 inline" /> Только текущая сессия</li>
        </ul>
      )}
    </section>
  );
}

/* =========================== Машина времени прямого эфира =========================== */

/**
 * «Машина времени» — бонус-фича, поэтому занимает ровно одну строку с одной кнопкой:
 * на живом краю кнопка отматывает эфир на 30 с назад; отмотав, той же кнопкой возвращает в эфир.
 */
function TimeMachineChip({
  delay,
  paused,
  onSeekBehind,
  onJumpToLive,
}: {
  delay: NonNullable<PlayerSnapshot["delay"]>;
  paused: boolean;
  onSeekBehind: (behindSec: number) => void;
  onJumpToLive: () => void;
}) {
  const maxWin = Math.max(5, Math.round(delay.windowSec));
  const behind = Math.max(0, Math.round(delay.behind));
  // У края (или после «В эфир») — предлагаем отмотать; отмотано вручную — возвращаем в эфир.
  const atEdge = (delay.detached ?? !delay.atLiveEdge) === false && !paused;

  if (atEdge) {
    return (
      <button
        type="button"
        data-testid="time-machine-bar"
        disabled={delay.rewindable < 1.2}
        onClick={() => onSeekBehind(30)}
        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-current/12 px-2 py-1 text-[0.62rem] font-extrabold uppercase tracking-wider transition hover:bg-current/22 active:scale-95 disabled:opacity-35 tnum"
        title={`Отмотать эфир на 30 секунд назад (буфер ${maxWin} с)`}
      >
        <RotateCcw size={11} />
        −30 с
      </button>
    );
  }
  return (
      <button
        type="button"
        data-testid="jump-to-live-btn"
        onClick={onJumpToLive}
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--st-fg)] px-2 py-1 text-[0.62rem] font-extrabold uppercase tracking-wider text-[var(--st-bg)] transition hover:opacity-90 active:scale-95 tnum"
      title={`Вернуться на край живого эфира (отставание −${behind} с)`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      В эфир
    </button>
  );
}

/* =========================== Скорость выпусков и подкастов =========================== */

const SPEED_STEPS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

function VodSpeedControl({ rate, onRate }: { rate: number; onRate: (r: number) => void }) {
  return (
    <div
      data-testid="podcast-speed-bar"
      className="flex items-center gap-1.5 overflow-x-auto no-scrollbar"
    >
      <span className="inline-flex shrink-0 items-center gap-1 text-[0.68rem] font-bold opacity-60">
        <Gauge size={12} /> Скорость
      </span>
      {SPEED_STEPS.map((step) => {
        const active = Math.abs(rate - step) < 0.03;
        return (
          <button
            key={step}
            type="button"
            data-testid={`speed-${step}`}
            onClick={() => onRate(step)}
            className={cn(
              "shrink-0 rounded-full px-2 py-0.5 text-[0.66rem] font-extrabold transition active:scale-95 tnum",
              active
                ? "bg-[var(--st-fg)] text-[var(--st-bg)] shadow-sm"
                : "bg-current/10 hover:bg-current/18 opacity-75"
            )}
            aria-pressed={active}
          >
            {step}×
          </button>
        );
      })}
    </div>
  );
}

/* =========================== Распознавание трека из эфира =========================== */

function TrackRecognizerCard({
  stationId,
  disabled,
  onSaveTrack,
}: {
  stationId: string;
  disabled?: boolean;
  onSaveTrack: (track?: { title: string; artist?: string; logo?: string }) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<RecognizeProgress | null>(null);
  const [matched, setMatched] = useState<RecognizedTrackPayload | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [savedOnce, setSavedOnce] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setProgress(null);
    setMatched(null);
    setStatusNote(null);
    setLyricsOpen(false);
    setSavedOnce(false);
  }, [stationId]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const handleRun = async () => {
    if (busy) {
      abortRef.current?.abort();
      abortRef.current = null;
      setBusy(false);
      setProgress(null);
      return;
    }
    const ctl = new AbortController();
    abortRef.current = ctl;
    setBusy(true);
    setStatusNote(null);
    setLyricsOpen(false);
    setSavedOnce(false);
    setProgress({ stage: "capturing", pct: 10, label: "Слушаем станцию…" });
    try {
      const res = await player.recognizeTrack(ctl.signal, (p) => setProgress(p));
      if (ctl.signal.aborted) return;
      if (res.status === "matched") {
        setMatched(res.track);
        setStatusNote(null);
      } else if (res.status === "no_matches") {
        setMatched(null);
        setStatusNote("Не удалось узнать композицию (возможно, в эфире речь, джингл или редкий ремикс)");
      } else if (res.status === "silent") {
        setMatched(null);
        setStatusNote("В потоке сейчас тишина — попробуйте через пару секунд");
      } else if (res.status === "error") {
        setMatched(null);
        setStatusNote(res.message);
      }
    } finally {
      if (abortRef.current === ctl) {
        abortRef.current = null;
        setBusy(false);
        setProgress(null);
      }
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="recognize-track-btn"
          disabled={disabled && !busy}
          onClick={() => void handleRun()}
          className={cn(
            "inline-flex items-center gap-2 rounded-2xl border px-3.5 py-2 text-xs font-extrabold transition active:scale-[0.98] disabled:opacity-40",
            busy
              ? "border-current/25 bg-[var(--st-fg)] text-[var(--st-bg)] shadow-md"
              : "border-current/15 bg-current/[0.08] hover:bg-current/[0.14]"
          )}
          title="Акустическое распознавание музыки прямо из потока (без микрофона)"
        >
          <AudioLines size={15} className={cn(busy && "animate-pulse")} />
          <span>{busy ? progress?.label || "Слушаем станцию…" : "Распознать трек"}</span>
          {busy && <X size={13} className="ml-0.5 opacity-75" />}
        </button>

        {statusNote && !busy && (
          <span data-testid="recognize-status-note" className="text-xs font-medium opacity-70">
            {statusNote}
          </span>
        )}
      </div>

      {matched && (
        <div
          data-testid="recognized-track-card"
          className="rounded-2xl border border-current/15 bg-current/[0.08] p-3 backdrop-blur-xl"
          style={{ animation: "rise .35s var(--ease) both" }}
        >
          <div className="flex items-center gap-3">
            {matched.coverUrl ? (
              <img
                src={matched.coverUrl}
                alt=""
                className="h-14 w-14 shrink-0 rounded-xl object-cover shadow-md"
                loading="lazy"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-current/12">
                <AudioLines size={22} />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="mb-0.5 flex items-center gap-1.5">
                <span className="rounded-full bg-current/15 px-2 py-0.5 text-[0.6rem] font-extrabold uppercase tracking-wider">
                  {matched.provider === "shazam" ? "Shazam" : "AudD"}
                </span>
                {(matched.album || matched.year) && (
                  <span className="truncate text-[0.68rem] opacity-65">
                    {[matched.album, matched.year].filter(Boolean).join(" · ")}
                  </span>
                )}
              </div>
              <div className="truncate font-display text-[0.98rem] font-bold leading-tight">{matched.title}</div>
              <div className="truncate text-xs font-semibold opacity-75">{matched.artist}</div>
            </div>
            <button
              type="button"
              aria-label="Скрыть карточку распознавания"
              onClick={() => setMatched(null)}
              className="stage-btn !h-8 !w-8 shrink-0 opacity-65 hover:opacity-100"
            >
              <X size={15} />
            </button>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="save-recognized-btn"
              onClick={() => {
                onSaveTrack({
                  title: matched.title,
                  artist: matched.artist,
                  logo: matched.coverUrl ?? undefined,
                });
                setSavedOnce(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--st-fg)] px-3 py-1.5 text-xs font-bold text-[var(--st-bg)] transition hover:opacity-90 active:scale-95"
            >
              {savedOnce ? <Check size={13} /> : <BookmarkPlus size={13} />}
              {savedOnce ? "В сохранённых" : "Сохранить в треки"}
            </button>
            <button
              type="button"
              onClick={() => copyToClipboard(`${matched.artist} — ${matched.title}`, "Название трека скопировано")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-current/12 px-2.5 py-1.5 text-xs font-bold transition hover:bg-current/20"
            >
              <Copy size={13} /> Копировать
            </button>
            {matched.lyrics && (
              <button
                type="button"
                onClick={() => setLyricsOpen((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold transition",
                  lyricsOpen ? "bg-current/25" : "bg-current/12 hover:bg-current/20"
                )}
              >
                <FileText size={13} /> Текст песни
              </button>
            )}
            {(matched.appleMusicUrl || matched.shazamUrl || matched.youtubeSearchUrl) && (
              <a
                href={matched.appleMusicUrl || matched.shazamUrl || matched.youtubeSearchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-xl bg-current/12 px-2.5 py-1.5 text-xs font-bold transition hover:bg-current/20"
              >
                <ExternalLink size={13} /> {matched.appleMusicUrl ? "Apple Music" : matched.shazamUrl ? "Shazam" : "YouTube"}
              </a>
            )}
          </div>

          {lyricsOpen && matched.lyrics && (
            <pre className="mt-2.5 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl bg-current/[0.08] p-3 font-sans text-xs leading-relaxed opacity-90">
              {matched.lyrics}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

