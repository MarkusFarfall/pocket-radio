import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BookmarkPlus, Check, ChevronDown, Copy, Ellipsis, Heart, ListPlus, Moon, Pencil, QrCode, RotateCcw, RotateCw,
  SkipBack, SkipForward, SlidersHorizontal, Volume1, Volume2, VolumeX, Plus, TriangleAlert,
} from "lucide-react";
import { cn } from "../../utils/cn";
import type { Station } from "../types";
import type { PlayerActions, PlayerSnapshot } from "../contracts";
import { useHardwareVolumeOnly } from "../../lib/deviceVolume";
import { Cover } from "../ui/Cover";
import { toast } from "../ui/Modal";
import { Eq, Segmented, Slider } from "../ui/primitives";
import { KIND_LABEL, fmtClock, plural } from "../util";
import { dropStep, pushStep } from "../../lib/appHistory";
import { LiveBadge, PlayPause, Ribbon, Waveform, useNow } from "./bits";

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
  onSaveTrack: (track?: { title: string; artist?: string }) => void;
  onAddToCatalog: (s: Station) => void;
  onPlayStation: (s: Station) => void;
  onGoSource?: () => void;
}

const clipOf = (r: DOMRect | null) =>
  r ? `inset(${r.top}px ${window.innerWidth - r.right}px ${window.innerHeight - r.bottom}px ${r.left}px round 26px)` : "inset(100% 0px 0px 0px round 28px)";

function copyToClipboard(text: string, okMsg: string) {
  navigator.clipboard
    .writeText(text)
    .then(() => toast(okMsg, "ok"))
    .catch(() => toast("Не удалось скопировать", "error"));
}

const INTERACTIVE_SELECTOR = "button, a, input, select, textarea, [role='button'], [role='slider']";

/**
 * «Сцена» — полноэкранный плеер. Цвет фона = оттенок станции (меняется плавно при переключении).
 * Обложка с кольцами / дрейфом, большая живая лента вместо перемотки, крупные кнопки,
 * справа (на телефоне — ниже) панель «Далее / Об источнике / История».
 */
export function Stage(props: StageProps) {
  const { open, origin, p, a, onClose } = props;
  const hardwareVolumeOnly = useHardwareVolumeOnly();
  const root = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [present, setPresent] = useState(open);
  const ran = useRef(false);
  const [dy, setDy] = useState(0);
  const drag = useRef<{ startY: number; pointerId: number; captured: boolean } | null>(null);
  const originRef = useRef<DOMRect | null>(origin);
  if (origin) originRef.current = origin;
  const lastStation = useRef(p.station);
  if (p.station) lastStation.current = p.station;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  if (open && !present) setPresent(true);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    let fallbackTimer = 0;
    let cancelled = false;

    if (open && present && !ran.current) {
      ran.current = true;
      setDy(0);
      el.getAnimations().forEach((anim) => anim.cancel());
      inner.current?.getAnimations().forEach((anim) => anim.cancel());
      const reduced = document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!reduced) {
        el.animate([{ clipPath: clipOf(originRef.current) }, { clipPath: "inset(0px 0px 0px 0px round 0px)" }], {
          duration: 520,
          easing: "cubic-bezier(.2,.8,.2,1)",
        });
      }
    } else if (!open && present) {
      ran.current = false;
      el.getAnimations().forEach((anim) => anim.cancel());
      inner.current?.getAnimations().forEach((anim) => anim.cancel());
      const reduced = document.documentElement.dataset.motion === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduced) {
        setPresent(false);
        setDy(0);
      } else {
        inner.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: "forwards" });
        const an = el.animate([{ clipPath: "inset(0px 0px 0px 0px round 0px)" }, { clipPath: clipOf(originRef.current) }], {
          duration: 380,
          easing: "cubic-bezier(.6,0,.2,1)",
          fill: "forwards",
        });
        const finish = () => {
          if (cancelled) return;
          cancelled = true;
          clearTimeout(fallbackTimer);
          setPresent(false);
          setDy(0);
        };
        an.onfinish = finish;
        fallbackTimer = window.setTimeout(finish, 420);
      }
    }
    return () => {
      cancelled = true;
      clearTimeout(fallbackTimer);
    };
  }, [open, present]);

  useEffect(() => {
    if (!open) return;
    const stepId = pushStep(() => closeRef.current());
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector('[role="dialog"]:not([data-closing="true"])')) return;
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      dropStep(stepId);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const s = p.station ?? lastStation.current;
  if (!present || !s) return null;

  const isSynthetic = s.id.startsWith("pli:") || s.id.startsWith("ambient:");
  const isAmbient = s.id.startsWith("ambient:");
  const canEdit = !p.preview && !isSynthetic;

  const onDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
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
    setDy(Math.max(0, delta));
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
      if (dy > 120) onClose();
      else setDy(0);
    } else {
      setDy(0);
    }
  };

  const playing = p.status === "playing";
  const loading = p.status === "loading";
  const error = p.status === "error";
  const title = p.meta?.title || s.name;
  const artist = p.meta?.title ? p.meta.artist || s.name : p.isLive ? "Прямой эфир" : s.genre;

  return createPortal(
    <div
      ref={root}
      aria-hidden={!open}
      className={cn("stage fixed inset-0 z-[70] overflow-y-auto overflow-x-hidden", !open && "pointer-events-none")}
      style={dy ? { transform: `translateY(${dy}px) scale(${1 - dy / 2400})`, borderRadius: 28, transition: "none" } : { transition: "transform .4s var(--ease)" }}
    >
      <div className="stage-glow pointer-events-none fixed inset-0" />
      <div ref={inner} className="relative mx-auto flex min-h-full max-w-[1240px] flex-col px-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] lg:px-10">
        {/* верхняя панель (за свободное место тянем вниз, чтобы закрыть) */}
        <header
          className="sticky top-0 z-10 -mx-5 flex select-none items-center gap-1 px-5 pb-2 pt-[calc(env(safe-area-inset-top)+0.75rem)] lg:-mx-10 lg:px-10 lg:pt-6"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <button type="button" className="stage-btn relative z-10" onClick={onClose} aria-label="Свернуть плеер" title="Свернуть плеер (Esc)">
            <ChevronDown size={26} />
          </button>
          <div className="min-w-0 flex-1 px-2 text-center">
            {props.onGoSource ? (
              <button
                type="button"
                onClick={props.onGoSource}
                className="mx-auto inline-flex max-w-full flex-col items-center rounded-xl px-3 py-0.5 transition hover:bg-current/10 active:scale-[0.98]"
                title="Перейти к источнику"
              >
                <span className="eyebrow !text-current opacity-60">Сейчас играет</span>
                <span className="max-w-full truncate text-[0.85rem] font-semibold">{p.sourceLabel ?? "Каталог"}</span>
              </button>
            ) : (
              <>
                <div className="eyebrow !text-current opacity-60">Сейчас играет</div>
                <div className="truncate text-[0.85rem] font-semibold">{p.sourceLabel ?? "Каталог"}</div>
              </>
            )}
          </div>
          {canEdit && (
            <button type="button" className="stage-btn relative z-10" onClick={() => props.onEdit(s)} aria-label="Редактировать" title="Редактировать">
              <Pencil size={19} />
            </button>
          )}
          <button type="button" className="stage-btn relative z-10" onClick={() => props.onMenu(s)} aria-label="Действия" title="Действия">
            <Ellipsis size={22} />
          </button>
        </header>

        <div className="grid flex-1 gap-4 pb-4 pt-1 sm:gap-5 lg:grid-cols-2 lg:items-center lg:gap-16 lg:pt-0">
          {/* обложка */}
          <div className="stage-in flex justify-center lg:justify-end">
            <div className="w-[min(68vw,30dvh)] sm:w-[min(64vw,32dvh)] lg:w-[min(100%,58dvh)]" style={{ ["--i" as string]: 0 }}>
              <div className="relative">
                <Cover s={s} size="fill" radius={12} motion playing={playing} className="shadow-[0_40px_80px_-30px_color-mix(in_oklab,var(--st-fg)_55%,transparent)] transition-transform duration-700" />
                {p.fromCache && <span className="absolute left-3 top-3 rounded-full bg-black/55 px-2.5 py-1 text-[0.65rem] font-bold uppercase tracking-wider text-white backdrop-blur">из кэша</span>}
              </div>
            </div>
          </div>

          {/* информация и управление */}
          <div className="stage-in flex min-w-0 flex-col gap-3.5 sm:gap-4 lg:gap-6">
            {p.preview && (
              <div className="flex items-center gap-3 rounded-2xl bg-current/[0.08] p-3 pl-4" style={{ ["--i" as string]: 1 }}>
                <div className="min-w-0 flex-1 text-sm"><b className="font-bold">Предпросмотр.</b> <span className="opacity-70">Станции нет в вашем каталоге.</span></div>
                <button type="button" className="btn btn-sm shrink-0 bg-[var(--st-fg)] text-[var(--st-bg)]" onClick={() => props.onAddToCatalog(s)}><Plus size={15} /> В каталог</button>
              </div>
            )}

            <div style={{ ["--i" as string]: 1 }}>
              <div className="mb-3 flex flex-wrap items-center gap-2 text-[0.72rem] font-semibold opacity-80">
                {p.isLive ? <LiveBadge /> : <span className="rounded-full bg-current/10 px-2 py-[3px] text-[0.62rem] font-extrabold uppercase tracking-[0.12em]">Выпуск</span>}
                {p.isLive && p.delay && (
                  <span
                    className="rounded-full bg-current/12 px-2 py-[3px] text-[0.62rem] font-extrabold uppercase tracking-[0.08em] tnum"
                    title={p.delay.priming ? "Накапливается живой буфер задержки эфира" : "Реальный MSE-буфер задержки эфира защищает от провалов связи"}
                  >
                    {p.delay.priming ? `Буфер ${Math.min(p.delay.target, Math.round(p.delay.ahead))}/${p.delay.target} с` : `Запас ${Math.round(p.delay.ahead)} с`}
                  </span>
                )}
                <span className="rounded-full bg-current/10 px-2 py-[3px] uppercase tracking-wider">{KIND_LABEL[s.kind]}{s.bitrate ? ` · ${s.bitrate} кбит/с` : ""}</span>
                {p.equalizerOn && <span className="inline-flex items-center gap-1 rounded-full bg-current/10 px-2 py-[3px] uppercase tracking-wider"><SlidersHorizontal size={11} /> EQ</span>}
                {p.meta?.title && (
                  <button
                    type="button"
                    onClick={() => props.onSaveTrack({ title: p.meta!.title!, artist: p.meta!.artist })}
                    className="inline-flex items-center gap-1 rounded-full bg-current/12 px-2.5 py-[3px] uppercase tracking-wider transition hover:bg-current/20"
                    title="Запомнить текущий трек"
                  >
                    <BookmarkPlus size={12} /> В треки
                  </button>
                )}
              </div>
              <h1 key={title} className="line-clamp-3 font-display text-[1.65rem] font-bold leading-[1.1] tracking-[-0.035em] lg:text-[2.7rem]" style={{ animation: "rise .5s var(--ease) both" }}>{title}</h1>
              <p className="mt-2 truncate text-[1.05rem] font-medium opacity-70 lg:text-lg">{error ? <span className="inline-flex items-center gap-1.5"><TriangleAlert size={16} /> Поток не отвечает</span> : artist}</p>
            </div>

            <div style={{ ["--i" as string]: 2 }}>
              {p.isLive ? (
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1"><Ribbon active={playing} loading={loading} height={56} /></div>
                  <span className="shrink-0 text-xs font-bold uppercase tracking-widest opacity-60">{loading ? "Связь…" : playing ? "В эфире" : "Пауза"}</span>
                </div>
              ) : (
                <Waveform seed={s.id} position={p.position} duration={p.duration} onSeek={a.seekTo} />
              )}
            </div>

            {/* транспорт */}
            <div className="flex items-center justify-between gap-1 lg:justify-start lg:gap-3" style={{ ["--i" as string]: 3 }}>
              <button type="button" className="stage-btn !h-14 !w-14" onClick={a.prev} aria-label="Предыдущая"><SkipBack size={25} fill="currentColor" strokeWidth={2.2} /></button>
              {!p.isLive && <button type="button" className="stage-btn !h-14 !w-14 flex-col text-[0.6rem] font-extrabold" onClick={() => a.seekBy(-15)} aria-label="Назад на 15 секунд"><RotateCcw size={22} /><span className="-mt-[22px] text-[0.55rem]">15</span></button>}
              <button type="button" className="stage-play relative h-[4.9rem] w-[4.9rem] lg:h-24 lg:w-24" onClick={error ? a.retry : a.toggle} aria-label={playing ? "Пауза" : "Играть"}>
                {loading && <span className="absolute -inset-1.5 animate-spin rounded-full border-[3px] border-transparent border-t-current opacity-70" />}
                <PlayPause playing={playing || loading} size={36} />
              </button>
              {!p.isLive && <button type="button" className="stage-btn !h-14 !w-14" onClick={() => a.seekBy(30)} aria-label="Вперёд на 30 секунд"><RotateCw size={22} /><span className="absolute text-[0.55rem] font-extrabold">30</span></button>}
              <button type="button" className="stage-btn !h-14 !w-14" onClick={a.next} aria-label="Следующая"><SkipForward size={25} fill="currentColor" strokeWidth={2.2} /></button>
            </div>

            {/* вторичные действия */}
            <div className="grid grid-cols-5 gap-1 lg:max-w-md" style={{ ["--i" as string]: 4 }}>
              <Action icon={Heart} label="Избранное" on={s.favorite} onClick={a.toggleFavorite} fill disabled={isAmbient} />
              <SleepAction sleepAt={p.sleepAt} setSleep={a.setSleep} />
              <Action icon={SlidersHorizontal} label="Звук" on={p.equalizerOn} onClick={props.onEqualizer} />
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
                <button type="button" className="stage-btn !h-9 !w-9 shrink-0" onClick={a.toggleMute} aria-label="Звук">
                  {p.muted || p.volume <= 0 ? <VolumeX size={19} /> : p.volume < 0.5 ? <Volume1 size={19} /> : <Volume2 size={19} />}
                </button>
                <Slider stage label="Громкость" value={p.muted ? 0 : Math.round(p.volume * 100)} onChange={(v) => a.setVolume(v / 100)} />
                <span className="w-9 shrink-0 text-right text-xs font-bold opacity-60 tnum">{Math.round((p.muted ? 0 : p.volume) * 100)}</span>
              </div>
            )}
          </div>
        </div>

        <StagePanel {...props} s={s} playing={playing} canEdit={canEdit} isAmbient={isAmbient} />
      </div>
    </div>,
    document.body
  );
}

function Action({ icon: I, label, on, onClick, fill, disabled }: { icon: typeof Heart; label: string; on?: boolean; onClick: () => void; fill?: boolean; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} aria-pressed={on} className={cn("group flex flex-col items-center gap-1 rounded-2xl py-1.5 text-[0.68rem] font-semibold", disabled && "pointer-events-none opacity-35")}>
      <span className={cn("stage-btn", on && "is-on")}><I size={20} fill={on && fill ? "currentColor" : "none"} className={cn(on && fill && "animate-[bounce-in_.5s_var(--spring)]")} /></span>
      <span className="opacity-75">{label}</span>
    </button>
  );
}

function SleepAction({ sleepAt, setSleep }: { sleepAt: number | null; setSleep: (m: number | null) => void }) {
  const [open, setOpen] = useState(false);
  const now = useNow(!!sleepAt);
  const left = sleepAt ? Math.max(0, Math.ceil((sleepAt - now) / 1000)) : 0;
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-pressed={!!sleepAt} className="flex w-full flex-col items-center gap-1 rounded-2xl py-1.5 text-[0.68rem] font-semibold">
        <span className={cn("stage-btn", sleepAt && "is-on")}><Moon size={20} fill={sleepAt ? "currentColor" : "none"} /></span>
        <span className="tnum opacity-75">{sleepAt ? fmtClock(left) : "Сон"}</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute bottom-full left-1/2 z-20 mb-2 w-60 -translate-x-1/2 rounded-3xl border border-line bg-surface p-3.5 text-ink shadow-[0_24px_60px_-20px_rgb(0_0_0/0.5)]" style={{ animation: "pop-in .4s var(--spring) both", transformOrigin: "bottom center" }}>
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

function StagePanel({ s, p, playing, canEdit, isAmbient, onPlayStation, onSaveTrack, onEdit, onQr, onAddToCatalog, onAddToPlaylist }: StageProps & { s: Station; playing: boolean; canEdit: boolean; isAmbient: boolean }) {
  const [tab, setTab] = useState<"queue" | "about" | "history">("queue");
  return (
    <section className="rise mb-2 rounded-[28px] bg-current/[0.065] p-4 lg:p-5" style={{ ["--i" as string]: 6, animationDelay: ".45s" }}>
      <Segmented ariaLabel="Панель плеера" className="mb-3 w-full" value={tab} onChange={setTab} options={[{ id: "queue", label: "Далее" }, { id: "about", label: "Об источнике" }, { id: "history", label: "История" }]} />
      {tab === "queue" && (
        <ul className="space-y-1" key="q">
          <li className="flex items-center gap-3 rounded-2xl bg-current/10 p-2.5">
            <Cover s={s} size={44} radius={26} />
            <div className="min-w-0 flex-1"><div className="truncate text-[0.92rem] font-bold">{s.name}</div><div className="truncate text-xs opacity-65">{[s.genre, s.city].filter(Boolean).join(" · ") || "—"}</div></div>
            <Eq active={playing} className="mr-2" />
          </li>
          {p.queue.length === 0 && <li className="px-3 py-6 text-center text-sm opacity-65">В очереди больше ничего нет. Добавьте станции в избранное или запустите плейлист.</li>}
          {p.queue.map((q, i) => (
            <li key={q.id} className="rise" style={{ ["--i" as string]: i }}>
              <button type="button" onClick={() => onPlayStation(q)} className="group flex w-full items-center gap-3 rounded-2xl p-2.5 text-left transition hover:bg-current/[0.07]">
                <Cover s={q} size={44} radius={26} />
                <div className="min-w-0 flex-1"><div className="truncate text-[0.92rem] font-semibold">{q.name}</div><div className="truncate text-xs opacity-65">{[q.genre, q.city].filter(Boolean).join(" · ") || "—"}</div></div>
                <span className="grid h-8 w-8 place-items-center rounded-full bg-current/0 opacity-0 transition group-hover:bg-current/10 group-hover:opacity-100"><PlayPause playing={false} size={14} /></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {tab === "about" && (
        <div key="a" className="page-enter">
          <dl className="divide-y divide-current/10 text-sm">
            {([["Название", s.name], ["Тип", `${KIND_LABEL[s.kind]}${s.bitrate ? ` · ${s.bitrate} кбит/с` : ""}`], ["Жанр", s.genre], ["Настроение", s.mood], ["Город", s.city]] as const).map(([k, v]) => (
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
            {s.tags.map((t) => <span key={t} className="rounded-full bg-current/10 px-2.5 py-1 text-xs font-semibold">#{t}</span>)}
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
          {p.history.map((h, i) => (
            <li key={`${h.ts}-${i}`} className="flex items-center gap-3 py-2.5">
              <span className="w-10 shrink-0 text-xs font-bold opacity-50 tnum">{new Date(h.ts).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })}</span>
              <div className="min-w-0 flex-1"><div className="truncate text-[0.9rem] font-semibold">{h.title}</div>{h.artist && <div className="truncate text-xs opacity-65">{h.artist}</div>}</div>
              <button type="button" className="stage-btn !h-9 !w-9" aria-label="Сохранить трек" onClick={() => onSaveTrack({ title: h.title, artist: h.artist })}><BookmarkPlus size={17} /></button>
              <button type="button" className="stage-btn !h-9 !w-9" aria-label="Копировать" onClick={() => copyToClipboard(h.artist ? `${h.artist} — ${h.title}` : h.title, "Скопировано")}><Copy size={16} /></button>
            </li>
          ))}
          <li className="pt-3 text-center text-xs opacity-55"><Check size={12} className="mr-1 inline" /> Только текущая сессия</li>
        </ul>
      )}
    </section>
  );
}
