import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCollapseOnScroll } from "../../lib/hooks";
import {
  Check,
  Disc3,
  Download,
  ExternalLink,
  Headphones,
  LayoutGrid,
  List,
  ListPlus,
  Loader2,
  Mic2,
  Globe2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SearchX,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  WifiOff,
  X,
} from "lucide-react";
import { albumTracks, ensureAlbumMeta, type Album, type AlbumContents } from "../../lib/archive";
import { ArchiveIssuePanel } from "../ui/ArchiveIssuePanel";
import {
  ALL_FEED_SOURCES,
  appendUniqueFeedItems,
  clearFeedBatchCache,
  createFeedCursor,
  FEED_CATEGORIES,
  fetchNextFeedBatch,
  filterAndSortFeed,
  getSavedFeedSession,
  isIaOnlyMode,
  MUSIC_FEED_SOURCES,
  prefetchNextFeedBatch,
  randomFeedSeed,
  isFeedItemCached,
  setSavedFeedSession,
  type FeedCategoryId,
  type FeedContentFilter,
  type FeedDurationFilter,
  type FeedFormatFilter,
  type FeedPersonalSeeds,
  type FeedItem,
  type FeedOfflineFilter,
  type FeedSortMode,
  type FeedSourceId,
} from "../../lib/infiniteFeed";
import { gotoPlaylist, openPicker } from "../../lib/picker";
import { player } from "../../lib/player";
import { itemStationId, itemToStation } from "../../lib/playlistModel";
import { createPlaylist, listPlaylists, quickSaveOffline, useItemQuickDownload } from "../../lib/playlists";
import { episodeToItem, playEpisodes, showEpisodes, type Episode } from "../../lib/podcasts";
import type { Show } from "../../lib/sources";
import { cn } from "../../utils/cn";
import { useVirtualWindow } from "../ui/virtualWindow";
import type { PlayStatus, PlaylistItem, Station } from "../types";
import { Cover } from "../ui/Cover";
import { Modal, toast } from "../ui/Modal";
import { Chip, EmptyState, Eq, Field, SearchInput, Segmented, Select } from "../ui/primitives";
import { fmtClock, hueOf, plural } from "../util";

export interface InfiniteFeedProps {
  online: boolean;
  cachedIds: Set<string>;
  activeStation?: Station | null;
  playStatus?: PlayStatus;
  initialContent?: FeedContentFilter;
  /** Запрос из плеера/треков («найти исполнителя») — подставляется в поиск ленты. */
  initialFeedQuery?: string;
  /** Меняет значение → запрос подставляется заново. */
  feedQueryNonce?: number;
  /** Открыть глобус с поиском города по запросу. */
  onGlobeSearch?: (query: string) => void;
  /** Персональные семена «Микса» из избранных/недавних станций (англ. жанры Audius). */
  personalSeeds?: string[];
}

const SOURCE_LABELS: [FeedSourceId, string][] = [
  ["podcasts", "Apple Podcasts"],
  ["audius", "Audius"],
  ["openverse", "Openverse · CC"],
  ["ia", "Archive.org"],
  ["commons", "Wikimedia"],
];

function playFeedQueue(playableItems: PlaylistItem[], startItem: PlaylistItem, title: string, shuffle = false) {
  if (!playableItems.length) return;
  const ordered = [...playableItems];
  if (shuffle && ordered.length > 1) {
    for (let i = ordered.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
    }
  }
  const targetStart = shuffle ? ordered[0] : startItem;
  const stations = ordered.map((it) => itemToStation(it));
  const startStationId = itemStationId(targetStart.id);
  const start = stations.find((s) => s.id === startStationId || s.id === targetStart.id) ?? stations[0];
  player.pin(stations);
  void player.play(start, stations.map((s) => s.id), {
    sourceContext: { kind: "collection", title },
  });
}

function QuickOfflineBtn({
  item,
  kind,
  cached,
  canDownload,
  compact = false,
}: {
  item: PlaylistItem;
  kind: "podcast" | "music";
  cached: boolean;
  canDownload: boolean;
  compact?: boolean;
}) {
  const qdl = useItemQuickDownload(item.id);
  if (!canDownload && !cached) return null;

  if (cached) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1 rounded-full bg-ok/15 font-bold text-ok",
          compact ? "h-8 px-2.5 text-[0.72rem]" : "h-9 px-3 text-xs"
        )}
        title="Доступно для прослушивания без интернета"
      >
        <Check size={13} strokeWidth={2.6} />
        <span className={cn(compact && "hidden sm:inline")}>Офлайн</span>
      </span>
    );
  }

  return (
    <button
      type="button"
      disabled={qdl.busy}
      onClick={() => void quickSaveOffline(item, kind)}
      title="Скачать в 1 клик в офлайн-фонотеку"
      aria-label={`Скачать офлайн ${item.title}`}
      className={cn(
        "btn btn-ghost shrink-0 rounded-full",
        compact ? "btn-sm !h-8 !px-2.5 text-xs" : "btn-sm !px-3"
      )}
    >
      {qdl.busy ? (
        <>
          <Loader2 size={14} className="animate-spin text-accent" />
          <span className="tnum text-xs text-accent">{qdl.pct > 0 ? `${qdl.pct}%` : "…"}</span>
        </>
      ) : (
        <>
          <Download size={14} />
          <span className={cn(compact && "hidden sm:inline")}>Офлайн</span>
        </>
      )}
    </button>
  );
}

let lastFeedSeed = 0;
function getInitialFeedSeed(): number {
  if (!lastFeedSeed) lastFeedSeed = randomFeedSeed();
  return lastFeedSeed;
}

export function InfiniteFeed({
  online,
  cachedIds,
  activeStation,
  playStatus,
  initialContent = "all",
  initialFeedQuery,
  feedQueryNonce,
  onGlobeSearch,
  personalSeeds,
}: InfiniteFeedProps) {
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [content, setContent] = useState<FeedContentFilter>(initialContent);
  const [category, setCategory] = useState<FeedCategoryId>("all");
  const [country, setCountry] = useState("ru");
  const [sources, setSources] = useState<FeedSourceId[]>(ALL_FEED_SOURCES);
  const [feedSeed, setFeedSeed] = useState<number>(getInitialFeedSeed);

  // Клиентские мгновенные фильтры и вид
  const [filtersOpen, setFiltersOpen] = useState(false);
  useCollapseOnScroll(filtersOpen, () => setFiltersOpen(false), 320);
  const [format, setFormat] = useState<FeedFormatFilter>("all");
  const [duration, setDuration] = useState<FeedDurationFilter>("any");
  const [offlineFilter, setOfflineFilter] = useState<FeedOfflineFilter>("all");
  const [sort, setSort] = useState<FeedSortMode>("smart");
  const [layout, setLayout] = useState<"cards" | "list">("cards");

  useEffect(() => {
    setContent(initialContent);
  }, [initialContent]);

  // «Найти исполнителя» из плеера: подставляем запрос в поиск ленты
  useEffect(() => {
    if (feedQueryNonce) setQ(initialFeedQuery ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedQueryNonce]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(q.trim()), q.trim() ? 320 : 20);
    return () => clearTimeout(t);
  }, [q]);

  const personal = useMemo<FeedPersonalSeeds | undefined>(
    () => (personalSeeds && personalSeeds.length ? { music: personalSeeds } : undefined),
    [personalSeeds]
  );
  const personalKey = personal ? personal.music.join(",") : "";

  const sessionKey = useMemo(
    () => [debouncedQ.toLowerCase(), category, content, country, [...sources].sort().join(","), personalKey, feedSeed].join("|"),
    [debouncedQ, category, content, country, sources, personalKey, feedSeed]
  );

  const cachedSession = getSavedFeedSession(sessionKey);
  const [items, setItems] = useState<FeedItem[]>(() => cachedSession?.items ?? []);
  const [hasMore, setHasMore] = useState<boolean>(() => cachedSession?.hasMore ?? true);
  const [initialLoading, setInitialLoading] = useState<boolean>(() => !cachedSession);
  // Аудит v2 U5: первая загрузка не удалась (медленная сеть) — отдельное состояние вместо «пока пусто»
  const [feedLoadError, setFeedLoadError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const cursorRef = useRef(cachedSession?.cursor ?? createFeedCursor());
  const inFlightRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const autoFillCountRef = useRef(0);
  const [appendError, setAppendError] = useState(false);

  const iaOnly = useMemo(() => isIaOnlyMode(sources, content), [sources, content]);

  const fetchBatch = useCallback(
    async (reset: boolean, forceRefresh = false) => {
      if (!online) return;
      if (inFlightRef.current && !reset) return;

      if (reset) {
        abortRef.current?.abort();
        autoFillCountRef.current = 0;
        if (forceRefresh) {
          clearFeedBatchCache({ query: debouncedQ, category, content, country, sources, personal, seed: feedSeed });
        }
      }
      const ctl = new AbortController();
      abortRef.current = ctl;
      inFlightRef.current = true;
      setAppendError(false);

      if (reset) {
        cursorRef.current = createFeedCursor();
        setInitialLoading(true);
        setFeedLoadError(false);
        setHasMore(true);
      } else {
        lastAppendAtRef.current = Date.now();
        setLoadingMore(true);
      }

      try {
        const res = await fetchNextFeedBatch(
          {
            query: debouncedQ,
            category,
            content,
            country,
            sources,
            personal,
            seed: feedSeed,
          },
          cursorRef.current,
          ctl.signal
        );
        if (ctl.signal.aborted) return;

        if (res.allFailed) {
          if (reset) {
            setItems([]);
            setFeedLoadError(true);
          } else {
            setAppendError(true);
          }
          return;
        }

        // Прогреваем следующую порцию заранее только в смешанном режиме (IA-only не перегружаем)
        if (res.hasMore && offlineFilter !== "cached" && !iaOnly) {
          prefetchNextFeedBatch({ query: debouncedQ, category, content, country, sources, personal, seed: feedSeed }, cursorRef.current);
        }

        setItems((prev) => {
          // Аудит №82/91/127: DOM и сессия ограничены 300 записями, с жёсткой дедупликацией по uid
          const next = reset ? appendUniqueFeedItems([], res.items, 300) : appendUniqueFeedItems(prev, res.items, 300);
          if (next.length > 0) {
            setSavedFeedSession({
              key: sessionKey,
              items: next,
              hasMore: res.hasMore,
              cursor: cursorRef.current,
            });
          }
          return next;
        });
        setHasMore(res.hasMore);
        setFeedLoadError(false);
      } catch {
        // прерванный запрос (начался новый) — не считаем ошибкой
        if (abortRef.current === ctl) {
          if (reset) setFeedLoadError(true);
          else setAppendError(true);
        }
      } finally {
        if (abortRef.current === ctl) {
          if (!reset) lastAppendAtRef.current = Date.now();
          inFlightRef.current = false;
          setInitialLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [online, debouncedQ, category, content, country, sources, personal, feedSeed, sessionKey, offlineFilter, iaOnly]
  );

  // Перезапуск потока при смене поискового запроса, темы, типа контента или источников
  useEffect(() => {
    if (!online) return;
    setFeedLoadError(false);
    setAppendError(false);
    autoFillCountRef.current = 0;
    const saved = getSavedFeedSession(sessionKey);
    if (saved && saved.items.length > 0) {
      cursorRef.current = saved.cursor;
      setItems(saved.items);
      setHasMore(saved.hasMore);
      setInitialLoading(false);
      return;
    }
    void fetchBatch(true);
    return () => {
      abortRef.current?.abort();
      inFlightRef.current = false;
    };
  }, [online, sessionKey, fetchBatch]);

  const visibleItems = useMemo(
    () =>
      filterAndSortFeed(items, {
        format,
        duration,
        offline: offlineFilter,
        sort,
        cachedIds,
      }),
    [items, format, duration, offlineFilter, sort, cachedIds]
  );

  const visibleAlbums = useMemo(
    () => visibleItems.filter((it): it is Extract<FeedItem, { kind: "album" }> => it.kind === "album").map((it) => it.album),
    [visibleItems]
  );

  // Если клиентский фильтр сильно сузил уже загруженные карточки, аккуратно догружаем ещё (не более 2 раз подряд)
  useEffect(() => {
    if (!online || initialLoading || loadingMore || !hasMore || feedLoadError || appendError) return;
    if (offlineFilter === "cached") return; // локальный кэш сетью не расширишь
    if (iaOnly && (format === "playable" || duration !== "any")) return; // в IA-only только альбомы без фиксированной длины
    if (visibleItems.length < 8 && items.length < 140 && autoFillCountRef.current < 2) {
      autoFillCountRef.current += 1;
      void fetchBatch(false);
    }
  }, [online, initialLoading, loadingMore, hasMore, feedLoadError, appendError, visibleItems.length, items.length, offlineFilter, iaOnly, format, duration, fetchBatch]);

  const hasVisibleItems = visibleItems.length > 0;
  const lastAppendAtRef = useRef(0);

  // IntersectionObserver внутри скролл-контейнера <main> с опережением 320px
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !online || !hasMore || initialLoading || !hasVisibleItems || appendError || feedLoadError) return;
    const scrollRoot = el.closest("main");
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting) || inFlightRef.current || !hasMore) return;
        const now = Date.now();
        if (now - lastAppendAtRef.current < 400) return;
        lastAppendAtRef.current = now;
        void fetchBatch(false);
      },
      {
        root: scrollRoot ?? null,
        rootMargin: "0px 0px 320px 0px",
        threshold: 0.01,
      }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [online, hasMore, initialLoading, hasVisibleItems, appendError, feedLoadError, fetchBatch]);

  // Непрерывная очередь всех проигрываемых элементов текущей ленты
  const playableQueue = useMemo<PlaylistItem[]>(
    () =>
      visibleItems
        .filter((it): it is Extract<FeedItem, { kind: "episode" | "track" }> => it.kind === "episode" || it.kind === "track")
        .map((it) => it.playlistItem),
    [visibleItems]
  );

  const feedContextTitle = useMemo(() => {
    if (debouncedQ) return `Лента: ${debouncedQ}`;
    const cat = FEED_CATEGORIES.find((c) => c.id === category);
    return cat ? `Лента · ${cat.label}` : "Бесконечная лента";
  }, [debouncedQ, category]);

  const handlePlayEntry = useCallback(
    (item: PlaylistItem, customQueue?: PlaylistItem[], customTitle?: string) => {
      const sid = itemStationId(item.id);
      const isCur = !!activeStation && (activeStation.id === sid || activeStation.id === item.id);
      if (isCur && playStatus && playStatus !== "idle" && playStatus !== "error") {
        player.toggle();
        return;
      }
      const q = customQueue?.length ? customQueue : playableQueue.length ? playableQueue : [item];
      playFeedQueue(q, item, customTitle ?? feedContextTitle, false);
    },
    [activeStation, playStatus, playableQueue, feedContextTitle]
  );

  // Встроенные шторки шоу и альбомов без потери позиции скролла ленты
  const [openedShow, setOpenedShow] = useState<{ show: Show; country: string } | null>(null);
  const [showEps, setShowEps] = useState<Episode[]>([]);
  const [loadingShow, setLoadingShow] = useState(false);
  const [showSubCount, setShowSubCount] = useState("10");
  // Аудит №58: выпуски показываются порциями по 40 вместо безлимитного среза
  const [epsLimit, setEpsLimit] = useState(40);

  useEffect(() => {
    if (!openedShow || !online) return;
    const ctl = new AbortController();
    setLoadingShow(true);
    setShowEps([]);
    setEpsLimit(40);
    showEpisodes(openedShow.show, openedShow.country, ctl.signal, 80)
      .then((eps) => {
        if (!ctl.signal.aborted) setShowEps(eps);
      })
      .catch(() => {
        if (!ctl.signal.aborted) toast("Не удалось загрузить выпуски шоу", "error");
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoadingShow(false);
      });
    return () => ctl.abort();
  }, [openedShow, online]);

  const openPodcastByEpisode = useCallback(
    (ep: Episode, epCountry: string) => {
      if (!ep.showId) return;
      setOpenedShow({
        show: {
          id: ep.showId,
          name: ep.showName || ep.name,
          artist: ep.showName || "Подкаст",
          art: ep.logo || "",
          genre: "Подкасты",
          episodes: 0,
        },
        country: epCountry,
      });
    },
    []
  );

  const subscribeOpenedShow = async () => {
    if (!openedShow) return;
    const { show, country: showCountry } = openedShow;
    const existing = (await listPlaylists()).find((l) => l.follow?.showId === show.id);
    if (existing) {
      setOpenedShow(null);
      toast(`Вы уже подписаны на «${show.name}»`, "info", {
        label: "Открыть",
        run: () => gotoPlaylist(existing.id),
      });
      return;
    }
    const take = showSubCount === "all" ? showEps : showEps.slice(0, Number(showSubCount) || 10);
    const created = await createPlaylist(show.name, take.map(episodeToItem), {
      desc: show.artist,
      cover: show.art,
      follow: {
        showId: show.id,
        country: showCountry,
        name: show.name,
        artist: show.artist,
        art: show.art,
        genre: show.genre,
        checkedAt: Date.now(),
      },
    });
    setOpenedShow(null);
    toast(`Подписка «${show.name}» создана`, "ok", {
      label: "Открыть",
      run: () => gotoPlaylist(created.id),
    });
  };

  const [openedAlbum, setOpenedAlbum] = useState<Album | null>(null);
  const [albumData, setAlbumData] = useState<AlbumContents | null>(null);
  const albumListRef = useRef<HTMLUListElement>(null);
  // сотни дорожек в релизе не должны монтироваться целиком
  const albumVirtual = useVirtualWindow(albumListRef, albumData?.tracks.length ?? 0, 54, (albumData?.tracks.length ?? 0) > 60);
  const [loadingAlbum, setLoadingAlbum] = useState(false);
  // Активный трек открытого альбома — для честной индикации «играет/пауза» в списке дорожек
  const albumCurrentTrack = useMemo(() => {
    if (!albumData?.tracks.length) return undefined;
    return albumData.tracks.find((t) => {
      const sid = itemStationId(t.id);
      return !!activeStation && (activeStation.id === sid || activeStation.id === t.id);
    });
  }, [albumData, activeStation]);

  useEffect(() => {
    if (!openedAlbum) {
      setAlbumData(null);
      return;
    }
    const ctl = new AbortController();
    setLoadingAlbum(true);
    setAlbumData(null);
    albumTracks(openedAlbum.id, ctl.signal, openedAlbum)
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
  }, [openedAlbum]);

  const [launchingAlbumId, setLaunchingAlbumId] = useState<string | null>(null);
  const launchAlbumPlayback = useCallback(async (album: Album, fallbackCandidates?: Album[]) => {
    if (launchingAlbumId) return;
    const queue = [album, ...(fallbackCandidates ?? []).filter((a) => a.id !== album.id).slice(0, 4)];
    setLaunchingAlbumId(album.id);
    try {
      let lastAlbum = album;
      let lastIssueTitle: string | undefined;
      for (const candidate of queue) {
        setLaunchingAlbumId(candidate.id);
        lastAlbum = candidate;
        const data = await albumTracks(candidate.id, undefined, candidate);
        if (data.tracks.length) {
          playFeedQueue(data.tracks, data.tracks[0], data.title || candidate.title, false);
          toast(`Включён альбом «${data.title || candidate.title}»`, "ok");
          return;
        }
        lastIssueTitle = data.issue?.title;
      }
      toast(lastIssueTitle || "В этом релизе нет доступных аудиодорожек", "info");
      setOpenedAlbum(lastAlbum);
    } catch (e) {
      toast((e as Error).message || "Не удалось загрузить альбом Archive.org", "error");
    } finally {
      setLaunchingAlbumId(null);
    }
  }, [launchingAlbumId]);

  const toggleSource = (id: FeedSourceId) => {
    setSources((prev) => {
      const next = prev.includes(id)
        ? prev.length > 1
          ? prev.filter((x) => x !== id)
          : prev
        : [...prev, id];
      const hasPod = next.includes("podcasts");
      const hasMus = next.some((s) => s !== "podcasts");
      if (!hasPod && content === "podcasts") setContent("music");
      else if (!hasMus && content === "music") setContent("podcasts");
      return next;
    });
  };

  const selectContent = (next: FeedContentFilter) => {
    setContent(next);
    if (next === "podcasts" && !sources.includes("podcasts")) {
      setSources((prev) => [...prev, "podcasts"]);
    } else if (next === "music" && !sources.some((s) => s !== "podcasts")) {
      setSources(MUSIC_FEED_SOURCES);
    }
  };

  const toggleOnlyArchive = () => {
    if (iaOnly) {
      setSources(ALL_FEED_SOURCES);
      setContent("all");
      return;
    }
    setSources(["ia"]);
    setContent("music");
    if (format === "playable") setFormat("all");
    if (duration !== "any") setDuration("any");
  };

  const rerollFeed = () => {
    clearFeedBatchCache();
    const next = randomFeedSeed();
    lastFeedSeed = next;
    setFeedSeed(next);
    setFeedLoadError(false);
    setAppendError(false);
  };

  const activeFilterCount =
    (content !== "all" ? 1 : 0) +
    (format !== "all" ? 1 : 0) +
    (duration !== "any" ? 1 : 0) +
    (offlineFilter !== "all" ? 1 : 0) +
    (sort !== "smart" ? 1 : 0) +
    (sources.length < ALL_FEED_SOURCES.length ? 1 : 0);

  const resetAllFilters = () => {
    setQ("");
    setDebouncedQ("");
    setContent("all");
    setCategory("all");
    setFormat("all");
    setDuration("any");
    setOfflineFilter("all");
    setSort("smart");
    setSources(ALL_FEED_SOURCES);
    setFeedLoadError(false);
    setAppendError(false);
  };

  if (!online && items.length === 0) {
    return (
      <EmptyState
        icon={WifiOff}
        title="Бесконечная лента работает онлайн"
        text="Когда интернет вернётся, здесь откроется живой поток подкастов и музыки. Всё, что вы уже скачали в память, ждёт вас в разделе «Плейлисты → Музыка офлайн»."
      />
    );
  }

  const activeCatDef = FEED_CATEGORIES.find((c) => c.id === category) ?? FEED_CATEGORIES[0];

  return (
    <div className="space-y-4" data-discover-panel="feed">
      {/* Липкая стеклянная панель управления лентой (без острых углов поверх DynamicBG) */}
      <div className="sticky-bar space-y-2.5 !z-10 md:!top-[3.7rem]">
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            className="min-w-[7.5rem] flex-1 sm:min-w-[12rem]"
            value={q}
            onChange={setQ}
            placeholder="Поиск в ленте…"
            label="Поиск по бесконечной ленте"
          />

          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            aria-expanded={filtersOpen}
            aria-label="Фильтры ленты"
            className={cn(
              "btn btn-ghost shrink-0 !px-3",
              (filtersOpen || activeFilterCount > 0) && "!border-accent bg-tint-soft/70"
            )}
          >
            <SlidersHorizontal size={16} />
            <span className="hidden sm:inline">Фильтры</span>
            {activeFilterCount > 0 && (
              <span className="grid h-5 min-w-5 place-items-center rounded-full bg-tint px-1 text-[0.7rem] font-bold text-tint-ink">
                {activeFilterCount}
              </span>
            )}
          </button>

          <Segmented
            value={layout}
            onChange={setLayout}
            ariaLabel="Вид ленты"
            className="shrink-0"
            options={[
              { id: "cards", label: "", icon: LayoutGrid, title: "Карточки потока" },
              { id: "list", label: "", icon: List, title: "Компактный список" },
            ]}
          />
        </div>

        {/* глобус: искать запрос ленты на радио-планете */}
        {q.trim() && onGlobeSearch && (
          <button
            type="button"
            className="flex w-full items-center gap-2.5 rounded-2xl border border-line bg-surface-2/60 px-3.5 py-2.5 text-left text-sm font-semibold text-muted transition hover:border-tint hover:text-ink active:scale-[0.99]"
            onClick={() => onGlobeSearch(q.trim())}
          >
            <Globe2 size={16} className="shrink-0 text-tint" />
            Искать «{q.trim()}» на радио-планете — эфир всего мира
          </button>
        )}

        {/* Быстрые чипы настроений и рубрик: на телефоне — одна строка со скроллом (экономит полэкрана),
            на планшете/десктопе — переносятся строками */}
        <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto px-1 pb-0.5 no-scrollbar [&>*]:shrink-0 sm:flex-wrap sm:overflow-visible">
          {FEED_CATEGORIES.map((cat) => (
            <Chip
              key={cat.id}
              tint
              active={!debouncedQ && category === cat.id}
              onClick={() => {
                if (q) setQ("");
                setCategory(cat.id);
              }}
            >
              {cat.id === "all" && <Sparkles size={13} />}
              {cat.label}
            </Chip>
          ))}
          <Chip
            active={offlineFilter === "downloadable"}
            onClick={() => setOfflineFilter(offlineFilter === "downloadable" ? "all" : "downloadable")}
          >
            <Download size={13} /> Можно офлайн
          </Chip>
          <Chip
            tint
            active={iaOnly}
            onClick={toggleOnlyArchive}
          >
            <Disc3 size={13} /> Только Archive.org
          </Chip>
        </div>

        {/* Раскрывающаяся панель точной фильтрации */}
        <div
          className="grid transition-[grid-template-rows,opacity] duration-500"
          style={{
            gridTemplateRows: filtersOpen ? "1fr" : "0fr",
            opacity: filtersOpen ? 1 : 0,
            transitionTimingFunction: "var(--ease)",
          }}
        >
          <div className="overflow-hidden">
            {/* Панель фильтров прокручивается внутри (и на телефоне, и на невысоких экранах ноутбуков), чтобы прокрутка не закрывала её */}
            <div className="card mt-1 max-h-[45dvh] space-y-3.5 overflow-y-auto p-3.5 sm:max-h-[42dvh] sm:p-4">
              <div className="grid gap-3.5 md:grid-cols-3">
                <div>
                  <div className="eyebrow mb-2">Что показываем</div>
                  <div role="group" aria-label="Тип контента ленты" className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ["all", "Микс"],
                        ["podcasts", "Подкасты"],
                        ["music", "Музыка"],
                      ] as [FeedContentFilter, string][]
                    ).map(([id, label]) => (
                      <Chip key={id} active={content === id} onClick={() => selectContent(id)}>
                        {label}
                      </Chip>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="eyebrow mb-2">Формат карточек</div>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ["all", "Все форматы"],
                        ["playable", "Только аудиодорожки"],
                        ["collections", "Шоу и альбомы"],
                      ] as [FeedFormatFilter, string][]
                    ).map(([id, label]) => (
                      <Chip key={id} active={format === id} onClick={() => setFormat(id)}>
                        {label}
                      </Chip>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="eyebrow mb-2">Длительность</div>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ["any", "Любая"],
                        ["short", "До 7 мин"],
                        ["medium", "7–30 мин"],
                        ["long", "30+ мин"],
                      ] as [FeedDurationFilter, string][]
                    ).map(([id, label]) => (
                      <Chip key={id} active={duration === id} onClick={() => setDuration(id)}>
                        {label}
                      </Chip>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="eyebrow mb-2">Доступность без сети</div>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ["all", "Все"],
                        ["downloadable", "Скачиваемые в 1 клик"],
                        ["cached", "Уже в памяти"],
                      ] as [FeedOfflineFilter, string][]
                    ).map(([id, label]) => (
                      <Chip key={id} tint={id !== "all"} active={offlineFilter === id} onClick={() => setOfflineFilter(id)}>
                        {label}
                      </Chip>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid gap-3 border-t border-line/60 pt-3 sm:grid-cols-[minmax(0,1fr)_13.5rem_12.5rem]">
                <div>
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span className="eyebrow">Источники потока</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSources(["ia"]);
                        setContent("music");
                      }}
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[0.68rem] font-semibold transition",
                        iaOnly ? "bg-tint text-tint-ink" : "bg-surface-2 text-muted hover:text-ink"
                      )}
                    >
                      Только Archive.org
                    </button>
                    {sources.length < ALL_FEED_SOURCES.length && (
                      <button
                        type="button"
                        onClick={() => {
                          setSources(ALL_FEED_SOURCES);
                          setContent("all");
                        }}
                        className="rounded-full bg-surface-2 px-2 py-0.5 text-[0.68rem] font-semibold text-muted transition hover:text-ink"
                      >
                        Все
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {SOURCE_LABELS.map(([id, label]) => (
                      <Chip key={id} tint active={sources.includes(id)} onClick={() => toggleSource(id)}>
                        {label}
                      </Chip>
                    ))}
                  </div>
                </div>

                <Select label="Регион подкастов" value={country} onChange={setCountry}>
                  <option value="ru">Подкасты: Россия</option>
                  <option value="us">Подкасты: США / Мир</option>
                  <option value="gb">Подкасты: Британия</option>
                  <option value="de">Подкасты: Германия</option>
                  <option value="kz">Подкасты: Казахстан</option>
                  <option value="fi">Подкасты: Финляндия</option>
                </Select>

                <Select label="Сортировка ленты" value={sort} onChange={(v) => setSort(v as FeedSortMode)}>
                  <option value="smart">Умный микс</option>
                  <option value="fresh">Сначала свежие</option>
                  <option value="short_first">Сначала короткие</option>
                  <option value="long_first">Сначала длинные</option>
                </Select>
              </div>

              {(activeFilterCount > 0 || debouncedQ || content !== "all" || category !== "all") && (
                <div className="flex items-center justify-between border-t border-line/60 pt-2.5 text-xs text-muted">
                  <span>Активна персональная выборка потока</span>
                  <button type="button" onClick={resetAllFilters} className="inline-flex items-center gap-1 font-semibold text-ink hover:underline">
                    <X size={13} /> Сбросить всё
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Живая шапка волны: описание текущей подборки + запуск всей ленты как непрерывного радиопотока */}
      <div
        className="hero-soft flex flex-wrap items-center justify-between gap-3 rounded-[24px] px-4 py-3.5 sm:px-5"
        style={{ ["--h" as string]: activeCatDef.hue }}
      >
        <div className="min-w-0">
          <div className="eyebrow !text-current opacity-65">
            {debouncedQ
              ? `Живой поиск · найдено ${visibleItems.length}+`
              : feedLoadError && visibleItems.length === 0
                ? `${activeCatDef.label} · не удалось загрузить`
                : iaOnly
                  ? `Archive.org · ${activeCatDef.label} · ${visibleItems.length} ${plural(visibleItems.length, "альбом", "альбома", "альбомов")}`
                  : `${activeCatDef.label} · загружено ${visibleItems.length} ${plural(visibleItems.length, "запись", "записи", "записей")}`}
          </div>
          <p className="mt-0.5 truncate text-sm font-medium opacity-85">
            {debouncedQ
              ? iaOnly
                ? `Альбомы и сборники Archive.org по запросу «${debouncedQ}» — листайте вниз для новых страниц`
                : `Подкасты, треки и альбомы по запросу «${debouncedQ}» — листайте вниз для новых страниц`
              : iaOnly
                ? "Подборки и целые релизы из Internet Archive — можно слушать и сохранять офлайн"
                : activeCatDef.hint}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {playableQueue.length > 0 ? (
            <>
              <button
                type="button"
                className="btn btn-sm btn-pill bg-[oklch(0.2_0.05_var(--h))] text-[oklch(0.97_0.03_var(--h))] dark:bg-[oklch(0.96_0.04_var(--h))] dark:text-[oklch(0.22_0.05_var(--h))]"
                onClick={() => playFeedQueue(playableQueue, playableQueue[0], feedContextTitle, false)}
              >
                <Play size={14} fill="currentColor" strokeWidth={0} /> Слушать поток
              </button>
              {playableQueue.length > 1 && (
                <button
                  type="button"
                  className="btn btn-sm btn-pill bg-current/12"
                  onClick={() => playFeedQueue(playableQueue, playableQueue[0], feedContextTitle, true)}
                >
                  <Shuffle size={14} /> Перемешать
                </button>
              )}
            </>
          ) : iaOnly && visibleAlbums.length > 0 ? (
            <>
              <button
                type="button"
                disabled={launchingAlbumId !== null}
                className="btn btn-sm btn-pill bg-[oklch(0.2_0.05_var(--h))] text-[oklch(0.97_0.03_var(--h))] dark:bg-[oklch(0.96_0.04_var(--h))] dark:text-[oklch(0.22_0.05_var(--h))]"
                onClick={() => void launchAlbumPlayback(visibleAlbums[0], visibleAlbums.slice(1))}
              >
                {launchingAlbumId === visibleAlbums[0].id ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} fill="currentColor" strokeWidth={0} />}
                Слушать альбом
              </button>
              {visibleAlbums.length > 1 && (
                <button
                  type="button"
                  disabled={launchingAlbumId !== null}
                  className="btn btn-sm btn-pill bg-current/12"
                  onClick={() => {
                    const pool = [...visibleAlbums].sort(() => Math.random() - 0.5);
                    void launchAlbumPlayback(pool[0], pool.slice(1));
                  }}
                >
                  <Shuffle size={14} /> Случайный
                </button>
              )}
            </>
          ) : null}
          <button
            type="button"
            className="btn btn-sm btn-pill btn-icon bg-current/10"
            title="Новая случайная подборка"
            aria-label="Обновить ленту"
            disabled={initialLoading}
            onClick={rerollFeed}
          >
            <RotateCcw size={15} className={cn(initialLoading && "animate-spin")} />
          </button>
        </div>
      </div>

      {/* Содержимое бесконечной ленты */}
      {/* Аудит №107: при смене запроса старая лента НЕ стирается — скелетон только для пустой ленты */}
      {initialLoading && items.length > 0 && (
        <div className="flex items-center gap-2 rounded-2xl border border-line bg-surface-2/60 px-3.5 py-2 text-xs font-semibold text-muted" role="status">
          <Loader2 size={13} className="animate-spin" /> Обновляем ленту…
        </div>
      )}
      {initialLoading && items.length === 0 ? (
        <div className={cn(layout === "cards" ? "grid gap-3 sm:grid-cols-2 sm:gap-3.5" : "card divide-y divide-line/60 p-1.5")}>
          {Array.from({ length: 8 }, (_, i) =>
            layout === "cards" ? (
              <div key={i} className="card flex flex-col overflow-hidden sm:flex-row sm:gap-3.5 sm:p-4">
                <i className="block w-full aspect-square sm:h-20 sm:w-20 shrink-0 sm:rounded-[22px] skeleton" />
                <div className="min-w-0 flex-1 space-y-2.5 px-3.5 py-3.5 sm:p-0 sm:py-2">
                  <i className="skeleton block h-3 w-24 rounded" />
                  <i className="skeleton block h-4 w-4/5 rounded" />
                  <i className="skeleton block h-3 w-3/5 rounded" />
                </div>
              </div>
            ) : (
              <div key={i} className="flex items-center gap-3 px-2.5 py-2.5">
                <i className="skeleton h-12 w-12 rounded-2xl" />
                <div className="flex-1 space-y-2">
                  <i className="skeleton block h-3.5 w-1/2 rounded" />
                  <i className="skeleton block h-3 w-1/3 rounded" />
                </div>
              </div>
            )
          )}
        </div>
      ) : visibleItems.length === 0 && feedLoadError ? (
        <EmptyState
          icon={WifiOff}
          title="Лента не загрузилась"
          text="Сеть отвечает слишком долго. Проверьте соединение и попробуйте ещё раз — мы получим свежие выпуски и треки."
        >
          <button type="button" className="btn btn-tint" onClick={() => void fetchBatch(true, true)}>
            <RotateCcw size={15} /> Повторить
          </button>
        </EmptyState>
      ) : visibleItems.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title={iaOnly && (format === "playable" || duration !== "any") ? "В Archive.org — альбомы и сборники" : "В этой выборке пока пусто"}
          text={
            offlineFilter === "cached"
              ? "Среди текущих карточек ленты ещё нет скачанных. Нажмите «Офлайн» на любом треке или выпуске, чтобы сохранить его в память."
              : iaOnly && (format === "playable" || duration !== "any")
                ? "Из Archive.org в ленту приходят целые релизы без фиксированной длительности одной дорожки. Сбросьте фильтр формата и длительности, чтобы увидеть альбомы."
                : "Попробуйте ослабить фильтры длительности/формата или ввести другой поисковый запрос."
          }
        >
          {iaOnly && (format === "playable" || duration !== "any") ? (
            <button
              type="button"
              className="btn btn-tint"
              onClick={() => {
                setFormat("all");
                setDuration("any");
              }}
            >
              Показать альбомы
            </button>
          ) : (
            <button type="button" className="btn btn-ghost" onClick={resetAllFilters}>
              Сбросить фильтры
            </button>
          )}
        </EmptyState>
      ) : layout === "cards" ? (
        <div className="grid gap-3 sm:grid-cols-2 sm:gap-3.5">
          {visibleItems.map((entry, idx) => (
            <FeedCard
              key={entry.uid}
              entry={entry}
              idx={idx}
              cached={isFeedItemCached(entry, cachedIds)}
              activeStation={activeStation}
              playStatus={playStatus}
              onPlayItem={handlePlayEntry}
              onOpenShow={(show, c) => setOpenedShow({ show, country: c })}
              onOpenEpisodeShow={openPodcastByEpisode}
              onOpenAlbum={setOpenedAlbum}
              onPlayAlbum={(album) => void launchAlbumPlayback(album)}
              launchingAlbumId={launchingAlbumId}
            />
          ))}
        </div>
      ) : (
        <div className="card divide-y divide-line/60 p-1.5">
          {visibleItems.map((entry, idx) => (
            <FeedListRow
              key={entry.uid}
              entry={entry}
              idx={idx}
              cached={isFeedItemCached(entry, cachedIds)}
              activeStation={activeStation}
              playStatus={playStatus}
              onPlayItem={handlePlayEntry}
              onOpenShow={(show, c) => setOpenedShow({ show, country: c })}
              onOpenAlbum={setOpenedAlbum}
              onPlayAlbum={(album) => void launchAlbumPlayback(album)}
              launchingAlbumId={launchingAlbumId}
            />
          ))}
        </div>
      )}

      {/* Маяк бесконечной прокрутки + скелетон подгрузки */}
      {!initialLoading && visibleItems.length > 0 && (
        <div ref={sentinelRef} className="py-4 text-center">
          {loadingMore ? (
            <div className="inline-flex items-center gap-2.5 rounded-full border border-line bg-surface/85 px-4 py-2 text-xs font-semibold text-muted backdrop-blur-md">
              <Loader2 size={15} className="animate-spin text-accent" />
              {iaOnly ? "Подгружаем альбомы из Archive.org…" : "Подгружаем свежие выпуски и треки…"}
            </div>
          ) : appendError ? (
            <button
              type="button"
              onClick={() => void fetchBatch(false)}
              className="btn btn-tint btn-sm btn-pill"
            >
              <RotateCcw size={14} /> Не удалось догрузить — повторить
            </button>
          ) : hasMore ? (
            <button
              type="button"
              onClick={() => void fetchBatch(false)}
              className="btn btn-ghost btn-sm btn-pill"
            >
              Показать ещё
            </button>
          ) : (
            <span className="inline-block rounded-full bg-surface/75 px-3.5 py-1.5 text-xs text-muted">
              Вы долистали до конца этой выборки · смените тему или запрос для новой волны
            </span>
          )}
        </div>
      )}

      {/* Встроенное окно подкаст-шоу (без потери позиции в бесконечной ленте) */}
      <Modal
        open={!!openedShow}
        onClose={() => setOpenedShow(null)}
        size="lg"
        mobile="page"
        eyebrow="Подкаст-шоу"
        title={openedShow?.show.name}
      >
        {openedShow && (
          <div className="space-y-4 px-5 pb-6 md:px-6">
            <div
              className="hero-soft flex flex-col gap-4 rounded-[24px] p-4 sm:flex-row sm:items-center"
              style={{ ["--h" as string]: hueOf(openedShow.show.name) }}
            >
              <Cover s={{ name: openedShow.show.name, logo: openedShow.show.art, icon: "g:podcast" }} size={104} radius={22} className="shrink-0 shadow-lg" />
              <div className="min-w-0 flex-1">
                <div className="eyebrow !text-current opacity-65">{openedShow.show.genre || "Подкасты"}</div>
                <h3 className="mt-1 font-display text-xl font-bold leading-tight tracking-tight">{openedShow.show.name}</h3>
                <p className="mt-0.5 text-sm opacity-75">
                  {[openedShow.show.artist, showEps.length ? `${showEps.length} вып.` : ""].filter(Boolean).join(" · ")}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {showEps.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-tint btn-sm btn-pill"
                      onClick={() => void playEpisodes(showEps, 0)}
                    >
                      <Play size={14} fill="currentColor" strokeWidth={0} /> Слушать свежий
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={loadingShow || showEps.length === 0}
                    className="btn btn-ghost btn-sm btn-pill bg-current/10"
                    onClick={() => void subscribeOpenedShow()}
                  >
                    <Plus size={15} /> Подписаться ({showSubCount === "all" ? "все" : showSubCount})
                  </button>
                </div>
              </div>
            </div>

            <Field label="Сколько выпусков добавить при подписке">
              <Segmented
                className="w-full sm:w-auto"
                value={showSubCount}
                onChange={setShowSubCount}
                options={[
                  { id: "5", label: "5" },
                  { id: "10", label: "10" },
                  { id: "25", label: "25" },
                  { id: "all", label: "Все" },
                ]}
              />
            </Field>

            <div className="card divide-y divide-line/60 p-1.5">
              {loadingShow ? (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted">
                  <Loader2 size={18} className="animate-spin" /> Загружаем выпуски…
                </div>
              ) : showEps.length === 0 ? (
                <div className="p-8 text-center text-sm text-muted">Выпуски не найдены.</div>
              ) : (
                showEps.slice(0, epsLimit).map((ep, i) => {
                  const epItem = episodeToItem(ep);
                  const epCached = cachedIds.has(itemStationId(epItem.id)) || cachedIds.has(epItem.id);
                  return (
                    <div key={ep.id} className="row-hover flex items-center gap-2.5 rounded-2xl px-2.5 py-2" style={{ contentVisibility: "auto", containIntrinsicSize: "auto 56px" }}>
                      <button
                        type="button"
                        onClick={() => void playEpisodes(showEps, i)}
                        aria-label={`Слушать ${ep.name}`}
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-tint text-tint-ink transition active:scale-90"
                      >
                        <Play size={14} fill="currentColor" strokeWidth={0} className="ml-0.5" />
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold">{ep.name}</div>
                        <div className="truncate text-xs text-muted">
                          {[
                            ep.date ? new Date(ep.date).toLocaleDateString("ru", { day: "numeric", month: "short" }) : "",
                            ep.seconds ? fmtClock(ep.seconds) : "",
                            ep.description,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </div>
                      <QuickOfflineBtn item={epItem} kind="podcast" cached={epCached} canDownload compact />
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        aria-label="В плейлист"
                        title="В плейлист"
                        onClick={() => openPicker({ items: [epItem], suggest: openedShow.show.name, cover: openedShow.show.art })}
                      >
                        <ListPlus size={15} />
                      </button>
                    </div>
                  );
                })
              )}
              {showEps.length > epsLimit && (
                <div className="flex justify-center p-3">
                  <button type="button" className="btn btn-ghost" onClick={() => setEpsLimit((n) => n + 40)}>
                    Показать ещё {Math.min(40, showEps.length - epsLimit)} из {showEps.length}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Встроенное окно музыкального релиза Archive.org */}
      <Modal
        open={!!openedAlbum}
        onClose={() => setOpenedAlbum(null)}
        size="lg"
        mobile="page"
        eyebrow="Internet Archive · Релиз"
        title={albumData?.title || openedAlbum?.title}
      >
        {openedAlbum && (
          <div className="space-y-5 px-5 pb-6 md:px-6">
            <div className="flex items-center gap-4">
              <Cover
                s={{ name: albumData?.title || openedAlbum.title, logo: albumData?.cover || openedAlbum.cover, icon: "g:disc" }}
                size={104}
                radius={22}
                className="shrink-0 shadow-lg"
              />
              <div className="min-w-0">
                <h3 className="font-display text-xl font-bold leading-tight tracking-tight">{albumData?.title || openedAlbum.title}</h3>
                <p className="mt-1 text-sm text-muted">
                  {[
                    albumData?.creator || openedAlbum.creator,
                    openedAlbum.year,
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
                albumId={openedAlbum.id}
                albumTitle={albumData.title || openedAlbum.title}
                albumCreator={albumData.creator || openedAlbum.creator}
                issue={albumData.issue}
                onOpenAlternative={(alt) => setOpenedAlbum(alt)}
                onPlayAlternative={(alt) => {
                  playFeedQueue(alt.tracks, alt.tracks[0], alt.album.title, false);
                  toast(`Включён альбом «${alt.album.title}»`, "ok");
                }}
              />
            ) : albumData && albumData.tracks.length > 0 ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-tint btn-pill"
                    onClick={() => {
                      if (albumCurrentTrack) {
                        handlePlayEntry(albumCurrentTrack, albumData.tracks, albumData.title);
                        return;
                      }
                      // Аудит №108: трек играет прямо в модалке релиза — остров плеера виден снизу
                      playFeedQueue(albumData.tracks, albumData.tracks[0], albumData.title, false);
                    }}
                  >
                    {albumCurrentTrack && playStatus === "playing" ? (
                      <>
                        <Pause size={16} fill="currentColor" strokeWidth={0} /> Пауза
                      </>
                    ) : albumCurrentTrack ? (
                      <>
                        <Play size={16} fill="currentColor" strokeWidth={0} /> Продолжить
                      </>
                    ) : (
                      <>
                        <Play size={16} fill="currentColor" strokeWidth={0} /> Слушать альбом
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-pill"
                    onClick={() => openPicker({ items: albumData.tracks, suggest: albumData.title, cover: albumData.cover, downloadAfterAdd: true })}
                  >
                    <Download size={16} /> Скачать весь альбом
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-pill"
                    onClick={() => openPicker({ items: albumData.tracks, suggest: albumData.title, cover: albumData.cover })}
                  >
                    <ListPlus size={16} /> В плейлист
                  </button>
                </div>

                <ul ref={albumListRef} className="card divide-y divide-line/60 p-1.5">
                  {albumVirtual.padTop > 0 && <li aria-hidden data-pad="1" style={{ height: albumVirtual.padTop }} />}
                  {albumData.tracks.slice(albumVirtual.start, albumVirtual.end).map((tr, j) => {
                    const i = j + albumVirtual.start;
                    const trCached = cachedIds.has(itemStationId(tr.id)) || cachedIds.has(tr.id);
                    const trSid = itemStationId(tr.id);
                    const trCur = !!activeStation && (activeStation.id === trSid || activeStation.id === tr.id);
                    const trPlaying = trCur && playStatus === "playing";
                    const trLoading = trCur && playStatus === "loading";
                    return (
                      <li
                        key={tr.id}
                        className={cn(
                          "row-hover flex items-center gap-2.5 rounded-2xl px-3 py-2 transition-colors",
                          trCur && "bg-tint-soft/60 text-tint-strong dark:text-tint"
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (trCur) handlePlayEntry(tr, albumData.tracks, albumData.title);
                            else playFeedQueue(albumData.tracks, tr, albumData.title, false);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          aria-label={trPlaying ? `Пауза ${tr.title}` : `Слушать ${tr.title}`}
                        >
                          <span className="grid w-6 shrink-0 place-items-center text-xs font-semibold tnum">
                            {trLoading ? (
                              <Loader2 size={14} className="animate-spin text-accent" />
                            ) : trCur ? (
                              <Eq active={trPlaying} className="!h-3.5 text-accent" />
                            ) : (
                              <span className="text-muted">{i + 1}</span>
                            )}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{tr.title}</span>
                          {tr.duration ? <span className="text-xs text-muted tnum">{fmtClock(tr.duration)}</span> : null}
                        </button>
                        <QuickOfflineBtn item={tr} kind="music" cached={trCached} canDownload compact />
                      </li>
                    );
                  })}
                  {albumVirtual.padBottom > 0 && <li aria-hidden data-pad="1" style={{ height: albumVirtual.padBottom }} />}
                </ul>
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
                <div className="text-xs text-muted">Страница релиза и условия лицензии</div>
              </div>
              <a
                className="btn btn-ghost btn-sm"
                href={`https://archive.org/details/${encodeURIComponent(openedAlbum.id)}`}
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

/* ------------------------ Карточка бесконечной ленты ------------------------ */
/** Ленивая мета альбома для карточки: количество треков и обложка (кэш внутри archive.ts). */
function useAlbumMeta(album: Album | null | undefined) {
  const [meta, setMeta] = useState<{ count?: number; cover?: string } | null>(null);
  const id = album?.id;
  useEffect(() => {
    if (!id) return;
    let live = true;
    ensureAlbumMeta(id)
      .then((m) => {
        if (live) setMeta(m);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [id]);
  return meta;
}

function FeedCard({
  entry,
  idx,
  cached,
  activeStation,
  playStatus,
  onPlayItem,
  onOpenShow,
  onOpenEpisodeShow,
  onOpenAlbum,
  onPlayAlbum,
  launchingAlbumId,
}: {
  entry: FeedItem;
  idx: number;
  // (ниже — стили content-visibility, аудит №82)
  cached: boolean;
  activeStation?: Station | null;
  playStatus?: PlayStatus;
  onPlayItem: (item: PlaylistItem) => void;
  onOpenShow: (show: Show, country: string) => void;
  onOpenEpisodeShow: (ep: Episode, country: string) => void;
  onOpenAlbum: (album: Album) => void;
  onPlayAlbum: (album: Album) => void;
  launchingAlbumId: string | null;
}) {
  const albumMeta = useAlbumMeta(entry.kind === "album" ? entry.album : null);
  // Витринные карточки целых шоу и альбомов
  if (entry.kind === "show" || entry.kind === "album") {
    const isShow = entry.kind === "show";
    return (
      <article
        data-feed-source={entry.sourceId}
        className="hero-soft card-hover rise overflow-hidden rounded-[var(--r-card)] sm:grid sm:grid-cols-[84px_minmax(0,1fr)] sm:items-start sm:gap-x-3.5 sm:gap-y-2 sm:p-4.5"
        style={{ ["--h" as string]: hueOf(entry.title), ["--i" as string]: Math.min(idx % 10, 8), contentVisibility: "auto", containIntrinsicSize: "auto 180px" }}
      >
        <div className="flex flex-col sm:contents">
          <button
            type="button"
            onClick={() => (isShow ? onOpenShow(entry.show, entry.country) : onOpenAlbum(entry.album))}
            className="block w-full overflow-hidden sm:h-[84px] sm:w-[84px] sm:rounded-[22px]"
            aria-label={`Открыть ${entry.title}`}
          >
            <Cover
              s={{ name: entry.title, logo: albumMeta?.cover || entry.art, icon: isShow ? "g:podcast" : "g:disc" }}
              size="fill"
              radius={0}
              className="shadow-md"
            />
          </button>
          <div className="min-w-0 flex-1 px-4 pb-4 pt-3 sm:p-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-current/12 px-2.5 py-0.5 text-[0.68rem] font-bold uppercase tracking-wider">
                {isShow ? <Mic2 size={11} /> : <Disc3 size={11} />}
                {isShow ? "Подкаст-сериал" : "Альбом · Офлайн"}
              </span>
              <span className="text-xs opacity-65">{entry.sourceLabel}</span>
              {!isShow && albumMeta?.count ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-current/10 px-2 py-0.5 text-[0.66rem] font-bold tnum">
                  {albumMeta.count} {plural(albumMeta.count, "трек", "трека", "треков")}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => (isShow ? onOpenShow(entry.show, entry.country) : onOpenAlbum(entry.album))}
              className="mt-1.5 block text-left"
            >
              <h3 className="line-clamp-2 font-display text-[1.02rem] font-bold leading-snug tracking-tight hover:underline">
                {entry.title}
              </h3>
            </button>
            <div className="mt-0.5 truncate text-xs font-medium opacity-75">{entry.subtitle}</div>
            {entry.description && <div className="mt-1 line-clamp-2 text-xs opacity-65 max-sm:line-clamp-3">{entry.description}</div>}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line/55 px-4 py-3 max-sm:mt-0 sm:col-span-2 sm:border-0 sm:px-0 sm:pt-1">
          <span className="truncate text-xs font-semibold opacity-70">
            {isShow ? "Подписка и все серии внутри" : "Слушайте сразу или откройте треклист"}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            {!isShow && (
              <button
                type="button"
                disabled={launchingAlbumId !== null}
                onClick={() => onPlayAlbum(entry.album)}
                aria-label={`Слушать альбом ${entry.title}`}
                className="btn btn-sm btn-pill bg-[oklch(0.2_0.05_var(--h))] text-[oklch(0.97_0.03_var(--h))] dark:bg-[oklch(0.96_0.04_var(--h))] dark:text-[oklch(0.22_0.05_var(--h))]"
              >
                {launchingAlbumId === entry.album.id ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} fill="currentColor" strokeWidth={0} />}
                Слушать
              </button>
            )}
            <button
              type="button"
              onClick={() => (isShow ? onOpenShow(entry.show, entry.country) : onOpenAlbum(entry.album))}
              className={cn(
                "btn btn-sm btn-pill",
                isShow
                  ? "bg-[oklch(0.2_0.05_var(--h))] text-[oklch(0.97_0.03_var(--h))] dark:bg-[oklch(0.96_0.04_var(--h))] dark:text-[oklch(0.22_0.05_var(--h))]"
                  : "bg-current/12"
              )}
            >
              {isShow ? "К выпускам" : "Открыть альбом"}
            </button>
          </div>
        </div>
      </article>
    );
  }

  // Проигрываемые карточки: выпуск подкаста или трек открытой музыки
  const isEp = entry.kind === "episode";
  const sid = itemStationId(entry.playlistItem.id);
  const isCurrent = !!activeStation && (activeStation.id === sid || activeStation.id === entry.playlistItem.id);
  const status: PlayStatus = isCurrent ? (playStatus ?? "idle") : "idle";
  const isPlaying = status === "playing";
  const isLoading = status === "loading";
  const dateStr = entry.publishedAt
    ? new Date(entry.publishedAt).toLocaleDateString("ru", { day: "numeric", month: "short" })
    : "";

  return (
    <article
      data-feed-source={entry.sourceId}
      className={cn(
        // аудит v2 F-01: две колонки (обложка|текст) и футер отдельной строкой — иначе «Слушать» съедает текст
        "card card-hover rise overflow-hidden sm:grid sm:grid-cols-[76px_minmax(0,1fr)] sm:items-start sm:gap-x-3.5 sm:gap-y-1.5 sm:p-4",
        isCurrent && "ring-2 ring-tint-strong/70 bg-tint-soft/35"
      )}
      style={{ ["--i" as string]: Math.min(idx % 10, 8) }}
    >
      <div className="flex min-w-0 flex-col sm:contents">
        {/* обложка: на телефоне — широкий медиа-блок во всю ширину карточки */}
        <button
          type="button"
          onClick={() => onPlayItem(entry.playlistItem)}
          aria-label={isPlaying ? `Пауза ${entry.title}` : `Слушать ${entry.title}`}
          className="group relative block w-full shrink-0 overflow-hidden sm:h-[76px] sm:w-[76px] sm:rounded-[22px]"
        >
          <Cover
            s={{ name: entry.title, logo: entry.art, icon: isEp ? "g:podcast" : "g:music2" }}
            size="fill"
            radius={0}
            playing={isPlaying}
          />
          <span
            className={cn(
              "absolute inset-0 grid place-items-center rounded-none bg-black/45 text-white transition-opacity sm:rounded-[22%]",
              isCurrent ? "opacity-100" : "opacity-0 group-hover:opacity-100"
            )}
          >
            {isLoading ? (
              <Loader2 size={22} className="animate-spin" />
            ) : isPlaying ? (
              <Eq active className="!h-5 text-white" />
            ) : (
              <Play size={22} fill="currentColor" strokeWidth={0} className="ml-0.5" />
            )}
          </span>
        </button>

        <div className="min-w-0 flex-1 px-3.5 pb-1 pt-3 sm:min-w-0 sm:p-0 sm:pt-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn("tag", isEp ? "tag-tint" : "")}>
              {isEp ? <Mic2 size={11} /> : <Headphones size={11} />}
              {isEp ? "Подкаст" : "Трек"}
            </span>
            <span className="tag">{entry.sourceLabel}</span>
            {entry.durationSec > 0 && <span className="text-xs font-medium text-muted tnum">{fmtClock(entry.durationSec)}</span>}
            {dateStr && <span className="whitespace-nowrap text-xs text-muted">· {dateStr}</span>}
          </div>

          <button
            type="button"
            onClick={() => onPlayItem(entry.playlistItem)}
            className="mt-1.5 block w-full text-left"
          >
            <h3 className="line-clamp-2 text-[1.02rem] font-bold leading-snug max-sm:text-[1.05rem]">{entry.title}</h3>
          </button>

          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
            {isEp && entry.episode.showId > 0 ? (
              <button
                type="button"
                onClick={() => onOpenEpisodeShow(entry.episode, entry.country)}
                className="truncate font-semibold text-accent hover:underline"
                title="Открыть все выпуски этого подкаста"
              >
                {entry.subtitle}
              </button>
            ) : (
              <span className="truncate font-medium">{entry.subtitle}</span>
            )}
          </div>

          {entry.description && (
            <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted max-sm:mt-1">{entry.description}</p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-line/55 px-3 py-2.5 sm:col-span-2 sm:border-0 sm:px-0 sm:pt-0">
        <button
          type="button"
          onClick={() => onPlayItem(entry.playlistItem)}
          className={cn("btn btn-sm btn-pill flex-1 sm:flex-none", isCurrent ? "btn-tint" : "btn-soft")}
        >
          {isLoading ? (
            <Loader2 size={14} className="animate-spin" />
          ) : isPlaying ? (
            <Pause size={14} fill="currentColor" strokeWidth={0} />
          ) : (
            <Play size={14} fill="currentColor" strokeWidth={0} />
          )}
          {isLoading ? "Загрузка…" : isPlaying ? "Пауза" : "Слушать"}
        </button>

        <div className="flex items-center gap-1.5">
          <QuickOfflineBtn
            item={entry.playlistItem}
            kind={isEp ? "podcast" : "music"}
            cached={cached}
            canDownload={entry.canDownload}
          />
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm rounded-full"
            title="Добавить в плейлист"
            aria-label={`В плейлист ${entry.title}`}
            onClick={() =>
              openPicker({
                items: [entry.playlistItem],
                suggest: entry.subtitle || (isEp ? "Подкасты" : "Музыка"),
                cover: entry.art,
              })
            }
          >
            <ListPlus size={15} />
          </button>
        </div>
      </div>
    </article>
  );
}

/* ------------------------ Компактная строка ленты ------------------------ */
function FeedListRow({
  entry,
  idx,
  cached,
  activeStation,
  playStatus,
  onPlayItem,
  onOpenShow,
  onOpenAlbum,
  onPlayAlbum,
  launchingAlbumId,
}: {
  entry: FeedItem;
  idx: number;
  cached: boolean;
  activeStation?: Station | null;
  playStatus?: PlayStatus;
  onPlayItem: (item: PlaylistItem) => void;
  onOpenShow: (show: Show, country: string) => void;
  onOpenAlbum: (album: Album) => void;
  onPlayAlbum: (album: Album) => void;
  launchingAlbumId: string | null;
}) {
  const albumMeta = useAlbumMeta(entry.kind === "album" ? entry.album : null);
  if (entry.kind === "show" || entry.kind === "album") {
    const isShow = entry.kind === "show";
    return (
      <div
        data-feed-source={entry.sourceId}
        className="row-hover flex items-center gap-3 rounded-2xl px-2.5 py-2 rise"
        style={{ ["--i" as string]: Math.min(idx % 10, 8) }}
      >
        <button
          type="button"
          onClick={() => (isShow ? onOpenShow(entry.show, entry.country) : onOpenAlbum(entry.album))}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <Cover
            s={{ name: entry.title, logo: albumMeta?.cover || entry.art, icon: isShow ? "g:podcast" : "g:disc" }}
            size={48}
            radius={24}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[0.93rem] font-semibold">{entry.title}</span>
            <span className="block truncate text-xs text-muted">
              {[
                isShow ? "Подкаст-шоу" : "Альбом Archive.org",
                !isShow && albumMeta?.count ? `${albumMeta.count} ${plural(albumMeta.count, "трек", "трека", "треков")}` : "",
                entry.subtitle,
                !albumMeta?.count ? entry.description : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
        </button>
        {!isShow && (
          <button
            type="button"
            disabled={launchingAlbumId !== null}
            onClick={() => onPlayAlbum(entry.album)}
            aria-label={`Слушать альбом ${entry.title}`}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-tint text-tint-ink transition active:scale-90"
          >
            {launchingAlbumId === entry.album.id ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
          </button>
        )}
        <button
          type="button"
          onClick={() => (isShow ? onOpenShow(entry.show, entry.country) : onOpenAlbum(entry.album))}
          className="btn btn-ghost btn-sm shrink-0 rounded-full"
        >
          Открыть
        </button>
      </div>
    );
  }

  const isEp = entry.kind === "episode";
  const sid = itemStationId(entry.playlistItem.id);
  const isCurrent = !!activeStation && (activeStation.id === sid || activeStation.id === entry.playlistItem.id);
  const status: PlayStatus = isCurrent ? (playStatus ?? "idle") : "idle";
  const isPlaying = status === "playing";
  const isLoading = status === "loading";

  return (
    <div
      data-feed-source={entry.sourceId}
      className={cn(
        "row-hover flex items-center gap-2.5 rounded-2xl px-2.5 py-2 rise sm:gap-3",
        isCurrent && "bg-tint-soft"
      )}
      style={{ ["--i" as string]: Math.min(idx % 10, 8) }}
    >
      <button
        type="button"
        onClick={() => onPlayItem(entry.playlistItem)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        <Cover
          s={{ name: entry.title, logo: entry.art, icon: isEp ? "g:podcast" : "g:music2" }}
          size={46}
          radius={24}
          playing={isPlaying}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.93rem] font-semibold">{entry.title}</span>
          <span className="block truncate text-xs text-muted">
            {[isEp ? "Подкаст" : "Трек", entry.subtitle, entry.sourceLabel].filter(Boolean).join(" · ")}
          </span>
        </span>
      </button>

      {entry.durationSec > 0 && (
        <span className="hidden shrink-0 text-xs text-muted tnum md:inline">{fmtClock(entry.durationSec)}</span>
      )}

      <button
        type="button"
        onClick={() => onPlayItem(entry.playlistItem)}
        aria-label={isPlaying ? `Пауза ${entry.title}` : `Слушать ${entry.title}`}
        className={cn(
          "grid h-9 w-9 shrink-0 place-items-center rounded-full transition active:scale-90",
          isCurrent ? "bg-tint text-tint-ink" : "bg-surface-2 text-ink hover:bg-tint hover:text-tint-ink"
        )}
      >
        {isLoading ? (
          <Loader2 size={14} className="animate-spin" />
        ) : isPlaying ? (
          <Pause size={14} fill="currentColor" strokeWidth={0} />
        ) : (
          <Play size={14} fill="currentColor" strokeWidth={0} className="ml-0.5" />
        )}
      </button>

      <QuickOfflineBtn
        item={entry.playlistItem}
        kind={isEp ? "podcast" : "music"}
        cached={cached}
        canDownload={entry.canDownload}
        compact
      />

      <button
        type="button"
        className="btn btn-ghost btn-icon btn-sm"
        title="В плейлист"
        aria-label={`В плейлист ${entry.title}`}
        onClick={() =>
          openPicker({
            items: [entry.playlistItem],
            suggest: entry.subtitle || (isEp ? "Подкасты" : "Музыка"),
            cover: entry.art,
          })
        }
      >
        <ListPlus size={15} />
      </button>
    </div>
  );
}
