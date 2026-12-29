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
const suppressedKeys = new Map<string, number>();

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

/** Выполняет синхронное обновление локального состояния без повторной постановки в очередь синка. */
export function withoutSyncSignal<T>(fn: () => T): T {
  suppressDepth++;
  try {
    return fn();
  } finally {
    suppressDepth--;
  }
}

/**
 * Подавляет сигналы синка только для указанных ключей на время асинхронного применения облачных документов.
 * Параллельные пользовательские сохранения других сущностей при этом не теряются.
 */
export async function withoutSyncKeysAsync<T>(keys: Iterable<string>, fn: () => Promise<T>): Promise<T> {
  const list = [...new Set(keys)];
  for (const key of list) {
    suppressedKeys.set(key, (suppressedKeys.get(key) ?? 0) + 1);
  }
  try {
    return await fn();
  } finally {
    for (const key of list) {
      const next = (suppressedKeys.get(key) ?? 1) - 1;
      if (next <= 0) suppressedKeys.delete(key);
      else suppressedKeys.set(key, next);
    }
  }
}

export function markSyncKey(key: string) {
  if (suppressDepth > 0 || (suppressedKeys.get(key) ?? 0) > 0) return;
  pending.add(key);
  schedule();
}

export function markSyncKeys(keys: Iterable<string>) {
  if (suppressDepth > 0) return;
  let added = false;
  for (const key of keys) {
    if ((suppressedKeys.get(key) ?? 0) > 0) continue;
    pending.add(key);
    added = true;
  }
  if (added) schedule();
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
