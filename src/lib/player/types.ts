import type { FallbackInfo, Station } from "../types";
import type { EqualizerComparison, EqualizerSettings } from "../equalizer";

export type Status = "idle" | "loading" | "playing" | "paused" | "buffering" | "error";
export type EqualizerAvailability = "idle" | "checking" | "available" | "unavailable" | "unsupported";

export interface Meta {
  title?: string;
  artist?: string;
}

/** Volatile source-list context; unlike saved playlist ids, it is not persisted. */
export interface PlayerSourceContext {
  kind: "playlist" | "album" | "collection" | "surprise";
  title: string;
}

export interface TrackEntry {
  title: string;
  artist?: string;
  ts: number;
  stationId: string;
  stationName: string;
  logo?: string;
}

export interface PlayerState {
  station: Station | null;
  status: Status;
  error: string | null;
  volume: number;
  muted: boolean;
  isLive: boolean;
  meta: Meta | null;
  sleepAt: number | null;
  queue: string[];
  dataSaver: boolean;
  fromCache: boolean;
  rate: number;
  equalizer: EqualizerSettings;
  equalizerAvailability: EqualizerAvailability;
  equalizerBypass: boolean;
  equalizerComparison: EqualizerComparison;
  history: TrackEntry[];
  /** режим «нет интернета»: играет эмбиент или офлайн-станция вместо эфира */
  fallback: FallbackInfo | null;
  /** Целевая задержка эфира в секундах (0 — выключена). */
  delaySec: number;
  /** Включена ли «Машина времени» прямого эфира (кольцевой буфер перемотки до 90 с). */
  timeMachine: boolean;
  /** Аудит №76: «не переключать автоматически» — при сбое показывать ошибку, а не листать плейлист/подборку. */
  noAutoSkip: boolean;
  /** Длительность плавного кроссфейда при переключении станций и треков (0 — выкл). */
  crossfadeSec: number;
  /** Сохранённый плейлист, из которого запущен трек; используется для прямого перехода по id. */
  sourcePlaylistId: string | null;
  /** Контекст открытого списка/альбома до его сохранения; живёт только в текущей сессии. */
  sourceContext: PlayerSourceContext | null;
}

export interface TimeState {
  position: number;
  duration: number;
}

/** Прогресс буфера «Машины времени» / задержки; null — буфер не активен для текущего потока. */
export interface PlayerDelay {
  ahead: number;
  rewindable: number;
  windowSec: number;
  target: number;
  priming: boolean;
  atLiveEdge: boolean;
  /** слушатель сам отмотал эфир — только тогда показываем «Запись эфира · −N с» */
  detached?: boolean;
}

export function sameDelay(a: PlayerDelay | null, b: PlayerDelay | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Object.is(a.ahead, b.ahead) &&
    Object.is(a.rewindable, b.rewindable) &&
    Object.is(a.windowSec, b.windowSec) &&
    Object.is(a.target, b.target) &&
    Object.is(a.priming, b.priming) &&
    Object.is(a.atLiveEdge, b.atLiveEdge) &&
    Object.is(a.detached, b.detached)
  );
}
