import Dexie, { type Table } from "dexie";
import type { Draft, OfflineItem, PlayEvent, SavedTrack, Session, Station, StationFolder } from "./types";
import { TEMPLATES, guessKind, normalizeUrl, uid } from "./templates";
import { fixText } from "./text";
import { artworkUrl } from "./artwork";
import { markSyncAll, markSyncKey, markSyncKeys } from "./syncBus";
import { foldersDocKey, playlistDocKey, progressDocKey, stationDocKey, STATION_FOLDERS_SETTING, trackDocKey } from "./syncKeys";

export interface Setting {
  key: string;
  value: unknown;
}

/**
 * Локальный журнал синхронизации: какой документ в каком виде уже лежит в облаке.
 * hash — отпечаток последней синхронизированной версии, deleted — «надгробие».
 */
export interface SyncMeta {
  key: string;
  hash: string;
  deleted?: 0 | 1;
  /** серверное время последнего подтверждения, мс */
  at?: number;
}

class RadioDB extends Dexie {
  stations!: Table<Station, string>;
  sessions!: Table<Session, number>;
  events!: Table<PlayEvent, number>;
  settings!: Table<Setting, string>;
  offline!: Table<OfflineItem, string>;
  tracks!: Table<SavedTrack, number>;
  syncMeta!: Table<SyncMeta, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      stations: "id, createdAt, lastPlayedAt, kind, genre",
      sessions: "++id, stationId, startedAt",
      events: "++id, stationId, ts, type",
      settings: "key",
      offline: "stationId",
    });
    this.version(2).stores({
      stations: "id, createdAt, lastPlayedAt, kind, genre",
      sessions: "++id, stationId, startedAt",
      events: "++id, stationId, ts, type",
      settings: "key",
      offline: "stationId",
      tracks: "++id, ts, stationId",
    });
    this.version(3).stores({
      stations: "id, createdAt, lastPlayedAt, kind, genre, syncId",
      sessions: "++id, stationId, startedAt, syncId",
      events: "++id, stationId, ts, type",
      settings: "key",
      offline: "stationId",
      tracks: "++id, ts, stationId",
      syncMeta: "key, at",
    });
  }
}

/** Гостевая база — та же, что была до появления аккаунтов, поэтому старые данные не теряются. */
export const GUEST_DB = "local-radio";
export const userDbName = (userId: string) => `pocket-radio-u-${userId}`;

let current = new RadioDB(GUEST_DB);
let currentName = GUEST_DB;

/** Подключает базу пользователя (null — гостевая). У каждого аккаунта своя изолированная база. */
export function switchDb(userId: string | null) {
  const name = userId ? userDbName(userId) : GUEST_DB;
  if (name === currentName) return;
  current.close();
  current = new RadioDB(name);
  currentName = name;
}
export const activeDbName = () => currentName;

/** Прокси: весь код продолжает писать `db.stations…`, а реальная база подменяется при смене аккаунта. */
export const db: RadioDB = new Proxy({} as RadioDB, {
  get(_t, prop) {
    const v = Reflect.get(current, prop, current);
    return typeof v === "function" ? v.bind(current) : v;
  },
  set(_t, prop, value) {
    return Reflect.set(current, prop, value, current);
  },
  has(_t, prop) {
    return Reflect.has(current, prop);
  },
});

/** Сколько данных лежит в гостевой базе (для предложения перенести их в новый аккаунт). */
export async function guestSummary(): Promise<{ stations: number; tracks: number }> {
  const g = new RadioDB(GUEST_DB);
  try {
    const [stations, tracks] = await Promise.all([g.stations.count(), g.tracks.count()]);
    return { stations, tracks };
  } catch {
    return { stations: 0, tracks: 0 };
  } finally {
    g.close();
  }
}

/** Копирует всё из гостевой базы в текущую (базу нового аккаунта). */
export async function copyGuestIntoCurrent(): Promise<number> {
  const g = new RadioDB(GUEST_DB);
  const targetName = currentName;
  try {
    const [stations, sessions, events, tracks, settings, offline] = await Promise.all([
      g.stations.toArray(),
      g.sessions.toArray(),
      g.events.toArray(),
      g.tracks.toArray(),
      g.settings.toArray(),
      g.offline.toArray(),
    ]);
    await db.transaction("rw", [db.stations, db.sessions, db.events, db.tracks, db.settings, db.offline], async () => {
      await db.stations.bulkPut(stations);
      if (sessions.length) {
        const cleanSessions = sessions.map(({ id: _id, ...rest }) => rest);
        await db.sessions.bulkAdd(cleanSessions);
      }
      if (events.length) {
        const cleanEvents = events.map(({ id: _id, ...rest }) => rest);
        await db.events.bulkAdd(cleanEvents);
      }
      if (tracks.length) {
        const existingTrackKeys = new Set((await db.tracks.toArray()).map((t) => trackDocKey(t.title, t.artist)));
        const freshTracks = tracks
          .filter((t) => !existingTrackKeys.has(trackDocKey(t.title, t.artist)))
          .map(({ id: _id, ...rest }) => rest);
        if (freshTracks.length) await db.tracks.bulkAdd(freshTracks);
      }
      if (settings.length) {
        const existingSettingKeys = new Set((await db.settings.toArray()).map((s) => s.key));
        const freshSettings = settings.filter((s) => !existingSettingKeys.has(s.key));
        if (freshSettings.length) await db.settings.bulkPut(freshSettings);
      }
      await db.offline.bulkPut(offline);
    });
    // Cache API не входит в IndexedDB-транзакцию: копируем скачанное между областями профилей отдельно.
    try {
      const cache = await caches.open("radio-audio-v1");
      for (const o of offline) {
        const from = `${location.origin}/__pocket_radio_audio__/${encodeURIComponent(GUEST_DB)}/${encodeURIComponent(o.stationId)}`;
        const to = `${location.origin}/__pocket_radio_audio__/${encodeURIComponent(targetName)}/${encodeURIComponent(o.stationId)}`;
        const r = await cache.match(from);
        if (r) await cache.put(to, r.clone());
      }
    } catch {
      /* Cache API недоступен — метаданные всё равно перенесены */
    }
    markSyncAll();
    return stations.length;
  } finally {
    g.close();
  }
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const r = await db.settings.get(key);
  return r ? (r.value as T) : fallback;
}
export function setSetting(key: string, value: unknown) {
  if (key.startsWith("pl:")) markSyncKey(playlistDocKey(key.slice(3)));
  else if (key.startsWith("pp:")) markSyncKey(progressDocKey(key));
  else if (key === STATION_FOLDERS_SETTING) markSyncKey(foldersDocKey());
  return db.settings.put({ key, value });
}
export function setSettingsBulk(entries: ReadonlyArray<readonly [string, unknown]>) {
  if (!entries.length) return Promise.resolve();
  const syncKeys: string[] = [];
  const rows = entries.map(([key, value]) => {
    if (key.startsWith("pl:")) syncKeys.push(playlistDocKey(key.slice(3)));
    else if (key.startsWith("pp:")) syncKeys.push(progressDocKey(key));
    else if (key === STATION_FOLDERS_SETTING) syncKeys.push(foldersDocKey());
    return { key, value };
  });
  if (syncKeys.length) markSyncKeys(syncKeys);
  return db.settings.bulkPut(rows);
}

export function draftToStation(d: Draft, existing?: Station): Station {
  const url = normalizeUrl(d.url ?? existing?.url ?? "");
  const kind = d.kind ?? existing?.kind ?? guessKind(url);
  const id = existing?.id ?? d.id ?? uid();
  const now = Date.now();
  let fallbackName = "Станция";
  try {
    fallbackName = new URL(url).hostname;
  } catch {
    /* ignore */
  }
  const rawCountry = (d.country ?? existing?.country ?? "").trim().toUpperCase();
  return {
    id,
    syncId: existing?.syncId ?? d.id ?? id,
    name: fixText(d.name ?? existing?.name ?? "") || fallbackName,
    url,
    kind,
    genre: fixText(d.genre ?? existing?.genre ?? ""),
    mood: fixText(d.mood ?? existing?.mood ?? ""),
    city: fixText(d.city ?? existing?.city ?? ""),
    ...(rawCountry ? { country: rawCountry.slice(0, 4) } : {}),
    tags: (d.tags ?? existing?.tags ?? []).map((t) => fixText(t).replace(/^#/, "")).filter(Boolean),
    // иконка — ключ SVG-глифа вида «g:piano»; пусто = подобрать по жанру
    icon: ((d.icon ?? existing?.icon ?? "") as string).startsWith("g:") ? (d.icon ?? existing?.icon ?? "") : "",
    logo: (() => {
      const l = d.logo ?? existing?.logo;
      return artworkUrl(l);
    })(),
    homepage: (() => {
      const h = (d.homepage ?? existing?.homepage ?? "").trim();
      if (!h) return undefined;
      // http апгрейдим; невалидную строку не сохраняем
      try {
        const u = new URL(/^https?:\/\//i.test(h) ? h : `https://${h.replace(/^\/+/, "")}`);
        return u.protocol === "https:" ? u.href.replace(/\/$/, "") : undefined;
      } catch {
        return undefined;
      }
    })(),
    note: fixText(d.note ?? existing?.note ?? ""),
    bitrate: d.bitrate ?? existing?.bitrate ?? TEMPLATES.find((t) => t.kind === kind)?.bitrate ?? 128,
    favorite: existing?.favorite ?? false,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    lastPlayedAt: existing?.lastPlayedAt,
    plays: existing?.plays ?? 0,
    totalSeconds: existing?.totalSeconds ?? 0,
    resumePos: existing?.resumePos,
    resumeUpdatedAt: existing?.resumeUpdatedAt,
    demo: existing?.demo,
    health: existing?.health,
    groupIds: (() => {
      const ids = d.groupIds ?? existing?.groupIds;
      return ids && ids.length ? ids : undefined;
    })(),
  };
}

export async function saveStation(d: Draft, existing?: Station): Promise<Station> {
  const s = draftToStation(d, existing);
  // при смене адреса прежняя проверка недействительна
  if (existing && existing.url !== s.url) {
    delete s.health;
    delete s.resumePos;
    delete s.resumeUpdatedAt;
  }
  await db.stations.put(s);
  markSyncKey(stationDocKey(s.syncId ?? s.id));
  return s;
}

/** Добавить пачку станций, пропуская уже существующие URL. Возвращает число добавленных. */
export async function addMany(drafts: Draft[], demo = false): Promise<number> {
  const all = await db.stations.toArray();
  const have = new Set(all.map((s) => s.url));
  const ids = new Set(all.map((s) => s.id));
  const list: Station[] = [];
  let i = 0;
  for (const d of drafts) {
    if (!d.url) continue;
    const url = normalizeUrl(d.url);
    if (have.has(url)) continue;
    have.add(url);
    const s = draftToStation({ ...d, url });
    if (ids.has(s.id)) s.id = uid();
    ids.add(s.id);
    s.createdAt += i++;
    if (demo) s.demo = true;
    list.push(s);
  }
  if (list.length) await db.stations.bulkAdd(list);
  markSyncKeys(list.map((s) => stationDocKey(s.syncId ?? s.id)));
  return list.length;
}

/** Удалить станцию из каталога по адресу потока. Возвращает удалённую станцию (для отмены). */
export async function removeByUrl(url: string): Promise<Station | undefined> {
  const s = await db.stations.filter((x) => x.url === url).first();
  if (!s) return undefined;
  await deleteStations([s.id]);
  return s;
}

export async function restoreStation(s: Station) {
  await db.stations.put(s);
  markSyncKey(stationDocKey(s.syncId ?? s.id));
}

/** Вернуть в каталог пачку станций (undo массового удаления). */
export async function restoreStations(list: Station[]) {
  if (!list.length) return;
  await db.stations.bulkPut(list);
  markSyncKeys(list.map((s) => stationDocKey(s.syncId ?? s.id)));
}

/** Массовое удаление с возвратом удалённого набора — для тоста «Вернуть». */
export async function deleteStationsReturn(ids: string[]): Promise<Station[]> {
  const doomed = (await db.stations.bulkGet(ids)).filter((s): s is Station => !!s);
  await deleteStations(doomed.map((s) => s.id));
  return doomed;
}

/* ------------------------------ Папки каталога ------------------------------ */

const FOLDERS_KEY = STATION_FOLDERS_SETTING;

export interface StationFoldersValue {
  folders: StationFolder[];
  updatedAt: number;
}

/**
 * Читает реестр папок в любом формате: старый массив `StationFolder[]`
 * или `{ folders, updatedAt }` (в этом виде реестр хранится и синхронизируется).
 */
export function normalizeStationFolders(value: unknown): StationFoldersValue {
  const source = Array.isArray(value)
    ? value
    : value && typeof value === "object" && Array.isArray((value as { folders?: unknown }).folders)
      ? (value as { folders: unknown[] }).folders
      : [];
  const seen = new Set<string>();
  const folders: StationFolder[] = [];
  for (const item of source) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Partial<StationFolder>;
    if (typeof raw.id !== "string" || typeof raw.name !== "string") continue;
    const id = raw.id.trim().slice(0, 80);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    folders.push({
      id,
      name: fixText(raw.name).trim().slice(0, 40) || "Папка",
      createdAt: typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
    });
  }
  const stamp = value && typeof value === "object" && !Array.isArray(value) ? (value as { updatedAt?: unknown }).updatedAt : undefined;
  return { folders, updatedAt: typeof stamp === "number" && Number.isFinite(stamp) ? stamp : 0 };
}

/** Реестр папок каталога (settings-ключ stationFolders, синхронизируется документом folders:registry). */
export async function getStationFolders(): Promise<StationFolder[]> {
  return normalizeStationFolders(await getSetting<unknown>(FOLDERS_KEY, [])).folders;
}

/** Реестр папок вместе с временем изменения — для синхронизации и резервной копии. */
export async function getStationFoldersValue(): Promise<StationFoldersValue> {
  return normalizeStationFolders(await getSetting<unknown>(FOLDERS_KEY, []));
}

/** Сохраняет реестр папок; setSetting сам помечает документ folders:registry для синхронизации. */
async function saveStationFolders(folders: StationFolder[], updatedAt = Date.now()): Promise<void> {
  await setSetting(FOLDERS_KEY, { folders, updatedAt });
}

/**
 * Применяет реестр папок из облака: побеждает более свежая версия (updatedAt).
 * Пишет мимо сигналов синка, чтобы не отправить только что полученное обратно.
 * opts.merge — объединить со своими (для импорта файла): папки с теми же id не дублируются.
 */
export async function applyStationFoldersDoc(data: unknown, opts: { merge?: boolean } = {}): Promise<boolean> {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const incoming = normalizeStationFolders(data);
  const current = await getStationFoldersValue();
  if (opts.merge) {
    const byId = new Map(current.folders.map((f) => [f.id, f] as const));
    for (const folder of incoming.folders) {
      const existing = byId.get(folder.id);
      if (!existing) byId.set(folder.id, folder);
      else if (folder.createdAt && folder.createdAt < existing.createdAt) byId.set(folder.id, folder);
    }
    const folders = [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
    const updatedAt = Math.max(current.updatedAt, incoming.updatedAt, Date.now());
    if (JSON.stringify(folders) === JSON.stringify(current.folders)) return true;
    await setSetting(FOLDERS_KEY, { folders, updatedAt });
    return true;
  }
  if (incoming.updatedAt < current.updatedAt) return false;
  const sameTime = incoming.updatedAt === current.updatedAt;
  if (sameTime) {
    const a = JSON.stringify(incoming.folders);
    const b = JSON.stringify(current.folders);
    if (a === b) return true;
    // Равное время при разных данных (часы устройств) — берём детерминированно
    // большее значение, чтобы оба устройства сошлись к одной версии.
    if (a < b) return false;
  }
  await db.settings.put({ key: FOLDERS_KEY, value: { folders: incoming.folders, updatedAt: incoming.updatedAt } });
  return true;
}

export async function createStationFolder(name: string): Promise<StationFolder> {
  const clean = fixText(name).trim().slice(0, 40);
  if (!clean) throw new Error("Пустое имя папки");
  const folders = await getStationFolders();
  const folder: StationFolder = { id: uid(), name: clean, createdAt: Date.now() };
  await saveStationFolders([...folders, folder]);
  return folder;
}

export async function renameStationFolder(id: string, name: string): Promise<void> {
  const clean = fixText(name).trim().slice(0, 40);
  if (!clean) throw new Error("Пустое имя папки");
  const folders = await getStationFolders();
  await saveStationFolders(folders.map((f) => (f.id === id ? { ...f, name: clean } : f)));
}

/** Удалить папку и снять её id со всех станций (членство чистится, станции остаются). */
export async function deleteStationFolder(id: string): Promise<void> {
  const folders = await getStationFolders();
  await saveStationFolders(folders.filter((f) => f.id !== id));
  const members = await db.stations.filter((s) => !!s.groupIds?.includes(id)).toArray();
  if (members.length) {
    const now = Date.now();
    await db.stations.bulkPut(members.map((s) => {
      const { groupIds: _g, ...rest } = s;
      const next = (s.groupIds ?? []).filter((g) => g !== id);
      return next.length ? { ...rest, groupIds: next, updatedAt: now } : ({ ...rest, updatedAt: now } as Station);
    }));
    markSyncKeys(members.map((s) => stationDocKey(s.syncId ?? s.id)));
  }
}

/** Положить/убрать станции в папку (или в несколько папок разом — from/dest). */
export async function foldStations(ids: string[], folderId: string, into = true): Promise<void> {
  const list = (await db.stations.bulkGet(ids)).filter((s): s is Station => !!s);
  if (!list.length) return;
  const now = Date.now();
  await db.stations.bulkPut(list.map((s) => {
    const cur = new Set(s.groupIds ?? []);
    if (into) cur.add(folderId);
    else cur.delete(folderId);
    const next = [...cur];
    // updatedAt поднимаем, чтобы членство в папке выиграло встречное слияние станции.
    const copy = { ...s, updatedAt: now };
    if (next.length) copy.groupIds = next;
    else delete copy.groupIds;
    return copy;
  }));
  markSyncKeys(list.map((s) => stationDocKey(s.syncId ?? s.id)));
}

export async function toggleFavorite(s: Station) {
  const changed = await db.stations.update(s.id, { favorite: !s.favorite, updatedAt: Date.now(), syncId: s.syncId ?? s.id });
  markSyncKey(stationDocKey(s.syncId ?? s.id));
  return changed;
}

/** Массовое добавление/удаление из избранного: одна метка времени и сигнал синка на все станции. */
export async function setFavoriteMany(ids: string[], fav: boolean): Promise<void> {
  const list = (await db.stations.bulkGet(ids)).filter((s): s is Station => !!s);
  if (!list.length) return;
  const now = Date.now();
  await db.stations.bulkPut(list.map((s) => ({ ...s, favorite: fav, updatedAt: now, syncId: s.syncId ?? s.id })));
  markSyncKeys(list.map((s) => stationDocKey(s.syncId ?? s.id)));
}

/** Работает и для станций, которых ещё нет в каталоге (предпросмотр из «Обзора»). */
export async function toggleFavoriteAny(s: Station) {
  if (s.id.startsWith("pli:") || s.id.startsWith("ambient:")) return false;
  const ex = (await db.stations.get(s.id)) ?? (await db.stations.filter((x) => x.url === s.url).first());
  if (ex) {
    await db.stations.update(ex.id, { favorite: !ex.favorite, updatedAt: Date.now(), syncId: ex.syncId ?? ex.id });
    markSyncKey(stationDocKey(ex.syncId ?? ex.id));
    return !ex.favorite;
  }
  const now = Date.now();
  await db.stations.put({ ...s, syncId: s.syncId ?? s.id, favorite: true, createdAt: now, updatedAt: now });
  markSyncKey(stationDocKey(s.syncId ?? s.id));
  return true;
}

export async function saveToLibrary(s: Station) {
  const urlTaken = await db.stations.where("id").equals(s.id).first();
  if (urlTaken) return false;
  const dup = (await db.stations.toArray()).find((x) => x.url === s.url);
  if (dup) return false;
  const now = Date.now();
  const syncId = s.syncId ?? s.id;
  await db.stations.put({ ...s, syncId, createdAt: now, updatedAt: now });
  markSyncKey(stationDocKey(syncId));
  return true;
}

export async function deleteStation(id: string) {
  await deleteStations([id]);
}

export async function deleteStations(ids: string[]) {
  const doomed = (await db.stations.bulkGet(ids)).filter((s): s is Station => !!s);
  const cached = new Set((await db.offline.bulkGet(ids)).filter((o) => !!o).map((o) => o!.stationId));
  await db.transaction("rw", [db.stations, db.offline], async () => {
    await db.stations.bulkDelete(ids);
    await db.offline.bulkDelete(ids);
  });
  // Сигнал — только после удаления из базы: иначе цикл синка успевает собрать документ
  // ещё живой станции, видит «изменений нет» и гасит очередь — надгробие терялось до
  // следующей полной сверки (раз в 10 минут), и станция «воскресала» на других устройствах.
  markSyncKeys(doomed.map((s) => stationDocKey(s.syncId ?? s.id)));
  try {
    // кэш аудио общий для всех аккаунтов на устройстве — чистим только файлы удалённых станций
    const cache = await caches.open("radio-audio-v1");
    for (const s of doomed)
      if (cached.has(s.id)) {
        await cache.delete(`${location.origin}/__pocket_radio_audio__/${encodeURIComponent(activeDbName())}/${encodeURIComponent(s.id)}`);
        await cache.delete(s.url); // старый формат кэша
      }
  } catch {
    /* Cache API недоступен */
  }
}

export async function clearHistory() {
  await db.transaction("rw", [db.sessions, db.events, db.stations, db.settings], async () => {
    await db.sessions.clear();
    await db.events.clear();
    await db.stations.toCollection().modify((s) => {
      s.plays = 0;
      s.totalSeconds = 0;
      delete s.lastPlayedAt;
      delete s.resumePos;
      delete s.resumeUpdatedAt;
    });
    await db.settings.where(":id").startsWith("pp:").delete();
    await db.settings.delete("lastPlayedStation");
    await db.settings.delete("lastStationSnapshot");
  });
  // Удаление истории уносит и удалённые записи из облака: полная сверка разошлёт надгробия.
  // Сигнал — после транзакции, иначе цикл синка может прочитать ещё старую историю (см. deleteStations).
  markSyncAll();
}

/* ------------------------------- треки ------------------------------- */

const isSafeTrackLogo = (logo?: string) => !!logo && /^(https:\/\/|data:image\/|\/api\/)/i.test(logo);

export async function saveTrack(t: Omit<SavedTrack, "id" | "ts"> & { ts?: number }): Promise<boolean> {
  const logo = isSafeTrackLogo(t.logo) ? t.logo : undefined;
  const key = trackDocKey(t.title, t.artist);
  const dup = await db.tracks.filter((x) => trackDocKey(x.title, x.artist) === key).first();
  if (dup) {
    // до-принимаем то, чего у дубликата не было (например, url из Archive.org после радио-варианта)
    const patch: Partial<SavedTrack> = {};
    if (!dup.logo && logo) patch.logo = logo;
    if (!dup.url && t.url) patch.url = t.url;
    if (!dup.source && t.source) patch.source = t.source;
    if (!dup.album && t.album) patch.album = t.album;
    if (Object.keys(patch).length && dup.id !== undefined) {
      await db.tracks.update(dup.id, patch);
      markSyncKey(key);
    }
    return false;
  }
  const ts = typeof t.ts === "number" && Number.isFinite(t.ts) && t.ts > 0 ? t.ts : Date.now();
  await db.tracks.add({ ...t, logo, ts });
  markSyncKey(key);
  return true;
}

export async function updateSavedTrack(
  id: number,
  patch: Partial<Pick<SavedTrack, "url" | "logo" | "album" | "source">>,
): Promise<boolean> {
  const track = await db.tracks.get(id);
  if (!track) return false;
  const cleanLogo = isSafeTrackLogo(patch.logo) ? patch.logo : undefined;
  const nextPatch: Partial<SavedTrack> = {};
  if (patch.url) nextPatch.url = patch.url;
  if (cleanLogo) nextPatch.logo = cleanLogo;
  if (patch.album) nextPatch.album = patch.album;
  if (patch.source) nextPatch.source = patch.source;
  if (!Object.keys(nextPatch).length) return false;
  await db.tracks.update(id, nextPatch);
  markSyncKey(trackDocKey(track.title, track.artist));
  return true;
}

export async function removeTrack(id: number) {
  const track = await db.tracks.get(id);
  const removed = await db.tracks.delete(id);
  if (track) markSyncKey(trackDocKey(track.title, track.artist));
  return removed;
}

export function trackLabel(t: Pick<SavedTrack, "title" | "artist">) {
  return t.artist ? `${t.artist} — ${t.title}` : t.title;
}
