import { safeStorage } from "../safeStorage";

export interface CorsProbeOptions {
  eqEnabled: boolean;
  isOnline: () => boolean;
  isCurrent: () => boolean;
}

const CORS_CACHE_KEY = "pr.corsOriginCache.v1";
const CORS_CACHE_LIMIT = 200;
const CORS_CACHE_TTL_MS = 24 * 60 * 60_000;

type OriginCacheEntry = { ok: boolean; at: number };

function loadOriginCache(): Map<string, OriginCacheEntry> {
  const map = new Map<string, OriginCacheEntry>();
  try {
    const raw = safeStorage.getItem(CORS_CACHE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return map;
    const now = Date.now();
    for (const row of parsed) {
      if (!Array.isArray(row) || typeof row[0] !== "string" || typeof row[2] !== "number") continue;
      if (now - row[2] > CORS_CACHE_TTL_MS) continue;
      map.set(row[0], { ok: row[1] === 1, at: row[2] });
      if (map.size >= CORS_CACHE_LIMIT) break;
    }
  } catch {
    /* ignore */
  }
  return map;
}

/**
 * Кэш проверки CORS по origin (персистентный в safeStorage с TTL 24 ч),
 * обнаружение прокси-эндпоинта /api/stream и одноразовые уведомления о недоступности Web Audio.
 */
export class StreamCorsProbe {
  private unavailableNotified = new Set<string>();
  private proxyNeeded = new Set<string>();
  private originCache = loadOriginCache();
  private proxyEndpointOk: boolean | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  private schedulePersist(): void {
    if (this.persistTimer !== null) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      try {
        const compact: [string, 0 | 1, number][] = [];
        for (const [origin, entry] of this.originCache.entries()) {
          compact.push([origin, entry.ok ? 1 : 0, entry.at]);
        }
        safeStorage.setItem(CORS_CACHE_KEY, JSON.stringify(compact));
      } catch {
        /* ignore quota */
      }
    }, 600);
  }

  private setOriginResult(origin: string, ok: boolean): void {
    if (!origin) return;
    if (this.originCache.has(origin)) this.originCache.delete(origin);
    else if (this.originCache.size >= CORS_CACHE_LIMIT) {
      const oldest = this.originCache.keys().next().value;
      if (oldest !== undefined) this.originCache.delete(oldest);
    }
    this.originCache.set(origin, { ok, at: Date.now() });
    this.schedulePersist();
  }

  get proxyAvailable(): boolean | null {
    return this.proxyEndpointOk;
  }

  proxyUrlFor(url: string, skipAd = false): string {
    return `/api/stream?u=${encodeURIComponent(url)}${skipAd ? "&skipAd=1" : ""}`;
  }

  needsProxy(url: string): boolean {
    return this.proxyNeeded.has(url);
  }

  markProxyNeeded(url: string): void {
    this.proxyNeeded.add(url);
  }

  originOf(url: string): string {
    if (!url || /^(?:blob:|data:)/i.test(url)) return "";
    try {
      return new URL(url, location.href).origin;
    } catch {
      return "";
    }
  }

  isOriginKnownNoCors(origin: string): boolean {
    if (!origin) return false;
    const hit = this.originCache.get(origin);
    if (!hit) return false;
    if (Date.now() - hit.at > CORS_CACHE_TTL_MS) {
      this.originCache.delete(origin);
      return false;
    }
    return !hit.ok;
  }

  markOriginNoCors(url: string): void {
    const origin = this.originOf(url);
    if (origin && origin !== location.origin) this.setOriginResult(origin, false);
  }

  clearOriginCache(): void {
    this.originCache.clear();
    safeStorage.removeItem(CORS_CACHE_KEY);
  }

  /** Доступен ли прокси-эндпоинт (на Vercel — функция; на статическом хостинге — 404). */
  async ensureProxyEndpoint(): Promise<boolean> {
    if (this.proxyEndpointOk !== null) return this.proxyEndpointOk;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1500);
    try {
      const response = await fetch("/api/stream?u=probe", { cache: "no-store", signal: controller.signal });
      void response.body?.cancel().catch(() => undefined);
      // 400 валидации = эндпоинт жив; 404/501 = хостинг без серверных функций.
      this.proxyEndpointOk = response.status !== 404 && response.status !== 501;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
    return this.proxyEndpointOk;
  }

  /** Проверяет, разрешает ли источник CORS для безопасной обработки в Web Audio (сначала лёгкий HEAD). */
  async hasCorsAccess(url: string, opts: CorsProbeOptions): Promise<boolean> {
    if (/^(?:blob:|data:)/i.test(url)) return true;
    let origin = "";
    try {
      const parsed = new URL(url, location.href);
      origin = parsed.origin;
      if (origin === location.origin) return true;
      if (/(?:^|\.)archive\.org$/i.test(parsed.hostname)) return true;
    } catch {
      return false;
    }
    const cached = this.originCache.get(origin);
    if (cached && Date.now() - cached.at <= CORS_CACHE_TTL_MS) return cached.ok;

    const controller = new AbortController();
    const probeMs = opts.eqEnabled ? 1_600 : 700;
    const timeout = window.setTimeout(() => controller.abort(), probeMs);
    try {
      // Сначала лёгкий HEAD — не занимает аудио-слот на Icecast/Shoutcast-серверах.
      let response = await fetch(url, { method: "HEAD", mode: "cors", cache: "no-store", signal: controller.signal });
      if (response.status === 405 || response.status === 501) {
        response = await fetch(url, { method: "GET", mode: "cors", cache: "no-store", signal: controller.signal });
        void response.body?.cancel().catch(() => undefined);
      }
      if (!opts.isCurrent()) return false;
      const allowed = response.ok;
      this.setOriginResult(origin, allowed);
      return allowed;
    } catch {
      if (opts.isCurrent() && opts.isOnline() && !controller.signal.aborted) {
        this.setOriginResult(origin, false);
      }
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Одноразовый честный сигнал, когда EQ-элемент реально не смог (CORS/сеть/worklet). */
  notifyUnavailable(url: string, eqEnabled: boolean, notify: (msg: string) => void): void {
    if (!eqEnabled) return;
    if (!this.unavailableNotified.has(url)) {
      this.unavailableNotified.add(url);
      notify("Эквалайзер не смог обработать этот поток — воспроизведение продолжается без изменений.");
    }
  }
}
