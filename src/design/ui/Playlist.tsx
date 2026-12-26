import { memo } from "react";
import { ChevronRight, Download, Pause, Play, Podcast, Smartphone } from "lucide-react";
import { artworkUrl } from "../../lib/artwork";
import { playlistDeleteKey, useDeleteMotion } from "../../lib/deleteMotion";
import { isLocalItem, isMissingLocalItem, playableOffline } from "../../lib/playlists";
import { cn } from "../../utils/cn";
import type { Playlist } from "../types";
import { fmtDuration, plural } from "../util";
import { Cover } from "./Cover";

export const isPodcast = (p: Playlist) => !!p.follow || (p.items.length > 0 && p.items.every((i) => i.genre === "Подкасты"));
export const offlineCount = (p: Playlist, cachedIds?: Set<string>) =>
  p.items.filter((i) => (cachedIds ? playableOffline(i, cachedIds) : Boolean((i as { offline?: boolean }).offline))).length;
export const missingLocalCount = (p: Playlist, cachedIds?: Set<string>) =>
  p.items.filter((i) =>
    cachedIds ? isMissingLocalItem(i, cachedIds) : isLocalItem(i) && !Boolean((i as { offline?: boolean }).offline)
  ).length;

/** Обложка плейлиста: своя картинка → мозаика 2×2 из логотипов → одна плашка → значок. */
export const PlCover = memo(function PlCover({ pl, size = "fill", className }: { pl: Pick<Playlist, "name" | "items" | "cover" | "follow">; size?: number | "fill"; className?: string }) {
  const cover = artworkUrl(pl.cover);
  const podcast = !!pl.follow;
  if (cover) return <Cover s={{ name: pl.name, logo: cover, icon: podcast ? "g:podcast" : "g:music2" }} size={size} className={className} />;
  const logos: string[] = [];
  for (const item of pl.items) {
    const logo = artworkUrl(item.logo);
    if (logo) {
      logos.push(logo);
      if (logos.length === 4) break;
    }
  }
  const box = size === "fill" ? { width: "100%", aspectRatio: "1" } : { width: size, height: size };
  if (logos.length >= 4)
    return (
      <div className={cn("grid shrink-0 grid-cols-2 gap-[2px] overflow-hidden bg-surface-2", className)} style={{ ...box, borderRadius: "calc(24% * var(--rs))" }}>
        {logos.slice(0, 4).map((l, i) => (
          <Cover key={i} s={{ name: pl.name + i, logo: l, icon: podcast ? "g:podcast" : "g:music2" }} size="fill" radius={0} />
        ))}
      </div>
    );
  // Аудит №134: два и три логотипа тоже складываются в сетку, а не прыгают на один
  if (logos.length === 2)
    return (
      <div className={cn("grid shrink-0 grid-cols-2 grid-rows-1 gap-[2px] overflow-hidden bg-surface-2", className)} style={{ ...box, borderRadius: "calc(24% * var(--rs))" }}>
        {logos.map((l, i) => (
          <Cover key={i} s={{ name: pl.name + i, logo: l, icon: podcast ? "g:podcast" : "g:music2" }} size="fill" radius={0} />
        ))}
      </div>
    );
  if (logos.length === 3)
    return (
      <div className={cn("grid shrink-0 grid-cols-2 grid-rows-2 gap-[2px] overflow-hidden bg-surface-2", className)} style={{ ...box, borderRadius: "calc(24% * var(--rs))" }}>
        {logos.slice(0, 3).map((l, i) => (
          <Cover key={i} s={{ name: pl.name + i, logo: l, icon: podcast ? "g:podcast" : "g:music2" }} size="fill" radius={0} className={i === 2 ? "col-span-2" : undefined} />
        ))}
      </div>
    );
  return <Cover s={{ name: pl.name, logo: logos[0], icon: podcast ? "g:podcast" : "g:music2" }} size={size} className={className} />;
});

export const PlaylistCard = memo(function PlaylistCard({
  pl,
  playing,
  cachedIds,
  onOpen,
  onPlay,
  i = 0,
  className,
}: {
  pl: Playlist;
  playing?: boolean;
  cachedIds?: Set<string>;
  onOpen: () => void;
  onPlay?: () => void;
  i?: number;
  className?: string;
}) {
  const total = pl.items.reduce((a, x) => a + (x.duration ?? 0), 0);
  const off = offlineCount(pl, cachedIds);
  const missingLocal = missingLocalCount(pl, cachedIds);
  const del = useDeleteMotion(playlistDeleteKey(pl.id));
  return (
    <div
      data-deleting={del.deleting || undefined}
      className={cn("del-tile tile-air group relative min-w-0 rise", className)}
      style={{
        ["--i" as string]: Math.min(i, 12),
        ...(del.deleting ? { ["--del-delay" as string]: `${del.delayMs}ms` } : undefined),
      }}
    >
      <button type="button" onClick={onOpen} className="block w-full text-left" aria-label={`Открыть плейлист ${pl.name}`}>
        <div className="relative overflow-hidden rounded-[calc(14px*var(--rs))]">
          <PlCover pl={pl} className="rounded-[calc(14px*var(--rs))] transition-transform duration-500 group-hover:scale-[1.025]" />
          <span className="absolute left-2 top-2 inline-flex h-6 items-center gap-1 rounded-full bg-black/65 px-2 text-[0.65rem] font-bold uppercase tracking-wide text-white">
            {pl.follow ? (
              <>
                <Podcast size={11} /> подкасты
              </>
            ) : isPodcast(pl) ? (
              "подкасты"
            ) : (
              "музыка"
            )}
          </span>
        </div>
        <div className="mt-2.5 min-w-0 px-0.5">
          <div className="truncate text-[0.92rem] font-semibold">{pl.name}</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
            <span className="truncate">
              {pl.items.length} {plural(pl.items.length, "трек", "трека", "треков")}
              {total ? ` · ${fmtDuration(total, true)}` : ""}
            </span>
            {off > 0 && (
              <span className="inline-flex items-center gap-0.5 text-ok">
                <Download size={11} /> {off === pl.items.length ? "всё офлайн" : `${off}/${pl.items.length}`}
              </span>
            )}
            {missingLocal > 0 && (
              <span className="inline-flex items-center gap-0.5 text-warn" title="Файлы были добавлены на другом устройстве">
                <Smartphone size={11} /> на др. устр. {missingLocal}
              </span>
            )}
          </div>
        </div>
      </button>
      {onPlay && pl.items.length > 0 && (
        <button
          type="button"
          onClick={onPlay}
          aria-label={playing ? "Пауза" : `Слушать ${pl.name}`}
          className="absolute right-4 bottom-[4.35rem] grid h-10 w-10 translate-y-2 scale-75 place-items-center rounded-full bg-tint text-tint-ink opacity-0 shadow-lg transition-[transform,opacity] duration-300 group-hover:translate-y-0 group-hover:scale-100 group-hover:opacity-100 max-lg:hidden"
          style={{ transitionTimingFunction: "var(--spring)" }}
        >
          {playing ? <Pause size={17} fill="currentColor" strokeWidth={0} /> : <Play size={17} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
        </button>
      )}
    </div>
  );
});

/** Компактная мини-плитка плейлиста (плотная сетка 3–6 колонок на телефоне и ПК). */
export const PlaylistCompactCard = memo(function PlaylistCompactCard({
  pl,
  playing,
  cachedIds,
  onOpen,
  onPlay,
  i = 0,
}: {
  pl: Playlist;
  playing?: boolean;
  cachedIds?: Set<string>;
  onOpen: () => void;
  onPlay?: () => void;
  i?: number;
}) {
  const off = offlineCount(pl, cachedIds);
  const del = useDeleteMotion(playlistDeleteKey(pl.id));
  return (
    <div
      data-deleting={del.deleting || undefined}
      className="del-tile tile-air tile-air-compact group relative min-w-0 rise"
      style={{
        ["--i" as string]: Math.min(i, 16),
        ...(del.deleting ? { ["--del-delay" as string]: `${del.delayMs}ms` } : undefined),
      }}
    >
      <button type="button" onClick={onOpen} className="block w-full text-left" aria-label={`Открыть плейлист ${pl.name}`}>
        <div
          className={cn(
            "relative overflow-hidden rounded-[calc(11px*var(--rs))] transition-[box-shadow,transform] duration-300",
            playing && "ring-2 ring-tint-strong ring-offset-2 ring-offset-bg"
          )}
        >
          <PlCover pl={pl} className="rounded-[calc(11px*var(--rs))] transition-transform duration-300 group-hover:scale-[1.03]" />
          {off > 0 && (
            <span className="absolute bottom-1.5 left-1.5 inline-flex h-5 items-center gap-0.5 rounded-full bg-black/68 px-1.5 text-[0.62rem] font-bold text-white">
              <Download size={9} /> {off}
            </span>
          )}
        </div>
        <div className="mt-1.5 min-w-0 px-0.5">
          <div className="truncate text-[0.8rem] font-semibold leading-tight">{pl.name}</div>
          <div className="mt-0.5 truncate text-[0.68rem] text-muted">
            {pl.items.length} {plural(pl.items.length, "трек", "трека", "треков")}
          </div>
        </div>
      </button>
      {onPlay && pl.items.length > 0 && (
        <button
          type="button"
          onClick={onPlay}
          aria-label={playing ? "Пауза" : `Слушать ${pl.name}`}
          className="absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-full bg-tint text-tint-ink opacity-0 shadow-md transition group-hover:opacity-100 max-lg:opacity-95"
        >
          {playing ? <Pause size={13} fill="currentColor" strokeWidth={0} /> : <Play size={13} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
        </button>
      )}
    </div>
  );
});

/** Строка плейлиста (режим списка). */
export const PlaylistRow = memo(function PlaylistRow({
  pl,
  playing,
  cachedIds,
  onOpen,
  onPlay,
  i = 0,
}: {
  pl: Playlist;
  playing?: boolean;
  cachedIds?: Set<string>;
  onOpen: () => void;
  onPlay?: () => void;
  i?: number;
}) {
  const total = pl.items.reduce((a, x) => a + (x.duration ?? 0), 0);
  const off = offlineCount(pl, cachedIds);
  const missingLocal = missingLocalCount(pl, cachedIds);
  const del = useDeleteMotion(playlistDeleteKey(pl.id));
  return (
    <div
      data-deleting={del.deleting || undefined}
      className={cn("del-row row-hover group flex items-center gap-3 rounded-2xl px-2.5 py-2 rise", playing && "bg-tint-soft")}
      style={{
        ["--i" as string]: Math.min(i, 14),
        ...(del.deleting ? { ["--del-delay" as string]: `${del.delayMs}ms` } : undefined),
      }}
    >
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`Открыть плейлист ${pl.name}`}>
        <PlCover pl={pl} size={50} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[0.95rem] font-semibold">{pl.name}</span>
            <span className="tag hidden sm:inline-flex">{pl.follow || isPodcast(pl) ? "подкасты" : "музыка"}</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
            <span>
              {pl.items.length} {plural(pl.items.length, "трек", "трека", "треков")}
            </span>
            {total > 0 && <span>· {fmtDuration(total, true)}</span>}
            {off > 0 && (
              <span className="inline-flex items-center gap-0.5 text-ok">
                · <Download size={11} /> {off === pl.items.length ? "всё офлайн" : `${off}/${pl.items.length}`}
              </span>
            )}
            {missingLocal > 0 && (
              <span className="inline-flex items-center gap-0.5 text-warn">
                · <Smartphone size={11} /> на др. устройстве: {missingLocal}
              </span>
            )}
          </div>
        </div>
      </button>
      {onPlay && pl.items.length > 0 && (
        <button
          type="button"
          onClick={onPlay}
          aria-label={playing ? "Пауза" : `Слушать ${pl.name}`}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-tint text-tint-ink transition active:scale-90"
        >
          {playing ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
        </button>
      )}
      <button type="button" onClick={onOpen} aria-label="Открыть" className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink">
        <ChevronRight size={18} />
      </button>
    </div>
  );
});
