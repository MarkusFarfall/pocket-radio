/**
 * Сигналы об изменениях для движка синхронизации.
 *
 * Слой данных не должен зависеть от сети и от React, поэтому он лишь сообщает,
 * какие документы могли измениться. Движок сам решает, когда их отправить.
 */

type Listener = (keys: string[]) => void;

const listeners = new Set<Listener>();
const pending = new Set<string>();
let scheduled = false;
let suppressDepth = 0;

function flush() {
  scheduled = false;
  if (!listeners.size || !pending.size) return;
  const keys = [...pending];
  pending.clear();
  listeners.forEach((listener) => listener(keys));
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  // Несколько записей подряд (bulkAdd, транзакция) собираются в одну пачку.
  queueMicrotask(flush);
}

/** Выполняет обновление локального состояния (например, из облака или при смене профиля) без повторной постановки в очередь синка. */
export function withoutSyncSignal<T>(fn: () => T): T {
  suppressDepth++;
  try {
    return fn();
  } finally {
    suppressDepth--;
  }
}

/** Асинхронная версия withoutSyncSignal — подавляет сигналы синка на всё время применения облачных документов. */
export async function withoutSyncSignalAsync<T>(fn: () => Promise<T>): Promise<T> {
  suppressDepth++;
  try {
    return await fn();
  } finally {
    suppressDepth--;
  }
}

export function markSyncKey(key: string) {
  if (suppressDepth > 0) return;
  pending.add(key);
  schedule();
}

export function markSyncKeys(keys: Iterable<string>) {
  if (suppressDepth > 0) return;
  for (const key of keys) pending.add(key);
  schedule();
}

/** Полная сверка: нужна после массовых операций и удалений. */
export function markSyncAll() {
  if (suppressDepth > 0) return;
  pending.add("*");
  schedule();
}

export function onSyncSignal(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Забирает накопленные ключи при запуске движка синхронизации. */
export function consumePendingSyncKeys(): string[] {
  const keys = [...pending];
  pending.clear();
  return keys;
}

export function clearPendingSyncKeys() {
  pending.clear();
}

/** Для диагностики в тестах. */
export const pendingSyncKeys = () => [...pending];
