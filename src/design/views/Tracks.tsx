import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { AudioLines, Check, CircleAlert, Copy, Disc3, Download, Ellipsis, ExternalLink, Link2, ListPlus, ListStart, Loader2, Pause, Play, Plus, Search, Shuffle, SkipBack, SkipForward, Trash2, X } from "lucide-react";
import { saveTrack, trackLabel, updateSavedTrack } from "../../lib/db";
import { player, shallowEqual, usePlayerSelector, usePlayerTime, type PlayerState } from "../../lib/player";
import { artistOfMeta } from "../../lib/text";
import { setInlinePlayer } from "../../lib/inlinePlayer";
import { itemStationId, itemToStation } from "../../lib/playlistModel";
import {
  albumTracks,
  ensureAlbumMeta,
  searchArchiveAudio,
  searchRelease,
  type Album,
} from "../../lib/archive";
import { useDeleteMotion, savedTrackDeleteKey } from "../../lib/deleteMotion";
import { cn } from "../../utils/cn";
import type { PlaylistItem, PlayStatus, SavedTrack, Station } from "../types";
import { Cover } from "../ui/Cover";
import { useVirtualWindow } from "../ui/virtualWindow";
import { ConfirmDialog, Modal, toast } from "../ui/Modal";
import { openPicker } from "../../lib/picker";
import { Chip, EmptyState, PageHeader, SearchInput, Segmented } from "../ui/primitives";
import { fmtClock, plural } from "../util";

export interface TracksViewProps {
  online: boolean;
  tracks: SavedTrack[];
  activeStation?: Station | null;
  playStatus?: PlayStatus;
  onRemoveTrack(id: number): void;
}

interface AlbumRowState {
  loading: boolean;
  tracks: PlaylistItem[];
  issue?: string;
}

/** ID трека из плейлист-айтема — тот же, что в «Обзоре», чтобы состояния игры совпадали. */
const sidOf = (item: PlaylistItem) => itemStationId(item.id);

function useAlbumCover(album: Album): string | undefined {
  const [cover, setCover] = useState<string | undefined>(album.cover);
  useEffect(() => {
    let alive = true;
    if (album.cover) return;
    void ensureAlbumMeta(album.id).then((m) => alive && setCover(m.cover));
    return () => {
      alive = false;
    };
  }, [album.id, album.cover]);
  return cover;
}

function AlbumCover({ album, size = 52 }: { album: Album; size?: number }) {
  const cover = useAlbumCover(album);
  return (
    <Cover
      s={{ name: album.title, logo: cover }}
      size={size}
      radius={24}
    />
  );
}

const selectTracksPlayer = (s: PlayerState) => ({ status: s.status, meta: s.meta });
const selectReleaseModalPlayer = (s: PlayerState) => ({ station: s.station, status: s.status, isLive: s.isLive });

type TrackFilter = "all" | "playable" | "no_audio" | "radio" | "archive";
type TrackSort = "recent" | "title" | "artist";
type TrackView = "list" | "artists";

function savedToItem(t: SavedTrack): PlaylistItem {
  return {
    id: `trk:${t.id ?? t.title}`,
    title: t.title,
    subtitle: t.artist,
    url: t.url ?? "",
    kind: "vod",
    logo: t.logo,
    addedAt: t.ts,
  };
}

function copyText(text: string, okMsg: string) {
  navigator.clipboard
    .writeText(text)
    .then(() => toast(okMsg, "ok"))
    .catch(() => toast("Не удалось скопировать", "error"));
}

/** Вкладка «Треки»: сохранённое из эфира и с Archive.org, с поиском, фильтрами, артистами, мультивыбором и привязкой аудио. */
export const Tracks = memo(function Tracks({ online, tracks, activeStation, onRemoveTrack }: TracksViewProps) {
  const [localQuery, setLocalQuery] = useState("");
  const deferredLocalQuery = useDeferredValue(localQuery);
  const [artistFilter, setArtistFilter] = useState<string | null>(null);
  const [filter, setFilter] = useState<TrackFilter>("all");
  const [sortBy, setSortBy] = useState<TrackSort>("recent");
  const [viewMode, setViewMode] = useState<TrackView>("list");
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [linkingTrack, setLinkingTrack] = useState<SavedTrack | null>(null);
  const [menuTrack, setMenuTrack] = useState<SavedTrack | null>(null);

  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [searched, setSearched] = useState<string | null>(null);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [opened, setOpened] = useState<Record<string, AlbumRowState>>({});
  const [justSavedIds, setJustSavedIds] = useState<Set<string>>(new Set());
  const searchFor = useRef<AbortController | null>(null);
  const albumFor = useRef<AbortController | null>(null);
  const archiveSectionRef = useRef<HTMLElement>(null);
  const savedListRef = useRef<HTMLUListElement>(null);

  const savedUrls = useMemo(() => {
    const s = new Set<string>();
    for (const t of tracks) {
      if (t.url) s.add(t.url);
    }
    return s;
  }, [tracks]);

  const savedPlayableCount = useMemo(() => tracks.filter((t) => !!t.url).length, [tracks]);
  const savedNoAudioCount = useMemo(() => tracks.length - savedPlayableCount, [tracks.length, savedPlayableCount]);
  const savedRadioCount = useMemo(() => tracks.filter((t) => t.station !== "Archive.org").length, [tracks]);
  const savedArchiveCount = useMemo(() => tracks.filter((t) => t.station === "Archive.org" || t.source === "archive").length, [tracks]);

  const filteredTracks = useMemo(() => {
    const q = deferredLocalQuery.trim().toLowerCase();
    const list = tracks.filter((t) => {
      if (filter === "playable" && !t.url) return false;
      if (filter === "no_audio" && !!t.url) return false;
      if (filter === "radio" && t.station === "Archive.org") return false;
      if (filter === "archive" && t.station !== "Archive.org" && t.source !== "archive") return false;
      if (artistFilter !== null && (t.artist?.trim() || "") !== artistFilter) return false;
      if (!q) return true;
      return `${t.title} ${t.artist ?? ""} ${t.album ?? ""} ${t.station}`.toLowerCase().includes(q);
    });
    if (sortBy === "title") return list.sort((a, b) => a.title.localeCompare(b.title, "ru"));
    if (sortBy === "artist") return list.sort((a, b) => (a.artist || "я").localeCompare(b.artist || "я", "ru"));
    return list.sort((a, b) => b.ts - a.ts);
  }, [tracks, deferredLocalQuery, artistFilter, filter, sortBy]);

  const artistGroups = useMemo(() => {
    const map = new Map<string, { key: string; name: string; tracks: SavedTrack[]; playable: SavedTrack[]; cover?: string }>();
    for (const t of filteredTracks) {
      const key = t.artist?.trim() || "";
      const name = key || "Без исполнителя";
      let g = map.get(key);
      if (!g) {
        g = { key, name, tracks: [], playable: [], cover: t.logo };
        map.set(key, g);
      }
      g.tracks.push(t);
      if (t.url) g.playable.push(t);
      if (!g.cover && t.logo) g.cover = t.logo;
    }
    return [...map.values()].sort((a, b) => b.tracks.length - a.tracks.length || a.name.localeCompare(b.name, "ru"));
  }, [filteredTracks]);

  const playableFilteredItems = useMemo(
    () => filteredTracks.filter((t) => !!t.url).map(savedToItem),
    [filteredTracks],
  );

  const savedVirtualOn = filteredTracks.length > 40;
  const savedVirtual = useVirtualWindow(savedListRef, filteredTracks.length, 64, savedVirtualOn);
  const visibleSavedTracks = savedVirtualOn ? filteredTracks.slice(savedVirtual.start, savedVirtual.end) : filteredTracks;

  // зеркало opened для колбэков без перезависимостей (inspect)
  const openedRef = useRef<Record<string, AlbumRowState>>({});
  useEffect(() => {
    openedRef.current = opened;
  }, [opened]);
  const [modalAlbum, setModalAlbum] = useState<Album | null>(null);

  const pState = usePlayerSelector(selectTracksPlayer, shallowEqual);
  const npArtist = artistOfMeta(pState.meta);
  const p: "idle" | "loading" | "playing" | "paused" | "error" =
    pState.status === "buffering" ? "loading" : pState.status;

  useEffect(() => () => {
    searchFor.current?.abort();
    albumFor.current?.abort();
  }, []);

  const currentSid = activeStation?.id ?? null;

  /* ---------------- модалка релиза ---------------- */

  useEffect(() => {
    const a = modalAlbum;
    if (!a) return;
    if (openedRef.current[a.id]?.tracks.length || openedRef.current[a.id]?.loading) return;
    const ctl = new AbortController();
    albumFor.current?.abort();
    albumFor.current = ctl;
    setOpened((prev) => ({ ...prev, [a.id]: { loading: true, tracks: [] } }));
    void albumTracks(a.id, ctl.signal, { title: a.title, creator: a.creator, year: a.year })
      .then((contents) => {
        if (ctl.signal.aborted) return;
        setOpened((prev) => ({
          ...prev,
          [a.id]: {
            loading: false,
            tracks: contents.tracks,
            issue: contents.issue ? `${contents.issue.label} · ${contents.issue.title}` : undefined,
          },
        }));
      })
      .catch(() => {
        if (!ctl.signal.aborted) setOpened((prev) => ({ ...prev, [a.id]: { loading: false, tracks: [], issue: "Не удалось прочитать релиз" } }));
      });
    return () => ctl.abort();
  }, [modalAlbum]);

  /* ---------------- Archive.org: поиск (батчевый пре-фетч по 4) ---------------- */

  const inspect = useCallback((list: Album[], signal: AbortSignal) => {
    void (async () => {
      const BATCH = 4;
      for (let i = 0; i < list.length; i += BATCH) {
        if (signal.aborted) return;
        const slice = list.slice(i, i + BATCH).filter((a) => !openedRef.current[a.id]?.tracks.length);
        if (!slice.length) continue;
        const results = await Promise.all(
          slice.map(async (a) => {
            try {
              const contents = await albumTracks(a.id, signal, { title: a.title, creator: a.creator, year: a.year });
              return {
                id: a.id,
                state: {
                  loading: false,
                  tracks: contents.tracks,
                  issue: contents.issue ? `${contents.issue.label} · ${contents.issue.title}` : undefined,
                } as AlbumRowState,
              };
            } catch {
              return null;
            }
          }),
        );
        if (signal.aborted) return;
        const updates = results.filter((r): r is { id: string; state: AlbumRowState } => r !== null);
        if (updates.length) {
          setOpened((prev) => {
            const next = { ...prev };
            for (const u of updates) next[u.id] = u.state;
            return next;
          });
        }
      }
    })();
  }, []);

  const clearArchiveSearch = useCallback(() => {
    searchFor.current?.abort();
    setQuery("");
    setAlbums([]);
    setSearched(null);
    setSearchNote(null);
    setSearching(false);
  }, []);

  const runSearch = useCallback(
    async (text: string, opts?: { silent?: boolean }) => {
      const q = text.trim();
      if (!q) {
        clearArchiveSearch();
        return;
      }
      searchFor.current?.abort();
      const ctl = new AbortController();
      searchFor.current = ctl;
      if (!opts?.silent) setSearching(true);
      setSearchNote(null);
      try {
        const page = await searchArchiveAudio(q, 0, ctl.signal);
        if (ctl.signal.aborted) return;
        setAlbums(page.albums);
        setSearched(q);
        setSearchNote(
          page.albums.length === 0
            ? "На Archive.org по этому запросу аудио не нашлось"
            : page.limited
              ? "Архив ответил частично — показаны первые совпадения"
              : null,
        );
        inspect(page.albums.slice(0, 12), ctl.signal);
      } catch {
        if (!ctl.signal.aborted) setSearchNote(online ? "Archive.org не отвечает — попробуйте ещё раз" : "Нет сети");
      } finally {
        if (!opts?.silent) setSearching(false);
      }
    },
    [online, inspect, clearArchiveSearch],
  );

  const findTrackSeqRef = useRef(0);

  /** «Найти на Archive» у строки сохранённого трека: точный поиск релиза + режим привязки аудио. */
  const findForTrack = useCallback(
    async (t: SavedTrack) => {
      const seq = ++findTrackSeqRef.current;
      const q = t.artist ? `${t.artist} ${t.title}` : t.title;
      if (!t.url && t.id !== undefined) setLinkingTrack(t);
      setQuery(q);
      archiveSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      await runSearch(q);
      if (t.artist && seq === findTrackSeqRef.current) {
        try {
          const rel = await searchRelease(t.artist, t.title);
          if (seq !== findTrackSeqRef.current) return;
          if (rel.albums.length) {
            setAlbums((prev) => {
              const ids = new Set(prev.map((a) => a.id));
              const exact = rel.albums.filter((a) => !ids.has(a.id));
              return [...exact.slice(0, 3), ...prev];
            });
          }
        } catch {
          /* поиск уже дал результат */
        }
      }
    },
    [runSearch],
  );

  const playAlbum = useCallback((album: Album, items: PlaylistItem[], shuffle = false) => {
    const playable = items.filter((it) => it.url);
    if (!playable.length) return;
    const ordered = [...playable];
    if (shuffle && ordered.length > 1) {
      for (let i = ordered.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
      }
    }
    const stations = ordered.map(itemToStation);
    const start = stations[0];
    player.pin(stations);
    void player.play(start, stations.map((s) => s.id), {
      sourceContext: { kind: "collection", title: album.title },
    });
  }, []);

  const playOne = useCallback((items: PlaylistItem[], start: PlaylistItem, title: string) => {
    const playable = items.filter((it) => it.url);
    if (!playable.length) return;
    const stations = playable.map(itemToStation);
    const startId = sidOf(start);
    const first = stations.find((s) => s.id === startId) ?? stations[0];
    player.pin(stations);
    void player.play(first, stations.map((s) => s.id), {
      sourceContext: { kind: "collection", title },
    });
  }, []);

  /* ---------------- сохранение / привязка аудио в «Треки» ---------------- */

  const rememberArchiveTrack = useCallback(
    async (item: PlaylistItem, album: Album, cover?: string) => {
      if (linkingTrack && linkingTrack.id !== undefined && item.url) {
        const ok = await updateSavedTrack(linkingTrack.id, {
          url: item.url,
          logo: cover || item.logo,
          album: album.title,
          source: "archive",
        });
        if (ok) {
          toast(`Аудио привязано к «${linkingTrack.title}»`, "ok");
          setLinkingTrack(null);
          setModalAlbum(null);
          return;
        }
      }
      const ok = await saveTrack({
        title: item.title,
        artist: item.subtitle || album.creator || undefined,
        station: "Archive.org",
        stationId: "archive",
        logo: cover || item.logo,
        url: item.url,
        source: "archive",
        album: album.title,
      });
      setJustSavedIds((prev) => new Set(prev).add(sidOf(item)));
      toast(ok ? `«${item.title}» — в Треках` : `«${item.title}» уже в Треках`, ok ? "ok" : "info");
    },
    [linkingTrack],
  );

  /* ---------------- сохранённые треки ---------------- */

  const playSaved = useCallback(
    (t: SavedTrack) => {
      if (!t.url) return;
      const item = savedToItem(t);
      const targetSid = sidOf(item);
      if (currentSid === targetSid) {
        player.toggle();
        return;
      }
      const queue = playableFilteredItems.length ? playableFilteredItems : [item];
      playOne(queue, item, "Треки");
    },
    [currentSid, playableFilteredItems, playOne],
  );

  const isItemSaved = useCallback(
    (item: PlaylistItem) => justSavedIds.has(sidOf(item)) || (!!item.url && savedUrls.has(item.url)),
    [justSavedIds, savedUrls],
  );

  const toggleSelect = useCallback((id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  const selectedTracks = useMemo(
    () => filteredTracks.filter((t) => t.id !== undefined && selectedIds.has(t.id)),
    [filteredTracks, selectedIds],
  );
  const selectedPlayableItems = useMemo(
    () => selectedTracks.filter((t) => !!t.url).map(savedToItem),
    [selectedTracks],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Услышал — сохранил"
        title="Треки"
        subtitle={`${tracks.length ? `${tracks.length} ${plural(tracks.length, "трек", "трека", "треков")} · ` : ""}${savedPlayableCount} ${plural(savedPlayableCount, "доступен", "доступны", "доступно")} для прослушивания`}
        actions={
          tracks.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {playableFilteredItems.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-pill btn-tint"
                  onClick={() => playAlbum({ id: "", title: "Треки", creator: "", year: "", downloads: 0 }, playableFilteredItems)}
                >
                  <Play size={14} fill="currentColor" strokeWidth={0} /> Слушать всё
                </button>
              )}
              {playableFilteredItems.length > 1 && (
                <button
                  type="button"
                  className="btn btn-sm btn-pill btn-ghost"
                  onClick={() => playAlbum({ id: "", title: "Треки", creator: "", year: "", downloads: 0 }, playableFilteredItems, true)}
                  title="Перемешать сохранённые треки"
                >
                  <Shuffle size={14} />
                </button>
              )}
              <button
                type="button"
                className={cn("btn btn-sm btn-pill", selecting ? "btn-tint" : "btn-ghost")}
                onClick={() => {
                  setSelecting((v) => !v);
                  setSelectedIds(new Set());
                }}
              >
                <Check size={14} /> {selecting ? "Готово" : "Выбрать"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-pill btn-ghost"
                onClick={() => copyText(filteredTracks.map((t) => trackLabel(t)).join("\n"), "Список треков скопирован")}
                title="Скопировать список треков"
              >
                <Copy size={14} /> <span className="max-sm:hidden">Список</span>
              </button>
            </div>
          ) : null
        }
      />

      {/* ---------- сохранённые треки (Копилка — на первом месте) ---------- */}
      <section>
        {tracks.length === 0 ? (
          <EmptyState
            icon={AudioLines}
            title="Копилка пуста"
            text="Нажмите «В треки» в плеере во время эфира, добавьте трек из раздела «Найти» — или найдите его на Archive.org ниже."
          />
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SearchInput
                value={localQuery}
                onChange={setLocalQuery}
                placeholder="Поиск по своим трекам…"
                className="min-w-full flex-1 sm:max-w-xs"
              />
              <div className="flex flex-wrap items-center gap-1.5">
                <Segmented
                  ariaLabel="Режим отображения"
                  value={viewMode}
                  onChange={(next) => {
                    setViewMode(next);
                    if (next === "artists") {
                      setArtistFilter(null);
                      setSelectedIds(new Set());
                    }
                  }}
                  options={[
                    { id: "list", label: "Список" },
                    { id: "artists", label: "Артисты" },
                  ]}
                />
                {viewMode === "list" && (
                  <Segmented
                    ariaLabel="Сортировка треков"
                    value={sortBy}
                    onChange={setSortBy}
                    options={[
                      { id: "recent", label: "Новые" },
                      { id: "title", label: "А–Я" },
                      { id: "artist", label: "Артист" },
                    ]}
                  />
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {artistFilter !== null && (
                <Chip
                  active
                  onClick={() => {
                    setArtistFilter(null);
                    setSelectedIds(new Set());
                  }}
                >
                  Артист: {artistFilter || "Без исполнителя"} <X size={12} className="ml-0.5 opacity-80" />
                </Chip>
              )}
              <Chip active={filter === "all"} onClick={() => setFilter("all")}>
                Все <span className="opacity-60">{tracks.length}</span>
              </Chip>
              <Chip active={filter === "playable"} onClick={() => setFilter("playable")}>
                С аудио <span className="opacity-60">{savedPlayableCount}</span>
              </Chip>
              {savedNoAudioCount > 0 && (
                <Chip active={filter === "no_audio"} onClick={() => setFilter("no_audio")}>
                  Без аудио <span className="opacity-60">{savedNoAudioCount}</span>
                </Chip>
              )}
              {savedRadioCount > 0 && (
                <Chip active={filter === "radio"} onClick={() => setFilter("radio")}>
                  С эфира <span className="opacity-60">{savedRadioCount}</span>
                </Chip>
              )}
              {savedArchiveCount > 0 && (
                <Chip active={filter === "archive"} onClick={() => setFilter("archive")}>
                  Archive <span className="opacity-60">{savedArchiveCount}</span>
                </Chip>
              )}
            </div>

            {selecting && (
              <div className="island sticky bottom-[var(--dock)] z-20 flex flex-wrap items-center justify-between gap-2 !rounded-2xl p-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-pill"
                    onClick={() => {
                      const allIds = filteredTracks.map((t) => t.id).filter((id): id is number => id !== undefined);
                      const allVisibleSelected = allIds.length > 0 && selectedTracks.length === allIds.length;
                      setSelectedIds(allVisibleSelected ? new Set() : new Set(allIds));
                    }}
                  >
                    {filteredTracks.length > 0 && selectedTracks.length === filteredTracks.length ? "Снять всё" : "Выбрать все"}
                  </button>
                  <span className="text-muted">Выбрано: {selectedTracks.length}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedPlayableItems.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-pill btn-soft"
                      onClick={() =>
                        openPicker({
                          items: selectedPlayableItems,
                          suggest: "Избранные треки",
                          cover: selectedPlayableItems[0]?.logo,
                        })
                      }
                    >
                      <ListPlus size={14} /> В плейлист ({selectedPlayableItems.length})
                    </button>
                  )}
                  {selectedTracks.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-pill btn-ghost text-bad hover:bg-bad/10"
                      onClick={() => setConfirmBulkDelete(true)}
                    >
                      <Trash2 size={14} /> Удалить ({selectedTracks.length})
                    </button>
                  )}
                </div>
              </div>
            )}

            {filteredTracks.length === 0 ? (
              <div className="card p-6 text-center text-sm text-muted">
                По выбранному фильтру треков не найдено.
              </div>
            ) : viewMode === "artists" ? (
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {artistGroups.map((g) => (
                  <div key={g.key} className="card card-hover flex items-center gap-3 p-3">
                    <button
                      type="button"
                      onClick={() => {
                        setArtistFilter(g.key);
                        setLocalQuery("");
                        setSelectedIds(new Set());
                        setViewMode("list");
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <Cover s={{ name: g.name, logo: g.cover }} size={48} radius={24} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold">{g.name}</span>
                        <span className="block truncate text-xs text-muted">
                          {g.tracks.length} {plural(g.tracks.length, "трек", "трека", "треков")}
                          {g.playable.length > 0 ? ` · ${g.playable.length} с аудио` : ""}
                        </span>
                      </span>
                    </button>
                    {g.playable.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          playAlbum(
                            { id: "", title: g.name, creator: g.name, year: "", downloads: 0 },
                            g.playable.map(savedToItem),
                          )
                        }
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-tint text-tint-ink transition hover:scale-105 active:scale-90"
                        aria-label={`Слушать треки ${g.name}`}
                        title={`Слушать все треки ${g.name}`}
                      >
                        <Play size={14} fill="currentColor" strokeWidth={0} className="ml-0.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <ul ref={savedListRef} className="card divide-y divide-line overflow-hidden">
                {savedVirtualOn && savedVirtual.padTop > 0 && (
                  <li aria-hidden data-pad="1" style={{ height: savedVirtual.padTop, border: 0 }} />
                )}
                {visibleSavedTracks.map((t) => {
                  const sid = sidOf(savedToItem(t));
                  const isSel = t.id !== undefined && selectedIds.has(t.id);
                  return (
                    <li key={t.id ?? `${t.title}:${t.ts}`}>
                      <SavedTrackRowView
                        t={t}
                        current={currentSid === sid}
                        playing={currentSid === sid && p === "playing"}
                        loading={currentSid === sid && p === "loading"}
                        selecting={selecting}
                        selected={isSel}
                        onToggleSelect={() => t.id !== undefined && toggleSelect(t.id)}
                        onPlay={() => playSaved(t)}
                        onFind={() => void findForTrack(t)}
                        onAddToPlaylist={() => openPicker({ items: [savedToItem(t)], suggest: t.artist || t.title, cover: t.logo })}
                        onDownloadOffline={() =>
                          openPicker({ items: [savedToItem(t)], suggest: t.artist || t.title, cover: t.logo, downloadAfterAdd: true })
                        }
                        onCopy={() => copyText(trackLabel(t), "Скопировано")}
                        onMore={() => setMenuTrack(t)}
                        onRemove={() => t.id !== undefined && onRemoveTrack(t.id)}
                      />
                    </li>
                  );
                })}
                {savedVirtualOn && savedVirtual.padBottom > 0 && (
                  <li aria-hidden data-pad="1" style={{ height: savedVirtual.padBottom, border: 0 }} />
                )}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* ---------- поиск на Archive.org ---------- */}
      <section ref={archiveSectionRef} className="card p-3.5">
        {linkingTrack && (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-2xl bg-tint-soft px-3.5 py-2 text-xs font-semibold text-tint">
            <span className="flex min-w-0 items-center gap-2 truncate">
              <Link2 size={14} className="shrink-0" />
              <span className="truncate">Привязка аудио для «{trackLabel(linkingTrack)}» — нажмите «Привязать» у нужной дорожки</span>
            </span>
            <button
              type="button"
              onClick={() => setLinkingTrack(null)}
              className="shrink-0 rounded-full p-1 hover:bg-tint/15"
              aria-label="Отменить привязку"
            >
              <X size={14} />
            </button>
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-tint-soft text-tint">
            <Disc3 size={17} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold leading-tight">Найти на Archive.org</p>
            <p className="truncate text-xs text-muted">Бесплатные аудио: исполнитель, трек или сборник</p>
          </div>
          {searched && (
            <button
              type="button"
              onClick={clearArchiveSearch}
              className="btn btn-ghost btn-icon btn-sm shrink-0 rounded-full"
              aria-label="Скрыть результаты поиска"
              title="Очистить результаты"
            >
              <X size={15} />
            </button>
          )}
        </div>
        <div className="mt-3 flex gap-2">
          <div className="min-w-0 flex-1">
            <SearchInput
              value={query}
              onChange={(v) => {
                setQuery(v);
                if (!v.trim() && searched) clearArchiveSearch();
              }}
              placeholder="Исполнитель или название…"
              onEnter={() => void runSearch(query)}
            />
          </div>
          <button
            type="button"
            className="btn btn-sm btn-pill btn-tint shrink-0"
            onClick={() => void runSearch(query)}
            disabled={!online || !query.trim() || searching}
          >
            {searching ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
            Найти
          </button>
        </div>
        {npArtist && (
          <button
            type="button"
            className="mt-2 flex w-full items-center gap-2 rounded-2xl border border-line bg-surface-2/60 px-3.5 py-2.5 text-left text-sm font-semibold text-muted transition hover:border-tint hover:text-ink active:scale-[0.99]"
            onClick={() => {
              setQuery(npArtist);
              void runSearch(npArtist);
            }}
          >
            <Search size={15} className="shrink-0 text-tint" />
            Играет «{npArtist}» — найти в архиве
          </button>
        )}

        {searchNote && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
            <CircleAlert size={13} /> {searchNote}
          </p>
        )}

        {searched && (
          <div className="mt-3">
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-muted">
              Нашлось по «{searched}»
            </p>
            {albums.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted">Пусто</p>
            ) : (
              <ul className="divide-y divide-line/60">
                {albums.slice(0, 12).map((a) => (
                  <li key={a.id}>
                    <AlbumResultRow
                      album={a}
                      state={opened[a.id]}
                      linking={!!linkingTrack}
                      onOpen={() => setModalAlbum(a)}
                      onPlayAll={() => {
                        const st = opened[a.id];
                        if (st?.tracks.length) playAlbum(a, st.tracks);
                      }}
                      onSaveTrack={rememberArchiveTrack}
                      onPlayItem={(item, items) => playOne(items, item, a.title)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* ---------- модалка релиза (как в Обзоре) ---------- */}
      <ReleaseModal
        album={modalAlbum}
        state={modalAlbum ? opened[modalAlbum.id] : undefined}
        isItemSaved={isItemSaved}
        linkingTitle={linkingTrack?.title}
        onClose={() => setModalAlbum(null)}
        onPlayAlbum={(a, tracks, shuffle) => playAlbum(a, tracks, shuffle)}
        onPlayOne={playOne}
        onSave={rememberArchiveTrack}
      />

      <ConfirmDialog
        open={confirmBulkDelete}
        onClose={() => setConfirmBulkDelete(false)}
        title={`Удалить ${selectedTracks.length} ${plural(selectedTracks.length, "трек", "трека", "треков")}?`}
        text="Выбранные треки будут удалены из сохранённых. Отменить массовое удаление нельзя."
        confirm="Удалить"
        onConfirm={() => {
          for (const t of selectedTracks) {
            if (t.id !== undefined) onRemoveTrack(t.id);
          }
          setSelectedIds((prev) => {
            const next = new Set(prev);
            for (const t of selectedTracks) {
              if (t.id !== undefined) next.delete(t.id);
            }
            return next;
          });
          setSelecting(false);
        }}
      />

      <Modal open={!!menuTrack} onClose={() => setMenuTrack(null)} size="sm" title={menuTrack ? trackLabel(menuTrack) : "Действия с треком"}>
        {menuTrack && (() => {
          const t = menuTrack;
          const label = trackLabel(t);
          const extQ = encodeURIComponent(label);
          const canQueue = !!t.url && !!player.getState().station;
          const st = t.url ? itemToStation(savedToItem(t)) : null;
          const close = () => setMenuTrack(null);
          return (
            <div className="space-y-1 p-3 pb-6">
              {canQueue && st && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      if (player.enqueue(st, true)) toast(`«${t.title}» играет следующим`, "ok");
                    }}
                    className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-medium transition hover:bg-surface-2"
                  >
                    <ListStart size={18} className="text-muted" />
                    <span>Включить следующим</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      if (player.enqueue(st, false)) toast(`«${t.title}» в конце очереди`, "ok");
                    }}
                    className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-medium transition hover:bg-surface-2"
                  >
                    <ListPlus size={18} className="text-muted" />
                    <span>В конец очереди</span>
                  </button>
                </>
              )}
              {t.url ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      openPicker({ items: [savedToItem(t)], suggest: t.artist || t.title, cover: t.logo });
                    }}
                    className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-medium transition hover:bg-surface-2"
                  >
                    <ListPlus size={18} className="text-muted" />
                    <span>В плейлист</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      openPicker({ items: [savedToItem(t)], suggest: t.artist || t.title, cover: t.logo, downloadAfterAdd: true });
                    }}
                    className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-medium transition hover:bg-surface-2"
                  >
                    <Download size={18} className="text-muted" />
                    <span>Скачать офлайн</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    close();
                    void findForTrack(t);
                  }}
                  className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-medium transition hover:bg-surface-2"
                >
                  <Link2 size={18} className="text-muted" />
                  <span>Найти и привязать на Archive.org</span>
                </button>
              )}
              <a
                href={`https://www.youtube.com/results?search_query=${extQ}`}
                target="_blank"
                rel="noreferrer"
                onClick={close}
                className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-medium transition hover:bg-surface-2"
              >
                <ExternalLink size={18} className="text-muted" />
                <span>Найти на YouTube</span>
              </a>
              <a
                href={`https://open.spotify.com/search/${extQ}`}
                target="_blank"
                rel="noreferrer"
                onClick={close}
                className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-medium transition hover:bg-surface-2"
              >
                <ExternalLink size={18} className="text-muted" />
                <span>Найти в Spotify</span>
              </a>
              <a
                href={`https://music.yandex.ru/search?text=${extQ}`}
                target="_blank"
                rel="noreferrer"
                onClick={close}
                className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-medium transition hover:bg-surface-2"
              >
                <ExternalLink size={18} className="text-muted" />
                <span>Найти в Яндекс Музыке</span>
              </a>
              <button
                type="button"
                onClick={() => {
                  close();
                  copyText(label, "Скопировано");
                }}
                className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-medium transition hover:bg-surface-2"
              >
                <Copy size={18} className="text-muted" />
                <span>Копировать название</span>
              </button>
              {t.id !== undefined && (
                <button
                  type="button"
                  onClick={() => {
                    close();
                    onRemoveTrack(t.id!);
                  }}
                  className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-semibold text-bad transition hover:bg-bad/10"
                >
                  <Trash2 size={18} />
                  <span>Удалить из Треков</span>
                </button>
              )}
            </div>
          );
        })()}
      </Modal>
    </div>
  );
});

/* ------------------------------ модалка релиза ------------------------------ */

function ReleaseModal({
  album,
  state,
  isItemSaved,
  linkingTitle,
  onClose,
  onPlayAlbum,
  onPlayOne,
  onSave,
}: {
  album: Album | null;
  state?: AlbumRowState;
  isItemSaved(item: PlaylistItem): boolean;
  linkingTitle?: string;
  onClose(): void;
  onPlayAlbum(album: Album, tracks: PlaylistItem[], shuffle?: boolean): void;
  onPlayOne(items: PlaylistItem[], start: PlaylistItem, title: string): void;
  onSave(item: PlaylistItem, album: Album, cover?: string): Promise<void>;
}) {
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [selecting, setSelecting] = useState(false);
  useEffect(() => {
    setSelecting(false);
    setPicked(new Set());
  }, [album?.id]);
  const fallbackAlbum: Album = { id: "", title: "", creator: "", year: "", downloads: 0 };
  const cover = useAlbumCover(album ?? fallbackAlbum);
  const snap = usePlayerSelector(selectReleaseModalPlayer, shallowEqual);
  // Пока модалка открыта — звук живёт здесь, мини-остров прячется.
  useEffect(() => {
    if (!album) return;
    setInlinePlayer(true);
    return () => setInlinePlayer(false);
  }, [album]);
  const tracks = state?.tracks ?? [];
  const listRef = useRef<HTMLUListElement>(null);
  // ZIP-релизы на сотни дорожек не должны монтироваться целиком — то же окно, что в плейлистах
  const listVirtual = useVirtualWindow(listRef, tracks.length, 50, tracks.length > 60);
  if (!album) return null;
  const a = album;
  const chosen = selecting && picked.size > 0 ? tracks.filter((_, idx) => picked.has(idx)) : tracks;
  const resolvedCover = cover ?? tracks[0]?.logo ?? a.cover;
  const curIdx = snap.station ? tracks.findIndex((t) => sidOf(t) === snap.station!.id) : -1;
  return (
    <Modal open onClose={onClose} size="lg" mobile="page" title="Релиз" eyebrow="Internet Archive">
      <div className="space-y-5 px-5 pb-6 md:px-6">
        <div className="flex items-center gap-4">
          <Cover s={{ name: a.title, logo: resolvedCover }} size={112} radius={22} className="shadow-lg" />
          <div className="min-w-0">
            <h3 className="font-display text-xl font-bold leading-tight tracking-tight md:text-2xl">{a.title}</h3>
            <p className="text-sm text-muted">
              {[
                a.creator,
                a.year,
                state?.loading ? "читаем…" : tracks.length ? `${tracks.length} ${plural(tracks.length, "трек", "трека", "треков")}` : "",
              ].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>

        {state?.loading ? (
          <div className="space-y-1.5" aria-hidden>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-center gap-3 rounded-2xl bg-surface-2/40 px-3 py-2" style={{ animation: `rise .4s var(--ease) ${i * 55}ms both` }}>
                <span className="shimmer grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-2 text-muted" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <span className="shimmer block h-3 w-2/5 rounded-full bg-surface-2 text-muted" style={{ width: `${34 + ((i * 13) % 22)}%` }} />
                  <span className="shimmer block h-2.5 w-1/5 rounded-full bg-surface-2 text-muted" />
                </div>
              </div>
            ))}
            <p className="pt-1 text-center text-xs text-muted">Читаем список дорожек…</p>
          </div>
        ) : state?.issue && !tracks.length ? (
          <div className="rounded-2xl bg-warn/12 p-4 text-sm">
            <div className="font-bold">{state.issue}</div>
          </div>
        ) : tracks.length ? (
          <>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-tint btn-pill" onClick={() => onPlayAlbum(a, tracks)}>
                <Play size={16} fill="currentColor" strokeWidth={0} /> Слушать
              </button>
              <button className="btn btn-ghost btn-pill" onClick={() => onPlayAlbum(a, tracks, true)}>
                <Shuffle size={16} /> Перемешать
              </button>
              <button className="btn btn-ghost btn-pill" onClick={() => openPicker({ items: chosen, suggest: a.title, cover: resolvedCover })}>
                <ListPlus size={16} /> {selecting && picked.size > 0 ? `В плейлист (${picked.size})` : "Добавить в плейлист"}
              </button>
              <button className="btn btn-ghost btn-pill" onClick={() => openPicker({ items: chosen, suggest: a.title, cover: resolvedCover, downloadAfterAdd: true })}>
                <Download size={16} /> Скачать офлайн
              </button>
              <button className={cn("btn btn-pill", selecting ? "btn-tint" : "btn-ghost")} onClick={() => { setSelecting(!selecting); setPicked(new Set()); }}>
                <Check size={16} /> Выбрать треки
              </button>
            </div>

            {curIdx >= 0 && (
              <div className="card space-y-3 p-4">
                <div className="flex items-center gap-2">
                  <Cover s={{ name: tracks[curIdx].title, logo: resolvedCover }} size={46} radius={20} playing={snap.status === "playing"} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[0.92rem] font-semibold">{tracks[curIdx].title}</p>
                    <p className="text-xs text-muted">
                      {snap.status === "loading" ? "Буферизуем…" : snap.status === "playing" ? "Играет прямо здесь" : "Пауза"}
                    </p>
                  </div>
                  <button type="button" className="island-btn !h-9 !w-9 shrink-0" aria-label="Предыдущий" title="Предыдущий" onClick={() => player.step(-1)}>
                    <SkipBack size={16} fill="currentColor" strokeWidth={2.2} />
                  </button>
                  <button
                    type="button"
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-tint text-tint-ink transition-transform hover:scale-105 active:scale-90"
                    style={{ transitionTimingFunction: "var(--spring)" }}
                    aria-label={snap.status === "playing" ? "Пауза" : "Играть"}
                    onClick={() => player.toggle()}
                  >
                    {snap.status === "playing" ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
                  </button>
                  <button type="button" className="island-btn !h-9 !w-9 shrink-0" aria-label="Следующий" title="Следующий" onClick={() => player.step(1)}>
                    <SkipForward size={16} fill="currentColor" strokeWidth={2.2} />
                  </button>
                </div>
                <InlineSeek />
              </div>
            )}

            <ul ref={listRef} className="card max-h-[46vh] divide-y divide-line/60 overflow-y-auto p-1.5">
              {listVirtual.padTop > 0 && <li aria-hidden data-pad="1" style={{ height: listVirtual.padTop }} />}
              {tracks.slice(listVirtual.start, listVirtual.end).map((item, j) => {
                const i = j + listVirtual.start;
                const saved = isItemSaved(item);
                return (
                  <li key={item.id}>
                    <div className={cn("row-hover flex items-center gap-3 rounded-2xl px-3 py-2", curIdx === i && "bg-tint-soft")}>
                      <button
                        type="button"
                        className="grid h-8 w-8 shrink-0 place-items-center"
                        onClick={() => {
                          if (selecting) {
                            setPicked((prev) => {
                              const n = new Set(prev);
                              if (n.has(i)) n.delete(i); else n.add(i);
                              return n;
                            });
                          } else if (curIdx === i && snap.station) {
                            // повторный клик по играющему треку — пауза/продолжить, модалка не закрывается
                            player.toggle();
                          } else {
                            onPlayOne(tracks, item, a.title);
                          }
                        }}
                        aria-label={selecting ? `Выбрать: ${item.title}` : `Слушать: ${item.title}`}
                      >
                        {selecting ? (
                          <span className={cn("grid h-7 w-7 place-items-center rounded-full border-2 transition-all", picked.has(i) ? "border-tint bg-tint text-tint-ink" : "border-line text-transparent")}>
                            {picked.has(i) ? <Check size={14} strokeWidth={3} /> : null}
                          </span>
                        ) : (
                          <span className={cn("grid h-8 w-8 place-items-center rounded-full transition", curIdx === i ? "bg-tint text-tint-ink" : "bg-surface-2 text-ink hover:bg-tint-soft hover:text-tint")}>
                            {curIdx === i && snap.status === "playing" ? (
                              <Pause size={13} fill="currentColor" strokeWidth={0} />
                            ) : (
                              <Play size={13} fill="currentColor" strokeWidth={0} className="ml-0.5" />
                            )}
                          </span>
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[0.9rem] font-medium">{item.title}</p>
                        <p className="truncate text-[11px] text-muted">
                          {[item.subtitle, item.duration ? fmtClock(item.duration) : undefined].filter(Boolean).join(" · ") || "\u00a0"}
                        </p>
                      </div>
                      {!selecting && (
                        <>
                          <button
                            type="button"
                            onClick={() => void onSave(item, a, resolvedCover)}
                            className={cn("btn btn-sm btn-pill shrink-0", linkingTitle ? "btn-tint" : saved ? "btn-soft text-tint" : "btn-ghost")}
                            aria-label={linkingTitle ? `Привязать к «${linkingTitle}»` : saved ? `Уже в Треках: ${item.title}` : `В Треки: ${item.title}`}
                          >
                            {linkingTitle ? <Link2 size={14} /> : saved ? <span className="text-[11px] font-bold">✓</span> : <Plus size={14} />}
                            {linkingTitle ? "Привязать" : saved ? "В треках" : "В Треки"}
                          </button>
                          {/* Аудит №65: у трека рядом есть «В плейлист» и «Скачать офлайн» */}
                          <button
                            type="button"
                            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink sm:h-9 sm:w-9"
                            aria-label={`В плейлист: ${item.title}`}
                            title="В плейлист"
                            onClick={() => openPicker({ items: [item], suggest: a.title, cover: resolvedCover })}
                          >
                            <ListPlus size={16} />
                          </button>
                          <button
                            type="button"
                            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink sm:h-9 sm:w-9"
                            aria-label={`Скачать офлайн: ${item.title}`}
                            title="Скачать офлайн"
                            onClick={() => openPicker({ items: [item], suggest: a.title, cover: resolvedCover, downloadAfterAdd: true })}
                          >
                            <Download size={16} />
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
              {listVirtual.padBottom > 0 && <li aria-hidden data-pad="1" style={{ height: listVirtual.padBottom }} />}
            </ul>
          </>
        ) : (
          <p className="py-6 text-center text-sm text-muted">В этом релизе нет поддерживаемого аудио</p>
        )}

        <div className="card flex items-center justify-between gap-3 px-4 py-3">
          <div>
            <div className="text-sm font-semibold">Internet Archive</div>
            <div className="text-xs text-muted">Страница оригинала и лицензия</div>
          </div>
          <a className="btn btn-ghost btn-sm" href={`https://archive.org/details/${encodeURIComponent(a.id)}`} target="_blank" rel="noreferrer">
            <ExternalLink size={14} /> Открыть
          </a>
        </div>
      </div>
    </Modal>
  );
}

/** Полоса перемотки встроенного плеера модалки: время — отдельный сторовый хук, чтобы не перерисовывать весь список. */
function InlineSeek() {
  const pt = usePlayerTime();
  const [scrub, setScrub] = useState<number | null>(null);
  const dur = pt.duration > 0 ? pt.duration : 0;
  const pos = Math.min(Math.max(0, scrub ?? pt.position), dur || Number.POSITIVE_INFINITY);
  return (
    <div className="flex items-center gap-2.5">
      <span className="text-[11px] text-muted tnum">{fmtClock(pos)}</span>
      <div className="relative h-3 flex-1">
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-current/20">
          <i className="block h-full rounded-full bg-tint-strong transition-[width] duration-150 dark:bg-tint" style={{ width: dur ? `${(pos / dur) * 100}%` : "0%" }} />
        </div>
        {dur > 0 && (
          <input
            type="range"
            aria-label="Перемотка трека"
            min={0}
            max={Math.round(dur)}
            step={1}
            value={Math.round(Math.min(pos, dur))}
            className="absolute inset-x-0 top-1/2 h-6 w-full -translate-y-1/2 cursor-pointer opacity-0"
            onChange={(e) => setScrub(Number(e.target.value))}
            onPointerDown={() => setScrub(pt.position)}
            onPointerUp={(e) => {
              player.seek(Number((e.target as HTMLInputElement).value));
              setScrub(null);
            }}
            onPointerCancel={() => setScrub(null)}
            onBlur={() => setScrub(null)}
          />
        )}
      </div>
      <span className="text-[11px] text-muted tnum">{dur ? fmtClock(dur) : "—"}</span>
    </div>
  );
}

/* ------------------------------ строка результата архива ------------------------------ */

const AlbumResultRow = memo(function AlbumResultRow({
  album,
  state,
  linking,
  onOpen,
  onPlayAll,
  onPlayItem,
  onSaveTrack,
}: {
  album: Album;
  state?: AlbumRowState;
  linking?: boolean;
  onOpen(): void;
  onPlayAll(): void;
  onPlayItem(item: PlaylistItem, items: PlaylistItem[]): void;
  onSaveTrack(item: PlaylistItem, album: Album, cover?: string): Promise<void>;
}) {
  const cover = useAlbumCover(album);
  const count = state?.tracks.length ?? 0;
  return (
    <div className="py-1.5">
      <div className="row-hover flex items-center gap-3 rounded-2xl px-2.5 py-2">
        <button type="button" onClick={onOpen} className="shrink-0" aria-label={`Открыть релиз: ${album.title}`}>
          <AlbumCover album={{ ...album, cover }} size={52} />
        </button>
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
          <span className="block truncate text-[0.95rem] font-semibold">{album.title}</span>
          <span className="block truncate text-xs text-muted">
            {[
              album.creator,
              count === 1
                ? [album.year, state!.tracks[0].duration ? fmtClock(state!.tracks[0].duration) : "трек"].filter(Boolean).join(" · ")
                : count > 1
                  ? [album.year, `${count} ${plural(count, "трек", "трека", "треков")}`].filter(Boolean).join(" · ")
                  : album.year,
              album.match === "artist" ? "исполнитель" : undefined,
            ].filter(Boolean).join(" · ")}
          </span>
        </button>
        {count === 1 ? (
          <>
            <button
              type="button"
              className="btn btn-sm btn-pill btn-soft shrink-0"
              onClick={() => onPlayItem(state!.tracks[0], state!.tracks)}
              aria-label={`Слушать: ${state!.tracks[0].title}`}
            >
              <Play size={13} fill="currentColor" strokeWidth={0} /> Слушать
            </button>
            <button
              type="button"
              className={cn("btn btn-sm btn-pill shrink-0", linking ? "btn-tint" : "btn-ghost !px-2")}
              onClick={() => void onSaveTrack(state!.tracks[0], album, cover)}
              aria-label={linking ? `Привязать: ${state!.tracks[0].title}` : `В Треки: ${state!.tracks[0].title}`}
              title={linking ? "Привязать аудио к треку" : "В Треки"}
            >
              {linking ? <><Link2 size={14} /> Привязать</> : <Plus size={15} />}
            </button>
          </>
        ) : count > 1 ? (
          <button type="button" className="btn btn-sm btn-pill btn-soft shrink-0" onClick={onPlayAll}>
            <Play size={13} fill="currentColor" strokeWidth={0} /> Альбом
          </button>
        ) : (
          <button type="button" className="btn btn-sm btn-pill btn-soft shrink-0" onClick={onOpen}>
            {state?.loading ? <Loader2 size={13} className="animate-spin" /> : <Disc3 size={14} />}
            {state?.loading ? "Читаем" : "Релиз"}
          </button>
        )}
      </div>
      {state?.issue && count === 0 && <p className="px-3 pb-1 text-xs text-muted">{state.issue}</p>}
    </div>
  );
});

/* ------------------------------ строка сохранённого трека ------------------------------ */

const SavedTrackRowView = memo(function SavedTrackRowView({
  t,
  current,
  playing,
  loading,
  selecting,
  selected,
  onToggleSelect,
  onPlay,
  onFind,
  onAddToPlaylist,
  onDownloadOffline,
  onCopy,
  onMore,
  onRemove,
}: {
  t: SavedTrack;
  current: boolean;
  playing: boolean;
  loading: boolean;
  selecting: boolean;
  selected: boolean;
  onToggleSelect(): void;
  onPlay(): void;
  onFind(): void;
  onAddToPlaylist(): void;
  onDownloadOffline(): void;
  onCopy(): void;
  onMore(): void;
  onRemove(): void;
}) {
  const del = useDeleteMotion(savedTrackDeleteKey(t.id ?? t.title));
  const extQuery = encodeURIComponent(trackLabel(t));
  return (
    <div
      data-deleting={del.deleting || undefined}
      style={del.deleting ? { ["--del-delay" as string]: `${del.delayMs}ms` } : undefined}
      className={cn(
        "del-row row-hover flex items-center gap-2 px-3.5 py-2.5",
        (current || selected) && "bg-tint-soft/35",
      )}
    >
      {selecting && (
        <button
          type="button"
          onClick={onToggleSelect}
          className={cn(
            "grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 transition sm:h-6 sm:w-6",
            selected ? "border-tint bg-tint text-tint-ink" : "border-line text-transparent",
          )}
          aria-label={selected ? `Снять выбор: ${t.title}` : `Выбрать: ${t.title}`}
        >
          {selected && <Check size={13} strokeWidth={3} />}
        </button>
      )}
      <button
        type="button"
        onClick={selecting ? onToggleSelect : t.url ? onPlay : onFind}
        className="group flex min-w-0 flex-1 items-center gap-3 text-left"
        aria-label={selecting ? `Выбрать: ${t.title}` : t.url ? (playing ? `Пауза: ${t.title}` : `Слушать: ${t.title}`) : `Найти на Archive.org: ${t.title}`}
        title={t.url ? undefined : "Нет прямого аудио — найти и привязать на Archive.org"}
      >
        <span className={cn("relative shrink-0", !t.url && "opacity-90")}>
          <Cover s={{ name: t.title, logo: t.logo, url: t.url }} size={46} radius={24} playing={playing} />
          <span
            className={cn(
              "absolute inset-0 grid place-items-center rounded-[24%] bg-black/45 text-white transition-opacity",
              current ? "opacity-100" : "opacity-0 group-hover:opacity-100",
            )}
          >
            {loading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : playing ? (
              <span className="eqbars is-paused" style={{ animationPlayState: "running" }} aria-hidden>
                <i />
                <i />
                <i />
              </span>
            ) : (
              <Play size={16} fill="currentColor" strokeWidth={0} className="ml-0.5" />
            )}
          </span>
        </span>

        <span className="min-w-0 flex-1">
          <span className={cn("line-clamp-2 break-words text-[0.95rem] font-semibold leading-snug sm:line-clamp-1", current && "text-tint")}>{t.title}</span>
          <span className="block truncate text-xs text-muted">
            {[t.artist, t.album, t.station !== "Archive.org" ? `с эфира · ${t.station}` : "Archive.org"].filter(Boolean).join(" · ")}
          </span>
        </span>
      </button>

      {!selecting && (
        <>
          {t.url ? (
            <>
              <button
                type="button"
                onClick={onAddToPlaylist}
                className="btn btn-ghost btn-icon btn-sm hidden shrink-0 rounded-full sm:inline-flex"
                aria-label={`В плейлист: ${t.title}`}
                title="В плейлист"
              >
                <ListPlus size={15} />
              </button>
              <button
                type="button"
                onClick={onDownloadOffline}
                className="btn btn-ghost btn-icon btn-sm hidden shrink-0 rounded-full sm:inline-flex"
                aria-label={`Скачать офлайн: ${t.title}`}
                title="Скачать офлайн"
              >
                <Download size={15} />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onFind}
                className="btn btn-sm btn-pill btn-soft hidden shrink-0 sm:inline-flex"
                title="Найти и привязать аудио на Archive.org"
              >
                <Link2 size={13} /> Привязать
              </button>
              <div className="hidden items-center gap-1 md:flex">
                <a
                  href={`https://www.youtube.com/results?search_query=${extQuery}`}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-full bg-surface-2 px-2 py-1 text-[10px] font-bold text-muted transition hover:bg-tint-soft hover:text-ink"
                  title="Найти на YouTube"
                >
                  YT
                </a>
                <a
                  href={`https://open.spotify.com/search/${extQuery}`}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-full bg-surface-2 px-2 py-1 text-[10px] font-bold text-muted transition hover:bg-tint-soft hover:text-ink"
                  title="Найти в Spotify"
                >
                  SP
                </a>
                <a
                  href={`https://music.yandex.ru/search?text=${extQuery}`}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-full bg-surface-2 px-2 py-1 text-[10px] font-bold text-muted transition hover:bg-tint-soft hover:text-ink"
                  title="Найти в Яндекс Музыке"
                >
                  ЯМ
                </a>
              </div>
            </>
          )}
          <button
            type="button"
            onClick={onCopy}
            className="hidden h-8 w-8 shrink-0 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink sm:grid"
            aria-label={`Копировать: ${t.title}`}
            title="Копировать название"
          >
            <Copy size={14} />
          </button>
          <button
            type="button"
            onClick={onMore}
            className="btn btn-ghost btn-icon btn-sm shrink-0 rounded-full"
            aria-label={`Действия с «${t.title}»`}
            title="Ещё"
          >
            <Ellipsis size={15} />
          </button>
          <button
            type="button"
            onClick={onRemove}
            className="btn btn-ghost btn-icon btn-sm hidden shrink-0 rounded-full hover:text-bad sm:inline-flex"
            aria-label={`Удалить из Треков: ${t.title}`}
            title="Удалить"
          >
            <Trash2 size={15} />
          </button>
        </>
      )}
    </div>
  );
});

/* ------------------------------ локальные хуки ------------------------------ */