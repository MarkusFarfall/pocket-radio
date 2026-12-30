import { useEffect, useMemo, useRef, useState } from "react";
import { Check, History, ListMusic, RotateCcw, Disc3, Download, ExternalLink, ListPlus, Loader2, Play, Shuffle, SlidersHorizontal, WifiOff, X } from "lucide-react";
import { cn } from "../../../utils/cn";
import { useVirtualWindow } from "../../ui/virtualWindow";
import type { PlaylistItem } from "../../types";
import { ARCHIVE_GENRES, COLLECTION_GROUPS, COLLECTIONS, albumTracks, ensureAlbumMeta, prefetchAlbumTracks, searchAlbums, searchTextAlbums, type Album, type AlbumContents, type Collection } from "../../../lib/archive";
import { audiusCanDownload, searchAudiusTracks } from "../../../lib/audius";
import { searchCommonsTracks } from "../../../lib/commons";
import type { DiscoveredMusicTrack } from "../../../lib/discoveredMusic";
import { searchOpenverseTracks } from "../../../lib/openverse";
import { openPicker } from "../../../lib/picker";
import { player } from "../../../lib/player";
import { itemToStation } from "../../../lib/playlistModel";
import { safeStorage } from "../../../lib/safeStorage";
import { ArchiveIssuePanel } from "../../ui/ArchiveIssuePanel";
import { Cover } from "../../ui/Cover";
import { Modal, toast } from "../../ui/Modal";
import { Chip, Disclosure, EmptyState, SearchInput, Segmented, Select } from "../../ui/primitives";
import { fmtClock, plural } from "../../util";
import type { DiscoverProps } from "./types";

/* ----------------------------- Музыка офлайн ----------------------------- */
function playTrackItems(items: PlaylistItem[], startIdx: number, title: string, shuffle = false) {
  if (!items.length) return;
  const ordered = [...items];
  let startItem = items[startIdx] ?? items[0];
  if (shuffle && ordered.length > 1) {
    for (let i = ordered.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
    }
    startItem = ordered[0];
  }
  const stations = ordered.map((it) => itemToStation(it));
  const start = stations.find((s) => s.id === `pli:${startItem.id}` || s.id === startItem.id) ?? stations[0];
  player.pin(stations);
  void player.play(start, stations.map((s) => s.id), { sourceContext: { kind: "album", title } });
}

/** Потоковая гидрация обложек и количества треков: карточки оживают по мере ответа, не дожидаясь самого медленного. */
function fillAlbumMeta(
  albums: Album[],
  signal: AbortSignal,
  onPatch: (patch: Map<string, { cover?: string; trackCount?: number }>) => void,
) {
  const missing = albums.filter((a) => !a.cover || !a.trackCount).slice(0, 16);
  if (!missing.length) return;
  let pending = new Map<string, { cover?: string; trackCount?: number }>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    flushTimer = null;
    if (signal.aborted || !pending.size) return;
    const batch = pending;
    pending = new Map();
    onPatch(batch);
  };

  signal.addEventListener("abort", () => {
    if (flushTimer !== null) clearTimeout(flushTimer);
  }, { once: true });

  for (const a of missing) {
    void ensureAlbumMeta(a.id)
      .then((m) => {
        if (signal.aborted || (!m.cover && !m.count)) return;
        pending.set(a.id, { cover: m.cover, trackCount: m.count });
        if (flushTimer === null) flushTimer = setTimeout(flush, 50);
      })
      .catch(() => undefined);
  }
}


const RECENT_ARCHIVE_KEY = "pr.archiveRecent.v1";

function readRecentQueries(): string[] {
  try {
    const raw = safeStorage.getItem(RECENT_ARCHIVE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 6) : [];
  } catch {
    return [];
  }
}

function pushRecentQuery(term: string, prev: string[]): string[] {
  const clean = term.trim();
  if (clean.length < 2) return prev;
  const next = [clean, ...prev.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
  safeStorage.setItem(RECENT_ARCHIVE_KEY, JSON.stringify(next));
  return next;
}

export function Collections(p: DiscoverProps & { onOpenFeed?: () => void }) {
  const [q, setQ] = useState("");
  const [recentQueries, setRecentQueries] = useState<string[]>(() => readRecentQueries());
  const [mode, setMode] = useState<"artist" | "track" | "all">("artist");
  const [src, setSrc] = useState<"all" | "ia" | "audius" | "openverse" | "commons">("ia");
  const [col, setCol] = useState<Collection>(COLLECTIONS[0]);
  const [colGroup, setColGroup] = useState<Collection["group"] | "all">("all");
  const [albums, setAlbums] = useState<Album[]>([]);
  const [pageNum, setPageNum] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [fallbackExpanded, setFallbackExpanded] = useState(false);
  const [sortBy, setSortBy] = useState<"popular" | "year_desc" | "year_asc" | "exact">("popular");
  const [decadeFilter, setDecadeFilter] = useState<"all" | "2020s" | "2010s" | "2000s" | "90s" | "80s" | "older">("all");
  const [formatFilter, setFormatFilter] = useState<"all" | "album" | "single" | "cover">("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [playingAlbumId, setPlayingAlbumId] = useState<string | null>(null);
  const [tracksRes, setTracksRes] = useState<DiscoveredMusicTrack[]>([]);
  const [loading, setLoading] = useState(true);
  // Аудит №19/106: «Источники не отвечают» + «Повторить»; №57: честная ошибка Apple 429
  const [srcErr, setSrcErr] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const patchAlbumMeta = (patch: Map<string, { cover?: string; trackCount?: number }>) => {
    setAlbums((prev) =>
      prev.map((a) => {
        const m = patch.get(a.id);
        if (!m) return a;
        return { ...a, cover: m.cover ?? a.cover, trackCount: m.trackCount ?? a.trackCount };
      }),
    );
  };

  const [openAlbum, setOpenAlbum] = useState<Album | null>(null);
  const [albumData, setAlbumData] = useState<AlbumContents | null>(null);
  const albumListRef = useRef<HTMLUListElement>(null);
  // релизы на сотни дорожек: окно видимых строк вместо монтирования всего списка
  const albumVirtual = useVirtualWindow(albumListRef, albumData?.tracks.length ?? 0, 54, (albumData?.tracks.length ?? 0) > 60);
  const [loadingAlbum, setLoadingAlbum] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());

  const showDirectTracks = mode === "track" || src === "audius" || src === "openverse" || src === "commons";

  useEffect(() => {
    if (!p.online) return;
    const ctl = new AbortController();
    setLoading(true);
    setSrcErr(null);
    setPageNum(1);
    setHasMore(false);
    setFallbackExpanded(false);
    const delay = q.trim() ? 320 : 40;
    const t = window.setTimeout(async () => {
      try {
        const trimmed = q.trim();
        if (trimmed.length >= 2) {
          setRecentQueries((prev) => pushRecentQuery(trimmed, prev));
        }
        if (showDirectTracks) {
          const term = trimmed || col.title;
          const scope = mode === "artist" ? "artist" : "all";
          const jobs: Promise<DiscoveredMusicTrack[]>[] = [];
          let failed = 0, total = 0, lastErr: unknown = null;
          const job = (pr: Promise<DiscoveredMusicTrack[]>) => {
            total++;
            return pr.catch((e: unknown) => { failed++; lastErr = e; return [] as DiscoveredMusicTrack[]; });
          };
          const useAllDirect = src === "all" || src === "ia";
          if (useAllDirect || src === "audius") jobs.push(job(searchAudiusTracks({ text: term, page: 1, signal: ctl.signal }).then((r) => r.tracks)));
          if (useAllDirect || src === "openverse") jobs.push(job(searchOpenverseTracks({ text: term, scope, page: 1, signal: ctl.signal }).then((r) => r.tracks)));
          if (useAllDirect || src === "commons") jobs.push(job(searchCommonsTracks({ text: term, scope, page: 1, signal: ctl.signal }).then((r) => r.tracks)));
          const merged = (await Promise.all(jobs)).flat();
          if (!ctl.signal.aborted) {
            // Аудит №19/106: все выбранные источники не ответили — явное состояние с «Повторить»
            setSrcErr(failed === total && total > 0 ? (lastErr instanceof Error ? lastErr.message : null) : null);
            setTracksRes(merged);
          }
        } else if (trimmed) {
          const matchedGenre = ARCHIVE_GENRES.find((g) => g.label.toLowerCase() === trimmed.toLowerCase());
          let page = matchedGenre
            ? await searchAlbums(matchedGenre.query, 1, ctl.signal)
            : await searchTextAlbums(trimmed, mode === "artist" ? "artist" : "all", 1, ctl.signal);
          let expanded = false;
          // Умный авто-фолбек: если в режиме «Исполнитель» нашлось 0–1 релизов, расширяем поиск на названия и темы
          if (!matchedGenre && mode === "artist" && page.albums.length <= 1 && !ctl.signal.aborted) {
            const broader = await searchTextAlbums(trimmed, "all", 1, ctl.signal);
            if (broader.albums.length > page.albums.length) {
              page = broader;
              expanded = true;
            }
          }
          if (!ctl.signal.aborted) {
            setAlbums(page.albums);
            setHasMore(page.hasMore);
            setFallbackExpanded(expanded);
          }
          fillAlbumMeta(page.albums, ctl.signal, patchAlbumMeta);
        } else {
          const page = await searchAlbums(col.query, 1, ctl.signal);
          if (!ctl.signal.aborted) {
            setAlbums(page.albums);
            setHasMore(page.hasMore);
          }
          fillAlbumMeta(page.albums, ctl.signal, patchAlbumMeta);
        }
      } catch (e) {
        if (!ctl.signal.aborted) {
          setAlbums([]);
          setTracksRes([]);
          setSrcErr(e instanceof Error ? e.message : "Источники не отвечают");
        }
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, delay);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [p.online, q, mode, src, col, showDirectTracks, retryNonce]);

  const loadMoreCtlRef = useRef<AbortController | null>(null);
  useEffect(() => {
    loadMoreCtlRef.current?.abort();
    loadMoreCtlRef.current = null;
    setLoadingMore(false);
    return () => {
      loadMoreCtlRef.current?.abort();
      loadMoreCtlRef.current = null;
    };
  }, [p.online, q, mode, src, col, showDirectTracks, retryNonce]);

  const loadMoreAlbums = async () => {
    if (loadingMore || !hasMore || showDirectTracks) return;
    loadMoreCtlRef.current?.abort();
    const ctl = new AbortController();
    loadMoreCtlRef.current = ctl;
    const nextPage = pageNum + 1;
    setLoadingMore(true);
    try {
      const trimmed = q.trim();
      const matchedGenre = trimmed ? ARCHIVE_GENRES.find((g) => g.label.toLowerCase() === trimmed.toLowerCase()) : undefined;
      const scope = fallbackExpanded || mode === "all" ? "all" : "artist";
      const page = trimmed
        ? matchedGenre
          ? await searchAlbums(matchedGenre.query, nextPage, ctl.signal)
          : await searchTextAlbums(trimmed, scope, nextPage, ctl.signal)
        : await searchAlbums(col.query, nextPage, ctl.signal);
      if (ctl.signal.aborted) return;
      setAlbums((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        const extra = page.albums.filter((x) => !seen.has(x.id));
        return [...prev, ...extra];
      });
      setPageNum(nextPage);
      setHasMore(page.hasMore);
      fillAlbumMeta(page.albums, ctl.signal, patchAlbumMeta);
    } catch {
      if (!ctl.signal.aborted) toast("Не удалось догрузить следующую страницу", "error");
    } finally {
      if (loadMoreCtlRef.current === ctl) setLoadingMore(false);
    }
  };

  const playAlbumDirect = async (album: Album) => {
    if (playingAlbumId === album.id) return;
    setPlayingAlbumId(album.id);
    try {
      const res = await albumTracks(album.id, undefined, album);
      if (res.tracks.length > 0) {
        playTrackItems(res.tracks, 0, res.title || album.title);
      } else {
        setOpenAlbum(album);
      }
    } catch {
      setOpenAlbum(album);
    } finally {
      setPlayingAlbumId(null);
    }
  };

  const displayedAlbums = useMemo(() => {
    const filtered = albums.filter((a) => {
      if (formatFilter === "album" && a.trackCount != null && a.trackCount <= 1) return false;
      if (formatFilter === "single" && a.trackCount != null && a.trackCount !== 1) return false;
      if (formatFilter === "cover" && !a.cover) return false;
      if (decadeFilter !== "all") {
        const y = parseInt(a.year, 10);
        if (!y) return false;
        if (decadeFilter === "2020s" && y < 2020) return false;
        if (decadeFilter === "2010s" && (y < 2010 || y > 2019)) return false;
        if (decadeFilter === "2000s" && (y < 2000 || y > 2009)) return false;
        if (decadeFilter === "90s" && (y < 1990 || y > 1999)) return false;
        if (decadeFilter === "80s" && (y < 1980 || y > 1989)) return false;
        if (decadeFilter === "older" && y >= 1980) return false;
      }
      return true;
    });
    if (sortBy === "popular") return filtered;
    const copy = [...filtered];
    if (sortBy === "year_desc") {
      copy.sort((a, b) => (parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0) || b.downloads - a.downloads);
    } else if (sortBy === "year_asc") {
      copy.sort((a, b) => (parseInt(a.year, 10) || 9999) - (parseInt(b.year, 10) || 9999) || b.downloads - a.downloads);
    } else if (sortBy === "exact") {
      const rank = (a: Album) => (a.exact ? 3 : a.match === "artist" ? 2 : a.match === "title" ? 1 : 0);
      copy.sort((a, b) => rank(b) - rank(a) || b.downloads - a.downloads);
    }
    return copy;
  }, [albums, formatFilter, decadeFilter, sortBy]);

  useEffect(() => {
    if (!openAlbum) {
      setAlbumData(null);
      return;
    }
    const ctl = new AbortController();
    setLoadingAlbum(true);
    setAlbumData(null);
    setPicked(new Set());
    setSelecting(false);
    albumTracks(openAlbum.id, ctl.signal, openAlbum)
      .then((res) => {
        if (!ctl.signal.aborted) setAlbumData(res);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) toast((e as Error).message || "Не удалось загрузить релиз", "error");
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoadingAlbum(false);
      });
    return () => ctl.abort();
  }, [openAlbum]);

  if (!p.online) {
    return (
      <EmptyState
        icon={WifiOff}
        title="Каталог музыки недоступен без сети"
        text="Уже скачанные песни и свои файлы лежат в разделе «Плейлисты» и играют без интернета."
      />
    );
  }

  const chosenAlbumTracks = albumData
    ? selecting && picked.size > 0
      ? albumData.tracks.filter((_, idx) => picked.has(idx))
      : albumData.tracks
    : [];

  const activeFiltersCount =
    (formatFilter !== "all" ? 1 : 0) +
    (decadeFilter !== "all" ? 1 : 0) +
    (sortBy !== "popular" ? 1 : 0) +
    (src !== "ia" ? 1 : 0);

  return (
    <div className="space-y-4">
      {/* Единая ровная стеклянная панель поиска (в 1 строку на ПК, компактно на телефоне) */}
      <div className="card sticky top-0 z-20 space-y-2.5 p-2.5 backdrop-blur-2xl md:top-[3.7rem] lg:static lg:p-3">
        <div className="flex flex-col gap-2 md:flex-row md:items-center">
          <SearchInput
            className="min-w-0 flex-1"
            value={q}
            onChange={setQ}
            placeholder="Поиск по Archive.org: артист, альбом, жанр…"
            label="Запрос для поиска офлайн-музыки"
          />
          <div className="flex items-center gap-2">
            <Segmented
              className="min-w-0 flex-1 md:w-auto md:flex-none"
              value={mode}
              onChange={setMode}
              ariaLabel="Тип поиска"
              options={[
                { id: "artist", label: "Исполнитель" },
                { id: "track", label: "Трек" },
                { id: "all", label: "Везде" },
              ]}
            />
            <button
              type="button"
              onClick={() => setFiltersOpen((v) => !v)}
              aria-expanded={filtersOpen}
              className={cn(
                "btn btn-sm shrink-0",
                filtersOpen || activeFiltersCount > 0 ? "btn-tint" : "btn-ghost",
              )}
            >
              <SlidersHorizontal size={15} />
              <span className="hidden sm:inline">Фильтры</span>
              {activeFiltersCount > 0 && (
                <span className="grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-bold text-white tnum">
                  {activeFiltersCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Выдвижная панель фильтров — не захламляет экран, пока не нужна */}
        {filtersOpen && (
          <div className="space-y-3 border-t border-line/60 pt-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-semibold text-muted">Формат:</span>
              <Chip active={formatFilter === "all"} onClick={() => setFormatFilter("all")}>Все</Chip>
              <Chip active={formatFilter === "album"} onClick={() => setFormatFilter("album")}>Альбомы (2+)</Chip>
              <Chip active={formatFilter === "single"} onClick={() => setFormatFilter("single")}>Синглы</Chip>
              <Chip active={formatFilter === "cover"} onClick={() => setFormatFilter("cover")}>С обложкой</Chip>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Select label="Эпоха" value={decadeFilter} onChange={(v) => setDecadeFilter(v as typeof decadeFilter)}>
                <option value="all">Любой год</option>
                <option value="2020s">2020-е</option>
                <option value="2010s">2010-е</option>
                <option value="2000s">2000-е</option>
                <option value="90s">90-е</option>
                <option value="80s">80-е</option>
                <option value="older">70-е и раньше</option>
              </Select>
              <Select label="Сортировка релизов" value={sortBy} onChange={(v) => setSortBy(v as typeof sortBy)}>
                <option value="popular">По популярности</option>
                <option value="year_desc">Сначала новые</option>
                <option value="year_asc">Сначала старые</option>
                <option value="exact">Точные совпадения</option>
              </Select>
              <Select label="Источник музыки" value={src} onChange={(v) => setSrc(v as typeof src)}>
                <option value="ia">Internet Archive</option>
                <option value="all">Все источники</option>
                <option value="audius">Audius</option>
                <option value="openverse">Openverse</option>
                <option value="commons">Wikimedia Commons</option>
              </Select>
            </div>
            {activeFiltersCount > 0 && (
              <div className="flex justify-end">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm text-xs"
                  onClick={() => {
                    setFormatFilter("all");
                    setDecadeFilter("all");
                    setSortBy("popular");
                    setSrc("ia");
                  }}
                >
                  <X size={13} /> Сбросить все фильтры
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Подборки и недавние запросы — строгий монохромный Obsidian Glass, без кислотных иконок */}
      {!q.trim() && (
        <div className="space-y-2">
          {recentQueries.length > 0 && (
            <div className="-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 no-scrollbar lg:mx-0 lg:flex-wrap lg:px-0">
              <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted">
                <History size={12} /> Недавние:
              </span>
              {recentQueries.map((term) => (
                <Chip key={term} onClick={() => setQ(term)}>
                  {term}
                </Chip>
              ))}
            </div>
          )}

          <div className="-mx-4 flex items-center gap-1 overflow-x-auto border-b border-line/50 px-4 pb-2 no-scrollbar lg:mx-0 lg:flex-wrap lg:px-0">
            <button
              type="button"
              onClick={() => setColGroup("all")}
              className={cn(
                "shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition",
                colGroup === "all" ? "bg-surface-2 text-ink" : "text-muted hover:text-ink",
              )}
            >
              Все подборки
            </button>
            {COLLECTION_GROUPS.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setColGroup(g.id)}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition",
                  colGroup === g.id ? "bg-surface-2 text-ink" : "text-muted hover:text-ink",
                )}
              >
                {g.title}
              </button>
            ))}
          </div>

          <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 py-0.5 no-scrollbar lg:mx-0 lg:flex-wrap lg:px-0">
            {(colGroup === "all" ? COLLECTIONS.slice(0, 14) : COLLECTIONS.filter((c) => c.group === colGroup)).map((c) => {
              const active = !showDirectTracks && col.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  title={c.desc}
                  onClick={() => {
                    setQ("");
                    setMode("artist");
                    setSrc("ia");
                    setCol(c);
                  }}
                  className={cn(
                    "shrink-0 whitespace-nowrap rounded-xl border px-3.5 py-2 text-[0.83rem] font-semibold transition active:scale-[0.98]",
                    active
                      ? "border-accent/50 bg-accent/15 text-accent shadow-[0_0_20px_-6px_var(--accent)]"
                      : "border-[var(--air-card-border)] bg-surface/60 text-ink/85 backdrop-blur-md hover:border-white/20 hover:bg-surface-2 hover:text-ink",
                  )}
                >
                  {c.title}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {srcErr && !loading && (
        <div className="card flex flex-wrap items-center gap-3 p-3.5 text-sm" role="alert">
          <WifiOff size={18} className="shrink-0 text-bad" />
          <div className="min-w-0 flex-1">
            <b>Источники не отвечают.</b> <span className="text-muted">{srcErr || "Поиск не дал результата — сеть или каталог временно недоступны."}</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm shrink-0" onClick={() => setRetryNonce((n) => n + 1)}>
            <RotateCcw size={14} /> Повторить
          </button>
        </div>
      )}
      {showDirectTracks ? (
        <div className="card divide-y divide-line/60 p-1.5">
          {loading ? (
            Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-2.5 py-2.5">
                <i className="skeleton h-12 w-12 rounded-2xl" />
                <div className="flex-1 space-y-2">
                  <i className="skeleton block h-3.5 w-1/2 rounded" />
                  <i className="skeleton block h-3 w-1/3 rounded" />
                </div>
              </div>
            ))
          ) : tracksRes.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted">Треки не найдены. Попробуйте другой запрос или источник.</div>
          ) : (
            tracksRes.map((t, i) => {
              const canDl = t.provider !== "audius" || audiusCanDownload(t);
              return (
                <div key={t.id} className="row-hover group flex items-center gap-3 rounded-2xl px-2.5 py-2 rise" style={{ ["--i" as string]: Math.min(i, 12) }}>
                  <button className="relative shrink-0" onClick={() => playTrackItems(tracksRes, i, "Открытая музыка")} aria-label={`Слушать ${t.title}`}>
                    <Cover s={{ name: t.title, logo: t.logo, icon: "g:music2" }} size={48} radius={24} />
                    <span className="absolute inset-0 grid place-items-center rounded-[24%] bg-black/45 text-white opacity-0 transition group-hover:opacity-100">
                      <Play size={16} fill="currentColor" strokeWidth={0} />
                    </span>
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[0.93rem] font-semibold">{t.title}</div>
                    <div className="truncate text-xs text-muted">
                      {[t.creator, t.providerName, t.licenseName].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  {t.duration ? <span className="hidden text-xs text-muted sm:inline tnum">{fmtClock(t.duration)}</span> : null}
                  {canDl && (
                    <button
                      className="btn btn-ghost btn-icon btn-sm"
                      title="Скачать в плейлист"
                      aria-label="Скачать в плейлист"
                      onClick={() => openPicker({ items: [t], suggest: t.creator || "Музыка офлайн", cover: t.logo, downloadAfterAdd: true })}
                    >
                      <Download size={15} />
                    </button>
                  )}
                  <button
                    className="btn btn-ghost btn-icon btn-sm"
                    title="В плейлист"
                    aria-label="В плейлист"
                    onClick={() => openPicker({ items: [t], suggest: t.creator || "Музыка", cover: t.logo })}
                  >
                    <ListPlus size={16} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-base font-bold tracking-tight">
                {q.trim() ? `Результаты: «${q.trim()}»` : col.title}
              </h3>
              {!loading && displayedAlbums.length > 0 && (
                <span className="text-xs font-medium text-muted tnum">
                  {displayedAlbums.length} {plural(displayedAlbums.length, "релиз", "релиза", "релизов")}
                </span>
              )}
              {fallbackExpanded && (
                <span className="tag tag-tint">Расширили поиск</span>
              )}
            </div>
          </div>
          {loading ? (
            <div className="relative min-h-[22rem]">
              {/* Фоновая сетка скелетонов именно там, где спавнятся альбомы */}
              <div className="grid grid-cols-2 gap-3.5 opacity-45 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4" aria-hidden="true">
                {Array.from({ length: 8 }, (_, i) => (
                  <div key={i} className="space-y-2.5">
                    <i className="skeleton block aspect-square w-full rounded-[22px]" />
                    <i className="skeleton block h-3.5 w-3/4 rounded" />
                    <i className="skeleton block h-3 w-1/2 rounded" />
                  </div>
                ))}
              </div>
              {/* Крупная стеклянная сцена загрузки в верхней-центральной части сетки (над мини-плеером) */}
              <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center px-4 pt-10 sm:pt-14">
                <div className="island flex min-w-[min(22rem,calc(100vw-3rem))] max-w-[26rem] flex-col items-center gap-4 rounded-[28px] border border-[var(--air-card-border)] px-9 py-7 text-center shadow-[0_28px_70px_-16px_rgb(0_0_0/0.7)] backdrop-blur-2xl">
                  <div className="relative grid h-20 w-20 place-items-center">
                    <span className="absolute inset-0 animate-ping rounded-full bg-accent/20" style={{ animationDuration: "2s" }} />
                    <span className="absolute inset-2.5 animate-ping rounded-full bg-accent/30" style={{ animationDuration: "2s", animationDelay: "0.5s" }} />
                    <span className="relative grid h-14 w-14 place-items-center rounded-full bg-accent/18 text-accent ring-1 ring-accent/45 shadow-[0_0_24px_-4px_var(--accent)]">
                      <Disc3 size={28} className="animate-spin" style={{ animationDuration: "2.2s" }} />
                    </span>
                  </div>
                  <div className="w-full min-w-0">
                    <div className="truncate font-display text-base font-bold tracking-tight text-ink sm:text-lg">
                      {q.trim() ? `Ищем «${q.trim()}»…` : `Загружаем «${col.title}»…`}
                    </div>
                    <div className="mt-1.5 flex items-center justify-center gap-2.5 text-xs font-medium text-muted sm:text-sm">
                      <span>Internet Archive</span>
                      <span className="eqbars text-accent" aria-hidden>
                        <i /><i /><i /><i />
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : displayedAlbums.length === 0 ? (
            <EmptyState icon={Disc3} title="Релизы не найдены" text="Попробуйте переключить режим на «Трек» или выбрать другую коллекцию." />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
                {displayedAlbums.map((c, i) => {
                  const busyPlay = playingAlbumId === c.id;
                  const tracksBadge =
                    c.trackCount && c.trackCount > 0
                      ? `${c.trackCount} ${plural(c.trackCount, "трек", "трека", "треков")}`
                      : "Сборник";
                  return (
                    <div
                      key={c.id}
                      onPointerEnter={() => prefetchAlbumTracks(c.id, c)}
                      className="group rise relative flex flex-col text-left"
                      style={{ ["--i" as string]: Math.min(i, 12) }}
                    >
                      <div className="relative overflow-hidden rounded-[22px] ring-1 ring-white/10 shadow-[0_12px_32px_-16px_rgb(0_0_0/0.6)] transition-shadow duration-300 group-hover:shadow-[0_18px_40px_-14px_rgb(0_0_0/0.75)]">
                        <button
                          type="button"
                          onClick={() => setOpenAlbum(c)}
                          className="block w-full text-left"
                          aria-label={`Открыть релиз «${c.title}»`}
                        >
                          <Cover
                            s={{ name: c.title, logo: c.cover, icon: "g:disc" }}
                            size="fill"
                            radius={0}
                            className="transition-transform duration-500 ease-out group-hover:scale-[1.05]"
                          />
                        </button>

                        {/* Мягкий нижний градиент для читаемости стеклянных бейджей */}
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />

                        {/* Бейдж года в правом верхнем углу */}
                        {c.year && (
                          <span className="pointer-events-none absolute right-2.5 top-2.5 rounded-full border border-white/15 bg-black/50 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-white/90 backdrop-blur-md tnum">
                            {c.year}
                          </span>
                        )}

                        {/* Стеклянный бейдж количества треков в левом нижнем углу */}
                        <span className="pointer-events-none absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/55 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm backdrop-blur-md tnum">
                          <ListMusic size={12} className="shrink-0 text-accent" />
                          <span>{tracksBadge}</span>
                        </span>

                        {/* Кнопка 1-клик Play в правом нижнем углу */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void playAlbumDirect(c);
                          }}
                          disabled={busyPlay}
                          aria-label={`Слушать сразу «${c.title}»`}
                          title="Слушать сразу"
                          className="absolute bottom-2.5 right-2.5 grid h-9 w-9 place-items-center rounded-full bg-accent text-white shadow-lg transition duration-200 hover:scale-105 active:scale-95 sm:h-10 sm:w-10 sm:opacity-0 sm:translate-y-1 sm:group-hover:translate-y-0 sm:group-hover:opacity-100 focus-visible:opacity-100"
                        >
                          {busyPlay ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
                        </button>
                      </div>

                      <button type="button" onClick={() => setOpenAlbum(c)} className="mt-2.5 px-0.5 text-left">
                        <div className="truncate text-[0.94rem] font-semibold leading-snug tracking-tight transition-colors group-hover:text-accent">
                          {c.title}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-muted">
                          {c.creator || "Сборник Archive.org"}
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
              {hasMore && (
                <div className="mt-5 flex justify-center">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={loadingMore}
                    onClick={() => void loadMoreAlbums()}
                  >
                    {loadingMore ? <Loader2 size={15} className="animate-spin" /> : null}
                    {loadingMore ? "Загружаем ещё…" : "Показать ещё"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <Disclosure title="Почему здесь не вся дискография?">
        Мы показываем только то, что опубликовано в открытых каталогах и разрешено слушать онлайн. Коммерческие релизы, которых нет в открытом доступе, можно добавить в «Плейлисты» со своего устройства.
      </Disclosure>

      <Modal open={!!openAlbum} onClose={() => setOpenAlbum(null)} size="lg" mobile="page" title="Релиз" eyebrow="Internet Archive">
        {openAlbum && (
          <div className="space-y-5 px-5 pb-6 md:px-6">
            <div className="flex items-center gap-4">
              <Cover
                s={{ name: albumData?.title || openAlbum.title, logo: albumData?.cover || openAlbum.cover, icon: "g:disc" }}
                size={112}
                radius={22}
                className="shadow-lg"
              />
              <div className="min-w-0">
                <h3 className="font-display text-xl font-bold leading-tight tracking-tight md:text-2xl">{albumData?.title || openAlbum.title}</h3>
                <p className="text-sm text-muted">
                  {[
                    albumData?.creator || openAlbum.creator,
                    openAlbum.year,
                    albumData ? `${albumData.tracks.length} ${plural(albumData.tracks.length, "трек", "трека", "треков")}` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
            </div>

            {loadingAlbum ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted">
                <Loader2 size={18} className="animate-spin" /> Читаем список дорожек…
              </div>
            ) : albumData?.issue ? (
              <ArchiveIssuePanel
                albumId={openAlbum.id}
                albumTitle={albumData.title || openAlbum.title}
                albumCreator={albumData.creator || openAlbum.creator}
                issue={albumData.issue}
                onOpenAlternative={(alt) => {
                  setSelecting(false);
                  setPicked(new Set());
                  setOpenAlbum(alt);
                }}
                onPlayAlternative={(alt) => {
                  playTrackItems(alt.tracks, 0, alt.album.title);
                  setOpenAlbum(null);
                }}
              />
            ) : albumData && albumData.tracks.length > 0 ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <button
                    className="btn btn-tint btn-pill"
                    onClick={() => {
                      playTrackItems(chosenAlbumTracks, 0, albumData.title);
                      setOpenAlbum(null);
                    }}
                  >
                    <Play size={16} fill="currentColor" strokeWidth={0} /> Слушать
                  </button>
                  <button
                    className="btn btn-ghost btn-pill"
                    onClick={() => openPicker({ items: chosenAlbumTracks, suggest: albumData.title, cover: albumData.cover })}
                  >
                    <ListPlus size={16} /> {selecting && picked.size > 0 ? `В плейлист (${picked.size})` : "Добавить альбом"}
                  </button>
                  <button
                    className="btn btn-ghost btn-pill"
                    onClick={() => openPicker({ items: chosenAlbumTracks, suggest: albumData.title, cover: albumData.cover, downloadAfterAdd: true })}
                  >
                    <Download size={16} /> Скачать офлайн
                  </button>
                  <button
                    className="btn btn-ghost btn-pill"
                    onClick={() => {
                      playTrackItems(chosenAlbumTracks, 0, albumData.title, true);
                      setOpenAlbum(null);
                    }}
                  >
                    <Shuffle size={16} /> Перемешать
                  </button>
                  <button className={cn("btn btn-pill", selecting ? "btn-tint" : "btn-ghost")} onClick={() => { setSelecting(!selecting); setPicked(new Set()); }}>
                    <Check size={16} /> Выбрать треки
                  </button>
                  {selecting && albumData && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-pill"
                      onClick={() =>
                        setPicked((prev) => (prev.size === albumData.tracks.length ? new Set() : new Set(albumData.tracks.map((_, i) => i))))
                      }
                    >
                      {picked.size === albumData.tracks.length ? "Снять выбор" : "Выбрать все"}
                    </button>
                  )}
                </div>

                <ul ref={albumListRef} className="card divide-y divide-line/60 p-1.5">
                  {albumVirtual.padTop > 0 && <li aria-hidden data-pad="1" style={{ height: albumVirtual.padTop }} />}
                  {albumData.tracks.slice(albumVirtual.start, albumVirtual.end).map((tr, j) => {
                    const i = j + albumVirtual.start;
                    return (
                    <li key={tr.id}>
                      <button
                        aria-label={`Включить «${tr.title}»`}
                        className="row-hover flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left"
                        onClick={() => {
                          if (selecting) {
                            setPicked((s) => {
                              const n = new Set(s);
                              if (n.has(i)) n.delete(i); else n.add(i);
                              return n;
                            });
                          } else {
                            playTrackItems(albumData.tracks, i, albumData.title);
                          }
                        }}
                      >
                        {selecting ? (
                          <span className={cn("grid h-6 w-6 place-items-center rounded-full border-2 transition-all", picked.has(i) ? "border-tint bg-tint text-tint-ink" : "border-line text-transparent")}>
                            <Check size={13} strokeWidth={3} />
                          </span>
                        ) : (
                          <span className="w-6 text-center text-sm text-muted tnum">{i + 1}</span>
                        )}
                        <span className="min-w-0 flex-1 truncate text-[0.93rem] font-semibold">{tr.title}</span>
                        {tr.duration ? <span className="text-xs text-muted tnum">{fmtClock(tr.duration)}</span> : null}
                      </button>
                    </li>
                    );
                  })}
                  {albumVirtual.padBottom > 0 && <li aria-hidden data-pad="1" style={{ height: albumVirtual.padBottom }} />}
                </ul>

                {albumData.source === "cd-image" && (
                  <p className="rounded-2xl bg-surface-2 p-3.5 text-xs leading-relaxed text-muted">
                    Этот релиз хранится как аудио CD-образ. Читаем только дорожки, отмеченные в .cue, — без скачивания всего диска.
                  </p>
                )}
                {albumData.notice && (
                  <p className="rounded-2xl bg-surface-2 p-3.5 text-xs leading-relaxed text-muted">
                    {albumData.notice}
                  </p>
                )}
              </>
            ) : null}

            <div className="card flex items-center justify-between gap-3 px-4 py-3">
              <div>
                <div className="text-sm font-semibold">Internet Archive</div>
                <div className="text-xs text-muted">Страница оригинала и лицензия</div>
              </div>
              <a
                className="btn btn-ghost btn-sm"
                href={`https://archive.org/details/${encodeURIComponent(openAlbum.id)}`}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={14} /> Открыть
              </a>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
