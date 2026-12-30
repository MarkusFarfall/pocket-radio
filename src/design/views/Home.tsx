import { memo, useCallback, useMemo, useState } from "react";
import { BookmarkCheck, Check, Clock, Copy, Ellipsis, Flame, Headphones, Heart, Loader2, Pause, Play, Plus, QrCode, Search, Shuffle, Sparkles, Trash2, Wand2 } from "lucide-react";
import { cn } from "../../utils/cn";
import type { ViewProps } from "../contracts";
import type { PlayStatus, Playlist, SavedTrack, Session, Station } from "../types";
import { trackLabel } from "../../lib/db";
import { itemToStation } from "../../lib/playlistModel";
import { savedTrackDeleteKey, stationDeleteKey, useDeleteMotion } from "../../lib/deleteMotion";
import { addCalendarDays, dayStart, secondsByLocalDay, streakDays, todaySeconds } from "../../lib/stats";
import { Cover } from "../ui/Cover";
import { toast } from "../ui/Modal";
import { PlaylistCard, offlineCount } from "../ui/Playlist";
import { Chip, Eq, PageHeader, SectionTitle, useCountUp } from "../ui/primitives";
import { StationTile } from "../ui/Station";
import { fmtDuration, greeting, hueOf, initials } from "../util";
import { PlanetCard } from "./PlanetCard";

export interface HomeProps extends ViewProps {
  activeStation?: Station | null;
  activeQueue?: string[];
  playStatus?: PlayStatus;
  lastPlayed?: { station: Station; ts: number } | null;
  surpriseBusy?: boolean;
  sessions: Session[];
  playlists: Playlist[];
  savedTracks: SavedTrack[];
  onSurprise: () => void;
  onAddToCatalog?: (s: Station) => void;
  onRemoveFromCatalog?: (s: Station) => void;
  onOpenPlaylist: (id: string) => void;
  onPlayPlaylist?: (pl: Playlist) => void;
  onRemoveTrack: (id: number) => void;
  onOpenGlobe?: () => void;
}

const Rail = ({ children }: { children: React.ReactNode }) => (
  <div className="-mx-4 flex snap-x snap-proximity gap-3.5 overflow-x-auto px-4 pt-1.5 pb-2 no-scrollbar [scroll-padding-left:1rem] [scroll-padding-right:1rem] lg:-mx-10 lg:px-10 lg:[scroll-padding-left:2.5rem] lg:[scroll-padding-right:2.5rem] [&>*]:snap-start [&>*:last-child]:mr-4">{children}</div>
);

function Stat({
  label,
  shortLabel,
  value,
  unit,
  i,
  icon: Icon,
  onClick,
}: {
  label: string;
  shortLabel?: string;
  value: number;
  unit?: string;
  i: number;
  icon?: typeof Clock;
  onClick?: () => void;
}) {
  const v = useCountUp(value);
  const content = (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="eyebrow truncate !text-[0.6rem] !tracking-[0.06em] sm:!text-[0.68rem] sm:!tracking-[0.12em]">
          {shortLabel ? (
            <>
              <span className="sm:hidden">{shortLabel}</span>
              <span className="hidden sm:inline">{label}</span>
            </>
          ) : (
            label
          )}
        </div>
        <div className="mt-1.5 flex items-baseline gap-1 truncate font-display text-[1.25rem] font-bold leading-none tracking-tight tnum sm:mt-2 sm:text-[1.75rem]">
          <span className="truncate">{Math.round(v)}</span>
          {unit && <span className="shrink-0 font-sans text-[0.72rem] font-semibold text-muted sm:text-sm">{unit}</span>}
        </div>
      </div>
      {Icon && (
        <span className="hidden h-9 w-9 shrink-0 place-items-center rounded-2xl bg-tint-soft text-accent sm:grid">
          <Icon size={17} />
        </span>
      )}
    </div>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="card card-hover rise min-w-0 overflow-hidden p-3 text-left transition active:scale-[0.98] sm:p-4"
        style={{ ["--i" as string]: i }}
      >
        {content}
      </button>
    );
  }
  return (
    <div className="card rise min-w-0 overflow-hidden p-3 sm:p-4" style={{ ["--i" as string]: i }}>
      {content}
    </div>
  );
}

const WeekActivityCard = memo(function WeekActivityCard({
  week,
  weekTotal,
  weekMax,
  today0,
  fullWidth,
  onOpenStats,
}: {
  week: { t: number; seconds: number; label: string }[];
  weekTotal: number;
  weekMax: number;
  today0: number;
  fullWidth: boolean;
  onOpenStats: () => void;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const active = hoveredIdx != null ? week[hoveredIdx] : null;
  return (
    <section className={cn("min-w-0", fullWidth && "lg:col-span-2")}>
      <SectionTitle
        eyebrow={active ? `${active.label} · ${fmtDuration(active.seconds, true)}` : "За последние 7 дней"}
        action={
          <button type="button" className="pill-link tnum" onClick={onOpenStats}>
            {fmtDuration(weekTotal, true)} →
          </button>
        }
      >
        Активность
      </SectionTitle>
      <div
        className="card flex h-[calc(100%-3rem)] min-h-44 items-end gap-2.5 p-4 pt-6"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        {week.map((d, i) => {
          const isToday = d.t === today0;
          const isActive = hoveredIdx === i;
          return (
            <button
              key={d.t}
              type="button"
              onMouseEnter={() => setHoveredIdx(i)}
              onClick={() => setHoveredIdx(isActive ? null : i)}
              className="group flex h-full flex-1 flex-col items-center justify-end gap-2"
              title={`${d.label}: ${fmtDuration(d.seconds, true)}`}
              aria-label={`${d.label}: ${fmtDuration(d.seconds, true)}`}
            >
              <div className="flex w-full flex-1 items-end">
                <i
                  className={cn(
                    "block w-full origin-bottom rounded-lg transition-opacity",
                    isToday || isActive ? "bg-tint" : "bg-surface-2 group-hover:bg-tint/60"
                  )}
                  style={{ height: `${Math.max(6, (d.seconds / weekMax) * 100)}%`, animation: `grow-y .9s var(--ease) ${i * 70}ms both` }}
                />
              </div>
              <span className={cn("text-[0.7rem] font-semibold uppercase", isToday || isActive ? "text-ink" : "text-muted")}>
                {d.label}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
});

function copyText(text: string, okMsg: string) {
  navigator.clipboard
    .writeText(text)
    .then(() => toast(okMsg, "ok"))
    .catch(() => toast("Не удалось скопировать", "error"));
}

function HomePickRow({
  s,
  playing,
  onPlay,
}: {
  s: Station;
  playing: boolean;
  onPlay: () => void;
}) {
  const del = useDeleteMotion(stationDeleteKey(s.id));
  return (
    <button
      type="button"
      data-deleting={del.deleting || undefined}
      style={del.deleting ? { ["--del-delay" as string]: `${del.delayMs}ms` } : undefined}
      onClick={onPlay}
      className="del-row row-hover group flex w-full min-w-0 items-center gap-3.5 px-3.5 py-3 text-left"
    >
      <Cover s={s} size={52} radius={26} playing={playing} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.95rem] font-semibold">{s.name}</span>
        <span className="block truncate text-xs text-muted">{[s.genre, s.mood, s.city].filter(Boolean).join(" · ") || "В вашем каталоге"}</span>
      </span>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-2 text-ink transition group-hover:bg-tint group-hover:text-tint-ink">
        <Play size={14} fill="currentColor" strokeWidth={0} className="ml-0.5" />
      </span>
    </button>
  );
}

function SavedTrackRow({
  t,
  playing,
  onPlay,
  onRemove,
}: {
  t: SavedTrack;
  playing?: boolean;
  onPlay?: () => void;
  onRemove: (id: number) => void;
}) {
  const del = useDeleteMotion(savedTrackDeleteKey(t.id ?? t.title));
  const label = trackLabel(t);
  return (
    <div
      data-deleting={del.deleting || undefined}
      style={del.deleting ? { ["--del-delay" as string]: `${del.delayMs}ms` } : undefined}
      className="del-row row-hover flex items-center gap-3 px-3.5 py-2.5"
    >
      <Cover s={{ name: t.title, logo: t.logo, url: t.url }} size={46} radius={24} playing={playing} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[0.95rem] font-semibold">{t.title}</div>
        <div className="truncate text-xs text-muted">
          {t.artist ? `${t.artist} · ` : ""}
          {t.station}
        </div>
      </div>
      {t.url && onPlay && (
        <button
          type="button"
          className="grid h-9 w-9 place-items-center rounded-full bg-tint-soft text-tint transition hover:bg-tint hover:text-tint-ink active:scale-95"
          aria-label={playing ? `Пауза: ${t.title}` : `Слушать: ${t.title}`}
          title="Слушать"
          onClick={onPlay}
        >
          {playing ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
        </button>
      )}
      <a
        className="grid h-9 w-9 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink"
        href={`https://www.youtube.com/results?search_query=${encodeURIComponent(label)}`}
        target="_blank"
        rel="noreferrer"
        aria-label="Найти на YouTube"
        title="Найти на YouTube"
      >
        <Search size={16} />
      </a>
      <button
        type="button"
        className="grid h-9 w-9 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink"
        aria-label="Копировать"
        onClick={() => copyText(label, "Скопировано")}
      >
        <Copy size={16} />
      </button>
      <button
        type="button"
        className="grid h-9 w-9 place-items-center rounded-full text-muted transition hover:bg-bad/10 hover:text-bad"
        aria-label="Удалить"
        onClick={() => t.id !== undefined && onRemove(t.id)}
      >
        <Trash2 size={16} />
      </button>
    </div>
  );
}

const cleanUrl = (u?: string | null) => (u ?? "").trim().replace(/\/+$/, "").toLowerCase();

export const Home = memo(function Home(props: HomeProps) {
  const { stations, activeStation, activeQueue, playStatus, lastPlayed, surpriseBusy, online, cachedIds, onPlay, onMore, onAdd, onScan, onDemo, go, nowId, nowPlaying, onFav, sessions, playlists, savedTracks, onOpenGlobe } = props;
  const [spin, setSpin] = useState(false);
  const [justAddedUrl, setJustAddedUrl] = useState<string | null>(null);
  const recent = useMemo(() => stations.filter((s) => s.lastPlayedAt).sort((a, b) => b.lastPlayedAt! - a.lastPlayedAt!), [stations]);
  const favs = useMemo(() => stations.filter((s) => s.favorite), [stations]);
  const picks = useMemo(() => stations.filter((s) => !s.favorite && s.kind !== "vod").sort((a, b) => b.plays - a.plays).slice(0, 4), [stations]);
  const episodes = useMemo(() => stations.filter((s) => s.kind === "vod"), [stations]);
  const allStationIds = useMemo(() => stations.map((x) => x.id), [stations]);
  const favIds = useMemo(() => favs.map((x) => x.id), [favs]);
  const pickIds = useMemo(() => picks.map((x) => x.id), [picks]);
  const episodeIds = useMemo(() => episodes.map((x) => x.id), [episodes]);
  const nonEmptyPlaylists = useMemo(() => playlists.filter((p) => p.items.length > 0), [playlists]);
  const offlinePlaylists = useMemo(
    () => nonEmptyPlaylists.filter((p) => offlineCount(p, cachedIds) > 0),
    [nonEmptyPlaylists, cachedIds]
  );
  const { stationById, stationByUrl } = useMemo(() => {
    const byId = new Map<string, Station>();
    const byUrl = new Map<string, Station>();
    for (const s of stations) {
      byId.set(s.id, s);
      if (s.url) {
        const key = cleanUrl(s.url);
        if (!byUrl.has(key)) byUrl.set(key, s);
      }
    }
    return { stationById: byId, stationByUrl: byUrl };
  }, [stations]);
  const today0 = dayStart(Date.now());
  const week = useMemo(() => {
    const start = addCalendarDays(today0, -6);
    const end = addCalendarDays(today0, 1);
    const byDay = secondsByLocalDay(sessions, start, end);
    return Array.from({ length: 7 }, (_, i) => {
      const t = addCalendarDays(start, i);
      return {
        t,
        seconds: byDay.get(t) ?? 0,
        label: new Date(t).toLocaleDateString("ru", { weekday: "short" }),
      };
    });
  }, [sessions, today0]);
  const today = useMemo(() => todaySeconds(sessions), [sessions]);
  const streak = useMemo(() => streakDays(sessions), [sessions]);
  const weekTotal = useMemo(() => week.reduce((a, d) => a + d.seconds, 0), [week]);
  const weekMax = useMemo(() => Math.max(...week.map((d) => d.seconds), 1), [week]);
  const [allTracks, setAllTracks] = useState(false);

  const findCatalogMatch = useCallback(
    (st?: Station | null) =>
      st ? (stationById.get(st.id) ?? (st.url ? stationByUrl.get(cleanUrl(st.url)) : undefined)) : undefined,
    [stationById, stationByUrl]
  );

  const liveCandidate = activeStation && !activeStation.id.startsWith("ambient:") ? activeStation : null;
  const lastCandidate = useMemo(() => {
    const lp = lastPlayed && !lastPlayed.station.id.startsWith("ambient:") ? lastPlayed : null;
    const catTop = recent[0];
    if (lp && (!catTop || lp.ts >= (catTop.lastPlayedAt ?? 0))) {
      const matched = findCatalogMatch(lp.station);
      let plLogo: string | undefined;
      if (lp.station.id.startsWith("pli:")) {
        const itemId = lp.station.id.slice(4);
        const pl = playlists.find((p) => p.items.some((it) => it.id === itemId));
        plLogo = pl?.items.find((it) => it.id === itemId)?.logo || pl?.cover || pl?.follow?.art;
      }
      const logo = matched?.logo || lp.station.logo || plLogo;
      if (matched) return { ...lp.station, ...matched, logo };
      return logo && logo !== lp.station.logo ? { ...lp.station, logo } : lp.station;
    }
    return catTop ?? null;
  }, [lastPlayed, recent, findCatalogMatch, playlists]);

  const hero = liveCandidate ?? lastCandidate ?? favs[0] ?? stations[0];
  if (!hero) return <HomeEmpty onAdd={onAdd} onScan={onScan} onDemo={onDemo} onFind={() => go("discover")} onSurprise={props.onSurprise} />;

  const heroCatalogStation = findCatalogMatch(hero);
  const heroInCatalog = !!heroCatalogStation;
  const heroUrlKey = cleanUrl(hero.url);
  const canToggleJustAdded = heroInCatalog && !!heroUrlKey && justAddedUrl === heroUrlKey && !!props.onRemoveFromCatalog;
  const defaultQueue = recent.length ? recent.map((s) => s.id) : favIds.length ? favIds : allStationIds;
  const heroQueue = liveCandidate && hero.id === liveCandidate.id && activeQueue?.length ? activeQueue : defaultQueue.length ? defaultQueue : [hero.id];
  const otherRecent = recent.filter((s) => s.id !== hero.id && (!hero.url || cleanUrl(s.url) !== heroUrlKey)).slice(0, 3);
  const heroCurrent = !!nowId && (nowId === hero.id || (!!activeStation?.url && cleanUrl(activeStation.url) === heroUrlKey));
  const heroLoading = heroCurrent && playStatus === "loading";
  const heroNow = heroCurrent && (playStatus ? playStatus === "playing" : nowPlaying);
  const hasPlayedBefore = !!(liveCandidate || lastCandidate);
  const isSpinning = spin || !!surpriseBusy;
  const tracks = allTracks ? savedTracks : savedTracks.slice(0, 4);
  const surprise = () => {
    setSpin(true);
    props.onSurprise();
    setTimeout(() => setSpin(false), 450);
  };
  const T = (s: Station, q = allStationIds) => ({
    s,
    current: nowId === s.id,
    playing: nowId === s.id && nowPlaying,
    cached: cachedIds.has(s.id),
    onPlay: () => onPlay(s, q),
    onMore: () => onMore(s),
    onFav: onFav ? () => onFav(s) : undefined,
  });

  return (
    <div className="space-y-10 lg:space-y-12">
      <PageHeader
        eyebrow={new Date().toLocaleDateString("ru", { weekday: "long", day: "numeric", month: "long" })}
        title={greeting()}
        subtitle={online ? "Продолжим с того места, где остановились?" : "Нет сети: доступны скачанные плейлисты и станции из локальной сети."}
        actions={
          <button type="button" onClick={surprise} className="btn btn-ghost" disabled={isSpinning}>
            <Shuffle size={17} className={cn(isSpinning && "animate-spin")} /> {surpriseBusy ? "Ищем…" : "Удиви меня"}
          </button>
        }
      />

      {!online && offlinePlaylists.length > 0 && (
        <section className="rise" style={{ ["--i" as string]: 0 }}>
          <SectionTitle
            eyebrow="Скачано на устройство"
            action={
              <button type="button" className="pill-link" onClick={() => go("playlists")}>
                Музыка офлайн →
              </button>
            }
          >
            <span className="inline-flex items-center gap-2">
              <Headphones size={20} className="text-ok" /> Готово без интернета
            </span>
          </SectionTitle>
          <Rail>
            {offlinePlaylists.map((pl, i) => (
              <div key={pl.id} className="w-[9.4rem] shrink-0 md:w-[11rem]">
                <PlaylistCard
                  pl={pl}
                  i={i}
                  cachedIds={props.cachedIds}
                  onOpen={() => props.onOpenPlaylist(pl.id)}
                  onPlay={props.onPlayPlaylist ? () => props.onPlayPlaylist!(pl) : undefined}
                />
              </div>
            ))}
          </Rail>
        </section>
      )}

      {/* ---------- «Продолжить» ---------- */}
      <section data-home-hero className="hero rise relative overflow-hidden rounded-[32px] p-5 transition-colors duration-700 md:p-8" style={{ ["--h" as string]: hueOf(hero.name), ["--i" as string]: 1 }}>
        <div className="rings-bg pointer-events-none absolute inset-0" />
        {hero.logo && /^(https?:|data:|blob:|\/)/.test(hero.logo) && (
          <img
            src={hero.logo}
            alt=""
            aria-hidden
            loading="lazy"
            decoding="async"
            className="pointer-events-none absolute -right-12 -top-12 h-72 w-72 rounded-full object-cover opacity-[0.18] blur-3xl saturate-150 transition-opacity duration-700 md:h-96 md:w-96"
          />
        )}
        <span className="pointer-events-none absolute -bottom-8 right-2 select-none font-display text-[10rem] font-extrabold uppercase leading-none tracking-tighter opacity-[0.05] md:hidden" aria-hidden>
          {initials(hero.name)}
        </span>
        {/* На телефоне кнопка «⋯» аккуратно вынесена в правый верхний угол карточки */}
        <button
          type="button"
          onClick={() => onMore(heroCatalogStation ?? hero)}
          className="absolute right-3.5 top-3.5 z-10 grid h-9 w-9 place-items-center rounded-full bg-current/10 transition hover:bg-current/18 active:scale-90 md:hidden"
          aria-label="Действия со станцией"
        >
          <Ellipsis size={19} />
        </button>
        <div className="relative flex flex-col gap-5 md:flex-row md:items-center md:gap-8">
          <div className="min-w-0 md:flex md:flex-1 md:items-center md:gap-7">
            <div className="flex items-center gap-4 md:contents">
              <Cover s={hero} size={124} radius={26} playing={heroNow} className="!size-[5.5rem] shrink-0 shadow-[0_24px_44px_-18px_rgb(0_0_0/0.45)] sm:!size-[6.5rem] md:!size-[9.5rem]" />
              <div className="min-w-0 flex-1 pr-9 md:pr-0">
                <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-current/[0.11] px-2.5 py-1 text-[0.68rem] font-extrabold uppercase tracking-[0.14em] md:mb-2.5">
                  {heroLoading ? (
                    <>
                      <Loader2 size={12} className="animate-spin" /> Подключаемся…
                    </>
                  ) : heroNow ? (
                    <>
                      <Eq active className="!h-2.5" /> В эфире сейчас
                    </>
                  ) : hasPlayedBefore ? (
                    "Продолжить"
                  ) : (
                    "Для начала"
                  )}
                </div>
                <h2 className="line-clamp-2 break-words [overflow-wrap:break-word] font-display text-[1.35rem] font-bold leading-[1.08] tracking-[-0.035em] sm:text-[1.65rem] md:line-clamp-none md:text-[clamp(1.6rem,3.6vw,2.4rem)]">
                  {hero.name}
                </h2>
                <p className="mt-1.5 line-clamp-2 text-sm opacity-75 md:mt-2 md:text-base">{[hero.genre, hero.city].filter(Boolean).join(" · ")}</p>
                {/* На ПК кнопки остаются под заголовком, на телефоне — вынесены на всю ширину ниже */}
                <div className="mt-4 hidden flex-wrap items-center gap-2 md:flex">
                  <button
                    type="button"
                    onClick={() => onPlay(hero, heroQueue)}
                    className="btn btn-lg btn-pill bg-[oklch(0.2_0.05_var(--h))] text-[oklch(0.96_0.04_var(--h))] shadow-[0_10px_24px_-10px_rgb(0_0_0/0.45)] dark:bg-[oklch(0.96_0.04_var(--h))] dark:text-[oklch(0.22_0.05_var(--h))]"
                  >
                    {heroLoading ? (
                      <Loader2 size={18} className="animate-spin" />
                    ) : heroNow ? (
                      <Pause size={18} fill="currentColor" strokeWidth={0} />
                    ) : (
                      <Play size={18} fill="currentColor" strokeWidth={0} />
                    )}
                    {heroLoading ? "Подключение…" : heroNow ? "Пауза" : hero.kind === "vod" ? "Продолжить" : "Слушать"}
                  </button>
                  {!heroInCatalog && !hero.id.startsWith("pli:") && props.onAddToCatalog && (
                    <button
                      type="button"
                      onClick={() => {
                        setJustAddedUrl(heroUrlKey);
                        props.onAddToCatalog!(hero);
                      }}
                      className="btn btn-lg btn-pill bg-current/12"
                    >
                      <Plus size={18} /> В каталог
                    </button>
                  )}
                  {canToggleJustAdded && heroCatalogStation && (
                    <button
                      type="button"
                      onClick={() => {
                        setJustAddedUrl(null);
                        props.onRemoveFromCatalog!(heroCatalogStation);
                      }}
                      title="Нажмите, чтобы убрать из каталога"
                      className="btn btn-lg btn-pill bg-current/12"
                    >
                      <Check size={18} /> В каталоге
                    </button>
                  )}
                  <button type="button" onClick={() => onMore(heroCatalogStation ?? hero)} className="btn btn-lg btn-pill btn-icon bg-current/10" aria-label="Действия">
                    <Ellipsis size={20} />
                  </button>
                </div>
              </div>
            </div>
            {/* Мобильный ряд кнопок во всю ширину карточки */}
            <div className="mt-4 flex flex-wrap items-center gap-2 md:hidden">
              <button
                type="button"
                onClick={() => onPlay(hero, heroQueue)}
                className="btn btn-pill flex-1 bg-[oklch(0.2_0.05_var(--h))] text-[oklch(0.96_0.04_var(--h))] shadow-[0_10px_24px_-10px_rgb(0_0_0/0.45)] dark:bg-[oklch(0.96_0.04_var(--h))] dark:text-[oklch(0.22_0.05_var(--h))]"
              >
                {heroLoading ? (
                  <Loader2 size={17} className="animate-spin" />
                ) : heroNow ? (
                  <Pause size={17} fill="currentColor" strokeWidth={0} />
                ) : (
                  <Play size={17} fill="currentColor" strokeWidth={0} />
                )}
                {heroLoading ? "Подключение…" : heroNow ? "Пауза" : hero.kind === "vod" ? "Продолжить" : "Слушать"}
              </button>
              {!heroInCatalog && !hero.id.startsWith("pli:") && props.onAddToCatalog && (
                <button
                  type="button"
                  onClick={() => {
                    setJustAddedUrl(heroUrlKey);
                    props.onAddToCatalog!(hero);
                  }}
                  className="btn btn-pill bg-current/12 px-4"
                >
                  <Plus size={17} /> В каталог
                </button>
              )}
              {canToggleJustAdded && heroCatalogStation && (
                <button
                  type="button"
                  onClick={() => {
                    setJustAddedUrl(null);
                    props.onRemoveFromCatalog!(heroCatalogStation);
                  }}
                  title="Нажмите, чтобы убрать из каталога"
                  className="btn btn-pill bg-current/12 px-4"
                >
                  <Check size={17} /> В каталоге
                </button>
              )}
            </div>
          </div>
          {otherRecent.length > 0 && (
            <div className="relative hidden w-[17.5rem] shrink-0 rounded-3xl border border-current/10 bg-current/[0.08] p-2 md:block">
              <div className="eyebrow !text-current px-2.5 pb-1 pt-2 opacity-60">Недавно</div>
              {otherRecent.map((s) => (
                <button key={s.id} type="button" onClick={() => onPlay(s, defaultQueue.length ? defaultQueue : [s.id])} className="group flex w-full items-center gap-3 rounded-2xl p-2 text-left transition hover:bg-current/12">
                  <Cover s={s} size={40} radius={26} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{s.name}</span>
                    <span className="block truncate text-xs opacity-65">{s.genre}</span>
                  </span>
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-current/12 opacity-0 transition-opacity duration-150 group-hover:opacity-100" aria-hidden>
                    <Play size={12} fill="currentColor" strokeWidth={0} className="translate-x-[0.5px]" />
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ---------- мобильный ряд «Недавно» ---------- */}
      {otherRecent.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-0.5 no-scrollbar md:hidden">
          {otherRecent.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onPlay(s, defaultQueue.length ? defaultQueue : [s.id])}
              className="card card-hover flex shrink-0 items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left"
            >
              <Cover s={s} size={34} radius={20} />
              <span className="max-w-[9rem] truncate text-xs font-semibold">{s.name}</span>
            </button>
          ))}
        </div>
      )}

      {/* ---------- сегодня ---------- */}
      <section className="grid grid-cols-3 gap-2 sm:gap-3">
        <Stat
          label="Сегодня"
          value={today >= 7200 ? Math.round((today / 3600) * 10) / 10 : Math.round(today / 60)}
          unit={today >= 7200 ? "ч" : "мин"}
          icon={Clock}
          i={2}
          onClick={() => go("stats")}
        />
        <Stat label="Серия" value={streak} unit="дн." icon={Flame} i={3} onClick={() => go("stats")} />
        <Stat label="В избранном" shortLabel="Избранное" value={favs.length} unit="ст." icon={Heart} i={4} onClick={() => go("catalog")} />
      </section>

      {/* ---------- радио планета (мини-витрина глобуса) ---------- */}
      {onOpenGlobe && <PlanetCard onOpen={onOpenGlobe} />}

      {favs.length > 0 && (
        <section>
          <SectionTitle eyebrow="Всегда под рукой" action={<button type="button" className="pill-link" onClick={() => go("catalog")}>Весь каталог →</button>}>
            Избранное
          </SectionTitle>
          <Rail>
            {favs.map((s, i) => (
              <div key={s.id} className="w-[8.6rem] shrink-0 md:w-[9.8rem]">
                <StationTile {...T(s, favIds)} i={i} />
              </div>
            ))}
          </Rail>
        </section>
      )}

      <div className="grid gap-10 lg:grid-cols-2 lg:gap-8">
        {picks.length > 0 && (
          <section className="min-w-0">
            <SectionTitle eyebrow="По вашим привычкам">Выбор для вас</SectionTitle>
            <div className="card divide-y divide-line overflow-hidden">
              {picks.map((s) => (
                <HomePickRow
                  key={s.id}
                  s={s}
                  playing={!!(nowId === s.id && nowPlaying)}
                  onPlay={() => onPlay(s, pickIds)}
                />
              ))}
            </div>
          </section>
        )}
        <WeekActivityCard
          week={week}
          weekTotal={weekTotal}
          weekMax={weekMax}
          today0={today0}
          fullWidth={!picks.length}
          onOpenStats={() => go("stats")}
        />
      </div>

      {nonEmptyPlaylists.length > 0 && (
        <section>
          <SectionTitle eyebrow="Онлайн и локально" action={<button type="button" className="pill-link" onClick={() => go("playlists")}>Все плейлисты →</button>}>
            Плейлисты
          </SectionTitle>
          <Rail>
            {nonEmptyPlaylists.map((pl, i) => (
              <div key={pl.id} className="w-[9.4rem] shrink-0 md:w-[11rem]">
                <PlaylistCard pl={pl} i={i} cachedIds={props.cachedIds} onOpen={() => props.onOpenPlaylist(pl.id)} onPlay={props.onPlayPlaylist ? () => props.onPlayPlaylist!(pl) : undefined} />
              </div>
            ))}
          </Rail>
        </section>
      )}

      {episodes.length > 0 && (
        <section>
          <SectionTitle eyebrow="С места, где остановились">Подкасты и выпуски</SectionTitle>
          <div className="grid gap-3 md:grid-cols-2">
            {episodes.map((s) => {
              const pos = s.resumePos ?? 0;
              return (
                <button type="button" key={s.id} onClick={() => onPlay(s, episodeIds)} className="card card-hover flex items-center gap-4 p-3 text-left">
                  <Cover s={s} size={64} radius={22} playing={nowId === s.id && nowPlaying} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{s.name}</span>
                    <span className="mt-1 block text-xs text-muted">
                      {pos > 0 ? `Продолжить с ${fmtDuration(pos, true)}` : s.city || "Выпуск"}
                    </span>
                  </span>
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-tint text-tint-ink">
                    <Play size={16} fill="currentColor" strokeWidth={0} className="ml-0.5" />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {savedTracks.length > 0 && (
        <section>
          <SectionTitle
            eyebrow="Услышали и сохранили"
            action={
              <span className="inline-flex items-center gap-1">
                <button type="button" className="pill-link" onClick={() => go("tracks")}>
                  Все треки →
                </button>
                <button
                  type="button"
                  className="pill-link"
                  onClick={() => copyText(savedTracks.map((t) => trackLabel(t)).join("\n"), "Список треков скопирован")}
                >
                  <Copy size={14} /> Скопировать
                </button>
              </span>
            }
          >
            <span className="inline-flex items-center gap-2">
              <BookmarkCheck size={20} className="text-accent" /> Сохранённые треки
            </span>
          </SectionTitle>
          <div className="card divide-y divide-line overflow-hidden">
            {tracks.map((t) => {
              const st = t.url
                ? itemToStation({
                    id: `trk:${t.id ?? t.title}`,
                    title: t.title,
                    subtitle: t.artist,
                    url: t.url,
                    kind: "vod",
                    logo: t.logo,
                    addedAt: t.ts,
                  })
                : null;
              return (
                <SavedTrackRow
                  key={t.id ?? t.title}
                  t={t}
                  playing={!!st && nowId === st.id && nowPlaying}
                  onPlay={st ? () => onPlay(st, [st.id]) : undefined}
                  onRemove={props.onRemoveTrack}
                />
              );
            })}
          </div>
          {savedTracks.length > 4 && (
            <button type="button" className="pill-link mt-3" onClick={() => setAllTracks(!allTracks)}>
              {allTracks ? "Свернуть" : `Показать все (${savedTracks.length})`}
            </button>
          )}
        </section>
      )}
      <button
        type="button"
        onClick={() => go("discover")}
        className="flex items-center gap-2 pt-2 text-left text-xs text-muted transition hover:text-ink"
      >
        <Flame size={13} className="shrink-0 text-accent" />
        <span>Больше музыки и подкастов — в разделе «Найти»: паки, поиск по миру, подкасты и офлайн-музыка →</span>
      </button>
    </div>
  );
});

/** Декоративный глобус: меридианы, параллели и орбита — вход в поиск станций по миру. */
function PlanetArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 200" fill="none" aria-hidden className={className}>
      <circle cx="100" cy="100" r="56" stroke="currentColor" strokeWidth="2" />
      <ellipse cx="100" cy="100" rx="24" ry="56" stroke="currentColor" strokeWidth="1.4" opacity="0.7" />
      <ellipse cx="100" cy="100" rx="44" ry="56" stroke="currentColor" strokeWidth="1.2" opacity="0.45" />
      <path d="M44 100h112" stroke="currentColor" strokeWidth="1.4" opacity="0.7" />
      <path d="M52 74h96M52 126h96" stroke="currentColor" strokeWidth="1.2" opacity="0.45" />
      <ellipse cx="100" cy="100" rx="84" ry="30" stroke="currentColor" strokeWidth="1.2" opacity="0.4" transform="rotate(-18 100 100)" />
      <circle cx="164" cy="54" r="4" fill="currentColor" opacity="0.8" />
      <circle cx="24" cy="148" r="3" fill="currentColor" opacity="0.6" />
      <circle cx="176" cy="132" r="2.5" fill="currentColor" opacity="0.5" />
    </svg>
  );
}

/** Пустая главная: каталог ещё не собран. */
export function HomeEmpty({
  onAdd, onScan, onDemo, onSurprise, onFind,
}: {
  onAdd: () => void;
  onScan: () => void;
  onDemo: () => void;
  onSurprise?: () => void;
  onFind?: (payload?: { q?: string; tag?: string; country?: string }) => void;
}) {
  const cards = [
    { icon: Wand2, title: "Быстрый старт", text: "Проверенные станции на любой вкус — одним нажатием.", run: onDemo, primary: true },
    ...(onSurprise ? [{ icon: Shuffle, title: "Случайная станция", text: "Включить случайную станцию из мирового каталога.", run: onSurprise }] : []),
    { icon: Plus, title: "Свой адрес потока", text: "Вставьте ссылку на Icecast, Shoutcast, HLS или mp3.", run: onAdd },
    { icon: QrCode, title: "Сканировать QR", text: "Получите станцию с другого устройства за секунду.", run: onScan },
  ];
  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Каталог пуст" title={greeting()} subtitle="Здесь будет ваше радио. Выберите, с чего начать." />
      <section className="hero relative overflow-hidden rounded-[32px] p-7 md:p-12" style={{ ["--h" as string]: 118 }}>
        <div className="rings-bg pointer-events-none absolute inset-0" />
        <PlanetArt className="absolute -top-6 -right-4 w-52 text-ink opacity-[0.16] md:-right-2 md:w-72" />
        <div className="relative max-w-lg">
          <Sparkles size={26} />
          <h2 className="mt-4 font-display text-3xl font-bold leading-[1.05] tracking-[-0.035em] md:text-5xl">
            Тишина.
            <br />
            Давайте это исправим.
          </h2>
          <p className="mt-4 text-[0.95rem] opacity-75">Станции, подкасты и музыка работают в одном плеере — и продолжают играть, когда пропадает интернет.</p>
          {onFind && (
            <div className="mt-6 space-y-2.5">
              <button
                type="button"
                onClick={() => onFind()}
                className="btn btn-tint !px-5 !py-3 text-base"
              >
                <Search size={18} /> Найти станцию
              </button>
              <div className="flex flex-wrap gap-1.5">
                {([
                  ["Популярное", {}],
                  ["Из России", { country: "RU" }],
                  ["Джаз", { tag: "jazz" }],
                  ["Lo-Fi", { tag: "lofi" }],
                  ["Новости", { tag: "news" }],
                ] as [string, { q?: string; tag?: string; country?: string }][]).map(([label, payload]) => (
                  <Chip key={label} onClick={() => onFind(payload)}>
                    {label}
                  </Chip>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
      <div className={cn("grid gap-3", cards.length === 4 ? "sm:grid-cols-2 lg:grid-cols-4" : "md:grid-cols-3")}>
        {cards.map((c, i) => (
          <button key={c.title} type="button" onClick={c.run} className={cn("card card-hover rise p-5 text-left", c.primary && "hero-soft !border-accent/25")} style={{ ["--i" as string]: i + 2 }}>
            <span className={cn("grid h-12 w-12 place-items-center rounded-2xl", c.primary ? "bg-tint text-tint-ink" : "bg-surface-2")}>
              <c.icon size={22} />
            </span>
            <span className="mt-4 block font-display text-lg font-bold tracking-tight">{c.title}</span>
            <span className={cn("mt-1 block text-sm leading-relaxed", c.primary ? "opacity-70" : "text-muted")}>{c.text}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
