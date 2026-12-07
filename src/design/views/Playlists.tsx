import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown, ArrowLeft, ArrowUp, Check, Disc3, Download, Ellipsis, FolderPlus, Grid3x3, Headphones, ImagePlus, LayoutGrid, List, ListMusic, ListX, Loader2, Mic2, Music2, Pause, Pencil, Play, Plus, RefreshCw, Rows3, Shuffle, Trash2, Upload, X,
} from "lucide-react";
import { cn } from "../../utils/cn";
import type { ViewProps } from "../contracts";
import type { Playlist, PlaylistItem } from "../types";
import { dropStep, pushStep } from "../../lib/appHistory";
import { imageFileToDataUrl } from "../../lib/images";
import { addLocalFiles } from "../../lib/localFiles";
import { download as downloadFile } from "../../lib/m3u";
import {
  addItems,
  cancelDownloads,
  createPlaylist,
  downloadable,
  downloadItems,
  exportPlaylistM3U,
  playableOffline,
  refreshFollow,
  removeOffline,
  useDownloads,
} from "../../lib/playlists";
import { Cover } from "../ui/Cover";
import { ConfirmDialog, Modal, toast } from "../ui/Modal";
import { PlCover, PlaylistCard, PlaylistCompactCard, PlaylistRow, isPodcast, offlineCount } from "../ui/Playlist";
import { Chip, EmptyState, Eq, Field, PageHeader, SearchInput, Segmented } from "../ui/primitives";
import { fmtClock, fmtDuration, plural } from "../util";

type PlaylistsViewMode = "grid" | "compact" | "list";
type TracksViewMode = "comfortable" | "compact";
const PLAYLISTS_VIEW_KEY = "pr.playlistsView";
const TRACKS_VIEW_KEY = "pr.playlistTracksView";
const readSaved = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  try {
    const v = localStorage.getItem(key) as T | null;
    if (v && allowed.includes(v)) return v;
  } catch { /* ignore */ }
  return fallback;
};

export interface PlaylistsProps extends ViewProps {
  playlists: Playlist[];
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

type Filter = "all" | "music" | "podcast" | "offline" | "follow";
const FILTERS: [Filter, string][] = [
  ["all", "Все плейлисты"],
  ["music", "Музыка"],
  ["podcast", "Подкасты"],
  ["offline", "Есть офлайн"],
  ["follow", "Подписки"],
];

export function Playlists(p: PlaylistsProps) {
  const { playlists, go, nowItemId, nowPlaying, cachedIds } = p;
  const [openId, setOpenIdState] = useState<string | null>(p.initialOpenId ?? null);
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setViewState] = useState<PlaylistsViewMode>(() => readSaved(PLAYLISTS_VIEW_KEY, ["grid", "compact", "list"] as const, "grid"));
  const setView = (next: PlaylistsViewMode) => {
    setViewState(next);
    try { localStorage.setItem(PLAYLISTS_VIEW_KEY, next); } catch { /* ignore */ }
  };
  const [editor, setEditor] = useState<{ id?: string; name: string; desc: string; cover?: string | null } | null>(null);
  const [importingLocal, setImportingLocal] = useState(false);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (p.initialOpenId !== undefined) setOpenIdState(p.initialOpenId);
  }, [p.initialOpenId]);

  const setOpenId = (id: string | null) => {
    setOpenIdState(id);
    p.onOpenChange?.(id);
  };

  const open = playlists.find((x) => x.id === openId) ?? null;
  const setOpenRef = useRef(setOpenId);
  setOpenRef.current = setOpenId;

  useEffect(() => {
    if (!open) return;
    const stepId = pushStep(() => setOpenRef.current(null));
    return () => dropStep(stepId);
  }, [open?.id]);

  const visible = useMemo(
    () =>
      playlists.filter(
        (pl) =>
          filter === "all" ||
          (filter === "music" && !isPodcast(pl)) ||
          (filter === "podcast" && isPodcast(pl)) ||
          (filter === "offline" && offlineCount(pl, cachedIds) > 0) ||
          (filter === "follow" && !!pl.follow)
      ),
    [playlists, cachedIds, filter]
  );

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
          setOpenId(existing.id);
          toast(`Добавлено в «Свои песни»: ${added}`, "ok");
        } else {
          const created = await createPlaylist("Свои песни", items, { desc: "Аудиофайлы с этого устройства" });
          setOpenId(created.id);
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

  const editorModal = (
    <Modal
      open={!!editor}
      onClose={() => setEditor(null)}
      size="md"
      title={editor?.id ? "Изменить плейлист" : "Новый плейлист"}
      footer={
        <div className="flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setEditor(null)}>Отмена</button>
          <button
            className="btn btn-ink"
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
              autoFocus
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

  if (open) {
    return (
      <>
        <PlaylistDetail
          {...p}
          pl={open}
          onBack={() => setOpenId(null)}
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

      <PageHeader
        eyebrow="Музыка, подкасты, свои файлы"
        title="Плейлисты"
        subtitle={`Подкасты, песни и свои файлы. ${playlists.length} ${plural(playlists.length, "плейлист", "плейлиста", "плейлистов")}`}
        actions={
          <>
            <button className="btn btn-ghost btn-sm" disabled={importingLocal} onClick={() => audioInputRef.current?.click()}>
              {importingLocal ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} <span className="hidden sm:inline">Свои песни</span>
            </button>
            <button className="btn btn-tint btn-sm" onClick={() => setEditor({ name: "", desc: "" })}>
              <Plus size={17} strokeWidth={2.4} /> Новый
            </button>
          </>
        }
      />

      <div className="grid grid-cols-3 gap-3">
        {(
          [
            [Upload, "Свои песни", "Файлы с устройства, сразу офлайн", () => audioInputRef.current?.click()],
            [Mic2, "Подкасты", "Серии и автоматические подписки", () => go("discover")],
            [Disc3, "Музыка офлайн", "Шансон, джаз, эстрада и другое", () => go("discover")],
          ] as const
        ).map(([I, t, d, run], i) => (
          <button key={t} onClick={run} className="card card-hover rise p-3.5 text-left md:p-4" style={{ ["--i" as string]: i }}>
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-tint text-tint-ink">
              <I size={19} />
            </span>
            <span className="mt-2.5 block text-sm font-bold">{t}</span>
            <span className="mt-0.5 hidden text-xs leading-snug text-muted sm:block">{d}</span>
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2.5">
        <div className="-ml-4 flex min-w-0 flex-1 gap-2 overflow-x-auto pl-4 pr-1 no-scrollbar lg:ml-0 lg:pl-0">
          {FILTERS.map(([id, l]) => (
            <Chip key={id} active={filter === id} onClick={() => setFilter(id)}>
              {l}
            </Chip>
          ))}
        </div>
        {playlists.length > 0 && (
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
        )}
      </div>

      {playlists.length === 0 ? (
        <EmptyState
          icon={ListMusic}
          title="Здесь будут ваши плейлисты"
          text="Соберите серии любимых подкастов, подпишитесь на шоу или добавьте свои песни — всё это играет и без интернета."
        >
          <button className="btn btn-ink" onClick={() => setEditor({ name: "", desc: "" })}>
            <FolderPlus size={17} /> Создать плейлист
          </button>
        </EmptyState>
      ) : visible.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line p-8 text-center text-sm text-muted">В этом фильтре пока пусто.</div>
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
              onPlay={() => p.onPlayItem(pl, pl.items[0])}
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
              onPlay={() => p.onPlayItem(pl, pl.items[0])}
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
              onPlay={() => p.onPlayItem(pl, pl.items[0])}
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
      <p className="text-sm text-muted">Больше музыки и подкастов — в «Обзоре»: подкасты по сериям, коллекции песен для скачивания.</p>
      {editorModal}
    </div>
  );
}

function PlaylistDetail({
  pl,
  onBack,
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
  onBack: () => void;
  onEdit: () => void;
  onAddLocalFiles: (files: FileList | null) => Promise<void>;
  importingLocal: boolean;
}) {
  const [q, setQ] = useState("");
  const [tracksView, setTracksViewState] = useState<TracksViewMode>(() => readSaved(TRACKS_VIEW_KEY, ["comfortable", "compact"] as const, "comfortable"));
  const setTracksView = (next: TracksViewMode) => {
    setTracksViewState(next);
    try { localStorage.setItem(TRACKS_VIEW_KEY, next); } catch { /* ignore */ }
  };
  const [actions, setActions] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [reorder, setReorder] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const localRef = useRef<HTMLInputElement>(null);
  const dl = useDownloads();

  const total = pl.items.reduce((a, i) => a + (i.duration ?? 0), 0);
  const items = pl.items.filter((i) => !q || `${i.title} ${i.subtitle ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  const off = offlineCount(pl, cachedIds);
  const todoDownload = downloadable(pl.items, cachedIds);
  const canDownloadAny = pl.items.some((i) => !i.local && i.kind === "vod");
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
        onChange={(e) => {
          void onAddLocalFiles(e.target.files);
          e.currentTarget.value = "";
        }}
      />

      <button onClick={onBack} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted transition hover:text-ink">
        <ArrowLeft size={17} /> Плейлисты
      </button>

      <section className="rise flex flex-col gap-5 sm:flex-row sm:items-end sm:gap-7">
        <PlCover pl={pl} size={176} className="!size-36 shrink-0 shadow-[0_28px_50px_-24px_rgb(0_0_0/0.5)] sm:!size-44" />
        <div className="min-w-0 flex-1">
          <div className="eyebrow mb-2">{pl.follow ? "Подписка на подкаст" : isPodcast(pl) ? "Подкасты" : "Плейлист"}</div>
          <h1 className="font-display text-[1.9rem] font-bold leading-[1.05] tracking-[-0.035em] md:text-5xl">{pl.name}</h1>
          {pl.desc && <p className="mt-2 max-w-xl text-sm text-muted">{pl.desc}</p>}
          <p className="mt-2 text-sm text-muted">
            {pl.items.length} {plural(pl.items.length, "трек", "трека", "треков")}
            {total ? ` · ${fmtDuration(total)}` : ""}
            {off > 0 && (
              <span className="ml-2 inline-flex items-center gap-1 text-ok">
                <Download size={13} /> {off === pl.items.length ? "всё офлайн" : `офлайн ${off}/${pl.items.length}`}
              </span>
            )}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              className="btn btn-ink btn-lg btn-pill"
              disabled={!pl.items.length}
              onClick={() => onPlayItem(pl, pl.items.find((i) => i.id === nowItemId) ?? pl.items[0])}
            >
              {inListPlaying ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} />}
              {inListPlaying ? "Пауза" : "Слушать"}
            </button>
            {pl.items.length > 1 && (
              <button className="btn btn-ghost btn-lg btn-pill" onClick={() => onPlayItem(pl, undefined, true)}>
                <Shuffle size={17} /> Перемешать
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
                  {allVodDownloaded ? <Check size={17} className="text-ok" /> : isDownloadingThis ? <Loader2 size={17} className="animate-spin" /> : <Download size={17} />}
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
            <button className="btn btn-ghost btn-lg btn-pill btn-icon" aria-label="Добавить файлы" title="Добавить файлы с устройства" disabled={importingLocal} onClick={() => localRef.current?.click()}>
              {importingLocal ? <Loader2 size={17} className="animate-spin" /> : <Upload size={17} />}
            </button>
            <button className="btn btn-ghost btn-lg btn-pill btn-icon" aria-label="Действия" onClick={() => setActions(true)}>
              <Ellipsis size={19} />
            </button>
          </div>
        </div>
      </section>

      {pl.items.length === 0 ? (
        <EmptyState icon={ListX} title="Плейлист пуст" text="Добавляйте станции, серии и песни из плеера, «Обзора», каталога или загрузите свои файлы.">
          <button className="btn btn-ink" onClick={() => localRef.current?.click()}>
            <Upload size={17} /> Выбрать файлы с устройства
          </button>
        </EmptyState>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2.5">
            <SearchInput value={q} onChange={setQ} placeholder="Найти в плейлисте" className="min-w-0 flex-1 max-w-md" />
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
          <ul className="card divide-y divide-line/60 p-1.5">
            {items.map((it, n) => {
              const current = it.id === nowItemId;
              const playing = current && !!nowPlaying;
              const itemOffline = playableOffline(it, cachedIds);
              const itemVod = !it.local && it.kind === "vod";
              const fallbackIcon = it.local ? "g:headphones" : isPodcast(pl) ? "g:podcast" : "g:music2";
              return (
                <li
                  key={it.id}
                  className={cn(
                    "row-hover group flex items-center gap-2.5 rounded-2xl px-2.5 rise sm:gap-3",
                    tracksView === "compact" ? "py-1.5" : "py-2",
                    current && "bg-tint-soft"
                  )}
                  style={{ ["--i" as string]: Math.min(n, 12) }}
                >
                  <span className={cn("w-5 shrink-0 text-center text-xs font-semibold text-muted tnum", tracksView === "comfortable" && "hidden sm:block sm:text-sm")}>
                    {current ? <Eq active={playing} className="text-accent" /> : n + 1}
                  </span>
                  <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => onPlayItem(pl, it)}>
                    {tracksView === "comfortable" && (
                      <Cover s={{ name: it.title, logo: it.logo, icon: fallbackIcon }} size={48} radius={24} playing={playing} />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate font-semibold", tracksView === "compact" ? "text-[0.88rem]" : "text-[0.95rem]")}>{it.title}</span>
                      <span className="block truncate text-xs text-muted">
                        {[it.subtitle, it.date ? new Date(it.date).toLocaleDateString("ru", { day: "numeric", month: "short" }) : ""].filter(Boolean).join(" · ") || "—"}
                      </span>
                    </span>
                  </button>
                  {itemOffline && <Download size={14} className="shrink-0 text-ok" aria-label={it.local ? "Файл на устройстве" : "Скачано"} />}
                  <span className={cn("shrink-0 text-right text-xs text-muted tnum", tracksView === "compact" ? "w-11" : "hidden w-14 sm:block")}>
                    {it.duration ? fmtClock(it.duration) : ""}
                  </span>
                  <div className="flex items-center gap-0.5 sm:gap-1">
                    {reorder ? (
                      <>
                        <button className="btn btn-ghost btn-icon btn-sm" disabled={n === 0} onClick={() => onMoveItem(pl.id, it.id, -1)} aria-label="Выше">
                          <ArrowUp size={16} />
                        </button>
                        <button className="btn btn-ghost btn-icon btn-sm" disabled={n === items.length - 1} onClick={() => onMoveItem(pl.id, it.id, 1)} aria-label="Ниже">
                          <ArrowDown size={16} />
                        </button>
                      </>
                    ) : (
                      <>
                        {itemVod && !itemOffline && online && (
                          <button
                            className="grid h-8 w-8 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink sm:h-9 sm:w-9"
                            aria-label="Скачать"
                            onClick={() => void downloadItems(pl.id, [it], it.title)}
                          >
                            <Download size={15} />
                          </button>
                        )}
                        <button
                          className="grid h-8 w-8 place-items-center rounded-full text-muted transition hover:bg-bad/10 hover:text-bad sm:h-9 sm:w-9"
                          aria-label={`Убрать «${it.title}»`}
                          onClick={() => onRemoveItem(pl.id, it.id)}
                        >
                          <X size={15} />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {reorder && (
            <button className="btn btn-ink btn-sm" onClick={() => setReorder(false)}>
              <Check size={16} /> Закончить менять порядок
            </button>
          )}
        </>
      )}

      <Modal open={actions} onClose={() => setActions(false)} size="sm" title="Действия с плейлистом">
        <div className="space-y-1 p-3 pb-6">
          {(
            [
              [Pencil, "Изменить название и обложку", () => { setActions(false); onEdit(); }],
              [Upload, "Добавить файлы с устройства", () => { setActions(false); localRef.current?.click(); }],
              [ArrowDown, reorder ? "Закончить менять порядок" : "Изменить порядок треков", () => { setReorder(!reorder); setActions(false); }],
              [Headphones, "Удалить загрузки", () => void handleRemoveDownloads()],
              [Music2, "Экспорт в M3U", handleExportM3U],
            ] as const
          ).map(([I, l, run]) => (
            <button key={l} onClick={run} className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left text-[0.95rem] font-semibold transition hover:bg-surface-2 active:scale-[0.98]">
              <I size={19} className="text-muted" /> {l}
            </button>
          ))}
          <button onClick={() => { setActions(false); setConfirm(true); }} className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left text-[0.95rem] font-semibold text-bad transition hover:bg-bad/10">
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
          onDelete(pl.id);
          onBack();
        }}
      />
    </div>
  );
}
