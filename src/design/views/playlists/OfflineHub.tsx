import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { CheckSquare, ChevronDown, Clock, Compass, Database, Disc3, Download, HardDrive, Link2, Loader2, Play, SearchX, Shuffle, Smartphone, Square, Trash2, Upload, WifiOff, X } from "lucide-react";
import { cn } from "../../../utils/cn";
import type { OfflineItem, Playlist, PlaylistItem } from "../../types";
import { animateDelete, offlineTrackDeleteKey, useDeleteMotion } from "../../../lib/deleteMotion";
import { relinkLocalFile, relinkLocalFilesBatch } from "../../../lib/localFiles";
import { removeVod, storageEstimate } from "../../../lib/offline";
import { normalizeMusicSearch, type OfflineTrack } from "../../../lib/offlineLibrary";
import { player } from "../../../lib/player";
import { cancelDownloads, downloadable, downloadItems, isLocalItem, isMissingLocalItem, itemStationId, loadProgress, playableOffline, removeOffline, useDownloads } from "../../../lib/playlists";
import { Cover } from "../../ui/Cover";
import { ConfirmDialog, toast } from "../../ui/Modal";
import { PlCover, isPodcast, offlineCount } from "../../ui/Playlist";
import { Chip, EmptyState, Eq, SearchInput, Select } from "../../ui/primitives";
import { useVirtualWindow } from "../../ui/virtualWindow";
import { fmtBytes, fmtClock, fmtDuration, plural } from "../../util";

/* =========================== ВКЛАДКА «МУЗЫКА ОФЛАЙН» =========================== */

type OfflineSourceChip = "all" | "downloaded" | "local" | "music" | "podcast";
type OfflineTrackSort = "recent" | "size" | "duration" | "title" | "artist";

export function OfflineHub({
  playlists,
  offlineTracks,
  offlineItems,
  offlineSizeByStationId,
  cachedIds,
  online,
  nowId,
  nowPlaying,
  importingLocal,
  onPickLocal,
  onOpenPlaylist,
  onPlayPlaylist,
  onGoDiscover,
}: {
  playlists: Playlist[];
  offlineTracks: OfflineTrack[];
  offlineItems: OfflineItem[];
  offlineSizeByStationId: Map<string, number>;
  cachedIds: Set<string>;
  online: boolean;
  nowId: string | null;
  nowPlaying: boolean;
  importingLocal: boolean;
  onPickLocal: () => void;
  onOpenPlaylist: (plId: string) => void;
  onPlayPlaylist: (pl: Playlist) => void;
  onGoDiscover: () => void;
}) {
  const [q, setQ] = useState("");
  const [sourceFilter, setSourceFilter] = useState<OfflineSourceChip>("all");
  const [playlistFilter, setPlaylistFilter] = useState<string>("all");
  const [sort, setSort] = useState<OfflineTrackSort>("recent");
  const [quota, setQuota] = useState<{ usage: number; quota: number } | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  // Аудит №68: удаление сетевых загрузок плейлиста — после подтверждения
  const [confirmDownloads, setConfirmDownloads] = useState<{ plId: string; items: unknown[]; name: string } | null>(null);
  const [relinking, setRelinking] = useState(false);
  const singleRelinkRef = useRef<HTMLInputElement>(null);
  const batchRelinkRef = useRef<HTMLInputElement>(null);
  const pendingRelinkItemRef = useRef<PlaylistItem | null>(null);
  const dl = useDownloads();

  // Файлы с других устройств, которые синхронизированы в плейлистах, но ещё не привязаны локально на этом устройстве
  const unlinkedEntries = useMemo(() => {
    const map = new Map<string, { item: PlaylistItem; playlists: { id: string; name: string }[] }>();
    for (const pl of playlists) {
      for (const it of pl.items) {
        if (!isMissingLocalItem(it, cachedIds)) continue;
        const ex = map.get(it.id);
        if (ex) {
          if (!ex.playlists.some((x) => x.id === pl.id)) ex.playlists.push({ id: pl.id, name: pl.name });
        } else {
          map.set(it.id, { item: it, playlists: [{ id: pl.id, name: pl.name }] });
        }
      }
    }
    return [...map.values()];
  }, [playlists, cachedIds]);

  const handleSingleRelinkChange = async (files: FileList | null) => {
    const file = files?.[0];
    const target = pendingRelinkItemRef.current;
    pendingRelinkItemRef.current = null;
    if (!file || !target) return;
    setRelinking(true);
    try {
      const ok = await relinkLocalFile(target, file);
      if (ok) toast(`Файл привязан к «${target.title}»`, "ok");
    } finally {
      setRelinking(false);
    }
  };

  const handleBatchRelinkChange = async (files: FileList | null) => {
    if (!files || files.length === 0 || !unlinkedEntries.length) return;
    setRelinking(true);
    try {
      const { linked, unmatched } = await relinkLocalFilesBatch(
        unlinkedEntries.map((x) => x.item),
        Array.from(files)
      );
      if (linked > 0) {
        toast(
          `Привязано на этом устройстве: ${linked}${unmatched ? ` (не совпало: ${unmatched})` : ""}`,
          "ok"
        );
      } else {
        toast("Не удалось сопоставить выбранные файлы по названию — привяжите нужный трек точечно кнопкой «Привязать»", "info");
      }
    } finally {
      setRelinking(false);
    }
  };

  useEffect(() => {
    let alive = true;
    void storageEstimate().then((est) => {
      if (alive) setQuota(est);
    });
    return () => {
      alive = false;
    };
  }, [offlineItems.length, dl.running]);

  const deferredQ = useDeferredValue(q);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmRemoveSelected, setConfirmRemoveSelected] = useState(false);
  const trackListRef = useRef<HTMLUListElement>(null);

  const totalBytes = useMemo(() => offlineItems.reduce((a, x) => a + (x.size || 0), 0), [offlineItems]);
  const totalDuration = useMemo(() => offlineTracks.reduce((a, x) => a + (x.duration ?? 0), 0), [offlineTracks]);
  const localCount = useMemo(() => offlineTracks.filter((x) => x.local).length, [offlineTracks]);
  const downloadedCount = offlineTracks.length - localCount;
  const localBytes = useMemo(() => offlineTracks.filter((x) => x.local).reduce((a, x) => a + x.size, 0), [offlineTracks]);
  const downloadedBytes = Math.max(0, totalBytes - localBytes);
  const largestTrack = useMemo(() => {
    let best: OfflineTrack | null = null;
    for (const t of offlineTracks) {
      if (!best || t.size > best.size) best = t;
    }
    return best;
  }, [offlineTracks]);

  // Статистика офлайн-готовности по каждому плейлисту
  const playlistStats = useMemo(() => {
    return playlists
      .map((pl) => {
        const offCount = offlineCount(pl, cachedIds);
        const todo = downloadable(pl.items, cachedIds);
        const bytes = pl.items.reduce((sum, it) => sum + (offlineSizeByStationId.get(itemStationId(it.id)) ?? 0), 0);
        const dur = pl.items
          .filter((it) => playableOffline(it, cachedIds))
          .reduce((sum, it) => sum + (it.duration ?? 0), 0);
        return {
          pl,
          offCount,
          totalCount: pl.items.length,
          todo,
          bytes,
          dur,
          full: pl.items.length > 0 && offCount === pl.items.length,
        };
      })
      .filter((entry) => entry.offCount > 0 || entry.todo.length > 0)
      .sort((a, b) => b.bytes - a.bytes || b.offCount - a.offCount || b.todo.length - a.todo.length);
  }, [playlists, cachedIds, offlineSizeByStationId]);

  const fullOfflinePlaylists = playlistStats.filter((x) => x.full).length;
  const partialOfflinePlaylists = playlistStats.filter((x) => !x.full && x.offCount > 0).length;

  const podcastPlaylistIds = useMemo(() => {
    const ids = new Set<string>();
    for (const pl of playlists) {
      if (isPodcast(pl)) ids.add(pl.id);
    }
    return ids;
  }, [playlists]);

  const isPodcastTrack = useCallback(
    (t: OfflineTrack) => {
      if (t.playlists.some((ref) => podcastPlaylistIds.has(ref.id))) return true;
      return /подкаст|podcast|выпуск|серия/i.test(`${t.station.genre} ${t.album}`);
    },
    [podcastPlaylistIds]
  );

  const { musicCount, podcastCount } = useMemo(() => {
    let pod = 0;
    for (const t of offlineTracks) {
      if (isPodcastTrack(t)) pod++;
    }
    return { musicCount: offlineTracks.length - pod, podcastCount: pod };
  }, [offlineTracks, isPodcastTrack]);

  const filteredTracks = useMemo(() => {
    const needle = normalizeMusicSearch(deferredQ);
    const words = needle.split(" ").filter(Boolean);
    const rows = offlineTracks.filter((row) => {
      if (sourceFilter === "local" && !row.local) return false;
      if (sourceFilter === "downloaded" && row.local) return false;
      if (sourceFilter === "podcast" && !isPodcastTrack(row)) return false;
      if (sourceFilter === "music" && isPodcastTrack(row)) return false;
      if (playlistFilter !== "all" && !row.playlists.some((pl) => pl.id === playlistFilter)) return false;
      if (!words.length) return true;
      const text = normalizeMusicSearch(
        [row.station.name, row.station.city, row.station.genre, row.album, ...row.playlists.map((p) => p.name)].join(" ")
      );
      return words.every((w) => text.includes(w));
    });

    return [...rows].sort((a, b) => {
      if (sort === "size") return b.size - a.size || b.downloadedAt - a.downloadedAt;
      if (sort === "duration") return (b.duration ?? 0) - (a.duration ?? 0) || b.downloadedAt - a.downloadedAt;
      if (sort === "title") return a.station.name.localeCompare(b.station.name, "ru");
      if (sort === "artist") return (a.station.city || a.album).localeCompare(b.station.city || b.album, "ru");
      return b.downloadedAt - a.downloadedAt;
    });
  }, [offlineTracks, deferredQ, sourceFilter, playlistFilter, sort, isPodcastTrack]);

  const trackVirtual = useVirtualWindow(trackListRef, filteredTracks.length, 64, filteredTracks.length > 60);
  const visibleTracks =
    trackVirtual.padTop === 0 && trackVirtual.padBottom === 0
      ? filteredTracks
      : filteredTracks.slice(trackVirtual.start, trackVirtual.end);

  const selectedBytes = useMemo(() => {
    if (!selectedIds.size) return 0;
    let sum = 0;
    for (const t of offlineTracks) {
      if (selectedIds.has(t.station.id)) sum += t.size;
    }
    return sum;
  }, [offlineTracks, selectedIds]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const removeVodsInBatches = async (targets: OfflineTrack[]) => {
    let freed = 0;
    const CHUNK = 16;
    for (let i = 0; i < targets.length; i += CHUNK) {
      const slice = targets.slice(i, i + CHUNK);
      await Promise.all(slice.map((t) => removeVod({ id: t.station.id, url: t.station.url })));
      for (const t of slice) freed += t.size;
    }
    return freed;
  };

  const playOfflineQueue = async (startTrack?: OfflineTrack, shuffleQueue = false) => {
    const pool = filteredTracks;
    if (!pool.length) return;
    const ordered = [...pool];
    if (shuffleQueue) {
      for (let i = ordered.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
      }
    }
    const rawIds = ordered.map((t) => (t.station.id.startsWith("pli:") ? t.station.id.slice(4) : t.station.id));
    const prog = await loadProgress(rawIds);
    const stationsList = ordered.map((t) => {
      const rawId = t.station.id.startsWith("pli:") ? t.station.id.slice(4) : t.station.id;
      const savedPos = prog.get(rawId);
      return savedPos ? { ...t.station, lastPosition: savedPos } : t.station;
    });
    const start = (startTrack && stationsList.find((s) => s.id === startTrack.station.id)) || stationsList[0];
    player.pin(stationsList);
    await player.play(start, stationsList.map((s) => s.id), {
      sourceContext: { kind: "playlist", title: "Музыка офлайн" },
    });
  };

  const handleRemoveSingleCached = async (t: OfflineTrack) => {
    await animateDelete(offlineTrackDeleteKey(t.station.id), async () => {
      await removeVod({ id: t.station.id, url: t.station.url });
      toast(`Освобождено ${fmtBytes(t.size)} — «${t.station.name}» удалён из памяти`, "info");
    });
  };

  const handleRemoveSelected = async () => {
    const targets = offlineTracks.filter((t) => !t.local && selectedIds.has(t.station.id));
    if (!targets.length) return;
    const freed = await removeVodsInBatches(targets);
    setSelectedIds(new Set());
    setSelecting(false);
    toast(`Удалено из памяти: ${targets.length} (${fmtBytes(freed)})`, "ok");
  };

  const handleClearAllDownloads = async () => {
    const targets = offlineTracks.filter((t) => !t.local);
    if (!targets.length) {
      toast("Сетевых загрузок в кэше нет", "info");
      return;
    }
    const freed = await removeVodsInBatches(targets);
    toast(`Очищено загрузок: ${targets.length} (${fmtBytes(freed)})`, "ok");
  };

  const quotaTotal = quota?.quota ?? 0;
  const browserUsage = Math.max(totalBytes, quota?.usage ?? totalBytes);
  const otherBrowserBytes = Math.max(0, browserUsage - totalBytes);
  const audioQuotaPct = quotaTotal > 0 ? Math.min(100, (totalBytes / quotaTotal) * 100) : 0;
  const otherQuotaPct = quotaTotal > 0 ? Math.min(100 - audioQuotaPct, (otherBrowserBytes / quotaTotal) * 100) : 0;

  return (
    <div className="space-y-6">
      {offlineTracks.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-tint btn-sm" disabled={!filteredTracks.length} onClick={() => void playOfflineQueue()}>
            <Play size={15} fill="currentColor" strokeWidth={0} /> Слушать
          </button>
          {filteredTracks.length > 1 && (
            <button type="button" className="btn btn-ghost btn-sm" aria-label="Перемешать" onClick={() => void playOfflineQueue(undefined, true)}>
              <Shuffle size={16} /> <span className="hidden sm:inline">Перемешать</span>
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm" disabled={importingLocal} onClick={onPickLocal} aria-label="Добавить свои файлы">
            {importingLocal ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} Файлы
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onGoDiscover} aria-label="Найти музыку">
            <Compass size={16} /> <span className="hidden sm:inline">Найти музыку</span>
          </button>
        </div>
      )}

      {/* Активная очередь загрузки, если прямо сейчас что-то качается */}
      {dl.running && (
        <div className="card rise border-tint/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="eyebrow flex items-center gap-1.5 text-accent">
                <Loader2 size={13} className="animate-spin" /> Идёт скачивание офлайн · {dl.label}
              </div>
              <div className="mt-1 truncate text-sm font-semibold">
                {dl.current || "Подготовка файла…"} ({dl.done} из {dl.total})
              </div>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={cancelDownloads}>
              Остановить
            </button>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-2">
            <i
              className="block h-full rounded-full bg-tint-strong transition-[width]"
              style={{ width: `${dl.total > 0 ? Math.round(((dl.done + dl.pct) / dl.total) * 100) : 0}%` }}
            />
          </div>
        </div>
      )}

      {/* Полный список всех скачанных и локальных треков */}
      <section className="space-y-3.5">
        {offlineTracks.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <h2 className="font-display text-lg font-bold tracking-tight">Треки</h2>
              <span className="text-xs font-semibold text-muted tnum">
                {filteredTracks.length !== offlineTracks.length
                  ? `Показано ${filteredTracks.length} из ${offlineTracks.length}`
                  : totalDuration > 0 ? fmtDuration(totalDuration, true) : null}
              </span>
            </div>
            {downloadedCount > 0 && (
              <button
                type="button"
                className={cn("btn btn-sm", selecting ? "btn-tint" : "btn-ghost")}
                onClick={() => {
                  setSelecting((v) => !v);
                  setSelectedIds(new Set());
                }}
              >
                <CheckSquare size={15} /> {selecting ? "Готово" : "Выбрать"}
              </button>
            )}
          </div>
        )}

        {selecting && (
          <div className="island sticky bottom-[var(--dock)] z-20 flex flex-wrap items-center justify-between gap-2 !rounded-2xl p-3 text-sm">
            <span className="font-medium">
              {selectedIds.size > 0
                ? `Выбрано: ${selectedIds.size} (${fmtBytes(selectedBytes)})`
                : "Отметьте скачанные треки для удаления из кэша"}
            </span>
            <div className="flex items-center gap-1.5">
              {selectedIds.size > 0 && (
                <button type="button" className="btn btn-danger-solid btn-sm" onClick={() => setConfirmRemoveSelected(true)}>
                  <Trash2 size={14} /> Удалить ({selectedIds.size})
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setSelectedIds(new Set());
                  setSelecting(false);
                }}
              >
                Отмена
              </button>
            </div>
          </div>
        )}

        {offlineTracks.length === 0 ? (
          <EmptyState
            icon={Disc3}
            title="В офлайн-памяти пока нет файлов"
            text="Загрузите свои аудиофайлы с устройства или скачайте серии подкастов и музыкальные коллекции в плейлистах — здесь появится подробная статистика и каждый сохранённый трек."
          >
            <button type="button" className="btn btn-tint" disabled={importingLocal} onClick={onPickLocal}>
              <Upload size={17} /> Загрузить свои файлы
            </button>
            <button type="button" className="btn btn-ghost" onClick={onGoDiscover}>
              <Compass size={17} /> Найти коллекции в разделе «Найти»
            </button>
          </EmptyState>
        ) : (
          <>
            {(offlineTracks.length > 1 || q || playlistFilter !== "all" || sourceFilter !== "all") && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <SearchInput
                    className="min-w-full flex-1 sm:min-w-[14rem]"
                    value={q}
                    onChange={setQ}
                    placeholder="Найти в офлайн-музыке…"
                  />
                  <Select
                    label="Сортировка офлайн-треков"
                    value={sort}
                    onChange={(v) => setSort(v as OfflineTrackSort)}
                    className="min-w-0 flex-1 sm:w-[12.5rem] sm:flex-none"
                  >
                    <option value="recent">Недавно скачанные</option>
                    <option value="size">По размеру (крупные)</option>
                    <option value="duration">По длительности</option>
                    <option value="title">По названию (А–Я)</option>
                    <option value="artist">По автору / шоу</option>
                  </Select>
                </div>

                <div className="-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 no-scrollbar sm:mx-0 sm:flex-wrap sm:px-0">
                  {(
                    [
                      ["all", "Все", offlineTracks.length],
                      ["downloaded", "Из интернета", downloadedCount],
                      ["local", "С устройства", localCount],
                      ["music", "Музыка", musicCount],
                      ["podcast", "Подкасты", podcastCount],
                    ] as [OfflineSourceChip, string, number][]
                  )
                    .filter(([id, , cnt]) => id === "all" || cnt > 0 || sourceFilter === id)
                    .map(([id, label, cnt]) => (
                      <Chip key={id} active={sourceFilter === id} onClick={() => setSourceFilter(id)}>
                        {label} <span className="opacity-60">{cnt}</span>
                      </Chip>
                    ))}

                  {playlistStats.filter((x) => x.offCount > 0).length > 1 &&
                    playlistStats
                      .filter((x) => x.offCount > 0)
                      .slice(0, 6)
                      .map(({ pl, offCount }) => (
                        <Chip
                          key={pl.id}
                          tint
                          active={playlistFilter === pl.id}
                          onClick={() => setPlaylistFilter(playlistFilter === pl.id ? "all" : pl.id)}
                        >
                          <span className="max-w-[10rem] truncate">{pl.name}</span> <span className="opacity-60">{offCount}</span>
                        </Chip>
                      ))}

                  {(sourceFilter !== "all" || playlistFilter !== "all" || q.trim().length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setQ("");
                        setSourceFilter("all");
                        setPlaylistFilter("all");
                      }}
                      className="ml-1 inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-muted transition hover:bg-surface-2 hover:text-ink"
                    >
                      <X size={13} /> Сбросить
                    </button>
                  )}
                </div>

              </>
            )}
            {filteredTracks.length === 0 ? (
              <EmptyState icon={SearchX} title="Ничего не найдено" text="Попробуйте изменить запрос или фильтр источника.">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setQ("");
                    setSourceFilter("all");
                    setPlaylistFilter("all");
                  }}
                >
                  Сбросить фильтр
                </button>
              </EmptyState>
            ) : (
              <ul ref={trackListRef} className="card divide-y divide-line/60 p-1.5">
                {trackVirtual.padTop > 0 && <li aria-hidden data-pad="1" style={{ height: trackVirtual.padTop }} />}
                {visibleTracks.map((t, offset) => {
                  const idx = trackVirtual.padTop === 0 && trackVirtual.padBottom === 0 ? offset : trackVirtual.start + offset;
                  return (
                    <OfflineTrackRowItem
                      key={t.station.id}
                      t={t}
                      idx={idx}
                      current={nowId === t.station.id}
                      playing={nowId === t.station.id && nowPlaying}
                      isPodcast={isPodcastTrack(t)}
                      selecting={selecting}
                      selected={selectedIds.has(t.station.id)}
                      onToggleSelect={() => toggleSelect(t.station.id)}
                      onPlay={() => void playOfflineQueue(t, false)}
                      onOpenPlaylist={onOpenPlaylist}
                      onRemove={() => void handleRemoveSingleCached(t)}
                    />
                  );
                })}
                {trackVirtual.padBottom > 0 && <li aria-hidden data-pad="1" style={{ height: trackVirtual.padBottom }} />}
              </ul>
            )}
          </>
        )}
      </section>

      {/* Секция треков, добавленных на других устройствах и ожидающих локальной привязки */}
      <input
        ref={singleRelinkRef}
        type="file"
        accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.flac,.wav,.weba"
        className="hidden"
        onChange={(e) => {
          void handleSingleRelinkChange(e.target.files);
          e.currentTarget.value = "";
        }}
      />
      <input
        ref={batchRelinkRef}
        type="file"
        accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.flac,.wav,.weba"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleBatchRelinkChange(e.target.files);
          e.currentTarget.value = "";
        }}
      />

      {unlinkedEntries.length > 0 && (
        <section className="card rise space-y-3.5 border-warn/40 p-4 md:p-5" style={{ ["--i" as string]: 4.5 }}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="eyebrow flex items-center gap-1.5 text-warn">
                <Smartphone size={13} className="shrink-0" /> Синхронизировано с другого устройства · {unlinkedEntries.length}
              </div>
              <h3 className="mt-1 font-display text-lg font-bold tracking-tight">Ожидают привязки файла на этом устройстве</h3>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                Личные аудиофайлы не загружаются в облако, поэтому при игре плейлиста они автоматически пропускаются без ошибок. Выберите эти файлы с текущего устройства, чтобы они заиграли и здесь.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-tint btn-sm shrink-0"
              disabled={relinking}
              onClick={() => batchRelinkRef.current?.click()}
            >
              {relinking ? <Loader2 size={15} className="animate-spin" /> : <Link2 size={15} />}
              {unlinkedEntries.length > 1 ? `Привязать списком (${unlinkedEntries.length})` : "Выбрать файл"}
            </button>
          </div>

          <ul className="divide-y divide-line/60">
            {unlinkedEntries.map(({ item, playlists: plRefs }) => (
              <li key={item.id} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-1 last:pb-0.5">
                <Cover
                  s={{ name: item.title, logo: item.logo, icon: "g:headphones" }}
                  size={42}
                  radius={24}
                  className="opacity-65"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{item.title}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                    {item.subtitle && <span className="truncate">{item.subtitle}</span>}
                    {plRefs[0] && (
                      <button
                        type="button"
                        onClick={() => onOpenPlaylist(plRefs[0].id)}
                        className="font-semibold text-ink/80 hover:underline"
                      >
                        Плейлист «{plRefs[0].name}»
                      </button>
                    )}
                    {item.duration ? <span className="tnum">· {fmtClock(item.duration)}</span> : null}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={relinking}
                  onClick={() => {
                    pendingRelinkItemRef.current = item;
                    singleRelinkRef.current?.click();
                  }}
                  className="btn btn-ghost btn-sm shrink-0"
                >
                  <Link2 size={14} /> Привязать файл
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Разбивка офлайн-готовности по плейлистам */}
      {playlistStats.length > 0 && (
        <section className="card rise space-y-3.5 p-4 md:p-5" style={{ ["--i" as string]: 5 }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-lg font-bold tracking-tight">По плейлистам</h3>
              <p className="text-xs text-muted">Скачанные треки и доступные загрузки</p>
            </div>
          </div>

          <div className="divide-y divide-line/60">
            {playlistStats.map(({ pl, offCount, totalCount, todo, bytes, dur, full }) => {
              const pct = totalCount > 0 ? Math.round((offCount / totalCount) * 100) : 0;
              const isDlThis = dl.running && dl.playlistId === pl.id;
              return (
                <div key={pl.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-1 last:pb-1">
                  <button
                    type="button"
                    onClick={() => onOpenPlaylist(pl.id)}
                    className="flex min-w-0 basis-full items-center gap-3 text-left md:flex-1"
                  >
                    <PlCover pl={pl} size={48} className="shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-bold">{pl.name}</span>
                        {full ? (
                          <span className="tag tag-ok">100% офлайн</span>
                        ) : offCount > 0 ? (
                          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[0.68rem] font-semibold text-muted tnum">
                            {offCount}/{totalCount} офлайн
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted tnum">
                        <span>{fmtBytes(bytes)}</span>
                        {dur > 0 && <span>· {fmtDuration(dur, true)}</span>}
                        {todo.length > 0 && <span>· ещё {todo.length} можно скачать</span>}
                      </div>
                      <div className="mt-1.5 h-1.5 max-w-xs overflow-hidden rounded-full bg-surface-2">
                        <i className="block h-full rounded-full bg-ok transition-[width]" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  </button>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {offCount > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => onPlayPlaylist(pl)}
                        title="Слушать плейлист"
                      >
                        <Play size={14} fill="currentColor" strokeWidth={0} /> Слушать
                      </button>
                    )}
                    {todo.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-tint btn-sm"
                        disabled={!online && !isDlThis}
                        onClick={() => (isDlThis ? cancelDownloads() : void downloadItems(pl.id, pl.items, pl.name))}
                      >
                        {isDlThis ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                        {isDlThis ? "Стоп" : `Докачать (${todo.length})`}
                      </button>
                    )}
                    {offCount > 0 && pl.items.some((i) => !isLocalItem(i) && cachedIds.has(itemStationId(i.id))) && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm text-muted hover:text-bad"
                        title="Удалить сетевые загрузки этого плейлиста"
                        aria-label={`Удалить загрузки «${pl.name}»`}
                        onClick={() => {
                          // Аудит №68: скачанные файлы удаляются только после подтверждения
                          setConfirmDownloads({ plId: pl.id, items: pl.items, name: pl.name });
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <details className="group rounded-2xl border border-line">
        <summary className="flex cursor-pointer list-none items-center gap-2 p-4 text-sm font-semibold">
          <HardDrive size={18} className="text-muted" /> Хранилище
          <span className="ml-auto text-muted tnum">{fmtBytes(totalBytes)}</span>
          <ChevronDown size={17} className="transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-3 p-2 pt-0">
          {/* Сводная статистика офлайн-фонотеки */}
          <div className="grid grid-cols-2 [&>div]:min-w-0 [&>div]:p-3 sm:[&>div]:p-4 gap-3 lg:grid-cols-4">
            <div className="card rise p-4" style={{ ["--i" as string]: 0 }}>
              <div className="flex items-center justify-between text-muted">
                <span className="eyebrow">Файлов в памяти</span>
                <Download size={16} className="text-ok" />
              </div>
              <div className="mt-2 font-display text-2xl font-bold tracking-tight tnum sm:text-3xl">{offlineTracks.length}</div>
              <p className="mt-1 text-xs text-muted">
                Скачано из сети: <b className="text-ink tnum">{downloadedCount}</b> · С устройства: <b className="text-ink tnum">{localCount}</b>
              </p>
            </div>

            <div className="card rise p-4" style={{ ["--i" as string]: 1 }}>
              <div className="flex items-center justify-between text-muted">
                <span className="eyebrow">Объём аудио</span>
                <HardDrive size={16} className="text-accent" />
              </div>
              <div className="mt-2 font-display text-2xl font-bold tracking-tight tnum sm:text-3xl">{fmtBytes(totalBytes)}</div>
              <p className="mt-1 truncate text-xs text-muted">
                {offlineTracks.length > 0
                  ? `Средний файл: ${fmtBytes(Math.round(totalBytes / offlineTracks.length))}`
                  : "Память свободна"}
              </p>
            </div>

            <div className="card rise p-4" style={{ ["--i" as string]: 2 }}>
              <div className="flex items-center justify-between text-muted">
                <span className="eyebrow">Запас звучания</span>
                <Clock size={16} className="text-accent" />
              </div>
              <div className="mt-2 font-display text-2xl font-bold tracking-tight tnum sm:text-3xl">
                {totalDuration > 0 ? fmtDuration(totalDuration, true) : offlineTracks.length ? `${offlineTracks.length} тр.` : "0 м"}
              </div>
              <p className="mt-1 truncate text-xs text-muted">
                {largestTrack ? `Крупнейший: ${fmtBytes(largestTrack.size)}` : "Готово к прослушиванию без сети"}
              </p>
            </div>

            <div className="card rise p-4" style={{ ["--i" as string]: 3 }}>
              <div className="flex items-center justify-between text-muted">
                <span className="eyebrow">Плейлисты офлайн</span>
                <WifiOff size={16} className="text-ok" />
              </div>
              <div className="mt-2 font-display text-2xl font-bold tracking-tight tnum sm:text-3xl">
                {fullOfflinePlaylists + partialOfflinePlaylists}
              </div>
              <p className="mt-1 text-xs text-muted">
                Полностью: <b className="text-ink tnum">{fullOfflinePlaylists}</b> · Частично:{" "}
                <b className="text-ink tnum">{partialOfflinePlaylists}</b>
              </p>
            </div>
          </div>

          {/* Детализация хранилища браузера и структуры памяти */}
          <section className="card rise space-y-4 p-4 md:p-5" style={{ ["--i" as string]: 4 }}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="eyebrow flex items-center gap-1.5">
                  <Database size={13} /> На этом устройстве
                </div>
                <h3 className="mt-1 font-display text-lg font-bold tracking-tight">Распределение памяти</h3>
                <p className="mt-0.5 text-xs text-muted">
                  Скачанные треки и свои файлы доступны без интернета в этом браузере.
                </p>
              </div>
              {downloadedCount > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm text-bad hover:bg-bad/10"
                  onClick={() => setConfirmClearAll(true)}
                >
                  <Trash2 size={15} /> Очистить сетевой кэш ({fmtBytes(downloadedBytes)})
                </button>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex h-3 overflow-hidden rounded-full bg-surface-2">
                {totalBytes > 0 && (
                  <i
                    className="block h-full bg-tint-strong transition-[width]"
                    style={{ width: `${ quotaTotal > 0 ? Math.max(2, audioQuotaPct) : 45 }%` }}
                    title={`Офлайн-аудио: ${fmtBytes(totalBytes)}`}
                  />
                )}
                {otherBrowserBytes > 0 && quotaTotal > 0 && (
                  <i
                    className="block h-full bg-ink/25 transition-[width]"
                    style={{ width: `${Math.max(1, otherQuotaPct)}%` }}
                    title={`Обложки и база данных: ${fmtBytes(otherBrowserBytes)}`}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-xs text-muted">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <i className="h-2.5 w-2.5 rounded-sm bg-tint-strong" />
                    Аудио офлайн: <b className="text-ink tnum">{fmtBytes(totalBytes)}</b>
                    {totalBytes > 0 && (
                      <span>
                        (кэш {fmtBytes(downloadedBytes)} · свои {fmtBytes(localBytes)})
                      </span>
                    )}
                  </span>
                  {quota && (
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <i className="h-2.5 w-2.5 rounded-sm bg-ink/25" />
                      База и обложки: <b className="text-ink tnum">{fmtBytes(otherBrowserBytes)}</b>
                    </span>
                  )}
                </div>
                {quota && quota.quota > 0 && (
                  <span className="tnum">
                    Доступно в квоте браузера: <b className="text-ink">{fmtBytes(Math.max(0, quota.quota - browserUsage))}</b> из{" "}
                    {fmtBytes(quota.quota)}
                  </span>
                )}
              </div>
            </div>
          </section>

        </div>
      </details>

      <ConfirmDialog
        open={confirmClearAll}
        onClose={() => setConfirmClearAll(false)}
        title="Очистить все скачанные файлы?"
        text={`Будет освобождено ${fmtBytes(downloadedBytes)} в кэше браузера. Сами плейлисты и загруженные с устройства файлы останутся на месте.`}
        onConfirm={() => void handleClearAllDownloads()}
      />
      <ConfirmDialog
        open={confirmRemoveSelected}
        onClose={() => setConfirmRemoveSelected(false)}
        title={`Удалить ${selectedIds.size} ${plural(selectedIds.size, "файл", "файла", "файлов")} из кэша?`}
        text={`Будет освобождено ${fmtBytes(selectedBytes)}. Плейлисты и записи треков останутся на месте.`}
        confirm="Удалить"
        onConfirm={() => void handleRemoveSelected()}
      />
      {/* Аудит №68: подтверждение удаления сетевых загрузок плейлиста */}
      <ConfirmDialog
        open={!!confirmDownloads}
        onClose={() => setConfirmDownloads(null)}
        title="Удалить скачанные файлы?"
        text={confirmDownloads ? `Сетевые загрузки плейлиста «${confirmDownloads.name}» будут удалены из памяти устройства. Плейлист и треки останутся.` : ""}
        confirm="Удалить"
        onConfirm={() => {
          if (confirmDownloads) {
            void removeOffline(confirmDownloads.items as never[], confirmDownloads.plId).then((n) =>
              toast(n ? `Удалено файлов из кэша: ${n}` : "Сетевых загрузок нет", "info")
            );
          }
          setConfirmDownloads(null);
        }}
      />
    </div>
  );
}

function OfflineTrackRowItem({
  t,
  idx,
  current,
  playing,
  isPodcast,
  selecting,
  selected,
  onToggleSelect,
  onPlay,
  onOpenPlaylist,
  onRemove,
}: {
  t: OfflineTrack;
  idx: number;
  current: boolean;
  playing: boolean;
  isPodcast: boolean;
  selecting: boolean;
  selected: boolean;
  onToggleSelect: () => void;
  onPlay: () => void;
  onOpenPlaylist: (id: string) => void;
  onRemove: () => void;
}) {
  const del = useDeleteMotion(offlineTrackDeleteKey(t.station.id));
  const dlDate = t.downloadedAt
    ? new Date(t.downloadedAt).toLocaleDateString("ru", { day: "numeric", month: "short" })
    : "";
  return (
    <li
      data-deleting={del.deleting || undefined}
      className={cn(
        "del-row row-hover flex items-center gap-2.5 rounded-2xl px-2.5 py-2 rise sm:gap-3",
        current && "bg-tint-soft",
        selecting && selected && "bg-accent/10"
      )}
      style={{
        ["--i" as string]: Math.min(idx, 12),
        ...(del.deleting ? { ["--del-delay" as string]: `${del.delayMs}ms` } : undefined),
      }}
    >
      {selecting && !t.local ? (
        <button
          type="button"
          onClick={onToggleSelect}
          aria-pressed={selected}
          aria-label={`Выбрать «${t.station.name}»`}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-accent transition hover:bg-accent/15"
        >
          {selected ? <CheckSquare size={18} /> : <Square size={18} className="text-muted" />}
        </button>
      ) : (
        <span className="hidden w-5 shrink-0 text-center text-xs font-semibold text-muted tnum sm:block">
          {current ? <Eq active={playing} className="text-accent" /> : idx + 1}
        </span>
      )}

      <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={selecting && !t.local ? onToggleSelect : onPlay}>
        <Cover
          s={{
            name: t.station.name,
            logo: t.station.logo,
            icon: t.local ? "g:headphones" : isPodcast ? "g:podcast" : "g:music2",
          }}
          size={46}
          radius={24}
          playing={playing}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.94rem] font-semibold">{t.station.name}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
            <span className="truncate">{t.station.city || t.album || "Без автора"}</span>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-1.5 py-[1px] text-[0.65rem] font-semibold",
                t.local ? "bg-surface-2 text-ink" : "bg-ok/15 text-ok"
              )}
            >
              {t.local ? "С устройства" : "Скачано"}
            </span>
            {dlDate && <span className="hidden md:inline">· {dlDate}</span>}
          </span>
        </span>
      </button>

      {t.playlists.length > 0 && (
        <button
          type="button"
          onClick={() => onOpenPlaylist(t.playlists[0].id)}
          className="hidden max-w-[9rem] truncate rounded-full bg-surface-2 px-2.5 py-1 text-[0.7rem] font-semibold text-muted transition hover:text-ink lg:inline-block"
          title={`Открыть плейлист «${t.playlists[0].name}»`}
        >
          {t.playlists[0].name}
        </button>
      )}

      <div className="shrink-0 text-right text-xs tnum">
        <div className="font-semibold text-ink">{fmtBytes(t.size)}</div>
        {t.duration ? <div className="text-muted">{fmtClock(t.duration)}</div> : null}
      </div>

      {!t.local && (
        <button
          type="button"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted transition hover:bg-bad/10 hover:text-bad sm:h-9 sm:w-9"
          aria-label={`Удалить из кэша «${t.station.name}»`}
          title="Удалить скачанный файл из памяти (сам трек останется в плейлисте)"
          onClick={onRemove}
        >
          <Trash2 size={15} />
        </button>
      )}
    </li>
  );
}
