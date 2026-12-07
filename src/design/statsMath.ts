import type { Session } from "./types";

/** Простая арифметика статистики для демо-страниц. В старом проекте то же делает `lib/stats.ts` + `statsInsights.ts`. */
export const DAY = 86400000;
export const startOfDay = (ts: number) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };

export function todaySeconds(ss: Session[]) {
  const t0 = startOfDay(Date.now());
  return ss.filter((s) => s.startedAt >= t0).reduce((a, s) => a + s.seconds, 0);
}

export function activeDays(ss: Session[]) {
  return new Set(ss.map((s) => startOfDay(s.startedAt))).size;
}

export function streakDays(ss: Session[]) {
  const days = new Set(ss.map((s) => startOfDay(s.startedAt)));
  let d = startOfDay(Date.now());
  if (!days.has(d)) d -= DAY;
  let n = 0;
  while (days.has(d)) { n++; d -= DAY; }
  return n;
}

/** секунды по дням: от старых к новым, ровно `days` значений, заканчивая сегодняшним днём (со сдвигом endOffset дней назад) */
export function daySeries(ss: Session[], days: number, endOffset = 0) {
  const end = startOfDay(Date.now()) - endOffset * DAY;
  const out = Array.from({ length: days }, (_, i) => ({ t: end - (days - 1 - i) * DAY, seconds: 0 }));
  for (const s of ss) {
    const k = Math.round((startOfDay(s.startedAt) - out[0].t) / DAY);
    if (k >= 0 && k < days) out[k].seconds += s.seconds;
  }
  return out;
}

export const sum = (ss: Session[]) => ss.reduce((a, s) => a + s.seconds, 0);
