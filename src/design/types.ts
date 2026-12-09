import type { Status as EnginePlayStatus } from "../lib/player";
import type { FallbackInfo as EngineFallbackInfo } from "../lib/types";

export type {
  Draft,
  Health as HealthInfo,
  OfflineItem,
  PlayEvent,
  Playlist,
  PlaylistFollow,
  PlaylistItem,
  PodcastAutoDownloadMode,
  SavedTrack,
  Session,
  Station,
  StreamKind,
} from "../lib/types";
export type { AuthUser, KnownAccount, ResetInput } from "../lib/auth/types";

export type PlayStatus = "idle" | "loading" | "playing" | "paused" | "error";

export function toPlayStatus(s: EnginePlayStatus): PlayStatus {
  return s === "buffering" ? "loading" : s;
}

export interface NowTrack {
  title: string;
  artist?: string;
  raw?: string;
  ts: number;
}

export interface FallbackInfo extends EngineFallbackInfo {
  originalName?: string;
}
