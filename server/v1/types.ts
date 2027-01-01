/**
 * Контракты публичного API /api/v1. Ядро (server/v1) не знает, где запущено:
 * всё платформенное (SSRF-guard, ICY-проба, edge-кэш) приходит через Platform.
 */

export interface SafeFetchOptions {
  headers?: Record<string, string>;
  timeoutMs: number;
}

export interface NowPlayingMeta {
  title: string;
  artist?: string;
}

export interface Platform {
  env: Record<string, string | undefined>;
  /** Запрос к недоверенному адресу (URL пользователя): SSRF-защита на каждом редиректе. */
  safeFetch(url: URL, options: SafeFetchOptions): Promise<Response>;
  /** Бросает ошибку, если адрес ведёт во внутреннюю сеть. */
  assertPublicUrl(url: URL): Promise<void>;
  nowPlaying(url: URL): Promise<NowPlayingMeta | null>;
  /** Edge-кэш каталога (есть только на Cloudflare). */
  edgeCache?: {
    get(key: string): Promise<string | null>;
    put(key: string, body: string, ttlSeconds: number): Promise<void>;
  };
}

export interface Context {
  platform: Platform;
  /** Публичный origin деплоя: из него строятся proxy_url. */
  base: string;
  request: Request;
  url: URL;
  clientIp: string;
}

export interface Playback {
  stream_url: string | null;
  proxy_url: string | null;
  playable: boolean;
  format: string;
}

export interface StationDto extends Playback {
  id: string;
  sync_id: string | null;
  name: string;
  url: string;
  hls_url?: string;
  kind: string;
  genre: string;
  mood: string;
  city: string;
  country: string;
  tags: string[];
  logo: string | null;
  homepage: string | null;
  bitrate: number;
  favorite: boolean;
  created_at: string | null;
  updated_at: string | null;
  last_played_at: string | null;
  plays: number;
  group_ids: string[];
}

export interface PlaylistItemDto extends Playback {
  index: number;
  id: string;
  title: string;
  subtitle: string;
  album: string | null;
  url: string;
  kind: string;
  logo: string | null;
  genre: string;
  duration_s: number | null;
  source: string;
}

export interface PlaylistSummaryDto {
  id: string;
  name: string;
  cover: string | null;
  items_count: number;
  updated_at: string | null;
}

export interface PlaylistDto {
  id: string;
  name: string;
  cover: string | null;
  updated_at: string | null;
  items: PlaylistItemDto[];
}

export interface FolderDto {
  id: string;
  name: string;
  created_at: string | null;
}

export interface SavedTrackDto extends Playback {
  id: string;
  title: string;
  artist: string | null;
  album: string | null;
  station: string | null;
  station_id: string | null;
  url: string | null;
  logo: string | null;
  source: string;
  saved_at: string | null;
  updated_at: string | null;
}

export type MusicSource = "archive" | "audius" | "openverse" | "wikimedia";

export interface MusicTrackDto extends Playback {
  id: string;
  source: MusicSource;
  title: string;
  artist: string;
  album: string | null;
  year: string | null;
  duration_s: number | null;
  thumbnail: string | null;
  page_url: string;
  bitrate: number | null;
  size_bytes: number | null;
}
