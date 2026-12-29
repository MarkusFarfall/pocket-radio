import type Hls from "hls.js";
import type { Station } from "../types";
import type { DelayHandle } from "../delayBuffer";
import type { PlayerDelay, PlayerSourceContext } from "./types";
import type { StreamCorsProbe } from "./corsProxy";
import type { HlsDvrController } from "./hlsDvr";
import { cachedBlobUrl } from "../offline";
import { parse7zTrackUrl, sevenZipCopyStreamUrl } from "../sevenZipUrl";
import { connectivity } from "../connectivity";
import { isLanUrl, mixedContentRisk } from "../templates";
import { RETRY_BACKOFF_MS } from "../net/backoff";
import { describeHlsDetails } from "../mediaErrorText";
import { shouldUseServerSkipAd, warmPrerollIfNeeded } from "./prerollGuard";

export function isHlsStream(st: Station): boolean {
  return st.kind === "hls" || /\.m3u8(\?|$)/i.test(st.url);
}

export function isInfiniteLiveRadio(
  st: Station,
  sourcePlaylistId: string | null,
  sourceContext: PlayerSourceContext | null
): boolean {
  return (
    st.kind !== "vod" &&
    !st.id.startsWith("pli:") &&
    sourcePlaylistId === null &&
    sourceContext?.kind !== "playlist" &&
    sourceContext?.kind !== "album"
  );
}

/** Приводит адрес потока к безопасному для браузера виду (Shoutcast `/;` и http→https upgrade). */
export function prepareStationUrl(st: Station, rawUrl: string): string {
  let url = rawUrl;
  if (st.kind === "shoutcast") {
    try {
      const u = new URL(url);
      if (u.pathname === "/" || u.pathname === "") {
        u.pathname = "/;";
        url = u.toString();
      }
    } catch {
      /* ignore */
    }
  }
  // http-поток на https-странице браузер блокирует (mixed content). Пробуем https;
  // если сервер его не поддерживает, сработает обычный путь ошибки.
  if ((st.kind === "hls" || st.kind === "http" || st.kind === "shoutcast") && mixedContentRisk(url)) {
    url = url.replace(/^http:\/\//i, "https://");
  }
  return url;
}

export interface StreamAttachEnv {
  cors: StreamCorsProbe;
  hlsDvr: HlsDvrController;
  getToken: () => number;
  isLive: () => boolean;
  isEqElement: (a: HTMLAudioElement) => boolean;
  isDataSaver: () => boolean;
  isTimeMachine: () => boolean;
  isEqEnabled: () => boolean;
  wasPlaying: () => boolean;
  playedDirectly: () => boolean;
  wantsPlayback: () => boolean;
  getSourcePlaylistId: () => string | null;
  getSourceContext: () => PlayerSourceContext | null;
  prepareEqGraph: (my: number) => Promise<boolean>;
  hasCorsAccess: (url: string, my: number) => Promise<boolean>;
  onFromCache: () => void;
  onMissingLocalFile: (st: Station, my: number) => void;
  onDelayState: (next: PlayerDelay | null) => void;
  onTimeMachineDisconnect: (st: Station, my: number) => void;
  onHlsEqFallback: (st: Station, my: number, position: number | undefined) => void;
  onHlsLiveError: (st: Station, my: number, details: string) => void;
  onHlsVodError: (details: string, msg: string, my: number) => void;
  onStartHlsDvr: () => void;
  onLogError: (message: string) => void;
}

/**
 * Управляет подключением и освобождением источника звука: офлайн-кэш blob, CDDA,
 * «Машина времени» (MediaSource), CORS-прокси, HLS.js и отложенная перемотка VOD.
 */
export class StreamSourceController {
  hls: Hls | null = null;
  blobUrl: string | null = null;
  delayHandle: DelayHandle | null = null;
  observedInfiniteDuration = false;
  vodHlsRetries = 0;

  private loadAbort: AbortController | null = null;
  private seekAbort: AbortController | null = null;
  private vodHlsRetryTimer: number | null = null;

  resetVodHlsRetries() {
    this.vodHlsRetries = 0;
  }

  /** Отсоединяет ресурсы текущей деки для передачи в CrossfadeController без их остановки. */
  detachForCrossfade(): { hls: Hls | null; delayHandle: DelayHandle | null; blobUrl: string | null } {
    const handed = { hls: this.hls, delayHandle: this.delayHandle, blobUrl: this.blobUrl };
    this.hls = null;
    this.delayHandle = null;
    this.blobUrl = null;
    this.loadAbort?.abort();
    this.loadAbort = null;
    this.seekAbort?.abort();
    this.seekAbort = null;
    return handed;
  }

  stopDelayEngine(onClear: () => void) {
    this.delayHandle?.stop();
    this.delayHandle = null;
    onClear();
  }

  /** Полностью освобождает текущий источник, отменяет загрузки/перемотку и сбрасывает элемент. */
  teardown(audio: HTMLAudioElement, stopDvrMonitor: () => void, clearDelayState: () => void) {
    if (this.vodHlsRetryTimer !== null) {
      clearTimeout(this.vodHlsRetryTimer);
      this.vodHlsRetryTimer = null;
    }
    this.observedInfiniteDuration = false;
    this.loadAbort?.abort();
    this.loadAbort = null;
    this.seekAbort?.abort();
    this.seekAbort = null;
    this.stopDelayEngine(() => {
      stopDvrMonitor();
      clearDelayState();
    });
    const hls = this.hls;
    this.hls = null;
    hls?.destroy();
    audio.removeAttribute("src");
    audio.load();
    if (this.blobUrl) {
      URL.revokeObjectURL(this.blobUrl);
      this.blobUrl = null;
    }
  }

  /**
   * Попытка вести поток через буфер «Машины времени» (MediaSource).
   * Работает на nativeAudio и eqAudio (blob: MediaSource — same-origin, без CORS-тейнтинга).
   */
  private async maybeAttachDelayed(a: HTMLAudioElement, st: Station, url: string, my: number, env: StreamAttachEnv): Promise<boolean> {
    if (env.playedDirectly() || !env.isTimeMachine() || env.isDataSaver()) return false;
    if (st.kind !== "http" && st.kind !== "icecast" && st.kind !== "shoutcast" && st.kind !== "lan") return false;

    const candidates: string[] = [];
    if (/^\/api\/stream\b/i.test(url) || isLanUrl(url)) {
      candidates.push(url);
    } else {
      let origin = "";
      try { origin = new URL(url, location.href).origin; } catch { /* ignore */ }
      const knownNoCors = env.cors.needsProxy(st.url) || env.cors.isOriginKnownNoCors(origin);
      // startDelayed сам пробует адреса по очереди. Не задерживаем прямой эфир проверкой прокси.
      if (!knownNoCors || env.cors.proxyAvailable === false) candidates.push(url);
      if (env.cors.proxyAvailable !== false) candidates.push(env.cors.proxyUrlFor(url, shouldUseServerSkipAd(url)));
    }

    const { startDelayed } = await import("../delayBuffer");
    if (my !== env.getToken()) return false;
    const controller = new AbortController();
    this.loadAbort = controller;
    const result = await startDelayed(a, candidates, {
      signal: controller.signal,
      onDisconnect: () => {
        if (my !== env.getToken() || !env.wantsPlayback() || !this.delayHandle) return;
        void connectivity.probe();
        env.onTimeMachineDisconnect(st, my);
      },
      onProgress: (p) => {
        if (my !== env.getToken()) return;
        env.onDelayState(p);
      },
    });
    if (this.loadAbort === controller) this.loadAbort = null;
    if (my !== env.getToken()) {
      if (result.ok) result.handle.stop();
      return false;
    }
    if (result.ok) {
      this.delayHandle = result.handle;
      return true;
    }
    return false;
  }

  async attach(a: HTMLAudioElement, st: Station, my: number, resumePosition: number | undefined, env: StreamAttachEnv): Promise<void> {
    if (env.isEqElement(a)) {
      if (!(await env.prepareEqGraph(my))) return;
    }
    let url = st.url;

    if (st.kind === "vod") {
      const blob = await cachedBlobUrl(st);
      if (my !== env.getToken()) {
        if (blob) URL.revokeObjectURL(blob);
        return;
      }
      if (blob) {
        this.blobUrl = blob;
        url = blob;
        env.onFromCache();
      } else if (/^https?:\/\/local\.pocket-radio\.invalid\//i.test(st.url)) {
        env.onMissingLocalFile(st, my);
        throw new DOMException("Missing local device file", "AbortError");
      } else if (st.url.includes("pocket-radio-cdda=")) {
        const { fetchCddaWav, parseCddaTrackUrl } = await import("../cdda");
        if (my !== env.getToken()) return;
        if (parseCddaTrackUrl(st.url)) {
          const controller = new AbortController();
          this.loadAbort = controller;
          try {
            const wav = await fetchCddaWav(st.url, controller.signal);
            if (my !== env.getToken()) return;
            this.blobUrl = URL.createObjectURL(wav);
            url = this.blobUrl;
          } finally {
            if (this.loadAbort === controller) this.loadAbort = null;
          }
        }
      } else {
        const szRef = parse7zTrackUrl(st.url);
        if (szRef && szRef.codec === "copy") {
          url = sevenZipCopyStreamUrl(szRef);
        }
      }
    }

    url = prepareStationUrl(st, url);
    const isHls = isHlsStream(st);

    // 1. Живой аудиопоток через «Машину времени» (MediaSource).
    const attachedViaTimeMachine = !isHls && (await this.maybeAttachDelayed(a, st, url, my, env));
    if (my !== env.getToken()) return;

    if (!attachedViaTimeMachine) {
      if (env.isEqElement(a)) {
        // MediaElementAudioSourceNode can silently output zero for a cross-origin source without CORS.
        const elementPlaysDirectly = st.kind !== "lan" && !isHls;
        if (elementPlaysDirectly && (env.cors.needsProxy(st.url) || !(await env.hasCorsAccess(url, my)))) {
          if (!env.isEqEnabled() && isInfiniteLiveRadio(st, env.getSourcePlaylistId(), env.getSourceContext())) {
            if (my !== env.getToken()) return;
            throw new Error("Live-поток без CORS воспроизводится напрямую через нативный элемент");
          }
          if (await env.cors.ensureProxyEndpoint()) {
            url = env.cors.proxyUrlFor(url, st.kind !== "vod" && shouldUseServerSkipAd(url));
            env.cors.markProxyNeeded(st.url);
          } else {
            if (my !== env.getToken()) return;
            throw new Error("Источник не разрешает безопасную обработку звука (CORS)");
          }
        }
        if (my !== env.getToken()) return;
      }

      if (isHls && !a.canPlayType("application/vnd.apple.mpegurl")) {
        const { default: HlsLib } = await import("hls.js/light");
        if (my !== env.getToken()) return;
        if (!HlsLib.isSupported()) throw new Error("HLS не поддерживается в этом браузере");
        const ds = env.isDataSaver();
        const hls = new HlsLib({
          startLevel: ds ? 0 : -1,
          capLevelToPlayerSize: true,
          maxBufferLength: ds ? 12 : 30,
          backBufferLength: ds ? 15 : 90,
          liveBackBufferLength: ds ? 15 : 90,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 8,
          fragLoadingMaxRetry: 6,
          fragLoadingRetryDelay: 700,
          manifestLoadingMaxRetry: 4,
          levelLoadingMaxRetry: 4,
          nudgeMaxRetry: 8,
          enableWorker: true,
        });
        if (ds) hls.autoLevelCapping = 0;
        this.hls = hls;
        hls.on(HlsLib.Events.ERROR, (_e, d) => {
          if (!d.fatal || my !== env.getToken() || this.hls !== hls) return;
          if (env.isEqElement(a)) {
            const position = !env.isLive() && Number.isFinite(a.currentTime) ? a.currentTime : st.resumePos;
            env.onHlsEqFallback(st, my, position);
            return;
          }
          if (env.isLive() && (d.type === HlsLib.ErrorTypes.NETWORK_ERROR || d.type === HlsLib.ErrorTypes.MEDIA_ERROR)) {
            env.onHlsLiveError(st, my, describeHlsDetails(d.details));
            return;
          }
          const hlsMaxRetries = env.wasPlaying()
            ? RETRY_BACKOFF_MS.length
            : env.getSourceContext()?.kind === "surprise"
              ? 0
              : 1;
          if (d.type === HlsLib.ErrorTypes.NETWORK_ERROR && this.vodHlsRetries < hlsMaxRetries) {
            this.vodHlsRetries++;
            env.onLogError(`HLS сеть: ${d.details}`);
            if (this.vodHlsRetryTimer !== null) clearTimeout(this.vodHlsRetryTimer);
            this.vodHlsRetryTimer = window.setTimeout(() => {
              this.vodHlsRetryTimer = null;
              if (my === env.getToken()) hls.startLoad();
            }, RETRY_BACKOFF_MS[this.vodHlsRetries - 1]);
          } else if (d.type === HlsLib.ErrorTypes.MEDIA_ERROR && this.vodHlsRetries < 3) {
            this.vodHlsRetries++;
            hls.recoverMediaError();
          } else {
            env.onHlsVodError(d.details, describeHlsDetails(d.details), my);
          }
        });
        hls.loadSource(url);
        hls.attachMedia(a);
        if (st.kind !== "vod" && !ds) env.onStartHlsDvr();
      } else {
        if (st.kind !== "vod") {
          await warmPrerollIfNeeded(url);
          if (my !== env.getToken()) return;
        }
        a.src = url;
        a.load();
      }
    }

    if (st.kind === "vod" && resumePosition && resumePosition > 3) {
      const pos = resumePosition;
      const seekCtrl = new AbortController();
      this.seekAbort = seekCtrl;
      a.addEventListener(
        "loadedmetadata",
        () => {
          if (my !== env.getToken()) return;
          a.currentTime = Math.min(pos, Math.max(0, (a.duration || pos) - 1));
        },
        { once: true, signal: seekCtrl.signal }
      );
    }
  }
}
