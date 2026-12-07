import type { StreamKind } from "./types";

/** Тот же алгоритм, что в старом проекте (`lib/templates.ts → hueOf`): оттенок станции из её названия. */
export function hueOf(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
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

export const KIND_INFO: { id: StreamKind; label: string; desc: string }[] = [
  { id: "http", label: "HTTP / MP3", desc: "Обычный потоковый адрес: mp3, aac, ogg" },
  { id: "icecast", label: "Icecast", desc: "Сервер с метаданными трека и mount-точками" },
  { id: "shoutcast", label: "Shoutcast", desc: "Классический поток, адрес обычно с портом" },
  { id: "hls", label: "HLS", desc: "Адаптивный поток .m3u8 — самый экономный" },
  { id: "vod", label: "Аудиофайл / подкаст", desc: "Запись с перемоткой и запоминанием места" },
];

/** Первые буквы названия — запасной вариант обложки, когда нет ни логотипа, ни значка. */
export function initials(name: string): string {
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
