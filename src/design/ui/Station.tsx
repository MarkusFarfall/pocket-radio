import { memo, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Check, Download, Ellipsis, Heart, Play } from "lucide-react";
import { stationDeleteKey, useDeleteMotion } from "../../lib/deleteMotion";
import { cn } from "../../utils/cn";
import type { Station } from "../types";
import { KIND_LABEL } from "../util";
import { Cover } from "./Cover";
import { Eq } from "./primitives";

export interface StationCardProps {
  s: Station;
  /** эта станция выбрана в плеере */
  current?: boolean;
  /** и сейчас звучит */
  playing?: boolean;
  cached?: boolean;
  onPlay: () => void;
  onMore?: () => void;
  onFav?: () => void;
  select?: { on: boolean; picked: boolean; toggle: () => void };
  /** индекс для каскадного появления */
  i?: number;
  /** долгий тап / правый клик — например, войти в режим выбора */
  onLongPress?: () => void;
  className?: string;
}

/**
 * Долгий тап (или правый клик на десктопе) — альтернативный путь к действию:
 * в каталоге так входят в режим выбора, не тратя кнопку в шапке. Клик после
 * сработавшего удержания подавляется, чтобы не started playback.
 */
function useLongPress(onLongPress?: () => void) {
  const timer = useRef(0);
  const fired = useRef(false);
  const start = useRef<[number, number] | null>(null);
  const clear = () => {
    if (timer.current) {
      window.clearTimeout(timer.current);
      timer.current = 0;
    }
  };
  if (!onLongPress) return {};
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.pointerType !== "touch" || (e.target as HTMLElement | null)?.closest("[data-long-ignore]")) return;
      fired.current = false;
      start.current = [e.clientX, e.clientY];
      clear();
      timer.current = window.setTimeout(() => {
        timer.current = 0;
        fired.current = true;
        onLongPress();
        try {
          navigator.vibrate?.(15);
        } catch {
          /* нет вибрации */
        }
      }, 480);
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (!timer.current || !start.current) return;
      if (Math.abs(e.clientX - start.current[0]) > 10 || Math.abs(e.clientY - start.current[1]) > 10) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    onContextMenu: (e: ReactMouseEvent) => {
      e.preventDefault();
      clear();
      if (!fired.current) onLongPress();
    },
    onClickCapture: (e: ReactMouseEvent) => {
      if (fired.current) {
        fired.current = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
  };
}

const Health = ({ s }: { s: Station }) => (
  <span
    title={s.health ? (s.health.ok ? `Отвечает · ${s.health.ms ?? "?"} мс` : s.health.msg ?? "Не отвечает") : "Не проверялась"}
    className={cn("inline-block h-2 w-2 shrink-0 rounded-full", !s.health ? "bg-line" : s.health.ok ? "bg-ok" : "bg-bad")}
  />
);

/** Плитка станции (сетка, ряды на главной). */
export const StationTile = memo(function StationTile({ s, current, playing, cached, onPlay, onMore, onFav, select, i = 0, onLongPress, className }: StationCardProps) {
  const del = useDeleteMotion(stationDeleteKey(s.id));
  const long = useLongPress(onLongPress);
  return (
    <div
      {...long}
      data-deleting={del.deleting || undefined}
      className={cn("del-tile tile-air group relative min-w-0 rise", i >= 24 && !del.deleting && "cv-tile", className)}
      style={{
        ["--i" as string]: Math.min(i, 14),
        ...(del.deleting ? { ["--del-delay" as string]: `${del.delayMs}ms` } : undefined),
      }}
    >
      <button type="button" onClick={select?.on ? select.toggle : onPlay} className="block w-full text-left" aria-label={`Слушать ${s.name}`}>
        <div
          className={cn(
            "relative overflow-hidden rounded-[calc(14px*var(--rs))] ring-1 ring-white/10 transition-[box-shadow,transform] duration-500",
            current && "ring-2 ring-tint-strong ring-offset-[2px] ring-offset-bg",
            select?.picked && "ring-2 ring-tint-strong ring-offset-[2px] ring-offset-bg scale-[0.95]"
          )}
          style={{ transitionTimingFunction: "var(--spring)" }}
        >
          <Cover s={s} size="fill" playing={playing} radius={0} className="!aspect-[1.12/1] transition-transform duration-500 group-hover:scale-[1.03]" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/60 via-black/15 to-transparent" />
          {(current || cached) && (
            <div className="absolute bottom-2 left-2 flex items-center gap-1.5">
              {current && (
                <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-white/15 bg-black/75 px-2 text-tint shadow-sm">
                  <Eq active={!!playing} className="!h-3" />
                </span>
              )}
              {cached && (
                <span className="grid h-6 w-6 place-items-center rounded-full border border-white/15 bg-black/75 text-white shadow-sm" title="Доступно офлайн">
                  <Download size={12} />
                </span>
              )}
            </div>
          )}
          {!select?.on && (
            <span
              className="absolute bottom-2 right-2 grid h-9 w-9 translate-y-2 scale-75 place-items-center rounded-full bg-tint text-tint-ink opacity-0 shadow-lg transition-[transform,opacity] duration-300 group-hover:translate-y-0 group-hover:scale-100 group-hover:opacity-100 sm:h-10 sm:w-10"
              style={{ transitionTimingFunction: "var(--spring)" }}
            >
              <Play size={16} fill="currentColor" strokeWidth={0} className="ml-0.5" />
            </span>
          )}
          {select?.on && (
            <span
              className={cn(
                "absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full border-2 transition-[transform,background-color,border-color,color] duration-300",
                select.picked ? "border-tint bg-tint text-tint-ink" : "border-white/80 bg-black/35 text-transparent"
              )}
              style={{ transitionTimingFunction: "var(--spring)" }}
            >
              <Check size={15} strokeWidth={3} />
            </span>
          )}
        </div>
        <div className="mt-2.5 min-w-0 px-0.5">
          <div className="flex min-h-[2.3rem] items-start gap-1.5">
            <span className="line-clamp-2 text-[0.92rem] font-semibold leading-snug transition-colors group-hover:text-accent" title={s.name}>{s.name}</span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
            <Health s={s} />
            <span className="truncate" title={[s.genre, s.city].filter(Boolean).join(" · ")}>{[s.genre, s.city].filter(Boolean).join(" · ") || "Радиостанция"}</span>
          </div>
        </div>
      </button>
      {!select?.on && onFav && (
        <button
          type="button"
          onClick={onFav}
          aria-label={s.favorite ? "Убрать из избранного" : "В избранное"}
          aria-pressed={s.favorite}
          data-long-ignore
          className={cn(
            "absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full border border-white/15 shadow-sm transition-[transform,opacity,background-color,color] duration-200 active:scale-75 sm:right-3.5 sm:top-3.5 sm:h-8 sm:w-8",
            s.favorite ? "border-tint/60 bg-tint text-tint-ink opacity-100" : "bg-black/62 text-white opacity-0 hover:bg-black/80 group-hover:opacity-100 max-lg:opacity-100"
          )}
        >
          <Heart size={14} fill={s.favorite ? "currentColor" : "none"} />
        </button>
      )}
      {!select?.on && onMore && (
        <button type="button" onClick={onMore} aria-label="Действия" data-long-ignore className="absolute left-3 top-3 grid h-9 w-9 place-items-center rounded-full border border-white/15 bg-black/62 text-white opacity-0 shadow-sm transition-[opacity,background-color] duration-200 hover:bg-black/80 max-lg:opacity-100 group-hover:opacity-100 sm:left-3.5 sm:top-3.5 sm:h-8 sm:w-8">
          <Ellipsis size={15} />
        </button>
      )}
    </div>
  );
});

/** Компактная мини-плитка станции (плотная сетка 3–6 колонок на телефоне и ПК). */
export const StationCompactCard = memo(function StationCompactCard({
  s,
  current,
  playing,
  cached,
  onPlay,
  onMore,
  onFav,
  select,
  i = 0,
  className,
}: StationCardProps) {
  const del = useDeleteMotion(stationDeleteKey(s.id));
  return (
    <div
      data-deleting={del.deleting || undefined}
      className={cn("del-tile tile-air tile-air-compact group relative min-w-0 rise", i >= 24 && !del.deleting && "cv-compact", className)}
      style={{
        ["--i" as string]: Math.min(i, 18),
        ...(del.deleting ? { ["--del-delay" as string]: `${del.delayMs}ms` } : undefined),
      }}
    >
      <button type="button" onClick={select?.on ? select.toggle : onPlay} className="block w-full text-left" aria-label={`Слушать ${s.name}`}>
        <div
          className={cn(
            "relative overflow-hidden rounded-[calc(11px*var(--rs))] transition-[box-shadow,transform] duration-300",
            current && "ring-2 ring-tint-strong ring-offset-2 ring-offset-bg",
            select?.picked && "ring-2 ring-tint-strong ring-offset-2 ring-offset-bg scale-[0.94]"
          )}
        >
          <Cover s={s} size="fill" playing={playing} radius={0} className="transition-transform duration-300 group-hover:scale-[1.03]" />
          {current && (
            <span className="absolute left-1.5 top-1.5 inline-flex h-5 items-center rounded-full bg-black/75 px-1.5 text-tint">
              <Eq active={!!playing} className="!h-2.5" />
            </span>
          )}
          {cached && (
            <span className="absolute bottom-1.5 left-1.5 grid h-5 w-5 place-items-center rounded-full bg-black/70 text-white" title="Доступно офлайн">
              <Download size={10} />
            </span>
          )}
          {select?.on && (
            <span
              className={cn(
                "absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full border-2 transition",
                select.picked ? "border-tint bg-tint text-tint-ink" : "border-white/80 bg-black/25 text-transparent"
              )}
            >
              <Check size={13} strokeWidth={3} />
            </span>
          )}
        </div>
        <div className="mt-1.5 min-w-0 px-0.5">
          <div className="truncate text-[0.8rem] font-semibold leading-tight">{s.name}</div>
          <div className="mt-0.5 flex items-center gap-1 text-[0.68rem] text-muted">
            <Health s={s} />
            <span className="truncate">{s.genre || s.city || KIND_LABEL[s.kind]}</span>
          </div>
        </div>
      </button>
      {!select?.on && onFav && s.favorite && (
        <button
          type="button"
          onClick={onFav}
          aria-label="Убрать из избранного"
          className="absolute right-2.5 top-2.5 grid h-7 w-7 place-items-center rounded-full bg-tint text-tint-ink shadow-sm transition active:scale-75"
        >
          <Heart size={13} fill="currentColor" />
        </button>
      )}
      {!select?.on && onMore && (
        <button
          type="button"
          onClick={onMore}
          aria-label="Действия"
          className="absolute right-2.5 bottom-12 grid h-7 w-7 place-items-center rounded-full bg-black/65 text-white opacity-0 transition max-lg:opacity-100 group-hover:opacity-100"
        >
          <Ellipsis size={14} />
        </button>
      )}
    </div>
  );
});

/** Строка станции (список, поиск, паки). */
export const StationRow = memo(function StationRow({ s, current, playing, cached, onPlay, onMore, onFav, select, i = 0, className }: StationCardProps) {
  const del = useDeleteMotion(stationDeleteKey(s.id));
  return (
    <div
      data-deleting={del.deleting || undefined}
      className={cn(
        "del-row row-hover group relative flex items-center gap-3 rounded-2xl px-2.5 py-2 rise",
        i >= 24 && !del.deleting && "cv-row",
        current && "bg-tint-soft",
        select?.picked && "bg-tint-soft/60 ring-1 ring-tint/50",
        className
      )}
      style={{
        ["--i" as string]: Math.min(i, 14),
        ...(del.deleting ? { ["--del-delay" as string]: `${del.delayMs}ms` } : undefined),
      }}
    >
      <button type="button" onClick={select?.on ? select.toggle : onPlay} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`Слушать ${s.name}`}>
        {select?.on && (
          <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 transition-[background-color,border-color,color] duration-200", select.picked ? "border-tint bg-tint text-tint-ink" : "border-line text-transparent")}>
            <Check size={13} strokeWidth={3} />
          </span>
        )}
        <div className="relative shrink-0">
          <Cover s={s} size={48} radius={26} playing={playing} />
          {!select?.on && (
            <span className="absolute inset-0 grid place-items-center rounded-[26%] bg-black/45 text-white opacity-0 transition group-hover:opacity-100">
              <Play size={17} fill="currentColor" strokeWidth={0} />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {/* аудит №87: на узких экранах длинное название видно в две строки */}
            <span className="truncate text-[0.93rem] font-semibold max-[480px]:line-clamp-2 max-[480px]:whitespace-normal">{s.name}</span>
            {current && <Eq active={!!playing} className="shrink-0 text-accent" />}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
            <Health s={s} />
            <span className="truncate">{[s.genre, s.mood, s.city].filter(Boolean).join(" · ")}</span>
          </div>
        </div>
        <div className="hidden shrink-0 items-center gap-1.5 md:flex">
          {cached && (
            <span className="tag tag-ok">
              <Download size={11} /> офлайн
            </span>
          )}
          <span className="tag">
            {KIND_LABEL[s.kind]}
            {s.bitrate ? ` · ${s.bitrate}` : ""}
          </span>
        </div>
      </button>
      {!select?.on && onFav && (
        <button
          type="button"
          onClick={onFav}
          aria-label={s.favorite ? "Убрать из избранного" : "В избранное"}
          aria-pressed={s.favorite}
          className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full transition active:scale-75", s.favorite ? "text-accent" : "text-muted hover:text-ink")}
        >
          <Heart size={18} fill={s.favorite ? "currentColor" : "none"} />
        </button>
      )}
      {!select?.on && onMore && (
        <button type="button" onClick={onMore} aria-label="Действия" className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink">
          <Ellipsis size={19} />
        </button>
      )}
    </div>
  );
});
