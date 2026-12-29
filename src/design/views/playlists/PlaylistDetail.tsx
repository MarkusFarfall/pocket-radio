import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Check, Download, Ellipsis, HardDrive, Headphones, Link2, List, ListPlus, ListStart, ListX, Loader2, LocateFixed, ExternalLink, Music2, Pause, Pencil, Play, QrCode, RefreshCw, Rows3, SearchX, Shuffle, Smartphone, Trash2, Upload, X } from "lucide-react";
import { cn } from "../../../utils/cn";
import type { Playlist, PlaylistItem } from "../../types";
import { playlistItemDeleteKey, useDeleteMotion } from "../../../lib/deleteMotion";
import { openPicker } from "../../../lib/picker";
import { player } from "../../../lib/player";
import { cancelDownloads, downloadable, downloadItems, exportPlaylistM3U, isLocalItem, isMissingLocalItem, itemStationId, itemToStation, playableOffline, refreshFollow, removeOffline, reorderItem, useDownloads } from "../../../lib/playlists";
import { Cover } from "../../ui/Cover";
import { ConfirmDialog, Modal, toast } from "../../ui/Modal";
import { PlCover, isPodcast, offlineCount } from "../../ui/Playlist";
import { Chip, EmptyState, Eq, SearchInput, Segmented, Select } from "../../ui/primitives";
import { useVirtualWindow } from "../../ui/virtualWindow";
import { fmtBytes, fmtClock, fmtDuration, hueOf, plural } from "../../util";
import { safeStorage } from "../../../lib/safeStorage";
import {
  TRACKS_VIEW_KEY,
  getPlaylistScroll,
  readPlaylistPref,
  readSaved,
  savePlaylistPref,
  setPlaylistScroll,
  type PlaylistsProps,
  type TracksViewMode,
} from "./shared";

const PlaylistQrModal = lazy(() => import("../../modals/Share").then((m) => ({ default: m.PlaylistQrModal })));
import { SortableContainer, SortableRow } from "../../ui/SortableList";

/* =========================== ДЕТАЛЬНАЯ СТРАНИЦА ПЛЕЙЛИСТА =========================== */

type DetailFilter = "all" | "offline" | "not_offline" | "local" | "other_device" | "stream";
type DetailSort = "manual" | "title" | "duration" | "date";

/**
 * Виртуальное окно для длинных списков: рендерим только видимые строки (+overscan),
 * остальная высота — распорки. Порог 60 треков: короткие списки живут как раньше
 * (проще DOM, стабильные якоря), длинные (600+) больше не монтируются целиком.
 */
export function PlaylistDetail({
  pl,
  offlineSizeByStationId,
  onBack,
  onOpenOfflineHub,
  onEdit,
  onAddLocalFiles,
  importingLocal,
  nowItemId,
  nowPlaying,
  cachedIds,
  onPlayItem,
  onDelete,
  onRemoveItem,
  onMoveItem,
  online,
}: PlaylistsProps & {
  pl: Playlist;
  offlineSizeByStationId: Map<string, number>;
  onBack: () => void;
  onOpenOfflineHub: () => void;
  onEdit: () => void;
  onAddLocalFiles: (files: FileList | null) => Promise<void>;
  importingLocal: boolean;
}) {
  const [q, setQ] = useState("");
  const allowedFilters: readonly DetailFilter[] = ["all", "offline", "not_offline", "local", "other_device", "stream"];
  const allowedSorts: readonly DetailSort[] = ["manual", "title", "duration", "date"];
  const [itemFilter, setItemFilterState] = useState<DetailFilter>(() => {
    const f = readPlaylistPref(pl.id).filter as DetailFilter | undefined;
    return f && allowedFilters.includes(f) ? f : "all";
  });
  const [itemSort, setItemSortState] = useState<DetailSort>(() => {
    const s = readPlaylistPref(pl.id).sort as DetailSort | undefined;
    return s && allowedSorts.includes(s) ? s : "manual";
  });
  const setItemFilter = (next: DetailFilter) => {
    setItemFilterState(next);
    savePlaylistPref(pl.id, { filter: next });
  };
  const setItemSort = (next: DetailSort) => {
    setItemSortState(next);
    savePlaylistPref(pl.id, { sort: next });
  };
  useEffect(() => {
    const pref = readPlaylistPref(pl.id);
    setItemFilterState(pref.filter && allowedFilters.includes(pref.filter as DetailFilter) ? (pref.filter as DetailFilter) : "all");
    setItemSortState(pref.sort && allowedSorts.includes(pref.sort as DetailSort) ? (pref.sort as DetailSort) : "manual");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pl.id]);
  const [tracksView, setTracksViewState] = useState<TracksViewMode>(() =>
    readSaved(TRACKS_VIEW_KEY, ["comfortable", "compact"] as const, "comfortable")
  );
  const setTracksView = (next: TracksViewMode) => {
    setTracksViewState(next);
    try {
      safeStorage.setItem(TRACKS_VIEW_KEY, next);
    } catch {
      /* ignore */
    }
  };
  // Плейлист собран из релизов Archive.org? Показываем ссылку на страницу-источник.
  const archiveSourceId = useMemo(() => {
    for (const i of pl.items) {
      const m = /archive\.org\/download\/([^/]+)\//i.exec(i.url ?? "");
      if (m?.[1]) return m[1];
    }
    return null;
  }, [pl.items]);
  const archiveSourceName = useMemo(() => {
    if (!archiveSourceId) return null;
    try {
      return decodeURIComponent(archiveSourceId);
    } catch {
      return archiveSourceId;
    }
  }, [archiveSourceId]);
  const [actions, setActions] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  /** Защита от случайного удаления: перед «убрать трек» спрашиваем подтверждение */
  const [confirmRemove, setConfirmRemove] = useState<{ itemId: string; title: string } | null>(null);
  const [menuItem, setMenuItem] = useState<PlaylistItem | null>(null);
  const [reorder, setReorder] = useState(false);
  const startReorder = () => {
    setQ("");
    setItemFilter("all");
    setItemSort("manual");
    setReorder(true);
  };
  const [refreshing, setRefreshing] = useState(false);
  const [relinking, setRelinking] = useState(false);
  const localRef = useRef<HTMLInputElement>(null);
  const relinkOneRef = useRef<HTMLInputElement>(null);
  const relinkManyRef = useRef<HTMLInputElement>(null);
  const targetRelinkItemRef = useRef<PlaylistItem | null>(null);
  const dl = useDownloads();

  const total = useMemo(() => pl.items.reduce((a, i) => a + (i.duration ?? 0), 0), [pl.items]);
  const plOfflineBytes = useMemo(
    () => pl.items.reduce((sum, it) => sum + (offlineSizeByStationId.get(itemStationId(it.id)) ?? 0), 0),
    [pl.items, offlineSizeByStationId]
  );
  const missingLocals = useMemo(
    () => pl.items.filter((i) => isMissingLocalItem(i, cachedIds)),
    [pl.items, cachedIds]
  );

  const deferredQ = useDeferredValue(q);
  const items = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();
    const filtered = pl.items.filter((i) => {
      if (itemFilter === "offline" && !playableOffline(i, cachedIds)) return false;
      if (itemFilter === "not_offline" && playableOffline(i, cachedIds)) return false;
      if (itemFilter === "local" && !isLocalItem(i)) return false;
      if (itemFilter === "other_device" && !isMissingLocalItem(i, cachedIds)) return false;
      if (itemFilter === "stream" && (isLocalItem(i) || i.kind === "vod")) return false;
      if (!needle) return true;
      return `${i.title} ${i.subtitle ?? ""} ${i.album ?? ""}`.toLowerCase().includes(needle);
    });
    if (reorder || itemSort === "manual") return filtered;
    return [...filtered].sort((a, b) => {
      if (itemSort === "title") return a.title.localeCompare(b.title, "ru");
      if (itemSort === "duration") return (b.duration ?? 0) - (a.duration ?? 0);
      if (itemSort === "date") return (b.date ? Date.parse(b.date) || 0 : b.addedAt) - (a.date ? Date.parse(a.date) || 0 : a.addedAt);
      return 0;
    });
  }, [pl.items, deferredQ, itemFilter, itemSort, cachedIds, reorder]);

  const listRef = useRef<HTMLUListElement>(null);
  // 600+ треков не должны монтироваться целиком: окно видимых строк + распорки.
  // Аудит №66: режим «порядок треков» (кнопки выше/ниже) больше НЕ отключает окно —
  // перемещение меняет только порядок массива, окно пересчитывается при рендере.
  const virtualOn = items.length > 60;
  const virtual = useVirtualWindow(listRef, items.length, tracksView === "compact" ? 46 : 66, virtualOn);
  // при включённом окне режем ВСЕГДА: фолбэк по нулевым распоркам при сбое расчёта отдавал бы весь список
  const visibleItems = virtualOn ? items.slice(virtual.start, virtual.end) : items;
  // красивый каскад — только в момент открытия плейлиста; дальше скролл без задержек
  const cascadeRef = useRef(true);
  useEffect(() => {
    const t = setTimeout(() => (cascadeRef.current = false), 1400);
    return () => clearTimeout(t);
  }, []);

  // Запоминание и восстановление позиции прокрутки для каждого плейлиста
  useEffect(() => {
    const main = listRef.current?.closest("main") ?? document.querySelector("main");
    if (!main) return;
    const savedTop = getPlaylistScroll(pl.id);
    if (savedTop > 0) {
      requestAnimationFrame(() => {
        main.scrollTop = savedTop;
      });
    }
    const onScroll = () => setPlaylistScroll(pl.id, main.scrollTop);
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      main.removeEventListener("scroll", onScroll);
    };
  }, [pl.id]);

  const currentTrackIndex = useMemo(
    () => (nowItemId ? items.findIndex((it) => it.id === nowItemId) : -1),
    [items, nowItemId]
  );

  const jumpToCurrentTrack = () => {
    const ul = listRef.current;
    if (!ul || currentTrackIndex < 0) return;
    const main = ul.closest("main") ?? document.querySelector("main");
    if (!main) return;
    const listTop = ul.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
    const targetTop = Math.max(0, listTop + currentTrackIndex * virtual.rowH - main.clientHeight / 3);
    main.scrollTo({ top: targetTop, behavior: "smooth" });
  };

  const handleRelinkOne = async (files: FileList | null) => {
    const file = files?.[0];
    const target = targetRelinkItemRef.current;
    targetRelinkItemRef.current = null;
    if (!file || !target) return;
    setRelinking(true);
    try {
      const { relinkLocalFile } = await import("../../../lib/localFiles");
      const ok = await relinkLocalFile(target, file);
      if (ok) toast(`Файл привязан к «${target.title}» — теперь играет офлайн`, "ok");
    } finally {
      setRelinking(false);
    }
  };

  const handleRelinkMany = async (files: FileList | null) => {
    if (!files || files.length === 0 || !missingLocals.length) return;
    const pickedFiles = Array.from(files);
    setRelinking(true);
    try {
      const { relinkLocalFilesBatch } = await import("../../../lib/localFiles");
      const { linked, unmatched } = await relinkLocalFilesBatch(missingLocals, pickedFiles);
      if (linked > 0) {
        toast(
          `Привязано треков: ${linked} из ${missingLocals.length}${unmatched ? ` (не совпало файлов: ${unmatched})` : ""}`,
          "ok"
        );
      } else {
        toast("Автосопоставление не нашло совпадений — нажмите «Привязать» напротив нужного трека", "info");
      }
    } finally {
      setRelinking(false);
    }
  };

  const off = offlineCount(pl, cachedIds);
  const todoDownload = downloadable(pl.items, cachedIds);
  const canDownloadAny = pl.items.some((i) => !isLocalItem(i) && i.kind === "vod");
  const allVodDownloaded = canDownloadAny && todoDownload.length === 0;
  const isDownloadingThis = dl.running && dl.playlistId === pl.id;
  const dlPct = isDownloadingThis && dl.total > 0 ? Math.round(((dl.done + dl.pct) / dl.total) * 100) : null;
  const inListPlaying = !!nowPlaying && pl.items.some((i) => i.id === nowItemId);

  const handleDownloadButton = () => {
    if (isDownloadingThis) {
      cancelDownloads();
      return;
    }
    void downloadItems(pl.id, pl.items, pl.name);
  };

  const handleRefreshFollow = async () => {
    if (refreshing || !pl.follow) return;
    setRefreshing(true);
    try {
      const count = await refreshFollow(pl);
      toast(count > 0 ? `Добавлено новых серий: ${count}` : "Новых серий пока нет", count > 0 ? "ok" : "info");
    } catch (e) {
      toast((e as Error).message || "Не удалось обновить подписку", "error");
    } finally {
      setRefreshing(false);
    }
  };

  const handleRemoveDownloads = async () => {
    setActions(false);
    const removed = await removeOffline(pl.items, pl.id);
    toast(removed > 0 ? `Удалено загрузок: ${removed}` : "Скачанных файлов нет", "info");
  };

  const handleExportM3U = async () => {
    setActions(false);
    const m3u = await exportPlaylistM3U(pl);
    if (!m3u.trim()) {
      toast("Локальные файлы с устройства не экспортируются в M3U", "info");
      return;
    }
    const { download: downloadFile } = await import("../../../lib/m3u");
    downloadFile(`${pl.name.replace(/[^\p{L}\p{N}_-]+/gu, "-") || "playlist"}.m3u`, m3u, "audio/x-mpegurl");
    toast("M3U сохранён", "ok");
  };

  return (
    <div className="space-y-6">
      <input
        ref={localRef}
        type="file"
        accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.flac,.wav,.weba"
        multiple
        className="hidden"
        data-testid="playlist-local-upload"
        onChange={(e) => {
          void onAddLocalFiles(e.target.files);
          e.currentTarget.value = "";
        }}
      />
      <input
        ref={relinkOneRef}
        type="file"
        accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.flac,.wav,.weba"
        className="hidden"
        onChange={(e) => {
          void handleRelinkOne(e.target.files);
          e.currentTarget.value = "";
        }}
      />
      <input
        ref={relinkManyRef}
        type="file"
        accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.flac,.wav,.weba"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleRelinkMany(e.target.files);
          e.currentTarget.value = "";
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={onBack} className="btn-back">
          <ArrowLeft size={17} /> Плейлисты
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {currentTrackIndex >= 0 && (
            <button
              type="button"
              onClick={jumpToCurrentTrack}
              className="inline-flex items-center gap-1.5 rounded-full bg-tint-soft px-3 py-1 text-xs font-bold text-tint-strong backdrop-blur-md transition hover:bg-tint/40 dark:text-tint"
              title={`Прокрутить к треку №${currentTrackIndex + 1}`}
            >
              <LocateFixed size={13} /> К треку №{currentTrackIndex + 1}
            </button>
          )}
          {off > 0 && (
            <button
              type="button"
              onClick={onOpenOfflineHub}
              className="inline-flex items-center gap-1.5 rounded-full bg-ok/15 px-3 py-1 text-xs font-bold text-ok backdrop-blur-md transition hover:bg-ok/25"
            >
              <HardDrive size={13} /> В памяти: {off} ({fmtBytes(plOfflineBytes)})
            </button>
          )}
        </div>
      </div>

      <section
        className="hero-soft rise flex flex-col gap-5 rounded-[28px] p-5 sm:flex-row sm:items-end sm:gap-7 md:p-6"
        style={{ ["--h" as string]: hueOf(pl.name) }}
      >
        <PlCover pl={pl} size={176} className="!size-36 shrink-0 shadow-[0_28px_50px_-24px_rgb(0_0_0/0.5)] sm:!size-44" />
        <div className="min-w-0 flex-1">
          <div className="eyebrow !text-current mb-2 opacity-65">{pl.follow ? "Подписка на подкаст" : isPodcast(pl) ? "Подкасты" : archiveSourceId ? "Из Internet Archive" : "Плейлист"}</div>
          <h1 className="line-clamp-2 font-display text-[1.9rem] font-bold leading-[1.05] tracking-[-0.035em] md:text-5xl">{pl.name}</h1>
          {pl.desc && <p className="mt-2 max-w-xl text-sm opacity-75">{pl.desc}</p>}
          <p className="mt-2 text-sm opacity-80">
            {pl.items.length} {plural(pl.items.length, "трек", "трека", "треков")}
            {total ? ` · ${fmtDuration(total)}` : ""}
            {off > 0 && (
              <span className="ml-2 inline-flex items-center gap-1 text-ok">
                <Download size={13} /> {off === pl.items.length ? "всё офлайн" : `офлайн ${off}/${pl.items.length}`}
                {plOfflineBytes > 0 ? ` · ${fmtBytes(plOfflineBytes)}` : ""}
              </span>
            )}
          </p>
          {archiveSourceId && (
            <a
              className="mt-2 inline-flex max-w-full items-center gap-1.5 text-sm underline decoration-line decoration-dotted underline-offset-4 opacity-80 transition hover:opacity-100"
              href={`https://archive.org/details/${archiveSourceId}`}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={13} className="shrink-0" />
              <span className="truncate">Источник: Internet Archive · {archiveSourceName}</span>
            </a>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              className="btn btn-tint btn-lg btn-pill"
              disabled={!pl.items.length || missingLocals.length === pl.items.length}
              onClick={() =>
                onPlayItem(
                  pl,
                  pl.items.find((i) => i.id === nowItemId && !isMissingLocalItem(i, cachedIds))
                )
              }
            >
              {inListPlaying ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} />}
              {inListPlaying ? "Пауза" : "Слушать"}
            </button>
            {pl.items.length - missingLocals.length > 1 && (
              <button className="btn btn-ghost btn-lg btn-pill" onClick={() => onPlayItem(pl, undefined, true)}>
                <Shuffle size={17} /> Перемешать
              </button>
            )}
            {missingLocals.length > 0 && (
              <button
                type="button"
                className="btn btn-tint btn-lg btn-pill"
                disabled={relinking}
                onClick={() => {
                  if (missingLocals.length === 1) {
                    targetRelinkItemRef.current = missingLocals[0];
                    relinkOneRef.current?.click();
                  } else {
                    relinkManyRef.current?.click();
                  }
                }}
              >
                {relinking ? <Loader2 size={17} className="animate-spin" /> : <Link2 size={17} />}
                Привязать на этом устройстве ({missingLocals.length})
              </button>
            )}
            {canDownloadAny && (
              <button
                className="btn btn-ghost btn-lg btn-pill relative overflow-hidden"
                disabled={!isDownloadingThis && (!online || allVodDownloaded)}
                onClick={handleDownloadButton}
              >
                {dlPct != null && <i className="absolute inset-y-0 left-0 bg-tint/60 transition-[width]" style={{ width: `${dlPct}%` }} />}
                <span className="relative inline-flex items-center gap-2">
                  {allVodDownloaded ? (
                    <Check size={17} className="text-ok" />
                  ) : isDownloadingThis ? (
                    <Loader2 size={17} className="animate-spin" />
                  ) : (
                    <Download size={17} />
                  )}
                  {allVodDownloaded ? "Всё скачано" : isDownloadingThis ? `Остановить (${dlPct ?? 0}%)` : "Скачать офлайн"}
                </span>
              </button>
            )}
            {pl.follow && (
              <button
                className="btn btn-ghost btn-lg btn-pill btn-icon"
                aria-label="Проверить новые серии"
                disabled={!online || refreshing}
                onClick={() => void handleRefreshFollow()}
              >
                <RefreshCw size={17} className={cn(refreshing && "animate-spin")} />
              </button>
            )}
            <button
              className="btn btn-ghost btn-lg btn-pill btn-icon"
              aria-label="Добавить файлы"
              title="Добавить файлы с устройства"
              disabled={importingLocal}
              onClick={() => localRef.current?.click()}
            >
              {importingLocal ? <Loader2 size={17} className="animate-spin" /> : <Upload size={17} />}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-lg btn-pill btn-icon"
              aria-label="Поделиться плейлистом"
              title="Поделиться ссылкой или QR-кодом"
              onClick={() => setQrOpen(true)}
            >
              <QrCode size={18} />
            </button>
            <button className="btn btn-ghost btn-lg btn-pill btn-icon" aria-label="Действия" onClick={() => setActions(true)}>
              <Ellipsis size={19} />
            </button>
          </div>
        </div>
      </section>

      {pl.items.length === 0 ? (
        <EmptyState
          icon={ListX}
          title="Плейлист пуст"
          text="Добавляйте станции, серии и песни из плеера, раздела «Найти», каталога или загрузите свои файлы."
        >
          <button className="btn btn-tint" onClick={() => localRef.current?.click()}>
            <Upload size={17} /> Выбрать файлы с устройства
          </button>
        </EmptyState>
      ) : (
        <>
          {missingLocals.length > 0 && (
            <div className="card rise flex flex-wrap items-center justify-between gap-3 border-warn/40 p-3.5 sm:p-4">
              <div className="min-w-0 flex-1">
                <div className="eyebrow flex items-center gap-1.5 text-warn">
                  <Smartphone size={13} className="shrink-0" /> Добавлено на другом устройстве · {missingLocals.length}
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">
                  Аудиофайлы с устройств не хранятся в облаке, поэтому при воспроизведении плейлиста они автоматически пропускаются без ошибок. Выберите эти файлы с текущего устройства, чтобы они заиграли офлайн и здесь.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-tint btn-sm shrink-0"
                disabled={relinking}
                onClick={() => {
                  if (missingLocals.length === 1) {
                    targetRelinkItemRef.current = missingLocals[0];
                    relinkOneRef.current?.click();
                  } else {
                    relinkManyRef.current?.click();
                  }
                }}
              >
                {relinking ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />}
                {missingLocals.length === 1 ? "Выбрать файл" : `Привязать файлы (${missingLocals.length})`}
              </button>
            </div>
          )}

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SearchInput value={q} onChange={setQ} placeholder="Найти в плейлисте…" className="min-w-full flex-1 sm:min-w-[14rem]" />
              {!reorder && (
                <Select
                  label="Сортировка треков"
                  value={itemSort}
                  onChange={(v) => setItemSort(v as DetailSort)}
                  className="min-w-0 flex-1 sm:w-[11rem] sm:flex-none"
                >
                  <option value="manual">По порядку</option>
                  <option value="title">По названию (А–Я)</option>
                  <option value="duration">По длительности</option>
                  <option value="date">Новые выпуски</option>
                </Select>
              )}
              <Segmented
                value={tracksView}
                onChange={setTracksView}
                ariaLabel="Вид треков"
                className="shrink-0"
                options={[
                  { id: "comfortable", label: "", icon: Rows3, title: "С обложками" },
                  { id: "compact", label: "", icon: List, title: "Компактный список" },
                ]}
              />
              {!reorder && pl.items.length > 1 && (
                <button type="button" className="btn btn-ghost btn-sm shrink-0" onClick={startReorder} title="Изменить порядок треков">
                  <ArrowDown size={15} /> Порядок
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", "Все", pl.items.length],
                  ["offline", "Офлайн", off],
                  ["not_offline", "Не скачаны", pl.items.length - off - missingLocals.length],
                  ["local", "С устройства", pl.items.filter((i) => isLocalItem(i)).length],
                  ["other_device", "На др. устройстве", missingLocals.length],
                  ["stream", "Радиопотоки", pl.items.filter((i) => !isLocalItem(i) && i.kind !== "vod").length],
                ] as [DetailFilter, string, number][]
              )
                .filter(([id, , cnt]) => id === "all" || cnt > 0 || itemFilter === id)
                .map(([id, label, cnt]) => (
                  <Chip key={id} active={itemFilter === id} onClick={() => setItemFilter(id)}>
                    {label} <span className="opacity-60">{cnt}</span>
                  </Chip>
                ))}
            </div>
          </div>

          {items.length === 0 ? (
            <EmptyState icon={SearchX} title="В этом фильтре пусто" text="Сбросьте фильтр треков или поисковую строку.">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setQ("");
                  setItemFilter("all");
                }}
              >
                Показать все треки
              </button>
            </EmptyState>
          ) : (
            <SortableContainer
              ids={visibleItems.map((x) => x.id)}
              disabled={!reorder}
              onReorder={(fromIdx, toIdx) => {
                const moved = visibleItems[fromIdx];
                const target = visibleItems[toIdx];
                if (!moved || !target || moved.id === target.id) return;
                const realFrom = pl.items.findIndex((x) => x.id === moved.id);
                const realTo = pl.items.findIndex((x) => x.id === target.id);
                if (realFrom >= 0 && realTo >= 0) void reorderItem(pl.id, realFrom, realTo);
              }}
            >
            <ul ref={listRef} className="card divide-y divide-line/60 p-1.5">
              {virtual.padTop > 0 && <li aria-hidden data-pad="1" style={{ height: virtual.padTop }} />}
              {visibleItems.map((it, offset) => {
                const n = virtual.padTop === 0 && virtual.padBottom === 0 ? offset : virtual.start + offset;
                const current = it.id === nowItemId;
                const playing = current && !!nowPlaying;
                const itemOffline = playableOffline(it, cachedIds);
                const itemMissingLocal = isMissingLocalItem(it, cachedIds);
                const itemVod = !isLocalItem(it) && it.kind === "vod";
                const itemBytes = offlineSizeByStationId.get(itemStationId(it.id)) ?? 0;
                const fallbackIcon = isLocalItem(it) ? "g:headphones" : isPodcast(pl) ? "g:podcast" : "g:music2";
                return (
                  <PlaylistItemRowWrapper
                    key={it.id}
                    cascadeDelay={cascadeRef.current && n < 12 ? n * 45 : undefined}
                    plId={pl.id}
                    itemId={it.id}
                    n={n}
                    compact={tracksView === "compact"}
                    current={current}
                  >
                    <SortableRow id={it.id} enabled={reorder} className="flex min-w-0 flex-1 items-center gap-3">
                      {(dragHandle) => (
                        <>
                    {dragHandle}
                    <span
                      className={cn(
                        "w-5 shrink-0 text-center text-xs font-semibold text-muted tnum",
                        tracksView === "comfortable" && "hidden sm:block sm:text-sm"
                      )}
                    >
                      {current ? <Eq active={playing} className="text-accent" /> : n + 1}
                    </span>
                    <button
                      type="button"
                      aria-label={`Включить «${it.title}»`}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      onClick={() => {
                        if (itemMissingLocal) {
                          targetRelinkItemRef.current = it;
                          relinkOneRef.current?.click();
                          return;
                        }
                        onPlayItem(pl, it);
                      }}
                    >
                      {tracksView === "comfortable" && (
                        <Cover
                          s={{ name: it.title, logo: it.logo, icon: fallbackIcon }}
                          size={48}
                          radius={24}
                          playing={playing}
                          className={cn(itemMissingLocal && "opacity-60")}
                        />
                      )}
                      <span className="min-w-0 flex-1">
                        <span
                          className={cn(
                            "block truncate font-semibold",
                            tracksView === "compact" ? "text-[0.88rem]" : "text-[0.95rem]",
                            itemMissingLocal && "text-ink/75"
                          )}
                        >
                          {it.title}
                        </span>
                        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
                          {itemMissingLocal && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-warn/15 px-1.5 py-0.5 text-[0.68rem] font-semibold text-warn">
                              <Smartphone size={11} className="shrink-0" /> На другом устройстве · автопропуск
                            </span>
                          )}
                          <span className="truncate">
                            {[
                              it.subtitle,
                              it.date ? new Date(it.date).toLocaleDateString("ru", { day: "numeric", month: "short" }) : "",
                              itemBytes > 0 ? fmtBytes(itemBytes) : "",
                            ]
                              .filter(Boolean)
                              .join(" · ") || (itemMissingLocal ? "" : "—")}
                          </span>
                        </span>
                      </span>
                    </button>
                    {itemOffline && <Download size={14} className="shrink-0 text-ok" aria-label={isLocalItem(it) ? "Файл на устройстве" : "Скачано"} />}
                    <span className={cn("shrink-0 text-right text-xs text-muted tnum", tracksView === "compact" ? "w-11" : "hidden w-14 sm:block")}>
                      {it.duration ? fmtClock(it.duration) : ""}
                    </span>
                    <div className="flex items-center gap-0.5 sm:gap-1">
                      {reorder ? (
                        <>
                          <button
                            className="btn btn-ghost btn-icon sm:btn-sm !h-11 !w-11 sm:!h-8 sm:!w-8"
                            disabled={n === 0}
                            onClick={() => onMoveItem(pl.id, it.id, -1)}
                            aria-label="Выше"
                          >
                            <ArrowUp size={16} />
                          </button>
                          <button
                            className="btn btn-ghost btn-icon sm:btn-sm !h-11 !w-11 sm:!h-8 sm:!w-8"
                            disabled={n === items.length - 1}
                            onClick={() => onMoveItem(pl.id, it.id, 1)}
                            aria-label="Ниже"
                          >
                            <ArrowDown size={16} />
                          </button>
                        </>
                      ) : (
                        <>
                          {itemMissingLocal && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm text-xs"
                              disabled={relinking}
                              title="Выбрать этот аудиофайл с текущего устройства"
                              onClick={() => {
                                targetRelinkItemRef.current = it;
                                relinkOneRef.current?.click();
                              }}
                            >
                              <Link2 size={14} /> <span className="hidden sm:inline">Привязать</span>
                            </button>
                          )}
                          {itemVod && !itemOffline && online && (
                            <button
                              className="grid h-11 w-11 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink sm:h-9 sm:w-9"
                              aria-label="Скачать"
                              onClick={() => void downloadItems(pl.id, [it], it.title)}
                            >
                              <Download size={15} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="grid h-11 w-11 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink sm:h-9 sm:w-9"
                            aria-label={`Действия с «${it.title}»`}
                            title="Действия"
                            onClick={() => setMenuItem(it)}
                          >
                            <Ellipsis size={16} />
                          </button>
                          <button
                            type="button"
                            className="hidden h-9 w-9 place-items-center rounded-full text-muted transition hover:bg-bad/10 hover:text-bad sm:grid"
                            aria-label={`Убрать «${it.title}»`}
                            onClick={() => setConfirmRemove({ itemId: it.id, title: it.title })}
                          >
                            <X size={15} />
                          </button>
                        </>
                      )}
                    </div>
                        </>
                      )}
                    </SortableRow>
                  </PlaylistItemRowWrapper>
                );
              })}
              {virtual.padBottom > 0 && <li aria-hidden data-pad="1" style={{ height: virtual.padBottom }} />}
            </ul>
            </SortableContainer>
          )}
          {reorder && (
            <div className="island sticky bottom-[var(--dock)] z-20 flex items-center justify-between gap-3 p-2 pl-4">
              <span className="text-sm text-muted">Перетаскивайте или двигайте стрелками</span>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setReorder(false)}>
                <Check size={16} /> Готово
              </button>
            </div>
          )}
        </>
      )}

      <Modal open={actions} onClose={() => setActions(false)} size="sm" title="Действия с плейлистом">
        <div className="space-y-1 p-3 pb-6">
          {(
            [
              [
                Pencil,
                "Изменить название и обложку",
                () => {
                  setActions(false);
                  onEdit();
                },
              ],
              [
                Upload,
                "Добавить файлы с устройства",
                () => {
                  setActions(false);
                  localRef.current?.click();
                },
              ],
              [
                ArrowDown,
                reorder ? "Закончить менять порядок" : "Изменить порядок треков",
                () => {
                  if (reorder) setReorder(false);
                  else startReorder();
                  setActions(false);
                },
              ],
              [Headphones, "Удалить загрузки", () => void handleRemoveDownloads()],
              [
                QrCode,
                "Поделиться ссылкой / QR",
                () => {
                  setActions(false);
                  setQrOpen(true);
                },
              ],
              [Music2, "Экспорт в M3U", handleExportM3U],
            ] as const
          ).map(([I, l, run]) => (
            <button
              key={l}
              onClick={run}
              className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left text-[0.95rem] font-semibold transition hover:bg-surface-2 active:scale-[0.98]"
            >
              <I size={19} className="text-muted" /> {l}
            </button>
          ))}
          <button
            onClick={() => {
              setActions(false);
              setConfirm(true);
            }}
            className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left text-[0.95rem] font-semibold text-bad transition hover:bg-bad/10"
          >
            <Trash2 size={19} /> Удалить плейлист
          </button>
        </div>
      </Modal>

      {qrOpen && (
        <Suspense fallback={null}>
          <PlaylistQrModal playlist={pl} onClose={() => setQrOpen(false)} />
        </Suspense>
      )}

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Удалить плейлист?"
        text="Скачанные файлы, которые больше нигде не используются, будут удалены с устройства. Это можно отменить сразу после удаления."
        onConfirm={() => {
          onBack();
          onDelete(pl.id);
        }}
      />

      <Modal open={!!menuItem} onClose={() => setMenuItem(null)} size="sm" title={menuItem?.title ?? "Действия с треком"}>
        {menuItem && (() => {
          const it = menuItem;
          const st = itemToStation({ ...it, logo: it.logo || pl.cover || pl.follow?.art });
          const isCached = playableOffline(it, cachedIds) && !isLocalItem(it);
          const canQueue = !!player.getState().station && !isMissingLocalItem(it, cachedIds);
          const close = () => setMenuItem(null);
          return (
            <div className="space-y-1 p-3 pb-6">
              {canQueue && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      if (player.enqueue(st, true)) toast(`«${it.title}» играет следующим`, "ok");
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
                      if (player.enqueue(st, false)) toast(`«${it.title}» в конце очереди`, "ok");
                    }}
                    className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-medium transition hover:bg-surface-2"
                  >
                    <ListPlus size={18} className="text-muted" />
                    <span>В конец очереди</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  close();
                  openPicker({ items: [it], suggest: pl.name, cover: it.logo || pl.cover });
                }}
                className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-medium transition hover:bg-surface-2"
              >
                <ListPlus size={18} className="text-muted" />
                <span>Добавить в другой плейлист</span>
              </button>
              {isCached && (
                <button
                  type="button"
                  onClick={async () => {
                    close();
                    const n = await removeOffline([it], pl.id);
                    toast(n > 0 ? "Удалено из кэша устройства" : "Файл используется в другом плейлисте", "info");
                  }}
                  className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-medium transition hover:bg-surface-2"
                >
                  <Headphones size={18} className="text-muted" />
                  <span>Удалить из кэша</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  close();
                  setConfirmRemove({ itemId: it.id, title: it.title });
                }}
                className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-3 text-left text-[0.94rem] font-medium text-bad transition hover:bg-bad/10"
              >
                <Trash2 size={18} />
                <span>Убрать из плейлиста</span>
              </button>
            </div>
          );
        })()}
      </Modal>

      <ConfirmDialog
        open={!!confirmRemove}
        onClose={() => setConfirmRemove(null)}
        title="Убрать трек из плейлиста?"
        text={confirmRemove ? `«${confirmRemove.title}» будет убран из «${pl.name}». Скачанный файл останется в памяти устройства.` : ""}
        confirm="Убрать"
        onConfirm={() => {
          if (confirmRemove) onRemoveItem(pl.id, confirmRemove.itemId);
          setConfirmRemove(null);
        }}
      />
    </div>
  );
}

function PlaylistItemRowWrapper({
  plId,
  itemId,
  n,
  compact,
  current,
  cascadeDelay,
  children,
}: {
  plId: string;
  itemId: string;
  n: number;
  compact: boolean;
  current: boolean;
  /** Каскад появления при открытии плейлиста (мс); undefined — строка доехала скроллом и появляется мгновенно. */
  cascadeDelay?: number;
  children: React.ReactNode;
}) {
  const del = useDeleteMotion(playlistItemDeleteKey(plId, itemId));
  return (
    <li
      data-deleting={del.deleting || undefined}
      className={cn(
        "del-row row-hover group flex items-center gap-2.5 rounded-2xl px-2.5 rise sm:gap-3",
        cascadeDelay === undefined && "rise-soft",
        compact ? "py-1.5" : "py-2",
        current && "bg-tint-soft"
      )}
      style={{
        ["--i" as string]: Math.min(n, 12),
        ...(cascadeDelay !== undefined ? { animationDelay: `${cascadeDelay}ms` } : undefined),
        ...(del.deleting ? { ["--del-delay" as string]: `${del.delayMs}ms` } : undefined),
      }}
    >
      {children}
    </li>
  );
}
