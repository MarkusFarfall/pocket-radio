/**
 * Единый stale-кэш приложения (K3 net-kernel): «последний удачный ответ» в
 * safeStorage с отметкой времени. Формат { ts, data } один для всех потребителей —
 * раньше каждый модуль (каскад Radio Browser, офлайн-слой, SW-оболочка) держал
 * свой формат и свои сроки.
 *
 * Семантика чтения: данные отдаются всегда, «свежесть» решает потребитель —
 * здесь хранится только сырой факт. Ключи совместимы с прежним форматом rbGet.
 */

import { safeStorage } from "../safeStorage";

export interface StaleEntry<T> {
  data: T;
  /** Дата успешного ответа, ms. */
  ts: number;
}

export function readStale<T>(key: string): StaleEntry<T> | null {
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

export function writeStale<T>(key: string, data: T): void {
  try {
    safeStorage.setItem(key, JSON.stringify({ ts: Date.now(), data }));
  } catch {
    /* переполнено — stale-кэш не критичен */
  }
}
