import { Download, Pause, Play, Podcast } from "lucide-react";
import { cn } from "../../utils/cn";
import type { Playlist } from "../types";
import { fmtDuration, plural } from "../util";
import { Cover } from "./Cover";

import { playableOffline } from "../../lib/playlists";

export const isPodcast = (p: Playlist) => !!p.follow || (p.items.length > 0 && p.items.every((i) => i.genre === "Подкасты"));
export const offlineCount = (p: Playlist, cachedIds?: Set<string>) =>
  p.items.filter((i) => (cachedIds ? playableOffline(i, cachedIds) : Boolean((i as { offline?: boolean }).offline || i.local))).length;

/** Обложка плейлиста: своя картинка → мозаика 2×2 из логотипов → одна плашка → значок. */
export function PlCover({ pl, size = "fill", className }: { pl: Pick<Playlist, "name" | "items" | "cover" | "follow">; size?: number | "fill"; className?: string }) {
  const logos = pl.items.map((i) => i.logo).filter(Boolean) as string[];
  const podcast = !!pl.follow;
  const box = size === "fill" ? { width: "100%", aspectRatio: "1" } : { width: size, height: size };
  if (pl.cover) return <Cover s={{ name: pl.name, logo: pl.cover }} size={size} className={className} />;
  if (logos.length >= 4)
    return (
      <div className={cn("grid shrink-0 grid-cols-2 gap-[2px] overflow-hidden bg-surface-2", className)} style={{ ...box, borderRadius: "calc(24% * var(--rs))" }}>
        {logos.slice(0, 4).map((l, i) => <Cover key={i} s={{ name: pl.name + i, logo: l }} size="fill" radius={0} />)}
      </div>
    );
  return <Cover s={{ name: pl.name, logo: logos[0], icon: podcast ? "g:podcast" : "g:music2" }} size={size} className={className} />;
}

export function PlaylistCard({ pl, playing, onOpen, onPlay, i = 0, className }: { pl: Playlist; playing?: boolean; onOpen: () => void; onPlay?: () => void; i?: number; className?: string }) {
  const total = pl.items.reduce((a, x) => a + (x.duration ?? 0), 0);
  const off = offlineCount(pl);
  return (
    <div className={cn("group relative rise", className)} style={{ ["--i" as string]: Math.min(i, 12) }}>
      <button onClick={onOpen} className="block w-full text-left" aria-label={`Открыть плейлист ${pl.name}`}>
        <div className="relative">
          <PlCover pl={pl} className="transition-transform duration-500 group-hover:scale-[1.025]" />
          <span className="absolute left-2 top-2 inline-flex h-6 items-center gap-1 rounded-full bg-black/55 px-2 text-[0.65rem] font-bold uppercase tracking-wide text-white backdrop-blur">
            {pl.follow ? <><Podcast size={11} /> подкасты</> : isPodcast(pl) ? "подкасты" : "музыка"}
          </span>
        </div>
        <div className="mt-2.5 min-w-0 px-0.5">
          <div className="truncate text-[0.95rem] font-semibold">{pl.name}</div>
          <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted">
            {pl.items.length} {plural(pl.items.length, "трек", "трека", "треков")}{total ? ` · ${fmtDuration(total, true)}` : ""}
            {off > 0 && <span className="inline-flex items-center gap-0.5 text-ok"><Download size={11} /> {off === pl.items.length ? "всё офлайн" : `${off}/${pl.items.length}`}</span>}
          </div>
        </div>
      </button>
      {onPlay && pl.items.length > 0 && (
        <button onClick={onPlay} aria-label={playing ? "Пауза" : "Слушать"} className="absolute right-2 top-[calc(100%-5.6rem)] grid h-11 w-11 translate-y-2 scale-75 place-items-center rounded-full bg-tint text-tint-ink opacity-0 shadow-lg transition-all duration-300 group-hover:translate-y-0 group-hover:scale-100 group-hover:opacity-100 max-lg:hidden" style={{ transitionTimingFunction: "var(--spring)" }}>
          {playing ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
        </button>
      )}
    </div>
  );
}
