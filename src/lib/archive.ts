import type { PlaylistItem } from "./types";
import { lookupArchiveAlbumBriefly } from "./albumArt.js";
import { CDDA_SECTOR_BYTES, CDDA_SECTORS_PER_SECOND, makeCddaTrackUrl, parseCueSheet, type CueAudioTrack } from "./cdda.js";
import { estimate7zAudioDuration, make7zTrackUrl } from "./sevenZipUrl.js";
import { safeStorage } from "./safeStorage.js";
import { fixText } from "./text.js";

/**
 * Internet Archive (archive.org) — публичная библиотека с открытым API без ключа.
 * Здесь лежат сборники песен, которые можно слушать и скачивать для офлайна.
 * Права на записи принадлежат правообладателям: пользуйтесь тем, что вам разрешено.
 */

const BASE = "https://archive.org";

export interface Album {
  id: string;
  title: string;
  creator: string;
  year: string;
  downloads: number;
  /** Why a free-text search returned this item; preset collections leave it unset. */
  match?: AlbumSearchMatch;
  /** Заполняется после быстрой проверки metadata: 1 = одиночная запись, >1 = сборник. */
  trackCount?: number;
  cover?: string;
  /** true — исполнитель и название совпали с запросом релиза, а не просто «похоже». */
  exact?: boolean;
}

export type AlbumSearchMatch = "artist" | "title" | "subject";
export type AlbumSearchScope = "artist" | "all";

export interface AlbumSearchPage {
  albums: Album[];
  hasMore: boolean;
  limited?: boolean;
}

const SEARCH_PAGE_SIZE = 30;
const SEARCH_BATCH_SIZE = 50;
const MAX_SEARCH_BATCHES = 12;

export interface Collection {
  id: string;
  title: string;
  desc: string;
  query: string;
  hue: number;
  glyph: string;
  group: "russian" | "decades" | "world" | "regional" | "instrumental" | "family";
}

export const COLLECTION_GROUPS = [
  { id: "russian", title: "На русском", desc: "Шансон, барды, эстрада и песни прошлых лет" },
  { id: "decades", title: "Эпохи и десятилетия", desc: "Рок-н-ролл, свинг, диско и музыка 80-х и 90-х" },
  { id: "world", title: "Музыка мира", desc: "Танго, босса-нова, фламенко и французская песня" },
  { id: "regional", title: "Музыка регионов", desc: "Армянские, греческие, японские, корейские и итальянские традиции" },
  { id: "instrumental", title: "Инструментальная", desc: "Классика, пианино, эмбиент и саундтреки" },
  { id: "family", title: "Семья и праздники", desc: "Детские, зимние и военные песни" },
] as const;

/** Популярные жанры: русские и английские названия ведут к жанровым темам Archive. */
export interface ArchiveGenre {
  id: string;
  label: string;
  aliases: string[];
  query: string;
}

export const ARCHIVE_GENRES: ArchiveGenre[] = [
  { id: "rock", label: "Рок", aliases: ["рок", "rock", "rock music", "рок-музыка"], query: '(subject:rock OR subject:"rock music" OR subject:rockabilly OR subject:"rock and roll")' },
  { id: "pop", label: "Поп", aliases: ["поп", "поп-музыка", "поп музыка", "pop", "pop music"], query: '(subject:pop OR subject:"pop music" OR subject:electropop)' },
  { id: "jazz", label: "Джаз", aliases: ["джаз", "jazz"], query: "(subject:jazz OR subject:swing OR subject:bebop)" },
  { id: "classical", label: "Классика", aliases: ["классика", "классическая музыка", "classical", "classical music"], query: '(subject:classical OR subject:"classical music" OR subject:symphony OR subject:opera)' },
  { id: "hip-hop", label: "Хип-хоп", aliases: ["хип-хоп", "хип хоп", "рэп", "hip hop", "hip-hop", "rap"], query: '(subject:"hip hop" OR subject:hip-hop OR subject:rap OR subject:hiphop)' },
  { id: "electronic", label: "Электроника", aliases: ["электроника", "электронная музыка", "электронная", "electronic", "electronic music"], query: '(subject:electronic OR subject:"electronic music" OR subject:techno OR subject:house OR subject:trance OR subject:edm)' },
  { id: "blues", label: "Блюз", aliases: ["блюз", "blues"], query: "subject:blues" },
  { id: "metal", label: "Метал", aliases: ["метал", "металл", "тяжёлый металл", "тяжелый металл", "metal", "heavy metal"], query: '(subject:metal OR subject:"heavy metal" OR subject:metalcore)' },
  { id: "country", label: "Кантри", aliases: ["кантри", "country", "country music"], query: '(subject:country OR subject:"country music" OR subject:bluegrass)' },
  { id: "folk", label: "Фолк", aliases: ["фолк", "народная музыка", "folk", "folk music", "folklore"], query: '(subject:folk OR subject:"folk music" OR subject:folklore OR subject:"traditional music")' },
  { id: "ambient", label: "Эмбиент", aliases: ["эмбиент", "эмбиентная музыка", "ambient", "ambient music"], query: '(subject:ambient OR subject:"ambient music" OR subject:soundscape OR subject:drone OR subject:"new age")' },
  { id: "reggae", label: "Регги", aliases: ["регги", "reggae"], query: "(subject:reggae OR subject:ska OR subject:dub)" },
  { id: "disco", label: "Диско", aliases: ["диско", "disco"], query: "(subject:disco OR subject:funk)" },
  { id: "chanson", label: "Шансон", aliases: ["шансон", "русский шансон", "chanson", "russian chanson"], query: '(subject:шансон OR subject:chanson OR subject:"russian chanson")' },
  { id: "soundtrack", label: "Саундтреки", aliases: ["саундтрек", "саундтреки", "музыка из кино", "soundtrack", "film music", "movie soundtrack"], query: '(subject:soundtrack OR subject:"film music" OR subject:"movie soundtrack")' },
  { id: "latin", label: "Латино", aliases: ["латина", "латино", "латиноамериканская музыка", "latin", "latin music", "salsa", "самба"], query: '(subject:"latin music" OR subject:salsa OR subject:samba OR subject:tango)' },
];

/** Готовые подборки: каждая — поисковый запрос к архиву. */
export const COLLECTIONS: Collection[] = [
  { id: "chanson", group: "russian", title: "Хиты шансона", desc: "Русский шансон и авторская песня", query: '(subject:шансон OR title:шансон OR title:"хиты шансона" OR subject:"русский шансон")', hue: 18, glyph: "mic" },
  { id: "bard", group: "russian", title: "Бардовская песня", desc: "Авторская песня под гитару", query: '(subject:"авторская песня" OR title:"авторская песня" OR title:"бардовская песня" OR subject:"russian bard")', hue: 38, glyph: "guitar" },
  { id: "soviet", group: "russian", title: "Советская эстрада", desc: "Песни СССР, ВИА и эстрада 60–80-х", query: '(title:"советская эстрада" OR title:"песни ссср" OR title:"советские песни" OR subject:"советская эстрада" OR subject:"soviet pop")', hue: 4, glyph: "disc" },
  { id: "romance", group: "russian", title: "Романсы", desc: "Русские и цыганские романсы", query: '(subject:романс OR title:романсы OR title:романс OR subject:"russian romance")', hue: 335, glyph: "music2" },
  { id: "folkru", group: "russian", title: "Народные песни", desc: "Русский фольклор и хоровое пение", query: '(title:"русские народные песни" OR subject:"russian folk music" OR subject:"русские народные песни")', hue: 112, glyph: "music" },

  { id: "jazz", group: "decades", title: "Джаз 20–50-х", desc: "Свинг, биг-бэнды и ранний джаз", query: "(subject:jazz OR subject:swing) AND date:[1920-01-01 TO 1959-12-31]", hue: 210, glyph: "piano" },
  { id: "rock50", group: "decades", title: "Рок-н-ролл 50-х", desc: "Классика рок-н-ролла и рокабилли", query: '(subject:"rock and roll" OR subject:rockabilly) AND date:[1950-01-01 TO 1965-12-31]', hue: 24, glyph: "guitar" },
  { id: "soul60", group: "decades", title: "Соул 60-х", desc: "Винтажный соул, Motown и R&B", query: '(subject:soul OR subject:"rhythm and blues" OR subject:motown) AND date:[1955-01-01 TO 1969-12-31]', hue: 350, glyph: "disc" },
  { id: "disco70", group: "decades", title: "Диско 70-х", desc: "Диско, фанк и танцевальные хиты", query: '(subject:disco OR subject:funk) AND date:[1970-01-01 TO 1982-12-31]', hue: 300, glyph: "sparkles" },
  { id: "eighties", group: "decades", title: "80-е", desc: "Синтипоп, new wave и кассетная эпоха", query: '(subject:"1980s" OR subject:"new wave" OR subject:synthpop OR title:"80s")', hue: 265, glyph: "tape" },
  { id: "hits90s", group: "decades", title: "Хиты 90-х", desc: "Популярные песни, танцевальные миксы и сборники 1990-х", query: '(title:"90s songs" OR title:"90s mix" OR title:"90s party hits" OR subject:"90s hits")', hue: 280, glyph: "sparkles" },
  { id: "eurodance90s", group: "decades", title: "Евродэнс 90-х", desc: "Танцевальная поп-музыка и сборники евродэнса", query: '(title:"90s Eurodance" OR title:"Eurodance Anos 90" OR subject:"90s eurodance" OR title:"90s Disco Fever")', hue: 318, glyph: "audio" },
  { id: "britpop90s", group: "decades", title: "Бритпоп 90-х", desc: "Британская гитарная сцена и альтернативный рок", query: '(subject:britpop OR title:britpop) AND (subject:"90s" OR subject:"1990s")', hue: 174, glyph: "guitar" },
  { id: "grunge90s", group: "decades", title: "Гранж 90-х", desc: "Гранж и альтернативный гитарный рок", query: '(subject:grunge OR title:grunge) AND (subject:"90s" OR subject:"1990s")', hue: 183, glyph: "guitar" },
  { id: "indie00s", group: "decades", title: "Инди 2000-х", desc: "Инди-рок и независимая музыка 2000-х", query: '(subject:indie OR subject:"indie rock") AND (subject:"2000s" OR subject:"00s")', hue: 230, glyph: "guitar" },
  { id: "blues", group: "decades", title: "Классический блюз", desc: "Блюз и госпел начала века", query: "(subject:blues OR subject:gospel) AND date:[1900-01-01 TO 1969-12-31]", hue: 235, glyph: "music" },

  { id: "bossa", group: "world", title: "Босса-нова", desc: "Бразильская босса-нова и самба", query: '(subject:"bossa nova" OR subject:samba)', hue: 145, glyph: "sun" },
  { id: "tango", group: "world", title: "Танго", desc: "Аргентинское танго и бандонеон", query: '(subject:tango OR title:tango)', hue: 8, glyph: "music" },
  { id: "flamenco", group: "world", title: "Фламенко", desc: "Испанская гитара и канте", query: '(subject:flamenco OR title:flamenco)', hue: 25, glyph: "guitar" },
  { id: "french", group: "world", title: "Французский шансон", desc: "Классическая французская песня", query: '(subject:"french chanson" OR subject:"chanson française" OR title:"french chanson")', hue: 220, glyph: "mic" },
  { id: "latin", group: "world", title: "Латинская музыка", desc: "Сальса, мамбо и кубинские ритмы", query: '(subject:salsa OR subject:mambo OR subject:"latin music" OR subject:cuban)', hue: 42, glyph: "party" },

  { id: "armenian-chanson", group: "regional", title: "Армянский шансон", desc: "Армянский шансон, рабиз и кассетные сборники", query: '(title:"армянский шансон" OR title:"armenian chanson" OR subject:"armenian chanson" OR subject:rabiz OR title:rabiz)', hue: 12, glyph: "mic" },
  { id: "armenian-folk", group: "regional", title: "Армянские народные песни", desc: "Комитас, народные ансамбли и армянская музыка", query: '(title:"armenian folk songs" OR subject:"armenian folk music" OR title:"armenian music")', hue: 36, glyph: "guitar" },
  { id: "rebetiko", group: "regional", title: "Греческий ребетико", desc: "Греческая городская песня и бузуки", query: "subject:rebetiko", hue: 210, glyph: "music" },
  { id: "citypop", group: "regional", title: "Японский city pop", desc: "Японская поп-музыка и софт-рок 1970–80-х", query: 'subject:"city pop"', hue: 290, glyph: "disc" },
  { id: "korean-folk", group: "regional", title: "Корейские народные песни", desc: "Традиционные корейские песни и мелодии", query: '(title:"korean folk song" OR subject:"korean folk music")', hue: 340, glyph: "music2" },
  { id: "italian-songs", group: "regional", title: "Итальянские песни", desc: "Классика итальянской песни и поп-музыки", query: '(title:"classic italian songs" OR subject:"italian songs" OR subject:"italian pop")', hue: 145, glyph: "sparkles" },

  { id: "classical", group: "instrumental", title: "Классика", desc: "Оркестры, камерная и фортепианная музыка", query: '(subject:"classical music" OR subject:classical OR subject:symphony)', hue: 280, glyph: "music2" },
  { id: "piano", group: "instrumental", title: "Фортепиано", desc: "Сольные записи и тихая музыка", query: '(subject:piano OR title:piano) AND NOT subject:"piano roll"', hue: 205, glyph: "piano" },
  { id: "ambient", group: "instrumental", title: "Эмбиент", desc: "Дроны, звуковые пейзажи и медитация", query: '(subject:ambient OR subject:"soundscape" OR subject:drone)', hue: 185, glyph: "waves" },
  { id: "soundtrack", group: "instrumental", title: "Музыка из кино", desc: "Саундтреки и музыка к фильмам", query: '(subject:soundtrack OR subject:"film music" OR title:soundtrack)', hue: 30, glyph: "disc" },

  { id: "kids", group: "family", title: "Детские песни", desc: "Песни из мультфильмов и для малышей", query: '(title:"детские песни" OR subject:"детские песни" OR subject:"children\'s songs" OR title:"песни из мультфильмов")', hue: 140, glyph: "baby" },
  { id: "newyear", group: "family", title: "Новогодние песни", desc: "Зимние и новогодние хиты", query: '(title:"новогодние песни" OR subject:"новогодние песни" OR subject:"christmas songs")', hue: 190, glyph: "sparkles" },
  { id: "lullaby", group: "family", title: "Колыбельные", desc: "Тихая музыка и песни для сна", query: '(subject:lullaby OR title:колыбельные OR subject:колыбельные)', hue: 240, glyph: "moon" },
  { id: "war", group: "family", title: "Песни военных лет", desc: "Фронтовые и послевоенные песни", query: '(title:"песни военных лет" OR subject:"военные песни" OR subject:"world war ii songs")', hue: 80, glyph: "landmark" },
];

type SearchField = "creator" | "title" | "subject";
type VerifiedAlbum = Pick<Album, "trackCount" | "cover"> & { creator?: string };

function cleanSearchPhrase(text: string): string {
  return text
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/["\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeSearchText(value: string): string {
  return fixText(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const SPOKEN_WORD_MARKERS = [
  "audiobook", "audiobooks", "audio book", "audio books", "librivox", "project gutenberg", "spoken word",
  "unabridged", "abridged audiobook", "narrated", "narration", "read by", "read aloud", "book reading",
  "book on tape", "book on cd", "radio drama", "audio drama", "podcast", "popcast", "episode", "lecture", "sermon", "interview",
  "radio show", "radio program", "radio programme", "radio broadcast", "radio transmission", "aircheck",
  "film review", "movie review", "аудиокнига", "аудиокниги", "аудиоспектакль", "радиоспектакль", "радиопостановка",
  "читает", "читают", "чтение вслух", "лекция", "интервью", "this book", "эта книга", "в этой книге",
].map(normalizeSearchText);

/** Exact genre terms are translated to the Archive's commonly indexed English subjects. */
export function findArchiveGenre(text: string): ArchiveGenre | undefined {
  const normalized = normalizeSearchText(text);
  if (!normalized) return undefined;
  return ARCHIVE_GENRES.find((genre) => genre.aliases.some((alias) => normalizeSearchText(alias) === normalized));
}

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh", з: "z",
  и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
  с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch",
  ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya", і: "i", ї: "yi", є: "ye", ґ: "g",
};

function transliterateCyrillicToLatin(value: string): string {
  return value.replace(/[А-ЯЁІЇЄҐа-яёіїєґ]/g, (letter) => {
    const lower = letter.toLowerCase();
    const latin = CYRILLIC_TO_LATIN[lower];
    if (latin === undefined) return letter;
    return letter === lower || !latin ? latin : `${latin[0].toUpperCase()}${latin.slice(1)}`;
  });
}

// Conventional names cannot always be recovered with letter-by-letter transliteration.
// Apply only whole-name aliases, never substring replacement inside song titles.
const ARTIST_ALIASES = [
  ["Земфира", "Zemfira"],
  ["Океан Ельзи", "Океан Эльзы", "Океан Эльзи", "Okean Elzy", "Okean Elzi"],
];

/** Original spelling, known whole-name aliases and conservative transliteration. */
function searchVariants(text: string): string[] {
  const phrase = cleanSearchPhrase(text);
  if (!phrase || !normalizeSearchText(phrase)) return [];

  const aliases = ARTIST_ALIASES.find((group) => group.some((name) => [phrase, transliterateCyrillicToLatin(phrase)].some((candidate) => normalizeSearchText(name) === normalizeSearchText(candidate))));
  const candidates = [phrase, ...(aliases ?? [])];
  const genre = findArchiveGenre(phrase);
  if (genre) candidates.push(...genre.aliases);
  if (/\p{Script=Cyrillic}/u.test(phrase)) {
    const latin = transliterateCyrillicToLatin(phrase);
    candidates.push(latin, latin.replace(/yo/gi, "e"));
  }
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const normalized = normalizeSearchText(candidate);
    if (!normalized || seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

/** Варианты написания: оригинал, известные алиасы (Земфира/Zemfira) и транслитерация. */
export function artistSearchVariants(text: string): string[] {
  return searchVariants(text);
}

function phraseQuery(variants: string[], fields: SearchField[]): string {
  return `(${variants.flatMap((phrase) => fields.map((field) => `${field}:"${phrase}"`)).join(" OR ")})`;
}

/**
 * Builds exact-phrase queries. Performer mode is smart: the service first checks creator,
 * then can fall back to titles when Archive metadata omits the performer field.
 */
export function textQuery(text: string, scope: AlbumSearchScope = "artist"): string {
  const variants = searchVariants(text);
  if (!variants.length) return "";
  return phraseQuery(variants, scope === "artist" ? ["creator", "title"] : ["creator", "title", "subject"]);
}

interface Doc {
  identifier: string;
  title?: string | string[];
  creator?: string | string[];
  artist?: string | string[];
  subject?: string | string[];
  description?: string | string[];
  collection?: string | string[];
  year?: string | number;
  downloads?: number;
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(", ") : (v ?? ""));

/** «9convert.com - Трек», «www.youtube.com - ...» — мусорный префикс-хост в названиях рипов. */
function stripHostPrefix(title: string): string {
  return title.replace(/^\s*[a-z0-9-]+(?:\.[a-z]{2,4})+\s+-\s+/i, "");
}

function toAlbum(d: Doc, match?: AlbumSearchMatch, verifiedFiles?: VerifiedAlbum): Album {
  const cachedMeta = albumMetaCache.get(d.identifier);
  return {
    id: d.identifier,
    title: stripHostPrefix(fixText(one(d.title))) || d.identifier,
    creator: fixText(one(d.creator) || one(d.artist)),
    year: d.year ? String(d.year) : "",
    downloads: Number(d.downloads) || 0,
    cover: cachedMeta?.cover || `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
    ...(cachedMeta?.count ? { trackCount: cachedMeta.count } : {}),
    ...(verifiedFiles ?? {}),
    ...(match ? { match } : {}),
  };
}

export type ArchiveSort = "downloads desc" | "week desc" | "avg_rating desc";

async function requestAlbumDocs(
  query: string,
  page: number,
  rows: number,
  signal?: AbortSignal,
  sort: ArchiveSort = "downloads desc"
): Promise<{ docs: Doc[]; total: number }> {
  const p = new URLSearchParams();
  p.set("q", `(${query}) AND mediatype:audio`);
  for (const f of ["identifier", "title", "creator", "artist", "subject", "description", "collection", "year", "downloads"]) p.append("fl[]", f);
  p.append("sort[]", sort);
  p.set("rows", String(rows));
  // Archive отвечает 400 на page=undefined/0 — всегда валидный номер
  p.set("page", String(Math.max(1, Math.floor(page) || 1)));
  p.set("output", "json");
  const r = await fetch(`${BASE}/advancedsearch.php?${p}`, { signal });
  if (!r.ok) throw new Error(`Архив ответил ${r.status}`);
  const j = (await r.json()) as { response?: { docs?: Doc[]; numFound?: number } };
  const docs = j.response?.docs ?? [];
  return { docs, total: Number(j.response?.numFound) || docs.length };
}

/* --------------------------------------- поиск конкретного релиза --------------------------------------- */

const RELEASE_STOPWORDS = new Set([
  "the", "a", "an", "and", "of", "de", "la", "le", "el", "los", "las", "del", "и", "в", "на", "с", "для", "от", "из",
  "deluxe", "edition", "expanded", "remaster", "remastered", "special", "version", "bonus", "track", "album", "ep", "single",
]);

function releaseTokens(value: string): string[] {
  return normalizeSearchText(value)
    .split(" ")
    .filter((token) => token.length > 1 && !RELEASE_STOPWORDS.has(token));
}

function titleWithoutDecorations(title: string): string {
  return title
    .replace(/\((?:[^()]*)\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s[-–—]\s*(?:deluxe|expanded|remaster(?:ed)?|special|anniversary|edition).*$/i, " ")
    .replace(/[\s\u00a0]+/g, " ")
    .trim();
}

function tokenScore(haystack: string, tokens: string[]): number {
  if (!tokens.length) return 0;
  const normalized = ` ${haystack} `;
  return tokens.filter((token) => normalized.includes(token)).length / tokens.length;
}

interface ScoredRelease {
  album: Album;
  score: number;
  exact: boolean;
  downloads: number;
}

/**
 * Релиз из дискографии ищется не одной фразой, а набором способов:
 * точное имя исполнителя + название, название без скобок и пометок о переиздании,
 * транслитерация, токены названия. Совпадения ранжируются по пересечению слов и
 * проверяются по metadata, поэтому случайные записи со словом «Спасибо» больше не лезут в выдачу.
 */
export async function searchRelease(artist: string, title: string, signal?: AbortSignal): Promise<{
  albums: Album[];
  exact: number;
  limited: boolean;
}> {
  const artistVariants = searchVariants(artist);
  const plainTitle = titleWithoutDecorations(title) || title;
  const titleVariants = [...new Set([title, plainTitle, ...searchVariants(plainTitle)])].filter(Boolean);
  const titleTokens = releaseTokens(plainTitle).slice(0, 6);
  const artistTokens = releaseTokens(artist).slice(0, 6);
  if (!artistVariants.length || !titleVariants.length) return { albums: [], exact: 0, limited: false };

  const titleAlternatives = [
    ...titleVariants.map((variant) => `title:"${variant}"`),
    titleTokens.length > 1 ? `title:(${titleTokens.join(" AND ")})` : "",
    ...titleVariants.map((variant) => `subject:"${variant}"`),
  ].filter(Boolean);
  const artistAlternatives = [
    ...artistVariants.map((variant) => `creator:"${variant}"`),
    ...artistVariants.map((variant) => `subject:"${variant}"`),
    ...artistVariants.map((variant) => `title:"${variant}"`),
    artistTokens.length > 1 ? `creator:(${artistTokens.join(" AND ")})` : "",
  ].filter(Boolean);

  const query = `(${artistAlternatives.join(" OR ")}) AND (${titleAlternatives.join(" OR ")})`;
  const result = await requestAlbumDocs(query, 1, SEARCH_BATCH_SIZE, signal);

  const scored: ScoredRelease[] = [];
  const seen = new Set<string>();
  for (const doc of result.docs) {
    if (isSpokenWordArchiveItem(doc)) continue;
    const titleHay = `${one(doc.title)} ${one(doc.subject)}`;
    const artistHay = `${one(doc.creator)} ${one(doc.artist)} ${one(doc.subject)} ${doc.identifier}`;
    const titleScore = tokenScore(normalizeSearchText(titleHay), titleTokens);
    const phraseScore = titleVariants.some((variant) => normalizeSearchText(titleHay).includes(normalizeSearchText(variant))) ? 1 : 0;
    const artistScore = tokenScore(normalizeSearchText(artistHay), artistTokens);
    const declaredCreator = one(doc.creator).trim() || one(doc.artist).trim();
    // Название совпало, но указан другой автор — это чужой релиз, а не наш.
    if (!artistScore && declaredCreator) continue;
    if (!artistScore && (titleScore < 0.9 && !phraseScore)) continue;
    if (titleScore < 0.5 && !phraseScore) continue;
    const year = Number(doc.year) || 0;
    const score = 0.55 * Math.max(titleScore, phraseScore * 0.9) + 0.35 * Math.min(1, artistScore) + (year ? 0.05 : 0) + 0.05 * (phraseScore ? 1 : 0);
    const exact = (titleScore >= 0.8 || phraseScore === 1) && artistScore >= 0.5;
    seen.add(doc.identifier);
    scored.push({ album: toAlbum(doc, exact ? "artist" : "title"), score, exact, downloads: Number(doc.downloads) || 0 });
  }

  scored.sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score || b.downloads - a.downloads);

  // Archive часто подписывает концерт именем исполнителя, а название альбома хранит
  // только в metadata (поле album). Проверяем такие записи отдельно — иначе «Live»
  // выглядит как «ничего не найдено», хотя релиз лежит в архиве.
  const artistOnly = await requestAlbumDocs(`(${artistAlternatives.join(" OR ")})`, 1, SEARCH_BATCH_SIZE, signal);
  const candidates = artistOnly.docs.filter((doc) => !seen.has(doc.identifier)).slice(0, 8);
  await Promise.all(
    candidates.map(async (doc) => {
      try {
        const meta = await metadata(doc.identifier, signal);
        const metaTitle = `${meta.title} ${meta.album ?? ""} ${meta.creator}`;
        const titleScore = tokenScore(normalizeSearchText(metaTitle), titleTokens);
        const phrase = titleVariants.some((variant) => normalizeSearchText(metaTitle).includes(normalizeSearchText(variant)));
        const artistScore = tokenScore(normalizeSearchText(metaTitle), artistTokens);
        if ((titleScore < 0.8 && !phrase) || artistScore < 0.5) return;
        const albumTitle = fixText(meta.album || meta.title);
        const artistName = fixText(meta.creator) || fixText(artist);
        seen.add(doc.identifier);
        scored.push({
          album: {
            ...toAlbum(doc, "artist"),
            title: albumTitle,
            creator: artistName,
            exact: true,
          },
          score: 0.9 + 0.05 * titleScore,
          exact: true,
          downloads: Number(doc.downloads) || 0,
        });
      } catch {
        /* сбой metadata не должен ломать остальные результаты */
      }
    })
  );

  // metadata подтверждает исполнителя там, где поле creator пустое (саморелизы, концерты).
  const unverified = scored.filter((item) => !item.album.creator).slice(0, 2);
  await Promise.all(
    unverified.map(async (item) => {
      try {
        const meta = await metadata(item.album.id, signal);
        const artistHay = normalizeSearchText(`${meta.creator} ${meta.title} ${meta.album ?? ""}`);
        const artistScore = tokenScore(artistHay, artistTokens);
        if (meta.creator) item.album.creator = meta.creator;
        if (artistScore >= 0.5) {
          item.exact = item.exact || tokenScore(normalizeSearchText(titleHayOf(meta.title, meta.album)), titleTokens) >= 0.5;
          item.score += 0.1;
        }
      } catch {
        /* проверка не должна скрывать уже найденное */
      }
    })
  );

  const albums = scored
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score || b.downloads - a.downloads)
    .map((item) => ({ ...item.album, exact: item.exact }));

  return {
    albums,
    exact: albums.filter((album) => album.exact).length,
    limited: result.docs.length >= SEARCH_BATCH_SIZE,
  };
}

function titleHayOf(album: string | undefined, albumField: string | undefined): string {
  return `${album ?? ""} ${albumField ?? ""}`;
}

interface AlbumQueryStream {
  docs: Doc[];
  seen: Set<string>;
  nextRawPage: number;
  exhausted: boolean;
}

const albumQueryCache = new Map<string, AlbumQueryStream>();
const ALBUM_QUERY_CACHE_LIMIT = 24;

function getAlbumQueryStream(query: string): AlbumQueryStream {
  const existing = albumQueryCache.get(query);
  if (existing) {
    albumQueryCache.delete(query);
    albumQueryCache.set(query, existing);
    return existing;
  }
  const created: AlbumQueryStream = { docs: [], seen: new Set<string>(), nextRawPage: 1, exhausted: false };
  if (albumQueryCache.size >= ALBUM_QUERY_CACHE_LIMIT) {
    const oldest = albumQueryCache.keys().next().value;
    if (oldest !== undefined) albumQueryCache.delete(oldest);
  }
  albumQueryCache.set(query, created);
  return created;
}

export async function searchAlbums(
  query: string,
  page: number,
  signal?: AbortSignal,
  sort: ArchiveSort = "downloads desc"
): Promise<AlbumSearchPage> {
  const start = (Math.max(1, page) - 1) * SEARCH_PAGE_SIZE;
  const needed = start + SEARCH_PAGE_SIZE + 1;
  const stream = getAlbumQueryStream(`${sort}|${query}`);

  while (!stream.exhausted && stream.nextRawPage <= MAX_SEARCH_BATCHES && stream.docs.length < needed) {
    const rawPage = stream.nextRawPage;
    const result = await requestAlbumDocs(query, rawPage, SEARCH_BATCH_SIZE, signal, sort);
    for (const doc of result.docs) {
      if (isSpokenWordArchiveItem(doc) || stream.seen.has(doc.identifier)) continue;
      stream.seen.add(doc.identifier);
      stream.docs.push(doc);
    }
    stream.nextRawPage = rawPage + 1;
    if (result.docs.length < SEARCH_BATCH_SIZE || rawPage * SEARCH_BATCH_SIZE >= result.total || stream.nextRawPage > MAX_SEARCH_BATCHES) {
      stream.exhausted = true;
    }
  }

  return {
    albums: stream.docs.slice(start, start + SEARCH_PAGE_SIZE).map((doc) => toAlbum(doc)),
    hasMore: stream.docs.length > start + SEARCH_PAGE_SIZE || !stream.exhausted,
  };
}

function hasPhrase(value: string, phrase: string): boolean {
  const field = normalizeSearchText(value);
  return !!field && (` ${field} `).includes(` ${phrase} `);
}

function artistCreatorMatch(value: string, variants: string[]): boolean {
  const chunks = value.split(/[;,|/]+/).map(normalizeSearchText).filter(Boolean);
  if (chunks.length > 3) return false;
  const phrases = variants.map(normalizeSearchText).filter(Boolean);
  return chunks.some((chunk) => phrases.some((phrase) =>
    chunk === phrase || chunk.startsWith(`${phrase} `) || chunk === `the ${phrase}` || chunk.startsWith(`the ${phrase} `),
  ));
}

interface SearchHit {
  doc: Doc;
  match: AlbumSearchMatch;
  verifiedFiles?: VerifiedAlbum;
}

interface SearchQuery {
  query: string;
  match: (doc: Doc) => AlbumSearchMatch | undefined;
  verify?: (doc: Doc) => Promise<VerifiedAlbum | undefined>;
}

const MATCH_WEIGHT: Record<AlbumSearchMatch, number> = { artist: 3, title: 2, subject: 1 };

function hasShortArtistToken(variants: string[]): boolean {
  const particles = new Set(["and", "de", "da", "do", "el", "i", "la", "of", "the", "и"]);
  return variants.some((variant) => normalizeSearchText(variant).split(" ").some((token) => token.length <= 2 && !particles.has(token)));
}

function artistCollectionTokens(doc: Doc): string[] {
  return one(doc.collection)
    .toLowerCase()
    .split(/[;,|\s]+/)
    .map((name) => name.replace(/[^a-z0-9]+/g, ""))
    .filter(Boolean);
}

function hasSpokenWordCollection(doc: Doc): boolean {
  return artistCollectionTokens(doc).some((name) =>
    name.startsWith("podcast") ||
    name.startsWith("audiobook") ||
    name.startsWith("audioboo") ||
    name.startsWith("librivox") ||
    name.includes("gutenberg") ||
    name.startsWith("openlibrary") ||
    name.includes("internetarchivebooks") ||
    name.startsWith("spokenword"),
  );
}

function hasBroadcastCollection(doc: Doc): boolean {
  return artistCollectionTokens(doc).some((name) => name.startsWith("radio") || name.startsWith("aircheck"));
}

/** Filters book readings, talk recordings and radio programmes that Archive also indexes as mediatype:audio. */
function isSpokenWordArchiveItem(doc: Doc): boolean {
  if (hasSpokenWordCollection(doc)) return true;
  const metadata = ` ${normalizeSearchText(`${one(doc.title)} ${one(doc.subject)} ${one(doc.creator)} ${one(doc.description).slice(0, 20000).replace(/<[^>]*>/g, " ")}`)} `;
  return SPOKEN_WORD_MARKERS.some((marker) => metadata.includes(` ${marker} `));
}

function isNoisyArtistSource(doc: Doc): boolean {
  // Jamendo imports contain many covers; broadcasts and spoken-word collections are not artist-album results.
  return artistCollectionTokens(doc).includes("jamendoalbums") || hasBroadcastCollection(doc) || isSpokenWordArchiveItem(doc);
}

function artistFieldMatch(doc: Doc, variants: string[]): AlbumSearchMatch | undefined {
  if (isNoisyArtistSource(doc)) return undefined;
  if (artistCreatorMatch(one(doc.creator) || one(doc.artist), variants)) return "artist";
  return undefined;
}

function titleFieldMatch(doc: Doc, variants: string[]): AlbumSearchMatch | undefined {
  if (isNoisyArtistSource(doc)) return undefined;
  const title = normalizeSearchText(one(doc.title));
  const artistPrefixMatches = variants.some((variant) => {
    const phrase = normalizeSearchText(variant);
    if (!phrase) return false;
    const creatorMissingForSelfTitle = title === phrase && !one(doc.creator).trim();
    return creatorMissingForSelfTitle || title.startsWith(`${phrase} `) || title.startsWith(`the ${phrase} `);
  });
  return artistPrefixMatches ? "title" : undefined;
}

function isNoisyArtistSubjectRecord(doc: Doc): boolean {
  if (isNoisyArtistSource(doc)) return true;
  const context = `${one(doc.title)} ${one(doc.creator)} ${one(doc.subject)} ${one(doc.collection)}`;
  const radioLikeCreator = normalizeSearchText(one(doc.creator)).split(" ").some((token) => token === "radio" || (token.length > 5 && token.endsWith("radio")));
  const numberedEpisode = /\b(?:ep|episode)\.?\s*\d+\b/i.test(`${one(doc.title)} ${doc.identifier}`);
  return radioLikeCreator || numberedEpisode || ["radio", "program", "programme", "programming", "broadcast", "aircheck", "buergerfunk", "film review", "movie review"]
    .some((marker) => hasPhrase(context, marker));
}

function subjectFieldMatch(doc: Doc, variants: string[]): AlbumSearchMatch | undefined {
  if (isNoisyArtistSubjectRecord(doc)) return undefined;
  return variants.some((variant) => hasPhrase(one(doc.subject), normalizeSearchText(variant))) ? "subject" : undefined;
}

function anyFieldMatch(doc: Doc, variants: string[]): AlbumSearchMatch | undefined {
  if (isNoisyArtistSource(doc)) return undefined;
  let best: AlbumSearchMatch | undefined;
  for (const variant of variants) {
    const phrase = normalizeSearchText(variant);
    if (hasPhrase(one(doc.creator), phrase)) return "artist";
    if (hasPhrase(one(doc.title), phrase) && (!best || MATCH_WEIGHT.title > MATCH_WEIGHT[best])) best = "title";
    if (hasPhrase(one(doc.subject), phrase) && (!best || MATCH_WEIGHT.subject > MATCH_WEIGHT[best])) best = "subject";
  }
  return best;
}

function sortSearchHits(hits: SearchHit[]): SearchHit[] {
  return hits.sort((a, b) =>
    MATCH_WEIGHT[b.match] - MATCH_WEIGHT[a.match] ||
    (Number(b.doc.downloads) || 0) - (Number(a.doc.downloads) || 0) ||
    one(a.doc.title).localeCompare(one(b.doc.title)),
  );
}

async function collectSearchHits(
  queries: SearchQuery[],
  needed: number,
  signal?: AbortSignal,
  initial: SearchHit[] = [],
): Promise<{ hits: SearchHit[]; exhausted: boolean; limited: boolean }> {
  const byId = new Map<string, SearchHit>();
  for (const hit of initial) byId.set(hit.doc.identifier, hit);

  let exhausted = true;
  let limited = false;
  for (let queryIndex = 0; queryIndex < queries.length; queryIndex += 1) {
    if (byId.size >= needed) {
      exhausted = false;
      break;
    }

    const search = queries[queryIndex];
    let rawPage = 1;
    let queryExhausted = false;

    while (rawPage <= MAX_SEARCH_BATCHES) {
      const result = await requestAlbumDocs(search.query, rawPage, SEARCH_BATCH_SIZE, signal);
      const candidates = result.docs.flatMap((doc): SearchHit[] => {
        const match = search.match(doc);
        return match ? [{ doc, match }] : [];
      });
      // Verify before counting towards a page, otherwise rejected subject hits consume the page
      // and make later valid releases unreachable. Bound concurrent metadata requests.
      if (search.verify) {
        let next = 0;
        const worker = async () => {
          while (next < candidates.length) {
            const hit = candidates[next++];
            hit.verifiedFiles = await search.verify!(hit.doc);
          }
        };
        await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, worker));
      }
      for (const hit of candidates) {
        if (search.verify && !hit.verifiedFiles) continue;
        const previous = byId.get(hit.doc.identifier);
        if (!previous || MATCH_WEIGHT[hit.match] > MATCH_WEIGHT[previous.match]) byId.set(hit.doc.identifier, hit);
      }

      const reachedEnd = result.docs.length < SEARCH_BATCH_SIZE || rawPage * SEARCH_BATCH_SIZE >= result.total;
      if (reachedEnd) {
        queryExhausted = true;
        break;
      }
      if (byId.size >= needed) break;
      if (rawPage === MAX_SEARCH_BATCHES) { limited = true; queryExhausted = true; }
      rawPage += 1;
    }

    if (!queryExhausted) {
      exhausted = false;
      break;
    }
    if (byId.size >= needed) {
      if (queryIndex < queries.length - 1) exhausted = false;
      break;
    }
  }

  return { hits: [...byId.values()], exhausted, limited };
}

async function verifiedSubjectFiles(doc: Doc, variants: string[], signal?: AbortSignal): Promise<VerifiedAlbum | undefined> {
  try {
    const meta = await metadata(doc.identifier, signal);
    const tracks = audioFiles(meta.files);
    if (!tracks.length) return undefined;
    const albumArtistMatches = variants.some((variant) => hasPhrase(meta.creator, normalizeSearchText(variant)));
    const trackArtistMatches = tracks.map((file) => variants.some((variant) =>
      [file.name, file.title ?? "", file.creator ?? "", file.artist ?? ""].some((value) => hasPhrase(value, normalizeSearchText(variant))),
    ));
    // A subject tag may point to a compilation or a cover. Accept it only if the album metadata
    // names the performer, or every audio track independently does; a single hit in a mix is noise.
    if (!albumArtistMatches && !trackArtistMatches.every(Boolean)) return undefined;
    return { trackCount: tracks.length, cover: imageUrl(doc.identifier, meta.files), ...(meta.creator ? { creator: fixText(meta.creator) } : {}) };
  } catch (error) {
    if (signal?.aborted) throw error;
    return undefined;
  }
}

/**
 * Свободный поиск аудио для вкладки «Треки»: сначала точная фраза (как в Обзоре),
 * затем мягкий запрос по словам — чтобы «исполнитель + название» тоже что-то находило.
 */
export async function searchArchiveAudio(text: string, page: number, signal?: AbortSignal): Promise<AlbumSearchPage> {
  const pg = Math.max(1, Math.floor(page) || 1);
  const phrase = await searchTextAlbums(text, "all", pg, signal);
  if (phrase.albums.length || signal?.aborted) return phrase;
  const STOP = new Set(["the", "a", "an", "of", "и", "в", "на", "с"]);
  const tokens = normalizeSearchText(text).split(/\s+/).filter((t) => t.length > 1 && !STOP.has(t)).slice(0, 5);
  if (tokens.length < 2) return phrase;
  // Ступень 2: все токены через AND — «smashing pumpkins live»
  const and = tokens.join(" AND ");
  const andPage = await requestAlbumDocs(`(title:(${and}) OR creator:(${and}))`, pg, SEARCH_PAGE_SIZE, signal);
  const andDocs = andPage.docs.filter((d) => !isSpokenWordArchiveItem(d));
  if (andDocs.length || signal?.aborted) {
    return { albums: andDocs.map((d) => toAlbum(d)), hasMore: andPage.docs.length >= SEARCH_PAGE_SIZE && pg * SEARCH_PAGE_SIZE < andPage.total, limited: false };
  }
  // Ступень 3: OR по токенам, релевантность держит сортировка по скачиваниям.
  // Для 4+ токенов берём только три самых длинных — иначе любой одиночный токен
  // («eric») тянет мусор по всему каталогу.
  const orTokens = tokens.length <= 3 ? tokens : [...tokens].sort((a, b) => b.length - a.length).slice(0, 3);
  const or = orTokens.join(" OR ");
  const relaxed = await requestAlbumDocs(`(title:(${or}) OR creator:(${or}))`, pg, SEARCH_PAGE_SIZE, signal);
  let docs = relaxed.docs.filter((d) => !isSpokenWordArchiveItem(d));
  if (tokens.length > 3) {
    // OR по трём токенам тянет одиночные совпадения («hilton» без «dharma») —
    // оставляем только релизы, где совпали хотя бы два токена; нет таких — честное «пусто».
    docs = docs.filter((d) => {
      const hay = [d.title, d.creator, d.artist]
        .map((x) => (Array.isArray(x) ? x.join(" ") : (x ?? "")))
        .join(" ")
        .toLowerCase();
      return orTokens.filter((t) => hay.includes(t)).length >= 2;
    });
  }
  return { albums: docs.map((d) => toAlbum(d)), hasMore: relaxed.docs.length >= SEARCH_PAGE_SIZE && pg * SEARCH_PAGE_SIZE < relaxed.total, limited: false };
}

const TEXT_SEARCH_CACHE_LIMIT = 60;
const TEXT_SEARCH_TTL_MS = 10 * 60_000;
const textSearchCache = new Map<string, { at: number; page: AlbumSearchPage }>();

/** Exact phrase search: performer first, then artist-led titles and subject tags when metadata is sparse. */
export async function searchTextAlbums(text: string, scope: AlbumSearchScope, page: number, signal?: AbortSignal): Promise<AlbumSearchPage> {
  const variants = searchVariants(text);
  if (!variants.length) return { albums: [], hasMore: false };

  const cacheKey = `${scope}|${page}|${variants.join("|")}`;
  const hit = textSearchCache.get(cacheKey);
  if (hit && Date.now() - hit.at < TEXT_SEARCH_TTL_MS) {
    textSearchCache.delete(cacheKey);
    textSearchCache.set(cacheKey, hit);
    return hit.page;
  }

  const needed = page * SEARCH_PAGE_SIZE + 1;
  let collected: { hits: SearchHit[]; exhausted: boolean; limited: boolean };

  if (scope === "artist") {
    // Query spellings together: the provider globally sorts them, so loading page two cannot
    // insert a higher-ranked Latin spelling ahead of already displayed Cyrillic matches.
    const performers = await collectSearchHits([{
      query: phraseQuery(variants, ["creator"]),
      match: (doc) => artistFieldMatch(doc, variants),
    }], needed, signal);
    collected = performers;
    const shortNameAlreadyMatched = performers.hits.length > 0 && hasShortArtistToken(variants);
    if (performers.exhausted && performers.hits.length < needed && !shortNameAlreadyMatched) {
      const titles = await collectSearchHits([{
        query: phraseQuery(variants, ["title"]),
        match: (doc) => titleFieldMatch(doc, variants),
        verify: (doc) => {
          const selfTitled = variants.some((v) => normalizeSearchText(one(doc.title)) === normalizeSearchText(v));
          return selfTitled && !one(doc.creator).trim()
            ? verifiedSubjectFiles(doc, variants, signal)
            : Promise.resolve({});
        },
      }], needed, signal, performers.hits);
      collected = { ...titles, limited: performers.limited || titles.limited };
    }

    if (!shortNameAlreadyMatched && collected.hits.length < needed && collected.exhausted) {
      const subjects = await collectSearchHits([{
        query: phraseQuery(variants, ["subject"]),
        match: (doc) => subjectFieldMatch(doc, variants),
        verify: (doc) => verifiedSubjectFiles(doc, variants, signal),
      }], needed, signal, collected.hits);
      collected = { ...subjects, limited: collected.limited || subjects.limited };
    }
  } else {
    const allFields: SearchQuery = {
      query: phraseQuery(variants, ["creator", "title", "subject"]),
      match: (doc) => anyFieldMatch(doc, variants),
    };
    collected = await collectSearchHits([allFields], needed, signal);
  }

  const ranked = sortSearchHits(collected.hits);
  const start = (page - 1) * SEARCH_PAGE_SIZE;
  const out: AlbumSearchPage = {
    albums: ranked.slice(start, start + SEARCH_PAGE_SIZE).map(({ doc, match, verifiedFiles }) => toAlbum(doc, match, verifiedFiles)),
    hasMore: ranked.length > start + SEARCH_PAGE_SIZE || !collected.exhausted,
    limited: collected.limited,
  };
  if (textSearchCache.size >= TEXT_SEARCH_CACHE_LIMIT) {
    const oldest = textSearchCache.keys().next().value;
    if (oldest !== undefined) textSearchCache.delete(oldest);
  }
  textSearchCache.set(cacheKey, { at: Date.now(), page: out });
  return out;
}

export interface FileRow {
  name: string;
  format?: string;
  title?: string;
  creator?: string;
  artist?: string;
  original?: string | string[];
  private?: boolean | string;
  album?: string;
  bitrate?: string;
  length?: string;
  track?: string;
  size?: string;
}

export interface MetaData {
  title: string;
  album?: string;
  creator: string;
  year?: string;
  files: FileRow[];
  restricted?: boolean;
}

const metaCache = new Map<string, Promise<MetaData>>();

interface AudioFormat {
  mime: string;
  priority: number;
}

export function audioFormat(file: FileRow): AudioFormat | null {
  const name = file.name.toLowerCase();
  const format = (file.format ?? "").toLowerCase();
  // IA calls some ZIP bundles "VBR MP3" or "64Kbps MP3". A format label is not proof
  // that the resource itself is audio; never send containers/playlists to the player.
  if (/\.(?:zip|rar|7z|tar|gz|m3u8?|pls|torrent|xml|json|jpe?g|png|webp|gif|afpk)$/i.test(name) || /\b(?:zip|rar|playlist)\b/i.test(format)) return null;
  if (/\.(?:mp3|mp2)$/i.test(name) || /\b(?:mp3|mpeg(?: layer)? audio)\b/i.test(format)) return { mime: "audio/mpeg", priority: /64kbps/i.test(format) ? 0.5 : 0 };
  if (/\.(?:m4a|mp4)$/i.test(name) || /\b(?:m4a|mpeg-?4 audio|aac audio)\b/i.test(format)) return { mime: "audio/mp4", priority: 1 };
  if (/\.aac$/i.test(name) || /\b(?:aac|advanced audio coding)\b/i.test(format)) return { mime: "audio/aac", priority: 2 };
  if (/\.(?:ogg|oga)$/i.test(name) || /\b(?:ogg|vorbis|opus)\b/i.test(format)) return { mime: /opus/i.test(`${name} ${format}`) ? 'audio/ogg; codecs="opus"' : "audio/ogg", priority: 3 };
  if (/\.opus$/i.test(name)) return { mime: 'audio/ogg; codecs="opus"', priority: 3 };
  if (/\.flac$/i.test(name) || /\bflac\b/i.test(format)) return { mime: "audio/flac", priority: 4 };
  if (/\.(?:wav|wave)$/i.test(name) || /\b(?:wave|wav)\b/i.test(format)) return { mime: "audio/wav", priority: 5 };
  if (/\.(?:aif|aiff)$/i.test(name) || /\baiff?\b/i.test(format)) return { mime: "audio/aiff", priority: 6 };
  return null;
}

interface DirectTrackKey {
  folder: string;
  trackNumber?: number;
  names: string[];
  original: string;
}

function directTrackKey(file: FileRow): DirectTrackKey {
  const folder = file.name.includes("/") ? file.name.slice(0, file.name.lastIndexOf("/")) : "";
  const parsedTrack = Number.parseInt(file.track ?? "", 10);
  const original = typeof file.original === "string" ? file.original : file.original?.length === 1 ? file.original[0] : file.name;
  const filename = (original || file.name).split("/").pop()!.replace(/\.[^.]+$/, "");
  const normalize = (value: string) => fixText(value)
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const names = [...new Set([file.title ? normalize(file.title) : "", normalize(filename)].filter(Boolean))];
  return { folder, trackNumber: Number.isFinite(parsedTrack) ? parsedTrack : undefined, names, original: original || file.name };
}

function sameDirectTrack(a: DirectTrackKey, b: DirectTrackKey): boolean {
  if (a.original === b.original) return true;
  if (a.folder !== b.folder) return false;
  if (a.trackNumber !== undefined && b.trackNumber !== undefined) return a.trackNumber === b.trackNumber;
  return a.names.some((name) => b.names.includes(name));
}

function audioFiles(files: FileRow[]): FileRow[] {
  const probe = typeof Audio === "undefined" ? null : new Audio();
  const candidates = files.flatMap((file) => {
    if (file.private === true || file.private === "true" || file.private === "1") return [];
    const format = audioFormat(file);
    if (!format || (probe && !probe.canPlayType(format.mime))) return [];
    return [{ file, format }];
  }).sort((a, b) => a.format.priority - b.format.priority || a.file.name.localeCompare(b.file.name, undefined, { numeric: true }));

  const selected: { file: FileRow; key: DirectTrackKey }[] = [];
  for (const candidate of candidates) {
    const key = directTrackKey(candidate.file);
    if (selected.some((item) => sameDirectTrack(item.key, key))) continue;
    selected.push({ file: candidate.file, key });
  }
  return selected.map((item) => item.file).sort((a, b) => {
    const ta = parseInt(a.track ?? "", 10);
    const tb = parseInt(b.track ?? "", 10);
    if (isFinite(ta) && isFinite(tb) && ta !== tb) return ta - tb;
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });
}

interface RawMetadata {
  is_dark?: boolean;
  metadata?: { title?: string | string[]; creator?: string | string[]; artist?: string | string[]; album?: string | string[]; year?: string; date?: string; "access-restricted-item"?: string | boolean };
  files?: FileRow[];
}
function parseMetadata(j: RawMetadata, id: string): MetaData {
  const restricted = j.is_dark === true || [true, "true", "1"].includes(j.metadata?.["access-restricted-item"] ?? false);
  return { title: one(j.metadata?.title) || id, album: one(j.metadata?.album) || undefined, creator: one(j.metadata?.creator) || one(j.metadata?.artist), year: j.metadata?.year || j.metadata?.date?.slice(0, 4) || undefined, files: Array.isArray(j.files) ? j.files : [], restricted };
}

export async function fetchMetadata(id: string, signal?: AbortSignal): Promise<MetaData> {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const r = await fetch(`${BASE}/metadata/${encodeURIComponent(id)}`, { signal: controller.signal });
    if (!r.ok) throw new Error(`Архив ответил ${r.status}`);
    return parseMetadata(await r.json() as RawMetadata, id);
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) throw new Error("Источник слишком долго отвечает. Попробуйте загрузить релиз ещё раз.");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

async function metadata(id: string, signal?: AbortSignal): Promise<MetaData> {
  // A caller's cancellation must not poison another component's metadata request.
  if (signal) return fetchMetadata(id, signal);
  let p = metaCache.get(id);
  if (!p) {
    p = fetchMetadata(id).catch((e) => { metaCache.delete(id); throw e; });
    if (metaCache.size >= 100) metaCache.delete(metaCache.keys().next().value!);
    metaCache.set(id, p);
  }
  return p;
}

/** Prefer named front artwork; reject Archive-generated waveforms and secondary disc scans. */
const isUsefulImage = (f: FileRow) =>
  /\.(jpe?g|png|webp|avif)$/i.test(f.name) &&
  !/(spectrogram|waveform|_thumb|__ia|itemimage|format=|height=|width=|wave\.|back.?cover|disc.?label|booklet|tray|inlay)/i.test(f.name) &&
  (Number(f.size) || 0) > 4_000;

function imageUrl(id: string, files: FileRow[]): string | undefined {
  // Не берём произвольные JPG из Archive: среди них часто оказываются waveform/item thumbnails.
  // Только явно названный front cover считается обложкой; иначе albumTracks попробует каталог Apple,
  // а при отсутствии уверенного совпадения UI покажет нейтральную музыкальную иконку.
  const hasFrontName = (name: string) => /(^|[\/_ .-])(?:cover|front|folder|artwork|album)([\/_ .-]|$)/i.test(name);
  const image = files.filter((file) => isUsefulImage(file) && hasFrontName(file.name)).sort((a, b) =>
    (Number(b.size) || 0) - (Number(a.size) || 0)
  )[0];
  return image ? `${BASE}/download/${encodeURIComponent(id)}/${image.name.split("/").map(encodeURIComponent).join("/")}` : undefined;
}

async function readCueText(response: Response, maxBytes = 512 * 1024): Promise<string | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    loaded += value.byteLength;
    if (loaded > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function cueAudioTracks(id: string, files: FileRow[], signal?: AbortSignal): Promise<CueAudioTrack[]> {
  const cueFiles = files.filter((file) => /\.cue$/i.test(file.name) && (!file.size || Number(file.size) <= 512 * 1024));
  for (const cue of cueFiles) {
    const params = new URLSearchParams({ mode: "cue", identifier: id, file: cue.name });
    const response = await fetch(`/api/archive-file?${params.toString()}`, { signal });
    if (!response.ok) continue;
    const text = await readCueText(response);
    if (text === null) continue;
    const tracks = parseCueSheet(text, files);
    if (tracks.length) return tracks;
  }
  return [];
}

export interface ArchiveMemberInfo {
  name: string;
  size: number;
}
export type ArchiveProbeStatus = "ok" | "empty" | "html" | "error" | "no-audio";
export interface AlbumIssue {
  kind: "archive" | "restricted" | "unsupported" | "empty";
  label: string;
  title: string;
  detail: string;
  archiveSize?: number;
  archiveUrl?: string;
  archiveName?: string;
  torrentUrl?: string;
  probeStatus?: ArchiveProbeStatus;
  totalMembers?: number;
  members?: ArchiveMemberInfo[];
}
export interface AlbumInspection {
  count: number;
  cover?: string;
  source?: "files" | "cd-image" | "zip" | "archive";
  issue?: AlbumIssue;
}
export interface AlbumContents {
  title: string;
  creator: string;
  cover?: string;
  source: "files" | "cd-image" | "zip" | "archive";
  tracks: PlaylistItem[];
  issue?: AlbumIssue;
  notice?: string;
}
export interface PlayableAlternative {
  album: Album;
  trackCount: number;
  source: AlbumContents["source"];
  cover?: string;
  tracks: PlaylistItem[];
}

const PACKED_ARCHIVE_RE = /\.(rar|7z|tar(?:\.gz)?|tgz)$/i;

function encodeArchivePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

function fileDownloadUrl(id: string, name: string): string {
  return `${BASE}/download/${encodeURIComponent(id)}/${encodeArchivePath(name)}`;
}

function isPublicFile(f: FileRow): boolean {
  return f.private !== true && f.private !== "true" && f.private !== "1";
}

function findTorrentUrl(id: string, files: FileRow[]): string | undefined {
  const t = files.find((f) => /\.torrent$/i.test(f.name) && isPublicFile(f));
  return t ? fileDownloadUrl(id, t.name) : undefined;
}

function unavailableAudio(id: string, meta: MetaData): AlbumIssue {
  if (meta.restricted || meta.files.some((f) => !isPublicFile(f))) {
    return { kind: "restricted", label: "Ограничен доступ", title: "Источник ограничил доступ", detail: "Карточка есть в каталоге, но аудио не открыто для воспроизведения. Условия доступа можно посмотреть на странице источника." };
  }
  const packed = meta.files.filter((f) => PACKED_ARCHIVE_RE.test(f.name) && isPublicFile(f));
  const formats = [...new Set(packed.map((f) => f.name.match(PACKED_ARCHIVE_RE)?.[1]?.toUpperCase()).filter(Boolean))];
  if (formats.length) {
    const first = packed[0];
    return {
      kind: "archive",
      label: formats.join(" / "),
      title: `Аудио упаковано в ${formats.join(" / ")}`,
      detail: "Отдельные аудиофайлы не выложены в открытом виде. Ниже можно посмотреть содержимое архива, скачать его или сразу открыть играемую версию на Archive.org.",
      archiveName: first?.name,
      archiveSize: first?.size ? Number(first.size) || undefined : undefined,
      archiveUrl: first ? fileDownloadUrl(id, first.name) : undefined,
      torrentUrl: findTorrentUrl(id, meta.files),
    };
  }
  if (meta.files.some((f) => audioFormat(f) || /\.(wma|ape|wv|aif|aiff|shn|bin|img|iso|cue)$/i.test(f.name))) {
    return { kind: "unsupported", label: "Не поддерживается", title: "Нет аудио для этого браузера", detail: "В релизе есть звук или образ диска, но нет поддерживаемой версии либо пригодной разметки CUE. Попробуйте другой релиз или конвертируйте свой файл в MP3, M4A, OGG или WAV перед импортом." };
  }
  return { kind: "empty", label: "Нет аудио", title: "В релизе нет доступного аудио", detail: "Карточка найдена, но источник не предоставил аудиофайлы. Посмотрите оригинал или вернитесь к другим результатам." };
}

export async function inspectAlbum(id: string): Promise<AlbumInspection> {
  const meta = await metadata(id);
  const direct = audioFiles(meta.files);
  if (direct.length) return { count: direct.length, cover: imageUrl(id, meta.files), source: "files" };
  const discTracks = await cueAudioTracks(id, meta.files);
  return { count: discTracks.length, cover: imageUrl(id, meta.files), source: discTracks.length ? "cd-image" : undefined, issue: discTracks.length ? undefined : unavailableAudio(id, meta) };
}

/* --- Ленивая дозагрузка меты альбома для карточек ленты: «сколько треков» + честная обложка --- */

const ALBUM_META_STORAGE_KEY = "pr.archiveAlbumMeta.v1";
const ALBUM_META_CACHE_LIMIT = 400;

function loadPersistedAlbumMeta(): Map<string, { count?: number; cover?: string }> {
  const map = new Map<string, { count?: number; cover?: string }>();
  try {
    const raw = safeStorage.getItem(ALBUM_META_STORAGE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return map;
    for (const item of parsed) {
      if (!Array.isArray(item) || typeof item[0] !== "string") continue;
      const count = typeof item[1] === "number" && item[1] > 0 ? item[1] : undefined;
      const cover = typeof item[2] === "string" && item[2] ? item[2] : undefined;
      if (count || cover) map.set(item[0], { count, cover });
      if (map.size >= ALBUM_META_CACHE_LIMIT) break;
    }
  } catch {
    /* ignore */
  }
  return map;
}

const albumMetaCache = loadPersistedAlbumMeta();
const albumMetaInFlight = new Map<string, Promise<{ count?: number; cover?: string }>>();
let albumMetaPersistTimer: ReturnType<typeof setTimeout> | null = null;
let albumMetaActive = 0;
const albumMetaWaiters: (() => void)[] = [];

function schedulePersistAlbumMeta() {
  if (albumMetaPersistTimer !== null) return;
  albumMetaPersistTimer = setTimeout(() => {
    albumMetaPersistTimer = null;
    try {
      const compact: [string, number, string][] = [];
      for (const [id, v] of albumMetaCache.entries()) {
        compact.push([id, v.count ?? 0, v.cover ?? ""]);
      }
      safeStorage.setItem(ALBUM_META_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      /* ignore quota */
    }
  }, 800);
}

/** Мягкое ограничение параллелизма (до 6 карточек одновременно) — быстро и без перегрузки IA. */
async function withAlbumMetaSlot<T>(run: () => Promise<T>): Promise<T> {
  if (albumMetaActive >= 6) await new Promise<void>((res) => albumMetaWaiters.push(res));
  albumMetaActive++;
  try {
    return await run();
  } finally {
    albumMetaActive--;
    albumMetaWaiters.shift()?.();
  }
}

/**
 * Счетчик треков и обложка альбома для карточки без её открытия.
 * Результат кэшируется в памяти и safeStorage; обложка мгновенно падает на services/img превью Archive.org.
 */
export function ensureAlbumMeta(id: string): Promise<{ count?: number; cover?: string }> {
  const cached = albumMetaCache.get(id);
  if (cached) return Promise.resolve(cached);
  let inFlight = albumMetaInFlight.get(id);
  if (!inFlight) {
    inFlight = withAlbumMetaSlot(() => inspectAlbum(id))
      .then((r) => {
        const value = {
          count: r.count && r.count > 0 ? r.count : undefined,
          cover: r.cover || `https://archive.org/services/img/${encodeURIComponent(id)}`,
        };
        if (albumMetaCache.size >= ALBUM_META_CACHE_LIMIT) {
          const oldest = albumMetaCache.keys().next().value;
          if (oldest !== undefined) albumMetaCache.delete(oldest);
        }
        albumMetaCache.set(id, value);
        schedulePersistAlbumMeta();
        return value;
      })
      .catch(() => ({ count: undefined, cover: undefined }))
      .finally(() => {
        albumMetaInFlight.delete(id);
      });
    albumMetaInFlight.set(id, inFlight);
  }
  return inFlight;
}

/** map с ограничением параллелизма: результат сохраняет порядок входа. */
async function pooledMap<T, R>(limit: number, items: T[], run: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor++;
      if (index >= items.length) return;
      out[index] = await run(items[index], index);
    }
  });
  await Promise.all(workers);
  return out;
}

function hash36(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function seconds(v?: string): number | undefined {
  if (!v) return undefined;
  if (v.includes(":")) {
    const parts = v.split(":").map(Number);
    if (parts.some((n) => !isFinite(n))) return undefined;
    return Math.round(parts.reduce((a, n) => a * 60 + n, 0));
  }
  const n = parseFloat(v);
  return isFinite(n) ? Math.round(n) : undefined;
}

const cleanTitle = (s: string) =>
  s
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/^\s*\d{1,3}\s*[-._)]\s*/, "")
    .replace(/_/g, " ")
    .trim();

/* -------------------------- ZIP-релизы: своя распаковка -------------------------- */

/**
 * Аудио-члены ZIP-релиза. Каталог ZIP читаем сами: Range-чтение хвоста через
 * same-origin шлюз → EOCD → центральный каталог. Archive стримит распакованного
 * члена по адресу /download/{id}/{zip}/{member}, поэтому плееру не нужно ничего
 * распаковывать — нужен только список имён.
 */
const PLAYABLE_ZIP_EXT = /\.(?:mp3|mp2|flac|ogg|oga|opus|m4a|mp4|aac|wav|wv)$/i;

interface ZipMember {
  name: string;
  size: number;
}

export async function zipAudioMembers(id: string, zip: string, signal?: AbortSignal): Promise<ZipMember[]> {
  const url = `/api/archive-file?mode=zipdir&identifier=${encodeURIComponent(id)}&file=${encodeURIComponent(zip)}`;
  const r = await fetch(url, { headers: { Range: "bytes=-65536" }, signal });
  if (!r.ok && r.status !== 206) throw new Error(`ZIP-каталог недоступен (${r.status})`);
  const tail = new Uint8Array(await r.arrayBuffer());
  const eocd = findSignature(tail, [0x50, 0x4b, 0x05, 0x06], 22);
  if (eocd === null) return [];
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let entries = view.getUint16(eocd + 10, true);
  let cdSize = view.getUint32(eocd + 12, true);
  let cdOffset = view.getUint32(eocd + 16, true);
  // ZIP64 (число записей/размер не влезли в 16/32 бита): ищем локатор → экстремальный дескриптор
  if (entries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const locator = findSignature(tail, [0x50, 0x4b, 0x06, 0x07], 20);
    if (locator !== null) {
      const zip64Size = Number(view.getBigUint64(locator + 8, true));
      if (zip64Size <= tail.length - locator - 20) {
        const rec = locator + 20 + zip64Size - 56;
        if (rec >= 0 && findSignature(tail.subarray(rec, rec + 4), [0x50, 0x4b, 0x06, 0x06], 0) === 0) {
          entries = Number(view.getBigUint64(rec + 32, true));
          cdSize = Number(view.getBigUint64(rec + 40, true));
          cdOffset = Number(view.getBigUint64(rec + 48, true));
        }
      }
    }
  }
  if (!entries || cdSize > 32 * 1024 * 1024) return [];
  let cd: Uint8Array;
  if (cdOffset + cdSize <= tail.length - (tail.length - eocd)) {
    cd = tail.subarray(cdOffset, cdOffset + cdSize);
  } else {
    // каталог не попал в хвост — добираем отдельным Range-запросом
    const r2 = await fetch(url, { headers: { Range: `bytes=${cdOffset}-${cdOffset + cdSize - 1}` }, signal });
    if (!r2.ok && r2.status !== 206) return [];
    cd = new Uint8Array(await r2.arrayBuffer());
  }
  const out: ZipMember[] = [];
  let k = 0;
  while (k + 46 <= cd.length && cd[k] === 0x50 && cd[k + 1] === 0x4b && cd[k + 2] === 0x01 && cd[k + 3] === 0x02) {
    const dv = new DataView(cd.buffer, cd.byteOffset + k, cd.byteLength - k);
    const nlen = dv.getUint16(28, true);
    const elen = dv.getUint16(30, true);
    const clen = dv.getUint16(32, true);
    const size = dv.getUint32(24, true);
    const name = new TextDecoder().decode(cd.subarray(k + 46, k + 46 + nlen));
    if (PLAYABLE_ZIP_EXT.test(name) && !name.endsWith("/")) out.push({ name, size });
    k += 46 + nlen + elen + clen;
  }
  return out;
}

/** Сигнатура в хвосте буфера с гарантией, что после совпадения остаётся не меньше minTail байт. */
function findSignature(buf: Uint8Array, sig: number[], minTail: number): number | null {
  const start = buf.length - Math.max(sig.length, minTail);
  outer: for (let i = start; i >= 0; i--) {
    for (let j = 0; j < sig.length; j++) if (buf[i + j] !== sig[j]) continue outer;
    return i;
  }
  return null;
}

/** Члены ZIP-релиза: [[zipName, [members]]…] по всем ZIP файла предмета. */
async function zipAlbumTracks(
  id: string,
  zips: FileRow[],
  album: string,
  cover: string | undefined,
  signal?: AbortSignal,
): Promise<PlaylistItem[]> {
  const multi = zips.length > 1;
  const tracks: PlaylistItem[] = [];
  // Каталоги всех архивов читаем одновременно (пул по 6): суммарно — скорость самого
  // медленного запроса, а не сумма (27 ZIP последовательно занимали десятки секунд).
  const zipBatches = zips.slice(0, 8);
  const memberLists = await pooledMap(6, zipBatches, async (zip) => {
    try {
      const members = await zipAudioMembers(id, zip.name, signal);
      return members.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    } catch (err) {
      if (signal?.aborted) throw err;
      return [];
    }
  });
  for (const [zipIndex, members] of memberLists.entries()) {
    const zip = zipBatches[zipIndex];
    const zipLabel = zip.name.replace(/\.zip$/i, "").trim();
    for (const member of members) {
      const base = member.name.split("/").pop() || member.name;
      let title = stripHostPrefix(cleanTitle(base)) || `Трек ${tracks.length + 1}`;
      // «Имя ZIP - 01 Трек» → «Трек»: имя архива уже видно в подписи/заголовке альбома
      const labelPrefix = new RegExp(`^${zipLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[-–—]?\\s*`, "i");
      title = title.replace(labelPrefix, "").trim() || title;
      tracks.push({
        id: `ia-${hash36(`${id}/${zip.name}/${member.name}`)}`,
        title,
        subtitle: multi && zipLabel ? fixText(zipLabel) : undefined,
        url: `${BASE}/download/${encodeURIComponent(id)}/${zip.name.split("/").map(encodeURIComponent).join("/")}/${member.name.split("/").map(encodeURIComponent).join("/")}`,
        kind: "vod",
        logo: cover,
        genre: "Музыка",
        size: member.size,
        note: album,
        album,
        addedAt: Date.now(),
      });
    }
  }
  return tracks;
}

/** Треклисты за сессию: пре-фетч выдачи и раскрытие релиза не дёргают /metadata повторно. */
const albumTracksCache = new Map<string, AlbumContents>();
const ALBUM_TRACKS_CACHE_LIMIT = 300;
const inflightAlbumTracks = new Map<string, Promise<AlbumContents>>();

export async function albumTracks(
  id: string,
  signal?: AbortSignal,
  hint?: Pick<Album, "title" | "creator" | "year">,
): Promise<AlbumContents> {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const cached = albumTracksCache.get(id);
  if (cached) {
    albumTracksCache.delete(id);
    albumTracksCache.set(id, cached);
    return cached;
  }
  let task = inflightAlbumTracks.get(id);
  if (!task) {
    // Не привязываем общий inflight-запрос к signal одного вызывающего, чтобы отмена A не сломала B
    // и не закэшировала ложный пустой треклист на всю сессию.
    task = buildAlbumTracks(id, undefined, hint)
      .then((built) => {
        if (albumTracksCache.size >= ALBUM_TRACKS_CACHE_LIMIT) {
          const oldest = albumTracksCache.keys().next().value;
          if (oldest !== undefined) albumTracksCache.delete(oldest);
        }
        albumTracksCache.set(id, built);
        return built;
      })
      .finally(() => {
        inflightAlbumTracks.delete(id);
      });
    inflightAlbumTracks.set(id, task);
  }
  if (!signal) return task;
  return new Promise<AlbumContents>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    task!.then(
      (res) => {
        signal.removeEventListener("abort", onAbort);
        resolve(res);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

/** Тихий фоновый прогрев треклиста при наведении на карточку релиза на ПК. */
export function prefetchAlbumTracks(id: string, hint?: Pick<Album, "title" | "creator" | "year">): void {
  if (albumTracksCache.has(id) || inflightAlbumTracks.has(id)) return;
  void albumTracks(id, undefined, hint).catch(() => undefined);
}

async function buildAlbumTracks(
  id: string,
  signal?: AbortSignal,
  hint?: Pick<Album, "title" | "creator" | "year">,
): Promise<AlbumContents> {
  const meta = await metadata(id, signal);
  const album = fixText(meta.title) || fixText(hint?.title) || id;
  const creator = fixText(meta.creator) || fixText(hint?.creator);
  const embeddedCover = imageUrl(id, meta.files);
  const direct = audioFiles(meta.files);
  let discTracks: CueAudioTrack[] = [];
  if (!direct.length) discTracks = await cueAudioTracks(id, meta.files, signal);

  const catalog = (direct.length || discTracks.length) && (!embeddedCover || discTracks.length)
    ? await lookupArchiveAlbumBriefly(creator, fixText(meta.album) || album, hint?.year, discTracks.length || direct.length || undefined)
    : null;
  const cover = embeddedCover || catalog?.cover;
  const tracks: PlaylistItem[] = [];

  if (discTracks.length) {
    for (const [index, track] of discTracks.entries()) {
      const catalogTrack = catalog?.tracks.find((item) => item.number === track.number) ?? catalog?.tracks[index];
      const title = fixText(track.title || catalogTrack?.title || `Трек ${String(track.number).padStart(2, "0")}`);
      const duration = (track.endSector - track.startSector) / CDDA_SECTORS_PER_SECOND;
      const imageUrl = `${BASE}/download/${encodeURIComponent(id)}/${track.file.name.split("/").map(encodeURIComponent).join("/")}`;
      const url = makeCddaTrackUrl(imageUrl, track.number, track.startSector, track.endSector, track.byteOrder);
      tracks.push({
        id: `ia-${hash36(`${id}/cdda/${track.file.name}/${track.number}/${track.startSector}/${track.endSector}`)}`,
        title,
        subtitle: fixText(track.performer || catalogTrack?.artist || creator) || undefined,
        url,
        kind: "vod",
        logo: cover,
        genre: "Музыка",
        duration,
        size: (track.endSector - track.startSector) * CDDA_SECTOR_BYTES + 44,
        note: album,
        addedAt: Date.now(),
      });
    }
    return { title: album, creator, cover, source: "cd-image", tracks };
  }

  const pick = direct;
  pick.sort((a, b) => {
    const ta = parseInt(a.track ?? "", 10);
    const tb = parseInt(b.track ?? "", 10);
    if (isFinite(ta) && isFinite(tb) && ta !== tb) return ta - tb;
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });

  const seen: DirectTrackKey[] = [];
  for (const [index, file] of pick.entries()) {
    const key = directTrackKey(file);
    if (seen.some((item) => sameDirectTrack(item, key))) continue;
    seen.push(key);
    const catalogNumber = Number.parseInt(file.track ?? "", 10) || index + 1;
    const catalogTrack = catalog?.tracks.find((item) => item.number === catalogNumber) ?? catalog?.tracks[index];
    const title = stripHostPrefix(fixText(file.title || catalogTrack?.title || cleanTitle(file.name.split("/").pop() || file.name))) || `Трек ${index + 1}`;
    tracks.push({
      id: `ia-${hash36(`${id}/${file.name}`)}`,
      title,
      subtitle: fixText(file.creator || file.artist || catalogTrack?.artist || creator) || undefined,
      url: `${BASE}/download/${encodeURIComponent(id)}/${file.name.split("/").map(encodeURIComponent).join("/")}`,
      kind: "vod",
      logo: cover,
      genre: "Музыка",
      duration: seconds(file.length) ?? catalogTrack?.duration,
      size: file.size ? Number(file.size) || undefined : undefined,
      note: album,
      album,
      addedAt: Date.now(),
    });
  }
  // ZIP-релиз: отдельного аудио нет, но звук упакован в ZIP — читаем центральный
  // каталог каждого архива и стримим членов (Archive распаковывает на своей стороне).
  if (!tracks.length) {
    const zips = meta.files.filter((f) => /\.zip$/i.test(f.name) && isPublicFile(f));
    if (zips.length) {
      // Дискография без вложенных картинок: одна попытка найти обложку релиза в каталоге —
      // параллельно с чтением архивов, чтобы не добавлять задержку.
      const zipCatalogPromise = cover
        ? Promise.resolve(null)
        : lookupArchiveAlbumBriefly(creator, fixText(meta.album) || album, hint?.year, undefined);
      const zipTracksRaw = await zipAlbumTracks(id, zips, album, cover, signal);
      const zipCatalog = await zipCatalogPromise;
      const zipCover = cover || zipCatalog?.cover;
      const zipTracks = zipCover ? zipTracksRaw.map((t) => (t.logo ? t : { ...t, logo: zipCover })) : zipTracksRaw;
      if (zipTracks.length) {
        // zipAudioMembers отдаёт только аудио-члены, поэтому поиск картинки здесь невозможен —
        // обложку даёт embeddedCover/каталог (zipCover выше); иначе Cover рисует плитку.
        return { title: album, creator, cover: zipCover, source: "zip", tracks: zipTracks };
      }
      return { title: album, creator, cover, source: "zip", tracks: [], issue: { kind: "archive", label: "ZIP", title: "В ZIP нет поддерживаемого аудио", detail: "Архив прочитан, но внутри нет файлов MP3/FLAC/OGG/M4A/WAV. Возможно, звук лежит в другом формате или в другом архиве.", archiveName: zips[0]?.name, archiveSize: zips[0]?.size ? Number(zips[0].size) || undefined : undefined, archiveUrl: zips[0] ? fileDownloadUrl(id, zips[0].name) : undefined, torrentUrl: findTorrentUrl(id, meta.files) } };
    }

    // RAR / TAR / 7z: читаем оглавление через server-side прокси view_archive.php
    // с проверкой первых 64 байт аудиочлена. RAR/TAR (и часть 7z) реально стримятся
    // с Archive.org — сразу отдаём готовый треклист! Для нестримящихся .7z (0 байт)
    // возвращаем реальное содержимое архива и ссылки для скачивания / поиска копий.
    const packed = meta.files
      .filter((f) => PACKED_ARCHIVE_RE.test(f.name) && isPublicFile(f))
      .sort((a, b) => {
        const rank = (name: string) => (/\.rar$/i.test(name) ? 0 : /\.(?:tar|tar\.gz|tgz)$/i.test(name) ? 1 : 2);
        return rank(a.name) - rank(b.name);
      });
    if (packed.length) {
      const archCatalogPromise = cover
        ? Promise.resolve(null)
        : lookupArchiveAlbumBriefly(creator, fixText(meta.album) || album, hint?.year, undefined);
      const { tracks: archTracksRaw, fallbackIssue, notice } = await packedArchiveTracks(id, meta, packed, album, cover, signal);
      const archCatalog = await archCatalogPromise;
      const archCover = cover || archCatalog?.cover;
      const archTracks = archCover ? archTracksRaw.map((t) => (t.logo ? t : { ...t, logo: archCover })) : archTracksRaw;
      if (archTracks.length) {
        return { title: album, creator, cover: archCover, source: "archive", tracks: archTracks, notice };
      }
      if (fallbackIssue) {
        return { title: album, creator, cover: archCover, source: "archive", tracks: [], issue: fallbackIssue };
      }
    }
  }
  return { title: album, creator, cover, source: "files", tracks, issue: tracks.length ? undefined : unavailableAudio(id, meta) };
}

/* --------------------- RAR / TAR / 7z: оглавление + живой стрим --------------------- */

interface ArchiveDirResponse {
  playable: boolean;
  probeStatus: ArchiveProbeStatus;
  archiveSize?: number;
  totalMembers: number;
  members: ArchiveMemberInfo[];
}

async function archiveDirMembers(id: string, archiveName: string, signal?: AbortSignal): Promise<ArchiveDirResponse> {
  const url = `/api/archive-file?mode=archivedir&identifier=${encodeURIComponent(id)}&file=${encodeURIComponent(archiveName)}`;
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`Оглавление архива недоступно (${r.status})`);
  const data = (await r.json()) as Partial<ArchiveDirResponse>;
  return {
    playable: data.playable === true,
    probeStatus: data.probeStatus ?? "error",
    archiveSize: typeof data.archiveSize === "number" ? data.archiveSize : undefined,
    totalMembers: typeof data.totalMembers === "number" ? data.totalMembers : (Array.isArray(data.members) ? data.members.length : 0),
    members: Array.isArray(data.members) ? data.members : [],
  };
}

function archiveProbeDetail(formatLabel: string, status: ArchiveProbeStatus): string {
  if (status === "empty") {
    return `Сервер Archive.org отдаёт 0 байт при попытке открыть ${formatLabel} на лету (частая проблема для больших solid-архивов 7z). Ниже видно реальное содержимое архива и готовые играемые версии этого исполнителя.`;
  }
  if (status === "html") {
    return `Archive.org вернул страницу ошибки вместо аудиопотока из ${formatLabel}. Ниже можно открыть содержимое архива, скачать его или перейти к рабочей версии.`;
  }
  if (status === "no-audio") {
    return `Архив ${formatLabel} прочитан, но внутри не нашлось поддерживаемых аудиофайлов (MP3/FLAC/OGG/M4A/WAV).`;
  }
  return `Не удалось проверить потоковое чтение ${formatLabel} на стороне Archive.org. Ниже можно скачать архив или выбрать уже играемую версию.`;
}

interface SevenZipIndexFile {
  name: string;
  size: number;
  packStart: number;
  packEnd: number;
  codec: "copy" | "zstd" | "lzma2" | "lzma" | "encrypted" | "other";
  streamable: boolean;
}

interface SevenZipIndexResponse {
  archiveSize: number;
  codec: "copy" | "zstd" | "lzma2" | "lzma" | "encrypted" | "other";
  streamable: boolean;
  files: SevenZipIndexFile[];
}

async function tryDirect7zTracks(
  id: string,
  archiveFile: FileRow,
  album: string,
  cover: string | undefined,
  signal?: AbortSignal,
): Promise<{ tracks: PlaylistItem[]; notice?: string } | null> {
  if (!/\.7z$/i.test(archiveFile.name)) return null;
  try {
    const url = `/api/archive-file?mode=7zindex&identifier=${encodeURIComponent(id)}&file=${encodeURIComponent(archiveFile.name)}`;
    const r = await fetch(url, { signal });
    if (!r.ok) return null;
    const data = (await r.json()) as Partial<SevenZipIndexResponse>;
    if (!data.streamable || !Array.isArray(data.files) || !data.files.length) return null;

    const dlUrl = fileDownloadUrl(id, archiveFile.name);
    const items: PlaylistItem[] = [];
    const sorted = [...data.files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const f of sorted) {
      if (f.codec !== "copy" && f.codec !== "zstd") continue;
      const extMatch = f.name.match(/\.([a-z0-9]+)$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : "flac";
      const parts = f.name.split("/");
      const base = parts.pop() || f.name;
      const folder = parts.length ? parts[parts.length - 1] : "";
      const title = stripHostPrefix(fixText(folder && !/^(?:flac|mp3|audio|sound|cd)$/i.test(folder) ? folder : cleanTitle(base))) || `Трек ${items.length + 1}`;
      const trackSubtitle = folder && folder !== title ? fixText(cleanTitle(base)) : undefined;
      items.push({
        id: `ia-7z-${hash36(`${id}/${archiveFile.name}/${f.name}`)}`,
        title,
        subtitle: trackSubtitle,
        url: make7zTrackUrl(dlUrl, { codec: f.codec, start: f.packStart, end: f.packEnd, ext, size: f.size }),
        kind: "vod",
        logo: cover,
        genre: "Музыка",
        duration: estimate7zAudioDuration(f.size, ext),
        size: f.size || undefined,
        note: album,
        album,
        addedAt: Date.now(),
      });
    }
    if (!items.length) return null;
    const codecLabel = data.codec === "copy" ? "Copy (без сжатия)" : "ZSTD RAW-блоки";
    const notice = `Прямой поток из 7Z (${codecLabel}): читаем и играем аудио по кусочкам через HTTP Range — без скачивания всего архива.`;
    return { tracks: items, notice };
  } catch {
    return null;
  }
}

async function packedArchiveTracks(
  id: string,
  meta: MetaData,
  archives: FileRow[],
  album: string,
  cover: string | undefined,
  signal?: AbortSignal,
): Promise<{ tracks: PlaylistItem[]; fallbackIssue?: AlbumIssue; notice?: string }> {
  const batch = archives.slice(0, 6);
  const results = await pooledMap(4, batch, async (arch) => {
    try {
      const dir = await archiveDirMembers(id, arch.name, signal);
      return { arch, dir, failed: false as const };
    } catch {
      return { arch, dir: null, failed: true as const };
    }
  });

  const playableResults = results.filter((r) => !r.failed && r.dir && r.dir.playable);
  const tracks: PlaylistItem[] = [];
  if (playableResults.length) {
    const multiArch = playableResults.length > 1;
    for (const { arch, dir } of playableResults) {
      if (!dir) continue;
      const audioMembers = dir.members
        .filter((m) => PLAYABLE_ZIP_EXT.test(m.name))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      const archLabel = arch.name.replace(PACKED_ARCHIVE_RE, "").trim();
      for (const member of audioMembers) {
        const parts = member.name.split("/");
        const base = parts.pop() || member.name;
        const folder = parts.length ? parts[parts.length - 1] : "";
        let title = stripHostPrefix(cleanTitle(base)) || `Трек ${tracks.length + 1}`;
        if (archLabel) {
          const labelPrefix = new RegExp(`^${archLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[-–—]?\\s*`, "i");
          title = title.replace(labelPrefix, "").trim() || title;
        }
        const sub = folder && folder !== archLabel ? fixText(folder) : (multiArch && archLabel ? fixText(archLabel) : undefined);
        tracks.push({
          id: `ia-${hash36(`${id}/${arch.name}/${member.name}`)}`,
          title,
          subtitle: sub,
          url: `${BASE}/download/${encodeURIComponent(id)}/${encodeArchivePath(arch.name)}/${encodeArchivePath(member.name)}`,
          kind: "vod",
          logo: cover,
          genre: "Музыка",
          size: member.size || undefined,
          note: album,
          album,
          addedAt: Date.now(),
        });
      }
    }
    if (tracks.length) return { tracks };
  }

  // Если Archive.org не смог отдать .7z (например, ZSTD-архив на 13 ГБ вернул 0 байт) —
  // пробуем наш прямой потоковый HTTP Range парсер 7z (Copy и ZSTD RAW_BLOCK).
  const sevenZCandidates = archives.filter((f) => /\.7z$/i.test(f.name)).slice(0, 2);
  for (const sz of sevenZCandidates) {
    const direct = await tryDirect7zTracks(id, sz, album, cover, signal);
    if (direct && direct.tracks.length) {
      return { tracks: direct.tracks, notice: direct.notice };
    }
  }

  const formats = [...new Set(archives.map((f) => f.name.match(PACKED_ARCHIVE_RE)?.[1]?.toUpperCase()).filter(Boolean))];
  const formatLabel = formats.join(" / ") || "ARCHIVE";
  const firstWithDir = results.find((r) => r.dir && r.dir.members.length > 0) ?? results.find((r) => r.dir) ?? results[0];
  const archFile = firstWithDir.arch;
  const dir = firstWithDir.dir;
  const probeStatus: ArchiveProbeStatus = dir?.probeStatus ?? "error";

  return {
    tracks: [],
    fallbackIssue: {
      kind: "archive",
      label: formatLabel,
      title: `Аудио упаковано в ${formatLabel}`,
      detail: archiveProbeDetail(formatLabel, probeStatus),
      archiveName: archFile.name,
      archiveSize: dir?.archiveSize ?? (archFile.size ? Number(archFile.size) || undefined : undefined),
      archiveUrl: fileDownloadUrl(id, archFile.name),
      torrentUrl: findTorrentUrl(id, meta.files),
      probeStatus,
      totalMembers: dir?.totalMembers ?? 0,
      members: dir?.members ?? [],
    },
  };
}

/** Очищает «торрент-образные» заголовки Archive.org для поиска играемой копии. */
export function extractReleaseSearchQuery(title: string, creator?: string): string {
  const genericCreator = /^(?:various(?:\s+artists)?|va|сборник|разные\s+исполнители|unknown)$/i;
  const cleanCreator = fixText(creator ?? "").trim();
  const stripped = fixText(title)
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\b(?:19|20)\d{2}\s*[-–—]\s*(?:19|20)\d{2}\b/g, " ")
    .replace(/\b(?:19|20)\d{2}\b/g, " ")
    .replace(
      /\b(?:дискография|discography|anthology|антология|полное\s+собрание|собрание\s+сочинений|collection|box\s*set|lossless|flac|mp3|ape|wv|wav|ogg|opus|aac|m4a|cue|image|kbps|cdrip|web[-\s]?dl|vinyl|remaster(?:ed)?|deluxe|edition|greatest\s+hits|best\s+of|lp|ep|cd\d*|\d+\s*cd)\b/gi,
      " ",
    )
    .replace(/[.,;:!?/\\+|_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleanCreator && cleanCreator.length >= 2 && !genericCreator.test(cleanCreator)) {
    return cleanCreator;
  }
  const tokens = stripped.split(" ").filter((t) => t.length >= 2);
  return tokens.slice(0, 3).join(" ").trim();
}

const alternativesCache = new Map<string, PlayableAlternative[]>();

/**
 * Ищет проверенные играемые версии (прямое аудио, CUE, ZIP, RAR, TAR)
 * для нестримящихся .7z / архивных релизов Archive.org.
 */
export async function searchPlayableAlternatives(
  currentId: string,
  title: string,
  creator?: string,
  signal?: AbortSignal,
): Promise<PlayableAlternative[]> {
  const cacheKey = `${currentId}::${title}::${creator ?? ""}`;
  const cached = alternativesCache.get(cacheKey);
  if (cached) return cached;

  const query = extractReleaseSearchQuery(title, creator);
  if (!query || query.length < 2) return [];

  const variants = searchVariants(query).slice(0, 2);
  const queryExpr = variants.length
    ? variants.map((v) => `(title:"${v}" OR creator:"${v}")`).join(" OR ")
    : `(title:"${cleanSearchPhrase(query)}" OR creator:"${cleanSearchPhrase(query)}")`;

  let docs: Doc[] = [];
  try {
    const res = await requestAlbumDocs(queryExpr, 1, 20, signal, "downloads desc");
    docs = res.docs;
  } catch {
    if (signal?.aborted) return [];
    return [];
  }

  const candidates = docs
    .filter((d) => d.identifier !== currentId && !isSpokenWordArchiveItem(d))
    .slice(0, 8)
    .map((d) => toAlbum(d));

  if (!candidates.length) return [];

  const checked = await pooledMap(4, candidates, async (album): Promise<PlayableAlternative | null> => {
    try {
      const contents = await albumTracks(album.id, signal, album);
      if (!contents.tracks.length) return null;
      return {
        album: { ...album, cover: contents.cover || album.cover, trackCount: contents.tracks.length },
        trackCount: contents.tracks.length,
        source: contents.source,
        cover: contents.cover,
        tracks: contents.tracks,
      };
    } catch {
      return null;
    }
  });

  const playable = checked.filter((item): item is PlayableAlternative => item !== null).slice(0, 5);
  if (!signal?.aborted) {
    if (alternativesCache.size >= 60) {
      const oldest = alternativesCache.keys().next().value;
      if (oldest !== undefined) alternativesCache.delete(oldest);
    }
    alternativesCache.set(cacheKey, playable);
  }
  return playable;
}
