import type { GlobeStation, Hub } from "../types";
import { maskFromTags, norm } from "./hubs";
import { cacheGet, cachePrune, cacheSet } from "./idbCache";

/**
 * Динамическое обогащение из Radio Browser при клике на город.
 *  1. два параллельных запроса: радиус вокруг города (geo_distance) + страна/регион (state);
 *  2. отбрасываем мёртвые (lastcheckok=1), HTTP и HLS-потоки, «центроиды» стран;
 *  3. сортируем по «живости» (свежесть проверки, голоса, клики, тренд, битрейт);
 *  4. кэш в IndexedDB на 24 часа.
 */

const TTL = 24 * 3600 * 1000;
const FALLBACK = [
  "https://de2.api.radio-browser.info",
  "https://de1.api.radio-browser.info",
  "https://at1.api.radio-browser.info",
  "https://nl1.api.radio-browser.info",
];

let basesPromise: Promise<string[]> | null = null;

function getBases(): Promise<string[]> {
  basesPromise ??= (async () => {
    let found: string[] = [];
    try {
      const r = await fetch("https://all.api.radio-browser.info/json/servers", { signal: AbortSignal.timeout(4000) });
      const list = (await r.json()) as { name: string }[];
      found = [...new Set(list.map((s) => "https://" + s.name))].sort(() => Math.random() - 0.5);
    } catch {
      /* DNS-зеркала недоступны — используем запасной список */
    }
    return [...new Set([...found, ...FALLBACK])];
  })();
  return basesPromise;
}

async function timedFetch(url: string, ms: number, outer?: AbortSignal): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  const onAbort = () => ctl.abort();
  outer?.addEventListener("abort", onAbort);
  try {
    return await fetch(url, { signal: ctl.signal });
  } finally {
    clearTimeout(t);
    outer?.removeEventListener("abort", onAbort);
  }
}

async function rbJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const bases = await getBases();
  let lastErr: unknown;
  for (let i = 0; i < bases.length; i++) {
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    try {
      const r = await timedFetch(bases[i] + path, 7000, signal);
      if (!r.ok) throw new Error("HTTP " + r.status);
      const json = (await r.json()) as T;
      if (i > 0) {
        // рабочее зеркало — вперёд
        const [ok] = bases.splice(i, 1);
        bases.unshift(ok);
      }
      return json;
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = e;
    }
  }
  throw lastErr;
}

interface RbStation {
  stationuuid: string;
  name: string;
  url: string;
  url_resolved: string;
  homepage?: string;
  favicon?: string;
  tags?: string;
  countrycode?: string;
  state?: string;
  votes: number;
  codec?: string;
  bitrate?: number;
  hls?: number;
  lastcheckok?: number;
  lastchecktime_iso8601?: string;
  clickcount?: number;
  clicktrend?: number;
  ssl_error?: number;
  geo_lat?: number | null;
  geo_long?: number | null;
}

function haversine(la1: number, lo1: number, la2: number, lo2: number) {
  const r = Math.PI / 180;
  const a = Math.sin(((la2 - la1) * r) / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((lo2 - lo1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** «Живость» потока: свежая успешная проверка, популярность, тренд, битрейт. */
export function stationScore(s: Pick<RbStation, "votes" | "clickcount" | "clicktrend" | "bitrate" | "lastchecktime_iso8601" | "ssl_error" | "codec">): number {
  const ageH = s.lastchecktime_iso8601 ? (Date.now() - Date.parse(s.lastchecktime_iso8601)) / 3.6e6 : 999;
  const fresh = ageH < 6 ? 1.2 : ageH < 24 ? 0.6 : 0;
  const codec = (s.codec ?? "").toUpperCase();
  return (
    Math.log10((s.votes ?? 0) + 1) * 2.2 +
    Math.log10((s.clickcount ?? 0) + 1) * 1.6 +
    Math.min(Math.max(s.clicktrend ?? 0, 0), 50) / 25 +
    Math.min(s.bitrate ?? 0, 256) / 96 +
    fresh +
    (s.ssl_error ? -3 : 0) +
    (/^(MP3|AAC|AAC\+|OGG)$/.test(codec) ? 0.5 : 0)
  );
}

function toStation(s: RbStation, hubId?: number): GlobeStation {
  const url = s.url_resolved || s.url;
  return {
    // идентичность станции = URL потока: совпадает со станциями из предсобранного снимка (у них uuid нет)
    id: url,
    uuid: s.stationuuid,
    name: s.name.trim(),
    url,
    codec: s.codec?.toUpperCase(),
    bitrate: s.bitrate || undefined,
    votes: s.votes,
    clicks: s.clickcount,
    tags: s.tags,
    favicon: s.favicon || undefined,
    homepage: s.homepage || undefined,
    mask: maskFromTags(s.tags ?? "", s.name),
    score: stationScore(s),
    hubId,
  };
}

const playable = (s: RbStation) =>
  s.lastcheckok === 1 && !!s.url_resolved && s.url_resolved.startsWith("https://") && s.hls !== 1 && !/\.m3u8?(\?|$)/i.test(s.url_resolved) && !!s.name?.trim();

const memory = new Map<number, GlobeStation[]>();
let pruned = false;

export async function fetchCityStations(hub: Hub, signal?: AbortSignal): Promise<GlobeStation[]> {
  if (!pruned) {
    pruned = true;
    void cachePrune(TTL * 3);
  }
  const mem = memory.get(hub.id);
  if (mem) return mem;
  const key = `hub:${hub.id}`;
  const cached = await cacheGet<GlobeStation[]>(key);
  if (cached && Date.now() - cached.ts < TTL && cached.data.length) {
    memory.set(hub.id, cached.data);
    return cached.data;
  }

  const common = "&hidebroken=true&is_https=true&hls=0&order=votes&reverse=true";
  const geoPath = `/json/stations/search?geo_lat=${hub.lat}&geo_long=${hub.lon}&geo_distance=45000&has_geo_info=true&limit=250${common}`;
  const statePath = `/json/stations/search?countrycode=${hub.cc}&state=${encodeURIComponent(hub.nameEn)}&limit=150${common}`;

  const [geo, state] = await Promise.allSettled([rbJson<RbStation[]>(geoPath, signal), rbJson<RbStation[]>(statePath, signal)]);
  if (signal?.aborted) throw new DOMException("aborted", "AbortError");
  if (geo.status === "rejected" && state.status === "rejected") throw geo.reason;

  const geoList = geo.status === "fulfilled" ? geo.value : [];
  // координаты-заглушки (центр страны/штата): много станций в одной точке вдали от центра города
  const groups = new Map<string, number>();
  const gk = (s: RbStation) => `${(s.geo_lat ?? 0).toFixed(2)},${(s.geo_long ?? 0).toFixed(2)}`;
  for (const s of geoList) groups.set(gk(s), (groups.get(gk(s)) ?? 0) + 1);
  const geoClean = geoList.filter((s) => {
    if ((groups.get(gk(s)) ?? 0) < 12) return true;
    return s.geo_lat != null && s.geo_long != null && haversine(hub.lat, hub.lon, s.geo_lat, s.geo_long) <= 6;
  });

  const stateList = state.status === "fulfilled" ? state.value : [];
  const cityN = norm(hub.nameEn);
  const cityRu = norm(hub.nameRu);
  const stateClean = stateList.filter((s) => {
    const st = norm(s.state ?? "");
    return st === cityN || (cityRu && st === cityRu) || (st && cityN && st.includes(cityN));
  });

  const seenId = new Set<string>();
  const seenName = new Set<string>();
  const out: GlobeStation[] = [];
  for (const s of [...geoClean, ...stateClean]) {
    if (!playable(s) || seenId.has(s.stationuuid)) continue;
    const nn = norm(s.name);
    if (seenName.has(nn)) continue;
    seenId.add(s.stationuuid);
    seenName.add(nn);
    out.push(toStation(s, hub.id));
  }
  // страховка: быстрые потоки из снимка
  for (const s of hub.stations) {
    if (!out.some((o) => o.url === s.url)) out.push(s);
  }
  out.sort((a, b) => b.score - a.score);
  const list = out.slice(0, 80);
  memory.set(hub.id, list);
  if (list.length) void cacheSet(key, list);
  return list;
}

/** Поиск по названию — для демо-вкладки «Каталог» (контраст со списком). */
export async function searchStationsByName(q: string, signal?: AbortSignal): Promise<GlobeStation[]> {
  const path = `/json/stations/search?name=${encodeURIComponent(q)}&limit=40&hidebroken=true&is_https=true&hls=0&order=votes&reverse=true`;
  const rows = await rbJson<RbStation[]>(path, signal);
  return rows.filter(playable).map((s) => toStation(s));
}
