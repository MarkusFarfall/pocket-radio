import { applyStationFoldersDoc, db, deleteStations, getStationFoldersValue, type Setting, type SyncMeta } from "./db";
import { importJSON } from "./backup";
import { withoutSyncKeysAsync } from "./syncBus";
import { applyPrefDoc, buildPrefDoc, buildPrefDocs } from "./syncPrefs";
import {
  docKeyValue,
  docKind,
  eventDocKey,
  eventFingerprint,
  foldersDocKey,
  hashDoc,
  hashString,
  playlistDocKey,
  prefDocKey,
  progressDocKey,
  sessionDocKey,
  stationDocKey,
  trackDocKey,
} from "./syncKeys";
import type { PlayEvent, Playlist, SavedTrack, Session, Station } from "./types";

/** Документ синхронизации: одна запись облака. Надгробие — deleted: true без data. */
export interface SyncDoc {
  key: string;
  data: unknown | null;
  deleted?: boolean;
  updated_at?: string;
}

export interface BuiltDoc {
  key: string;
  data: unknown | null;
  deleted?: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** Копия без undefined — так документ одинаково выглядит на всех устройствах. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function stationDoc(station: Station): Record<string, unknown> {
  // health — результат проверки с этого устройства, его нельзя переносить.
  const { health: _health, ...rest } = station;
  return plain(rest);
}

function sessionDoc(session: Session): Record<string, unknown> {
  const { id: _id, ...rest } = session;
  return plain(rest);
}

function eventDoc(event: PlayEvent): Record<string, unknown> {
  const { id: _id, ...rest } = event;
  return plain(rest);
}

function trackDoc(track: SavedTrack): Record<string, unknown> {
  // url/source/album обязательны: трек из Archive.org обязан играть после синка на другом устройстве
  return plain({
    title: track.title,
    artist: track.artist,
    station: track.station,
    stationId: track.stationId,
    logo: track.logo,
    url: track.url,
    source: track.source,
    album: track.album,
    ts: track.ts,
  });
}

function progressDoc(setting: Setting): unknown {
  return plain(setting.value);
}

const legacySessionId = (session: Session) => `s-${hashString(`${session.stationId}|${session.startedAt}|${session.endedAt}|${session.seconds}`)}`;

/**
 * Собирает полный набор документов из локальной базы.
 * Используется при первой синхронизации и при периодической сверке — она же
 * замечает удаления: ключи, которые были в журнале, но пропали из базы.
 */
export async function buildAllDocs(): Promise<Map<string, BuiltDoc>> {
  const [stations, settings, tracks, sessions, events] = await Promise.all([
    db.stations.toArray(),
    db.settings.toArray(),
    db.tracks.toArray(),
    db.sessions.toArray(),
    db.events.toArray(),
  ]);
  const docs = new Map<string, BuiltDoc>();
  const put = (key: string, data: unknown) => docs.set(key, { key, data });

  const stationsToPatch: Station[] = [];
  for (const station of stations) {
    let syncId = station.syncId;
    if (!syncId) {
      syncId = station.id;
      stationsToPatch.push({ ...station, syncId });
    }
    put(stationDocKey(syncId), stationDoc(syncId === station.syncId ? station : { ...station, syncId }));
  }

  for (const row of settings) {
    const playlist = row.value as Playlist;
    if (row.key.startsWith("pl:") && playlist && typeof playlist.id === "string") put(playlistDocKey(playlist.id), plain(playlist));
    else if (row.key.startsWith("pp:")) put(progressDocKey(row.key), progressDoc(row));
  }

  for (const track of tracks) put(trackDocKey(track.title, track.artist), trackDoc(track));

  const sessionsToPatch: Session[] = [];
  for (const session of sessions) {
    let syncId = session.syncId;
    if (!syncId) {
      syncId = legacySessionId(session);
      if (session.id !== undefined) sessionsToPatch.push({ ...session, syncId });
    }
    put(sessionDocKey(syncId), sessionDoc(syncId === session.syncId ? session : { ...session, syncId }));
  }

  if (stationsToPatch.length || sessionsToPatch.length) {
    await Promise.all([
      stationsToPatch.length ? db.stations.bulkPut(stationsToPatch) : Promise.resolve(),
      sessionsToPatch.length ? db.sessions.bulkPut(sessionsToPatch) : Promise.resolve(),
    ]);
  }

  for (const event of events) put(eventDocKey(eventFingerprint(event)), eventDoc(event));

  for (const pref of buildPrefDocs()) put(prefDocKey(pref.name), plain(pref.data));

  const folders = await getStationFoldersValue();
  if (folders.folders.length || folders.updatedAt) put(foldersDocKey(), plain(folders));

  return docs;
}

/**
 * Собирает один документ по ключу — быстрый путь для изменений во время игры.
 * Для станции допускается локальный id вместо syncId.
 */
export async function buildDoc(key: string): Promise<BuiltDoc | null> {
  const kind = docKind(key);
  const value = docKeyValue(key);
  if (!kind) return null;

  if (kind === "station") {
    const bySync = (await db.stations.where("syncId").equals(value).first()) ?? (await db.stations.get(value));
    if (!bySync) return null;
    const actual = stationDocKey(bySync.syncId ?? bySync.id);
    return { key: actual, data: stationDoc(bySync) };
  }
  if (kind === "playlist") {
    const row = await db.settings.get(`pl:${value}`);
    return row ? { key, data: plain(row.value) } : null;
  }
  if (kind === "progress") {
    const row = await db.settings.get(value);
    return row ? { key, data: progressDoc(row) } : null;
  }
  if (kind === "track") {
    const track = (await db.tracks.toArray()).find((item) => trackDocKey(item.title, item.artist) === key);
    return track ? { key, data: trackDoc(track) } : null;
  }
  if (kind === "session") {
    const session = await db.sessions.where("syncId").equals(value).first();
    return session ? { key, data: sessionDoc(session) } : null;
  }
  if (kind === "event") {
    const event = (await db.events.toArray()).find((item) => eventDocKey(eventFingerprint(item)) === key);
    return event ? { key, data: eventDoc(event) } : null;
  }
  if (kind === "pref") {
    const data = buildPrefDoc(value);
    return data === undefined ? null : { key, data: plain(data) };
  }
  if (kind === "folders") {
    const value2 = await getStationFoldersValue();
    return value2.folders.length || value2.updatedAt ? { key, data: plain(value2) } : null;
  }
  return null;
}

/* ------------------------------- применение ------------------------------- */

export interface ApplyOutcome {
  keys: string[];
  prefs: string[];
}

function validateSession(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && typeof value.stationId === "string" && typeof value.startedAt === "number" && typeof value.endedAt === "number" && typeof value.seconds === "number";
}

function validateEvent(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && typeof value.stationId === "string" && typeof value.ts === "number" && (value.type === "error" || value.type === "buffer");
}

/**
 * Применяет документы из облака. Удаления обрабатываются точечно, всё остальное
 * проходит через проверенный импорт JSON (он умеет сопоставлять станции по syncId/URL,
 * объединять сессии и не терять записи удалённых станций).
 */
export async function applyDocs(docs: SyncDoc[]): Promise<ApplyOutcome> {
  const suppressed = new Set<string>();
  for (const doc of docs) {
    suppressed.add(doc.key);
    if (docKind(doc.key) === "station" && isRecord(doc.data) && typeof doc.data.id === "string") {
      suppressed.add(stationDocKey(doc.data.id));
    }
  }
  return withoutSyncKeysAsync(suppressed, async () => {
    const keys: string[] = [];
    const prefs: string[] = [];
    const tombstones: SyncDoc[] = [];
    const stations: unknown[] = [];
    const playlists: unknown[] = [];
    const sessions: unknown[] = [];
    const events: unknown[] = [];
    const tracks: unknown[] = [];
    const progresses: SyncDoc[] = [];

    // Оформление применяем в предсказуемом порядке: выбранный интерфейс задаёт шаблон,
    // затем его уточняют тема, стиль и плеер.
    const prefOrder = ["appearance", "app", "resilience", "equalizer"];
    const orderedDocs = [...docs].sort((a, b) => {
      const ai = a.key.startsWith("pref:") ? prefOrder.indexOf(docKeyValue(a.key)) : -1;
      const bi = b.key.startsWith("pref:") ? prefOrder.indexOf(docKeyValue(b.key)) : -1;
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });

    for (const doc of orderedDocs) {
      const kind = docKind(doc.key);
      if (!kind) continue;
      if (doc.deleted) {
        tombstones.push(doc);
        continue;
      }
      if (kind === "station" && isRecord(doc.data) && typeof doc.data.url === "string") stations.push(doc.data);
      else if (kind === "playlist" && isRecord(doc.data)) playlists.push(doc.data);
      else if (kind === "session" && validateSession(doc.data)) sessions.push(doc.data);
      else if (kind === "event" && validateEvent(doc.data)) events.push(doc.data);
      else if (kind === "track" && isRecord(doc.data) && typeof doc.data.title === "string") tracks.push(doc.data);
      else if (kind === "progress" && doc.data !== null) progresses.push(doc);
      else if (kind === "pref") {
        // Неизвестный формат (другая версия приложения) не считаем применённым.
        if (applyPrefDoc(docKeyValue(doc.key), doc.data)) {
          prefs.push(doc.key);
          keys.push(doc.key);
        }
        continue;
      } else if (kind === "folders") {
        await applyStationFoldersDoc(doc.data);
        keys.push(doc.key);
        continue;
      }
      keys.push(doc.key);
    }

    if (stations.length || playlists.length || sessions.length || events.length || tracks.length) {
      await importJSON(JSON.stringify({ stations, playlists, sessions, events, tracks }), { updateExisting: true, replacePlaylists: true });
    }

    if (progresses.length) {
      const progressKeys = progresses.map((doc) => docKeyValue(doc.key));
      const existing = await db.settings.bulkGet(progressKeys);
      const toWrite: Setting[] = [];
      for (let i = 0; i < progresses.length; i++) {
        const doc = progresses[i];
        const incoming = doc.data as { position?: unknown; updatedAt?: unknown } | number;
        const at = isRecord(incoming) && typeof incoming.updatedAt === "number" ? incoming.updatedAt : 0;
        const current = existing[i];
        const currentAt =
          isRecord(current?.value) && typeof (current!.value as { updatedAt?: unknown }).updatedAt === "number"
            ? (current!.value as { updatedAt: number }).updatedAt
            : 0;
        if (!current || at >= currentAt) toWrite.push({ key: progressKeys[i], value: incoming });
      }
      if (toWrite.length) await db.settings.bulkPut(toWrite);
    }

    if (tombstones.length) {
      const stationIdsToDelete: string[] = [];
      const settingKeysToDelete: string[] = [];
      const trackIdsToDelete: number[] = [];
      const eventIdsToDelete: number[] = [];
      let trackMap: Map<string, number> | null = null;
      let eventMap: Map<string, number> | null = null;

      const tombstoneStationKeys = new Set<string>();
      for (const doc of tombstones) {
        const kind = docKind(doc.key);
        const value = docKeyValue(doc.key);
        if (kind === "station") {
          const station = (await db.stations.where("syncId").equals(value).first()) ?? (await db.stations.get(value));
          if (station) {
            stationIdsToDelete.push(station.id);
            tombstoneStationKeys.add(stationDocKey(station.syncId ?? station.id));
          }
        } else if (kind === "playlist") {
          settingKeysToDelete.push(`pl:${value}`);
        } else if (kind === "progress") {
          settingKeysToDelete.push(value);
        } else if (kind === "track") {
          if (!trackMap) {
            trackMap = new Map();
            for (const item of await db.tracks.toArray()) {
              if (item.id !== undefined) trackMap.set(trackDocKey(item.title, item.artist), item.id);
            }
          }
          const id = trackMap.get(doc.key);
          if (id !== undefined) trackIdsToDelete.push(id);
        } else if (kind === "session") {
          await db.sessions.where("syncId").equals(value).delete();
        } else if (kind === "event") {
          if (!eventMap) {
            eventMap = new Map();
            for (const item of await db.events.toArray()) {
              if (item.id !== undefined) eventMap.set(eventDocKey(eventFingerprint(item)), item.id);
            }
          }
          const id = eventMap.get(doc.key);
          if (id !== undefined) eventIdsToDelete.push(id);
        } else if (kind === "folders") {
          // Надгробие реестра = папок больше нет (станции остаются в каталоге).
          // Используем серверный updated_at, чтобы старое удаление не перетёрло более свежие локальные папки.
          const parsed = doc.updated_at ? Date.parse(doc.updated_at) : NaN;
          await applyStationFoldersDoc({ folders: [], updatedAt: Number.isFinite(parsed) ? parsed : 0 });
        }
        keys.push(doc.key);
      }

      await Promise.all([
        stationIdsToDelete.length
          ? withoutSyncKeysAsync(tombstoneStationKeys, () => deleteStations(stationIdsToDelete))
          : Promise.resolve(),
        settingKeysToDelete.length ? db.settings.bulkDelete(settingKeysToDelete) : Promise.resolve(),
        trackIdsToDelete.length ? db.tracks.bulkDelete(trackIdsToDelete) : Promise.resolve(),
        eventIdsToDelete.length ? db.events.bulkDelete(eventIdsToDelete) : Promise.resolve(),
      ]);
    }

    return { keys, prefs };
  });
}

export const metaForDoc = (doc: SyncDoc, at: number): SyncMeta => ({
  key: doc.key,
  hash: doc.deleted ? "" : hashDoc(doc.data),
  deleted: doc.deleted ? 1 : 0,
  at,
});
