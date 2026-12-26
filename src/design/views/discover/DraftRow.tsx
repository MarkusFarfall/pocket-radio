import { type ReactNode } from "react";
import { Check, ListPlus, Loader2, Pause, Play, Plus } from "lucide-react";
import { cn } from "../../../utils/cn";
import type { Draft, PlayStatus, Station } from "../../types";
import { openPicker } from "../../../lib/picker";
import { stationToItem } from "../../../lib/playlists";
import { registerClick } from "../../../lib/radiobrowser";
import { Cover } from "../../ui/Cover";
import { Eq } from "../../ui/primitives";
import type { DiscoverProps } from "./types";

export const draftStation = (d: Draft): Station => ({
  id: d.id || "preview-" + (d.url || d.name || "st"),
  name: d.name ?? "Без названия",
  url: d.url ?? "",
  kind: d.kind ?? "http",
  genre: d.genre ?? "",
  mood: d.mood ?? "",
  city: d.city ?? "",
  tags: d.tags ?? [],
  icon: d.icon ?? "",
  note: d.note ?? "",
  bitrate: d.bitrate ?? 128,
  favorite: false,
  createdAt: 0,
  updatedAt: 0,
  plays: 0,
  totalSeconds: 0,
  logo: d.logo,
});

export const normDraftUrl = (u?: string | null) => (u ?? "").trim().replace(/\/+$/, "").toLowerCase();

export function DraftRow({
  d,
  p,
  list,
  sourceTitle,
  extra,
  i = 0,
}: {
  d: Draft;
  p: DiscoverProps;
  list?: Draft[];
  sourceTitle?: string;
  extra?: ReactNode;
  i?: number;
}) {
  const added = p.isAdded(d);
  const dUrl = normDraftUrl(d.url);
  const isCurrent =
    !!p.activeStation &&
    !p.activeStation.id.startsWith("ambient:") &&
    ((!!d.id && p.activeStation.id === d.id) || (!!dUrl && normDraftUrl(p.activeStation.url) === dUrl));
  const status: PlayStatus = isCurrent ? (p.playStatus ?? "idle") : "idle";
  const isLoading = status === "loading";
  const isPlaying = status === "playing";
  const isPaused = status === "paused";
  const isError = status === "error";
  const metaLine = [d.genre, d.city, d.bitrate ? `${d.bitrate} кбит/с` : ""].filter(Boolean).join(" · ");

  const triggerPlay = () => {
    if (d.id?.startsWith("rb-") && !isCurrent) registerClick(d.id);
    p.onPreview(d, list, sourceTitle);
  };

  return (
    <div
      className={cn(
        "row-hover group flex items-center gap-2 rounded-2xl px-2.5 py-2 transition-colors sm:gap-3 rise",
        isCurrent && (isError ? "bg-bad/8 ring-1 ring-bad/30" : "bg-tint-soft ring-1 ring-accent/25")
      )}
      style={{ ["--i" as string]: Math.min(i, 10) }}
    >
      <button
        type="button"
        onClick={triggerPlay}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left sm:gap-3"
        aria-label={isPlaying ? `Пауза ${d.name}` : `Слушать ${d.name}`}
      >
        <span className="relative shrink-0">
          <Cover s={draftStation(d)} size={44} radius={26} playing={isPlaying} />
          {isPlaying && (
            <span className="absolute inset-0 grid place-items-center rounded-[26%] bg-black/45 text-white">
              <Eq active className="!h-3.5 text-white" />
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.9rem] font-semibold sm:text-[0.93rem]">{d.name}</span>
          {isLoading ? (
            <span className="mt-0.5 block truncate text-xs font-medium text-accent">Подключаемся…</span>
          ) : isPlaying ? (
            <span className="mt-0.5 block truncate text-xs font-medium text-ok">
              В эфире{p.nowMetaTitle ? ` · ${p.nowMetaTitle}` : metaLine ? ` · ${metaLine}` : ""}
            </span>
          ) : isPaused ? (
            <span className="mt-0.5 block truncate text-xs font-medium text-muted">На паузе</span>
          ) : isError ? (
            <span className="mt-0.5 block truncate text-xs font-medium text-bad">Поток не ответил · повторить</span>
          ) : (
            <span className="mt-0.5 block truncate text-xs text-muted">{metaLine || "Прямой эфир"}</span>
          )}
        </span>
      </button>
      {extra}
      <button
        type="button"
        onClick={triggerPlay}
        aria-label={isPlaying ? `Поставить на паузу ${d.name}` : `Включить ${d.name}`}
        className={cn(
          "grid h-9 w-9 shrink-0 place-items-center rounded-full transition active:scale-90",
          isCurrent
            ? isError
              ? "bg-bad/15 text-bad"
              : "bg-tint text-tint-ink shadow-sm"
            : "bg-surface-2 text-ink hover:bg-tint hover:text-tint-ink"
        )}
      >
        {isLoading ? (
          <Loader2 size={15} className="animate-spin" />
        ) : isPlaying ? (
          <Pause size={15} fill="currentColor" strokeWidth={0} />
        ) : (
          <Play size={15} fill="currentColor" strokeWidth={0} className="ml-0.5" />
        )}
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-icon btn-sm hidden sm:inline-flex"
        title="Добавить в плейлист"
        aria-label="Добавить в плейлист"
        onClick={() => openPicker({ items: [stationToItem(draftStation(d))], suggest: d.genre || "Радио" })}
      >
        <ListPlus size={15} />
      </button>
      <button
        type="button"
        onClick={() => p.onToggleDraft(d)}
        title={added ? "Нажмите, чтобы убрать станцию из каталога" : "Добавить станцию в каталог"}
        aria-pressed={added}
        className={cn("btn btn-sm shrink-0 !px-2.5 sm:!px-3.5", added ? "btn-soft !border-ok/35" : "btn-ghost")}
      >
        {added ? (
          <>
            <Check size={14} className="text-ok" /> <span className="text-xs sm:text-[0.82rem]">В каталоге</span>
          </>
        ) : (
          <>
            <Plus size={14} /> <span className="text-xs sm:text-[0.82rem]">В каталог</span>
          </>
        )}
      </button>
    </div>
  );
}
