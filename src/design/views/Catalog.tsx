import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useCollapseOnScroll } from "../../lib/hooks";
import { Activity, Check, CheckSquare, Download, Filter, Folder, FolderMinus, FolderOpen, FolderPlus, Globe2, Grid3x3, Heart, HeartOff, LayoutGrid, List, ListPlus, Loader2, Pencil, Plus, Radio, SearchX, Shuffle, Trash2, Wand2, X } from "lucide-react";
import { cn } from "../../utils/cn";
import type { ViewProps } from "../contracts";
import type { Playlist, Station } from "../types";
import { player } from "../../lib/player";
import { openPicker } from "../../lib/picker";
import { stationToItem } from "../../lib/playlists";
import { ConfirmDialog, Modal, toast } from "../ui/Modal";
import { Chip, EmptyState, PageHeader, SearchInput, Segmented, Select } from "../ui/primitives";
import { StationCompactCard, StationRow, StationTile } from "../ui/Station";
import { KIND_LABEL, plural } from "../util";
import type { Found } from "../../lib/radiobrowser";
import type { Draft, StationFolder } from "../../lib/types";
import { safeStorage } from "../../lib/safeStorage";
import { createStationFolder, deleteStationFolder, foldStations, renameStationFolder } from "../../lib/db";

type CatalogViewMode = "grid" | "compact" | "list";
const PAGE_SIZE_BY_VIEW: Record<CatalogViewMode, number> = { grid: 48, compact: 60, list: 48 };
const CATALOG_VIEW_KEY = "pr.catalogView";
const CATALOG_SORT_KEY = "pr.catalogSort";
const readCatalogView = (): CatalogViewMode => {
  try {
    const v = safeStorage.getItem(CATALOG_VIEW_KEY);
    if (v === "compact" || v === "list") return v;
  } catch { /* ignore */ }
  return "grid";
};
const readCatalogSort = (): Sort => {
  try {
    const v = safeStorage.getItem(CATALOG_SORT_KEY);
    if (v === "smart" || v === "added" || v === "name" || v === "listened" || v === "recent") return v;
  } catch { /* ignore */ }
  return "smart";
};

type Facet = "genre" | "mood" | "kind" | "city" | "tag" | "group";
type Sort = "smart" | "added" | "name" | "listened" | "recent";
const FACETS: { id: Facet; label: string }[] = [
  { id: "genre", label: "Жанр" },
  { id: "mood", label: "Настроение" },
  { id: "kind", label: "Тип" },
  { id: "city", label: "Локация" },
  { id: "tag", label: "Теги" },
];
/** Группа-папка = плейлист; фасет появляется, только когда плейлисты есть. */
const valuesOf = (s: Station, f: Facet): string[] =>
  (f === "genre" ? [s.genre] : f === "mood" ? [s.mood] : f === "kind" ? [KIND_LABEL[s.kind]] : f === "city" ? [s.city] : Array.isArray(s.tags) ? s.tags : []).filter(Boolean);

export interface CatalogProps extends ViewProps {
  onDelete: (ids: string[]) => void;
  onFavMany: (ids: string[], fav: boolean) => void;
  /** Открыть глобус с поиском города по запросу (подсказка под поиском каталога). */
  onSearchGlobe?: (query: string) => void;
  /** Аудит №16: добавить станции, найденные в мировом каталоге Radio Browser. */
  onAddDrafts?: (d: Draft[]) => void;
  /** Группы-папки = плейлисты: фильтр «Группа» и счётчики по ним. */
  playlists?: Playlist[];
  /** Папки каталога (settings-ключ stationFolders): чипы, модал «Папки каталога», «В папку». */
  folders?: StationFolder[];
}

type WebPhase = "idle" | "busy" | "done" | "error";

export const Catalog = memo(function Catalog(p: CatalogProps) {
  const playlists = p.playlists;
  const { stations, online, cachedIds, onPlay, onMore, onAdd, onDemo, nowId, nowPlaying, onFav } = p;
  const [q, setQ] = useState("");
  const [sort, setSortState] = useState<Sort>(readCatalogSort);
  const setSort = (next: Sort) => {
    setSortState(next);
    try { safeStorage.setItem(CATALOG_SORT_KEY, next); } catch { /* ignore */ }
  };
  const [view, setViewState] = useState<CatalogViewMode>(readCatalogView);
  const setView = (next: CatalogViewMode) => {
    setViewState(next);
    try { safeStorage.setItem(CATALOG_VIEW_KEY, next); } catch { /* ignore */ }
  };
  const [visibleCount, setVisibleCount] = useState(() => PAGE_SIZE_BY_VIEW[readCatalogView()]);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useCollapseOnScroll(open, () => setOpen(false));
  const [facet, setFacet] = useState<Facet>("genre");
  const [val, setVal] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  /** Выбранная папка-фильтр (id StationFolder) и модал управления папками. */
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  /** Модал «В папку» для выбранных станций. */
  const [toFolderOpen, setToFolderOpen] = useState(false);
  /** Подсказка про долгий тап — один раз на устройстве (флаг pr.hint.longpress). */
  const [showLongPressHint, setShowLongPressHint] = useState(() => {
    try { return !safeStorage.getItem("pr.hint.longpress"); } catch { return false; }
  });
  const dismissLongPressHint = () => {
    setShowLongPressHint(false);
    try { safeStorage.setItem("pr.hint.longpress", "1"); } catch { /* ignore */ }
  };
  /** Быстрый фильтр «избранное» рядом с чипами жанров. */
  const [favOnly, setFavOnly] = useState(false);
  /** Скрыть станции, которые при последней проверке не ответили. */
  const [hideDead, setHideDead] = useState(false);
  /** Показать только молчащие станции (удобно после проверки — сразу выбрать и удалить). */
  const [onlyDead, setOnlyDead] = useState(false);
  /** Сколько фильтров сейчас включено (для бейджа «Фильтры» и строки сброса). */
  const activeFilterCount = [favOnly, !!val, !!folderFilter, hideDead, onlyDead].filter(Boolean).length;
  const { favCount, deadCount, stationById, searchIndex } = useMemo(() => {
    let fav = 0;
    let dead = 0;
    const byId = new Map<string, Station>();
    const idx = new Map<string, string>();
    for (const s of stations) {
      if (s.favorite) fav++;
      if (s.health && !s.health.ok) dead++;
      byId.set(s.id, s);
      idx.set(s.id, `${s.name ?? ""} ${s.genre ?? ""} ${s.city ?? ""} ${s.mood ?? ""} ${(Array.isArray(s.tags) ? s.tags : []).join(" ")}`.toLowerCase());
    }
    return { favCount: fav, deadCount: dead, stationById: byId, searchIndex: idx };
  }, [stations]);
  const deferredQ = useDeferredValue(q);
  useEffect(() => {
    setVisibleCount(PAGE_SIZE_BY_VIEW[view]);
  }, [view, sort, deferredQ, val, facet, favOnly, hideDead, onlyDead, folderFilter]);
  const resetFilters = () => {
    setFavOnly(false);
    setVal(null);
    setFolderFilter(null);
    setHideDead(false);
    setOnlyDead(false);
  };
  const [checking, setChecking] = useState<{ done: number; total: number } | null>(null);
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<StationFolder | null>(null);
  const [renamingFolder, setRenamingFolder] = useState<{ id: string; name: string } | null>(null);
  // Аудит №16: когда локальный поиск пуст — автоматически ищем в мировом каталоге Radio Browser
  const [web, setWeb] = useState<{ phase: WebPhase; items: Found[]; error?: string }>({ phase: "idle", items: [] });
  const [webAdded, setWebAdded] = useState<Set<string>>(new Set());
  const webCtl = useRef<AbortController | null>(null);
  const webQuery = useRef("");

  const facetList = useMemo(
    () => (playlists?.length ? [...FACETS, { id: "group" as Facet, label: "Плейлисты" }] : FACETS),
    [playlists]
  );

  const memberOf = (pl: Playlist) => {
    const urls = new Set<string>();
    const ids = new Set<string>();
    pl.items.forEach((it) => {
      if (it.url) urls.add(it.url);
      ids.add(it.id);
    });
    return stations.filter((s) => urls.has(s.url) || ids.has(s.id)).length;
  };
  const stationsOf = (name: string) => {
    const pl = playlists?.find((x) => x.name === name);
    if (!pl) return new Set<string>();
    const urls = new Set(pl.items.map((it) => it.url).filter(Boolean));
    const ids = new Set(pl.items.map((it) => it.id));
    return new Set(stations.filter((s) => urls.has(s.url) || ids.has(s.id)).map((s) => s.id));
  };

  const options = useMemo(() => {
    if (facet === "group") {
      return (playlists ?? [])
        .map((pl) => [pl.name, memberOf(pl)] as [string, number])
        .sort((a, b) => b[1] - a[1]);
    }
    const m = new Map<string, number>();
    stations.forEach((s) => valuesOf(s, facet).forEach((v) => m.set(v, (m.get(v) ?? 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stations, facet, playlists]);

  /** Порядок «умной» сортировки заморожен по составу списка: тоггл избранного
   * не двигает карточки на глазах; новый порядок применится при смене состава/фильтров. */
  const smartSig = useRef("");
  const smartOrder = useRef<Map<string, number>>(new Map());
  /** Каскадный индекс появления фиксируем на карточку: смена позиций не перезапускает .rise */
  const cascadeIdx = useRef(new Map<string, number>());

  const list = useMemo(() => {
    const words = deferredQ.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const groupIds = facet === "group" && val ? stationsOf(val) : null;
    let r = stations.filter((s) => {
      if (words.length) {
        const hay = searchIndex.get(s.id) ?? "";
        if (!words.every((w) => hay.includes(w))) return false;
      }
      if (favOnly && !s.favorite) return false;
      if (onlyDead && (!s.health || s.health.ok)) return false;
      if (hideDead && s.health && !s.health.ok) return false;
      if (folderFilter && !(s.groupIds ?? []).includes(folderFilter)) return false;
      if (groupIds ? !groupIds.has(s.id) : val && !valuesOf(s, facet).includes(val)) return false;
      return true;
    });
    if (sort === "smart") {
      const sig = r.map((s) => s.id).join("\n");
      if (smartSig.current !== sig) {
        smartSig.current = sig;
        smartOrder.current = new Map(
          [...r]
            .sort(
              (a, b) =>
                Number(b.favorite) - Number(a.favorite) ||
                (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0) ||
                b.createdAt - a.createdAt
            )
            .map((x, i) => [x.id, i])
        );
      }
      const order = smartOrder.current;
      r.sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
      return r;
    }
    r = [...r].sort(
      sort === "name"
          ? (a, b) => a.name.localeCompare(b.name, "ru")
          : sort === "listened"
            ? (a, b) => b.totalSeconds - a.totalSeconds
            : sort === "recent"
              ? (a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0)
              : (a, b) => b.createdAt - a.createdAt
    );
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stations, searchIndex, deferredQ, val, facet, sort, favOnly, hideDead, onlyDead, playlists, folderFilter]);

  const visibleList = useMemo(() => list.slice(0, visibleCount), [list, visibleCount]);
  const hasMore = visibleList.length < list.length;

  useEffect(() => {
    if (!hasMore) return;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const pageSize = PAGE_SIZE_BY_VIEW[view];
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((n) => Math.min(list.length, n + pageSize));
        }
      },
      { rootMargin: "600px" }
    );
    io.observe(node);
    return () => io.disconnect();
  }, [hasMore, list.length, view]);

  const topGenres = useMemo(() => {
    const m = new Map<string, number>();
    stations.forEach((s) => s.genre && m.set(s.genre, (m.get(s.genre) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  }, [stations]);

  // Аудит №16: локальный поиск пуст и есть запрос → настоящий поиск Radio Browser с состояниями
  useEffect(() => {
    const query = q.trim();
    if (query.length < 2 || list.length > 0 || !p.online) {
      webCtl.current?.abort();
      webCtl.current = null;
      if (query.length < 2 || query !== webQuery.current) setWeb({ phase: query.length < 2 ? "idle" : web.phase, items: [] });
      return;
    }
    const t = window.setTimeout(() => {
      webCtl.current?.abort();
      const ctl = new AbortController();
      webCtl.current = ctl;
      webQuery.current = query;
      setWeb({ phase: "busy", items: [] });
      void import("../../lib/radiobrowser")
        .then(({ searchStations }) => searchStations({ name: query, limit: 30, order: "votes", signal: ctl.signal }))
        .then((items) => { if (!ctl.signal.aborted) setWeb({ phase: "done", items }); })
        .catch((err: unknown) => {
          if (ctl.signal.aborted) return;
          setWeb({ phase: "error", items: [], error: err instanceof Error ? err.message : "Мировой каталог не ответил" });
        });
    }, 650);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, list.length, p.online]);

  const queue = useMemo(() => list.map((s) => s.id), [list]);
  const latestRef = useRef({ queue, onPlay, onMore, onFav, selecting });
  latestRef.current = { queue, onPlay, onMore, onFav, selecting };
  const handlersRef = useRef(
    new Map<string, { s: Station; play: () => void; more: () => void; fav: () => void; togglePick: () => void; longPress: () => void }>()
  );

  const getHandlers = (s: Station) => {
    let entry = handlersRef.current.get(s.id);
    if (!entry) {
      const togglePick = () =>
        setPicked((x) => {
          const n = new Set(x);
          if (n.has(s.id)) n.delete(s.id); else n.add(s.id);
          return n;
        });
      entry = {
        s,
        play: () => latestRef.current.onPlay(entry!.s, latestRef.current.queue),
        more: () => latestRef.current.onMore(entry!.s),
        fav: () => latestRef.current.onFav?.(entry!.s),
        togglePick,
        longPress: () => {
          if (latestRef.current.selecting) togglePick();
          else {
            setSelecting(true);
            setPicked(new Set([s.id]));
          }
        },
      };
      handlersRef.current.set(s.id, entry);
    } else {
      entry.s = s;
    }
    return entry;
  };

  const card = (s: Station, i: number) => {
    const h = getHandlers(s);
    let ci = cascadeIdx.current.get(s.id);
    if (ci === undefined) {
      ci = i;
      cascadeIdx.current.set(s.id, ci);
    }
    return {
      s,
      i: ci,
      current: nowId === s.id,
      playing: nowId === s.id && nowPlaying,
      cached: cachedIds.has(s.id),
      onPlay: h.play,
      onMore: h.more,
      onFav: onFav ? h.fav : undefined,
      select: selecting ? { on: true, picked: picked.has(s.id), toggle: h.togglePick } : undefined,
      onLongPress: h.longPress,
    };
  };
  const visibleIdSet = useMemo(() => new Set(list.map((s) => s.id)), [list]);
  const ids = useMemo(() => [...picked].filter((id) => visibleIdSet.has(id)), [picked, visibleIdSet]);
  const allVisiblePicked = list.length > 0 && list.every((s) => picked.has(s.id));
  const exitSelect = () => {
    setSelecting(false);
    setPicked(new Set());
  };
  // Сняли последний флажок → тихо выходим из режима выбора (а не «Выбрано: 0»).
  // hadPicks: вход по «Выбрать» с пустым набором не считается.
  const hadPicks = useRef(false);
  useEffect(() => {
    if (picked.size > 0) hadPicks.current = true;
    if (selecting && picked.size === 0 && hadPicks.current) {
      hadPicks.current = false;
      setSelecting(false);
    }
    if (!selecting) hadPicks.current = false;
  }, [selecting, picked]);

  const runSelectedCheck = async () => {
    const selected = stations.filter((s) => picked.has(s.id));
    if (!selected.length || checking) return;
    setChecking({ done: 0, total: selected.length });
    try {
      const { checkStations } = await import("../../lib/health");
      const { done, bad } = await checkStations(selected, (prog) => setChecking({ done: prog.done, total: prog.total }));
      const ok = done - bad;
      toast(`Проверено: ${ok} отвечают${bad ? `, ${bad} недоступно` : ""}`, bad ? "info" : "ok");
    } catch {
      toast("Не удалось завершить проверку", "error");
    } finally {
      setChecking(null);
    }
  };

  const exportSelectedM3U = async () => {
    const selected = stations.filter((s) => picked.has(s.id));
    if (!selected.length) return;
    const { download, exportM3U } = await import("../../lib/m3u");
    download("pocket-radio-selected.m3u", exportM3U(selected), "audio/x-mpegurl");
    toast(`M3U сохранён (${selected.length})`, "ok");
  };

  /* ------------------------------ папки каталога ------------------------------ */
  const folders = p.folders ?? [];
  const folderCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of stations) {
      for (const gid of s.groupIds ?? []) m.set(gid, (m.get(gid) ?? 0) + 1);
    }
    return m;
  }, [stations]);
  const folderCount = (id: string) => folderCounts.get(id) ?? 0;
  const activeFolder = folderFilter ? folders.find((f) => f.id === folderFilter) ?? null : null;
  const pickedInFolder = activeFolder ? ids.filter((id) => (stationById.get(id)?.groupIds ?? []).includes(activeFolder.id)).length : 0;

  const putSelectedInFolder = async (folder: StationFolder) => {
    if (!ids.length) return;
    await foldStations(ids, folder.id, true);
    setToFolderOpen(false);
    exitSelect();
    toast(`В папке «${folder.name}»: ${ids.length}`, "ok");
  };

  const removeSelectedFromFolder = async (folder: StationFolder) => {
    if (!ids.length) return;
    await foldStations(ids, folder.id, false);
    setToFolderOpen(false);
    exitSelect();
    toast(`Убрано из папки «${folder.name}»: ${ids.length}`, "info");
  };

  const createFolderFromSelection = async () => {
    const name = newFolderName.trim();
    if (!name) return;
    try {
      const folder = await createStationFolder(name);
      setNewFolderName("");
      if (ids.length) await putSelectedInFolder(folder);
      else {
        setToFolderOpen(false);
        toast(`Папка «${folder.name}» создана`, "ok");
      }
    } catch {
      toast("Не удалось создать папку", "error");
    }
  };

  const createFolderInModal = async () => {
    const name = newFolderName.trim();
    if (!name) return;
    try {
      await createStationFolder(name);
      setNewFolderName("");
    } catch {
      toast("Не удалось создать папку", "error");
    }
  };

  const removeFolder = async (folder: StationFolder) => {
    await deleteStationFolder(folder.id);
    if (folderFilter === folder.id) setFolderFilter(null);
    toast(`Папка «${folder.name}» удалена`, "info");
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Ваша коллекция"
        title="Каталог"
        subtitle={
          <>
            {stations.length} {plural(stations.length, "станция", "станции", "станций")} ·{" "}
            <button
              type="button"
              className={cn("font-semibold underline decoration-dotted underline-offset-2 transition hover:text-accent", favOnly ? "text-accent" : "text-ink/80")}
              onClick={() => setFavOnly((v) => !v)}
              aria-pressed={favOnly}
              aria-label={favOnly ? "Показать все станции" : "Показать только избранное"}
            >
              {favCount} в избранном
            </button>
          </>
        }
        actions={
          <>
            {list.length > 1 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label="Случайная станция из каталога"
                title="Включить случайную станцию из списка"
                onClick={() => {
                  const shuffled = player.shuffleQueue(list);
                  const ordered = nowId && shuffled.length > 1
                    ? [...shuffled.filter((id) => id !== nowId), ...shuffled.filter((id) => id === nowId)]
                    : shuffled;
                  const pick = list.find((s) => s.id === ordered[0]) ?? list[0];
                  void player.play(pick, ordered, { sourceContext: { kind: "surprise", title: "Случайная из каталога" } });
                }}
              >
                <Shuffle size={16} /> <span className="hidden sm:inline">Случайно</span>
              </button>
            )}
            {stations.length > 0 && (
              <button className={cn("btn btn-sm", selecting ? "btn-tint" : "btn-ghost")} onClick={() => (selecting ? exitSelect() : setSelecting(true))}>
                <CheckSquare size={16} /> <span className="hidden sm:inline">{selecting ? "Готово" : "Выбрать"}</span>
              </button>
            )}
            <button className="btn btn-ghost btn-sm" onClick={onAdd}>
              <Plus size={17} strokeWidth={2.4} /> Добавить
            </button>
          </>
        }
      />

      {stations.length === 0 ? (
        <EmptyState icon={Radio} title="Каталог пуст" text="Начните с быстрого старта, выберите готовые подборки или добавьте свой адрес потока.">
          <button className="btn btn-tint" onClick={onDemo}>
            <Wand2 size={17} /> Быстрый старт
          </button>
          <button className="btn btn-ghost" onClick={onAdd}>
            <Plus size={17} /> Добавить вручную
          </button>
        </EmptyState>
      ) : (
        <>
          <div className="sticky-bar space-y-2.5">
            <div className="card p-2.5 backdrop-blur-2xl lg:p-3">
              <div className="flex flex-col gap-2 md:flex-row md:items-center">
                <SearchInput className="min-w-0 flex-1" value={q} onChange={setQ} placeholder="Поиск по каталогу" />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className={cn("btn btn-sm shrink-0 px-3", (open || activeFilterCount > 0) ? "btn-tint" : "btn-ghost")}
                    onClick={() => setOpen(!open)}
                    aria-expanded={open}
                    aria-label="Фильтры каталога"
                  >
                    <Filter size={15} /> <span className="hidden sm:inline">Фильтры</span>
                    {activeFilterCount > 0 && (
                      <span className="grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-bold text-white tnum">
                        {activeFilterCount}
                      </span>
                    )}
                  </button>
                  <Select label="Сортировка" value={sort} onChange={(v) => setSort(v as Sort)} className="min-w-0 flex-1 sm:w-[9.5rem] sm:flex-none">
                    <option value="smart">Умная</option>
                    <option value="added">Новые</option>
                    <option value="name">А–Я</option>
                    <option value="listened">По времени</option>
                    <option value="recent">Недавние</option>
                  </Select>
                  <Segmented
                    value={view}
                    onChange={setView}
                    ariaLabel="Вид каталога"
                    className="shrink-0"
                    options={[
                      { id: "grid", label: "", icon: LayoutGrid, title: "Крупная плитка" },
                      { id: "compact", label: "", icon: Grid3x3, title: "Компактно" },
                      { id: "list", label: "", icon: List, title: "Список" },
                    ]}
                  />
                </div>
              </div>
            </div>
            {/* быстрые фильтры: избранные, папки, частые жанры и съёмные чипы активных фильтров */}
            <div className="no-scrollbar -mx-0.5 flex items-center gap-1.5 overflow-x-auto px-0.5 pb-0.5 [scrollbar-width:none] [&>*]:shrink-0">
              <Chip active={activeFilterCount === 0} onClick={resetFilters}>
                Все станции
              </Chip>
              <Chip active={favOnly} onClick={() => setFavOnly((v) => !v)} tint>
                <Heart size={12} fill={favOnly ? "currentColor" : "none"} /> Избранное
                {favCount > 0 && <span className="opacity-70">{favCount}</span>}
              </Chip>
              {folders.map((f) => (
                <Chip
                  key={f.id}
                  active={folderFilter === f.id}
                  onClick={() => setFolderFilter(folderFilter === f.id ? null : f.id)}
                >
                  <Folder size={12} /> {f.name} <span className="opacity-70">{folderCount(f.id)}</span>
                </Chip>
              ))}
              <Chip active={foldersOpen} onClick={() => setFoldersOpen(true)}>
                <FolderPlus size={12} /> Папки
              </Chip>
              {topGenres.map(([g]) => (
                <Chip
                  key={g}
                  active={facet === "genre" && val === g}
                  onClick={() => {
                    setFacet("genre");
                    setVal(val === g ? null : g);
                  }}
                >
                  {g}
                </Chip>
              ))}
              {val && !(facet === "genre" && topGenres.some(([g]) => g === val)) && (
                <Chip active tint onClick={() => setVal(null)}>
                  {val} <X size={12} />
                </Chip>
              )}
              {deadCount > 0 && (
                <Chip
                  active={onlyDead}
                  onClick={() => {
                    const next = !onlyDead;
                    setOnlyDead(next);
                    if (next) setHideDead(false);
                  }}
                >
                  Молчащие <span className="opacity-70">{deadCount}</span>
                </Chip>
              )}
              {hideDead && (
                <Chip active tint onClick={() => setHideDead(false)}>
                  Без молчащих <X size={12} />
                </Chip>
              )}
            </div>
            <div
              className="grid transition-[grid-template-rows,opacity] duration-500"
              style={{ gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0, transitionTimingFunction: "var(--ease)" }}
            >
              <div className="overflow-hidden">
                <div className="card space-y-3 p-3.5">
                  <div className="-mx-1 overflow-x-auto no-scrollbar">
                    <Segmented value={facet} onChange={(f) => { setFacet(f); setVal(null); }} options={facetList.map((f) => ({ id: f.id, label: f.label }))} className="min-w-max" />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip
                      active={hideDead}
                      onClick={() => {
                        const next = !hideDead;
                        setHideDead(next);
                        if (next) setOnlyDead(false);
                      }}
                    >
                      Скрыть молчащие {deadCount > 0 && <span className="opacity-70">{deadCount}</span>}
                    </Chip>
                    {deadCount > 0 && (
                      <Chip
                        active={onlyDead}
                        onClick={() => {
                          const next = !onlyDead;
                          setOnlyDead(next);
                          if (next) setHideDead(false);
                        }}
                      >
                        Только молчащие <span className="opacity-70">{deadCount}</span>
                      </Chip>
                    )}
                    {online && stations.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm text-xs"
                        disabled={!!checking}
                        onClick={async () => {
                          if (checking) return;
                          setChecking({ done: 0, total: stations.length });
                          try {
                            const { checkStations } = await import("../../lib/health");
                            const { done, bad } = await checkStations(stations, (prog) => setChecking({ done: prog.done, total: prog.total }));
                            toast(
                              `Проверено: ${done - bad} отвечают${bad ? `, ${bad} недоступно` : ""}`,
                              bad ? "info" : "ok",
                              bad
                                ? {
                                    label: "Показать молчащие",
                                    run: () => {
                                      setHideDead(false);
                                      setOnlyDead(true);
                                    },
                                  }
                                : undefined
                            );
                          } catch {
                            toast("Не удалось завершить проверку", "error");
                          } finally {
                            setChecking(null);
                          }
                        }}
                      >
                        {checking ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />}
                        {checking ? `Проверка ${checking.done}/${checking.total}` : "Проверить все"}
                      </button>
                    )}
                    {facet === "group" && !playlists?.length && <span className="text-xs text-muted">Создайте плейлисты во вкладке «Плейлисты», чтобы фильтровать станции по ним.</span>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Chip active={!val} onClick={() => setVal(null)}>Все</Chip>
                    {options.map(([v, n]) => (
                      <Chip key={v} tint active={val === v} onClick={() => setVal(val === v ? null : v)}>
                        {v} <span className="opacity-70">{n}</span>
                      </Chip>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {(activeFilterCount > 0 || q.trim()) && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-1 text-xs font-semibold text-muted">
              <span role="status">
                Показано <span className="text-ink">{list.length}</span> из {stations.length}
                {q.trim() ? ` · поиск «${q.trim()}»` : ""}
              </span>
              <button type="button" className="pill-link" onClick={() => { setQ(""); resetFilters(); }}>
                <X size={12} /> Сбросить всё
              </button>
            </div>
          )}

          {q.trim() && (
            <div className="mb-2">
              <button
                type="button"
                className="flex w-full items-center gap-2.5 rounded-2xl border border-line bg-surface-2/60 px-3.5 py-2.5 text-left text-sm font-semibold text-muted transition hover:border-tint hover:text-ink active:scale-[0.99]"
                onClick={() => p.onSearchGlobe?.(q.trim())}
              >
                <Globe2 size={16} className="shrink-0 text-tint" />
                Искать «{q.trim()}» в мировом каталоге радио
              </button>
            </div>
          )}

          {list.length === 0 && q.trim() && web.phase !== "idle" && (
            <div className="card mb-3 overflow-hidden">
              <div className="flex items-center gap-2 border-b border-line/60 px-4 py-3 text-sm font-bold">
                <Globe2 size={16} className="shrink-0 text-tint" />
                {web.phase === "busy" ? <>Ищем «{q.trim()}» в мировом каталоге…</> : web.phase === "error" ? <>Мировой каталог не ответил</> : <>Из мирового каталога Radio Browser: {web.items.length ? web.items.length : "ничего"}</>}
              </div>
              {web.phase === "busy" && (
                <div className="flex items-center justify-center gap-2 px-4 py-6 text-sm text-muted"><Loader2 size={16} className="animate-spin" /> Ищем в мировом каталоге радио…</div>
              )}
              {web.phase === "error" && (
                <div className="px-4 py-4 text-sm">
                  <p className="text-bad">{web.error}</p>
                  <button
                    className="btn btn-ghost mt-2"
                    onClick={() => {
                      const query = q.trim();
                      const ctl = new AbortController();
                      webCtl.current?.abort();
                      webCtl.current = ctl;
                      setWeb({ phase: "busy", items: [] });
                      void import("../../lib/radiobrowser")
                        .then(({ searchStations }) => searchStations({ name: query, limit: 30, order: "votes", signal: ctl.signal }))
                        .then((items) => { if (!ctl.signal.aborted) setWeb({ phase: "done", items }); })
                        .catch((err: unknown) => { if (!ctl.signal.aborted) setWeb({ phase: "error", items: [], error: err instanceof Error ? err.message : "Мировой каталог не ответил" }); });
                    }}
                  >
                    Повторить
                  </button>
                </div>
              )}
              {web.phase === "done" && web.items.length > 0 && (
                <ul className="max-h-80 divide-y divide-line/60 overflow-y-auto">
                  {web.items.map((d) => {
                    const added = webAdded.has(d.url);
                    return (
                      <li key={d.url || d.name} className="flex min-w-0 items-center gap-3 px-4 py-2">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-semibold">{d.name}</div>
                          <div className="truncate text-xs text-muted">{[d.genre, d.countryCode].filter(Boolean).join(" · ")}{d.bitrate ? ` · ${d.bitrate} кбит/с` : ""}{d.codec ? ` · ${d.codec}` : ""}</div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-soft btn-sm shrink-0"
                          disabled={added || !p.onAddDrafts}
                          onClick={() => { p.onAddDrafts?.([d]); setWebAdded((prev) => new Set(prev).add(d.url)); }}
                        >
                          {added ? <> <CheckSquare size={14} /> В каталоге</> : <><Plus size={14} /> Добавить</>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
          {list.length === 0 ? (
            <EmptyState icon={SearchX} title={q.trim() ? "В каталоге ничего нет" : "Ничего не найдено"} text="Попробуйте другое слово, сбросьте фильтры или добавьте станцию из мирового каталога выше.">
              <button className="btn btn-ghost" onClick={() => { setQ(""); resetFilters(); }}>Сбросить всё</button>
            </EmptyState>
          ) : (
            <>
              {view === "grid" ? (
                <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:gap-4 lg:grid-cols-4 xl:grid-cols-5">
                  {visibleList.map((s, i) => <StationTile key={s.id} {...card(s, i)} />)}
                </div>
              ) : view === "compact" ? (
                <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
                  {visibleList.map((s, i) => <StationCompactCard key={s.id} {...card(s, i)} />)}
                </div>
              ) : (
                <div className="card divide-y divide-[var(--air-card-border)] p-1.5">
                  {visibleList.map((s, i) => <StationRow key={s.id} {...card(s, i)} />)}
                </div>
              )}
              {hasMore && (
                <div ref={sentinelRef} className="flex justify-center pt-2">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setVisibleCount((n) => Math.min(list.length, n + PAGE_SIZE_BY_VIEW[view]))}
                  >
                    Показать ещё (осталось {list.length - visibleList.length})
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* панель массовых действий */}
      <div
        aria-hidden={!selecting}
        className={cn("pointer-events-none sticky bottom-[var(--dock)] z-30 flex justify-center transition-all duration-500", selecting ? "translate-y-0 opacity-100" : "translate-y-8 opacity-0")}
        style={{ transitionTimingFunction: "var(--spring)" }}
      >
        <div className={cn("island flex max-w-full items-center gap-1 overflow-x-auto p-2 pl-4 no-scrollbar", selecting ? "pointer-events-auto" : "pointer-events-none")}>
          <span className="mr-2 whitespace-nowrap text-sm font-bold tnum">Выбрано: {ids.length}</span>
          <button
            className="island-btn !w-auto gap-1.5 px-3 text-sm font-semibold"
            aria-label={allVisiblePicked ? "Снять выбор со всех" : "Выбрать все станции из списка"}
            onClick={() => setPicked(allVisiblePicked ? new Set() : new Set(list.map((s) => s.id)))}
          >
            <CheckSquare size={16} /> <span className="hidden sm:inline">{allVisiblePicked ? "Снять все" : "Выбрать все"}</span>
          </button>
          <button
            className="island-btn !w-auto gap-1.5 px-3 text-sm font-semibold disabled:opacity-40"
            disabled={!ids.length}
            onClick={() => {
              // аудит №104: тост уже показывает handleFavMany — здесь дубликат убран
              p.onFavMany(ids, true);
            }}
          >
            <Heart size={16} /> <span className="hidden sm:inline">В избранное</span>
          </button>
          <button className="island-btn !w-auto gap-1.5 px-3 text-sm font-semibold disabled:opacity-40" disabled={!ids.length} onClick={() => p.onFavMany(ids, false)}>
            <HeartOff size={16} /> <span className="hidden sm:inline">Убрать</span>
          </button>
          <button
            className="island-btn !w-auto gap-1.5 px-3 text-sm font-semibold disabled:opacity-40"
            disabled={!ids.length || !online || !!checking}
            aria-label="Проверить доступность станций"
            onClick={() => void runSelectedCheck()}
          >
            {checking ? <Loader2 size={16} className="animate-spin" /> : <Activity size={16} />}
            <span className="hidden sm:inline">{checking ? `${checking.done}/${checking.total}` : "Проверить"}</span>
          </button>
          <button className="island-btn !w-auto gap-1.5 px-3 text-sm font-semibold disabled:opacity-40" disabled={!ids.length} onClick={exportSelectedM3U} aria-label="Экспорт выбранных в M3U">
            <Download size={16} /> <span className="hidden sm:inline">M3U</span>
          </button>
          <button
            type="button"
            className="island-btn !w-auto gap-1.5 px-3 text-sm font-semibold disabled:opacity-40"
            disabled={!ids.length}
            onClick={() => {
              const selected = list.filter((s) => picked.has(s.id));
              if (!selected.length) return;
              openPicker({
                items: selected.map(stationToItem),
                suggest: activeFolder?.name ?? "Избранные станции",
                cover: selected[0]?.logo,
              });
              exitSelect();
            }}
            aria-label="Добавить выбранные станции в плейлист"
          >
            <ListPlus size={16} /> <span className="hidden sm:inline">В плейлист</span>
          </button>
          <button
            className="island-btn !w-auto gap-1.5 px-3 text-sm font-semibold disabled:opacity-40"
            disabled={!ids.length}
            onClick={() => setToFolderOpen(true)}
            aria-label="Положить выбранные станции в папку"
          >
            <Folder size={16} /> <span className="hidden sm:inline">В папку</span>
          </button>
          {activeFolder && pickedInFolder > 0 && (
            <button
              className="island-btn !w-auto gap-1.5 px-3 text-sm font-semibold disabled:opacity-40"
              onClick={() => void removeSelectedFromFolder(activeFolder)}
              aria-label={`Убрать выбранные из папки ${activeFolder.name}`}
            >
              <FolderMinus size={16} /> <span className="hidden sm:inline">Из папки</span>
            </button>
          )}
          {/* Аудит UX: удаление без ConfirmDialog — тост «Вернуть» даёт откат массового удаления */}
          <button className="island-btn !w-auto gap-1.5 px-3 text-sm font-semibold !text-bad disabled:opacity-40" disabled={!picked.size} onClick={() => {
            const doomed = [...ids];
            exitSelect();
            p.onDelete(doomed);
          }} aria-label="Удалить выбранные станции">
            <Trash2 size={16} />
          </button>
        </div>
      </div>

      {/* подсказка про долгий тап — один раз */}
      {showLongPressHint && stations.length > 0 && !selecting && (
        <button
          type="button"
          onClick={dismissLongPressHint}
          className="flex w-full items-center gap-2 rounded-2xl border border-line bg-surface-2/60 px-3.5 py-2.5 text-left text-xs font-semibold text-muted transition hover:text-ink"
        >
          <CheckSquare size={14} className="shrink-0 text-tint" />
          Зажмите карточку, чтобы выбрать несколько станций
          <X size={14} className="ml-auto shrink-0 opacity-60" />
        </button>
      )}

      {/* модал «Папки каталога»: создать/удалить */}
      <Modal open={foldersOpen} onClose={() => setFoldersOpen(false)} size="sm" title="Папки каталога" eyebrow="Каталог">
        <div className="space-y-3 px-5 pb-5 md:px-6">
          <div className="flex gap-2">
            <input
              className="input min-w-0 flex-1"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void createFolderInModal(); }}
              placeholder="Название папки"
              maxLength={40}
              aria-label="Название новой папки"
            />
            <button type="button" className="btn btn-tint shrink-0" disabled={!newFolderName.trim()} onClick={() => void createFolderInModal()}>
              <Plus size={16} /> Создать
            </button>
          </div>
          {folders.length === 0 ? (
            <p className="text-sm text-muted">Папок пока нет. Создайте папку, затем в режиме выбора нажмите «В папку».</p>
          ) : (
            <ul className="divide-y divide-line/60">
              {folders.map((f) => {
                const editing = renamingFolder?.id === f.id;
                const commitRename = async () => {
                  const nextName = renamingFolder?.name.trim() ?? "";
                  setRenamingFolder(null);
                  if (!nextName || nextName === f.name) return;
                  try {
                    await renameStationFolder(f.id, nextName);
                    toast(`Папка переименована в «${nextName}»`, "ok");
                  } catch {
                    toast("Не удалось переименовать папку", "error");
                  }
                };
                return (
                  <li key={f.id} className="flex items-center gap-2 py-2.5">
                    <Folder size={16} className="shrink-0 text-tint" />
                    {editing ? (
                      <>
                        <input
                          className="input h-9 min-w-0 flex-1 text-sm"
                          value={renamingFolder.name}
                          onChange={(e) => setRenamingFolder({ id: f.id, name: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void commitRename();
                            if (e.key === "Escape") setRenamingFolder(null);
                          }}
                          maxLength={40}
                          autoFocus
                          aria-label="Новое название папки"
                        />
                        <button
                          type="button"
                          className="island-btn !h-9 !w-9 shrink-0 !text-ok sm:!h-8 sm:!w-8"
                          aria-label="Сохранить название папки"
                          onClick={() => void commitRename()}
                        >
                          <Check size={15} />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="min-w-0 flex-1 truncate text-left text-sm font-semibold"
                          onClick={() => { setFolderFilter(f.id); setFoldersOpen(false); }}
                        >
                          {f.name} <span className="font-normal opacity-60">{folderCount(f.id)}</span>
                        </button>
                        <button
                          type="button"
                          className="island-btn !h-9 !w-9 shrink-0 sm:!h-8 sm:!w-8"
                          aria-label={`Переименовать папку ${f.name}`}
                          title="Переименовать папку"
                          onClick={() => setRenamingFolder({ id: f.id, name: f.name })}
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          type="button"
                          className="island-btn !h-9 !w-9 shrink-0 !text-bad sm:!h-8 sm:!w-8"
                          aria-label={`Удалить папку ${f.name}`}
                          title="Удалить папку (станции останутся в каталоге)"
                          onClick={() => setConfirmDeleteFolder(f)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Modal>

      {/* модал «В папку» для выбранных */}
      <Modal open={toFolderOpen} onClose={() => setToFolderOpen(false)} size="sm" title={`В папку (${picked.size})`} eyebrow="Каталог">
        <div className="space-y-3 px-5 pb-5 md:px-6">
          {folders.length === 0 && (
            <p className="text-sm text-muted">Папок пока нет — создайте первую:</p>
          )}
          {folders.length > 0 && (
            <ul className="divide-y divide-line/60">
              {folders.map((f) => (
                <li key={f.id}>
                  <button
                    type="button"
                    onClick={() => void putSelectedInFolder(f)}
                    className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left text-sm font-semibold transition hover:bg-surface-2"
                  >
                    <FolderOpen size={16} className="shrink-0 text-tint" />
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    <span className="text-xs opacity-60">{folderCount(f.id)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2 border-t border-line/60 pt-3">
            <input
              className="input min-w-0 flex-1"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void createFolderFromSelection(); }}
              placeholder="Новая папка…"
              maxLength={40}
              aria-label="Название новой папки"
            />
            <button type="button" className="btn btn-tint shrink-0" disabled={!newFolderName.trim()} onClick={() => void createFolderFromSelection()}>
              <FolderPlus size={16} /> Создать
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!confirmDeleteFolder}
        onClose={() => setConfirmDeleteFolder(null)}
        title="Удалить папку?"
        text={confirmDeleteFolder ? `Папка «${confirmDeleteFolder.name}» будет удалена. Станции останутся в каталоге.` : ""}
        confirm="Удалить"
        onConfirm={() => {
          if (confirmDeleteFolder) void removeFolder(confirmDeleteFolder);
          setConfirmDeleteFolder(null);
        }}
      />
    </div>
  );
});
