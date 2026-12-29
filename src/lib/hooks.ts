import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { activeDbName, db, normalizeStationFolders } from "./db";
import { connectivity } from "./connectivity";
import { setAppearance, useAppearance, useResolvedTheme, type ThemeMode } from "../design/theme";
import type { OfflineItem, PlayEvent, SavedTrack, Session, Station, StationFolder } from "./types";
import { fixText } from "./text";
import { toast } from "./toast";
import { getMainScroller } from "./mainScroll";

function sameStringArray(a?: string[], b?: string[]): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameStation(a: Station, b: Station): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.url === b.url &&
    a.kind === b.kind &&
    a.genre === b.genre &&
    a.mood === b.mood &&
    a.city === b.city &&
    a.country === b.country &&
    a.note === b.note &&
    a.logo === b.logo &&
    a.homepage === b.homepage &&
    a.icon === b.icon &&
    a.favorite === b.favorite &&
    a.plays === b.plays &&
    a.totalSeconds === b.totalSeconds &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt &&
    a.lastPlayedAt === b.lastPlayedAt &&
    a.resumePos === b.resumePos &&
    a.resumeUpdatedAt === b.resumeUpdatedAt &&
    a.bitrate === b.bitrate &&
    a.demo === b.demo &&
    a.syncId === b.syncId &&
    a.health?.ok === b.health?.ok &&
    a.health?.ms === b.health?.ms &&
    a.health?.msg === b.health?.msg &&
    a.health?.ts === b.health?.ts &&
    sameStringArray(a.tags, b.tags) &&
    sameStringArray(a.groupIds, b.groupIds)
  );
}

let prevStationsDb = "";
let prevStationsMap = new Map<string, Station>();

export function useStations(): Station[] | undefined {
  return useLiveQuery(async () => {
    try {
      const scope = activeDbName();
      if (scope !== prevStationsDb) {
        prevStationsDb = scope;
        prevStationsMap = new Map();
      }
      const rows = await db.stations.toArray();
      const nextMap = new Map<string, Station>();
      const out: Station[] = [];
      for (const s of rows) {
        if (!s || typeof s.id !== "string") continue;
        const normalized: Station = {
          ...s,
          name: fixText(s.name),
          genre: fixText(s.genre),
          mood: fixText(s.mood),
          city: fixText(s.city),
          note: fixText(s.note),
          tags: Array.isArray(s.tags)
            ? s.tags.filter((t): t is string => typeof t === "string").map(fixText)
            : [],
        };
        const prev = prevStationsMap.get(s.id);
        if (prev && sameStation(prev, normalized)) {
          nextMap.set(s.id, prev);
          out.push(prev);
        } else {
          nextMap.set(s.id, normalized);
          out.push(normalized);
        }
      }
      prevStationsMap = nextMap;
      return out;
    } catch (err) {
      console.warn("[db] useStations fallback:", err);
      return Array.from(prevStationsMap.values());
    }
  }, []);
}
const EMPTY_SESSIONS: Session[] = [];
const EMPTY_EVENTS: PlayEvent[] = [];
const EMPTY_TRACKS: SavedTrack[] = [];
const EMPTY_OFFLINE: OfflineItem[] = [];

const EMPTY_FOLDERS: StationFolder[] = [];
/** Реестр папок каталога (settings-ключ stationFolders, новый формат { folders, updatedAt } и старый массив). */
export function useStationFolders(): StationFolder[] {
  const res = useLiveQuery(async () => {
    try {
      const row = await db.settings.get("stationFolders");
      if (!row) return EMPTY_FOLDERS;
      const { folders } = normalizeStationFolders(row.value);
      return folders.length ? folders : EMPTY_FOLDERS;
    } catch (err) {
      console.warn("[db] useStationFolders fallback:", err);
      return EMPTY_FOLDERS;
    }
  });
  return res ?? EMPTY_FOLDERS;
}

export function useSessions(enabled = true): Session[] {
  const res = useLiveQuery(async () => {
    if (!enabled) return EMPTY_SESSIONS;
    try {
      return await db.sessions.toArray();
    } catch (err) {
      console.warn("[db] useSessions fallback:", err);
      return EMPTY_SESSIONS;
    }
  }, [enabled]);
  return enabled ? (res ?? EMPTY_SESSIONS) : EMPTY_SESSIONS;
}
export function useEvents(enabled = true): PlayEvent[] {
  const res = useLiveQuery(async () => {
    if (!enabled) return EMPTY_EVENTS;
    try {
      return await db.events.toArray();
    } catch (err) {
      console.warn("[db] useEvents fallback:", err);
      return EMPTY_EVENTS;
    }
  }, [enabled]);
  return enabled ? (res ?? EMPTY_EVENTS) : EMPTY_EVENTS;
}
export function useOfflineItems(): OfflineItem[] {
  return (
    useLiveQuery(async () => {
      try {
        return await db.offline.toArray();
      } catch (err) {
        console.warn("[db] useOfflineItems fallback:", err);
        return EMPTY_OFFLINE;
      }
    }, []) ?? EMPTY_OFFLINE
  );
}
export function useSavedTracks(enabled = true): SavedTrack[] {
  const res = useLiveQuery(async () => {
    if (!enabled) return EMPTY_TRACKS;
    try {
      const tracks = await db.tracks.orderBy("ts").reverse().toArray();
      if (!tracks.length) return EMPTY_TRACKS;
      const ids = [...new Set(tracks.filter((track) => track && !track.logo).map((track) => track.stationId).filter(Boolean))];
      if (!ids.length) {
        return tracks
          .filter((track): track is SavedTrack => !!track && typeof track === "object")
          .map((track) => ({ ...track, title: fixText(track.title), artist: fixText(track.artist) || undefined, station: fixText(track.station) }));
      }

      const [stations, playlists] = await Promise.all([
        db.stations.bulkGet(ids),
        db.settings.where(":id").startsWith("pl:").toArray(),
      ]);
      const stationLogos = new Map<string, string>();
      stations.forEach((station, index) => {
        if (station?.logo) stationLogos.set(ids[index], station.logo);
      });

      const playlistLogos = new Map<string, string>();
      for (const row of playlists) {
        const value = row?.value as { items?: { id?: string; logo?: string }[] } | undefined;
        const items = Array.isArray(value?.items) ? value.items : [];
        for (const item of items) {
          if (typeof item?.id === "string" && item.logo) playlistLogos.set(`pli:${item.id}`, item.logo);
        }
      }

      const stillMissing = ids.filter((id) => !stationLogos.has(id) && !playlistLogos.has(id));
      const sessionLogos = new Map<string, string>();
      if (stillMissing.length) {
        const sessions = await db.sessions.where("stationId").anyOf(stillMissing).toArray();
        for (const session of sessions.sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))) {
          if (session.stationLogo && !sessionLogos.has(session.stationId)) sessionLogos.set(session.stationId, session.stationLogo);
        }
      }

      return tracks
        .filter((track): track is SavedTrack => !!track && typeof track === "object")
        .map((track) => ({
          ...track,
          title: fixText(track.title),
          artist: fixText(track.artist) || undefined,
          station: fixText(track.station),
          logo: track.logo || stationLogos.get(track.stationId) || playlistLogos.get(track.stationId) || sessionLogos.get(track.stationId),
        }));
    } catch (err) {
      console.warn("[db] useSavedTracks fallback:", err);
      return EMPTY_TRACKS;
    }
  }, [enabled]);
  return enabled ? (res ?? EMPTY_TRACKS) : EMPTY_TRACKS;
}
const normUrl = (u?: string | null) => (typeof u === "string" ? u : "").trim().replace(/\/+$/, "").toLowerCase();

/** Станция из каталога по id или URL: undefined — ещё грузится, null — в каталоге её нет (предпросмотр). */
export function useSavedStation(st: { id: string; url: string } | null | undefined): Station | null | undefined {
  const id = st?.id;
  const url = st?.url;
  return useLiveQuery(async () => {
    if (!id) return null;
    // встроенный эмбиент — не станция каталога и не «предпросмотр»
    if (id.startsWith("ambient:") || id.startsWith("pli:")) return undefined;
    try {
      const nu = normUrl(url);
      return (await db.stations.get(id)) ?? (nu ? await db.stations.filter((s) => normUrl(s.url) === nu).first() : undefined) ?? null;
    } catch (err) {
      console.warn("[db] useSavedStation fallback:", err);
      return null;
    }
  }, [id, url]);
}

/** Последняя реально включавшаяся станция (даже если она не была добавлена в каталог). */
export function useLastPlayedStation(enabled = true): { station: Station; ts: number } | null {
  const res = useLiveQuery(async () => {
    if (!enabled) return null;
    try {
      const row = await db.settings.get("lastPlayedStation");
      const val = row?.value as { station?: Station; ts?: number } | undefined;
      if (!val?.station || typeof val.station.id !== "string" || typeof val.station.url !== "string") return null;
      return {
        station: {
          ...val.station,
          name: fixText(val.station.name),
          genre: fixText(val.station.genre),
          mood: fixText(val.station.mood),
          city: fixText(val.station.city),
          note: fixText(val.station.note),
          tags: Array.isArray(val.station.tags)
            ? val.station.tags.filter((t): t is string => typeof t === "string").map(fixText)
            : [],
        },
        ts: typeof val.ts === "number" ? val.ts : val.station.lastPlayedAt ?? 0,
      };
    } catch (err) {
      console.warn("[db] useLastPlayedStation fallback:", err);
      return null;
    }
  }, [enabled]);
  return enabled ? (res ?? null) : null;
}

/** Есть ли интернет: учитывает не только событие браузера, но и реальную проверку связи. */
export function useOnline(): boolean {
  return useSyncExternalStore(connectivity.subscribe, connectivity.isOnline);
}

export type Theme = ThemeMode;

/** Режим темы (светлая / тёмная / системная). Палитры и акцент — в themes.ts. */
export function useTheme(): [Theme, (t: Theme) => void, "light" | "dark"] {
  const p = useAppearance();
  const resolved = useResolvedTheme();
  const set = useCallback((m: Theme) => setAppearance({ mode: m }), []);
  return [p.mode, set, resolved];
}

interface BIPEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}

/* Событие установки ловим ОДИН раз на уровне модуля (до монтирования React):
   независимые слушатели в каждом компоненте теряли beforeinstallprompt,
   пришедший до их монтирования, и кнопка в настройках не появлялась. */
let bipEvt: BIPEvent | null = null;
let bipInstalled = false;
const bipListeners = new Set<() => void>();

if (typeof window !== "undefined") {
  bipInstalled = matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    bipEvt = e as BIPEvent;
    bipListeners.forEach((l) => l());
  });
  window.addEventListener("appinstalled", () => {
    bipInstalled = true;
    bipEvt = null;
    bipListeners.forEach((l) => l());
  });
}

export function useInstall() {
  const [evt, setEvt] = useState<BIPEvent | null>(bipEvt);
  const [installed, setInstalled] = useState(bipInstalled);
  useEffect(() => {
    const sync = () => {
      setEvt(bipEvt);
      setInstalled(bipInstalled);
    };
    bipListeners.add(sync);
    return () => {
      bipListeners.delete(sync);
    };
  }, []);
  const install = useCallback(async () => {
    if (!bipEvt) return;
    await bipEvt.prompt();
    await bipEvt.userChoice;
    bipEvt = null;
    bipListeners.forEach((l) => l());
  }, []);
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  return { canInstall: !!evt, installed, install, ios };
}

/** Подсказка, как установить приложение вручную, когда браузер не показывает своё окно установки. */
export function installManualHint(): string {
  const ua = navigator.userAgent;
  if (/iphone|ipad|ipod/i.test(ua)) return "В Safari: «Поделиться» → «На экран Домой».";
  if (/firefox/i.test(ua)) return "В Firefox: меню → «Установить приложение» (или значок в адресной строке).";
  if (/safari/i.test(ua) && !/chrome|chromium|edg\//i.test(ua)) return "В Safari: меню «Файл» → «Добавить в Dock».";
  // Chromium-браузеры без системного приглашения: установка есть не во всех (например, её нет в Comet).
  return "В меню браузера (⋮) → «Установить приложение». Если такого пункта нет — этот браузер не поддерживает установку сайтов: откройте сайт в Chrome или Edge и установите там.";
}

/** Действие для тоста: скопировать адрес сайта, чтобы открыть его в браузере с поддержкой установки. */
export function copyAddressAction() {
  return {
    label: "Скопировать адрес",
    run: () => {
      navigator.clipboard
        .writeText(location.href)
        .then(() => toast("Адрес скопирован — откройте его в Chrome или Edge", "ok"))
        .catch(() => toast("Не удалось скопировать адрес", "error"));
    },
  };
}

/** Секунды → «тик» раз в секунду, пока active. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/** Открытая панель фильтров сворачивается при заметном скролле: контент не остаётся
 *  под прилипшей панелью на полэкрана (жалоба «пол экрана закрыто фильтрами»).
 *  Слушает скролл главного контейнера <main>; внутренний скролл самой панели
 *  события scroll не поднимает, поэтому подстройка фильтров не закрывает её. */
export function useCollapseOnScroll(open: boolean, close: () => void, threshold = 140): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const main = getMainScroller();
    if (!main) return;
    const start = main.scrollTop;
    const onScroll = () => {
      if (Math.abs(main.scrollTop - start) > threshold) closeRef.current();
    };
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => main.removeEventListener("scroll", onScroll);
  }, [open, threshold]);
}
