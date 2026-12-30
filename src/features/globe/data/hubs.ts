import genreKeywords from "./genre-keywords.json";
import type { GenreKey, GlobeStation, Hub } from "../types";
import { latLonToVec } from "../engine/math";
import { countryName } from "./time";

export const GENRES: { key: GenreKey; label: string; short: string; icon: string; rgb: [number, number, number]; css: string }[] = [
  { key: "jazz", label: "Джаз", short: "Джаз", icon: "🎷", rgb: [1.0, 0.72, 0.28], css: "#ffb847" },
  { key: "electronic", label: "Электроника", short: "Электро", icon: "🎛", rgb: [0.35, 0.95, 1.0], css: "#59f2ff" },
  { key: "rock", label: "Рок", short: "Рок", icon: "🎸", rgb: [1.0, 0.36, 0.42], css: "#ff5c6b" },
  { key: "folk", label: "Фолк / Этника", short: "Фолк", icon: "🪕", rgb: [0.62, 0.95, 0.42], css: "#9ef26b" },
  { key: "classical", label: "Классика", short: "Классика", icon: "🎻", rgb: [0.78, 0.66, 1.0], css: "#c7a8ff" },
  { key: "talk", label: "Новости / Разговорное", short: "Новости", icon: "🎙", rgb: [1.0, 0.93, 0.55], css: "#ffee8c" },
];

const GENRE_RE = GENRES.map((g) => {
  const src = (genreKeywords as Record<string, string>)[g.key];
  return new RegExp("(^|[^a-zа-я])(" + src + ")", "i");
});

/** Жанровая маска по тегам/названию станции (общий словарь со скриптом сборки снимка). */
export function maskFromTags(tags: string, name = ""): number {
  const hay = (tags + "," + name).toLowerCase();
  let m = 0;
  for (let i = 0; i < GENRE_RE.length; i++) {
    if (GENRE_RE[i].test(hay)) m |= 1 << i;
  }
  return m;
}

type RawStation = [string, string, number, number, number];
type RawHub = [number, number, number, string, string, number, number, number, number, number[], RawStation[]];
interface RawSnapshot {
  v: number;
  built: string;
  cc: string[];
  tz: string[];
  codecs: string[];
  hubs: RawHub[];
}

export const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/ё/g, "е")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9а-я ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export class HubIndex {
  hubs: Hub[] = [];
  byId = new Map<number, Hub>();
  built = "";
  totalStations = 0;
  private searchKeys: { h: Hub; keys: string[] }[] = [];

  constructor(raw: RawSnapshot) {
    this.built = raw.built;
    this.hubs = raw.hubs.map((r, idx) => {
      const [id, lat, lon, nameEn, nameRu, ccI, tzI, count, pop, genres, st] = r;
      const cc = raw.cc[ccI];
      const [x, y, z] = latLonToVec(lat, lon);
      const hub: Hub = {
        idx,
        id,
        lat,
        lon,
        nameEn,
        nameRu,
        name: nameRu || nameEn,
        cc,
        tz: raw.tz[tzI],
        tzIdx: tzI,
        count,
        pop,
        genres,
        stations: [],
        x,
        y,
        z,
      };
      hub.stations = st.map(
        (s): GlobeStation => ({
          id: s[1],
          name: s[0],
          url: s[1],
          bitrate: s[2] || undefined,
          codec: raw.codecs[s[3]],
          mask: s[4],
          score: 10 - st.indexOf(s),
          hubId: id,
        }),
      );
      this.totalStations += count;
      this.byId.set(id, hub);
      return hub;
    });
    this.searchKeys = this.hubs.map((h) => ({
      h,
      keys: [norm(h.nameRu), norm(h.nameEn), norm(countryName(h.cc)), h.cc.toLowerCase()].filter(Boolean),
    }));
  }

  /** Поиск с автодополнением: префикс по названию > вхождение > страна; внутри — по числу станций. */
  search(q: string, limit = 8): Hub[] {
    const n = norm(q);
    if (!n) return [];
    const scored: { h: Hub; s: number }[] = [];
    for (const { h, keys } of this.searchKeys) {
      let s = 0;
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k];
        if (key === n) s = Math.max(s, 100);
        else if (key.startsWith(n)) s = Math.max(s, k < 2 ? 80 : k === 2 ? 40 : 30);
        else if (key.includes(" " + n)) s = Math.max(s, k < 2 ? 60 : 25);
        else if (n.length > 2 && key.includes(n)) s = Math.max(s, k < 2 ? 35 : 15);
      }
      if (s) scored.push({ h, s: s + Math.log10(h.count + 1) * 4 });
    }
    scored.sort((a, b) => b.s - a.s);
    return scored.slice(0, limit).map((x) => x.h);
  }

  nearest(lat: number, lon: number): Hub | null {
    const v = latLonToVec(lat, lon);
    let best: Hub | null = null;
    let bd = -2;
    for (const h of this.hubs) {
      const d = h.x * v[0] + h.y * v[1] + h.z * v[2];
      if (d > bd) {
        bd = d;
        best = h;
      }
    }
    return best;
  }
}

let cached: Promise<HubIndex> | null = null;

/**
 * Слепок городов живёт в /data/world-hubs.json (публичный путь, один экземпляр):
 * раньше JSON попадал в два разных чанка (view + воркер) — двойные 195 КБ gzip (аудит №28).
 * fetch + HTTP-кэш + SW-кэш: одна копия на все точки использования.
 */
export function loadHubs(): Promise<HubIndex> {
  if (!cached) {
    cached = fetch("/data/world-hubs.json")
      .then((r) => {
        if (!r.ok) throw new Error(`hubs ${r.status}`);
        return r.json() as Promise<RawSnapshot>;
      })
      .then((raw) => new HubIndex(raw))
      .catch((err) => {
        cached = null;
        throw err;
      });
  }
  return cached;
}
