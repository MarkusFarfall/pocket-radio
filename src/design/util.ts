import type { StreamKind } from "./types";

/** Тот же алгоритм, что в старом проекте (`lib/templates.ts → hueOf`): оттенок станции из её названия. */
export function hueOf(s: string | undefined | null): number {
  const str = typeof s === "string" ? s : "";
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
  return h;
}

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** 4521 → «1 ч 15 м» / «15 м» / «45 с» */
export function fmtDuration(totalSec: number, compact = false): string {
  const s = Math.max(0, Math.round(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return compact ? `${h}ч ${m}м` : `${h} ч ${m} м`;
  if (m > 0) return compact ? `${m}м` : `${m} м`;
  return `${s} с`;
}

/** 125 → «2:05», 3725 → «1:02:05» */
export function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? h + ":" : ""}${mm}:${String(r).padStart(2, "0")}`;
}

export function fmtBytes(b: number): string {
  if (b >= 1e9) return `${(b / 1e9).toFixed(1)} ГБ`;
  if (b >= 1e6) return `${Math.round(b / 1e6)} МБ`;
  return `${Math.round(b / 1e3)} КБ`;
}

export function greeting(d = new Date()): string {
  const h = d.getHours();
  if (h < 5) return "Доброй ночи";
  if (h < 12) return "Доброе утро";
  if (h < 18) return "Добрый день";
  return "Добрый вечер";
}

export const KIND_LABEL: Record<StreamKind, string> = {
  http: "MP3",
  icecast: "Icecast",
  shoutcast: "Shoutcast",
  hls: "HLS",
  lan: "LAN",
  vod: "Подкаст",
};

/** По id/названию отличает файловый подкаст от музыкальной записи (Archive.org, Audius, свои файлы). */
function isFilePodcast(kind: StreamKind, id: string | undefined, hay: string): boolean {
  if (kind !== "vod") return false;
  const bare = (id ?? "").replace(/^pli:/, "");
  if (bare.startsWith("pc-")) return true;
  if (bare.startsWith("ia-") || bare.startsWith("audius:") || bare.startsWith("openverse-") || bare.startsWith("commons-") || bare.startsWith("lf-")) return false;
  return /подкаст|podcast|выпуск|шоу|лекци|интервью|аудиокниг|разговор/i.test(hay);
}

/**
 * Метка типа источника для чипа плеера: у файловых записей различаем
 * «Подкаст» (выпуск шоу) и «Трек» (музыка из Archive.org/Audius/с устройства).
 */
export function kindChipLabel(s: { kind: StreamKind; id?: string; genre?: string; name?: string; city?: string }): string {
  if (s.kind !== "vod") return KIND_LABEL[s.kind];
  const hay = `${s.genre ?? ""} ${s.name ?? ""} ${s.city ?? ""}`;
  return isFilePodcast(s.kind, s.id, hay) ? "Подкаст" : "Трек";
}

/** Битрейт имеет смысл только у потоковых станций: у файловых записей вместо него длительность. */
export function kindChipBitrate(s: { kind: StreamKind; bitrate?: number }): string | null {
  if (s.kind === "vod") return null;
  return s.bitrate ? ` · ${s.bitrate} кбит/с` : null;
}

export const KIND_INFO: { id: StreamKind; label: string; desc: string }[] = [
  { id: "http", label: "HTTP / MP3", desc: "Обычный потоковый адрес: mp3, aac, ogg" },
  { id: "icecast", label: "Icecast", desc: "Сервер с метаданными трека и mount-точками" },
  { id: "shoutcast", label: "Shoutcast", desc: "Классический поток, адрес обычно с портом" },
  { id: "hls", label: "HLS", desc: "Адаптивный поток .m3u8 — самый экономный" },
  { id: "vod", label: "Аудиофайл / подкаст", desc: "Запись с перемоткой и запоминанием места" },
];

/** Первые буквы названия — запасной вариант обложки, когда нет ни логотипа, ни значка. */
export function initials(name: string | undefined | null): string {
  if (typeof name !== "string" || !name) return "•";
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "•";
  if (words.length === 1) return words[0].slice(0, 2);
  return (words[0][0] + words[1][0]).slice(0, 2);
}

/** Детерминированный «шум» 0..1 — для волновых форм и демо-графиков. */
export function noise(seed: string, i: number): number {
  let h = 2166136261;
  const s = seed + ":" + i;
  for (let k = 0; k < s.length; k++) {
    h ^= s.charCodeAt(k);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}
