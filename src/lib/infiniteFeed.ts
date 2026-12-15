import { ARCHIVE_GENRES, COLLECTIONS, searchAlbums, searchTextAlbums, type Album } from "./archive";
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

/**
 * Музыкальные предпочтения пользователя для персонального «Микса» (жанры избранных/недавних станций).
 * Передаются в конфиг ленты как есть — строки seed-запросов, а не id.
 */
export interface FeedPersonalSeeds {
  /** Англоязычные жанры Audius из избранных/недавних станций (Electronic, Jazz, Ambient…). */
  music: string[];
}

/** Русские жанры станций → английские жанры Audius (для genre-фильтра и seed-запросов). */
const AUDIUS_GENRE_BY_STATION_GENRE: Record<string, string> = {
  "электроника": "Electronic",
  "джаз": "Jazz",
  "эмбиент / чилаут": "Ambient",
  "хип-хоп": "Hip-Hop/Rap",
  "рок": "Rock",
  "метал": "Metal",
  "поп": "Pop",
  "ретро": "Disco",
  "инди": "Alternative",
  "классика": "Classical",
  "блюз": "Blues",
  "кантри": "Country",
  "регги": "Reggae",
  "фолк": "Folk",
  "фанк": "Funk",
  "саундтрек": "Soundtrack",
  "латиноамериканская музыка": "Latin",
};

/** Жанр станции (рус.) → жанр Audius (англ.), если известен. */
export function audiusGenreForStationGenre(genre: string): string | undefined {
  return AUDIUS_GENRE_BY_STATION_GENRE[genre.trim().toLowerCase()];
}

/**
 * Персональные семена «Микса»: жанры избранных (и, если их мало, недавних) станций → жанры Audius.
 * Пустой список — «Микс» остаётся тематическим по категории.
 */
export function buildPersonalSeeds(stations: ReadonlyArray<{ genre?: string; favorite?: boolean; lastPlayedAt?: number; kind?: string }>): FeedPersonalSeeds | undefined {
  const ranked = [...stations]
    .filter((s) => s.genre && s.kind !== "vod")
    .sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0));
  const out: string[] = [];
  for (const st of ranked) {
    const g = audiusGenreForStationGenre(st.genre ?? "");
    if (g && !out.includes(g)) out.push(g);
    if (out.length >= 3) break;
  }
  return out.length ? { music: out } : undefined;
}

export const ALL_FEED_SOURCES: FeedSourceId[] = ["podcasts", "audius", "openverse", "ia", "commons"];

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
      COLLECTIONS[0].query,
      COLLECTIONS[9].query,
      COLLECTIONS[28].query,
      COLLECTIONS[15].query,
      ARCHIVE_GENRES[2].query,
      ARCHIVE_GENRES[5].query,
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
}

export interface FeedCursor {
  step: number;
  seen: Set<string>;
  exhaustedCount: number;
}

export function createFeedCursor(): FeedCursor {
  return { step: 0, seen: new Set<string>(), exhaustedCount: 0 };
}

function normKey(s?: string | null): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[?#].*$/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function fingerprintOf(item: FeedItem): string[] {
  const keys = [item.uid];
  if (item.kind === "episode" || item.kind === "track") {
    if (item.playlistItem.url) keys.push("u:" + normKey(item.playlistItem.url));
    keys.push(`t:${normKey(item.title)}::${normKey(item.subtitle)}`);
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
}

/**
 * Подгружает следующую порцию бесконечной ленты, вращая тематические семена и страницы источников.
 * Устойчива к сбоям отдельных API (`Promise.allSettled`).
 */

/** Медленный/зависший API не должен задерживать всю партию: дедлайн на источник. */
function withDeadline<T>(p: Promise<T>, fallback: T, ms = 7000): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      }
    );
  });
}

/* --- Прогрев следующей порции ленты: доскроллили — следующая партия уже готова --- */

const batchCache = new Map<string, FeedBatchResult>();
const batchInFlight = new Map<string, Promise<FeedBatchResult>>();
const BATCH_CACHE_LIMIT = 24;

function batchCacheKey(cfg: FeedQueryConfig, step: number): string {
  const personal = cfg.personal ? cfg.personal.music.join(",") : "";
  return [cfg.query.trim().toLowerCase(), cfg.category, cfg.content, cfg.country, [...cfg.sources].sort().join(","), personal, step].join("|");
}

function rememberBatch(key: string, value: FeedBatchResult) {
  if (batchCache.size >= BATCH_CACHE_LIMIT) {
    const oldest = batchCache.keys().next().value;
    if (oldest !== undefined) batchCache.delete(oldest);
  }
  batchCache.set(key, value);
}

/** Фоново греет следующую порцию ленты для текущей сессии (категория/поиск/фильтры). */
export function prefetchNextFeedBatch(cfg: FeedQueryConfig, cursor: FeedCursor): void {
  const key = batchCacheKey(cfg, cursor.step);
  if (batchCache.has(key) || batchInFlight.has(key)) return;
  // Клон курсора: prefetch не двигает настоящий курсор и не портит дедупликацию
  const clone: FeedCursor = { step: cursor.step, seen: new Set(cursor.seen), exhaustedCount: cursor.exhaustedCount };
  const job = fetchNextFeedBatch(cfg, clone)
    .then((res) => {
      rememberBatch(key, res);
      return res;
    })
    .catch(() => ({ items: [], hasMore: true }))
    .finally(() => {
      batchInFlight.delete(key);
    });
  batchInFlight.set(key, job);
}

export async function fetchNextFeedBatch(
  cfg: FeedQueryConfig,
  cursor: FeedCursor,
  signal?: AbortSignal
): Promise<FeedBatchResult> {
  const cat = FEED_CATEGORIES.find((c) => c.id === cfg.category) ?? FEED_CATEGORIES[0];
  const step = cursor.step;
  cursor.step = step + 1;

  // Если порцию уже прогрели фоном (prefetchNextFeedBatch) — отдаем мгновенно
  const cacheKey = batchCacheKey(cfg, step);
  const cachedBatch = batchCache.get(cacheKey);
  if (cachedBatch) {
    batchCache.delete(cacheKey);
    registerUnique(cursor, cachedBatch.items);
    return cachedBatch;
  }

  const activeSources = new Set<FeedSourceId>(cfg.sources.length ? cfg.sources : ALL_FEED_SOURCES);
  const wantPodcasts = cfg.content !== "music" && activeSources.has("podcasts");
  const wantMusic =
    cfg.content !== "podcasts" &&
    (activeSources.has("audius") || activeSources.has("openverse") || activeSources.has("ia") || activeSources.has("commons"));

  const q = cfg.query.trim();
  const useRuSeeds = cfg.country === "ru" || cfg.country === "kz";
  const podDeck = useRuSeeds ? cat.podcastSeedsRu : cat.podcastSeedsGlobal;
  const musDeck = cat.musicSeeds;
  const iaDeck = cat.archiveQueries;

  const epJobs: Promise<FeedItem[]>[] = [];
  const trJobs: Promise<FeedItem[]>[] = [];
  const spotJobs: Promise<FeedItem[]>[] = [];

  if (wantPodcasts) {
    if (q) {
      // В режиме поиска сначала листаем offset (0, 35, 70), затем расширяем семантику запроса
      const primaryOffset = step < 4 ? step * 35 : 0;
      const suffixList = useRuSeeds ? SEARCH_EXPANSIONS_RU : SEARCH_EXPANSIONS_EN;
      const expTerm =
        step < 4 ? q : `${q} ${suffixList[(step - 3) % suffixList.length]}`.trim();
      epJobs.push(
        searchEpisodes(expTerm, cfg.country, signal, 35, primaryOffset)
          .then((list) => list.map((e) => mapEpisodeToFeed(e, cfg.country)))
          .catch(() => [])
      );
      if (step < 3) {
        spotJobs.push(
          searchPodcasts(q, cfg.country, signal, 14, step * 14)
            .then((list) => list.slice(0, 6).map((s) => mapShowToFeed(s, cfg.country)))
            .catch(() => [])
        );
      }
    } else {
      // В режиме бесконечной ленты берем сразу 2 разных тематических зерна на шаг + листаем offset при повторных кругах
      const seedA = podDeck[(step * 2) % podDeck.length];
      const seedB = podDeck[(step * 2 + 1) % podDeck.length];
      const round = Math.floor((step * 2) / podDeck.length);
      const offset = (round % 4) * 28;
      epJobs.push(
        searchEpisodes(seedA, cfg.country, signal, 26, offset)
          .then((list) => list.map((e) => mapEpisodeToFeed(e, cfg.country)))
          .catch(() => [])
      );
      if (seedB && seedB !== seedA) {
        epJobs.push(
          searchEpisodes(seedB, cfg.country, signal, 20, offset)
            .then((list) => list.map((e) => mapEpisodeToFeed(e, cfg.country)))
            .catch(() => [])
        );
      }
      spotJobs.push(
        searchPodcasts(seedA, cfg.country, signal, 12, (round % 3) * 12)
          .then((list) => list.slice(0, 5).map((s) => mapShowToFeed(s, cfg.country)))
          .catch(() => [])
      );
    }
  }

  if (wantMusic) {
    // Персональный «Микс»: каждый третий шаг берёт жанр из избранных/недавних станций пользователя
    const personalMusic = !q && cfg.personal?.music.length ? cfg.personal.music : [];
    const personalStep = personalMusic.length > 0 && step % 3 === 2;
    const personalTerm = personalStep ? personalMusic[Math.floor(step / 3) % personalMusic.length] : "";
    const musicTerm = q || personalTerm || musDeck[step % musDeck.length];
    const musicPage = q ? step + 1 : Math.floor(step / musDeck.length) + 1;
    const altMusicTerm = !q ? musDeck[(step + 3) % musDeck.length] : "";
    // Жанр Audius для genre-фильтра: только у известных жанров (электроника/джаз/эмбиент/…)
    const audiusGenre = !q ? audiusGenreForStationGenre(personalTerm) ?? audiusGenreForStationGenre(musicTerm) : undefined;

    if (activeSources.has("audius")) {
      trJobs.push(
        searchAudiusTracks({ text: musicTerm, page: musicPage, limit: 22, signal, sort: "popular", genre: audiusGenre })
          // «Лента» ≠ «всё подряд»: живые сеты длиннее 20 минут оставляем для точечного поиска
          .then((r) => r.tracks.filter((t) => !(t.duration && t.duration > 20 * 60)).map(mapTrackToFeed))
          .catch(() => [])
      );
    }
    if (activeSources.has("openverse")) {
      trJobs.push(
        searchOpenverseTracks({ text: altMusicTerm || musicTerm, scope: "all", page: musicPage, signal })
          .then((r) => r.tracks.map(mapTrackToFeed))
          .catch(() => [])
      );
    }
    if (activeSources.has("commons") && (q ? step < 5 : step % 2 === 1)) {
      trJobs.push(
        searchCommonsTracks({ text: musicTerm, scope: "all", page: musicPage, signal })
          .then((r) => r.tracks.slice(0, 10).map(mapTrackToFeed))
          .catch(() => [])
      );
    }
    if (activeSources.has("ia")) {
      if (q) {
        const matchedGenre = ARCHIVE_GENRES.find(
          (g) => g.label.toLowerCase() === q.toLowerCase() || g.aliases.some((a) => a.toLowerCase() === q.toLowerCase())
        );
        spotJobs.push(
          (matchedGenre
            ? searchAlbums(matchedGenre.query, step + 1, signal)
            : searchTextAlbums(q, "all", step + 1, signal)
          )
            .then((p) => p.albums.slice(0, 6).map(mapAlbumToFeed))
            .catch(() => [])
        );
      } else if (iaDeck.length > 0) {
        const iaQuery = iaDeck[step % iaDeck.length];
        const iaPage = Math.floor(step / iaDeck.length) + 1;
        spotJobs.push(
          searchAlbums(iaQuery, iaPage, signal)
            .then((p) => p.albums.slice(0, 6).map(mapAlbumToFeed))
            .catch(() => [])
        );
      }
    }
  }

  // Медленный/зависший API не задерживает всю партию: у каждого источника дедлайн 7 с
  const [epGroups, trGroups, spotGroups] = await Promise.all([
    Promise.all(epJobs.map((j) => withDeadline(j, [] as FeedItem[]))),
    Promise.all(trJobs.map((j) => withDeadline(j, [] as FeedItem[]))),
    Promise.all(spotJobs.map((j) => withDeadline(j, [] as FeedItem[]))),
  ]);

  if (signal?.aborted) {
    return { items: [], hasMore: true };
  }

  // Ранжирование порции: свежие выпуски выше старых, популярные треки выше случайных.
  const flatEps = epGroups.flat().sort((a, b) => {
    const da = a.kind === "episode" ? a.publishedAt : "";
    const db = b.kind === "episode" ? b.publishedAt : "";
    if (da && db) return db.localeCompare(da);
    if (da) return -1;
    if (db) return 1;
    return 0;
  });
  const flatTracks = trGroups.flat().sort((a, b) => {
    const pa = a.kind === "track" ? a.track.popularity ?? 0 : 0;
    const pb = b.kind === "track" ? b.track.popularity ?? 0 : 0;
    return pb - pa;
  });

  const uniqueEps = registerUnique(cursor, flatEps);
  const uniqueTracks = registerUnique(cursor, flatTracks);
  const uniqueSpots = registerUnique(cursor, spotGroups.flat());

  const merged = interleaveBuckets(uniqueEps, uniqueTracks, uniqueSpots);

  if (merged.length === 0) {
    cursor.exhaustedCount += 1;
  } else {
    cursor.exhaustedCount = 0;
  }

  // В обзорном режиме поток практически бесконечен; в режиме точечного поиска останавливаемся после 2 пустых шагов подряд
  const hasMore = q ? cursor.exhaustedCount < 2 && step < 14 : cursor.exhaustedCount < 3 && step < 60;
  return { items: merged, hasMore };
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
