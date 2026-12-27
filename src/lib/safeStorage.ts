/**
 * Безопасная обёртка над localStorage/sessionStorage (аудит №39) + in-memory read cache (js-cache-storage):
 * - в режиме «браузер запретил хранилище» работает fallback в память процесса;
 * - повторные чтения localStorage отдаются из Map за O(1) без синхронного IPC браузера;
 * - probeSS кэшируется однократно, а не пишет/удаляет ключ при каждом вызове;
 * - событие `storage` из других вкладок сбрасывает затронутый ключ в кэше.
 */
const mem = new Map<string, string>();
const readCache = new Map<string, string | null>();
let blocked: boolean | null = null;
let ssBlocked: boolean | null = null;

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === null) readCache.clear();
    else readCache.delete(e.key);
  });
}

function probeLS(): Storage | null {
  if (blocked !== null) return blocked ? null : window.localStorage;
  try {
    const s = window.localStorage;
    s.setItem("__pr_probe", "1");
    s.removeItem("__pr_probe");
    blocked = false;
    return s;
  } catch {
    blocked = true;
    return null;
  }
}

function probeSS(): Storage | null {
  if (ssBlocked !== null) return ssBlocked ? null : window.sessionStorage;
  try {
    const s = window.sessionStorage;
    s.setItem("__pr_probe", "1");
    s.removeItem("__pr_probe");
    ssBlocked = false;
    return s;
  } catch {
    ssBlocked = true;
    return null;
  }
}

export const safeStorage = {
  getItem(key: string): string | null {
    if (readCache.has(key)) return readCache.get(key) ?? null;
    const s = probeLS();
    if (!s) return mem.get(key) ?? null;
    try {
      const val = s.getItem(key);
      readCache.set(key, val);
      return val;
    } catch {
      return mem.get(key) ?? null;
    }
  },
  setItem(key: string, value: string): void {
    readCache.set(key, value);
    const s = probeLS();
    if (!s) {
      mem.set(key, value);
      return;
    }
    try {
      s.setItem(key, value);
    } catch {
      mem.set(key, value);
    }
  },
  removeItem(key: string): void {
    readCache.set(key, null);
    mem.delete(key);
    const s = probeLS();
    if (!s) return;
    try {
      s.removeItem(key);
    } catch {
      /* ignore */
    }
  },
  removeSession(key: string): void {
    const s = probeSS();
    if (!s) return;
    try {
      s.removeItem(key);
    } catch {
      /* ignore */
    }
  },
  setSession(key: string, value: string): boolean {
    const s = probeSS();
    if (!s) return false;
    try {
      s.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
  getSession(key: string): string | null {
    const s = probeSS();
    if (!s) return null;
    try {
      return s.getItem(key);
    } catch {
      return null;
    }
  },
};

/** Хранилище заблокировано браузером? (для понятного экрана вместо белого) */
export function isStorageBlocked(): boolean {
  return probeLS() === null;
}
