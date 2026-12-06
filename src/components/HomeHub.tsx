import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  ArrowUpRight,
  BookmarkPlus,
  ChartColumn,
  Compass,
  Download,
  Heart,
  House,
  Loader2,
  Pause,
  Play,
  Plus,
  QrCode,
  Radio,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import type { Playlist, PlaylistItem, Session, Station } from "../lib/types";
import type { ViewProps } from "../views/shared";
import { Cover, btnGhost, btnPrimary } from "./ui";

/** «30 с» / «2 мин» — компактный формат для индикатора задержки. */
function fmtDelay(sec: number): string {
  if (sec < 60) return `${Math.round(sec)} с`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return s ? `${m}:${String(s).padStart(2, "0")} мин` : `${m} мин`;
}
import { KindBadge } from "./kind";
import { EqualizerPanel } from "./EqualizerPanel";
import { PlaylistArtwork } from "./PlaylistArtwork";
import { player, usePlayer } from "../lib/player";
import { equalizerPresetName } from "../lib/equalizer";
import { saveTrack, toggleFavorite } from "../lib/db";
import { installStarter } from "../lib/starter";
import { gotoPlaylist } from "../lib/picker";
import { itemStationId, itemToStation, loadProgress, playlistSeconds, usePlaylists } from "../lib/playlists";
import { fmtClock, fmtDuration, isLanUrl } from "../lib/templates";
import { addCalendarDays, dayStart, secondsByLocalDay, secondsInRange } from "../lib/stats";
import { toast } from "../lib/toast";
import { cn } from "../utils/cn";

function isReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return (
    document.documentElement.dataset.motion === "reduced" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Кинетический потоковый блок: спектр с физикой затухания, провод данных с пакетами и статус чипы. */
export function HomeStreamScope({
  active,
  loading,
  bitrate,
  kind,
  className,
}: {
  active: boolean;
  loading?: boolean;
  bitrate?: number;
  kind?: string;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef({ active, loading: !!loading });
  stateRef.current = { active, loading: !!loading };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Физика полос: у каждой своя атака/затухание и «жанровая» полоса пиков.
    let raf = 0;
    let t = 0;
    const BARS = 44;
    const energy = new Float32Array(BARS);
    const velocity = new Float32Array(BARS);
    const bias = new Float32Array(BARS);
    for (let i = 0; i < BARS; i++) {
      const f = i / (BARS - 1);
      bias[i] = Math.exp(-((f - 0.28) * (f - 0.28)) / 0.09) * 0.85 + Math.exp(-((f - 0.72) * (f - 0.72)) / 0.05) * 0.5;
    }

    const draw = (staticOnly: boolean) => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(120, Math.floor(rect.width));
      const h = Math.max(40, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const cs = getComputedStyle(document.documentElement);
      const accent = cs.getPropertyValue("--accent").trim() || "#e4532b";
      const dark = document.documentElement.classList.contains("dark");
      const idle = dark ? "rgba(255,255,255,0.14)" : "rgba(28,25,20,0.13)";
      const s = stateRef.current;
      const busy = s.active && !s.loading;

      if (!staticOnly) t += busy ? 0.055 : 0.012;

      for (let i = 0; i < BARS; i++) {
        const x = (i + 0.5) * (w / BARS);
        const bw = Math.max(2, w / BARS - 3);
        let target: number;
        if (s.loading) {
          // Буферизация: низкая ровная полка с редкими вспышками ожидания
          target = 0.16 + (Math.sin(t * 2.4 + i * 0.55) > 0.86 ? 0.35 : 0);
        } else if (s.active) {
          const kick = busy ? 1 : 0.4;
          const harmonics =
            Math.sin(t * 1.7 + i * 0.62) * 0.5 +
            Math.sin(t * 3.1 + i * 1.31) * 0.3 +
            Math.sin(t * 0.6 + i * 0.23) * 0.2;
          target = Math.max(0.06, (0.24 + bias[i] * 0.62) * kick + harmonics * 0.26 * kick);
        } else {
          target = 0.045;
        }
        // Пружинная динамика: атака быстрее затухания
        const spring = busy ? 0.24 : 0.07;
        velocity[i] += (target - energy[i]) * spring;
        velocity[i] *= 0.82;
        energy[i] += velocity[i];

        const bh = Math.max(2, Math.min(h - 2, energy[i] * (h - 2)));
        const y = h - bh;
        ctx.fillStyle = busy && energy[i] > 0.38 ? accent : idle;
        ctx.globalAlpha = busy && energy[i] > 0.38 ? 0.5 + energy[i] * 0.5 : 1;
        ctx.beginPath();
        ctx.roundRect(x - bw / 2, y, bw, bh, 1.5);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (!staticOnly) raf = window.requestAnimationFrame(() => draw(false));
    };

    if (isReducedMotion()) {
      draw(true);
      return;
    }
    raf = window.requestAnimationFrame(() => draw(false));
    return () => window.cancelAnimationFrame(raf);
  }, [active, loading]);

  const kindLabel = (kind?: string) =>
    kind === "icecast" ? "ICECAST" : kind === "hls" ? "HLS" : kind === "lan" ? "LAN" : kind === "shoutcast" ? "SHOUTCAST" : kind === "vod" ? "ФАЙЛ" : "HTTP";

  const rate = bitrate && bitrate >= 256 ? 2.2 : bitrate && bitrate <= 96 ? 0.9 : 1.4;

  return (
    <div className={cn("home-stream", active && "home-stream--live", loading && "home-stream--buffering", className)}>
      <div className="mb-1 flex items-center justify-between font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className={cn("home-live-dot", active && "home-live-dot--active")} />
          {loading ? "БУФЕРИЗАЦИЯ" : active ? "ПОТОК АКТИВЕН" : "ОЖИДАНИЕ"}
        </span>
        <span className="inline-flex items-center gap-2">
          {bitrate ? <span>{bitrate} KBPS</span> : null}
          <span>{kindLabel(kind)}</span>
        </span>
      </div>

      <canvas ref={canvasRef} aria-hidden="true" className="block h-16 w-full" />

      {/* Провод данных: пакеты бегут от источника к аудио-выходу */}
      <div className="home-wire" aria-hidden="true">
        <span className="home-wire-node" />
        <svg className="home-wire-line" preserveAspectRatio="none" viewBox="0 0 100 6">
          <line x1="0" y1="3" x2="100" y2="3" className="home-wire-base" />
          <line x1="0" y1="3" x2="100" y2="3" className="home-wire-packets" style={{ animationDuration: `${(1.4 / rate).toFixed(2)}s` }} />
        </svg>
        <span className="home-wire-node home-wire-node--out" />
      </div>
      <div className="mt-1 flex items-center justify-between font-mono text-[9.5px] font-semibold tracking-[0.14em] text-muted/80 select-none">
        <span>ИСТОЧНИК</span>
        <span>АУДИО-ВЫХОД</span>
      </div>
    </div>
  );
}

/** Главная 3D-дека приёмника: чистый фокус (Слушать · Следующая · Эквалайзер) и отдельная клавиша Избранного в углу. */
export function HomeHeroDeck({
  hero,
  heroQueue,
  eyebrow,
  stations,
  online,
  cachedIds,
  onPlay,
  desktopLayout = false,
}: {
  hero: Station;
  heroQueue: string[];
  eyebrow: string;
  stations: Station[];
  online: boolean;
  cachedIds: Set<string>;
  onPlay: ViewProps["onPlay"];
  desktopLayout?: boolean;
}) {
  const p = usePlayer();
  const [eqOpen, setEqOpen] = useState(false);

  const isCurrent = p.station?.id === hero.id;
  const heroActive = isCurrent && (p.status === "playing" || p.status === "buffering" || p.status === "loading");
  const heroLoading = isCurrent && (p.status === "loading" || p.status === "buffering");
  const liveTrackTitle = isCurrent && p.meta?.title ? p.meta.title : null;
  const liveTrackArtist = isCurrent && p.meta?.artist ? p.meta.artist : undefined;

  const eqActiveName = p.equalizer.enabled ? equalizerPresetName(p.equalizer) : null;

  const handleNextWave = () => {
    if (p.station && p.queue.length > 1) {
      player.step(1);
      return;
    }
    const curId = p.station?.id ?? hero.id;
    const pool = stations.filter((s) => s.id !== curId && (online || s.kind === "lan" || cachedIds.has(s.id)));
    if (!pool.length) {
      onPlay(hero, heroQueue);
      return;
    }
    const queue = player.shuffleQueue(pool);
    const next = pool.find((s) => s.id === queue[0]);
    if (next) onPlay(next, queue);
  };

  const handleSaveLiveTrack = async () => {
    if (!liveTrackTitle) return;
    const added = await saveTrack({
      title: liveTrackTitle,
      artist: liveTrackArtist,
      station: hero.name,
      stationId: hero.id,
      logo: hero.logo,
    });
    toast(added ? "Трек сохранён на главную" : "Трек уже в сохранённых", added ? "ok" : "info");
  };

  return (
    <>
      <div className={cn("min-w-0", desktopLayout && "h-full")}>
        <div
          data-home-hero={desktopLayout ? "" : undefined}
          className={cn(
            "home-hero-deck p-5 sm:p-6",
            desktopLayout && "flex h-full flex-col justify-center",
            heroActive && "home-hero-deck--active"
          )}
        >
          <div className="home-hero-topline" aria-hidden="true" />
          <span className="home-hero-bracket br-tl" aria-hidden="true" />
          <span className="home-hero-bracket br-tr" aria-hidden="true" />
          <span className="home-hero-bracket br-bl" aria-hidden="true" />
          <span className="home-hero-bracket br-br" aria-hidden="true" />
          <div className="home-hero-gridmark" aria-hidden="true" />

          {/* Единая архитектурная клавиша Избранного в правом верхнем углу приёмника */}
          <button
            type="button"
            onClick={() => void toggleFavorite(hero)}
            className={cn(
              "home-fav-latch !absolute right-4 top-4 z-10 sm:right-5 sm:top-5",
              hero.favorite && "home-fav-latch--active"
            )}
            aria-label={hero.favorite ? "Убрать из избранного" : "В избранное"}
            title={hero.favorite ? "Убрать из избранного" : "Добавить в избранное"}
          >
            <Heart size={17} className={hero.favorite ? "fill-current" : ""} />
          </button>

          <div
            className={cn(
              "relative flex gap-5 sm:gap-6",
              desktopLayout ? "flex-row items-center" : "flex-col min-[480px]:flex-row min-[480px]:items-center"
            )}
          >
            {/* Левый скульптурный пьедестал диска */}
            <div className="flex items-start">
              <div className="home-platter-well">
                <span className="home-platter-rivet left-2 top-2" />
                <span className="home-platter-rivet right-2 top-2" />
                <span className="home-platter-rivet bottom-2 left-2" />
                <span
                  className={cn(
                    "pointer-events-none absolute bottom-2 right-2 h-1.5 w-1.5 rounded-full transition",
                    heroActive ? "bg-accent shadow-[0_0_8px_var(--accent)]" : "bg-ink/20"
                  )}
                />
                <Cover
                  s={hero}
                  size={desktopLayout ? 138 : 108}
                  className="rounded-xl shadow-xs"
                  spin={heroActive}
                />
              </div>
            </div>

            {/* Правая консоль станции */}
            <div data-home-hero-copy={desktopLayout ? "" : undefined} className="min-w-0 flex-1">
              <div className="pr-12">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.15em] text-muted">
                    <span className={cn("home-live-dot", heroActive && "home-live-dot--active")} />
                    {heroActive ? (
                      <>
                        ON AIR
                        <span className="home-cursor-blink" aria-hidden="true" />
                      </>
                    ) : (
                      eyebrow
                    )}
                  </span>
                  <span className="rounded-md border border-line bg-surface/80 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-ink/80">
                    {hero.bitrate ? `${hero.bitrate} kbps` : "поток"}
                  </span>
                  {p.delay && hero.id === p.station?.id && (
                    <span
                      className="rounded-md bg-accent/15 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-accent"
                      title={p.delay.priming ? "Накапливаем буфер задержки" : "Поток играет с отставанием от эфира"}
                    >
                      {p.delay.priming
                        ? `буфер ${fmtDelay(p.delay.ahead)}/${fmtDelay(p.delay.target)}`
                        : `−${fmtDelay(p.delay.target)}`}
                    </span>
                  )}
                  {cachedIds.has(hero.id) && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-ok/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-ok">
                      <Download size={11} /> офлайн
                    </span>
                  )}
                </div>

                <h2 key={hero.id} className="home-hero-name mt-1.5 truncate font-display text-2xl font-bold tracking-tight text-ink sm:text-[30px] sm:leading-tight">
                  {hero.name}
                </h2>

                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted sm:text-[13px]">
                  <KindBadge kind={hero.kind} />
                  <span className="truncate">
                    {[hero.genre, hero.city].filter(Boolean).join(" · ") || "Прямой поток"}
                  </span>
                  {hero.kind === "vod" && hero.resumePos ? (
                    <span className="font-mono text-[11px] text-ink/80">· с {fmtClock(hero.resumePos)}</span>
                  ) : hero.totalSeconds > 60 ? (
                    <span className="font-mono text-[11px] text-ink/75">· {fmtDuration(hero.totalSeconds, true)}</span>
                  ) : null}
                </div>
              </div>

              {/* Живой тикер ICY-метаданных: трек выезжает бегущей строкой, когда поток его передаёт */}
              {liveTrackTitle && (
                <div className="home-ticker mt-2.5">
                  <span className="home-ticker-badge">
                    LIVE
                    <span className="home-live-dot home-live-dot--active" />
                  </span>
                  <div className="home-ticker-viewport">
                    <div className="home-ticker-track">
                      <span>{liveTrackArtist ? `${liveTrackArtist} — ${liveTrackTitle}` : liveTrackTitle}</span>
                      <span aria-hidden="true">{liveTrackArtist ? `${liveTrackArtist} — ${liveTrackTitle}` : liveTrackTitle}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveLiveTrack}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md bg-accent/12 px-2 py-0.5 text-[11px] font-semibold text-accent transition hover:bg-accent/20"
                  >
                    <BookmarkPlus size={12} /> В треки
                  </button>
                </div>
              )}

              {/* Потоковый блок: спектр с физикой + провод данных */}
              <HomeStreamScope active={heroActive} loading={heroLoading} bitrate={hero.bitrate} kind={hero.kind} />

              {/* Сфокусированный пульт: Слушать · Следующая · Эквалайзер */}
              <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onPlay(hero, heroQueue)}
                  className="home-play-cta"
                >
                  {heroLoading ? (
                    <Loader2 size={17} className="animate-spin" />
                  ) : heroActive ? (
                    <Pause size={17} className="fill-current" />
                  ) : (
                    <Play size={17} className="ml-0.5 fill-current" />
                  )}
                  {heroActive ? "Пауза" : "Слушать"}
                </button>

                <button
                  type="button"
                  onClick={handleNextWave}
                  className="home-ctrl-key"
                  title="Переключить на следующую волну"
                >
                  <SkipForward size={15} />
                  <span>Следующая</span>
                </button>

                <button
                  type="button"
                  onClick={() => setEqOpen(true)}
                  aria-label="Открыть эквалайзер"
                  aria-pressed={p.equalizer.enabled}
                  className={cn("home-ctrl-key", p.equalizer.enabled && "home-ctrl-key--active")}
                  title="Открыть студию эквалайзера"
                >
                  <SlidersHorizontal size={15} />
                  <span>{eqActiveName ? `Эквалайзер · ${eqActiveName}` : "Эквалайзер"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <EqualizerPanel open={eqOpen} onClose={() => setEqOpen(false)} />
    </>
  );
}

function pluralRu(n: number, a: string, b: string, c: string): string {
  const m = n % 100;
  if (m > 10 && m < 15) return c;
  const r = n % 10;
  return r === 1 ? a : r > 1 && r < 5 ? b : c;
}

/** Плитка «Выбор для вас»: плейлист или станция рядом с 3D-декой приёмника. */
function PickTile({
  playlist,
  station,
  sub,
  queue,
  cachedIds,
  onPlay,
}: {
  playlist?: Playlist;
  station?: Station;
  sub: string;
  queue: string[];
  cachedIds: Set<string>;
  onPlay: ViewProps["onPlay"];
}) {
  const onDevice = playlist
    ? playlist.items.some((i) => i.local || cachedIds.has(itemStationId(i.id)))
    : false;

  return (
    <button
      type="button"
      className="home-pick-tile group"
      onClick={() => {
        if (playlist) gotoPlaylist(playlist.id);
        else if (station) onPlay(station, queue);
      }}
    >
      <span className="home-pick-art">
        {playlist ? (
          <PlaylistArtwork playlist={playlist} />
        ) : (
          <Cover s={station!} size={44} className="h-full w-full rounded-[0.7rem]" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-bold leading-tight text-ink">
          {playlist?.name ?? station?.name}
        </span>
        <span className="mt-0.5 block truncate text-[11px] text-muted">{sub}</span>
      </span>
      {playlist &&
        (onDevice ? (
          <span className="home-chip home-chip--ok">На устройстве</span>
        ) : (
          <span className="home-chip">Онлайн</span>
        ))}
      <Play size={13} className="shrink-0 text-muted transition group-hover:text-accent" />
    </button>
  );
}

/** Список «Выбор для вас»: плейлисты и станции в виде быстрых плиток (обёртку задаёт родитель). */
export function HomePickList({
  hero,
  stations,
  favs,
  recent,
  playlists,
  cachedIds,
  onPlay,
  limit = 4,
}: {
  hero: Station;
  stations: Station[];
  favs: Station[];
  recent: Station[];
  playlists: Playlist[];
  cachedIds: Set<string>;
  onPlay: ViewProps["onPlay"];
  limit?: number;
}) {
  const picks = useMemo(() => {
    const out: { key: string; playlist?: Playlist; station?: Station; sub: string }[] = [];
    for (const pl of playlists.slice(0, 2)) {
      const secs = playlistSeconds(pl);
      out.push({
        key: `pl-${pl.id}`,
        playlist: pl,
        sub: `${pl.items.length} ${pluralRu(pl.items.length, "трек", "трека", "треков")}${
          secs > 60 ? ` · ${fmtDuration(secs, true)}` : ""
        }`,
      });
    }
    for (const s of [...favs, ...recent, ...stations]) {
      if (out.length >= limit) break;
      if (s.id === hero.id) continue;
      if (out.some((o) => o.station?.id === s.id)) continue;
      out.push({
        key: `st-${s.id}`,
        station: s,
        sub: [s.genre, s.city].filter(Boolean).join(" · ") || "Радиостанция · Прямой поток",
      });
    }
    return out.slice(0, limit);
  }, [playlists, favs, recent, stations, hero.id, limit]);

  const stationQueue = picks.filter((p) => p.station).map((p) => p.station!.id);

  return (
    <>
      {picks.map((p) => (
        <PickTile
          key={p.key}
          playlist={p.playlist}
          station={p.station}
          sub={p.sub}
          queue={stationQueue}
          cachedIds={cachedIds}
          onPlay={onPlay}
        />
      ))}
    </>
  );
}

/** Верхний блок главной: 3D-дека приёмника + «Выбор для вас» рядом с ней. */
export function HomePicksRow({
  hero,
  heroQueue,
  eyebrow,
  stations,
  favs,
  recent,
  playlists,
  online,
  cachedIds,
  onPlay,
}: {
  hero: Station;
  heroQueue: string[];
  eyebrow: string;
  stations: Station[];
  favs: Station[];
  recent: Station[];
  playlists: Playlist[];
  online: boolean;
  cachedIds: Set<string>;
  onPlay: ViewProps["onPlay"];
}) {
  return (
    <section className="home-enter-1 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(300px,400px)]">
      <HomeHeroDeck
        hero={hero}
        heroQueue={heroQueue}
        eyebrow={eyebrow}
        stations={stations}
        online={online}
        cachedIds={cachedIds}
        onPlay={onPlay}
      />

      <div className="flex min-w-0 flex-col content-start gap-2">
        <div className="home-sec-kicker px-1 pt-1">Выбор для вас</div>
        <div className="grid grid-cols-1 gap-2.5 min-[520px]:grid-cols-2 xl:grid-cols-1 xl:content-start">
          <HomePickList
            hero={hero}
            stations={stations}
            favs={favs}
            recent={recent}
            playlists={playlists}
            cachedIds={cachedIds}
            onPlay={onPlay}
          />
        </div>
      </div>
    </section>
  );
}

/** Редакционная медиатека в три колонки: станции · плейлисты · подкасты и выпуски. */
export function HomeLibraryColumns({
  stations,
  favs,
  recent,
  online,
  cachedIds,
  onPlay,
  go,
}: {
  stations: Station[];
  favs: Station[];
  recent: Station[];
  online: boolean;
  cachedIds: Set<string>;
  onPlay: ViewProps["onPlay"];
  go: ViewProps["go"];
}) {
  const playlists = usePlaylists() ?? [];

  const myStations = useMemo(() => {
    const map = new Map<string, Station>();
    for (const s of favs) map.set(s.id, s);
    for (const s of recent) if (!map.has(s.id)) map.set(s.id, s);
    for (const s of stations) if (!map.has(s.id)) map.set(s.id, s);
    return [...map.values()].slice(0, 6);
  }, [favs, recent, stations]);

  const episodes = useMemo(() => {
    const out: { pl: Playlist; item: PlaylistItem }[] = [];
    for (const pl of playlists) {
      if (!pl.follow) continue;
      for (const item of pl.items) out.push({ pl, item });
    }
    out.sort((a, b) => (b.item.addedAt ?? 0) - (a.item.addedAt ?? 0));
    return out.slice(0, 4);
  }, [playlists]);

  const [epProgress, setEpProgress] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    if (!episodes.length) return;
    let alive = true;
    loadProgress(episodes.map((e) => e.item.id))
      .then((m) => {
        if (alive) setEpProgress(m);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [episodes]);

  const stationQueue = myStations.map((s) => s.id);
  const epStations = episodes.map(({ pl, item }) => itemToStation({ ...item, logo: item.logo || pl.cover }));

  return (
    <section className="home-enter-2 grid gap-3 md:grid-cols-3 md:gap-4">
      {/* Мои станции */}
      <div className="home-col-card">
        <div className="home-col-head">
          <h2 className="home-col-title font-display">Мои станции</h2>
          <span className="home-col-note">
            {stations.length} {pluralRu(stations.length, "волна", "волны", "волн")}
          </span>
        </div>
        <div className="flex flex-1 flex-col gap-0.5">
          {myStations.map((s) => {
            const off = !online && !(s.kind === "lan" || isLanUrl(s.url) || cachedIds.has(s.id));
            return (
              <button key={s.id} type="button" className="home-row-item group" onClick={() => onPlay(s, stationQueue)}>
                <Cover s={s} size={40} className={cn("rounded-[0.7rem] shadow-xs", off && "opacity-50 grayscale")} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold text-ink">{s.name}</span>
                  <span className="block truncate text-[11px] text-muted">
                    {[s.genre, s.city].filter(Boolean).join(" · ") || "Прямой поток"}
                  </span>
                </span>
                {s.favorite ? (
                  <Heart size={13} className="shrink-0 fill-current text-accent" />
                ) : (
                  <Play size={13} className="shrink-0 text-accent opacity-0 transition group-hover:opacity-100" />
                )}
              </button>
            );
          })}
        </div>
        <button type="button" onClick={() => go("catalog")} className="home-col-foot">
          Все станции <ArrowUpRight size={13} />
        </button>
      </div>

      {/* Плейлисты */}
      <div className="home-col-card">
        <div className="home-col-head">
          <h2 className="home-col-title font-display">Плейлисты</h2>
          <span className="home-col-note">онлайн и локально</span>
        </div>
        <div className="flex flex-1 flex-col gap-0.5">
          {playlists.slice(0, 4).map((pl) => {
            const onDevice = pl.items.some((i) => i.local || cachedIds.has(itemStationId(i.id)));
            return (
              <button key={pl.id} type="button" className="home-row-item" onClick={() => gotoPlaylist(pl.id)}>
                <span className="home-row-art">
                  <PlaylistArtwork playlist={pl} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold text-ink">{pl.name}</span>
                  <span className="block truncate text-[11px] text-muted">
                    {pl.items.length} {pluralRu(pl.items.length, "трек", "трека", "треков")} ·{" "}
                    {fmtDuration(playlistSeconds(pl), true)}
                  </span>
                </span>
                {onDevice ? (
                  <span className="home-chip home-chip--ok">На устройстве</span>
                ) : (
                  <span className="home-chip">Онлайн</span>
                )}
              </button>
            );
          })}
          {!playlists.length && (
            <div className="home-col-empty">Соберите первый плейлист — станции, выпуски и свои файлы в одном месте.</div>
          )}
        </div>
        <button type="button" onClick={() => go("playlists")} className="home-col-foot">
          {playlists.length ? (
            <>
              Все плейлисты <ArrowUpRight size={13} />
            </>
          ) : (
            <>
              <Plus size={13} /> Создать плейлист
            </>
          )}
        </button>
      </div>

      {/* Подкасты и выпуски */}
      <div className="home-col-card">
        <div className="home-col-head">
          <h2 className="home-col-title font-display">Подкасты и выпуски</h2>
          <span className="home-col-note">{episodes.length ? "Продолжить" : "Каталог"}</span>
        </div>
        <div className="flex flex-1 flex-col gap-0.5">
          {episodes.map(({ pl, item }, idx) => {
            const pos = epProgress.get(item.id) ?? 0;
            const pct = item.duration ? Math.min(96, Math.round((pos / item.duration) * 100)) : 0;
            return (
              <button
                key={item.id}
                type="button"
                className="home-row-item"
                onClick={() => onPlay(epStations[idx], epStations.map((s) => s.id))}
              >
                <Cover
                  s={{ name: item.title, logo: item.logo || pl.cover, kind: "vod", genre: "Подкасты", icon: "g:podcast" }}
                  size={40}
                  className="rounded-[0.7rem] shadow-xs"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold text-ink">{item.title}</span>
                  <span className="block truncate text-[11px] text-muted">
                    {pl.name} · {item.duration ? fmtDuration(item.duration, true) : "выпуск"}
                  </span>
                </span>
                {pct > 0 && pct < 100 && (
                  <span className="home-row-progress" style={{ "--pct": `${pct}%` } as CSSProperties}>
                    <i />
                  </span>
                )}
              </button>
            );
          })}
          {!episodes.length && (
            <div className="home-col-empty">Подпишитесь на подкаст — новые выпуски будут появляться здесь автоматически.</div>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            localStorage.setItem("radio.discoverTab", "podcasts");
            go("discover");
          }}
          className="home-col-foot"
        >
          {episodes.length ? (
            <>
              Все подписки <ArrowUpRight size={13} />
            </>
          ) : (
            <>
              Найти подкасты <ArrowUpRight size={13} />
            </>
          )}
        </button>
      </div>
    </section>
  );
}

/** «Активность» — время за неделю, сессии и дневные столбики эфира. */
export function HomeActivityBoard({
  sessions,
  go,
}: {
  sessions: Session[];
  go: ViewProps["go"];
}) {
  const data = useMemo(() => {
    const now = Date.now();
    const from = dayStart(addCalendarDays(now, -6));
    const byDay = secondsByLocalDay(sessions, from, now);
    const labels = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
    const days = Array.from({ length: 7 }, (_, i) => {
      const day = addCalendarDays(from, i);
      return { label: labels[(new Date(day).getDay() + 6) % 7], seconds: byDay.get(day) ?? 0 };
    });
    const total = [...byDay.values()].reduce((a, b) => a + b, 0);
    const count = sessions.filter((s) => secondsInRange(s, from, now) > 0).length;
    return { days, total, count };
  }, [sessions]);

  const max = Math.max(10 * 60, ...data.days.map((d) => d.seconds));

  return (
    <section className="home-activity-card home-enter-3">
      <div className="home-col-head">
        <div>
          <div className="home-sec-kicker">03 // АКТИВНОСТЬ</div>
          <h2 className="home-col-title font-display">Активность</h2>
        </div>
        <button type="button" onClick={() => go("stats")} className="text-xs font-bold text-accent transition hover:opacity-80">
          За неделю →
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="home-activity-kpi">
          <strong>{fmtDuration(data.total, true)}</strong>
          <span>Время за неделю</span>
        </div>
        <div className="home-activity-kpi">
          <strong>{data.count}</strong>
          <span>{pluralRu(data.count, "сессия", "сессии", "сессий")}</span>
        </div>
      </div>

      <div className="home-activity-bars">
        {data.days.map((d, i) => (
          <div key={`${d.label}-${i}`} className="home-daybar-col">
            <div className="home-daybar-track">
              <div
                className={cn("home-daybar", d.seconds > 0 && "home-daybar--lit")}
                style={{ height: `${Math.max(6, Math.round((d.seconds / max) * 100))}%` }}
              />
            </div>
            <span>{d.label}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Первое включение без станций — скульптурный 3D-приёмник. */
export function HomeEmptyState({
  onAdd,
  onScan,
  onDemo,
}: {
  onAdd: () => void;
  onScan: () => void;
  onDemo: () => void;
}) {
  return (
    <div className="mx-auto max-w-3xl py-3 md:py-10">
      <div className="home-empty-chassis p-6 sm:p-8 md:p-10">
        <div className="home-hero-topline" aria-hidden="true" />
        <div className="home-hero-gridmark" aria-hidden="true" />

        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2.5 rounded-full border border-line bg-surface px-3.5 py-1.5 shadow-2xs">
            <span className="home-live-dot home-live-dot--active" />
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-ink">
              POCKET RADIO · ГОТОВ К ПРИЁМУ
            </span>
          </div>
          <span className="font-mono text-xs font-semibold text-muted">FM / HLS / LAN / OFFLINE</span>
        </div>

        <div className="relative mt-6 flex flex-col gap-5 sm:flex-row sm:items-center">
          <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl border border-line bg-surface shadow-md">
            <Radio size={34} className="text-accent" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-3xl font-bold leading-tight tracking-tight text-ink md:text-4xl">
              Ваше радио — только ваши потоки
            </h1>
            <p className="mt-2.5 max-w-xl text-[15px] leading-relaxed text-muted">
              «Быстрый старт» развернёт проверенную коллекцию станций разных жанров за секунду. Добавляйте собственные потоки, скачивайте выпуски офлайн и настраивайте 10-полосный эквалайзер.
            </p>
          </div>
        </div>

        <div className="mt-5">
          <HomeStreamScope active={true} bitrate={320} kind="icecast" />
        </div>

        <div className="mt-6 flex flex-wrap gap-2.5">
          <button
            type="button"
            className={btnPrimary}
            onClick={async () => {
              const n = await installStarter();
              toast(
                n ? `Готово: добавлено ${n} станций. Нажмите на любую, чтобы послушать` : "Стартовый набор уже установлен",
                n ? "ok" : "info"
              );
            }}
          >
            <Sparkles size={18} /> Быстрый старт
          </button>
          <button type="button" className={btnGhost} onClick={onDemo}>
            <Compass size={16} /> Выбрать подборки
          </button>
          <button type="button" className={btnGhost} onClick={onAdd}>
            <Plus size={16} /> Добавить свою
          </button>
          <button type="button" className={btnGhost} onClick={onScan}>
            <QrCode size={16} /> Сканировать QR
          </button>
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {(
          [
            [House, "Музыка без интернета", "Скачанные плейлисты и свои треки работают автономно"],
            [ChartColumn, "Хронограф эфира", "Часы прослушивания, серии дней и личный рейтинг"],
            [SlidersHorizontal, "Студия эквалайзера", "10 вертикальных фейдеров, живая кривая АЧХ и A/B"],
          ] as [LucideIcon, string, string][]
        ).map(([Icon, title, desc]) => (
          <div key={title} className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/12 text-accent">
              <Icon size={18} />
            </div>
            <div className="mt-3 font-display font-semibold text-ink">{title}</div>
            <div className="mt-1 text-xs leading-relaxed text-muted">{desc}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
