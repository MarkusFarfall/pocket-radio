/**
 * Безопасная обёртка над localStorage/sessionStorage (аудит №39):
 * в режиме «браузер запретил хранилище» (жёсткие приватные режимы, корпоративные политики)
 * любое обращение бросает SecurityError — раньше это роняло приложение на импорте белым экраном.
 * Теперь: чтение/запись не бросают, при блокировке работает fallback в память процесса,
 * а флаг isStorageBlocked() позволяет показать понятный экран (ErrorBoundary).
 */
const mem = new Map<string, string>();
let blocked: boolean | null = null;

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
  try {
    const s = window.sessionStorage;
    s.setItem("__pr_probe", "1");
    s.removeItem("__pr_probe");
    return s;
  } catch {
    return null;
  }
}

export const safeStorage = {
  getItem(key: string): string | null {
    const s = probeLS();
    if (!s) return mem.get(key) ?? null;
    try {
      return s.getItem(key);
    } catch {
      return mem.get(key) ?? null;
    }
  },
  setItem(key: string, value: string): void {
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
    const s = probeLS();
    mem.delete(key);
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
