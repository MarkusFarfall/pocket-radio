/**
 * Крошечный кэш на «голом» IndexedDB (без Dexie — модуль не тянет зависимостей).
 * В Pocket Radio можно заменить тремя функциями на таблицу Dexie: cacheGet / cacheSet / cachePrune.
 */
const DB_NAME = "pocket-radio-globe";
const STORE = "city-stations";

let dbPromise: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export interface CacheRecord<T> {
  ts: number;
  data: T;
}

export async function cacheGet<T>(key: string): Promise<CacheRecord<T> | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const r = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
      r.onsuccess = () => resolve((r.result as CacheRecord<T>) ?? null);
      r.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function cacheSet<T>(key: string, data: T): Promise<void> {
  const db = await open();
  if (!db) return;
  try {
    db.transaction(STORE, "readwrite").objectStore(STORE).put({ ts: Date.now(), data } satisfies CacheRecord<T>, key);
  } catch {
    /* квота / приватный режим — кэш необязателен */
  }
}

/** Удаляет записи старше maxAgeMs. */
export async function cachePrune(maxAgeMs: number): Promise<void> {
  const db = await open();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const req = store.openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return;
      if (Date.now() - (cur.value as CacheRecord<unknown>).ts > maxAgeMs) cur.delete();
      cur.continue();
    };
  } catch {
    /* ignore */
  }
}
