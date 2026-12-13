import type { Draft } from "./types";
import { guessGenre } from "./genres";
import { safeStorage } from "./safeStorage";

/** Клиент открытого каталога https://www.radio-browser.info.
 *  Каскад доступности (docs/concept-first-search.md): L1 same-origin прокси →
 *  L2 резервный origin приложения → L3 прямые CORS-зеркала → L4 сохранённый каталог.
 *  Ошибка полного каскада — честный текст без советов «включите VPN». */

const RADIO_BROWSER_API = "/api/radio-browser";
const REQUEST_TIMEOUT_MS = 12_000;

/* ——— Наблюдаемость: откуда пришёл каталог и как быстро ——— */

export interface CatalogVia {
  /** «прокси» | «резервный хост» | «зеркало:<имя>» | «кэш» | «кэш-офлайн» */
  via: string;
  /** латентность успешного сетевого слоя, мс (0 для кэша) */
  ms: number;
  /** момент ответа; для кэша — момент сохранения */
  at: number;
}
let lastVia: CatalogVia | null = null;
const viaListeners = new Set<(v: CatalogVia) => void>();
function reportVia(v: CatalogVia) {
  lastVia = v;
  viaListeners.forEach((cb) => {
    try {
      cb(v);
    } catch {
      /* слушатель не должен ронять каскад */
    }
  });
}
export function lastCatalogVia(): CatalogVia | null {
  return lastVia;
}
export function onCatalogVia(cb: (v: CatalogVia) => void): () => void {
  viaListeners.add(cb);
  return () => {
    viaListeners.delete(cb);
  };
}

/** Человекочитаемый статус слоя для строки «Каталог: …». */
export function catalogViaLabel(v: CatalogVia): string {
  if (v.via === "прокси") return `прокси · ${v.ms} мс`;
  if (v.via.startsWith("зеркало:")) return `зеркало ${v.via.slice("зеркало:".length)}`;
  if (v.via === "резервный хост") return `резервный хост · ${v.ms} мс`;
  if (v.via.startsWith("кэш")) {
    const date = new Date(v.at).toLocaleDateString("ru", { day: "numeric", month: "short" });
    return `${v.via} от ${date}`;
  }
  return v.via;
}

/** L2: резервные origin'ы того же приложения (CF Pages основной, Vercel запасной). */
const RB_ALT_ORIGINS = (["https://pocket-radio.markow39.online", "https://pocket-radio-iota.vercel.app"] as const).filter(
  (origin) => typeof location === "undefined" || location.origin !== origin
);

/** L3: прямые CORS-зеркала Radio Browser (пул all.api известен блокировкам — не используем). */
const RB_DIRECT_MIRRORS = ["https://de1.api.radio-browser.info", "https://nl1.api.radio-browser.info", "https://at1.api.radio-browser.info"] as const;

/** Прокси-путь → upstream-путь (зеркала живут под /json/…; click идёт только через прокси). */
function upstreamPath(path: string): string {
  const [pathname, search = ""] = path.split("?");
  const map: Record<string, string> = {
    "/search": "/json/stations/search",
    "/tags": "/json/tags",
    "/countries": "/json/countries",
    "/languages": "/json/languages",
    "/byuuid": "/json/stations/byuuid",
    "/byurl": "/json/stations/byurl",
    "/add": "/json/add",
  };
  const mapped = map[pathname];
  return mapped ? `${mapped}${search ? `?${search}` : ""}` : "";
}

/** Детерминированная 4xx-ошибка: фолбэк бессмыслен, каскад останавливаем. */
class CatalogFatalError extends Error {}

async function attempt<T>(url: string, signal: AbortSignal | undefined, timeoutMs: number, layer: string): Promise<T> {
  if (signal?.aborted) throw new DOMException("Запрос отменён", "AbortError");
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  signal?.addEventListener("abort", onAbort);
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const started = Date.now();
  try {
    const response = await fetch(url, { signal: ctl.signal });
    if (response.ok) {
      reportVia({ via: layer, ms: Date.now() - started, at: Date.now() });
      return (await response.json()) as T;
    }
    if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
      const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
      throw new CatalogFatalError(typeof payload?.error === "string" ? payload.error : `Каталог ответил ${response.status}`);
    }
    throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof CatalogFatalError) throw error;
    if (ctl.signal.aborted) throw new Error("Каталог не ответил вовремя");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/** L3: race прямых зеркал — все уходят одновременно, берём первый ответ. */
async function raceMirrors<T>(path: string, signal?: AbortSignal): Promise<T> {
  const upstream = upstreamPath(path);
  if (!upstream) throw new Error("нет прямого маршрута к зеркалам");
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  signal?.addEventListener("abort", onAbort);
  const timer = setTimeout(() => ctl.abort(), 6_000);
  const started = Date.now();
  try {
    const tasks = RB_DIRECT_MIRRORS.map(async (mirror) => {
      const response = await fetch(`${mirror}${upstream}`, {
        headers: { Accept: "application/json" },
        signal: ctl.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return { data: (await response.json()) as T, mirror };
    });
    let failed = 0;
    const winner = await new Promise<{ data: T; mirror: string }>((resolve, reject) => {
      tasks.forEach((task) => {
        task.then(resolve, () => {
          failed += 1;
          if (failed === tasks.length) reject(new Error("зеркала не ответили"));
        });
      });
    });
    if (signal?.aborted) throw new DOMException("Запрос отменён", "AbortError");
    reportVia({ via: `зеркало:${new URL(winner.mirror).hostname.split(".")[0]}`, ms: Date.now() - started, at: Date.now() });
    return winner.data;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/** L4: сохранённый ответ каталога (safeStorage, ts внутри). */
function readStale<T>(key: string): { data: T; ts: number } | null {
  try {
    const raw = safeStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts?: number; data?: unknown };
    if (typeof parsed?.ts !== "number" || parsed.data === undefined) return null;
    return { data: parsed.data as T, ts: parsed.ts };
  } catch {
    return null;
  }
}

/** GET-каскад: прокси → резервный origin → прямые зеркала → сохранённый каталог. */
async function rbGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const cacheKey = `rb.get:${path}`;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    const stale = readStale<T>(cacheKey);
    if (stale) {
      reportVia({ via: "кэш-офлайн", ms: 0, at: stale.ts });
      return stale.data;
    }
    throw new Error("Нет подключения к интернету");
  }
  const layers: Array<() => Promise<T>> = [
    () => attempt<T>(`${RADIO_BROWSER_API}${path}`, signal, 5_000, "прокси"),
    ...RB_ALT_ORIGINS.map((origin) => () => attempt<T>(`${origin}/api/radio-browser${path}`, signal, 5_000, "резервный хост")),
    () => raceMirrors<T>(path, signal),
  ];
  // 4xx одного слоя — не повод останавливать каскад: прокси-хосты могут быть
  // развёрнуты из разных коммитов (кейс протухшего Vercel-деплоя, валидирующего
  // иначе). Запоминаем первый «честный» 4xx — если не ответило НИ-ЧЕГО, покажем его.
  let fatal: CatalogFatalError | null = null;
  for (const layer of layers) {
    try {
      const data = await layer();
      remember(cacheKey, data);
      return data;
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof CatalogFatalError && !fatal) fatal = error;
    }
  }
  const stale = readStale<T>(cacheKey);
  if (stale) {
    reportVia({ via: "кэш", ms: 0, at: stale.ts });
    return stale.data;
  }
  throw fatal ?? new Error("Каталог Radio Browser недоступен — проверьте подключение");
}

async function rb<T>(path: string, init?: { method?: string; body?: string; signal?: AbortSignal }): Promise<T> {
  // POST (вклад станции в открытый каталог) — только same-origin, без каскада и кэша.
  if (init?.method === "POST" || init?.body) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${RADIO_BROWSER_API}${path}`, {
        method: init.method ?? "GET",
        body: init.body,
        headers: { "Content-Type": "application/json" },
        signal: ctl.signal,
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
        const message = typeof payload?.error === "string" ? payload.error : `Каталог Radio Browser временно недоступен (HTTP ${response.status})`;
        throw new Error(message);
      }
      return (await response.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }
  return rbGet<T>(path, init?.signal);
}

interface RbStation {
  stationuuid: string;
  name: string;
  url: string;
  url_resolved: string;
  favicon: string;
  tags: string;
  country: string;
  countrycode: string;
  state: string;
  language: string;
  votes: number;
  codec: string;
  bitrate: number;
  hls: number;
  clickcount: number;
  homepage?: string;
}

/** Результат поиска из любого источника. */
export interface Found extends Draft {
  id: string;
  url: string;
  name: string;
  /** голоса (Radio Browser) или слушатели (SomaFM) */
  votes: number;
  unit?: "votes" | "listeners";
  codec: string;
  countryCode: string;
  language: string;
}

export type Order = "clickcount" | "votes" | "clicktrend" | "random" | "changetimestamp";

export interface SearchOpts {
  name?: string;
  tag?: string;
  country?: string;
  language?: string;
  codec?: string;
  bitrateMin?: number;
  order?: Order;
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
}

export interface StationSearchPage { items: Found[]; nextOffset: number; hasMore: boolean }

async function searchOnce(o: SearchOpts): Promise<StationSearchPage> {
  const q = new URLSearchParams();
  if (o.name) q.set("name", o.name);
  if (o.tag) q.set("tag", o.tag);
  if (o.country) q.set("countrycode", o.country);
  if (o.language) q.set("language", o.language);
  if (o.codec) q.set("codec", o.codec);
  if (o.bitrateMin) q.set("bitrateMin", String(o.bitrateMin));
  q.set("order", o.order ?? "clickcount");
  if (o.order !== "random") q.set("reverse", "true");
  q.set("limit", String(o.limit ?? 30));
  q.set("offset", String(o.offset ?? 0));
  q.set("hidebroken", "true");
  // NB: намеренно НЕ фильтруем по is_https. Radio Browser хранит много популярных станций
  // (в т.ч. крупные российские, напр. «Ретро ФМ») только с http-потоком, и этот фильтр
  // вырезал их из выдачи (для «ретро фм»: 16 -> 3 результата, без флагмана). Проигрывание
  // http-потоков на https-странице обеспечивает апгрейд в плеере (см. player.ts).
  const list = await rb<RbStation[]>(`/search?${q}`, { signal: o.signal });
  const seen = new Set<string>();
  const out: Found[] = [];
  for (const s of list) {
    let url: string;
    try {
      const parsed = new URL((s.url_resolved || s.url || "").trim());
      if (!["http:", "https:"].includes(parsed.protocol)) continue;
      url = parsed.href;
    } catch { continue; }
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(mapStation(s, url));
  }
  return { items: out, nextOffset: (o.offset ?? 0) + (o.limit ?? 30), hasMore: list.length >= (o.limit ?? 30) };
}

/* ——— Транслитерация: фолбэк-поиск по второму алфавиту ———
   Названия станций в Radio Browser записаны то кириллицей («Ретро ФМ»), то латиницей
   («Retro FM»), а серверный поиск `name=` сопоставляет подстроку «как есть». Поэтому
   кириллический запрос не находит латинскую карточку и наоборот. Добираем второй
   вариант транслитерацией и склеиваем выдачи: сначала точные совпадения, затем —
   найденные через транслит (без дублей по адресу). */

const CYR_TO_LAT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i",
  й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t",
  у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "",
  э: "e", ю: "yu", я: "ya",
};
// Латинские digraphs -> кириллица (жадный разбор: сначала многобуквенные).
const LAT_TO_CYR: [string, string][] = [
  ["sch", "щ"], ["zh", "ж"], ["ch", "ч"], ["sh", "ш"], ["ts", "ц"], ["yu", "ю"],
  ["ya", "я"], ["jo", "ё"], ["je", "э"], ["ih", "й"], ["kh", "х"],
  ["a", "а"], ["b", "б"], ["v", "в"], ["g", "г"], ["d", "д"], ["e", "е"], ["z", "з"],
  ["i", "и"], ["j", "й"], ["k", "к"], ["l", "л"], ["m", "м"], ["n", "н"], ["o", "о"],
  ["p", "п"], ["r", "р"], ["s", "с"], ["t", "т"], ["u", "у"], ["f", "ф"], ["h", "х"],
  ["c", "к"], ["w", "в"], ["x", "кс"], ["y", "й"], ["q", "к"],
];

function toLatin(s: string): string {
  let out = "";
  for (const ch of s.toLowerCase()) out += CYR_TO_LAT[ch] ?? ch;
  return out.replace(/\s+/g, " ").trim();
}

function toCyrillic(s: string): string {
  let out = "";
  let i = 0;
  const low = s.toLowerCase();
  while (i < low.length) {
    let matched = false;
    for (const [lat, cyr] of LAT_TO_CYR) {
      if (low.startsWith(lat, i)) {
        out += cyr;
        i += lat.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      out += low[i];
      i++;
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

const hasCyr = (s: string) => /[а-яё]/i.test(s);
const hasLat = (s: string) => /[a-z]/i.test(s);

/** Варианты запроса в другом алфавите (пусто, если транслитерация не меняет строку). */
function translitVariants(name: string): string[] {
  const out: string[] = [];
  if (hasCyr(name)) out.push(toLatin(name));
  if (hasLat(name)) out.push(toCyrillic(name));
  return [...new Set(out.filter((v) => v && v.length > 1 && v !== name))];
}

/** Склеивает выдачи: порядок групп = приоритет, дубли по адресу отбрасываются. */
function mergeFound(groups: Found[][]): Found[] {
  const seen = new Set<string>();
  const out: Found[] = [];
  for (const g of groups) {
    for (const s of g) {
      const key = new URL(s.url).href;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
    }
  }
  return out;
}

/** Offsets belong to each upstream query, not to the merged/deduplicated display list. */
export async function searchStationsPage(o: SearchOpts): Promise<StationSearchPage> {
  const primary = await searchOnce(o);
  if (!o.name) return primary;
  const extra = await Promise.all(translitVariants(o.name).map(v =>
    searchOnce({ ...o, name: v }).catch(error => {
      if (o.signal?.aborted) throw error;
      return { items: [], nextOffset: primary.nextOffset, hasMore: false };
    })
  ));
  if (o.signal?.aborted) throw new DOMException("Запрос отменён", "AbortError");
  return { items: mergeFound([primary.items, ...extra.map(p => p.items)]), nextOffset: primary.nextOffset, hasMore: primary.hasMore || extra.some(p => p.hasMore) };
}

export async function searchStations(o: SearchOpts): Promise<Found[]> {
  return (await searchStationsPage(o)).items;
}

export interface TagInfo {
  name: string;
  stationcount: number;
}
export interface CountryInfo {
  code: string;
  name: string;
  count: number;
}
export interface LangInfo {
  value: string;
  label: string;
  count: number;
}

function cached<T>(key: string, ttlMs: number): T | null {
  try {
    const raw = safeStorage.getItem(key);
    if (!raw) return null;
    const { ts, data } = JSON.parse(raw);
    return Date.now() - ts < ttlMs ? (data as T) : null;
  } catch {
    return null;
  }
}
function remember(key: string, data: unknown) {
  try {
    safeStorage.setItem(key, JSON.stringify({ ts: Date.now(), data }));
  } catch {
    /* переполнено */
  }
}

export async function loadTags(): Promise<TagInfo[]> {
  const c = cached<TagInfo[]>("rb.tags", 7 * 864e5);
  if (c) return c;
  const list = await rb<TagInfo[]>("/tags?order=stationcount&reverse=true&limit=80&hidebroken=true");
  const data = list.filter((t) => t.name && t.name.length < 24 && !/^[\d\W]/.test(t.name)).map((t) => ({ name: t.name, stationcount: t.stationcount }));
  remember("rb.tags", data);
  return data;
}

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["ru"], { type: "region" });
  } catch {
    return null;
  }
})();
const langNames = (() => {
  try {
    return new Intl.DisplayNames(["ru"], { type: "language" });
  } catch {
    return null;
  }
})();

export function countryName(code: string, fallback = ""): string {
  try {
    return regionNames?.of(code.toUpperCase()) || fallback || code;
  } catch {
    return fallback || code;
  }
}

/** Код страны пользователя из языка браузера (ru-RU → RU). */
export function userRegion(): string {
  const l = navigator.languages?.[0] ?? navigator.language ?? "";
  const m = l.match(/[-_]([A-Za-z]{2})$/);
  return m ? m[1].toUpperCase() : "";
}

export async function loadCountries(): Promise<CountryInfo[]> {
  const c = cached<CountryInfo[]>("rb.countries", 7 * 864e5);
  if (c) return c;
  const list = await rb<{ name: string; iso_3166_1: string; stationcount: number }[]>("/countries?order=stationcount&reverse=true&hidebroken=true");
  const data = list
    .filter((x) => x.iso_3166_1 && x.stationcount >= 5)
    .slice(0, 140)
    .map((x) => ({ code: x.iso_3166_1, name: countryName(x.iso_3166_1, x.name), count: x.stationcount }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  remember("rb.countries", data);
  return data;
}

export async function loadLanguages(): Promise<LangInfo[]> {
  const c = cached<LangInfo[]>("rb.langs", 7 * 864e5);
  if (c) return c;
  const list = await rb<{ name: string; iso_639: string | null; stationcount: number }[]>("/languages?order=stationcount&reverse=true&limit=70&hidebroken=true");
  const data = list
    .filter((x) => x.name && x.stationcount >= 15 && !/[#,]/.test(x.name))
    .map((x) => {
      let label = x.name;
      try {
        if (x.iso_639) label = langNames?.of(x.iso_639) || x.name;
      } catch {
        /* ignore */
      }
      label = label.charAt(0).toUpperCase() + label.slice(1);
      return { value: x.name, label, count: x.stationcount };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "ru"));
  remember("rb.langs", data);
  return data;
}

/** Вежливо сообщаем каталогу о прослушивании (учитывается в рейтинге). */
export function registerClick(uuid: string) {
  const id = uuid.replace(/^rb-/, "");
  if (!/^[0-9a-f-]{20,}$/i.test(id)) return;
  fetch(`${RADIO_BROWSER_API}/click?uuid=${encodeURIComponent(id)}`).catch(() => {});
}

function mapStation(s: RbStation, url: string): Found {
  const tagList = (s.tags || "")
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t && t.length < 24)
    .slice(0, 6);
  const { genre, mood } = guessGenre(tagList.join(" ") + " " + s.name);
  const favicon = (s.favicon || "").trim();
  // Берём http/https-фавикон (http апгрейдим в https — хосты фавиконов почти всегда
  // отдают по обоим протоколам). .ico/.svg тоже принимаем: слишком мелкие/битые отсечёт
  // Cover по ошибке декодирования и покажет генерируемую обложку. Пустой favicon -> undefined.
  const logoUrl = /^https?:\/\//i.test(favicon) ? favicon.replace(/^http:\/\//i, "https://") : undefined;
  const isHls = s.hls === 1 || /\.m3u8(\?|$)/i.test(url);
  const place = [s.state, countryName(s.countrycode, s.country)].filter(Boolean);
  return {
    id: `rb-${s.stationuuid}`,
    name: s.name.replace(/\s+/g, " ").trim().slice(0, 70) || "Без названия",
    url,
    kind: isHls ? "hls" : "http",
    genre,
    mood,
    city: place.slice(0, 2).join(", "),
    tags: tagList.slice(0, 4),
    icon: "",
    logo: logoUrl,
    homepage: (s.homepage || "").trim().replace(/^http:\/\//i, "https://") || undefined,
    note: `Из каталога Radio Browser · ${s.codec || "?"}${s.bitrate ? ` ${s.bitrate} кбит/с` : ""}`,
    bitrate: s.bitrate > 0 && s.bitrate <= 512 ? s.bitrate : isHls ? 96 : 128,
    votes: s.votes,
    unit: "votes",
    codec: s.codec,
    countryCode: s.countrycode,
    language: s.language,
  };
}

/**
 * Фоновое обогащение уже сохранённых станций: у добавленных раньше `rb-*` станций
 * могли не сохраниться favicon (logo) и сайт (homepage) — по ним Cover подбирает
 * иконку «по адресу». Возвращает список обновлений; применение — в вызывающем коде.
 */
export interface StationMetaUpdate {
  id: string;
  logo?: string;
  homepage?: string;
}

const ENRICH_CHUNK = 60;
const httpsUp = (u: string) => u.trim().replace(/^http:\/\//i, "https://");

export async function enrichStationMeta(
  stations: { id: string; url?: string; logo?: string; homepage?: string }[],
): Promise<StationMetaUpdate[]> {
  const want = stations.filter((s) => !s.logo || !s.homepage).slice(0, 240);
  if (!want.length) return [];
  const out: StationMetaUpdate[] = [];

  const updFrom = (target: { id: string; logo?: string; homepage?: string }, s: RbStation): StationMetaUpdate | null => {
    const upd: StationMetaUpdate = { id: target.id };
    const favicon = httpsUp(s.favicon || "");
    if (!target.logo && /^https:\/\//i.test(favicon)) upd.logo = favicon;
    const home = httpsUp(s.homepage || "");
    if (!target.homepage && /^https:\/\//i.test(home)) upd.homepage = home;
    return upd.logo || upd.homepage ? upd : null;
  };

  // 1) станции Radio Browser — батчем по uuid
  const byUuid = new Map(
    want.filter((s) => /^rb-[0-9a-f-]{20,}$/i.test(s.id)).map((s) => [s.id.slice(3).toLowerCase(), s]),
  );
  const uuids = [...byUuid.keys()];
  for (let i = 0; i < uuids.length; i += ENRICH_CHUNK) {
    const chunk = uuids.slice(i, i + ENRICH_CHUNK);
    try {
      const found = await rb<RbStation[]>(`/byuuid?uuids=${chunk.join(",")}`);
      for (const s of found) {
        const target = byUuid.get(s.stationuuid.toLowerCase());
        if (!target) continue;
        const upd = updFrom(target, s);
        if (upd) out.push(upd);
      }
    } catch {
      break; // каталог недоступен — тихо откладываем до следующего раза
    }
  }

  // 2) станции из других источников (глобус, ручные) — по адресу потока, небольшими пачками
  const normUrl = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();
  const byUrl = want
    .filter((s) => !/^rb-[0-9a-f-]{20,}$/i.test(s.id) && s.url)
    .slice(0, 120);
  for (let i = 0; i < byUrl.length; i += 4) {
    const group = byUrl.slice(i, i + 4);
    const results = await Promise.all(
      group.map(async (target) => {
        try {
          const found = await rb<RbStation[]>(`/byurl?url=${encodeURIComponent(target.url!)}`);
          if (!found.length) return null;
          const norm = normUrl(target.url!);
          const hit = found.find((s) => normUrl(s.url_resolved || s.url) === norm) ?? found[0];
          return updFrom(target, hit);
        } catch {
          return null;
        }
      }),
    );
    for (const r of results) if (r) out.push(r);
  }
  return out;
}

/* ——— Вклад пользователя в открытый каталог ——— */

/**
 * Пользователь добавил свой поток — регистрируем его в открытом каталоге Radio
 * Browser (POST /json/add через same-origin прокси). Станция становится видимой
 * другим слушателям каталога. Требования API: name, url и countrycode (ISO-2)
 * обязательны; без страны вклад невозможен — молча пропускаем. Best-effort:
 * любые ошибки не влияют на UI.
 */
export function shareWithRadioBrowser(d: Draft): void {
  const url = (d.url ?? "").trim();
  const name = (d.name ?? "").trim().slice(0, 200);
  const countrycode = (d.country ?? "").trim().toUpperCase();
  if (!/^https?:\/\/\S{4,}$/i.test(url) || name.length < 2 || !/^[A-Z]{2}$/.test(countrycode)) return;
  void (async () => {
    try {
      const existing = await rb<unknown[]>(`/byurl?url=${encodeURIComponent(url)}`);
      if (Array.isArray(existing) && existing.length > 0) return;
      const payload: Record<string, string> = { name, url, countrycode };
      const tags = (d.tags ?? [])
        .map((t) => String(t).trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 8)
        .join(",");
      if (tags) payload.tags = tags.slice(0, 300);
      const homepage = (d.homepage ?? "").trim();
      if (/^https?:\/\//i.test(homepage)) payload.homepage = homepage.slice(0, 500);
      await rb("/add", { method: "POST", body: JSON.stringify(payload) });
    } catch {
      /* вклад в общий каталог не должен мешать пользователю */
    }
  })();
}
