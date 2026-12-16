/**
 * Персональные семена «Микса» — лёгкий модуль без зависимостей от archive/audius/подкастов:
 * App.tsx использует его на старте, поэтому тяжёлая лента (infiniteFeed) сюда не тянется.
 */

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
