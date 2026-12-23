import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCollapseOnScroll } from "../../lib/hooks";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  Clock,
  Compass,
  Database,
  Disc3,
  Download,
  Ellipsis,
  Filter,
  FolderPlus,
  Grid3x3,
  HardDrive,
  Headphones,
  ImagePlus,
  LayoutGrid,
  Link2,
  List,
  ListMusic,
  ListX,
  Loader2,
  ExternalLink,
  Mic2,
  Music2,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Rows3,
  SearchX,
  Shuffle,
  Smartphone,
  Trash2,
  Upload,
  WifiOff,
  X,
} from "lucide-react";
import { cn } from "../../utils/cn";
import type { ViewProps } from "../contracts";
import type { OfflineItem, Playlist, PlaylistItem } from "../types";
import { dropStep, pushStep, useOverlayStep } from "../../lib/appHistory";
import {
  animateDelete,
  offlineTrackDeleteKey,
  playlistItemDeleteKey,
  useDeleteMotion,
} from "../../lib/deleteMotion";
import { imageFileToDataUrl } from "../../lib/images";
import { addLocalFiles, relinkLocalFile, relinkLocalFilesBatch } from "../../lib/localFiles";
import { download as downloadFile } from "../../lib/m3u";
import { removeVod, storageEstimate } from "../../lib/offline";
import { offlineLibrary, normalizeMusicSearch, type OfflineTrack } from "../../lib/offlineLibrary";
import { player } from "../../lib/player";
import {
  addItems,
  cancelDownloads,
  createPlaylist,
  downloadable,
  downloadItems,
  exportPlaylistM3U,
  isLocalItem,
  isMissingLocalItem,
  itemStationId,
  loadProgress,
  playableOffline,
  playlistSeconds,
  refreshFollow,
  removeOffline,
  useDownloads,
} from "../../lib/playlists";
import { Cover } from "../ui/Cover";
import { ConfirmDialog, Modal, toast } from "../ui/Modal";
import { PlCover, PlaylistCard, PlaylistCompactCard, PlaylistRow, isPodcast, missingLocalCount, offlineCount } from "../ui/Playlist";
import { Chip, EmptyState, Eq, Field, PageHeader, SearchInput, Segmented, Select } from "../ui/primitives";
import { useVirtualWindow } from "../ui/virtualWindow";
import { fmtBytes, fmtClock, fmtDuration, hueOf, plural } from "../util";

import { safeStorage } from "../../lib/safeStorage";
type PlaylistsViewMode = "grid" | "compact" | "list";
type TracksViewMode = "comfortable" | "compact";
type PlaylistsSection = "playlists" | "offline";

const PLAYLISTS_VIEW_KEY = "pr.playlistsView";
const TRACKS_VIEW_KEY = "pr.playlistTracksView";

const readSaved = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  try {
    const v = safeStorage.getItem(key) as T | null;
    if (v && allowed.includes(v)) return v;
  } catch {
    /* ignore */
  }
  return fallback;
};

export interface PlaylistsProps extends ViewProps {
  playlists: Playlist[];
  offlineItems?: OfflineItem[];
  /** сейчас играющий трек плейлиста */
  nowItemId?: string | null;
  onPlayItem: (pl: Playlist, item?: PlaylistItem, shuffle?: boolean) => void;
  onSave: (draft: { id?: string; name: string; desc: string; cover?: string | null }) => void;
  onDelete: (id: string) => void;
  onRemoveItem: (plId: string, itemId: string) => void;
  onMoveItem: (plId: string, itemId: string, dir: -1 | 1) => void;
  initialOpenId?: string | null;
  onOpenChange?: (id: string | null) => void;
}

type TypeFilter = "all" | "music" | "podcast" | "radio" | "local" | "follow";
type OfflineReadiness = "any" | "has_offline" | "full_offline" | "pending_dl" | "other_device" | "empty";
type LengthFilter = "any" | "short" | "medium" | "long";
type PlaylistSort = "updated" | "name" | "tracks" | "duration" | "offline" | "created";

const hasLocalItems = (pl: Playlist) => pl.items.some((i) => isLocalItem(i));
const hasRadioStreams = (pl: Playlist) => pl.items.some((i) => !isLocalItem(i) && i.kind !== "vod");

function matchPlaylistType(pl: Playlist, f: TypeFilter): boolean {
  if (f === "all") return true;
  if (f === "music") return !isPodcast(pl) && (pl.items.length === 0 || pl.items.some((i) => i.kind === "vod" || isLocalItem(i)));
  if (f === "podcast") return isPodcast(pl);
  if (f === "radio") return hasRadioStreams(pl);
  if (f === "local") return hasLocalItems(pl);
  if (f === "follow") return !!pl.follow;
  return true;
}

function matchOfflineReadiness(pl: Playlist, r: OfflineReadiness, cachedIds: Set<string>): boolean {
  if (r === "any") return true;
  const off = offlineCount(pl, cachedIds);
  if (r === "has_offline") return off > 0;
  if (r === "full_offline") return pl.items.length > 0 && off === pl.items.length;
  if (r === "pending_dl") return downloadable(pl.items, cachedIds).length > 0;
  if (r === "other_device") return missingLocalCount(pl, cachedIds) > 0;
  if (r === "empty") return pl.items.length === 0;
  return true;
}

function matchLength(pl: Playlist, l: LengthFilter): boolean {
  if (l === "any") return true;
  const sec = playlistSeconds(pl);
  if (l === "short") return sec > 0 && sec < 30 * 60;
  if (l === "medium") return sec >= 30 * 60 && sec <= 120 * 60;
  if (l === "long") return sec > 120 * 60;
  return true;
}

export function Playlists(p: PlaylistsProps) {
  const { playlists, stations, offlineItems = [], go, nowId, nowItemId, nowPlaying, cachedIds } = p;
  const [section, setSection] = useState<PlaylistsSection>("playlists");
  const [openId, setOpenIdState] = useState<string | null>(p.initialOpenId ?? null);

  // Фильтры и сортировка плейлистов
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [readiness, setReadiness] = useState<OfflineReadiness>("any");
  const [lengthFilter, setLengthFilter] = useState<LengthFilter>("any");
  const [sort, setSort] = useState<PlaylistSort>("updated");
  const [filtersOpen, setFiltersOpen] = useState(false);
  useCollapseOnScroll(filtersOpen, () => setFiltersOpen(false));

  const [view, setViewState] = useState<PlaylistsViewMode>(() =>
    readSaved(PLAYLISTS_VIEW_KEY, ["grid", "compact", "list"] as const, "grid")
  );
  const setView = (next: PlaylistsViewMode) => {
    setViewState(next);
    try {
      safeStorage.setItem(PLAYLISTS_VIEW_KEY, next);
    } catch {
      /* ignore */
    }
  };
  const [editor, setEditor] = useState<{ id?: string; name: string; desc: string; cover?: string | null } | null>(null);
  const [importingLocal, setImportingLocal] = useState(false);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (p.initialOpenId !== undefined) {
      setOpenIdState(p.initialOpenId);
      if (p.initialOpenId) setSection("playlists");
    }
  }, [p.initialOpenId]);

  const setOpenId = (id: string | null) => {
    setOpenIdState(id);
    p.onOpenChange?.(id);
    // аудит v2 F-08: детальный экран открывается с унаследованной прокруткой — поднимаем наверх
    if (id) document.querySelector("main")?.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  };

  const open = playlists.find((x) => x.id === openId) ?? null;
  useOverlayStep(!!open, () => setOpenId(null));

  const setSectionRef = useRef(setSection);
  setSectionRef.current = setSection;

  useEffect(() => {
    if (section !== "offline") return;
    document.querySelector("main")?.scrollTo({ top: 0, behavior: "instant" });
    const stepId = pushStep(() => setSectionRef.current("playlists"));
    return () => dropStep(stepId);
  }, [section]);

  const offlineTracks = useMemo(
    () => offlineLibrary(stations, playlists, offlineItems),
    [stations, playlists, offlineItems]
  );

  const offlineSizeByStationId = useMemo(
    () => new Map(offlineItems.map((o) => [o.stationId, o.size])),
    [offlineItems]
  );

  const totalOfflineBytes = useMemo(
    () => offlineItems.reduce((sum, item) => sum + (item.size || 0), 0),
    [offlineItems]
  );

  const activeFilterCount =
    (typeFilter !== "all" ? 1 : 0) + (readiness !== "any" ? 1 : 0) + (lengthFilter !== "any" ? 1 : 0);

  const resetFilters = () => {
    setQ("");
    setTypeFilter("all");
    setReadiness("any");
    setLengthFilter("any");
  };

  const typeCounts = useMemo(
    () => ({
      all: playlists.length,
      music: playlists.filter((pl) => matchPlaylistType(pl, "music")).length,
      podcast: playlists.filter((pl) => matchPlaylistType(pl, "podcast")).length,
      radio: playlists.filter((pl) => matchPlaylistType(pl, "radio")).length,
      local: playlists.filter((pl) => matchPlaylistType(pl, "local")).length,
      follow: playlists.filter((pl) => matchPlaylistType(pl, "follow")).length,
    }),
    [playlists]
  );

  const readinessCounts = useMemo(
    () => ({
      any: playlists.length,
      has_offline: playlists.filter((pl) => matchOfflineReadiness(pl, "has_offline", cachedIds)).length,
      full_offline: playlists.filter((pl) => matchOfflineReadiness(pl, "full_offline", cachedIds)).length,
      pending_dl: playlists.filter((pl) => matchOfflineReadiness(pl, "pending_dl", cachedIds)).length,
      other_device: playlists.filter((pl) => matchOfflineReadiness(pl, "other_device", cachedIds)).length,
      empty: playlists.filter((pl) => matchOfflineReadiness(pl, "empty", cachedIds)).length,
    }),
    [playlists, cachedIds]
  );

  const visible = useMemo(() => {
    const needle = normalizeMusicSearch(q);
    const words = needle.split(" ").filter(Boolean);
    const filtered = playlists.filter((pl) => {
      if (!matchPlaylistType(pl, typeFilter)) return false;
      if (!matchOfflineReadiness(pl, readiness, cachedIds)) return false;
      if (!matchLength(pl, lengthFilter)) return false;
      if (!words.length) return true;
      const hay = normalizeMusicSearch(
        [
          pl.name,
          pl.desc,
          pl.follow?.name ?? "",
          pl.follow?.artist ?? "",
          ...pl.items.map((it) => `${it.title} ${it.subtitle ?? ""} ${it.album ?? ""}`),
        ].join(" ")
      );
      return words.every((w) => hay.includes(w));
    });

    return [...filtered].sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name, "ru");
      if (sort === "tracks") return b.items.length - a.items.length || b.updatedAt - a.updatedAt;
      if (sort === "duration") return playlistSeconds(b) - playlistSeconds(a) || b.items.length - a.items.length;
      if (sort === "offline") return offlineCount(b, cachedIds) - offlineCount(a, cachedIds) || b.updatedAt - a.updatedAt;
      if (sort === "created") return b.createdAt - a.createdAt;
      return b.updatedAt - a.updatedAt;
    });
  }, [playlists, cachedIds, q, typeFilter, readiness, lengthFilter, sort]);

  const handleLocalAudioPick = async (files: FileList | null, targetPlaylistId?: string) => {
    if (!files || files.length === 0) return;
    setImportingLocal(true);
    try {
      const { items, skipped } = await addLocalFiles(Array.from(files));
      if (!items.length) return;
      if (targetPlaylistId) {
        const added = await addItems(targetPlaylistId, items);
        toast(`Добавлено файлов: ${added}${skipped ? ` (пропущено: ${skipped})` : ""}`, "ok");
      } else {
        const existing = playlists.find((x) => x.name === "Свои песни" && !x.follow);
        if (existing) {
          const added = await addItems(existing.id, items);
          if (section === "playlists") setOpenId(existing.id);
          toast(`Добавлено в «Свои песни»: ${added}`, "ok");
        } else {
          const created = await createPlaylist("Свои песни", items, { desc: "Аудиофайлы с этого устройства" });
          if (section === "playlists") setOpenId(created.id);
          toast(`Создан плейлист «Свои песни» (${items.length})`, "ok");
        }
      }
    } finally {
      setImportingLocal(false);
    }
  };

  const handleCoverPick = async (file: File | undefined) => {
    if (!file || !editor) return;
    try {
      const dataUrl = await imageFileToDataUrl(file);
      setEditor((cur) => (cur ? { ...cur, cover: dataUrl } : cur));
      toast("Обложка загружена", "ok");
    } catch (e) {
      toast((e as Error).message || "Не удалось прочитать изображение", "error");
    }
  };

  const fileInput = (
    <input
      ref={audioInputRef}
      type="file"
      accept="audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.flac,.wav,.weba"
      multiple
      className="hidden"
      onChange={(e) => {
        void handleLocalAudioPick(e.target.files);
        e.currentTarget.value = "";
      }}
    />
  );

  const editorModal = (
    <Modal
      open={!!editor}
      onClose={() => setEditor(null)}
      size="md"
      title={editor?.id ? "Изменить плейлист" : "Новый плейлист"}
      footer={
        <div className="flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setEditor(null)}>
            Отмена
          </button>
          <button
            className="btn btn-tint"
            disabled={!editor?.name.trim()}
            onClick={() => {
              p.onSave(editor!);
              setEditor(null);
            }}
          >
            {editor?.id ? "Сохранить" : "Создать"}
          </button>
        </div>
      }
    >
      {editor && (
        <div className="space-y-5 px-5 pb-6 md:px-6">
          <input
            ref={coverInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              void handleCoverPick(e.target.files?.[0]);
              e.currentTarget.value = "";
            }}
          />
          <div>
            <span className="eyebrow mb-2 block">Обложка</span>
            <div className="flex items-center gap-4">
              <PlCover
                pl={{
                  name: editor.name || "Плейлист",
                  cover: editor.cover === null ? undefined : editor.cover,
                  items: playlists.find((x) => x.id === editor.id)?.items ?? [],
                }}
                size={96}
              />
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => coverInputRef.current?.click()}>
                    <ImagePlus size={16} /> Выбрать фото
                  </button>
                  {editor.cover && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditor({ ...editor, cover: null })}>
                      Сбросить
                    </button>
                  )}
                </div>
                <p className="max-w-[16rem] text-xs leading-relaxed text-muted">
                  Фото обрезается и сохраняется внутри плейлиста. Без него обложка собирается из логотипов.
                </p>
              </div>
            </div>
          </div>
          <Field label="Название">
            <input
              className="input"
              value={editor.name}
              onChange={(e) => setEditor({ ...editor, name: e.target.value })}
              placeholder="Например, «Дорога» или «Хиты шансона»"
            />
          </Field>
          <Field label="Описание">
            <textarea
              className="input"
              value={editor.desc}
              onChange={(e) => setEditor({ ...editor, desc: e.target.value })}
              placeholder="Необязательно"
            />
          </Field>
        </div>
      )}
    </Modal>
  );

  if (open && section === "playlists") {
    return (
      <>
        <PlaylistDetail
          {...p}
          pl={open}
          offlineSizeByStationId={offlineSizeByStationId}
          onBack={() => setOpenId(null)}
          onOpenOfflineHub={() => {
            setOpenId(null);
            setSection("offline");
          }}
          onEdit={() => setEditor({ id: open.id, name: open.name, desc: open.desc, cover: open.cover })}
          onAddLocalFiles={(files) => handleLocalAudioPick(files, open.id)}
          importingLocal={importingLocal}
          nowItemId={nowItemId}
        />
        {editorModal}
      </>
    );
  }

  return (
    <div className="space-y-6">
      {fileInput}

      <PageHeader
        eyebrow={section === "offline" ? "На этом устройстве" : "Музыка, подкасты, свои файлы"}
        title={section === "offline" ? "Музыка офлайн" : "Плейлисты"}
        subtitle={
          section === "offline"
            ? `${offlineTracks.length} ${plural(offlineTracks.length, "трек", "трека", "треков")} · ${fmtBytes(totalOfflineBytes)}`
            : `Подкасты, песни и свои файлы. ${playlists.length} ${plural(playlists.length, "плейлист", "плейлиста", "плейлистов")}`
        }
        actions={
          <>
            <Segmented
              className="max-sm:w-full"
              value={section}
              onChange={setSection}
              ariaLabel="Раздел плейлистов"
              options={[
                { id: "playlists", label: `Плейлисты (${playlists.length})` },
                { id: "offline", label: `Музыка офлайн (${offlineTracks.length})` },
              ]}
            />
            {section === "playlists" && (
              <>
                <button className="btn btn-ghost btn-sm" disabled={importingLocal} onClick={() => audioInputRef.current?.click()} aria-label="Добавить свои файлы">
                  {importingLocal ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
                  Свои файлы
                </button>
                <button className="btn btn-tint btn-sm" onClick={() => setEditor({ name: "", desc: "" })}>
                  <Plus size={17} strokeWidth={2.4} /> Новый
                </button>
              </>
            )}
          </>
        }
      />

      {section === "offline" ? (
        <OfflineHub
          playlists={playlists}
          offlineTracks={offlineTracks}
          offlineItems={offlineItems}
          offlineSizeByStationId={offlineSizeByStationId}
          cachedIds={cachedIds}
          online={p.online}
          nowId={nowId ?? null}
          nowPlaying={!!nowPlaying}
          importingLocal={importingLocal}
          onPickLocal={() => audioInputRef.current?.click()}
          onOpenPlaylist={(plId) => {
            setSection("playlists");
            setOpenId(plId);
          }}
          onPlayPlaylist={(pl) => p.onPlayItem(pl)}
          onGoDiscover={() => go("discover")}
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => audioInputRef.current?.click()}
              className="card card-hover rise flex items-center gap-3.5 p-3.5 text-left sm:block md:p-4"
              style={{ ["--i" as string]: 0 }}
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-tint text-tint-ink">
                <Upload size={19} />
              </span>
              <span className="min-w-0 flex-1 sm:mt-2.5 sm:block">
                <span className="block text-sm font-bold">Свои песни</span>
                <span className="mt-0.5 block text-xs leading-snug text-muted">
                  Файлы с устройства — сразу доступны офлайн
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSection("offline")}
              className="card card-hover rise flex items-center gap-3.5 border-tint/40 p-3.5 text-left sm:block md:p-4"
              style={{ ["--i" as string]: 1 }}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-tint text-tint-ink">
                  <Disc3 size={19} />
                </span>
                {offlineTracks.length > 0 && (
                  <span className="hidden rounded-full bg-ok/15 px-2.5 py-0.5 text-[0.7rem] font-bold text-ok sm:inline-flex">
                    {fmtBytes(totalOfflineBytes)}
                  </span>
                )}
              </span>
              <span className="min-w-0 flex-1 sm:mt-2.5 sm:block">
                <span className="block text-sm font-bold">Музыка офлайн</span>
                <span className="mt-0.5 block text-xs leading-snug text-muted">
                  {offlineTracks.length > 0
                    ? `${offlineTracks.length} ${plural(offlineTracks.length, "файл", "файла", "файлов")} · статистика, память и управление`
                    : "Все скачанные треки, статистика памяти и офлайн-готовность"}
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => go("discover")}
              className="card card-hover rise flex items-center gap-3.5 p-3.5 text-left sm:block md:p-4"
              style={{ ["--i" as string]: 2 }}
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink">
                <Mic2 size={19} />
              </span>
              <span className="min-w-0 flex-1 sm:mt-2.5 sm:block">
                <span className="block text-sm font-bold">Подкасты и коллекции</span>
                <span className="mt-0.5 block text-xs leading-snug text-muted">
                  Найти новые шоу и альбомы в разделе «Найти»
                </span>
              </span>
            </button>
          </div>

          {playlists.length > 0 && (
            <div className="sticky-bar space-y-2.5">
              {/* Главная строка управления: поиск + фильтры + сортировка + вид (аудит v2 F-07: один ряд) */}
              <div className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar [&>*]:shrink-0">
                <SearchInput
                  className="min-w-full flex-1 sm:min-w-[14rem]"
                  value={q}
                  onChange={setQ}
                  placeholder="Найти плейлист…"
                />
                <button
                  type="button"
                  className={cn("btn btn-ghost shrink-0 px-3", (filtersOpen || activeFilterCount > 0) && "!border-ink")}
                  onClick={() => setFiltersOpen(!filtersOpen)}
                  aria-expanded={filtersOpen}
                >
                  <Filter size={16} />
                  <span>Фильтры</span>
                  {activeFilterCount > 0 && (
                    <span className="grid h-5 min-w-5 place-items-center rounded-full bg-tint px-1 text-[0.7rem] font-bold text-tint-ink">
                      {activeFilterCount}
                    </span>
                  )}
                </button>
                <Select
                  label="Сортировка плейлистов"
                  value={sort}
                  onChange={(v) => setSort(v as PlaylistSort)}
                  className="min-w-[8.5rem] flex-1 sm:w-[11.5rem] sm:flex-none"
                >
                  <option value="updated">Недавние</option>
                  <option value="name">По названию (А–Я)</option>
                  <option value="tracks">Больше треков</option>
                  <option value="duration">По длительности</option>
                  <option value="offline">Больше офлайн</option>
                  <option value="created">Сначала новые</option>
                </Select>
                <Segmented
                  value={view}
                  onChange={setView}
                  ariaLabel="Вид плейлистов"
                  className="shrink-0"
                  options={[
                    { id: "grid", label: "", icon: LayoutGrid, title: "Крупная плитка" },
                    { id: "compact", label: "", icon: Grid3x3, title: "Компактно" },
                    { id: "list", label: "", icon: List, title: "Список" },
                  ]}
                />
              </div>

              {/* Быстрые чипы категорий — аккуратно переносятся, без обрезки */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ["all", "Все", typeCounts.all],
                    ["music", "Музыка", typeCounts.music],
                    ["podcast", "Подкасты", typeCounts.podcast],
                    ["local", "Свои файлы", typeCounts.local],
                    ["radio", "Радиопотоки", typeCounts.radio],
                    ["follow", "Подписки RSS", typeCounts.follow],
                  ] as [TypeFilter, string, number][]
                )
                  .filter(([id, , cnt]) => id === "all" || id === "music" || id === "podcast" || cnt > 0 || typeFilter === id)
                  .map(([id, label, cnt]) => (
                    <Chip key={id} active={typeFilter === id} onClick={() => setTypeFilter(typeFilter === id && id !== "all" ? "all" : id)}>
                      {label} <span className="opacity-60">{cnt}</span>
                    </Chip>
                  ))}

                <Chip
                  tint
                  active={readiness === "has_offline"}
                  onClick={() => setReadiness(readiness === "has_offline" ? "any" : "has_offline")}
                >
                  Есть офлайн <span className="opacity-60">{readinessCounts.has_offline}</span>
                </Chip>

                {(activeFilterCount > 0 || q.trim().length > 0) && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="ml-1 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-muted transition hover:bg-surface-2 hover:text-ink"
                  >
                    <X size={13} /> Сбросить
                  </button>
                )}
              </div>

              {/* Раскрывающаяся панель детальных фильтров */}
              <div
                className="grid transition-[grid-template-rows,opacity] duration-500"
                style={{
                  gridTemplateRows: filtersOpen ? "1fr" : "0fr",
                  opacity: filtersOpen ? 1 : 0,
                  transitionTimingFunction: "var(--ease)",
                }}
              >
                <div className="overflow-hidden">
                  <div className="card space-y-3.5 p-4">
                    <div className="grid gap-3.5 md:grid-cols-3">
                      <div>
                        <div className="eyebrow mb-2">Тип контента</div>
                        <div className="flex flex-wrap gap-1.5">
                          {(
                            [
                              ["all", "Все", typeCounts.all],
                              ["music", "Музыка", typeCounts.music],
                              ["podcast", "Подкасты", typeCounts.podcast],
                              ["local", "Файлы с устройства", typeCounts.local],
                              ["radio", "Радиоэфиры", typeCounts.radio],
                              ["follow", "Автоподписки", typeCounts.follow],
                            ] as [TypeFilter, string, number][]
                          ).map(([id, label, cnt]) => (
                            <Chip key={id} active={typeFilter === id} onClick={() => setTypeFilter(id)}>
                              {label} <span className="opacity-60">{cnt}</span>
                            </Chip>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="eyebrow mb-2">Доступность без сети</div>
                        <div className="flex flex-wrap gap-1.5">
                          {(
                            [
                              ["any", "Любая", readinessCounts.any],
                              ["has_offline", "Есть скачанные", readinessCounts.has_offline],
                              ["full_offline", "100% офлайн", readinessCounts.full_offline],
                              ["pending_dl", "Можно докачать", readinessCounts.pending_dl],
                              ...(readinessCounts.other_device > 0 || readiness === "other_device"
                                ? ([["other_device", "На др. устройстве", readinessCounts.other_device]] as [
                                    OfflineReadiness,
                                    string,
                                    number,
                                  ][])
                                : []),
                              ["empty", "Пустые", readinessCounts.empty],
                            ] as [OfflineReadiness, string, number][]
                          ).map(([id, label, cnt]) => (
                            <Chip key={id} tint={id !== "any"} active={readiness === id} onClick={() => setReadiness(id)}>
                              {label} <span className="opacity-60">{cnt}</span>
                            </Chip>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="eyebrow mb-2">Длительность плейлиста</div>
                        <div className="flex flex-wrap gap-1.5">
                          {(
                            [
                              ["any", "Любая длина"],
                              ["short", "До 30 мин"],
                              ["medium", "30–120 мин"],
                              ["long", "2+ часа"],
                            ] as [LengthFilter, string][]
                          ).map(([id, label]) => (
                            <Chip key={id} active={lengthFilter === id} onClick={() => setLengthFilter(id)}>
                              {label}
                            </Chip>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2.5 text-xs text-muted">
                      <span>
                        Показано {visible.length} из {playlists.length} {plural(playlists.length, "плейлиста", "плейлистов", "плейлистов")}
                      </span>
                      {activeFilterCount > 0 && (
                        <button type="button" className="font-semibold text-ink hover:underline" onClick={resetFilters}>
                          Сбросить все фильтры
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {playlists.length === 0 ? (
            <EmptyState
              icon={ListMusic}
              title="Здесь будут ваши плейлисты"
              text="Соберите серии любимых подкастов, подпишитесь на шоу или добавьте свои песни — всё это играет и без интернета."
            >
              <button className="btn btn-tint" onClick={() => setEditor({ name: "", desc: "" })}>
                <FolderPlus size={17} /> Создать плейлист
              </button>
            </EmptyState>
          ) : visible.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title="По выбранным фильтрам ничего не найдено"
              text="Попробуйте изменить запрос или сбросить фильтры типа, длительности и офлайн-статуса."
            >
              <button className="btn btn-ghost" onClick={resetFilters}>
                Сбросить фильтры
              </button>
            </EmptyState>
          ) : view === "grid" ? (
            <div className="grid grid-cols-2 gap-x-3.5 gap-y-6 sm:grid-cols-3 md:gap-x-5 lg:grid-cols-4">
              {visible.map((pl, i) => (
                <PlaylistCard
                  key={pl.id}
                  pl={pl}
                  i={i}
                  cachedIds={cachedIds}
                  playing={!!nowPlaying && pl.items.some((it) => it.id === nowItemId)}
                  onOpen={() => setOpenId(pl.id)}
                  onPlay={() => p.onPlayItem(pl)}
                />
              ))}
              <button
                onClick={() => setEditor({ name: "", desc: "" })}
                className="rise grid aspect-square place-items-center rounded-[calc(24%*var(--rs))] border-2 border-dashed border-line text-muted transition hover:border-ink hover:text-ink"
                style={{ ["--i" as string]: visible.length }}
              >
                <span className="flex flex-col items-center gap-2 text-sm font-semibold">
                  <Plus size={26} /> Новый плейлист
                </span>
              </button>
            </div>
          ) : view === "compact" ? (
            <div className="grid grid-cols-3 gap-x-2.5 gap-y-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
              {visible.map((pl, i) => (
                <PlaylistCompactCard
                  key={pl.id}
                  pl={pl}
                  i={i}
                  cachedIds={cachedIds}
                  playing={!!nowPlaying && pl.items.some((it) => it.id === nowItemId)}
                  onOpen={() => setOpenId(pl.id)}
                  onPlay={() => p.onPlayItem(pl)}
                />
              ))}
              <button
                onClick={() => setEditor({ name: "", desc: "" })}
                className="rise grid aspect-square place-items-center rounded-[calc(24%*var(--rs))] border-2 border-dashed border-line text-muted transition hover:border-ink hover:text-ink"
                style={{ ["--i" as string]: visible.length }}
              >
                <span className="flex flex-col items-center gap-1 text-xs font-semibold">
                  <Plus size={20} /> Новый
                </span>
              </button>
            </div>
          ) : (
            <div className="card divide-y divide-line/60 p-1.5">
              {visible.map((pl, i) => (
                <PlaylistRow
                  key={pl.id}
                  pl={pl}
                  i={i}
                  cachedIds={cachedIds}
                  playing={!!nowPlaying && pl.items.some((it) => it.id === nowItemId)}
                  onOpen={() => setOpenId(pl.id)}
                  onPlay={() => p.onPlayItem(pl)}
                />
              ))}
              <button
                onClick={() => setEditor({ name: "", desc: "" })}
                className="row-hover flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left text-sm font-semibold text-muted transition hover:text-ink"
              >
                <span className="grid h-[50px] w-[50px] shrink-0 place-items-center rounded-[calc(24%*var(--rs))] border-2 border-dashed border-line">
                  <Plus size={20} />
                </span>
                Создать новый плейлист
              </button>
            </div>
          )}
        </>
      )}
      {editorModal}
    </div>
  );
}

/* =========================== ВКЛАДКА «МУЗЫКА ОФЛАЙН» =========================== */

type OfflineSourceChip = "all" | "downloaded" | "local" | "music" | "podcast";
type OfflineTrackSort = "recent" | "size" | "duration" | "title" | "artist";

function OfflineHub({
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

  const totalBytes = useMemo(() => offlineItems.reduce((a, x) => a + (x.size || 0), 0), [offlineItems]);
  const totalDuration = useMemo(() => offlineTracks.reduce((a, x) => a + (x.duration ?? 0), 0), [offlineTracks]);
  const localCount = useMemo(() => offlineTracks.filter((x) => x.local).length, [offlineTracks]);
  const downloadedCount = offlineTracks.length - localCount;
  const localBytes = useMemo(() => offlineTracks.filter((x) => x.local).reduce((a, x) => a + x.size, 0), [offlineTracks]);
  const downloadedBytes = Math.max(0, totalBytes - localBytes);
  const largestTrack = useMemo(
    () => (offlineTracks.length ? [...offlineTracks].sort((a, b) => b.size - a.size)[0] : null),
    [offlineTracks]
  );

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

  const isPodcastTrack = useCallback(
    (t: OfflineTrack) => {
      if (t.playlists.some((ref) => {
        const found = playlists.find((pl) => pl.id === ref.id);
        return found ? isPodcast(found) : false;
      })) {
        return true;
      }
      return /подкаст|podcast|выпуск|серия/i.test(`${t.station.genre} ${t.album}`);
    },
    [playlists]
  );

  const filteredTracks = useMemo(() => {
    const needle = normalizeMusicSearch(q);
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
  }, [offlineTracks, q, sourceFilter, playlistFilter, sort, isPodcastTrack]);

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

  const handleClearAllDownloads = async () => {
    const targets = offlineTracks.filter((t) => !t.local);
    if (!targets.length) {
      toast("Сетевых загрузок в кэше нет", "info");
      return;
    }
    let freed = 0;
    for (const t of targets) {
      await removeVod({ id: t.station.id, url: t.station.url });
      freed += t.size;
    }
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
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold tracking-tight">Треки</h2>
            <span className="text-xs font-semibold text-muted tnum">
              {filteredTracks.length !== offlineTracks.length
                ? `Показано ${filteredTracks.length} из ${offlineTracks.length}`
                : totalDuration > 0 ? fmtDuration(totalDuration, true) : null}
            </span>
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

                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ["all", "Все", offlineTracks.length],
                      ["downloaded", "Из интернета", downloadedCount],
                      ["local", "С устройства", localCount],
                      ["music", "Музыка", offlineTracks.filter((t) => !isPodcastTrack(t)).length],
                      ["podcast", "Подкасты", offlineTracks.filter((t) => isPodcastTrack(t)).length],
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
                      className="ml-1 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-muted transition hover:bg-surface-2 hover:text-ink"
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
              <ul className="card divide-y divide-line/60 p-1.5">
                {filteredTracks.map((t, idx) => (
                  <OfflineTrackRowItem
                    key={t.station.id}
                    t={t}
                    idx={idx}
                    current={nowId === t.station.id}
                    playing={nowId === t.station.id && nowPlaying}
                    isPodcast={isPodcastTrack(t)}
                    onPlay={() => void playOfflineQueue(t, false)}
                    onOpenPlaylist={onOpenPlaylist}
                    onRemove={() => void handleRemoveSingleCached(t)}
                  />
                ))}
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
  onPlay,
  onOpenPlaylist,
  onRemove,
}: {
  t: OfflineTrack;
  idx: number;
  current: boolean;
  playing: boolean;
  isPodcast: boolean;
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
        current && "bg-tint-soft"
      )}
      style={{
        ["--i" as string]: Math.min(idx, 12),
        ...(del.deleting ? { ["--del-delay" as string]: `${del.delayMs}ms` } : undefined),
      }}
    >
      <span className="hidden w-5 shrink-0 text-center text-xs font-semibold text-muted tnum sm:block">
        {current ? <Eq active={playing} className="text-accent" /> : idx + 1}
      </span>

      <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={onPlay}>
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

/* =========================== ДЕТАЛЬНАЯ СТРАНИЦА ПЛЕЙЛИСТА =========================== */

type DetailFilter = "all" | "offline" | "not_offline" | "local" | "other_device" | "stream";
type DetailSort = "manual" | "title" | "duration" | "date";

/**
 * Виртуальное окно для длинных списков: рендерим только видимые строки (+overscan),
 * остальная высота — распорки. Порог 60 треков: короткие списки живут как раньше
 * (проще DOM, стабильные якоря), длинные (600+) больше не монтируются целиком.
 */
function PlaylistDetail({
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
  const [itemFilter, setItemFilter] = useState<DetailFilter>("all");
  const [itemSort, setItemSort] = useState<DetailSort>("manual");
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
  const archiveSourceId = pl.items
    .map((i) => /archive\.org\/download\/([^/]+)\//i.exec(i.url ?? "")?.[1] ?? "")
    .find(Boolean) || null;
  const archiveSourceName = archiveSourceId
    ? (() => {
        try {
          return decodeURIComponent(archiveSourceId);
        } catch {
          return archiveSourceId;
        }
      })()
    : null;
  const [actions, setActions] = useState(false);
  const [confirm, setConfirm] = useState(false);
  /** Защита от случайного удаления: перед «убрать трек» спрашиваем подтверждение */
  const [confirmRemove, setConfirmRemove] = useState<{ itemId: string; title: string } | null>(null);
  const [reorder, setReorder] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [relinking, setRelinking] = useState(false);
  const localRef = useRef<HTMLInputElement>(null);
  const relinkOneRef = useRef<HTMLInputElement>(null);
  const relinkManyRef = useRef<HTMLInputElement>(null);
  const targetRelinkItemRef = useRef<PlaylistItem | null>(null);
  const dl = useDownloads();

  const total = pl.items.reduce((a, i) => a + (i.duration ?? 0), 0);
  const plOfflineBytes = pl.items.reduce(
    (sum, it) => sum + (offlineSizeByStationId.get(itemStationId(it.id)) ?? 0),
    0
  );
  const missingLocals = useMemo(
    () => pl.items.filter((i) => isMissingLocalItem(i, cachedIds)),
    [pl.items, cachedIds]
  );

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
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
  }, [pl.items, q, itemFilter, itemSort, cachedIds, reorder]);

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

  const handleRelinkOne = async (files: FileList | null) => {
    const file = files?.[0];
    const target = targetRelinkItemRef.current;
    targetRelinkItemRef.current = null;
    if (!file || !target) return;
    setRelinking(true);
    try {
      const ok = await relinkLocalFile(target, file);
      if (ok) toast(`Файл привязан к «${target.title}» — теперь играет офлайн`, "ok");
    } finally {
      setRelinking(false);
    }
  };

  const handleRelinkMany = async (files: FileList | null) => {
    if (!files || files.length === 0 || !missingLocals.length) return;
    setRelinking(true);
    try {
      const { linked, unmatched } = await relinkLocalFilesBatch(missingLocals, Array.from(files));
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

  const handleExportM3U = () => {
    setActions(false);
    const m3u = exportPlaylistM3U(pl);
    if (!m3u.trim()) {
      toast("Локальные файлы с устройства не экспортируются в M3U", "info");
      return;
    }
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
                            className="grid h-11 w-11 place-items-center rounded-full text-muted transition hover:bg-bad/10 hover:text-bad sm:h-9 sm:w-9"
                            aria-label={`Убрать «${it.title}»`}
                            onClick={() => setConfirmRemove({ itemId: it.id, title: it.title })}
                          >
                            <X size={15} />
                          </button>
                        </>
                      )}
                    </div>
                  </PlaylistItemRowWrapper>
                );
              })}
              {virtual.padBottom > 0 && <li aria-hidden data-pad="1" style={{ height: virtual.padBottom }} />}
            </ul>
          )}
          {reorder && (
            <button className="btn btn-tint btn-sm" onClick={() => setReorder(false)}>
              <Check size={16} /> Закончить менять порядок
            </button>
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
                  setReorder(!reorder);
                  setActions(false);
                },
              ],
              [Headphones, "Удалить загрузки", () => void handleRemoveDownloads()],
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
