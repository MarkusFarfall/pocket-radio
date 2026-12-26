/**
 * КОНТРАКТЫ между общим каркасом интерфейса (AppShell / MiniPlayer / Stage / базовые ViewProps)
 * и состоянием плеера в `App.tsx`.
 * Примечание: часть экранов в `src/design/views/` и `src/design/player/` напрямую использует
 * синглтоны и утилиты из `src/lib/` (player, db, playlists и т.д.).
 */
import type { Station } from "./types";
import type { Tab } from "./nav";

export type { Tab };

/* ------------------------------- Страницы ------------------------------- */
/** Совпадает с ViewProps старого проекта (`views/shared.ts`). */
export interface ViewProps {
  stations: Station[];
  online: boolean;
  /** id станций, доступных офлайн */
  cachedIds: Set<string>;
  /** воспроизвести станцию; queue — id станций для «следующая/предыдущая» */
  onPlay: (s: Station, queue: string[]) => void;
  /** меню «⋯» у станции */
  onMore: (s: Station) => void;
  onAdd: () => void;
  onScan: () => void;
  /** «Быстрый старт» — открыть готовые паки */
  onDemo: () => void;
  go: (tab: Tab) => void;
  /** НОВОЕ: id станции в плеере и играет ли она — нужны для подсветки карточек (раньше брались из usePlayer внутри карточек) */
  nowId?: string | null;
  nowPlaying?: boolean;
  /** НОВОЕ: быстрое переключение избранного (раньше — setFavorite из db.ts) */
  onFav?: (s: Station) => void;
}

/* -------------------------------- Плеер -------------------------------- */
/** Подмножество `PlayerState` из `lib/player.ts` + позиция/длительность из `TimeState`.
 *  Статус движка `"buffering"` отображается в `"loading"` через `toPlayStatus()`. */
export type PlayStatus = "idle" | "loading" | "playing" | "paused" | "error";

export interface PlayerSnapshot {
  /** Аудит №76: «не переключать автоматически» при сбоях. */
  noAutoSkip: boolean;
  /** Аудит №102: сообщение о причине сбоя (показывается в карточке ошибки). */
  error: string | null;
  station: Station | null;
  status: PlayStatus;
  /** Текущий трек из ICY-метаданных (если есть) */
  meta: { title?: string; artist?: string } | null;
  volume: number; // 0..1
  muted: boolean;
  isLive: boolean;
  /** секунды; для live = 0 */
  position: number;
  duration: number;
  sleepAt: number | null;
  /** что играет дальше */
  queue: Station[];
  /** последние треки эфира */
  history: { title: string; artist?: string; ts: number }[];
  fromCache: boolean;
  /** станции нет в каталоге пользователя (предпросмотр из «Обзора») */
  preview: boolean;
  /** откуда запущено: «Каталог», «Плейлист «Дорога»» … */
  sourceLabel?: string;
  equalizerOn: boolean;
  /** Текущая скорость воспроизведения выпусков/подкастов (0.75..2.0) */
  rate: number;
  /** Длительность плавного кроссфейда при переключении станций/треков (0 = выкл) */
  crossfadeSec: number;
  /** Включён ли буфер «Машины времени» прямого эфира */
  timeMachineOn: boolean;
  /** Активное окно «Машины времени» эфира (MSE или HLS DVR), если поддержано потоком */
  delay?: {
    ahead: number;
    rewindable: number;
    windowSec: number;
    /** отставание от края эфира в секундах (0 — прямо в эфире) */
    behind: number;
    atLiveEdge: boolean;
    /** слушатель сам отмотал эфир — только тогда показываем «Запись эфира · −N с» */
    detached?: boolean;
  } | null;
}

export interface PlayerActions {
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seekBy: (sec: number) => void;
  seekTo: (sec: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  setRate: (rate: number) => void;
  jumpToLive: () => void;
  seekBehindLive: (behindSec: number) => void;
  /** minutes = null — выключить таймер сна */
  setSleep: (minutes: number | null) => void;
  toggleFavorite: () => void;
  retry: () => void;
  /** Закрыть плеер: полностью остановить станцию/трек (остров исчезает). */
  close: () => void;
}
