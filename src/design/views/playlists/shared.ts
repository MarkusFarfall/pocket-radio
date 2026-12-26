import type { ViewProps } from "../../contracts";
import type { OfflineItem, Playlist, PlaylistItem } from "../../types";
import { safeStorage } from "../../../lib/safeStorage";

export type TracksViewMode = "comfortable" | "compact";
export const TRACKS_VIEW_KEY = "pr.playlistTracksView";
export const PLAYLISTS_SECTION_KEY = "pr.playlistsSection";
export const PLAYLISTS_SORT_KEY = "pr.playlistsSort";
export const PLAYLISTS_TYPE_KEY = "pr.playlistsType";
export const PLAYLISTS_READINESS_KEY = "pr.playlistsReadiness";
export const PLAYLISTS_LENGTH_KEY = "pr.playlistsLength";

export const readSaved = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  try {
    const v = safeStorage.getItem(key) as T | null;
    if (v && allowed.includes(v)) return v;
  } catch {
    /* ignore */
  }
  return fallback;
};

export interface PlaylistDetailPref {
  sort?: string;
  filter?: string;
}

const DETAIL_PREFS_KEY = "pr.playlistDetailPrefs";
const DETAIL_PREFS_LIMIT = 50;

function readAllDetailPrefs(): Record<string, PlaylistDetailPref> {
  try {
    const raw = safeStorage.getItem(DETAIL_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, PlaylistDetailPref>)
      : {};
  } catch {
    return {};
  }
}

export function readPlaylistPref(id: string): PlaylistDetailPref {
  return readAllDetailPrefs()[id] ?? {};
}

export function savePlaylistPref(id: string, patch: PlaylistDetailPref): void {
  try {
    const all = readAllDetailPrefs();
    all[id] = { ...(all[id] ?? {}), ...patch };
    const keys = Object.keys(all);
    if (keys.length > DETAIL_PREFS_LIMIT) {
      for (const oldKey of keys.slice(0, keys.length - DETAIL_PREFS_LIMIT)) delete all[oldKey];
    }
    safeStorage.setItem(DETAIL_PREFS_KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
}

const playlistScrollMemory = new Map<string, number>();

export function getPlaylistScroll(id: string): number {
  return playlistScrollMemory.get(id) ?? 0;
}

export function setPlaylistScroll(id: string, top: number): void {
  if (top <= 0) playlistScrollMemory.delete(id);
  else playlistScrollMemory.set(id, top);
}

export interface PlaylistsProps extends ViewProps {
  playlists: Playlist[];
  offlineItems?: OfflineItem[];
  /** сейчас играющий трек плейлиста */
  nowItemId?: string | null;
  onPlayItem: (pl: Playlist, item?: PlaylistItem, shuffle?: boolean) => void;
  onSave: (draft: { id?: string; name: string; desc: string; cover?: string | null }) => void;
  onDelete: (id: string) => void;
  onRemoveItem: (plId: string, itemId: string) => void;
  onMoveItem: (plId: string, itemId: string, dir: -1 | 1) => void;
  initialOpenId?: string | null;
  onOpenChange?: (id: string | null) => void;
}
