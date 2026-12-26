import { ARCHIVE_GENRES, COLLECTIONS, findArchiveGenre, searchAlbums, searchArchiveAudio, type Album, type ArchiveSort } from "./archive";
import { audiusCanDownload, searchAudiusTracks } from "./audius";
import { searchCommonsTracks } from "./commons";
import type { DiscoveredMusicTrack } from "./discoveredMusic";
import { searchOpenverseTracks } from "./openverse";
import { itemStationId } from "./playlistModel";
import { episodeToItem, searchEpisodes, type Episode } from "./podcasts";
import { searchPodcasts, type Show } from "./sources";
import type { PlaylistItem } from "./types";

export type FeedCategoryId = "all" | "chill" | "tech" | "science" | "energy" | "stories" | "culture" | "retro";
export type FeedContentFilter = "all" | "podcasts" | "music";
export type FeedFormatFilter = "all" | "playable" | "collections";
export type FeedDurationFilter = "any" | "short" | "medium" | "long";
export type FeedOfflineFilter = "all" | "downloadable" | "cached";
export type FeedSortMode = "smart" | "fresh" | "short_first" | "long_first";
export type FeedSourceId = "podcasts" | "audius" | "openverse" | "ia" | "commons";

// Семена «Микса» живут в лёгком модуле feedSeeds (App.tsx тянет их на старте без всей ленты).
export { audiusGenreForStationGenre, buildPersonalSeeds, type FeedPersonalSeeds } from "./feedSeeds";
import { audiusGenreForStationGenre, type FeedPersonalSeeds } from "./feedSeeds";

export const ALL_FEED_SOURCES: FeedSourceId[] = ["podcasts", "audius", "openverse", "ia", "commons"];
export const MUSIC_FEED_SOURCES: FeedSourceId[] = ["audius", "openverse", "ia", "commons"];

export function isIaOnlyMode(sources: readonly FeedSourceId[], content: FeedContentFilter): boolean {
  const active = sources.length ? sources : ALL_FEED_SOURCES;
  return content !== "podcasts" && active.length === 1 && active[0] === "ia";
}

export function appendUniqueFeedItems(prev: FeedItem[], next: FeedItem[], max = 300): FeedItem[] {
  const seen = new Set(prev.map((it) => it.uid));
  const merged = [...prev];
  for (const it of next) {
    if (seen.has(it.uid)) continue;
    seen.add(it.uid);
    merged.push(it);
  }
  return merged.length > max ? merged.slice(-max) : merged;
}

export interface FeedCategoryDef {
  id: FeedCategoryId;
  label: string;
  hint: string;
  hue: number;
  podcastSeedsRu: string[];
  podcastSeedsGlobal: string[];
  musicSeeds: string[];
  archiveQueries: string[];
}

export const FEED_CATEGORIES: FeedCategoryDef[] = [
  {
    id: "all",
    label: "Микс для вас",
    hint: "Умный поток подкастов, треков и альбомов",
    hue: 148,
    podcastSeedsRu: [
      "технологии",
      "наука",
      "история",
      "культура",
      "психология",
      "кино",
      "музыка",
      "космос",
      "книги",
      "путешествия",
      "интервью",
      "экономика",
    ],
    podcastSeedsGlobal: [
      "technology",
      "science",
      "history",
      "storytelling",
      "culture",
      "music",
      "space",
      "design",
      "cinema",
      "psychology",
    ],
    musicSeeds: [
      "electronic",
      "ambient",
      "indie",
      "lofi",
      "synthwave",
      "jazz",
      "chillout",
      "acoustic",
      "piano",
      "downtempo",
      "funk",
      "soundtrack",
    ],
    archiveQueries: [
      ARCHIVE_GENRES[5].query, // electronic
      ARCHIVE_GENRES[2].query, // jazz
      ARCHIVE_GENRES[0].query, // rock
      COLLECTIONS[9].query, // 80s
      ARCHIVE_GENRES[10].query, // ambient
      ARCHIVE_GENRES[14].query, // soundtrack
      ARCHIVE_GENRES[15].query, // latin
      ARCHIVE_GENRES[3].query, // classical
      COLLECTIONS[16].query, // bossa nova
      COLLECTIONS[10].query, // 90s hits
      COLLECTIONS[2].query, // soviet pop
      COLLECTIONS[0].query, // chanson
    ],
  },
  {
    id: "chill",
    label: "Чилл и фокус",
    hint: "Спокойные беседы, эмбиент, lo-fi и фортепиано",
    hue: 196,
    podcastSeedsRu: ["психология", "осознанность", "философия", "книги", "сон и отдых", "саморазвитие"],
    podcastSeedsGlobal: ["mindfulness", "philosophy", "calm", "sleep stories", "books", "meditation"],
    musicSeeds: ["ambient", "lofi", "chillout", "piano", "downtempo", "acoustic guitar", "soundscape", "new age"],
    archiveQueries: [
      '(subject:ambient OR subject:"soundscape" OR subject:drone)',
      '(subject:piano OR title:piano) AND NOT subject:"piano roll"',
      '(subject:"bossa nova" OR subject:samba)',
      ARCHIVE_GENRES[3].query,
      '(subject:lullaby OR title:колыбельные OR subject:колыбельные)',
    ],
  },
  {
    id: "tech",
    label: "Технологии и ИИ",
    hint: "IT-подкасты, будущее, синтвейв и электроника",
    hue: 262,
    podcastSeedsRu: ["технологии", "искусственный интеллект", "программирование", "стартапы", "гаджеты", "кибербезопасность"],
    podcastSeedsGlobal: ["artificial intelligence", "software engineering", "tech news", "startups", "cybersecurity", "future"],
    musicSeeds: ["synthwave", "electronic", "cyberpunk", "idm", "electro", "synthpop", "future garage", "techno"],
    archiveQueries: [
      ARCHIVE_GENRES[5].query,
      '(subject:"1980s" OR subject:"new wave" OR subject:synthpop OR title:"80s")',
      '(subject:ambient OR subject:"soundscape" OR subject:drone)',
      COLLECTIONS[11].query, // 90s eurodance
    ],
  },
  {
    id: "science",
    label: "Наука и космос",
    hint: "Астрономия, открытия, физика и космический саунд",
    hue: 224,
    podcastSeedsRu: ["наука", "космос", "астрономия", "физика", "биология", "медицина", "антропология"],
    podcastSeedsGlobal: ["astronomy", "space exploration", "physics", "biology", "neuroscience", "nature"],
    musicSeeds: ["space ambient", "cosmic", "post rock", "instrumental", "modular synth", "atmospheric", "cinematic"],
    archiveQueries: [
      '(subject:ambient OR subject:"ambient music" OR subject:soundscape)',
      ARCHIVE_GENRES[14].query,
      ARCHIVE_GENRES[3].query,
      ARCHIVE_GENRES[5].query,
    ],
  },
  {
    id: "energy",
    label: "Драйв и ритм",
    hint: "Бодрые шоу, инди-рок, хаус, фанк и хип-хоп",
    hue: 26,
    podcastSeedsRu: ["спорт", "мотивация", "юмор", "автомобили", "игры", "музыкальные новинки"],
    podcastSeedsGlobal: ["comedy", "gaming", "sports", "fitness", "pop culture", "music podcast"],
    musicSeeds: ["rock", "indie rock", "house", "funk", "hip hop", "drum and bass", "disco", "electro funk"],
    archiveQueries: [
      ARCHIVE_GENRES[0].query,
      ARCHIVE_GENRES[4].query,
      ARCHIVE_GENRES[12].query,
      '(title:"90s Eurodance" OR subject:"90s eurodance" OR title:"90s party hits")',
      COLLECTIONS[10].query,
      COLLECTIONS[6].query,
    ],
  },
  {
    id: "stories",
    label: "Истории и люди",
    hint: "Расследования, биографии, путешествия и тру-крайм",
    hue: 342,
    podcastSeedsRu: ["тру крайм", "истории из жизни", "расследования", "биографии", "путешествия", "интервью"],
    podcastSeedsGlobal: ["true crime", "documentary", "interviews", "biography", "travel stories", "mystery"],
    musicSeeds: ["folk", "singer songwriter", "soundtrack", "indie folk", "blues", "ballad", "cinematic"],
    archiveQueries: [
      ARCHIVE_GENRES[9].query,
      ARCHIVE_GENRES[6].query,
      '(subject:"авторская песня" OR title:"бардовская песня" OR subject:"russian bard")',
      COLLECTIONS[0].query,
      COLLECTIONS[19].query,
    ],
  },
  {
    id: "culture",
    label: "Культура и кино",
    hint: "Кино, искусство, литература, саундтреки и классика",
    hue: 48,
    podcastSeedsRu: ["кино", "культура", "искусство", "литература", "театр", "архитектура", "дизайн"],
    podcastSeedsGlobal: ["cinema", "film review", "art history", "literature", "architecture", "design"],
    musicSeeds: ["soundtrack", "classical", "orchestral", "neoclassical", "cello", "film score", "chanson"],
    archiveQueries: [
      ARCHIVE_GENRES[3].query,
      ARCHIVE_GENRES[14].query,
      '(subject:"french chanson" OR subject:"chanson française" OR title:"french chanson")',
      COLLECTIONS[26].query, // italian songs
      COLLECTIONS[17].query, // tango
      COLLECTIONS[28].query, // piano
    ],
  },
  {
    id: "retro",
    label: "Ретро и джаз",
    hint: "История эпох, винтажный джаз, 80-е, соул и эстрада",
    hue: 310,
    podcastSeedsRu: ["история", "ссср", "ретро", "история музыки", "винил", "XX век"],
    podcastSeedsGlobal: ["jazz history", "retro music", "20th century", "vinyl", "classic rock", "vintage"],
    musicSeeds: ["jazz", "swing", "80s", "soul", "blues", "bossa nova", "city pop", "disco"],
    archiveQueries: [
      '(subject:jazz OR subject:swing) AND date:[1920-01-01 TO 1959-12-31]',
      '(title:"советская эстрада" OR title:"песни ссср" OR subject:"soviet pop")',
      '(subject:disco OR subject:funk) AND date:[1970-01-01 TO 1982-12-31]',
      'subject:"city pop"',
      COLLECTIONS[6].query, // rock 50s
      COLLECTIONS[7].query, // soul 60s
      COLLECTIONS[15].query, // blues
      COLLECTIONS[9].query, // 80s
    ],
  },
];

export type FeedItem =
  | {
      uid: string;
      kind: "episode";
      sourceId: "podcasts";
      sourceLabel: "Apple Podcasts";
      title: string;
      subtitle: string;
      description: string;
      art?: string;
      durationSec: number;
      publishedAt: string;
      canDownload: true;
      playlistItem: PlaylistItem;
      episode: Episode;
      country: string;
    }
  | {
      uid: string;
      kind: "track";
      sourceId: "audius" | "openverse" | "commons";
      sourceLabel: string;
      title: string;
      subtitle: string;
      description: string;
      art?: string;
      durationSec: number;
      publishedAt: string;
      canDownload: boolean;
      licenseLabel?: string;
      playlistItem: PlaylistItem;
      track: DiscoveredMusicTrack;
    }
  | {
      uid: string;
      kind: "show";
      sourceId: "podcasts";
      sourceLabel: "Подкаст-шоу";
      title: string;
      subtitle: string;
      description: string;
      art?: string;
      durationSec: number;
      publishedAt: string;
      canDownload: false;
      episodeCount: number;
      show: Show;
      country: string;
    }
  | {
      uid: string;
      kind: "album";
      sourceId: "ia";
      sourceLabel: "Archive.org";
      title: string;
      subtitle: string;
      description: string;
      art?: string;
      durationSec: number;
      publishedAt: string;
      canDownload: true;
      trackCount?: number;
      album: Album;
    };

export interface FeedQueryConfig {
  query: string;
  category: FeedCategoryId;
  content: FeedContentFilter;
  country: string;
  sources: FeedSourceId[];
  /** Персональные семена из избранного: жанры любимых станций (музыка) и темы (подкасты). */
  personal?: FeedPersonalSeeds;
  /** Зерно перемешивания текущей волны ленты: меняем при «Обновить» / «Перемешать». */
  seed?: number;
}

const ARCHIVE_FEED_SORTS: ArchiveSort[] = ["downloads desc", "week desc", "avg_rating desc"];

export function randomFeedSeed(): number {
  return Math.floor(Math.random() * 1_000_000) + 1;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(list: readonly T[], seed: number): T[] {
  const out = [...list];
  const rand = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export interface FeedCursor {
  step: number;
  seen: Set<string>;
  exhaustedCount: number;
}

export function createFeedCursor(): FeedCursor {
  return { step: 0, seen: new Set<string>(), exhaustedCount: 0 };
}

function normUrlKey(s?: string | null): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[?#].*$/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function normTextKey(s?: string | null): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function fingerprintOf(item: FeedItem): string[] {
  const keys = [item.uid];
  if (item.kind === "episode" || item.kind === "track") {
    if (item.playlistItem.url) keys.push("u:" + normUrlKey(item.playlistItem.url));
    keys.push(`t:${normTextKey(item.title)}::${normTextKey(item.subtitle)}`);
  } else if (item.kind === "show") {
    keys.push(`show:${item.show.id}`);
  } else if (item.kind === "album") {
    keys.push(`ia:${item.album.id}`);
  }
  return keys;
}

function registerUnique(cursor: FeedCursor, list: FeedItem[]): FeedItem[] {
  const out: FeedItem[] = [];
  for (const it of list) {
    const fps = fingerprintOf(it);
    if (fps.some((k) => cursor.seen.has(k))) continue;
    fps.forEach((k) => cursor.seen.add(k));
    out.push(it);
  }
  return out;
}

function mapEpisodeToFeed(ep: Episode, country: string): FeedItem {
  return {
    uid: `ep:${ep.id}`,
    kind: "episode",
    sourceId: "podcasts",
    sourceLabel: "Apple Podcasts",
    title: ep.name,
    subtitle: ep.showName || "Подкаст",
    description: ep.description || "",
    art: ep.logo,
    durationSec: ep.seconds || (ep.minutes ? ep.minutes * 60 : 0),
    publishedAt: ep.date || "",
    canDownload: true,
    playlistItem: episodeToItem(ep),
    episode: ep,
    country,
  };
}

function mapShowToFeed(s: Show, country: string): FeedItem {
  return {
    uid: `show:${s.id}`,
    kind: "show",
    sourceId: "podcasts",
    sourceLabel: "Подкаст-шоу",
    title: s.name,
    subtitle: s.artist || s.genre || "Подкаст",
    description: [s.genre, s.episodes ? `${s.episodes} вып.` : ""].filter(Boolean).join(" · "),
    art: s.art || undefined,
    durationSec: 0,
    publishedAt: "",
    canDownload: false,
    episodeCount: s.episodes || 0,
    show: s,
    country,
  };
}

/** Подпись лицензии/прав: без шумных «All rights reserved» — в ленте нужна строка, которая что-то значит. */
function licenseLine(t: DiscoveredMusicTrack): string {
  const raw = (t.licenseName ?? "").trim();
  if (!raw) return "";
  if (/all rights reserved/i.test(raw)) return t.provider === "audius" ? "Audius" : "";
  return raw.replace(/^All rights reserved$/i, "").trim();
}

function mapTrackToFeed(t: DiscoveredMusicTrack): FeedItem {
  const canDl = t.provider !== "audius" || audiusCanDownload(t);
  const provider = t.provider === "audius" ? "Audius" : t.provider === "openverse" ? t.providerName.replace(/\s*·\s*Openverse$/i, "") || "Openverse" : "Wikimedia";
  const parts = [t.provider === "audius" ? provider : t.providerName, licenseLine(t)].filter(Boolean);
  const uniq = [...new Set(parts)];
  return {
    uid: `tr:${t.id}`,
    kind: "track",
    sourceId: t.provider,
    sourceLabel: provider,
    title: t.title,
    subtitle: t.creator || t.providerName,
    description: uniq.join(" · "),
    art: t.logo,
    durationSec: t.duration ?? 0,
    publishedAt: "",
    canDownload: canDl,
    licenseLabel: t.licenseName,
    playlistItem: t,
    track: t,
  };
}

function mapAlbumToFeed(a: Album): FeedItem {
  return {
    uid: `alb:${a.id}`,
    kind: "album",
    sourceId: "ia",
    sourceLabel: "Archive.org",
    title: a.title,
    subtitle: a.creator || "Сборник Archive.org",
    description: [a.year, a.trackCount && a.trackCount > 1 ? `${a.trackCount} дорожек` : "Релиз для скачивания"].filter(Boolean).join(" · "),
    art: a.cover || `https://archive.org/services/img/${encodeURIComponent(a.id)}`,
    durationSec: 0,
    publishedAt: a.year ? `${a.year}-01-01` : "",
    canDownload: true,
    trackCount: a.trackCount,
    album: a,
  };
}

/**
 * Ритмичное сведение карточек из разных источников:
 * чередует выпуски подкастов и музыкальные треки, а каждые несколько позиций
 * аккуратно подмешивает витринные карточки целых шоу и альбомов Archive.org.
 */
function interleaveBuckets(
  episodes: FeedItem[],
  tracks: FeedItem[],
  spotlights: FeedItem[]
): FeedItem[] {
  const out: FeedItem[] = [];
  let ei = 0;
  let ti = 0;
  let si = 0;
  let cycle = 0;

  while (ei < episodes.length || ti < tracks.length || si < spotlights.length) {
    if (ti < tracks.length) out.push(tracks[ti++]);
    if (ei < episodes.length) out.push(episodes[ei++]);
    if (ti < tracks.length) out.push(tracks[ti++]);
    if (cycle % 2 === 0 && si < spotlights.length) {
      out.push(spotlights[si++]);
    } else if (ei < episodes.length) {
      out.push(episodes[ei++]);
    }
    cycle++;
    if (ei >= episodes.length && ti >= tracks.length && si < spotlights.length) {
      out.push(spotlights[si++]);
    }
  }
  return out;
}

const SEARCH_EXPANSIONS_RU = ["", "выпуск", "интервью", "обзор", "история", "разбор"];
const SEARCH_EXPANSIONS_EN = ["", "podcast", "episode", "mix", "live", "session"];

export interface FeedBatchResult {
  items: FeedItem[];
  hasMore: boolean;
  allFailed?: boolean;
  failedSources?: FeedSourceId[];
}

interface FeedJobResult {
  source: FeedSourceId;
  ok: boolean;
  items: FeedItem[];
  hasMoreHint?: boolean;
}

/** Медленный/зависший API не должен задерживать всю партию: дедлайн с честным флагом сбоя. */
function runFeedJob(
  source: FeedSourceId,
  promise: Promise<{ items: FeedItem[]; hasMoreHint?: boolean }>,
  ms = 8000
): Promise<FeedJobResult> {
  return new Promise<FeedJobResult>((resolve) => {
    let settled = false;
    const finish = (res: FeedJobResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };
    const timer = setTimeout(() => finish({ source, ok: false, items: [] }), ms);
    promise.then(
      (res) => finish({ source, ok: true, items: res.items, hasMoreHint: res.hasMoreHint }),
      () => finish({ source, ok: false, items: [] })
    );
  });
}

/* --- Прогрев следующей порции ленты: только для активной сессии, без устаревших дублей --- */

const batchCache = new Map<string, FeedBatchResult>();
const batchInFlight = new Map<string, Promise<FeedBatchResult>>();
let prefetchAbort: AbortController | null = null;
let prefetchSessionPrefix = "";
const BATCH_CACHE_LIMIT = 18;

function sessionPrefix(cfg: FeedQueryConfig): string {
  const personal = cfg.personal ? cfg.personal.music.join(",") : "";
  return [cfg.query.trim().toLowerCase(), cfg.category, cfg.content, cfg.country, [...cfg.sources].sort().join(","), personal, cfg.seed ?? 0].join("|");
}

function batchCacheKey(cfg: FeedQueryConfig, step: number): string {
  return `${sessionPrefix(cfg)}#${step}`;
}

function rememberBatch(key: string, value: FeedBatchResult) {
  if (value.allFailed) return;
  if (batchCache.size >= BATCH_CACHE_LIMIT) {
    const oldest = batchCache.keys().next().value;
    if (oldest !== undefined) batchCache.delete(oldest);
  }
  batchCache.set(key, value);
}

/** Сбрасывает кэш порций и отменяет фоновый прогрев (при ручном обновлении или смене фильтров). */
export function clearFeedBatchCache(cfg?: FeedQueryConfig): void {
  prefetchAbort?.abort();
  prefetchAbort = null;
  if (!cfg) {
    batchCache.clear();
    batchInFlight.clear();
    return;
  }
  const prefix = `${sessionPrefix(cfg)}#`;
  for (const k of batchCache.keys()) {
    if (k.startsWith(prefix)) batchCache.delete(k);
  }
}

/** Фоново греет следующую порцию ленты для текущей сессии (включая смешанный режим; IA-only не спамим). */
export function prefetchNextFeedBatch(cfg: FeedQueryConfig, cursor: FeedCursor): void {
  if (isIaOnlyMode(cfg.sources, cfg.content)) return;
  const prefix = sessionPrefix(cfg);
  if (prefix !== prefetchSessionPrefix) {
    prefetchAbort?.abort();
    prefetchAbort = null;
    prefetchSessionPrefix = prefix;
  }
  const key = `${prefix}#${cursor.step}`;
  if (batchCache.has(key) || batchInFlight.has(key)) return;
  const ctl = new AbortController();
  prefetchAbort = ctl;
  // Клон курсора: prefetch не двигает настоящий курсор и не портит дедупликацию
  const clone: FeedCursor = { step: cursor.step, seen: new Set(cursor.seen), exhaustedCount: cursor.exhaustedCount };
  const job = fetchNextFeedBatch(cfg, clone, ctl.signal)
    .then((res) => {
      if (!ctl.signal.aborted && !res.allFailed && res.items.length > 0) rememberBatch(key, res);
      return res;
    })
    .catch(() => ({ items: [], hasMore: true }))
    .finally(() => {
      batchInFlight.delete(key);
      if (prefetchAbort === ctl) prefetchAbort = null;
    });
  batchInFlight.set(key, job);
}

function interleaveSpotlights(groups: FeedItem[][]): FeedItem[] {
  const out: FeedItem[] = [];
  const maxLen = groups.reduce((m, g) => Math.max(m, g.length), 0);
  for (let i = 0; i < maxLen; i++) {
    for (const g of groups) {
      if (i < g.length) out.push(g[i]);
    }
  }
  return out;
}

/**
 * Подгружает следующую порцию бесконечной ленты, вращая тематические семена и страницы источников.
 * Устойчива к сбоям отдельных API, но честно сообщает `allFailed`, если все запросы упали/истекли.
 */
export async function fetchNextFeedBatch(
  cfg: FeedQueryConfig,
  cursor: FeedCursor,
  signal?: AbortSignal
): Promise<FeedBatchResult> {
  const cat = FEED_CATEGORIES.find((c) => c.id === cfg.category) ?? FEED_CATEGORIES[0];
  const step = cursor.step;
  cursor.step = step + 1;

  // Если порцию уже прогрели фоном — применяем дедупликацию и возвращаем реально уникальные записи
  const cacheKey = batchCacheKey(cfg, step);
  const cachedBatch = batchCache.get(cacheKey);
  if (cachedBatch) {
    batchCache.delete(cacheKey);
    const deduped = registerUnique(cursor, cachedBatch.items);
    if (deduped.length > 0 || !cachedBatch.hasMore) {
      return { ...cachedBatch, items: deduped };
    }
  }

  const activeSources = new Set<FeedSourceId>(cfg.sources.length ? cfg.sources : ALL_FEED_SOURCES);
  const wantPodcasts = cfg.content !== "music" && activeSources.has("podcasts");
  const wantMusic =
    cfg.content !== "podcasts" &&
    (activeSources.has("audius") || activeSources.has("openverse") || activeSources.has("ia") || activeSources.has("commons"));
  const iaOnly = isIaOnlyMode([...activeSources], cfg.content);

  const q = cfg.query.trim();
  const seed = cfg.seed ?? 0;
  const useRandom = !q && seed > 0;
  const useRuSeeds = cfg.country === "ru" || cfg.country === "kz";
  const rawPodDeck = useRuSeeds ? cat.podcastSeedsRu : cat.podcastSeedsGlobal;
  const podDeck = useRandom ? seededShuffle(rawPodDeck, seed + 11) : rawPodDeck;
  const musDeck = useRandom ? seededShuffle(cat.musicSeeds, seed + 23) : cat.musicSeeds;
  const iaDeck = useRandom ? seededShuffle(cat.archiveQueries, seed + 37) : cat.archiveQueries;

  const epJobs: Promise<FeedJobResult>[] = [];
  const trJobs: Promise<FeedJobResult>[] = [];
  const spotJobs: Promise<FeedJobResult>[] = [];

  if (wantPodcasts) {
    if (q) {
      const primaryOffset = step < 4 ? step * 35 : 0;
      const suffixList = useRuSeeds ? SEARCH_EXPANSIONS_RU : SEARCH_EXPANSIONS_EN;
      const expTerm = step < 4 ? q : `${q} ${suffixList[(step - 3) % suffixList.length]}`.trim();
      epJobs.push(
        runFeedJob(
          "podcasts",
          searchEpisodes(expTerm, cfg.country, signal, 35, primaryOffset).then((list) => ({
            items: list.map((e) => mapEpisodeToFeed(e, cfg.country)),
          })),
          8000
        )
      );
      if (step < 3) {
        spotJobs.push(
          runFeedJob(
            "podcasts",
            searchPodcasts(q, cfg.country, signal, 14, step * 14).then((list) => ({
              items: list.slice(0, 6).map((s) => mapShowToFeed(s, cfg.country)),
            })),
            8000
          )
        );
      }
    } else {
      const seedA = podDeck[(step * 2) % podDeck.length];
      const seedB = podDeck[(step * 2 + 1) % podDeck.length];
      const round = Math.floor((step * 2) / podDeck.length);
      const offset = ((round + (useRandom ? seed % 3 : 0)) % 4) * 28;
      epJobs.push(
        runFeedJob(
          "podcasts",
          searchEpisodes(seedA, cfg.country, signal, 26, offset).then((list) => ({
            items: list.map((e) => mapEpisodeToFeed(e, cfg.country)),
          })),
          8000
        )
      );
      if (seedB && seedB !== seedA) {
        epJobs.push(
          runFeedJob(
            "podcasts",
            searchEpisodes(seedB, cfg.country, signal, 20, offset).then((list) => ({
              items: list.map((e) => mapEpisodeToFeed(e, cfg.country)),
            })),
            8000
          )
        );
      }
      spotJobs.push(
        runFeedJob(
          "podcasts",
          searchPodcasts(seedA, cfg.country, signal, 12, ((round + (useRandom ? seed : 0)) % 3) * 12).then((list) => ({
            items: (useRandom ? seededShuffle(list, seed + step * 5) : list).slice(0, 5).map((s) => mapShowToFeed(s, cfg.country)),
          })),
          8000
        )
      );
    }
  }

  if (wantMusic) {
    // Персональный «Микс»: каждый третий шаг берёт жанр из избранных/недавних станций пользователя
    const personalMusic = !q && cfg.personal?.music.length ? cfg.personal.music : [];
    const personalStep = personalMusic.length > 0 && step % 3 === 2;
    const personalTerm = personalStep ? personalMusic[Math.floor(step / 3) % personalMusic.length] : "";
    const musicTerm = q || personalTerm || musDeck[step % musDeck.length];
    const basePage = q
      ? step + 1
      : personalStep
        ? Math.floor(step / (3 * personalMusic.length)) + 2
        : Math.floor(step / musDeck.length) + 1;
    const musicPage = useRandom ? basePage + ((seed + step) % 2) : basePage;
    const altMusicTerm = !q ? musDeck[(step + 3) % musDeck.length] : "";
    // personalTerm уже в формате жанра Audius (Electronic, Jazz, Ambient…), а musicTerm — строка из seed-списка
    const audiusGenre = !q ? (personalTerm || audiusGenreForStationGenre(musicTerm)) : undefined;

    if (activeSources.has("audius")) {
      trJobs.push(
        runFeedJob(
          "audius",
          searchAudiusTracks({
            text: musicTerm,
            page: musicPage,
            limit: 22,
            signal,
            sort: useRandom && (seed + step) % 3 === 0 ? "latest" : "popular",
            genre: audiusGenre,
          }).then((r) => ({
            items: r.tracks.filter((t) => !(t.duration && t.duration > 20 * 60)).map(mapTrackToFeed),
            hasMoreHint: r.hasMore,
          })),
          8000
        )
      );
    }
    if (activeSources.has("openverse")) {
      trJobs.push(
        runFeedJob(
          "openverse",
          searchOpenverseTracks({ text: altMusicTerm || musicTerm, scope: "all", page: musicPage, signal }).then((r) => ({
            items: r.tracks.map(mapTrackToFeed),
            hasMoreHint: r.hasMore,
          })),
          8000
        )
      );
    }
    if (activeSources.has("commons") && (q ? step < 5 : activeSources.size === 1 || step % 2 === 1)) {
      trJobs.push(
        runFeedJob(
          "commons",
          searchCommonsTracks({ text: musicTerm, scope: "all", page: musicPage, signal }).then((r) => ({
            items: r.tracks.slice(0, activeSources.size === 1 ? 20 : 10).map(mapTrackToFeed),
            hasMoreHint: r.hasMore,
          })),
          8500
        )
      );
    }
    if (activeSources.has("ia")) {
      const iaLimit = iaOnly ? 18 : 6;
      const iaTimeout = iaOnly ? 15_000 : 10_000;
      if (q) {
        const matchedGenre = findArchiveGenre(q);
        spotJobs.push(
          runFeedJob(
            "ia",
            (matchedGenre
              ? searchAlbums(matchedGenre.query, step + 1, signal)
              : searchArchiveAudio(q, step + 1, signal)
            ).then((p) => ({
              items: p.albums.slice(0, iaLimit).map(mapAlbumToFeed),
              hasMoreHint: p.hasMore,
            })),
            iaTimeout
          )
        );
      } else if (iaDeck.length > 0) {
        const personalIaGenre = personalTerm ? findArchiveGenre(personalTerm) : undefined;
        const iaQuery = personalIaGenre ? personalIaGenre.query : iaDeck[step % iaDeck.length];
        const iaBasePage = personalIaGenre
          ? Math.floor(step / (3 * personalMusic.length)) + 1
          : Math.floor(step / iaDeck.length) + 1;
        const iaSort: ArchiveSort = useRandom
          ? ARCHIVE_FEED_SORTS[(seed + step) % ARCHIVE_FEED_SORTS.length]
          : "downloads desc";
        spotJobs.push(
          runFeedJob(
            "ia",
            searchAlbums(iaQuery, iaBasePage, signal, iaSort).then((p) => ({
              items: (useRandom ? seededShuffle(p.albums, seed + step * 17) : p.albums).slice(0, iaLimit).map(mapAlbumToFeed),
              hasMoreHint: p.hasMore,
            })),
            iaTimeout
          )
        );
      }
    }
  }

  const allJobGroups = await Promise.all([
    Promise.all(epJobs),
    Promise.all(trJobs),
    Promise.all(spotJobs),
  ]);

  if (signal?.aborted) {
    return { items: [], hasMore: true };
  }

  const [epResults, trResults, spotResults] = allJobGroups;
  const allResults = [...epResults, ...trResults, ...spotResults];
  const failedSources = [...new Set(allResults.filter((r) => !r.ok).map((r) => r.source))];
  const allFailed = allResults.length > 0 && allResults.every((r) => !r.ok);

  // Ранжирование порции: в поиске — по свежести/популярности, в обзорной волне — живой перемешанный порядок.
  const sortedEps = epResults
    .flatMap((r) => r.items)
    .sort((a, b) => {
      const da = a.kind === "episode" ? a.publishedAt : "";
      const db = b.kind === "episode" ? b.publishedAt : "";
      if (da && db) return db.localeCompare(da);
      if (da) return -1;
      if (db) return 1;
      return 0;
    });
  const flatEps = useRandom ? seededShuffle(sortedEps, seed + step * 31) : sortedEps;

  const sortedTracks = trResults
    .flatMap((r) => r.items)
    .sort((a, b) => {
      const pa = a.kind === "track" ? a.track.popularity ?? 0 : 0;
      const pb = b.kind === "track" ? b.track.popularity ?? 0 : 0;
      return pb - pa;
    });
  const flatTracks = useRandom
    ? sortedTracks.length > 6
      ? [
          ...seededShuffle(sortedTracks.slice(0, 12), seed + step * 41),
          ...seededShuffle(sortedTracks.slice(12), seed + step * 43),
        ]
      : seededShuffle(sortedTracks, seed + step * 41)
    : sortedTracks;

  const flatSpots = interleaveSpotlights(spotResults.map((r) => r.items));

  const uniqueEps = registerUnique(cursor, flatEps);
  const uniqueTracks = registerUnique(cursor, flatTracks);
  const uniqueSpots = registerUnique(cursor, flatSpots);

  const merged = interleaveBuckets(uniqueEps, uniqueTracks, uniqueSpots);

  if (allFailed) {
    // Откатываем шаг, чтобы «Повторить» запросил ту же порцию, а не пропустил её
    cursor.step = step;
    return { items: [], hasMore: true, allFailed: true, failedSources };
  }

  if (merged.length === 0) {
    cursor.exhaustedCount += 1;
  } else {
    cursor.exhaustedCount = 0;
  }

  // В поиске Archive.org-only уважаем точный признак окончания выдачи
  if (q && iaOnly) {
    const iaResult = spotResults.find((r) => r.source === "ia");
    const iaHasMore = iaResult?.ok && iaResult.hasMoreHint !== false && merged.length > 0;
    return { items: merged, hasMore: !!iaHasMore && step < 20, failedSources };
  }

  // В обзорном режиме поток практически бесконечен; в режиме точечного поиска останавливаемся после 2 пустых шагов подряд
  const hasMore = q ? cursor.exhaustedCount < 2 && step < 14 : cursor.exhaustedCount < 3 && step < 60;
  return { items: merged, hasMore, failedSources };
}

export interface FeedClientFilters {
  format: FeedFormatFilter;
  duration: FeedDurationFilter;
  offline: FeedOfflineFilter;
  sort: FeedSortMode;
  cachedIds: Set<string>;
}

export function isFeedItemCached(item: FeedItem, cachedIds: Set<string>): boolean {
  if (item.kind === "episode" || item.kind === "track") {
    return cachedIds.has(itemStationId(item.playlistItem.id)) || cachedIds.has(item.playlistItem.id);
  }
  return false;
}

export function filterAndSortFeed(items: FeedItem[], f: FeedClientFilters): FeedItem[] {
  const filtered = items.filter((it) => {
    if (f.format === "playable" && it.kind !== "episode" && it.kind !== "track") return false;
    if (f.format === "collections" && it.kind !== "show" && it.kind !== "album") return false;

    if (f.offline === "downloadable" && !it.canDownload) return false;
    if (f.offline === "cached" && !isFeedItemCached(it, f.cachedIds)) return false;

    if (f.duration !== "any") {
      // Шоу и альбомы без фиксированной секунды не подходят под строгий фильтр длительности дорожки
      if (it.durationSec <= 0) return false;
      if (f.duration === "short" && it.durationSec > 7 * 60) return false;
      if (f.duration === "medium" && (it.durationSec <= 7 * 60 || it.durationSec > 30 * 60)) return false;
      if (f.duration === "long" && it.durationSec <= 30 * 60) return false;
    }
    return true;
  });

  if (f.sort === "smart") return filtered;

  return [...filtered].sort((a, b) => {
    if (f.sort === "fresh") {
      if (a.publishedAt && b.publishedAt) return b.publishedAt.localeCompare(a.publishedAt);
      if (a.publishedAt) return -1;
      if (b.publishedAt) return 1;
      return 0;
    }
    if (f.sort === "short_first") {
      const da = a.durationSec > 0 ? a.durationSec : Number.MAX_SAFE_INTEGER;
      const db = b.durationSec > 0 ? b.durationSec : Number.MAX_SAFE_INTEGER;
      return da - db;
    }
    if (f.sort === "long_first") {
      return b.durationSec - a.durationSec;
    }
    return 0;
  });
}

/* ------ Память сессии ленты: при возврате во вкладку «Обзор» позиция и карточки сохраняются ------ */
export interface SavedFeedSession {
  key: string;
  items: FeedItem[];
  hasMore: boolean;
  cursor: FeedCursor;
}

let savedFeedSession: SavedFeedSession | null = null;

export function getSavedFeedSession(key: string): SavedFeedSession | null {
  return savedFeedSession && savedFeedSession.key === key ? savedFeedSession : null;
}

export function setSavedFeedSession(next: SavedFeedSession): void {
  savedFeedSession = next;
}
