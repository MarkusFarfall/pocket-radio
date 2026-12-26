export interface CorsProbeOptions {
  eqEnabled: boolean;
  isOnline: () => boolean;
  isCurrent: () => boolean;
}

/**
 * Кэш проверки CORS по origin, обнаружение прокси-эндпоинта /api/stream
 * и одноразовые уведомления о недоступности Web Audio обработки для потока.
 */
export class StreamCorsProbe {
  private unavailableNotified = new Set<string>();
  private proxyNeeded = new Set<string>();
  private originCache = new Map<string, boolean>();
  private proxyEndpointOk: boolean | null = null;

  get proxyAvailable(): boolean | null {
    return this.proxyEndpointOk;
  }

  proxyUrlFor(url: string): string {
    return `/api/stream?u=${encodeURIComponent(url)}`;
  }

  needsProxy(url: string): boolean {
    return this.proxyNeeded.has(url);
  }

  markProxyNeeded(url: string): void {
    this.proxyNeeded.add(url);
  }

  isOriginKnownNoCors(origin: string): boolean {
    return origin ? this.originCache.get(origin) === false : false;
  }

  clearOriginCache(): void {
    this.originCache.clear();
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

  /** Проверяет, разрешает ли источник CORS для безопасной обработки в Web Audio. */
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
    if (cached !== undefined) return cached;
    const controller = new AbortController();
    const probeMs = opts.eqEnabled ? 2_200 : 750;
    const timeout = window.setTimeout(() => controller.abort(), probeMs);
    try {
      const response = await fetch(url, { method: "GET", mode: "cors", cache: "no-store", signal: controller.signal });
      void response.body?.cancel().catch(() => undefined);
      if (!opts.isCurrent()) return false;
      const allowed = response.ok;
      this.originCache.set(origin, allowed);
      return allowed;
    } catch {
      if (opts.isCurrent() && opts.isOnline() && !controller.signal.aborted) {
        this.originCache.set(origin, false);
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
