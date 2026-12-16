import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft, Check, ChevronDown, RotateCcw, Disc3, Download, ExternalLink, FileText, Globe2, Info, Link2, ListPlus, Loader2, Mic2, Package, Pause, Play, Plus, Search as SearchIcon, Shuffle, SlidersHorizontal, Sparkles, ThumbsUp, WifiOff, X,
} from "lucide-react";
import { cn } from "../../utils/cn";
import { useVirtualWindow } from "../ui/virtualWindow";
import type { ViewProps } from "../contracts";
import type { Draft, PlayStatus, PlaylistItem, Station } from "../types";
import type { FeedContentFilter } from "../../lib/infiniteFeed";
import { InfiniteFeed } from "./InfiniteFeedView";
import { useOverlayStep } from "../../lib/appHistory";
import {
  ARCHIVE_GENRES,
  COLLECTIONS,
  albumTracks,
  ensureAlbumMeta,
  searchAlbums,
  searchTextAlbums,
  type Album,
  type AlbumContents,
  type Collection,
} from "../../lib/archive";
import { audiusCanDownload, searchAudiusTracks } from "../../lib/audius";
import { searchCommonsTracks } from "../../lib/commons";
import type { DiscoveredMusicTrack } from "../../lib/discoveredMusic";
import { importUrl } from "../../lib/importer";
import { searchOpenverseTracks } from "../../lib/openverse";
import { PACKS, type Pack } from "../../lib/packs";
import { gotoPlaylist, openPicker } from "../../lib/picker";
import { player } from "../../lib/player";
import { itemToStation } from "../../lib/playlistModel";
import { createPlaylist, deletePlaylist, listPlaylists, stationToItem } from "../../lib/playlists";
import { episodeToItem, playEpisodes, searchEpisodes, showEpisodes, type Episode } from "../../lib/podcasts";
import {
  catalogViaLabel,
  lastCatalogVia,
  loadCountries,
  loadLanguages,
  onCatalogVia,
  registerClick,
  searchStationsPage,
  type CountryInfo,
  type Found,
  type LangInfo,
  type Order,
} from "../../lib/radiobrowser";
import { fetchPlaylist, gardenSearch, loadPlaylistIndex, searchPodcasts, somaChannels, type PlaylistInfo, type Show } from "../../lib/sources";
import { Cover } from "../ui/Cover";
import { Modal, toast } from "../ui/Modal";
import { Chip, Disclosure, EmptyState, Eq, Field, PageHeader, SearchInput, Segmented, Select } from "../ui/primitives";
import { fmtClock, hueOf, plural } from "../util";
import type { CatalogVia } from "../../lib/radiobrowser";
import { safeStorage } from "../../lib/safeStorage";

type Sub = "feed" | "packs" | "search" | "podcasts" | "collections" | "playlists";
const TABS: [Sub, string, string, typeof Package][] = [
  ["feed", "Лента", "Подкасты и музыка", Sparkles],
  ["packs", "Паки", "Готовые подборки", Package],
  ["search", "Поиск станций", "Мировой каталог", Globe2],
  ["podcasts", "Подкасты", "Шоу и выпуски", Mic2],
  ["collections", "Музыка офлайн", "Скачать в плеер", Disc3],
  ["playlists", "Каталоги M3U", "Списки потоков со всего мира", FileText],
];

/** StrictMode дважды вызывает инициализаторы: читаем ключ, но НЕ съедаем его — очистка в effect. */
function readInitialDiscoverTab(): Sub {
  try {
    const requested = safeStorage.getItem("radio.discoverTab") as Sub | null;
    if (requested && TABS.some((t) => t[0] === requested)) return requested;
  } catch {
    /* ignore */
  }
  return "feed";
}

export interface DiscoverProps extends ViewProps {
  /** есть ли станция в каталоге пользователя (сравнение по url) */
  isAdded: (d: Draft) => boolean;
  onAddDrafts: (d: Draft[]) => void;
  onToggleDraft: (d: Draft) => void;
  onPreview: (d: Draft, list?: Draft[], sourceTitle?: string) => void;
  activeStation?: Station | null;
  playStatus?: PlayStatus;
  nowMetaTitle?: string | null;
  /** Открыть глобус с поиском города по запросу из ленты. */
  onGlobeSearch?: (query: string) => void;
  /** Поиск исполнителя из плеера/треков: вкладка ленты открывается с этим запросом. */
  feedSearch?: { q: string; nonce: number } | null;
  /** Персональные семена «Микса»: жанры избранных/недавних станций (англ. жанры Audius). */
  feedPersonal?: string[];
}

export function Discover(p: DiscoverProps) {
  const [sub, setSub] = useState<Sub>(readInitialDiscoverTab);
  const [feedPreset, setFeedPreset] = useState<FeedContentFilter>("all");

  useEffect(() => {
    safeStorage.removeItem("radio.discoverTab");
  }, []);

  useEffect(() => {
    if (p.feedSearch?.nonce) setSub("feed");
  }, [p.feedSearch?.nonce]);

  const jumpToFeed = (preset: FeedContentFilter) => {
    setFeedPreset(preset);
    setSub("feed");
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Откройте новое"
        title="Найти"
        subtitle="Бесконечная лента подкастов и офлайн-музыки, мировые радиостанции, паки и каталоги."
      />

      {/* Мобильная сетка разделов — симметричная сетка 2×3 без скрытой прокрутки */}
      <div className="grid grid-cols-2 gap-2 md:hidden" role="tablist" aria-label="Разделы обзора">
        {TABS.map(([id, label, hint, I], idx) => {
          const active = sub === id;
          const wide = idx === TABS.length - 1 && TABS.length % 2 === 1;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                if (id === "feed") setFeedPreset("all");
                setSub(id);
              }}
              className={cn(
                "flex items-center gap-2 rounded-2xl border p-2.5 text-left transition active:scale-[0.97]",
                wide && "col-span-2",
                active
                  ? "border-transparent bg-tint text-tint-ink shadow-[0_8px_20px_-10px_color-mix(in_oklab,var(--tint)_80%,transparent)]"
                  : "border-line bg-surface text-ink hover:bg-surface-2"
              )}
            >
              <span
                className={cn(
                  "grid h-8 w-8 shrink-0 place-items-center rounded-xl transition-colors",
                  active ? "bg-black/10 text-tint-ink" : "bg-tint-soft text-accent"
                )}
              >
                <I size={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.8rem] font-bold leading-tight">{label}</span>
                <span className={cn("mt-0.5 block truncate text-[0.68rem] leading-tight", active ? "opacity-75" : "text-muted")}>
                  {hint}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Планшет / десктоп: парящая полупрозрачная капсула без прямоугольной подложки */}
      <div className="sticky top-2 z-30 hidden overflow-x-auto py-1 no-scrollbar md:block" data-discover-tabs>
        <div
          className="seg seg-dock min-w-max"
          style={{ ["--n" as string]: TABS.length, ["--i" as string]: TABS.findIndex((t) => t[0] === sub) }}
          role="tablist"
          aria-label="Разделы обзора"
        >
          <span className="seg-thumb" />
          {TABS.map(([id, label, , I]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={sub === id}
              className="seg-btn !px-2.5 md:!text-[0.78rem] lg:!px-4.5 lg:!text-[0.85rem] xl:!px-3 xl:!text-[0.8rem]"
              onClick={() => {
                if (id === "feed") setFeedPreset("all");
                setSub(id);
              }}
            >
              <I size={16} /> {label}
            </button>
          ))}
        </div>
      </div>
      <div key={sub} className="page-enter">
        {sub === "feed" && (
          <InfiniteFeed
            online={p.online}
            cachedIds={p.cachedIds}
            activeStation={p.activeStation}
            playStatus={p.playStatus}
            initialContent={feedPreset}
            onGlobeSearch={p.onGlobeSearch}
            initialFeedQuery={p.feedSearch?.q}
            feedQueryNonce={p.feedSearch?.nonce}
            personalSeeds={p.feedPersonal}
          />
        )}
        {sub === "packs" && <Packs {...p} />}
        {sub === "search" && <WebSearch {...p} />}
        {sub === "podcasts" && <Podcasts {...p} onOpenFeed={() => jumpToFeed("podcasts")} />}
        {sub === "collections" && <Collections {...p} onOpenFeed={() => jumpToFeed("music")} />}
        {sub === "playlists" && <M3U {...p} />}
      </div>
    </div>
  );
}

const draftStation = (d: Draft): Station => ({
  id: d.id || "preview-" + (d.url || d.name || "st"),
  name: d.name ?? "Без названия",
  url: d.url ?? "",
  kind: d.kind ?? "http",
  genre: d.genre ?? "",
  mood: d.mood ?? "",
  city: d.city ?? "",
  tags: d.tags ?? [],
  icon: d.icon ?? "",
  note: d.note ?? "",
  bitrate: d.bitrate ?? 128,
  favorite: false,
  createdAt: 0,
  updatedAt: 0,
  plays: 0,
  totalSeconds: 0,
  logo: d.logo,
});

const normDraftUrl = (u?: string | null) => (u ?? "").trim().replace(/\/+$/, "").toLowerCase();

function DraftRow({
  d,
  p,
  list,
  sourceTitle,
  extra,
  i = 0,
}: {
  d: Draft;
  p: DiscoverProps;
  list?: Draft[];
  sourceTitle?: string;
  extra?: ReactNode;
  i?: number;
}) {
  const added = p.isAdded(d);
  const dUrl = normDraftUrl(d.url);
  const isCurrent =
    !!p.activeStation &&
    !p.activeStation.id.startsWith("ambient:") &&
    ((!!d.id && p.activeStation.id === d.id) || (!!dUrl && normDraftUrl(p.activeStation.url) === dUrl));
  const status: PlayStatus = isCurrent ? (p.playStatus ?? "idle") : "idle";
  const isLoading = status === "loading";
  const isPlaying = status === "playing";
  const isPaused = status === "paused";
  const isError = status === "error";
  const metaLine = [d.genre, d.city, d.bitrate ? `${d.bitrate} кбит/с` : ""].filter(Boolean).join(" · ");

  const triggerPlay = () => {
    if (d.id?.startsWith("rb-") && !isCurrent) registerClick(d.id);
    p.onPreview(d, list, sourceTitle);
  };

  return (
    <div
      className={cn(
        "row-hover group flex items-center gap-2 rounded-2xl px-2.5 py-2 transition-colors sm:gap-3 rise",
        isCurrent && (isError ? "bg-bad/8 ring-1 ring-bad/30" : "bg-tint-soft ring-1 ring-accent/25")
      )}
      style={{ ["--i" as string]: Math.min(i, 10) }}
    >
      <button
        type="button"
        onClick={triggerPlay}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left sm:gap-3"
        aria-label={isPlaying ? `Пауза ${d.name}` : `Слушать ${d.name}`}
      >
        <span className="relative shrink-0">
          <Cover s={draftStation(d)} size={44} radius={26} playing={isPlaying} />
          {isPlaying && (
            <span className="absolute inset-0 grid place-items-center rounded-[26%] bg-black/45 text-white">
              <Eq active className="!h-3.5 text-white" />
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.9rem] font-semibold sm:text-[0.93rem]">{d.name}</span>
          {isLoading ? (
            <span className="mt-0.5 block truncate text-xs font-medium text-accent">Подключаемся…</span>
          ) : isPlaying ? (
            <span className="mt-0.5 block truncate text-xs font-medium text-ok">
              В эфире{p.nowMetaTitle ? ` · ${p.nowMetaTitle}` : metaLine ? ` · ${metaLine}` : ""}
            </span>
          ) : isPaused ? (
            <span className="mt-0.5 block truncate text-xs font-medium text-muted">На паузе</span>
          ) : isError ? (
            <span className="mt-0.5 block truncate text-xs font-medium text-bad">Поток не ответил · повторить</span>
          ) : (
            <span className="mt-0.5 block truncate text-xs text-muted">{metaLine || "Прямой эфир"}</span>
          )}
        </span>
      </button>
      {extra}
      <button
        type="button"
        onClick={triggerPlay}
        aria-label={isPlaying ? `Поставить на паузу ${d.name}` : `Включить ${d.name}`}
        className={cn(
          "grid h-9 w-9 shrink-0 place-items-center rounded-full transition active:scale-90",
          isCurrent
            ? isError
              ? "bg-bad/15 text-bad"
              : "bg-tint text-tint-ink shadow-sm"
            : "bg-surface-2 text-ink hover:bg-tint hover:text-tint-ink"
        )}
      >
        {isLoading ? (
          <Loader2 size={15} className="animate-spin" />
        ) : isPlaying ? (
          <Pause size={15} fill="currentColor" strokeWidth={0} />
        ) : (
          <Play size={15} fill="currentColor" strokeWidth={0} className="ml-0.5" />
        )}
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-icon btn-sm hidden sm:inline-flex"
        title="Добавить в плейлист"
        aria-label="Добавить в плейлист"
        onClick={() => openPicker({ items: [stationToItem(draftStation(d))], suggest: d.genre || "Радио" })}
      >
        <ListPlus size={15} />
      </button>
      <button
        type="button"
        onClick={() => p.onToggleDraft(d)}
        title={added ? "Нажмите, чтобы убрать станцию из каталога" : "Добавить станцию в каталог"}
        aria-pressed={added}
        className={cn("btn btn-sm shrink-0 !px-2.5 sm:!px-3.5", added ? "btn-soft !border-ok/35" : "btn-ghost")}
      >
        {added ? (
          <>
            <Check size={14} className="text-ok" /> <span className="text-xs sm:text-[0.82rem]">В каталоге</span>
          </>
        ) : (
          <>
            <Plus size={14} /> <span className="text-xs sm:text-[0.82rem]">В каталог</span>
          </>
        )}
      </button>
    </div>
  );
}

/* ------------------------------- Паки ------------------------------- */
const CURATOR_PACK_IDS = new Set(["somafm", "curators"]);

function packKind(pk: Pack): "genres" | "countries" | "curators" {
  if (pk.group === "Страны") return "countries";
  if (CURATOR_PACK_IDS.has(pk.id)) return "curators";
  return "genres";
}

function packTopGenres(pk: Pack, max = 3): string[] {
  const counts = new Map<string, number>();
  for (const s of pk.stations) {
    if (s.genre) counts.set(s.genre, (counts.get(s.genre) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([g]) => g);
}

function Packs(p: DiscoverProps) {
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"all" | "genres" | "countries" | "curators">("all");
  const [selectedGenre, setSelectedGenre] = useState<string | null>(null);
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const genreStats = useMemo(() => {
    const seenByGenre = new Map<string, Map<string, Draft>>();
    for (const pk of PACKS) {
      for (const s of pk.stations) {
        const g = s.genre?.trim();
        if (!g) continue;
        const key = (s.url ?? s.name ?? "").trim().toLowerCase();
        if (!key) continue;
        let bucket = seenByGenre.get(g);
        if (!bucket) {
          bucket = new Map();
          seenByGenre.set(g, bucket);
        }
        if (!bucket.has(key)) bucket.set(key, s);
      }
    }
    return [...seenByGenre.entries()]
      .map(([genre, map]) => ({ genre, stations: [...map.values()], count: map.size }))
      .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre, "ru"));
  }, []);

  const countryPacks = useMemo(() => PACKS.filter((pk) => pk.group === "Страны"), []);

  const activeGenreEntry = useMemo(
    () => (mode === "genres" && selectedGenre ? genreStats.find((g) => g.genre === selectedGenre) ?? null : null),
    [mode, selectedGenre, genreStats]
  );

  const filteredGenreStations = useMemo(() => {
    if (!activeGenreEntry) return [];
    const needle = q.trim().toLowerCase();
    if (!needle) return activeGenreEntry.stations;
    return activeGenreEntry.stations.filter((s) =>
      `${s.name ?? ""} ${s.city ?? ""} ${s.mood ?? ""} ${(s.tags ?? []).join(" ")} ${s.note ?? ""}`.toLowerCase().includes(needle)
    );
  }, [activeGenreEntry, q]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return PACKS.filter((pk) => {
      const kind = packKind(pk);
      if (mode === "genres") {
        if (kind !== "genres") return false;
        if (selectedGenre && !pk.stations.some((s) => s.genre === selectedGenre)) return false;
      } else if (mode === "countries") {
        if (kind !== "countries") return false;
        if (selectedCountry && pk.id !== selectedCountry) return false;
      } else if (mode === "curators") {
        if (kind !== "curators") return false;
      }
      if (!needle) return true;
      return `${pk.title} ${pk.desc} ${pk.stations.map((s) => `${s.name ?? ""} ${s.genre ?? ""} ${s.city ?? ""}`).join(" ")}`
        .toLowerCase()
        .includes(needle);
    });
  }, [mode, selectedGenre, selectedCountry, q]);

  const handleModeChange = (next: "all" | "genres" | "countries" | "curators") => {
    setMode(next);
    if (next !== "genres") setSelectedGenre(null);
    if (next !== "countries") setSelectedCountry(null);
  };

  const addDraftList = (drafts: Draft[], emptyMsg = "Все станции этого набора уже в каталоге") => {
    const n = drafts.filter((s) => !p.isAdded(s));
    if (!n.length) {
      toast(emptyMsg, "info");
      return;
    }
    p.onAddDrafts(n);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <SearchInput className="min-w-[14rem] flex-1" value={q} onChange={setQ} placeholder="Найти пак, жанр, страну или станцию" />
        <Segmented
          className="w-full sm:w-auto"
          value={mode}
          onChange={handleModeChange}
          ariaLabel="Тип паков"
          options={[
            { id: "all", label: "Все паки" },
            { id: "genres", label: "По жанрам" },
            { id: "countries", label: "По странам" },
            { id: "curators", label: "Сети" },
          ]}
        />
      </div>

      {mode === "genres" && (
        <div className="card rise space-y-3 p-3.5 md:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="eyebrow">Жанровый навигатор</div>
              <p className="mt-0.5 text-xs text-muted">
                Выберите жанр, чтобы собрать все подходящие станции из всех паков сразу или отфильтровать тематические подборки.
              </p>
            </div>
            {selectedGenre && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedGenre(null)}>
                Сбросить жанр
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Chip active={!selectedGenre} onClick={() => setSelectedGenre(null)}>
              Все жанровые паки <span className="opacity-60">{PACKS.filter((pk) => packKind(pk) === "genres").length}</span>
            </Chip>
            {genreStats.map((g) => (
              <Chip
                key={g.genre}
                tint
                active={selectedGenre === g.genre}
                onClick={() => setSelectedGenre(selectedGenre === g.genre ? null : g.genre)}
              >
                {g.genre} <span className="opacity-60">{g.count}</span>
              </Chip>
            ))}
          </div>
        </div>
      )}

      {mode === "countries" && (
        <div className="card rise space-y-2.5 p-3.5 md:p-4">
          <div className="eyebrow">Выбор страны</div>
          <div className="flex flex-wrap gap-2">
            <Chip active={!selectedCountry} onClick={() => setSelectedCountry(null)}>
              Все страны <span className="opacity-60">{countryPacks.length}</span>
            </Chip>
            {countryPacks.map((cp) => (
              <Chip
                key={cp.id}
                tint
                active={selectedCountry === cp.id}
                onClick={() => {
                  const next = selectedCountry === cp.id ? null : cp.id;
                  setSelectedCountry(next);
                  if (next) setOpen(next);
                }}
              >
                {cp.title} <span className="opacity-60">{cp.stations.length}</span>
              </Chip>
            ))}
          </div>
        </div>
      )}

      {activeGenreEntry && (
        <section
          className="hero-soft rise overflow-hidden rounded-[var(--r-card)]"
          style={{ ["--h" as string]: hueOf(activeGenreEntry.genre) }}
        >
          <div className="rings-bg p-4 md:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="eyebrow !text-current opacity-65">
                  Сводная волна жанра · {filteredGenreStations.length} {plural(filteredGenreStations.length, "станция", "станции", "станций")}
                </div>
                <h3 className="mt-1 font-display text-2xl font-bold leading-tight tracking-tight">{activeGenreEntry.genre}</h3>
                <p className="mt-1 text-sm opacity-75">
                  Все станции жанра «{activeGenreEntry.genre}», собранные из жанровых, страновых и кураторских паков.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {filteredGenreStations.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm bg-[oklch(0.2_0.05_var(--h))] text-[oklch(0.97_0.03_var(--h))] dark:bg-[oklch(0.96_0.04_var(--h))] dark:text-[oklch(0.22_0.05_var(--h))]"
                    onClick={() => p.onPreview(filteredGenreStations[0], filteredGenreStations, `Жанр: ${activeGenreEntry.genre}`)}
                  >
                    <Play size={14} fill="currentColor" strokeWidth={0} /> Слушать жанр
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm bg-current/12"
                  onClick={() => addDraftList(filteredGenreStations, "Все станции этого жанра уже в каталоге")}
                >
                  <ListPlus size={15} /> В каталог ({filteredGenreStations.filter((s) => !p.isAdded(s)).length})
                </button>
              </div>
            </div>
          </div>
          {filteredGenreStations.length > 0 ? (
            <div className="m-2 rounded-2xl bg-surface p-1.5 text-ink md:m-3 md:grid md:grid-cols-2">
              {filteredGenreStations.map((s, k) => (
                <DraftRow
                  key={(s.url || s.name || "") + k}
                  d={s}
                  p={p}
                  list={filteredGenreStations}
                  sourceTitle={`Жанр: ${activeGenreEntry.genre}`}
                  i={Math.min(k, 5)}
                />
              ))}
            </div>
          ) : (
            <div className="m-3 rounded-2xl bg-surface p-4 text-center text-sm text-muted">
              По запросу «{q}» в жанре «{activeGenreEntry.genre}» станций не нашлось.
            </div>
          )}
        </section>
      )}

      {list.length > 0 && (
        <div className="flex items-center justify-between px-0.5 text-xs font-semibold text-muted">
          <span>
            {mode === "genres"
              ? selectedGenre
                ? `Тематические паки с жанром «${selectedGenre}»: ${list.length}`
                : `Жанровые паки: ${list.length}`
              : mode === "countries"
                ? `Страновые подборки: ${list.length}`
                : mode === "curators"
                  ? `Независимые радиосети и кураторы: ${list.length}`
                  : `Все паки: ${list.length}`}
          </span>
          {(q || selectedGenre || selectedCountry || mode !== "all") && (
            <button
              type="button"
              className="pill-link"
              onClick={() => {
                setQ("");
                setMode("all");
                setSelectedGenre(null);
                setSelectedCountry(null);
              }}
            >
              Показать все паки
            </button>
          )}
        </div>
      )}

      <div className="grid gap-3.5 md:grid-cols-2 lg:grid-cols-3">
        {list.map((pk, i) => {
          const isOpen = open === pk.id || (mode === "countries" && selectedCountry === pk.id);
          const have = pk.stations.filter((s) => p.isAdded(s)).length;
          const kind = packKind(pk);
          const topGenres = packTopGenres(pk, 3);
          return (
            <section
              key={pk.id}
              className={cn("hero-soft rise overflow-hidden rounded-[var(--r-card)]", isOpen && "md:col-span-2 lg:col-span-3")}
              style={{ ["--h" as string]: pk.hue, ["--i" as string]: Math.min(i, 9) }}
            >
              <div className="rings-bg p-4 md:p-5">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="eyebrow !text-current opacity-60">
                      {kind === "countries" ? "Страна" : kind === "curators" ? "Кураторская сеть" : "Жанровый пак"} · {pk.stations.length}{" "}
                      {plural(pk.stations.length, "станция", "станции", "станций")}
                    </div>
                    <h3 className="mt-1 font-display text-xl font-bold leading-tight tracking-tight">{pk.title}</h3>
                    <p className="mt-1.5 text-sm leading-snug opacity-75">{pk.desc}</p>
                    {topGenres.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {topGenres.map((g) => (
                          <button
                            key={g}
                            type="button"
                            onClick={() => {
                              setMode("genres");
                              setSelectedGenre(g);
                            }}
                            className="rounded-full bg-current/10 px-2.5 py-0.5 text-[0.7rem] font-semibold transition hover:bg-current/20"
                            title={`Открыть все станции жанра «${g}»`}
                          >
                            {g}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex -space-x-2.5">
                    {pk.stations.slice(0, 3).map((s, idx) => (
                      <Cover key={(s.url || s.name || "") + idx} s={draftStation(s)} size={40} radius={30} className="ring-[3px] ring-[var(--hero-bg)]" />
                    ))}
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn btn-sm bg-[oklch(0.2_0.05_var(--h))] text-[oklch(0.97_0.03_var(--h))] dark:bg-[oklch(0.96_0.04_var(--h))] dark:text-[oklch(0.22_0.05_var(--h))]"
                    onClick={() => addDraftList(pk.stations)}
                  >
                    <ListPlus size={15} /> {have === pk.stations.length ? "Всё в каталоге" : `Добавить все (${pk.stations.length - have})`}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm bg-current/10"
                    onClick={() => p.onPreview(pk.stations[0], pk.stations, pk.title)}
                  >
                    <Play size={14} fill="currentColor" strokeWidth={0} /> Слушать
                  </button>
                  <button type="button" className="btn btn-sm bg-current/10" onClick={() => setOpen(isOpen ? null : pk.id)} aria-expanded={isOpen}>
                    Состав <ChevronDown size={15} className={cn("transition-transform duration-500", isOpen && "rotate-180")} />
                  </button>
                </div>
              </div>
              <div className="grid transition-[grid-template-rows] duration-500" style={{ gridTemplateRows: isOpen ? "1fr" : "0fr", transitionTimingFunction: "var(--ease)" }}>
                <div className="overflow-hidden">
                  <div className="m-2 rounded-2xl bg-surface p-1.5 text-ink md:m-3 md:grid md:grid-cols-2">
                    {pk.stations.map((s, k) => (
                      <DraftRow key={(s.url || s.name || "") + k} d={s} p={p} list={pk.stations} sourceTitle={pk.title} i={k} />
                    ))}
                  </div>
                </div>
              </div>
            </section>
          );
        })}
      </div>
      {list.length === 0 && !activeGenreEntry && <EmptyState icon={SearchIcon} title="Ничего не найдено" text="Попробуйте другой жанр, страну или название станции." />}
    </div>
  );
}

/* ---------------------------- Поиск станций ---------------------------- */
const QUICK_TAGS: [string, string][] = [
  ["jazz", "Джаз"],
  ["house", "Хаус"],
  ["80s", "Ретро"],
  ["pop", "Поп"],
  ["lofi", "Lo-Fi"],
  ["classic rock", "Классик-рок"],
  ["ambient", "Эмбиент"],
  ["synthwave", "Синтвейв"],
  ["classical", "Классика"],
];

/** Сценарий «нашёл с главной» (E0–E1): разовый handoff из HomeEmpty — pr.pendingSearch. */
function readPendingSearch(): { q?: string; tag?: string; country?: string } | null {
  try {
    const raw = safeStorage.getItem("pr.pendingSearch");
    if (!raw) return null;
    const v = JSON.parse(raw) as { q?: string; tag?: string; country?: string };
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

function WebSearch(p: DiscoverProps) {
  const [src, setSrc] = useState<"rb" | "rg" | "soma">("rb");
  const [via, setVia] = useState<CatalogVia | null>(lastCatalogVia());
  useEffect(() => onCatalogVia(setVia), []);
  /** E5: авто-фолбэк — Radio Browser упал, показываем Radio Garden с честной пометкой. */
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [pending] = useState(readPendingSearch);
  useEffect(() => {
    safeStorage.removeItem("pr.pendingSearch");
  }, []);
  const [q, setQ] = useState(pending?.q ?? "");
  const [filters, setFilters] = useState(false);
  const [tag, setTag] = useState<string | null>(pending?.tag ?? null);
  const [country, setCountry] = useState(pending?.country ?? "all");
  const [lang, setLang] = useState("all");
  const [codec, setCodec] = useState("all");
  const [bitrate, setBitrate] = useState("0");
  const [order, setOrder] = useState<Order>("clickcount");
  const [countries, setCountries] = useState<CountryInfo[]>([]);
  const [langs, setLangs] = useState<LangInfo[]>([]);
  const [res, setRes] = useState<Found[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  /** Дозагрузка следующей порции Radio Browser (`offset` belongs to the upstream query). */
  const [more, setMore] = useState<{ busy: boolean; hasMore: boolean; offset: number }>({ busy: false, hasMore: false, offset: 0 });
  /** Сколько фильтров включено — бейдж на кнопке «Фильтры». */
  const activeFilters = (country !== "all" ? 1 : 0) + (lang !== "all" ? 1 : 0) + (codec !== "all" ? 1 : 0) + (bitrate !== "0" ? 1 : 0);
  const resetFilters = () => {
    setCountry("all");
    setLang("all");
    setCodec("all");
    setBitrate("0");
  };
  /** E6: первая станция из поиска — одноразовая подсказка закрепления в каталоге. */
  const previewFromSearch = (d: Draft, list?: Draft[], title?: string) => {
    if (!p.isAdded(d) && !safeStorage.getItem("radio.findPinHint")) {
      try {
        safeStorage.setItem("radio.findPinHint", "1");
      } catch {
        /* ignore */
      }
      toast(`Добавить «${d.name ?? "станцию"}» в каталог?`, "info", { label: "Добавить", run: () => p.onToggleDraft(d) });
    }
    p.onPreview(d, list, title);
  };
  const searchProps: DiscoverProps = { ...p, onPreview: previewFromSearch };

  const [recent, setRecent] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(safeStorage.getItem("radio.recentSearches") ?? "[]") as unknown;
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string").slice(0, 5) : [];
    } catch {
      return [];
    }
  });
  const rememberRecent = (value: string) => {
    setRecent((prev) => {
      const next = [value, ...prev.filter((x) => x !== value)].slice(0, 5);
      try {
        safeStorage.setItem("radio.recentSearches", JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  useEffect(() => {
    if (!p.online) return;
    void loadCountries().then(setCountries).catch(() => undefined);
    void loadLanguages().then(setLangs).catch(() => undefined);
  }, [p.online]);

  useEffect(() => {
    if (!p.online) return;
    const ctl = new AbortController();
    const delay = q.trim() ? 320 : 40;
    setLoading(true);
    setErr(null);
    setMore({ busy: false, hasMore: false, offset: 0 });
    const timer = window.setTimeout(async () => {
      try {
        if (src === "soma") {
          const all = await somaChannels();
          if (ctl.signal.aborted) return;
          const needle = (q.trim() || tag || "").toLowerCase();
          setRes(
            needle
              ? all.filter((c) => `${c.name} ${c.genre} ${c.note} ${(c.tags ?? []).join(" ")}`.toLowerCase().includes(needle))
              : all
          );
        } else if (src === "rg") {
          // Radio Garden — тяжёлый fuzzy-поиск: не бьём прокси без запроса от 2 символов или тега
          const term = q.trim() || tag || "";
          if (term.length < 2) {
            setRes([]);
            setLoading(false);
            return;
          }
          const items = await gardenSearch(term, ctl.signal);
          if (!ctl.signal.aborted) setRes(items);
        } else {
          const page = await searchStationsPage({
            name: q.trim() || undefined,
            tag: tag || undefined,
            country: country === "all" ? undefined : country,
            language: lang === "all" ? undefined : lang,
            codec: codec === "all" ? undefined : codec,
            bitrateMin: Number(bitrate) || undefined,
            order,
            limit: 40,
            signal: ctl.signal,
          });
          if (!ctl.signal.aborted) {
            setRes(page.items);
            setMore({ busy: false, hasMore: page.hasMore, offset: page.nextOffset });
            const rawQuery = q.trim();
            if (page.items.length > 0 && rawQuery) rememberRecent(rawQuery);
          }
        }
      } catch (e) {
        if (!ctl.signal.aborted && (e as Error).name !== "AbortError") {
          const msg = (e as Error).message || "Не удалось выполнить поиск";
          // Обрыв сети браузер отдаёт как "Failed to fetch" — показываем честный локализованный текст (аудит №57)
          const normalized = /failed to fetch|networkerror|load failed/i.test(msg) ? "Каталог Radio Browser недоступен — проверьте подключение" : msg;
          // Весь RB-каскад (прокси → резервный хост → зеркала → кэш) не ответил: L5 — запасной эфир.
          if (src === "rb" && /Каталог Radio Browser недоступен|проверьте подключение/i.test(normalized)) {
            setFallbackNotice("Radio Browser недоступен — показан Radio Garden (запасной каталог)");
            setSrc("rg");
          } else {
            setErr(normalized);
            setRes([]);
          }
        }
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, delay);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [p.online, src, q, tag, country, lang, codec, bitrate, order, nonce]);

  if (!p.online) return <EmptyState icon={WifiOff} title="Поиск недоступен без сети" text="Готовые паки, шаблоны и ваш каталог работают офлайн." />;

  const loadMore = async () => {
    if (src !== "rb" || more.busy || !more.hasMore) return;
    setMore((m) => ({ ...m, busy: true }));
    try {
      const page = await searchStationsPage({
        name: q.trim() || undefined,
        tag: tag || undefined,
        country: country === "all" ? undefined : country,
        language: lang === "all" ? undefined : lang,
        codec: codec === "all" ? undefined : codec,
        bitrateMin: Number(bitrate) || undefined,
        order,
        limit: 40,
        offset: more.offset,
      });
      setRes((prev) => {
        const seen = new Set(prev.map((x) => normDraftUrl(x.url)));
        return [...prev, ...page.items.filter((x) => !seen.has(normDraftUrl(x.url)))];
      });
      setMore({ busy: false, hasMore: page.hasMore, offset: page.nextOffset });
    } catch {
      setMore((m) => ({ ...m, busy: false }));
      toast("Не удалось догрузить ещё станции", "error");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2.5">
        <Segmented
          className="w-full sm:w-auto"
          value={src}
          onChange={(next) => {
            setFallbackNotice(null);
            setSrc(next);
          }}
          ariaLabel="Источник каталога"
          options={[
            { id: "rb", label: "Radio Browser" },
            { id: "rg", label: "Radio Garden" },
            { id: "soma", label: "SomaFM" },
          ]}
        />
        <div className="flex min-w-[14rem] flex-1 gap-2">
          <SearchInput className="min-w-0 flex-1" value={q} onChange={setQ} placeholder="Название, жанр, город…" />
          {res.length > 1 && (
            <button
              type="button"
              className="btn btn-ghost shrink-0 !px-3"
              title="Случайная станция из списка"
              aria-label="Случайная станция из списка"
              onClick={() => {
                const shuffled = [...res];
                for (let i = shuffled.length - 1; i > 0; i--) {
                  const j = Math.floor(Math.random() * (i + 1));
                  [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
                }
                const curUrl = normDraftUrl(p.activeStation?.url);
                const pick = shuffled.find((x) => normDraftUrl(x.url) !== curUrl) ?? shuffled[0];
                searchProps.onPreview(pick, shuffled, "Случайные станции");
              }}
            >
              <Shuffle size={16} />
            </button>
          )}
          {src === "rb" && (
            <button type="button" aria-label="Фильтры" aria-expanded={filters} className={cn("btn btn-ghost shrink-0 !px-3.5", (filters || activeFilters > 0) && "!border-accent bg-tint-soft")} onClick={() => setFilters(!filters)}>
              <SlidersHorizontal size={16} /> <span className="hidden sm:inline">Фильтры</span>
              {activeFilters > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-tint px-1 text-[0.7rem] font-bold text-tint-ink">{activeFilters}</span>}
            </button>
          )}
        </div>
      </div>

      {src === "rb" && (
        <div
          className="grid transition-[grid-template-rows,opacity] duration-500"
          style={{ gridTemplateRows: filters ? "1fr" : "0fr", opacity: filters ? 1 : 0, transitionTimingFunction: "var(--ease)" }}
        >
          <div className="overflow-hidden">
            <div className="card grid gap-3 p-3.5 sm:grid-cols-2 lg:grid-cols-4">
              <Select label="Страна" value={country} onChange={setCountry}>
                <option value="all">Все страны</option>
                {countries.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} ({c.count})
                  </option>
                ))}
              </Select>
              <Select label="Язык" value={lang} onChange={setLang}>
                <option value="all">Любой язык</option>
                {langs.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </Select>
              <Select label="Формат" value={codec} onChange={setCodec}>
                <option value="all">Любой формат</option>
                <option value="MP3">MP3</option>
                <option value="AAC">AAC</option>
                <option value="OGG">OGG</option>
                <option value="FLAC">FLAC</option>
              </Select>
              <Select label="Минимальный битрейт" value={bitrate} onChange={setBitrate}>
                <option value="0">Любой битрейт</option>
                <option value="64">от 64 кбит/с</option>
                <option value="128">от 128 кбит/с</option>
                <option value="192">от 192 кбит/с</option>
              </Select>
              <Select label="Сортировка" value={order} onChange={(v) => setOrder(v as Order)} className="sm:col-span-2">
                <option value="clickcount">Популярные</option>
                <option value="clicktrend">В тренде</option>
                <option value="votes">По голосам</option>
                <option value="changetimestamp">Недавно обновлены</option>
                <option value="random">Случайные</option>
              </Select>
            </div>
          </div>
        </div>
      )}

      {fallbackNotice && (
        <div role="status" className="flex items-center gap-2 rounded-2xl border border-line bg-surface-2 px-3 py-2 text-xs">
          <WifiOff size={14} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1 text-muted">{fallbackNotice}</span>
          <button type="button" className="btn btn-ghost btn-sm shrink-0" aria-label="Скрыть уведомление" onClick={() => setFallbackNotice(null)}>
            <X size={14} />
          </button>
        </div>
      )}

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar lg:mx-0 lg:px-0">
        <Chip active={!tag} onClick={() => setTag(null)}>Все</Chip>
        {QUICK_TAGS.map(([id, label]) => (
          <Chip key={id} tint active={tag === id} onClick={() => setTag(tag === id ? null : id)}>
            {label}
          </Chip>
        ))}
      </div>

      {recent.length > 0 && !q.trim() && (
        <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 no-scrollbar lg:mx-0 lg:px-0">
          <span className="eyebrow shrink-0">Недавние</span>
          {recent.map((r) => (
            <Chip key={r} onClick={() => setQ(r)}>
              {r}
            </Chip>
          ))}
        </div>
      )}

      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1">
        <span className="eyebrow">
          {q.trim() ? `Результаты: «${q.trim()}»` : tag ? `Подборка: ${tag}` : "Популярные в мировом каталоге"}
          {!loading && !err && res.length > 0 && <span className="ml-2 font-semibold normal-case tracking-normal text-ink/70">· {res.length}</span>}
        </span>
        {/* Нормальный прокси не кричит о себе: статус появляется только на запасных слоях или при задержке */}
        {src === "rb" && via && (via.via !== "прокси" || via.ms > 2500) && (
          <span className="text-[0.7rem] text-muted">Каталог: {catalogViaLabel(via)}</span>
        )}
        {src === "rb" && activeFilters > 0 && (
          <span className="inline-flex items-center gap-2 text-[0.75rem] font-semibold text-muted">
            Активных фильтров: {activeFilters}
            <button type="button" className="pill-link !h-6 !px-2 !text-[0.72rem]" onClick={resetFilters}>
              <X size={11} /> Сбросить
            </button>
          </span>
        )}
      </div>

      <div className="card p-1.5">
        {loading ? (
          Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 px-2.5 py-2">
              <i className="skeleton h-12 w-12 rounded-2xl" />
              <div className="flex-1 space-y-2">
                <i className="skeleton block h-3.5 w-1/2 rounded" />
                <i className="skeleton block h-3 w-1/3 rounded" />
              </div>
            </div>
          ))
        ) : err ? (
          <div className="p-8 text-center text-sm text-bad" role="alert">
            {err}
            <div className="mt-3">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNonce((n) => n + 1)}>
                <RotateCcw size={14} /> Повторить
              </button>
            </div>
          </div>
        ) : res.length ? (
          res.map((r, i) => (
            <DraftRow
              key={r.id || r.url}
              d={r}
              p={searchProps}
              list={res}
              sourceTitle={
                src === "soma"
                  ? "SomaFM"
                  : src === "rg"
                    ? "Radio Garden"
                    : order === "random"
                      ? "Случайные станции"
                      : "Radio Browser"
              }
              i={i}
              extra={
                <span className="hidden shrink-0 items-center gap-2 text-xs text-muted md:flex">
                  {r.codec && <span className="tag">{r.codec}</span>}
                  {r.votes > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <ThumbsUp size={12} /> {r.votes.toLocaleString("ru")}
                    </span>
                  )}
                </span>
              }
            />
          ))
        ) : (
          <div className="p-8 text-center text-sm text-muted">
            <span>Ничего не нашлось. Попробуйте другой запрос или источник.</span>
            {(q.trim() || tag || activeFilters > 0) && src === "rb" && (
              <div className="mt-3">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => { setQ(""); setTag(null); resetFilters(); }}
                >
                  <X size={14} /> Сбросить запрос
                </button>
              </div>
            )}
          </div>
        )}
        {!loading && !err && res.length > 0 && src === "rb" && more.hasMore && order !== "random" && (
          <div className="border-t border-line/60 p-3 text-center">
            <button type="button" className="btn btn-soft btn-sm" disabled={more.busy} onClick={() => void loadMore()}>
              {more.busy ? <Loader2 size={14} className="animate-spin" /> : <ChevronDown size={14} />}
              Показать ещё
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------- Подкасты -------------------------------- */
const PODCAST_TOPICS = ["технологии", "наука", "история", "книги", "психология", "кино", "английский"];

function Podcasts(p: DiscoverProps & { onOpenFeed?: () => void }) {
  const [q, setQ] = useState("");
  const [topic, setTopic] = useState("технологии");
  const [what, setWhat] = useState<"shows" | "episodes">("shows");
  const [country, setCountry] = useState("ru");
  const [shows, setShows] = useState<Show[]>([]);
  const [foundEps, setFoundEps] = useState<Episode[]>([]);
  const [loading, setLoading] = useState(true);

  const [show, setShow] = useState<Show | null>(null);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [loadingShow, setLoadingShow] = useState(false);
  // Аудит №57: 429 и другие сбои Apple — честная плашка с причиной и «Повторить»
  const [podErr, setPodErr] = useState<string | null>(null);
  const [podNonce, setPodNonce] = useState(0);
  const [subModal, setSubModal] = useState(false);
  const [subCount, setSubCount] = useState("10");
  const [eq, setEq] = useState("");
  // Аудит №20: подписка не создаёт дубликат плейлиста, у подписки есть «Отписаться»
  const [subscribedId, setSubscribedId] = useState<string | null>(null);
  useOverlayStep(!!show, () => setShow(null));

  useEffect(() => {
    if (!p.online) return;
    const ctl = new AbortController();
    const term = q.trim() || topic || "подкаст";
    setLoading(true);
    setPodErr(null);
    const t = window.setTimeout(async () => {
      try {
        if (what === "shows") {
          const r = await searchPodcasts(term, country, ctl.signal);
          if (!ctl.signal.aborted) setShows(r);
        } else {
          const r = await searchEpisodes(term, country, ctl.signal);
          if (!ctl.signal.aborted) setFoundEps(r);
        }
      } catch (e) {
        if (!ctl.signal.aborted) {
          setShows([]);
          setFoundEps([]);
          setPodErr(e instanceof Error ? e.message : "Поиск подкастов не ответил");
        }
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, q.trim() ? 320 : 40);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [p.online, q, topic, what, country, podNonce]);

  useEffect(() => {
    if (!show) {
      setSubscribedId(null);
      return;
    }
    // Аудит №20: если плейлист подписки уже есть — не предлагаем создавать второй
    void listPlaylists().then((lists) => {
      const existing = lists.find((l) => l.follow?.showId === show.id);
      setSubscribedId(existing?.id ?? null);
    }).catch(() => undefined);
    if (!p.online) return;
    const ctl = new AbortController();
    setLoadingShow(true);
    setEpisodes([]);
    setEq("");
    showEpisodes(show, country, ctl.signal, 80)
      .then((eps) => {
        if (!ctl.signal.aborted) setEpisodes(eps);
      })
      .catch(() => {
        if (!ctl.signal.aborted) toast("Не удалось загрузить список серий", "error");
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoadingShow(false);
      });
    return () => ctl.abort();
  }, [show, country, p.online]);

  if (!p.online) {
    return (
      <EmptyState
        icon={WifiOff}
        title="Поиск подкастов недоступен без сети"
        text="Скачанные серии и ваши плейлисты работают офлайн — они в разделе «Плейлисты»."
      />
    );
  }

  const subscribeShow = async () => {
    if (!show) return;
    const existing = (await listPlaylists()).find((l) => l.follow?.showId === show.id);
    if (existing) {
      // Аудит №20: подписка уже есть — дубликат не создаём
      setSubModal(false);
      setSubscribedId(existing.id);
      toast(`Вы уже подписаны на «${show.name}»`, "info", { label: "Открыть", run: () => gotoPlaylist(existing.id) });
      return;
    }
    const take = subCount === "all" ? episodes : episodes.slice(0, Number(subCount) || 10);
    const created = await createPlaylist(show.name, take.map(episodeToItem), {
      desc: show.artist,
      cover: show.art,
      follow: {
        showId: show.id,
        country,
        name: show.name,
        artist: show.artist,
        art: show.art,
        genre: show.genre,
        checkedAt: Date.now(),
      },
    });
    setSubscribedId(created.id);
    setSubModal(false);
    toast(`Подписка «${show.name}» создана`, "ok", {
      label: "Открыть",
      run: () => gotoPlaylist(created.id),
    });
  };

  /** Аудит №20: отписка = удаление плейлиста подписки. */
  const unsubscribeShow = async () => {
    if (!subscribedId || !show) return;
    await deletePlaylist(subscribedId);
    setSubscribedId(null);
    toast(`Подписка «${show.name}» отменена`, "info");
  };

  if (show) {
    const filteredEps = episodes.filter(
      (e) => !eq || e.name.toLowerCase().includes(eq.toLowerCase()) || e.description.toLowerCase().includes(eq.toLowerCase())
    );
    return (
      <div className="space-y-5">
        <button type="button" onClick={() => setShow(null)} className="btn-back">
          <ArrowLeft size={17} /> К подкастам
        </button>
        <section className="hero-soft flex flex-col gap-5 rounded-[28px] p-5 sm:flex-row sm:items-center" style={{ ["--h" as string]: hueOf(show.name) }}>
          <Cover s={{ name: show.name, logo: show.art }} size={132} radius={24} className="!size-28 shadow-xl sm:!size-36" />
          <div className="min-w-0 flex-1">
            <div className="eyebrow !text-current opacity-60">{show.genre || "Подкаст"}</div>
            <h2 className="mt-1 font-display text-2xl font-bold leading-tight tracking-tight md:text-4xl">{show.name}</h2>
            <p className="mt-1 text-sm opacity-75">
              {show.artist}
              {show.episodes ? ` · ${show.episodes} серий` : ""}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {subscribedId ? (
                <>
                  <button className="btn btn-tint btn-pill" onClick={() => gotoPlaylist(subscribedId)}>
                    <Check size={16} /> Вы подписаны
                  </button>
                  <button className="btn btn-ghost btn-pill" onClick={() => void unsubscribeShow()}>
                    Отписаться
                  </button>
                </>
              ) : (
                <button className="btn btn-tint btn-pill" disabled={loadingShow} onClick={() => setSubModal(true)}>
                  <Plus size={16} /> Подписаться
                </button>
              )}
              {episodes.length > 0 && (
                <button className="btn btn-ghost btn-pill bg-current/10" onClick={() => void playEpisodes(episodes, 0)}>
                  <Play size={15} fill="currentColor" strokeWidth={0} /> Слушать свежий
                </button>
              )}
            </div>
          </div>
        </section>
        <SearchInput value={eq} onChange={setEq} placeholder="Найти серию по названию или описанию" className="max-w-md" />
        <div className="card divide-y divide-line/60 p-1.5">
          {loadingShow ? (
            Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-2.5 py-3">
                <i className="skeleton h-11 w-11 rounded-full" />
                <div className="flex-1 space-y-2">
                  <i className="skeleton block h-3.5 w-2/3 rounded" />
                  <i className="skeleton block h-3 w-1/2 rounded" />
                </div>
              </div>
            ))
          ) : filteredEps.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted">Серии не найдены.</div>
          ) : (
            filteredEps.map((e, i) => (
              <div key={e.id} className="row-hover flex items-center gap-3 rounded-2xl px-2.5 py-2.5 rise" style={{ ["--i" as string]: Math.min(i, 12) }}>
                <button
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-tint text-tint-ink transition active:scale-90"
                  aria-label={`Слушать ${e.name}`}
                  onClick={() => void playEpisodes(filteredEps, i)}
                >
                  <Play size={15} fill="currentColor" strokeWidth={0} className="ml-0.5" />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[0.93rem] font-semibold">{e.name}</div>
                  <div className="line-clamp-1 text-xs text-muted">{e.description || e.showName}</div>
                </div>
                <span className="hidden shrink-0 text-xs text-muted sm:block tnum">
                  {[e.date ? new Date(e.date).toLocaleDateString("ru", { day: "numeric", month: "short" }) : "", e.seconds ? fmtClock(e.seconds) : ""].filter(Boolean).join(" · ")}
                </span>
                <button
                  className="btn btn-ghost btn-icon btn-sm"
                  aria-label="Добавить в плейлист"
                  title="Добавить в плейлист"
                  onClick={() => openPicker({ items: [episodeToItem(e)], suggest: show.name, cover: show.art })}
                >
                  <ListPlus size={16} />
                </button>
              </div>
            ))
          )}
        </div>
        <Modal
          open={subModal}
          onClose={() => setSubModal(false)}
          size="sm"
          title="Подписаться на подкаст"
          footer={
            <div className="flex justify-end gap-2">
              <button className="btn btn-ghost" onClick={() => setSubModal(false)}>Отмена</button>
              <button className="btn btn-tint" onClick={() => void subscribeShow()}>Подписаться</button>
            </div>
          }
        >
          <div className="space-y-4 px-5 pb-5 md:px-6">
            <p className="text-sm leading-relaxed text-muted">Создадим плейлист «{show.name}» — новые серии можно обновлять в один клик и скачивать офлайн.</p>
            <Field label="Сколько серий взять сразу">
              <Segmented
                className="w-full"
                value={subCount}
                onChange={setSubCount}
                options={[
                  { id: "5", label: "5" },
                  { id: "10", label: "10" },
                  { id: "25", label: "25" },
                  { id: "all", label: "Все" },
                ]}
              />
            </Field>
          </div>
        </Modal>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 text-sm">
        <p className="text-muted">
          Каталог <b className="text-ink">Apple Podcasts</b>. Откройте шоу, чтобы послушать выпуски подряд, или оформите подписку.
        </p>
        {p.onOpenFeed && (
          <button type="button" onClick={p.onOpenFeed} className="pill-link shrink-0">
            <Sparkles size={13} /> Бесконечная лента →
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2.5">
        <SearchInput className="min-w-[14rem] flex-1" value={q} onChange={setQ} placeholder="Тема, название подкаста или серии" />
        <Segmented
          value={what}
          onChange={setWhat}
          ariaLabel="Что искать"
          options={[
            { id: "shows", label: "Подкасты" },
            { id: "episodes", label: "Серии" },
          ]}
        />
        <Select label="Страна магазина" value={country} onChange={setCountry} className="w-40">
          <option value="ru">Россия</option>
          <option value="us">США</option>
          <option value="gb">Великобритания</option>
          <option value="de">Германия</option>
          <option value="kz">Казахстан</option>
          <option value="fi">Финляндия</option>
        </Select>
      </div>

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar lg:mx-0 lg:px-0">
        {PODCAST_TOPICS.map((t) => (
          <Chip key={t} tint active={!q && topic === t} onClick={() => { setQ(""); setTopic(t); }}>
            {t[0].toUpperCase() + t.slice(1)}
          </Chip>
        ))}
      </div>

      {loading ? (
        <div className="grid grid-cols-2 gap-x-3.5 gap-y-4 sm:grid-cols-3 sm:gap-y-6 lg:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="space-y-2.5">
              <i className="skeleton block aspect-square w-full rounded-[24%]" />
              <i className="skeleton block h-3.5 w-3/4 rounded" />
              <i className="skeleton block h-3 w-1/2 rounded" />
            </div>
          ))}
        </div>
      ) : what === "shows" ? (
        podErr && !loading ? (
          <div className="card flex flex-wrap items-center gap-3 p-3.5 text-sm" role="alert">
            <WifiOff size={18} className="shrink-0 text-bad" />
            <div className="min-w-0 flex-1">
              <b>Поиск не удался.</b> <span className="text-muted">{podErr}</span>
            </div>
            <button type="button" className="btn btn-ghost btn-sm shrink-0" onClick={() => setPodNonce((n) => n + 1)}>
              <RotateCcw size={14} /> Повторить
            </button>
          </div>
        ) : shows.length === 0 ? (
          <EmptyState icon={Mic2} title="Подкасты не найдены" text="Попробуйте другое название или смените страну магазина." />
        ) : (
          <div className="grid grid-cols-2 gap-x-3.5 gap-y-4 sm:grid-cols-3 sm:gap-y-6 lg:grid-cols-5">
            {shows.map((s, i) => (
              <button key={s.id} onClick={() => setShow(s)} className="group rise text-left" style={{ ["--i" as string]: Math.min(i, 12) }}>
                <Cover s={{ name: s.name, logo: s.art }} size="fill" className="transition-transform duration-500 group-hover:scale-[1.03]" />
                <div className="mt-2.5 truncate text-[0.95rem] font-semibold">{s.name}</div>
                <div className="truncate text-xs text-muted">{[s.artist, s.genre].filter(Boolean).join(" · ")}</div>
              </button>
            ))}
          </div>
        )
      ) : foundEps.length === 0 ? (
        <EmptyState icon={Mic2} title="Серии не найдены" text="Попробуйте другой поисковый запрос." />
      ) : (
        <div className="card divide-y divide-line/60 p-1.5">
          {foundEps.map((e, i) => (
            <div key={e.id} className="row-hover flex items-center gap-3 rounded-2xl px-2.5 py-2.5 rise" style={{ ["--i" as string]: Math.min(i, 12) }}>
              <button className="relative shrink-0" onClick={() => void playEpisodes(foundEps, i)} aria-label={`Слушать ${e.name}`}>
                <Cover s={{ name: e.showName || e.name, logo: e.logo }} size={48} radius={24} />
                <span className="absolute inset-0 grid place-items-center rounded-[24%] bg-black/45 text-white opacity-0 transition hover:opacity-100">
                  <Play size={16} fill="currentColor" strokeWidth={0} />
                </span>
              </button>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[0.93rem] font-semibold">{e.name}</div>
                <div className="truncate text-xs text-muted">{[e.showName, e.seconds ? fmtClock(e.seconds) : ""].filter(Boolean).join(" · ")}</div>
              </div>
              <button
                className="btn btn-ghost btn-icon btn-sm"
                title="В плейлист"
                aria-label="Добавить в плейлист"
                onClick={() => openPicker({ items: [episodeToItem(e)], suggest: e.showName || "Подкасты", cover: e.logo })}
              >
                <ListPlus size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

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

/** Аудит №61: у релизов без обложки подтягиваем настоящую обложку через ensureAlbumMeta. */
function fillAlbumCovers(albums: Album[], signal: AbortSignal) {
  const missing = albums.filter((a) => !a.cover).slice(0, 12);
  if (!missing.length) return;
  Promise.all(
    missing.map(async (a) => {
      try {
        const m = await ensureAlbumMeta(a.id);
        return m.cover ? { id: a.id, cover: m.cover } : null;
      } catch {
        return null;
      }
    }),
  ).then((ups) => {
    if (signal.aborted) return;
    const patch = new Map(ups.filter((u): u is { id: string; cover: string } => !!u).map((u) => [u.id, u.cover] as const));
    if (!patch.size) return;
    // setAlbums живёт в компоненте — патчим через глобальный реестр подпиской ниже
    albumCoverPatches.dispatchEvent(new CustomEvent("patch", { detail: patch }));
  });
}

/** Мостик между fillAlbumCovers и состоянием Collections. */
const albumCoverPatches = new EventTarget();

function Collections(p: DiscoverProps & { onOpenFeed?: () => void }) {
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"artist" | "track" | "all">("artist");
  const [src, setSrc] = useState<"all" | "ia" | "audius" | "openverse" | "commons">("all");
  const [col, setCol] = useState<Collection>(COLLECTIONS[0]);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [tracksRes, setTracksRes] = useState<DiscoveredMusicTrack[]>([]);
  const [loading, setLoading] = useState(true);
  // Аудит №19/106: «Источники не отвечают» + «Повторить»; №57: честная ошибка Apple 429
  const [srcErr, setSrcErr] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    // Аудит №61: обложки, добытые ensureAlbumMeta, вплетаются в сетку
    const onPatch = (e: Event) => {
      const patch = (e as CustomEvent<Map<string, string>>).detail;
      if (patch) setAlbums((prev) => prev.map((a) => (patch.has(a.id) ? { ...a, cover: patch.get(a.id)! } : a)));
    };
    albumCoverPatches.addEventListener("patch", onPatch);
    return () => albumCoverPatches.removeEventListener("patch", onPatch);
  }, []);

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
    const delay = q.trim() ? 360 : 40;
    const t = window.setTimeout(async () => {
      try {
        if (showDirectTracks) {
          const term = q.trim() || col.title;
          const scope = mode === "artist" ? "artist" : "all";
          const jobs: Promise<DiscoveredMusicTrack[]>[] = [];
          let failed = 0, total = 0, lastErr: unknown = null;
          const job = (p: Promise<DiscoveredMusicTrack[]>) => {
            total++;
            return p.catch((e: unknown) => { failed++; lastErr = e; return [] as DiscoveredMusicTrack[]; });
          };
          if (src === "all" || src === "audius") jobs.push(job(searchAudiusTracks({ text: term, page: 1, signal: ctl.signal }).then((r) => r.tracks)));
          if (src === "all" || src === "openverse") jobs.push(job(searchOpenverseTracks({ text: term, scope, page: 1, signal: ctl.signal }).then((r) => r.tracks)));
          if (src === "all" || src === "commons") jobs.push(job(searchCommonsTracks({ text: term, scope, page: 1, signal: ctl.signal }).then((r) => r.tracks)));
          const merged = (await Promise.all(jobs)).flat();
          if (!ctl.signal.aborted) {
            // Аудит №19/106: все выбранные источники не ответили — явное состояние с «Повторить»
            setSrcErr(failed === total && total > 0 ? (lastErr instanceof Error ? lastErr.message : null) : null);
            setTracksRes(merged);
          }
        } else if (q.trim()) {
          const matchedGenre = ARCHIVE_GENRES.find((g) => g.label.toLowerCase() === q.trim().toLowerCase());
          const page = matchedGenre
            ? await searchAlbums(matchedGenre.query, 1, ctl.signal)
            : await searchTextAlbums(q.trim(), mode === "artist" ? "artist" : "all", 1, ctl.signal);
          if (!ctl.signal.aborted) setAlbums(page.albums);
          fillAlbumCovers(page.albums, ctl.signal);
        } else {
          const page = await searchAlbums(col.query, 1, ctl.signal);
          if (!ctl.signal.aborted) setAlbums(page.albums);
          fillAlbumCovers(page.albums, ctl.signal);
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

  return (
    <div className="space-y-5">
      <div className="card flex flex-col items-start gap-3 p-3.5 text-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 gap-3">
          <Info size={19} className="mt-0.5 shrink-0 text-accent" />
          <p className="leading-relaxed text-muted">
            <b className="text-ink">О каталоге.</b> Здесь — открытые источники: Internet Archive, Audius, Openverse и Wikimedia Commons. Онлайн слушается прямо из сети; офлайн играют только те треки, которые вы явно скачали в плеер или добавили в офлайн-плейлист — поиск сам ничего не сохраняет.
          </p>
        </div>
        {p.onOpenFeed && (
          <button type="button" onClick={p.onOpenFeed} className="pill-link shrink-0">
            <Sparkles size={13} /> Бесконечная лента →
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-2.5">
        <Segmented
          className="w-full sm:w-auto"
          value={mode}
          onChange={setMode}
          ariaLabel="Тип поиска"
          options={[
            { id: "artist", label: "Исполнитель" },
            { id: "track", label: "Трек" },
            { id: "all", label: "Везде" },
          ]}
        />
        <SearchInput className="min-w-[14rem] flex-1" value={q} onChange={setQ} placeholder="Исполнитель, альбом или жанр" label="Запрос для поиска офлайн-музыки" />
        <Select label="Источник музыки" value={src} onChange={(v) => setSrc(v as typeof src)} className="w-48">
          <option value="all">Все источники</option>
          <option value="ia">Internet Archive</option>
          <option value="audius">Audius</option>
          <option value="openverse">Openverse</option>
          <option value="commons">Wikimedia Commons</option>
        </Select>
      </div>

      <div>
        <div className="eyebrow mb-2">Коллекции и жанры</div>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar lg:mx-0 lg:flex-wrap lg:px-0">
          {COLLECTIONS.slice(0, 12).map((c) => (
            <Chip
              key={c.id}
              tint
              active={!q && !showDirectTracks && col.id === c.id}
              onClick={() => {
                setQ("");
                setMode("artist");
                setSrc("ia");
                setCol(c);
              }}
            >
              {c.title}
            </Chip>
          ))}
        </div>
      </div>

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
          <div className="eyebrow mb-3">{q.trim() ? `Результаты: «${q.trim()}»` : col.title}</div>
          {loading ? (
            <div className="grid grid-cols-2 gap-x-3.5 gap-y-4 sm:grid-cols-3 sm:gap-y-6 lg:grid-cols-4">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="space-y-2.5">
                  <i className="skeleton block aspect-square w-full rounded-[24%]" />
                  <i className="skeleton block h-3.5 w-3/4 rounded" />
                  <i className="skeleton block h-3 w-1/2 rounded" />
                </div>
              ))}
            </div>
          ) : albums.length === 0 ? (
            <EmptyState icon={Disc3} title="Релизы не найдены" text="Попробуйте переключить режим на «Трек» или выбрать другую коллекцию." />
          ) : (
            <div className="grid grid-cols-2 gap-x-3.5 gap-y-4 sm:grid-cols-3 sm:gap-y-6 lg:grid-cols-4">
              {albums.map((c, i) => (
                <button key={c.id} onClick={() => setOpenAlbum(c)} className="group rise text-left" style={{ ["--i" as string]: Math.min(i, 12) }}>
                  <Cover
                    s={{ name: c.title, logo: c.cover, icon: "g:disc" }}
                    size="fill"
                    className="transition-transform duration-500 group-hover:scale-[1.03]"
                  />
                  <div className="mt-2.5 truncate text-[0.95rem] font-semibold">{c.title}</div>
                  <div className="truncate text-xs text-muted">{[c.creator || "Сборник", c.year].filter(Boolean).join(" · ")}</div>
                  <div className="mt-1.5 flex gap-1.5">
                    <span className="tag">{c.trackCount && c.trackCount > 1 ? `${c.trackCount} тр.` : "Альбом"}</span>
                    <span className="tag tag-ok">Archive.org</span>
                  </div>
                </button>
              ))}
            </div>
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
              <div className="rounded-2xl bg-warn/12 p-4 text-sm">
                <div className="font-bold">{albumData.issue.title}</div>
                <p className="mt-1 text-muted">{albumData.issue.detail}</p>
              </div>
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

/* ------------------------------ Каталоги M3U ------------------------------ */
function M3U(p: DiscoverProps) {
  const [type, setType] = useState<"all" | "top" | "country" | "genre">("all");
  const [q, setQ] = useState("");
  const [innerQ, setInnerQ] = useState("");
  const [url, setUrl] = useState("");
  const [catalogs, setCatalogs] = useState<PlaylistInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [importingUrl, setImportingUrl] = useState(false);
  const [opened, setOpened] = useState<{ info: PlaylistInfo; items: Draft[] } | null>(null);
  /** Сколько каталогов показываем сразу; «Показать ещё» добавляет по 60. */
  const [limit, setLimit] = useState(60);
  useEffect(() => {
    setLimit(60);
  }, [type, q]);

  useEffect(() => {
    if (!p.online) return;
    const ctl = new AbortController();
    setLoading(true);
    loadPlaylistIndex(ctl.signal)
      .then((list) => {
        if (!ctl.signal.aborted) setCatalogs(list);
      })
      .catch(() => {
        if (!ctl.signal.aborted) setCatalogs([]);
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    return () => ctl.abort();
  }, [p.online]);

  if (!p.online) return <EmptyState icon={WifiOff} title="Плейлисты недоступны без сети" text="Импортированные ранее станции остаются в каталоге." />;

  const matching = catalogs.filter(
    (c) => (type === "all" || c.type === type) && (!q || c.name.toLowerCase().includes(q.toLowerCase()))
  );
  const filtered = matching.slice(0, limit);

  const openCatalog = async (c: PlaylistInfo) => {
    setBusyId(c.id);
    try {
      const items = await fetchPlaylist(c.url);
      setInnerQ("");
      setOpened({ info: c, items });
    } catch (e) {
      toast((e as Error).message || "Не удалось загрузить M3U-список", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleImportUrl = async () => {
    if (!url.trim() || importingUrl) return;
    setImportingUrl(true);
    try {
      await importUrl(url.trim());
      setUrl("");
    } finally {
      setImportingUrl(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2.5">
        <Segmented
          className="w-full sm:w-auto"
          value={type}
          onChange={setType}
          ariaLabel="Тип плейлистов"
          options={[
            { id: "all", label: "Все" },
            { id: "top", label: "Популярные" },
            { id: "genre", label: "Жанры" },
            { id: "country", label: "Страны" },
          ]}
        />
        <SearchInput className="min-w-[14rem] flex-1" value={q} onChange={setQ} placeholder="Найти каталог" />
      </div>

      {!loading && matching.length > 0 && (
        <div className="px-1 text-xs font-semibold text-muted" role="status">
          Показано <span className="text-ink">{filtered.length}</span> из {matching.length}
          {q.trim() ? ` · поиск «${q.trim()}»` : ""}
        </div>
      )}

      <div className="card divide-y divide-line/60 p-1.5">
        {loading ? (
          Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 px-2.5 py-2.5">
              <i className="skeleton h-12 w-12 rounded-2xl" />
              <div className="flex-1 space-y-2">
                <i className="skeleton block h-3.5 w-1/3 rounded" />
                <i className="skeleton block h-3 w-1/4 rounded" />
              </div>
            </div>
          ))
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted">Каталоги не найдены.</div>
        ) : (
          filtered.map((c, i) => (
            <div key={`${c.type}-${c.id}`} className="row-hover flex items-center gap-3 rounded-2xl px-2.5 py-2.5 rise" style={{ ["--i" as string]: Math.min(i, 10) }}>
              <Cover s={{ name: c.name, icon: "g:radio" }} size={48} radius={26} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[0.93rem] font-semibold">{c.name}</div>
                <div className="truncate text-xs text-muted">
                  {c.count} {plural(c.count, "станция", "станции", "станций")}
                </div>
              </div>
              <span className="tag hidden sm:inline-flex">{c.type === "country" ? "Страна" : c.type === "genre" ? "Жанр" : "Топ"}</span>
              <button className="btn btn-ghost btn-sm" disabled={busyId === c.id} onClick={() => void openCatalog(c)}>
                {busyId === c.id ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />} Открыть
              </button>
            </div>
          ))
        )}
      </div>

      {!loading && matching.length > limit && (
        <div className="flex justify-center">
          <button type="button" className="btn btn-soft btn-sm" onClick={() => setLimit((n) => n + 60)}>
            <ChevronDown size={14} /> Показать ещё {Math.min(60, matching.length - limit)}
          </button>
        </div>
      )}

      <div className="card p-4 md:p-5">
        <div className="flex items-center gap-2 font-display text-lg font-bold tracking-tight">
          <Link2 size={19} /> Свой плейлист по ссылке
        </div>
        <p className="mt-1 text-sm text-muted">Любой M3U, M3U8 или PLS в интернете. Сервер должен разрешать запросы с других сайтов (CORS).</p>
        <div className="mt-3 flex gap-2">
          <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://raw.githubusercontent.com/…/list.m3u" onKeyDown={(e) => e.key === "Enter" && void handleImportUrl()} />
          <button className="btn btn-tint shrink-0" disabled={!url.trim() || importingUrl} onClick={() => void handleImportUrl()}>
            {importingUrl ? <Loader2 size={16} className="animate-spin" /> : "Импорт"}
          </button>
        </div>
      </div>

      <Modal
        open={!!opened}
        onClose={() => setOpened(null)}
        size="lg"
        mobile="page"
        eyebrow="Каталог M3U"
        title={opened?.info.name}
        footer={
          opened && (
            <div className="space-y-2.5">
              {/* Компактная живая панель плеера прямо внутри окна M3U, чтобы на телефоне сразу видеть статус эфира */}
              {p.activeStation && !p.activeStation.id.startsWith("ambient:") && (
                <div className="flex items-center gap-2.5 rounded-2xl border border-line bg-surface-2/85 p-2">
                  <Cover s={p.activeStation} size={38} radius={24} playing={p.playStatus === "playing"} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-bold">{p.activeStation.name}</span>
                      {p.playStatus === "playing" && <Eq active className="!h-2.5 shrink-0 text-accent" />}
                    </div>
                    <div className={cn("truncate text-[0.7rem]", p.playStatus === "error" ? "text-bad" : p.playStatus === "loading" ? "text-accent" : p.playStatus === "playing" ? "text-ok" : "text-muted")}>
                      {p.playStatus === "loading"
                        ? "Подключаемся…"
                        : p.playStatus === "playing"
                          ? p.nowMetaTitle
                            ? `В эфире · ${p.nowMetaTitle}`
                            : "В эфире"
                          : p.playStatus === "error"
                            ? "Поток не ответил"
                            : "На паузе"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      p.playStatus === "error" && p.activeStation
                        ? void player.play(p.activeStation, [p.activeStation.id])
                        : player.toggle()
                    }
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-tint text-tint-ink transition active:scale-90"
                    aria-label={p.playStatus === "playing" ? "Пауза" : "Слушать"}
                  >
                    {p.playStatus === "loading" ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : p.playStatus === "playing" ? (
                      <Pause size={15} fill="currentColor" strokeWidth={0} />
                    ) : (
                      <Play size={15} fill="currentColor" strokeWidth={0} className="ml-0.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => p.onToggleDraft(p.activeStation!)}
                    className={cn("btn btn-sm shrink-0 !h-9 !px-2.5", p.isAdded(p.activeStation) ? "btn-soft !border-ok/30" : "btn-ghost")}
                    title={p.isAdded(p.activeStation) ? "Убрать из каталога" : "Добавить в каталог"}
                  >
                    {p.isAdded(p.activeStation) ? <Check size={14} className="text-ok" /> : <Plus size={14} />}
                    <span className="text-xs">{p.isAdded(p.activeStation) ? "В каталоге" : "В каталог"}</span>
                  </button>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-xs text-muted">{opened.items.length} потоков · нажмите на станцию</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {opened.items.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm shrink-0 !px-2.5"
                      title="Случайная станция из этого списка"
                      aria-label="Случайная станция"
                      onClick={() => {
                        const shuffled = [...opened.items];
                        for (let i = shuffled.length - 1; i > 0; i--) {
                          const j = Math.floor(Math.random() * (i + 1));
                          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
                        }
                        const batch = shuffled.slice(0, 80);
                        const curUrl = normDraftUrl(p.activeStation?.url);
                        const pick = batch.find((x) => normDraftUrl(x.url) !== curUrl) ?? batch[0];
                        p.onPreview(pick, batch, "Случайные станции");
                      }}
                    >
                      <Shuffle size={15} /> <span className="hidden sm:inline">Случайно</span>
                    </button>
                  )}
                  <button
                    className="btn btn-tint btn-sm shrink-0"
                    onClick={() => {
                      const fresh = opened.items.filter((x) => !p.isAdded(x));
                      if (fresh.length) p.onAddDrafts(fresh);
                      else toast("Все станции уже в каталоге", "info");
                    }}
                  >
                    <ListPlus size={15} /> Добавить все
                    {opened.items.some((x) => p.isAdded(x)) && (
                      <span className="opacity-70">· новых {opened.items.filter((x) => !p.isAdded(x)).length}</span>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )
        }
      >
        {opened && (() => {
          const needle = innerQ.trim().toLowerCase();
          const filteredItems = needle
            ? opened.items.filter((x) => `${x.name ?? ""} ${x.genre ?? ""} ${x.city ?? ""}`.toLowerCase().includes(needle))
            : opened.items;
          const shown = filteredItems.slice(0, 200);
          return (
            <div className="px-3 pb-4">
              {opened.items.length > 8 && (
                <div className="sticky top-0 z-10 rounded-b-xl bg-surface/92 pb-2.5 pt-1 backdrop-blur-md">
                  <SearchInput value={innerQ} onChange={setInnerQ} placeholder="Найти станцию в этом списке…" />
                </div>
              )}
              {shown.length === 0 ? (
                <div className="py-10 text-center text-sm text-muted">В этом списке ничего не нашлось.</div>
              ) : (
                <div className="divide-y divide-line/60">
                  {shown.map((d, idx) => (
                    <DraftRow key={(d.url || "") + idx} d={d} p={p} list={shown.slice(0, 80)} sourceTitle={opened.info.name} i={idx} />
                  ))}
                </div>
              )}
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
