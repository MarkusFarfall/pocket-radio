import { lazy, memo, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useCollapseOnScroll } from "../../lib/hooks";
import { Disc3, Filter, FolderPlus, Grid3x3, ImagePlus, LayoutGrid, List, ListMusic, Loader2, Mic2, Plus, SearchX, Upload, X } from "lucide-react";
import { cn } from "../../utils/cn";
import type { Playlist } from "../types";
import { dropStep, pushStep, replaceCurrentUrl, useOverlayStep } from "../../lib/appHistory";
import { playlistToPath, tabToPath } from "../../lib/appRoutes";
import { imageFileToDataUrl } from "../../lib/images";
import { offlineLibrary, normalizeMusicSearch, type OfflineTrack } from "../../lib/offlineLibrary";
import { addItems, createPlaylist, downloadable, isLocalItem, playlistSeconds } from "../../lib/playlists";
import { Modal, toast } from "../ui/Modal";
import { PlCover, PlaylistCard, PlaylistCompactCard, PlaylistRow, isPodcast, missingLocalCount, offlineCount } from "../ui/Playlist";
import { Chip, EmptyState, Field, PageHeader, SearchInput, Segmented, Select } from "../ui/primitives";
import { fmtBytes, plural } from "../util";
import { safeStorage } from "../../lib/safeStorage";
import { scrollMainToTop } from "../../lib/mainScroll";
import {
  PLAYLISTS_LENGTH_KEY,
  PLAYLISTS_READINESS_KEY,
  PLAYLISTS_SECTION_KEY,
  PLAYLISTS_SORT_KEY,
  PLAYLISTS_TYPE_KEY,
  getPlaylistScroll,
  readSaved,
  type PlaylistsProps,
} from "./playlists/shared";
import { PlaylistDetail } from "./playlists/PlaylistDetail";
const OfflineHub = lazy(() => import("./playlists/OfflineHub").then((m) => ({ default: m.OfflineHub })));
const EMPTY_OFFLINE_TRACKS: OfflineTrack[] = [];
const EMPTY_PLAYLISTS: Playlist[] = [];
export type { PlaylistsProps };

type PlaylistsViewMode = "grid" | "compact" | "list";
type PlaylistsSection = "playlists" | "offline";

const PLAYLISTS_VIEW_KEY = "pr.playlistsView";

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

export const Playlists = memo(function Playlists(p: PlaylistsProps) {
  const { playlists, stations, offlineItems = [], go, nowId, nowItemId, nowPlaying, cachedIds } = p;
  const [section, setSectionState] = useState<PlaylistsSection>(() =>
    readSaved(PLAYLISTS_SECTION_KEY, ["playlists", "offline"] as const, "playlists")
  );
  const setSection = (next: PlaylistsSection) => {
    setSectionState(next);
    try { safeStorage.setItem(PLAYLISTS_SECTION_KEY, next); } catch { /* ignore */ }
  };
  const [openId, setOpenIdState] = useState<string | null>(p.initialOpenId ?? null);

  // Фильтры и сортировка плейлистов (сохраняются между переходами и перезагрузками)
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [typeFilter, setTypeFilterState] = useState<TypeFilter>(() =>
    readSaved(PLAYLISTS_TYPE_KEY, ["all", "music", "podcast", "radio", "local", "follow"] as const, "all")
  );
  const setTypeFilter = (next: TypeFilter) => {
    setTypeFilterState(next);
    try { safeStorage.setItem(PLAYLISTS_TYPE_KEY, next); } catch { /* ignore */ }
  };
  const [readiness, setReadinessState] = useState<OfflineReadiness>(() =>
    readSaved(PLAYLISTS_READINESS_KEY, ["any", "has_offline", "full_offline", "pending_dl", "other_device", "empty"] as const, "any")
  );
  const setReadiness = (next: OfflineReadiness) => {
    setReadinessState(next);
    try { safeStorage.setItem(PLAYLISTS_READINESS_KEY, next); } catch { /* ignore */ }
  };
  const [lengthFilter, setLengthFilterState] = useState<LengthFilter>(() =>
    readSaved(PLAYLISTS_LENGTH_KEY, ["any", "short", "medium", "long"] as const, "any")
  );
  const setLengthFilter = (next: LengthFilter) => {
    setLengthFilterState(next);
    try { safeStorage.setItem(PLAYLISTS_LENGTH_KEY, next); } catch { /* ignore */ }
  };
  const [sort, setSortState] = useState<PlaylistSort>(() =>
    readSaved(PLAYLISTS_SORT_KEY, ["updated", "name", "tracks", "duration", "offline", "created"] as const, "updated")
  );
  const setSort = (next: PlaylistSort) => {
    setSortState(next);
    try { safeStorage.setItem(PLAYLISTS_SORT_KEY, next); } catch { /* ignore */ }
  };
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
    if (!id) replaceCurrentUrl(tabToPath("playlists"));
    // аудит v2 F-08: новый плейлист открывается сверху; если пользователь возвращается — PlaylistDetail восстановит прокрутку сам
    if (id && getPlaylistScroll(id) <= 0) scrollMainToTop("instant");
  };

  const activePlaylist = useMemo(() => {
    if (!nowItemId) return null;
    return playlists.find((pl) => pl.items.some((it) => it.id === nowItemId)) ?? null;
  }, [playlists, nowItemId]);
  const activeItemTitle = useMemo(() => {
    if (!activePlaylist || !nowItemId) return "";
    return activePlaylist.items.find((it) => it.id === nowItemId)?.title ?? "";
  }, [activePlaylist, nowItemId]);

  const open = playlists.find((x) => x.id === openId) ?? null;
  useOverlayStep(!!open, () => {
    setOpenIdState(null);
    p.onOpenChange?.(null);
  }, { url: open ? playlistToPath(open.id) : undefined });

  const setSectionRef = useRef(setSection);
  setSectionRef.current = setSection;

  useEffect(() => {
    if (section !== "offline") return;
    scrollMainToTop("instant");
    const stepId = pushStep(() => setSectionRef.current("playlists"));
    return () => dropStep(stepId);
  }, [section]);

  const offlineTracks = useMemo(
    () => (open || !offlineItems.length ? EMPTY_OFFLINE_TRACKS : offlineLibrary(stations, playlists, offlineItems)),
    [open, stations, playlists, offlineItems]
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

  const gridActive = !open && section === "playlists";

  const typeCounts = useMemo(() => {
    if (!gridActive) return { all: playlists.length, music: 0, podcast: 0, radio: 0, local: 0, follow: 0 };
    return {
      all: playlists.length,
      music: playlists.filter((pl) => matchPlaylistType(pl, "music")).length,
      podcast: playlists.filter((pl) => matchPlaylistType(pl, "podcast")).length,
      radio: playlists.filter((pl) => matchPlaylistType(pl, "radio")).length,
      local: playlists.filter((pl) => matchPlaylistType(pl, "local")).length,
      follow: playlists.filter((pl) => matchPlaylistType(pl, "follow")).length,
    };
  }, [gridActive, playlists]);

  const readinessCounts = useMemo(() => {
    if (!gridActive) return { any: playlists.length, has_offline: 0, full_offline: 0, pending_dl: 0, other_device: 0, empty: 0 };
    return {
      any: playlists.length,
      has_offline: playlists.filter((pl) => matchOfflineReadiness(pl, "has_offline", cachedIds)).length,
      full_offline: playlists.filter((pl) => matchOfflineReadiness(pl, "full_offline", cachedIds)).length,
      pending_dl: playlists.filter((pl) => matchOfflineReadiness(pl, "pending_dl", cachedIds)).length,
      other_device: playlists.filter((pl) => matchOfflineReadiness(pl, "other_device", cachedIds)).length,
      empty: playlists.filter((pl) => matchOfflineReadiness(pl, "empty", cachedIds)).length,
    };
  }, [gridActive, playlists, cachedIds]);

  const visible = useMemo(() => {
    if (!gridActive) return EMPTY_PLAYLISTS;
    const needle = normalizeMusicSearch(deferredQ);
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

    if (sort === "duration") {
      const durMap = new Map(filtered.map((pl) => [pl.id, playlistSeconds(pl)]));
      return [...filtered].sort((a, b) => (durMap.get(b.id) ?? 0) - (durMap.get(a.id) ?? 0) || b.items.length - a.items.length);
    }
    if (sort === "offline") {
      const offMap = new Map(filtered.map((pl) => [pl.id, offlineCount(pl, cachedIds)]));
      return [...filtered].sort((a, b) => (offMap.get(b.id) ?? 0) - (offMap.get(a.id) ?? 0) || b.updatedAt - a.updatedAt);
    }
    return [...filtered].sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name, "ru");
      if (sort === "tracks") return b.items.length - a.items.length || b.updatedAt - a.updatedAt;
      if (sort === "created") return b.createdAt - a.createdAt;
      return b.updatedAt - a.updatedAt;
    });
  }, [gridActive, playlists, cachedIds, deferredQ, typeFilter, readiness, lengthFilter, sort]);

  const handleLocalAudioPick = async (files: FileList | null, targetPlaylistId?: string) => {
    if (!files || files.length === 0) return;
    const pickedFiles = Array.from(files);
    setImportingLocal(true);
    try {
      const { addLocalFiles } = await import("../../lib/localFiles");
      const { items, skipped } = await addLocalFiles(pickedFiles);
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
                <button type="button" className="btn btn-tint btn-sm" onClick={() => setEditor({ name: "", desc: "" })}>
                  <Plus size={17} strokeWidth={2.4} /> Новый
                </button>
              </>
            )}
          </>
        }
      />

      {section === "offline" ? (
        <Suspense
          fallback={
            <div className="card flex items-center justify-center gap-2.5 py-14 text-sm text-muted">
              <Loader2 size={18} className="animate-spin text-accent" /> Загрузка раздела…
            </div>
          }
        >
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
        </Suspense>
      ) : (
        <>
          {activePlaylist && (
            <div className="card rise flex items-center gap-3 p-3 sm:px-4">
              <PlCover pl={activePlaylist} size={48} className="shrink-0" />
              <button
                type="button"
                onClick={() => setOpenId(activePlaylist.id)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="eyebrow !text-[0.65rem] text-accent">
                  {nowPlaying ? "Сейчас играет" : "Последний плейлист"}
                </div>
                <div className="truncate text-sm font-bold">{activePlaylist.name}</div>
                {activeItemTitle && (
                  <div className="truncate text-xs text-muted">{activeItemTitle}</div>
                )}
              </button>
              <button
                type="button"
                onClick={() => setOpenId(activePlaylist.id)}
                className="btn btn-tint btn-sm btn-pill shrink-0"
              >
                Открыть
              </button>
            </div>
          )}

          {playlists.length === 0 && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => audioInputRef.current?.click()}
              className="card card-hover rise flex items-center gap-3 p-3 text-left sm:px-3.5 sm:py-3"
              style={{ ["--i" as string]: 0 }}
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-tint text-tint-ink">
                <Upload size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold">Свои песни</span>
                <span className="mt-0.5 block truncate text-xs text-muted">
                  Файлы с устройства — сразу офлайн
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSection("offline")}
              className="card card-hover rise flex items-center gap-3 border-tint/25 p-3 text-left sm:px-3.5 sm:py-3"
              style={{ ["--i" as string]: 1 }}
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-tint text-tint-ink">
                <Disc3 size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-bold">Музыка офлайн</span>
                  {offlineTracks.length > 0 && (
                    <span className="shrink-0 rounded-full bg-ok/15 px-2 py-0.5 text-[0.68rem] font-bold text-ok">
                      {fmtBytes(totalOfflineBytes)}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block truncate text-xs text-muted">
                  {offlineTracks.length > 0
                    ? `${offlineTracks.length} ${plural(offlineTracks.length, "файл", "файла", "файлов")} · память и кэш`
                    : "Скачанные треки и память устройства"}
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => go("discover")}
              className="card card-hover rise flex items-center gap-3 p-3 text-left sm:px-3.5 sm:py-3"
              style={{ ["--i" as string]: 2 }}
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink">
                <Mic2 size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold">Подкасты и коллекции</span>
                <span className="mt-0.5 block truncate text-xs text-muted">
                  Новые шоу и альбомы в «Найти»
                </span>
              </span>
            </button>
          </div>
          )}

          {playlists.length > 0 && (
            <div className="sticky-bar space-y-2.5">
              {/* Главная строка управления: на мобильных поиск сверху, фильтры/сортировка/вид строкой ниже */}
              <div className="card flex flex-col gap-2 p-2.5 sm:flex-row sm:items-center">
                <SearchInput
                  className="w-full sm:min-w-[13rem] sm:flex-1"
                  value={q}
                  onChange={setQ}
                  placeholder="Найти плейлист…"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className={cn("btn btn-ghost shrink-0 px-3", (filtersOpen || activeFilterCount > 0) && "btn-tint")}
                    onClick={() => setFiltersOpen(!filtersOpen)}
                    aria-expanded={filtersOpen}
                  >
                    <Filter size={16} />
                    <span>Фильтры</span>
                    {activeFilterCount > 0 && (
                      <span className="grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-[0.7rem] font-bold text-white">
                        {activeFilterCount}
                      </span>
                    )}
                  </button>
                  <Select
                    label="Сортировка плейлистов"
                    value={sort}
                    onChange={(v) => setSort(v as PlaylistSort)}
                    className="min-w-0 flex-1 sm:w-[11.5rem] sm:flex-none"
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
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:gap-4 lg:grid-cols-4">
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
                className="rise grid aspect-square place-items-center rounded-[calc(20px*var(--rs))] border border-dashed border-[var(--air-card-border-hover)]/60 bg-transparent text-muted transition hover:border-tint hover:bg-[var(--air-card)] hover:text-ink"
                style={{ ["--i" as string]: visible.length }}
              >
                <span className="flex flex-col items-center gap-2 text-sm font-semibold">
                  <Plus size={24} /> Новый плейлист
                </span>
              </button>
            </div>
          ) : view === "compact" ? (
            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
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
                className="rise grid aspect-square place-items-center rounded-[calc(16px*var(--rs))] border border-dashed border-[var(--air-card-border-hover)]/60 bg-transparent text-muted transition hover:border-tint hover:bg-[var(--air-card)] hover:text-ink"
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
});
