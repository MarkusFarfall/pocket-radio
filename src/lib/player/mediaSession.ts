import type { Station } from "../types";
import type { Meta, Status } from "./types";
import { fixText } from "../text";
import { isPlaceholderArtwork } from "../artwork";

/** Действия, которые движок предоставляет системе (экран блокировки, гарнитура, OSD). */
export interface MediaSessionHandlers {
  resume(): unknown;
  pause(): void;
  step(dir: 1 | -1): void;
  skip(delta: number): void;
  seek(sec: number): void;
}

/** Регистрирует обработчики mediaSession; тихо пропускает неподдерживаемые браузером действия. */
export function setupMediaSession(h: MediaSessionHandlers) {
  if (!("mediaSession" in navigator)) return;
  const ms = navigator.mediaSession;
  const set = (action: MediaSessionAction, fn: MediaSessionActionHandler) => {
    try {
      ms.setActionHandler(action, fn);
    } catch {
      /* не поддерживается */
    }
  };
  set("play", () => void h.resume());
  set("pause", () => h.pause());
  set("stop", () => h.pause());
  set("previoustrack", () => h.step(-1));
  set("nexttrack", () => h.step(1));
  set("seekbackward", (d) => h.skip(-(d.seekOffset ?? 15)));
  set("seekforward", (d) => h.skip(d.seekOffset ?? 30));
  set("seekto", (d) => d.seekTime !== undefined && h.seek(d.seekTime));
}

/** Последний ключ записанного состояния: не дёргаем mediaSession, если ничего не изменилось. */
let lastKey = "";

/** Обновляет метаданные и состояние воспроизведения в системе. */
export function updateMediaSession(state: { station: Station | null; meta: Meta | null; status: Status }) {
  if (!("mediaSession" in navigator)) return;
  const { station: st, meta, status } = state;
  if (!st) return;
  try {
    const legacyInlineTrackArt = st.id.startsWith("pli:") && /^data:image\//i.test(st.logo ?? "");
    const art = st.logo && /^(https:\/\/|data:image\/)/i.test(st.logo) && !isPlaceholderArtwork(st.logo) && !legacyInlineTrackArt ? st.logo : undefined;
    const type = art && (/^data:image\/jpe?g/i.test(art) || /\.jpe?g(?:[?#]|$)/i.test(art)) ? "image/jpeg" : undefined;
    const title = fixText(meta?.title || st.name);
    const artist = fixText(meta?.title ? meta.artist || st.name : st.city || st.genre || "Pocket Radio");
    const album = fixText(meta?.title ? st.name : "Pocket Radio");
    const playbackState = status === "playing" || status === "buffering" || status === "loading" ? "playing" : "paused";
    const key = `${title}\u0001${artist}\u0001${album}\u0001${art ?? ""}\u0001${playbackState}`;
    if (key === lastKey) return;
    lastKey = key;
    navigator.mediaSession.metadata = new MediaMetadata({
      title,
      artist,
      album,
      ...(art ? { artwork: [{ src: art, sizes: "512x512", ...(type ? { type } : {}) }] } : {}),
    });
    navigator.mediaSession.playbackState = playbackState;
  } catch {
    /* ignore */
  }
}

/** Сбрасывает метаданные mediaSession и кэшированный ключ, чтобы повторный запуск той же станции их восстановил. */
export function clearMediaSession() {
  lastKey = "";
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = "none";
    navigator.mediaSession.setPositionState?.();
  } catch {
    /* ignore */
  }
}

/** Сообщает системе текущую позицию, длительность и скорость воспроизведения. */
export function updateMediaPositionState(duration: number, position: number, playbackRate: number) {
  if (!("mediaSession" in navigator)) return;
  try {
    if (!Number.isFinite(duration) || duration <= 0) {
      navigator.mediaSession.setPositionState?.();
      return;
    }
    const safePos = Number.isFinite(position) ? Math.min(duration, Math.max(0, position)) : 0;
    navigator.mediaSession.setPositionState({
      duration,
      position: safePos,
      playbackRate: playbackRate > 0 ? playbackRate : 1,
    });
  } catch {
    /* ignore */
  }
}

