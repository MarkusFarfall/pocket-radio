/** Локальное время города по IANA-таймзоне (учитывает DST без хранения смещений). */

const fmtCache = new Map<string, Intl.DateTimeFormat>();

function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    } catch {
      f = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    }
    fmtCache.set(tz, f);
  }
  return f;
}

export interface LocalTime {
  h: number;
  m: number;
  text: string;
}

export function localTime(tz: string, date: Date): LocalTime {
  const parts = fmt(tz).formatToParts(date);
  let h = 0, m = 0;
  for (const p of parts) {
    if (p.type === "hour") h = +p.value % 24;
    else if (p.type === "minute") m = +p.value;
  }
  return { h, m, text: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` };
}

export type DayKind = "night" | "dawn" | "day" | "evening";

export interface DayPart {
  kind: DayKind;
  label: string;
  /** Короткая форма для подсказок: «ночи», «утра» … */
  short: string;
}

export function dayPart(h: number): DayPart {
  if (h < 4) return { kind: "night", label: "Глубокая ночь", short: "ночи" };
  if (h < 7) return { kind: "dawn", label: "Раннее утро", short: "утра" };
  if (h < 11) return { kind: "dawn", label: "Утро", short: "утра" };
  if (h < 17) return { kind: "day", label: "День", short: "дня" };
  if (h < 22) return { kind: "evening", label: "Вечер", short: "вечера" };
  if (h < 23) return { kind: "evening", label: "Поздний вечер", short: "вечера" };
  return { kind: "night", label: "Ночь", short: "ночи" };
}

/** Окно «ночных городов»: 23:00 – 04:00 по местному времени. */
export const isNightHour = (h: number) => h >= 23 || h < 4;

const hourCache = new Map<string, { minute: number; h: number }>();

/** Быстрый час по таймзоне с кэшем на минуту — для фильтра по тысячам хабов. */
export function localHourCached(tz: string, now: Date): number {
  const minute = Math.floor(now.getTime() / 60000);
  const c = hourCache.get(tz);
  if (c && c.minute === minute) return c.h;
  const h = localTime(tz, now).h;
  hourCache.set(tz, { minute, h });
  return h;
}

let regionNames: Intl.DisplayNames | null = null;
const countryCache = new Map<string, string>();

export function countryName(cc: string): string {
  let n = countryCache.get(cc);
  if (n) return n;
  try {
    regionNames ??= new Intl.DisplayNames(["ru"], { type: "region" });
    n = regionNames.of(cc) || cc;
  } catch {
    n = cc;
  }
  countryCache.set(cc, n);
  return n;
}

export function flagEmoji(cc: string): string {
  if (!/^[A-Za-z]{2}$/.test(cc)) return "🌐";
  return String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 127397 + c.charCodeAt(0)));
}

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
