import type { Station } from "../types";
import type { PlayerSourceContext } from "./types";
import { mixedContentRisk } from "../templates";

/**
 * Отличает реальный конечный файл (VOD или mp3/flac в плейлисте/альбоме) от живой радиостанции.
 * На chunked HTTP-радиопотоках без Content-Length браузер при закрытии соединения сервером/прокси
 * выставляет конечный audio.duration = currentTime и шлёт ended — для радио это обрыв эфира, а не конец трека.
 */
export function isFiniteEndedTrack(opts: {
  isLive: boolean;
  station: Station | null;
  audio: HTMLAudioElement;
  hasDelay: boolean;
  hasHls: boolean;
  observedInfiniteDuration: boolean;
  sourcePlaylistId: string | null;
  sourceContext: PlayerSourceContext | null;
}): boolean {
  if (!opts.isLive) return true;
  const st = opts.station;
  if (!st || !opts.audio.ended || !Number.isFinite(opts.audio.duration) || opts.audio.duration <= 0) return false;
  if (opts.hasDelay || opts.hasHls || opts.observedInfiniteDuration || st.kind === "shoutcast" || st.kind === "hls") {
    return false;
  }
  return (
    st.id.startsWith("pli:") ||
    opts.sourcePlaylistId !== null ||
    opts.sourceContext?.kind === "playlist" ||
    opts.sourceContext?.kind === "album"
  );
}

export function describeMediaErrorCode(code: number | undefined, stationUrl: string): string {
  if (code === 2) return "Сетевая ошибка — поток недоступен";
  if (code === 3) return "Ошибка декодирования аудио";
  if (code === 4) {
    return mixedContentRisk(stationUrl)
      ? "Браузер блокирует http-поток на https-странице. Используйте https-адрес"
      : "Формат не поддерживается или адрес недоступен";
  }
  return "Не удалось воспроизвести поток";
}

/**
 * Хранит таймеры и счётчики повторов для плейлистов, CORS-прокси, автоперескока
 * и защиты от непроизвольной паузы браузером/ОС.
 */
export class PlaybackTimers {
  autoSkipTimer: number | null = null;
  skipStreak = 0;
  readonly failedIds = new Set<string>();

  playlistRetries = 0;
  playlistRetryTimer: number | null = null;
  playlistRetryToken: number | null = null;
  playlistRetryInProgressToken: number | null = null;

  /** Число авто-переподключений проксированного потока подряд (сбрасывается в onPlaying/new play). */
  eqProxyRetries = 0;
  eqProxyRetryTimer: number | null = null;

  involuntaryPauseTimer: number | null = null;
  involuntaryPauseCount = 0;
  involuntaryPauseWindowAt = 0;

  handledEndedToken: number | null = null;

  clearAutoSkip() {
    if (this.autoSkipTimer !== null) {
      window.clearTimeout(this.autoSkipTimer);
      this.autoSkipTimer = null;
    }
  }

  clearPlaylistRetry() {
    if (this.playlistRetryTimer !== null) {
      window.clearTimeout(this.playlistRetryTimer);
      this.playlistRetryTimer = null;
    }
    this.playlistRetryToken = null;
  }

  clearEqProxyRetry() {
    if (this.eqProxyRetryTimer !== null) {
      clearTimeout(this.eqProxyRetryTimer);
      this.eqProxyRetryTimer = null;
    }
  }

  clearInvoluntaryPause() {
    if (this.involuntaryPauseTimer !== null) {
      window.clearTimeout(this.involuntaryPauseTimer);
      this.involuntaryPauseTimer = null;
    }
  }

  clearAll() {
    this.clearAutoSkip();
    this.clearPlaylistRetry();
    this.clearEqProxyRetry();
    this.clearInvoluntaryPause();
  }

  resetSkipStreak() {
    this.skipStreak = 0;
    this.failedIds.clear();
  }

  /** Считает непроизвольные паузы в окне 20 с (лимит — 3 попытки автоподъёма). */
  canAutoResumePause(max = 3): boolean {
    const now = Date.now();
    if (now - this.involuntaryPauseWindowAt > 20_000) {
      this.involuntaryPauseCount = 0;
      this.involuntaryPauseWindowAt = now;
    }
    if (this.involuntaryPauseCount >= max) return false;
    this.involuntaryPauseCount++;
    return true;
  }
}
