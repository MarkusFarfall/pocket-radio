import type { ViewProps } from "../../contracts";
import type { OfflineItem, Playlist, PlaylistItem } from "../../types";
import { safeStorage } from "../../../lib/safeStorage";

export type TracksViewMode = "comfortable" | "compact";
export const TRACKS_VIEW_KEY = "pr.playlistTracksView";

export const readSaved = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  try {
    const v = safeStorage.getItem(key) as T | null;
    if (v && allowed.includes(v)) return v;
  } catch {
    /* ignore */
  }
  return fallback;
};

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
