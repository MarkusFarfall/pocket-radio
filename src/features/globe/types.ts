/**
 * «Глобус эфира» — публичные типы модуля.
 *
 * Модуль намеренно изолирован: он ничего не знает про плеер, БД и тему Pocket Radio.
 * Всё взаимодействие с приложением идёт через `GlobeHostAdapter` (см. README.md).
 */

export type GenreKey = "jazz" | "electronic" | "rock" | "folk" | "classical" | "talk";

export interface GlobeStation {
  /** Стабильный id = URL потока (одинаков в снимке и в ответе Radio Browser). */
  id: string;
  /** stationuuid из Radio Browser, если известен (для счётчика кликов и т.п.). */
  uuid?: string;
  name: string;
  /** Только HTTPS-поток (url_resolved). */
  url: string;
  codec?: string;
  bitrate?: number;
  votes?: number;
  clicks?: number;
  tags?: string;
  favicon?: string;
  homepage?: string;
  /** Битовая маска жанров (бит i = GENRES[i]). */
  mask: number;
  /** Скор «живости»: популярность + битрейт + свежесть проверки. */
  score: number;
  /** Идентификатор хаба (geonameId города), к которому привязана станция. */
  hubId?: number;
}

export interface Hub {
  /** Индекс в массиве HubIndex.hubs (он же индекс инстанса на GPU). */
  idx: number;
  /** GeoNames ID — стабильный между сборками снимка. */
  id: number;
  lat: number;
  lon: number;
  nameEn: string;
  nameRu: string;
  /** Отображаемое имя: русское, если есть. */
  name: string;
  cc: string;
  tz: string;
  tzIdx: number;
  count: number;
  pop: number;
  /** Количество станций по жанрам (порядок как в GENRES). */
  genres: number[];
  /** Топ-3 быстрых HTTPS-потока для мгновенного старта. */
  stations: GlobeStation[];
  /** Единичный вектор в системе глобуса. */
  x: number;
  y: number;
  z: number;
}

export interface NowPlaying {
  station: GlobeStation;
  hubId?: number;
  city?: string;
}

export type PlayerStatus = "idle" | "buffering" | "playing" | "paused" | "error";

export interface PlayOrigin {
  hubId: number;
  city: string;
  country: string;
  countryCode: string;
}

/**
 * Контракт с хост-приложением (Pocket Radio).
 * Всю «звуковую» часть — кроссфейд, HLS, эквалайзер, Media Session — реализует плеер хоста.
 */
export interface GlobeHostAdapter {
  /** Запустить станцию. Плеер хоста сам делает плавный кроссфейд. */
  play(station: GlobeStation, origin: PlayOrigin): void;
  togglePlay(): void;
  nowPlaying: NowPlaying | null;
  status: PlayerStatus;
  /** Сохранена ли станция в «Каталоге». */
  isSaved(stationId: string): boolean;
  toggleSave(station: GlobeStation, origin: PlayOrigin): void;
  /** Города, из которых пользователь сохранил станции (золотой маркер). */
  savedHubIds: ReadonlySet<number>;
  /** Города, которые слушали на этой неделе (мягкий акцентный маркер). Связка со Stats. */
  weekHubIds: ReadonlySet<number>;
  /** Опционально: «Распознать трек». */
  onRecognize?(): void;
  /** Опционально: уровень сигнала 0..1 из AnalyserNode — пульс «под бит». Иначе — симуляция. */
  getLevel?(): number;
}

export type Direction = "left" | "right" | "up" | "down";
