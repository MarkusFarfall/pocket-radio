import type { PlayerSourceContext } from "./player/types";

export type StreamKind = "http" | "icecast" | "shoutcast" | "hls" | "lan" | "vod";

export interface Health {
  ok: boolean;
  ts: number;
  ms?: number;
  msg?: string;
}

export interface Station {
  id: string;
  /** Сохраняет идентичность станции, если устройства сопоставили её по URL, но используют разные id. */
  syncId?: string;
  name: string;
  url: string;
  kind: StreamKind;
  genre: string;
  mood: string;
  city: string;
  /** ISO 3166-1 alpha-2 — заполняет пользователь, уходит в открытый каталог. */
  country?: string;
  tags: string[];
  icon: string;
  note: string;
  bitrate: number; // kbps, для оценки трафика
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
  lastPlayedAt?: number;
  plays: number;
  totalSeconds: number;
  resumePos?: number; // секунды, для VOD/подкастов
  /** Время изменения позиции воспроизведения, отдельно от метаданных станции. */
  resumeUpdatedAt?: number;
  demo?: boolean;
  health?: Health;
  /** https-адрес логотипа станции (необязателен) */
  logo?: string;
  /** Сайт станции: по нему подбирается иконка, если логотипа нет (stationLogoFallback). */
  homepage?: string;
  /** Папки каталога, в которых лежит станция (реестр — settings-ключ stationFolders). */
  groupIds?: string[];
}

/** Папка внутри Каталога: пользовательская группировка станций (не плейлист). */
export interface StationFolder {
  id: string;
  name: string;
  createdAt: number;
}

export interface Session {
  id?: number;
  /** стабильный идентификатор между снимками и устройствами; старые бэкапы могут его не содержать */
  syncId?: string;
  stationId: string;
  genre: string;
  mood: string;
  kind: StreamKind;
  startedAt: number;
  endedAt: number;
  seconds: number;
  /** Снимок данных на момент прослушивания: нужен, даже если станцию/трек потом удалили. */
  stationName?: string;
  stationLogo?: string;
  city?: string;
  bitrate?: number;
  /** не расходовало интернет: кэш, файл с устройства или локальная сеть */
  offline?: boolean;
}

export interface PlayEvent {
  id?: number;
  stationId: string;
  type: "error" | "buffer";
  ts: number;
  ms?: number;
  message?: string;
  stationName?: string;
}

export interface OfflineItem {
  stationId: string;
  size: number;
  ts: number;
}

export interface SavedTrack {
  id?: number;
  title: string;
  artist?: string;
  station: string;
  stationId: string;
  /** Снимок обложки источника на момент сохранения. */
  logo?: string;
  ts: number;
  /** Прямой адрес аудио (Archive.org и т.п.) — трек можно послушать из вкладки «Треки». */
  url?: string;
  /** Откуда трек: пойман в эфире радио или найден на Archive.org. */
  source?: "radio" | "archive";
  /** Альбом/сборник, если трек добавлен из архива. */
  album?: string;
}

/** Режим «нет интернета»: вместо эфира играет эмбиент или офлайн-станция. */
export interface FallbackInfo {
  kind: "ambient" | "library";
  scene?: string;
  title: string;
  /** станция, к которой вернёмся, когда связь появится */
  original: Station | null;
  /** исходная очередь, плейлист и контекст на момент входа в fallback */
  originalQueue?: string[];
  originalPlaylistId?: string | null;
  originalContext?: PlayerSourceContext | null;
  /** true — ожидается выбор офлайн-плейлиста в диалоге обрыва */
  pendingChoice?: boolean;
  since: number;
  /** запущено вручную (не из-за обрыва) */
  manual: boolean;
}

/** Один трек плейлиста: серия подкаста, песня, файл с устройства или обычная станция. */
export interface PlaylistItem {
  id: string;
  title: string;
  /** исполнитель, название подкаста или жанр/город станции */
  subtitle?: string;
  /** Альбом из метаданных локального файла. */
  album?: string;
  url: string;
  kind: StreamKind;
  logo?: string;
  genre?: string;
  /** длительность в секундах */
  duration?: number;
  /** размер файла в байтах (если источник его сообщил) */
  size?: number;
  note?: string;
  /** файл с устройства: лежит только во встроенном офлайн-хранилище */
  local?: boolean;
  date?: string;
  addedAt: number;
}

export type PodcastAutoDownloadMode = "off" | "latest-1" | "latest-3";

/** Подписка на подкаст: плейлист, который умеет подтягивать новые серии. */
export interface PlaylistFollow {
  showId: number;
  country: string;
  name: string;
  artist: string;
  art: string;
  genre: string;
  checkedAt: number;
  /** Автоматически проверять и добавлять новые серии в список (без обязательного скачивания MP3). */
  autoCheck?: boolean;
  /** Режим фонового скачивания новых серий (по умолчанию "off" — только поток/метаданные). */
  autoDownload?: PodcastAutoDownloadMode;
  /** ID новых непросмотренных серий подписки для индикации свежих выпусков. */
  unseenIds?: string[];
}

export interface Playlist {
  id: string;
  name: string;
  desc: string;
  /** URL или встроенная data:image-обложка */
  cover?: string;
  items: PlaylistItem[];
  follow?: PlaylistFollow;
  createdAt: number;
  updatedAt: number;
}

export interface Draft {
  id?: string;
  name?: string;
  url?: string;
  kind?: StreamKind;
  genre?: string;
  mood?: string;
  city?: string;
  /** Код страны потока ISO 3166-1 alpha-2 («RU») — уходит в открытый каталог при добавлении. */
  country?: string;
  tags?: string[];
  icon?: string;
  note?: string;
  bitrate?: number;
  logo?: string;
  /** Сайт станции — источник иконки, если логотипа нет. */
  homepage?: string;
  /** Папки каталога (членство переносится синхронизацией и JSON-копией). */
  groupIds?: string[];
}
