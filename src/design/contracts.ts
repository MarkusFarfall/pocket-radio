/**
 * КОНТРАКТЫ между дизайном и логикой.
 * Дизайн-компоненты ничего не знают про Dexie, player.ts, Supabase и т.д. — они получают данные и колбэки через эти типы.
 * При переносе в старый проект достаточно реализовать эти интерфейсы через реальные хуки (см. README.md → «Адаптеры»).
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
/** Подмножество `PlayerState` из `lib/player.ts` + позиция/длительность из `TimeState`. */
export type PlayStatus = "idle" | "loading" | "playing" | "paused" | "error";

export interface PlayerSnapshot {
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
  /** Активный живой буфер задержки эфира (MSE), если включён и поддержан потоком */
  delay?: { ahead: number; target: number; priming: boolean } | null;
}

export interface PlayerActions {
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seekBy: (sec: number) => void;
  seekTo: (sec: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  /** minutes = null — выключить таймер сна */
  setSleep: (minutes: number | null) => void;
  toggleFavorite: () => void;
  retry: () => void;
}
