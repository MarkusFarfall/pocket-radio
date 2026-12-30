import type Hls from "hls.js";
import type { PlayerDelay } from "./types";

/** Допуск «слушатель на краю эфира» для HLS DVR (сек). */
export const HLS_EDGE_SLACK = 2.5;

/**
 * Контроллер окна перемотки (DVR) для живых HLS-потоков.
 */
export class HlsDvrController {
  private timer: number | null = null;
  private detachedFromLive = false;

  reset(): void {
    this.detachedFromLive = false;
    this.stopMonitor();
  }

  /** Отставание позиции HLS от живого края (по подсказке hls.js liveSyncPosition). */
  behind(hls: Hls | null, audio: HTMLAudioElement, pos: number): number {
    const b = audio.buffered;
    const start = b.length ? b.start(0) : 0;
    const end = b.length ? b.end(b.length - 1) : pos;
    const syncPos = hls?.liveSyncPosition;
    const edge = syncPos && syncPos > start + 0.12 ? syncPos : Math.max(start, end - 0.5);
    return Math.max(0, edge - pos);
  }

  seekBy(hls: Hls, audio: HTMLAudioElement, delta: number): boolean {
    if (!audio.buffered.length) return false;
    const start = audio.buffered.start(0);
    const end = audio.buffered.end(audio.buffered.length - 1);
    if (end <= start + 0.5) return false;
    const next = Math.min(end - 0.35, Math.max(start + 0.12, audio.currentTime + delta));
    try {
      audio.currentTime = next;
      this.detachedFromLive = this.behind(hls, audio, next) > HLS_EDGE_SLACK;
      return true;
    } catch {
      return false;
    }
  }

  seekBehindLive(hls: Hls, audio: HTMLAudioElement, behindSec: number): boolean {
    if (!audio.buffered.length) return false;
    const start = audio.buffered.start(0);
    const end = audio.buffered.end(audio.buffered.length - 1);
    if (end <= start + 0.5) return false;
    const syncPos = hls.liveSyncPosition;
    const edge = syncPos && syncPos > start + 0.12 ? syncPos : Math.max(start, end - 0.5);
    const maxPos = Math.max(start + 0.12, Math.min(end - 0.3, edge));
    const desired = behindSec <= 0 ? maxPos : edge - behindSec;
    const clamped = Math.min(maxPos, Math.max(start + 0.12, desired));
    try {
      audio.currentTime = clamped;
      this.detachedFromLive = this.behind(hls, audio, clamped) > HLS_EDGE_SLACK;
      return true;
    } catch {
      return false;
    }
  }

  jumpToLive(hls: Hls, audio: HTMLAudioElement): boolean {
    if (!audio.buffered.length) return false;
    const start = audio.buffered.start(0);
    const end = audio.buffered.end(audio.buffered.length - 1);
    const syncPos = hls.liveSyncPosition;
    const targetPos = syncPos && syncPos > start ? syncPos : Math.max(start + 0.1, end - 0.4);
    try {
      audio.currentTime = targetPos;
      this.detachedFromLive = false;
      return true;
    } catch {
      return false;
    }
  }

  computeSnapshot(hls: Hls, audio: HTMLAudioElement): PlayerDelay | null {
    if (!audio.buffered.length) return null;
    const start = audio.buffered.start(0);
    const end = audio.buffered.end(audio.buffered.length - 1);
    const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : end;
    const ahead = Math.max(0, end - cur);
    const rewindable = Math.max(0, cur - start);
    const windowSec = Math.max(0, end - start);
    const behind = this.behind(hls, audio, cur);
    const atLiveEdge = !this.detachedFromLive && behind <= HLS_EDGE_SLACK && !audio.paused;
    // P3: 0.1 с — как в delayBuffer.emitSnapshot; стор не уведомляет, пока значения не изменились.
    const r1 = (v: number) => Math.round(v * 10) / 10;
    return {
      ahead: r1(ahead),
      rewindable: r1(rewindable),
      windowSec: r1(windowSec),
      behind: r1(behind),
      atLiveEdge,
      detached: this.detachedFromLive,
    };
  }

  startMonitor(shouldContinue: () => boolean, onTick: () => void): void {
    this.stopMonitor();
    if (document.hidden) return;
    this.timer = window.setInterval(() => {
      if (!shouldContinue()) {
        this.stopMonitor();
        return;
      }
      // P3: на скрытой вкладке окно DVR никому не видно — не тикаем; догоним при возврате (onVisibilityChange).
      if (document.hidden) return;
      onTick();
    }, 1000);
  }

  stopMonitor(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }
}
