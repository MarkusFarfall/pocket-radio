import { useRef, useSyncExternalStore } from "react";
import { ChevronUp, Maximize2, Minimize2, SkipBack, SkipForward, SlidersHorizontal, Volume2, VolumeX } from "lucide-react";
import { cn } from "../../utils/cn";
import type { PlayerActions, PlayerSnapshot } from "../contracts";
import { Cover } from "../ui/Cover";
import { Eq, Marquee, Slider } from "../ui/primitives";
import { PlayPause, Ribbon } from "./bits";

const COMPACT_KEY = "pr.playerCompact";
const compactListeners = new Set<() => void>();

function readCompact(): boolean {
  try {
    return localStorage.getItem(COMPACT_KEY) === "1";
  } catch {
    return false;
  }
}

export function setCompactPlayer(v: boolean) {
  try {
    localStorage.setItem(COMPACT_KEY, v ? "1" : "0");
  } catch {
    /* ignore */
  }
  compactListeners.forEach((fn) => fn());
}

export function useCompactPlayer(): boolean {
  return useSyncExternalStore(
    (fn) => {
      compactListeners.add(fn);
      return () => compactListeners.delete(fn);
    },
    readCompact,
    () => false
  );
}

/**
 * «Остров» — компактный плеер над контентом + сворачиваемая «Мини-капсула» в углу.
 * Нажатие на обложку/название в любом режиме раскрывает полноэкранную «Сцену» (Stage).
 */
export function MiniPlayer({ p, a, onOpen, onEqualizer, className }: { p: PlayerSnapshot; a: PlayerActions; onOpen: (origin: DOMRect) => void; onEqualizer?: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const compact = useCompactPlayer();
  const s = p.station;
  if (!s) return null;

  const playing = p.status === "playing";
  const loading = p.status === "loading";
  const error = p.status === "error";
  const title = error ? "Не удалось подключиться" : p.meta?.title || s.name;
  const sub = error ? s.name : loading ? "Подключаемся…" : p.meta?.title ? (p.meta.artist ? `${p.meta.artist} · ${s.name}` : s.name) : p.isLive ? "Прямой эфир" : "Выпуск";
  const open = () => {
    if (ref.current) onOpen(ref.current.getBoundingClientRect());
  };
  const pct = p.duration ? Math.min(100, Math.max(0, (p.position / p.duration) * 100)) : 0;

  if (compact) {
    return (
      <div
        ref={ref}
        key="compact"
        className={cn(
          "island relative inline-flex max-w-[calc(100vw-1.5rem)] items-center gap-2 !rounded-full p-1.5 pr-2",
          playing && "shadow-[var(--island-shadow),0_0_0_1px_var(--island-border)_inset,0_0_24px_-8px_color-mix(in_oklab,var(--tint)_55%,transparent)]",
          className
        )}
        style={{ animation: "pop-in .45s var(--spring) both" }}
      >
        <button
          type="button"
          onClick={open}
          aria-label="Открыть плеер"
          title={`${s.name} — открыть полноэкранный плеер`}
          className="group flex min-w-0 items-center gap-2.5 rounded-full pr-1 text-left"
        >
          <div className="relative h-10 w-10 shrink-0 rounded-full ring-1 ring-current/15">
            <div
              className="h-full w-full overflow-hidden rounded-full"
              style={{
                animation: "spin 14s linear infinite",
                animationPlayState: playing ? "running" : "paused",
              }}
            >
              <Cover s={s} size={40} radius={50} />
            </div>
            <span className="pointer-events-none absolute inset-0 m-auto h-2.5 w-2.5 rounded-full bg-[var(--island-bg)] ring-1 ring-current/25" />
          </div>
          <div className="min-w-0 max-w-[7.5rem] sm:max-w-[10rem]">
            <div className="truncate text-[0.82rem] font-semibold leading-tight">{title}</div>
            <div className={cn("mt-0.5 flex items-center gap-1.5 truncate text-[0.68rem]", error ? "text-bad" : "opacity-65")}>
              <Eq active={playing} className="!h-2.5 text-accent" />
              <span className="truncate">{error ? "Сбой" : loading ? "Связь…" : playing ? (p.isLive ? "Эфир" : "Играет") : "Пауза"}</span>
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={error ? a.retry : a.toggle}
          aria-label={playing ? "Пауза" : "Играть"}
          className="relative grid h-9 w-9 shrink-0 place-items-center rounded-full bg-tint text-tint-ink transition-transform duration-300 hover:scale-105 active:scale-90"
          style={{ transitionTimingFunction: "var(--spring)" }}
        >
          {loading && <span className="absolute -inset-[3px] animate-spin rounded-full border-2 border-transparent border-t-tint" />}
          <PlayPause playing={playing || loading} size={17} />
        </button>

        <button
          type="button"
          className="island-btn !h-8 !w-8 shrink-0"
          aria-label="Развернуть панель плеера"
          title="Развернуть панель плеера"
          onClick={() => setCompactPlayer(false)}
        >
          <Maximize2 size={15} />
        </button>
      </div>
    );
  }

  return (
    <div ref={ref} key="full" className={cn("island relative flex items-center gap-1.5 overflow-hidden p-2 pb-[0.85rem] lg:gap-2 lg:p-2.5 lg:pb-[1rem]", className)} style={{ animation: "pop-in .5s var(--spring) both" }}>
      <button type="button" onClick={open} aria-label="Открыть плеер" className="group flex min-w-0 flex-1 items-center gap-3 rounded-2xl text-left">
        <div className="relative">
          <Cover s={s} size={46} radius={26} playing={playing} className="transition-transform duration-500 group-hover:scale-105" />
          {playing && <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-tint text-tint-ink ring-2 ring-[var(--island-bg)]"><i className="live-dot !h-1.5 !w-1.5" /></span>}
        </div>
        <div className="min-w-0 flex-1">
          <Marquee key={s.id + title} className="text-[0.95rem] font-semibold leading-tight">{title}</Marquee>
          <div className={cn("mt-0.5 truncate text-[0.78rem]", error ? "text-bad" : "opacity-65")}>{sub}</div>
        </div>
      </button>

      <button type="button" className="island-btn !h-9 !w-9 shrink-0 sm:!h-10 sm:!w-10" aria-label="Предыдущая" title="Предыдущая" onClick={a.prev}><SkipBack size={18} fill="currentColor" strokeWidth={2.2} /></button>
      {!p.isLive && <button type="button" className="island-btn hidden shrink-0 sm:grid" aria-label="Назад на 15 секунд" title="Назад на 15 секунд" onClick={() => a.seekBy(-15)}><span className="text-[0.7rem] font-extrabold">−15</span></button>}
      <button type="button" onClick={error ? a.retry : a.toggle} aria-label={playing ? "Пауза" : "Играть"} className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-tint text-tint-ink transition-transform duration-300 hover:scale-105 active:scale-90 lg:h-12 lg:w-12" style={{ transitionTimingFunction: "var(--spring)" }}>
        {loading && <span className="absolute -inset-[3px] animate-spin rounded-full border-2 border-transparent border-t-accent" />}
        <PlayPause playing={playing || loading} size={20} />
      </button>
      {!p.isLive && <button type="button" className="island-btn hidden shrink-0 sm:grid" aria-label="Вперёд на 30 секунд" title="Вперёд на 30 секунд" onClick={() => a.seekBy(30)}><span className="text-[0.7rem] font-extrabold">+30</span></button>}
      <button type="button" className="island-btn !h-9 !w-9 shrink-0 sm:!h-10 sm:!w-10" aria-label="Следующая" title="Следующая" onClick={a.next}><SkipForward size={18} fill="currentColor" strokeWidth={2.2} /></button>

      <div className="mx-1 hidden items-center gap-1.5 xl:flex">
        <button type="button" className="island-btn !h-9 !w-9" aria-label="Звук" onClick={a.toggleMute}>{p.muted || p.volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}</button>
        <Slider label="Громкость" value={p.muted ? 0 : Math.round(p.volume * 100)} onChange={(v) => a.setVolume(v / 100)} className="w-24 [--rc:var(--island-fg)] [--rb:var(--island-bg)]" />
      </div>
      {onEqualizer && <button type="button" className="island-btn hidden lg:grid" aria-label="Эквалайзер" onClick={onEqualizer}><SlidersHorizontal size={18} /></button>}
      <button type="button" className="island-btn !h-9 !w-9" aria-label="Свернуть в мини-капсулу" title="Свернуть в мини-капсулу" onClick={() => setCompactPlayer(true)}><Minimize2 size={17} /></button>
      <button type="button" className="island-btn hidden lg:grid" aria-label="Развернуть плеер" title="Полноэкранный плеер" onClick={open}><ChevronUp size={20} /></button>

      {/* лента эфира / прогресс подкаста */}
      <div className="pointer-events-none absolute inset-x-4 bottom-[3px] text-accent dark:text-tint lg:inset-x-5">
        {p.isLive ? (
          <Ribbon active={playing} loading={loading} height={10} thin />
        ) : (
          <div className="h-[3px] overflow-hidden rounded-full bg-current/15"><i className="block h-full origin-left rounded-full bg-tint-strong dark:bg-tint transition-[width] duration-500" style={{ width: `${pct}%` }} /></div>
        )}
      </div>
    </div>
  );
}
