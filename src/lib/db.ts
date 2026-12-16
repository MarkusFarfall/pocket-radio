import Dexie, { type Table } from "dexie";
import type { Draft, OfflineItem, PlayEvent, Playlist, PlaylistItem, SavedTrack, Session, Station, StationFolder } from "./types";
import { TEMPLATES, guessKind, normalizeUrl, uid, validUrl } from "./templates";
import { fixText } from "./text";
import { artworkUrl, isPlaceholderArtwork } from "./artwork";
import { markSyncAll, markSyncKey, markSyncKeys } from "./syncBus";
import { eventFingerprint, foldersDocKey, playlistDocKey, progressDocKey, stationDocKey, STATION_FOLDERS_SETTING, trackDocKey } from "./syncKeys";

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
      await db.sessions.bulkPut(sessions);
      await db.events.bulkPut(events);
      await db.tracks.bulkPut(tracks);
      await db.settings.bulkPut(settings);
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
  return {
    id,
    syncId: existing?.syncId ?? d.id ?? id,
    name: fixText(d.name ?? existing?.name ?? "") || fallbackName,
    url,
    kind,
    genre: fixText(d.genre ?? existing?.genre ?? ""),
    mood: fixText(d.mood ?? existing?.mood ?? ""),
    city: fixText(d.city ?? existing?.city ?? ""),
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
  await db.stations.put({ ...s, createdAt: now, updatedAt: now });
  markSyncKey(stationDocKey(s.syncId ?? s.id));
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

export async function saveTrack(t: Omit<SavedTrack, "id" | "ts">): Promise<boolean> {
  const logo = t.logo && /^(https:\/\/|data:image\/)/i.test(t.logo) ? t.logo : undefined;
  const dup = await db.tracks
    .filter((x) => x.title === t.title && (x.artist ?? "") === (t.artist ?? ""))
    .first();
  if (dup) {
    // до-принимаем то, чего у дубликата не было (например, url из Archive.org после радио-варианта)
    const patch: Partial<SavedTrack> = {};
    if (!dup.logo && logo) patch.logo = logo;
    if (!dup.url && t.url) patch.url = t.url;
    if (!dup.source && t.source) patch.source = t.source;
    if (!dup.album && t.album) patch.album = t.album;
    if (Object.keys(patch).length && dup.id !== undefined) await db.tracks.update(dup.id, patch);
    markSyncKey(trackDocKey(t.title, t.artist));
    return false;
  }
  await db.tracks.add({ ...t, logo, ts: Date.now() });
  markSyncKey(trackDocKey(t.title, t.artist));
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

/* ----------------------------- экспорт / импорт ----------------------------- */

export async function exportJSON(withStats: boolean): Promise<string> {
  const stations = await db.stations.toArray();
  const missingSyncIds = stations.filter((station) => !station.syncId);
  if (missingSyncIds.length) await Promise.all(missingSyncIds.map((station) => db.stations.update(station.id, { syncId: station.id })));
  const stableStations = stations.map((station) => ({ ...station, syncId: station.syncId ?? station.id }));
  const out: Record<string, unknown> = { app: "pocket-radio", version: 4, exportedAt: new Date().toISOString(), stations: stableStations };
  out.tracks = await db.tracks.toArray();
  // плейлисты лежат в таблице настроек (ключи «pl:…»)
  out.playlists = (await db.settings.where(":id").startsWith("pl:").toArray()).map((r) => r.value);
  out.playlistProgress = await db.settings.where(":id").startsWith("pp:").toArray();
  // Папки каталога — реестр (names/id) и членство станций (groupIds уже внутри stations).
  const folders = await getStationFoldersValue();
  if (folders.folders.length || folders.updatedAt) out.folders = folders;
  if (withStats) {
    out.sessions = await db.sessions.toArray();
    out.events = await db.events.toArray();
  }
  return JSON.stringify(out, null, 2);
}

export interface ImportJSONOptions {
  /** Для облачных снимков применять записи с более новым updatedAt к существующим. */
  updateExisting?: boolean;
  /**
   * Заменять список треков плейлиста целиком, когда облачная версия новее.
   * Обычный импорт файла объединяет треки, чтобы ничего не потерять.
   */
  replacePlaylists?: boolean;
}

export interface ImportJSONResult {
  added: number;
  sessions: number;
  events: number;
  tracks: number;
  playlists: number;
  progress: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isStreamKind(value: unknown): value is Station["kind"] {
  return ["http", "icecast", "shoutcast", "hls", "lan", "vod"].includes(String(value));
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function sessionFingerprint(s: Pick<Session, "stationId" | "startedAt" | "endedAt" | "seconds" | "syncId">): string {
  return s.syncId ? `sync:${s.syncId}` : `legacy:${JSON.stringify([s.stationId, s.startedAt, s.endedAt, s.seconds])}`;
}

// Дедупликация событий использует общий отпечаток из syncKeys: он же становится ключом облачного документа.

function progressTimestamp(value: unknown): number {
  if (isRecord(value) && finiteNumber(value.updatedAt)) return value.updatedAt;
  return 0; // legacy progress was stored as a number without a timestamp
}

function safeImage(value: unknown): string | undefined {
  if (typeof value !== "string" || isPlaceholderArtwork(value)) return undefined;
  if (/^data:image\/[a-z0-9.+-]+(?:;[^,]*)?,/i.test(value)) return value;
  return validUrl(value) ? value : undefined;
}

function importedPlaylist(value: unknown): Playlist | null {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id || !Array.isArray(value.items)) return null;
  const items: PlaylistItem[] = [];
  const indexes = new Map<string, number>();
  for (const entry of value.items) {
    if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id || typeof entry.url !== "string" || !validUrl(entry.url)) continue;
    const item: PlaylistItem = {
      id: entry.id,
      title: typeof entry.title === "string" && entry.title.trim() ? fixText(entry.title).slice(0, 240) : "Без названия",
      subtitle: typeof entry.subtitle === "string" ? fixText(entry.subtitle).slice(0, 240) : undefined,
      url: normalizeUrl(entry.url),
      kind: isStreamKind(entry.kind) ? entry.kind : guessKind(entry.url),
      album: typeof entry.album === "string" ? fixText(entry.album).slice(0, 200) : undefined,
      logo: safeImage(entry.logo),
      genre: typeof entry.genre === "string" ? fixText(entry.genre).slice(0, 120) : undefined,
      duration: finiteNumber(entry.duration) && entry.duration >= 0 ? entry.duration : undefined,
      size: finiteNumber(entry.size) && entry.size >= 0 ? entry.size : undefined,
      note: typeof entry.note === "string" ? fixText(entry.note).slice(0, 1000) : undefined,
      local: entry.local === true,
      date: typeof entry.date === "string" ? entry.date.slice(0, 80) : undefined,
      addedAt: finiteNumber(entry.addedAt) ? entry.addedAt : Date.now(),
    };
    const at = indexes.get(item.id);
    if (at === undefined) {
      indexes.set(item.id, items.length);
      items.push(item);
    } else items[at] = item;
  }

  let follow: Playlist["follow"];
  if (isRecord(value.follow) && finiteNumber(value.follow.showId)) {
    const rawAutoDl = value.follow.autoDownload;
    const autoDownload = rawAutoDl === "latest-1" || rawAutoDl === "latest-3" || rawAutoDl === "off" ? rawAutoDl : undefined;
    const unseenIds = Array.isArray(value.follow.unseenIds)
      ? value.follow.unseenIds.filter((x): x is string => typeof x === "string" && x.length > 0).slice(0, 100)
      : undefined;
    follow = {
      showId: value.follow.showId,
      country: typeof value.follow.country === "string" ? value.follow.country : "",
      name: typeof value.follow.name === "string" ? fixText(value.follow.name).slice(0, 240) : "",
      artist: typeof value.follow.artist === "string" ? fixText(value.follow.artist).slice(0, 240) : "",
      art: safeImage(value.follow.art) ?? "",
      genre: typeof value.follow.genre === "string" ? fixText(value.follow.genre).slice(0, 120) : "",
      checkedAt: finiteNumber(value.follow.checkedAt) ? value.follow.checkedAt : 0,
      ...(typeof value.follow.autoCheck === "boolean" ? { autoCheck: value.follow.autoCheck } : {}),
      ...(autoDownload ? { autoDownload } : {}),
      ...(unseenIds?.length ? { unseenIds } : {}),
    };
  }

  const now = Date.now();
  return {
    id: value.id,
    name: typeof value.name === "string" ? fixText(value.name).trim().slice(0, 80) || "Плейлист" : "Плейлист",
    desc: typeof value.desc === "string" ? fixText(value.desc).slice(0, 2000) : "",
    cover: safeImage(value.cover),
    items,
    follow,
    createdAt: finiteNumber(value.createdAt) ? value.createdAt : now,
    updatedAt: finiteNumber(value.updatedAt) ? value.updatedAt : finiteNumber(value.createdAt) ? value.createdAt : 0,
  };
}

function mergePlaylist(existing: Playlist, incoming: Playlist, preferIncoming: boolean): Playlist {
  const primary = preferIncoming ? incoming : existing;
  const secondary = preferIncoming ? existing : incoming;
  const items = [...primary.items];
  const indexes = new Map(items.map((item, index) => [item.id, index]));
  for (const item of secondary.items) {
    const at = indexes.get(item.id);
    if (at === undefined) {
      indexes.set(item.id, items.length);
      items.push(item);
    }
  }
  return {
    ...secondary,
    ...primary,
    id: existing.id,
    cover: primary.cover ?? secondary.cover,
    items,
    createdAt: Math.min(existing.createdAt, incoming.createdAt),
    updatedAt: Math.max(existing.updatedAt, incoming.updatedAt),
  };
}

export async function importJSON(text: string, options: ImportJSONOptions = {}): Promise<ImportJSONResult> {
  const parsed: unknown = JSON.parse(text);
  const data = isRecord(parsed) ? parsed : null;
  const arr: unknown = Array.isArray(parsed) ? parsed : data?.stations;
  // Аудит №64: частичная копия без станций (плейлисты/треки/сессии/прогресс) тоже импортируется
  const stationsArr: unknown[] = Array.isArray(arr) ? arr : [];

  const existingStations = await db.stations.toArray();
  const have = new Map(existingStations.map((s) => [s.url, s.id]));
  const byStationId = new Map(existingStations.map((s) => [s.id, s]));
  const bySyncId = new Map(existingStations.filter((s) => s.syncId).map((s) => [s.syncId!, s.id]));
  const idMap = new Map<string, string>();
  const list: Station[] = [];
  const incomingStationIds = new Set<string>();

  for (const value of stationsArr) {
    if (!isRecord(value) || typeof value.url !== "string" || !validUrl(value.url)) continue;
    const url = normalizeUrl(value.url);
    const sourceId = typeof value.id === "string" && value.id.trim() ? value.id : undefined;
    const sourceSyncId = typeof value.syncId === "string" && value.syncId.trim() ? value.syncId : sourceId;
    const kind = isStreamKind(value.kind) ? value.kind : guessKind(url);
    const draft: Draft = {
      name: typeof value.name === "string" ? value.name : undefined,
      url,
      kind,
      genre: typeof value.genre === "string" ? value.genre : undefined,
      mood: typeof value.mood === "string" ? value.mood : undefined,
      city: typeof value.city === "string" ? value.city : undefined,
      tags: Array.isArray(value.tags) ? value.tags.filter((tag): tag is string => typeof tag === "string") : [],
      icon: typeof value.icon === "string" ? value.icon : undefined,
      logo: typeof value.logo === "string" ? value.logo : undefined,
      note: typeof value.note === "string" ? value.note : undefined,
      bitrate: finiteNumber(value.bitrate) ? value.bitrate : undefined,
      // Для облака отсутствие groupIds у более новой копии = «станция ни в одной папке».
      groupIds: Array.isArray(value.groupIds)
        ? [...new Set(value.groupIds.filter((g): g is string => typeof g === "string" && !!g.trim()))]
        : options.updateExisting
          ? []
          : undefined,
    };

    const matchByUrl = have.get(url);
    const existingId = matchByUrl ?? (sourceSyncId ? bySyncId.get(sourceSyncId) : undefined) ?? (sourceId && byStationId.has(sourceId) ? sourceId : undefined);
    if (existingId) {
      const existing = (await db.stations.get(existingId)) ?? byStationId.get(existingId);
      const targetSyncId = options.updateExisting ? sourceSyncId ?? existing?.syncId : existing?.syncId ?? sourceSyncId;
      const metadataIsNewer = !!(existing && options.updateExisting && finiteNumber(value.updatedAt) && value.updatedAt > existing.updatedAt);
      const resumeAt = finiteNumber(value.resumeUpdatedAt) ? value.resumeUpdatedAt : null;
      const resumeIsNewer = !!(existing && existing.url === url && options.updateExisting && resumeAt !== null && resumeAt > (existing.resumeUpdatedAt ?? 0));
      const mergedPlays = existing ? Math.max(existing.plays, finiteNumber(value.plays) ? Math.max(0, value.plays) : 0) : 0;
      const mergedTotalSeconds = existing ? Math.max(existing.totalSeconds, finiteNumber(value.totalSeconds) ? Math.max(0, value.totalSeconds) : 0) : 0;
      const mergedLastPlayedAt = existing ? Math.max(existing.lastPlayedAt ?? 0, finiteNumber(value.lastPlayedAt) ? value.lastPlayedAt : 0) || undefined : undefined;
      if (sourceId) idMap.set(sourceId, existingId);
      if (sourceSyncId) idMap.set(sourceSyncId, existingId);
      if (existing) {
        let merged = existing;
        const patch: Partial<Station> = {};
        if (metadataIsNewer) {
          merged = draftToStation(draft, existing);
          merged.id = existing.id;
          merged.syncId = targetSyncId;
          merged.updatedAt = value.updatedAt as number;
          merged.favorite = typeof value.favorite === "boolean" ? value.favorite : existing.favorite;
          merged.createdAt = Math.min(existing.createdAt, finiteNumber(value.createdAt) ? value.createdAt : existing.createdAt);
          merged.plays = mergedPlays;
          merged.totalSeconds = mergedTotalSeconds;
          merged.lastPlayedAt = mergedLastPlayedAt;
          merged.demo = typeof value.demo === "boolean" ? value.demo : existing.demo;
          merged.health = existing.health; // health is device-local and must not be overwritten by cloud data
          if (existing.url !== url) {
            delete merged.resumePos;
            delete merged.resumeUpdatedAt;
          }
          if (have.get(existing.url) === existingId && existing.url !== url) have.delete(existing.url);
        }
        if (!metadataIsNewer) {
          if (mergedPlays > existing.plays) {
            merged = { ...merged, plays: mergedPlays };
            patch.plays = mergedPlays;
          }
          if (mergedTotalSeconds > existing.totalSeconds) {
            merged = { ...merged, totalSeconds: mergedTotalSeconds };
            patch.totalSeconds = mergedTotalSeconds;
          }
          if (mergedLastPlayedAt !== existing.lastPlayedAt) {
            merged = { ...merged, lastPlayedAt: mergedLastPlayedAt };
            patch.lastPlayedAt = mergedLastPlayedAt;
          }
        }
        if (resumeIsNewer) {
          const resumePos = finiteNumber(value.resumePos) ? Math.max(0, value.resumePos) : merged.resumePos;
          merged = { ...merged, resumePos, resumeUpdatedAt: resumeAt! };
          patch.resumePos = resumePos;
          patch.resumeUpdatedAt = resumeAt!;
        }
        if (!metadataIsNewer && targetSyncId && existing.syncId !== targetSyncId) {
          merged = { ...merged, syncId: targetSyncId };
          patch.syncId = targetSyncId;
        }
        if (metadataIsNewer) await db.stations.put(merged);
        else if (Object.keys(patch).length) await db.stations.update(existingId, patch);
        if (existing.syncId && existing.syncId !== merged.syncId && bySyncId.get(existing.syncId) === existingId) bySyncId.delete(existing.syncId);
        byStationId.set(existingId, merged);
        if (merged.syncId) bySyncId.set(merged.syncId, existingId);
      }
      have.set(url, existingId);
      incomingStationIds.add(existingId);
      continue;
    }

    const station = draftToStation(draft);
    if (sourceId && !byStationId.has(sourceId) && !incomingStationIds.has(sourceId)) station.id = sourceId;
    station.syncId = sourceSyncId ?? station.syncId ?? station.id;
    station.favorite = value.favorite === true;
    station.createdAt = finiteNumber(value.createdAt) ? value.createdAt : station.createdAt;
    station.updatedAt = finiteNumber(value.updatedAt) ? value.updatedAt : station.updatedAt;
    station.plays = finiteNumber(value.plays) ? Math.max(0, value.plays) : 0;
    station.totalSeconds = finiteNumber(value.totalSeconds) ? Math.max(0, value.totalSeconds) : 0;
    station.lastPlayedAt = finiteNumber(value.lastPlayedAt) ? value.lastPlayedAt : undefined;
    station.resumePos = finiteNumber(value.resumePos) ? Math.max(0, value.resumePos) : undefined;
    station.resumeUpdatedAt = finiteNumber(value.resumeUpdatedAt) ? value.resumeUpdatedAt : undefined;
    have.set(url, station.id);
    byStationId.set(station.id, station);
    if (station.syncId) bySyncId.set(station.syncId, station.id);
    incomingStationIds.add(station.id);
    if (sourceId) idMap.set(sourceId, station.id);
    if (sourceSyncId) idMap.set(sourceSyncId, station.id);
    list.push(station);
  }
  if (list.length) await db.stations.bulkAdd(list);

  let sessions = 0;
  let events = 0;
  let tracks = 0;
  let playlists = 0;
  let progressImported = 0;

  if (data && Array.isArray(data.sessions)) {
    const existing = await db.sessions.toArray();
    const known = new Set(existing.map(sessionFingerprint));
    const bySyncId = new Map(existing.filter((s) => s.syncId && s.id !== undefined).map((s) => [s.syncId!, s]));
    const fresh: Session[] = [];
    const updates: { id: number; session: Session }[] = [];
    for (const value of data.sessions) {
      if (!isRecord(value) || typeof value.stationId !== "string" || !value.stationId.trim() || !finiteNumber(value.startedAt) || !finiteNumber(value.endedAt) || !finiteNumber(value.seconds)) continue;
      const stationId = idMap.get(value.stationId) ?? value.stationId;
      const stationName = typeof value.stationName === "string" ? value.stationName : undefined;
      // Сохраняем и записи удалённых станций: они всё ещё важны для истории и агрегированной статистики.
      const session: Session = {
        syncId: typeof value.syncId === "string" ? value.syncId : undefined,
        stationId,
        genre: typeof value.genre === "string" ? value.genre : "",
        mood: typeof value.mood === "string" ? value.mood : "",
        kind: isStreamKind(value.kind) ? value.kind : "http",
        startedAt: value.startedAt,
        endedAt: value.endedAt,
        seconds: Math.max(0, value.seconds),
        stationName,
        stationLogo: typeof value.stationLogo === "string" ? value.stationLogo : undefined,
        city: typeof value.city === "string" ? value.city : undefined,
        bitrate: finiteNumber(value.bitrate) ? value.bitrate : undefined,
        offline: typeof value.offline === "boolean" ? value.offline : undefined,
      };
      const key = sessionFingerprint(session);
      const synced = session.syncId ? bySyncId.get(session.syncId) : undefined;
      if (synced?.id !== undefined) {
        if (session.endedAt > synced.endedAt || session.seconds > synced.seconds) {
          const newer = session.endedAt >= synced.endedAt ? session : synced;
          const merged: Session = {
            ...newer,
            id: synced.id,
            endedAt: Math.max(session.endedAt, synced.endedAt),
            seconds: Math.max(session.seconds, synced.seconds),
          };
          updates.push({ id: synced.id, session: merged });
          bySyncId.set(session.syncId!, merged);
        }
        continue;
      }
      if (!known.has(key)) {
        known.add(key);
        fresh.push(session);
        if (session.syncId) bySyncId.set(session.syncId, session);
      }
    }
    for (const update of updates) {
      const { id: _id, ...session } = update.session;
      await db.sessions.update(update.id, session);
    }
    if (fresh.length) await db.sessions.bulkAdd(fresh);
    sessions = fresh.length + updates.length;
  }

  if (data && Array.isArray(data.events)) {
    const known = new Set((await db.events.toArray()).map(eventFingerprint));
    const fresh: PlayEvent[] = [];
    for (const value of data.events) {
      if (!isRecord(value) || typeof value.stationId !== "string" || !value.stationId.trim() || !finiteNumber(value.ts) || (value.type !== "error" && value.type !== "buffer")) continue;
      const stationId = idMap.get(value.stationId) ?? value.stationId;
      const stationName = typeof value.stationName === "string" ? value.stationName : undefined;
      const event: PlayEvent = {
        stationId,
        type: value.type,
        ts: value.ts,
        ms: finiteNumber(value.ms) ? Math.max(0, value.ms) : undefined,
        message: typeof value.message === "string" ? value.message : undefined,
        stationName,
      };
      const key = eventFingerprint(event);
      if (!known.has(key)) {
        known.add(key);
        fresh.push(event);
      }
    }
    if (fresh.length) await db.events.bulkAdd(fresh);
    events = fresh.length;
  }

  if (data && Array.isArray(data.tracks)) {
    for (const value of data.tracks) {
      if (!isRecord(value) || typeof value.title !== "string") continue;
      const stationId = typeof value.stationId === "string" ? (idMap.get(value.stationId) ?? value.stationId) : "";
      const source = value.source === "archive" || value.source === "radio" ? value.source : undefined;
      if (
        await saveTrack({
          title: value.title,
          artist: typeof value.artist === "string" ? value.artist : undefined,
          station: typeof value.station === "string" ? value.station : "",
          stationId,
          logo: typeof value.logo === "string" ? value.logo : undefined,
          url: typeof value.url === "string" && value.url ? value.url : undefined,
          source,
          album: typeof value.album === "string" ? value.album : undefined,
        })
      )
        tracks++;
    }
  }

  if (data && Array.isArray(data.playlists)) {
    for (const value of data.playlists) {
      const incoming = importedPlaylist(value);
      if (!incoming) continue;
      const key = `pl:${incoming.id}`;
      const current = await db.settings.get(key);
      const existing = importedPlaylist(current?.value);
      const replace = !!options.replacePlaylists && existing && incoming.updatedAt > existing.updatedAt;
      const merged = existing
        ? replace
          ? {
              ...incoming,
              id: existing.id,
              // Пользовательскую обложку не затираем, если в новой версии её просто нет.
              cover: incoming.cover ?? existing.cover,
              createdAt: Math.min(existing.createdAt, incoming.createdAt),
              updatedAt: Math.max(existing.updatedAt, incoming.updatedAt),
            }
          : mergePlaylist(existing, incoming, !!options.updateExisting && incoming.updatedAt > existing.updatedAt)
        : incoming;
      if (!existing || JSON.stringify(merged) !== JSON.stringify(existing)) {
        await setSetting(key, merged);
        playlists++;
      }
    }
  }

  if (data && Array.isArray(data.playlistProgress)) {
    for (const value of data.playlistProgress) {
      if (!isRecord(value) || typeof value.key !== "string" || !value.key.startsWith("pp:")) continue;
      const progress = value.value;
      const validProgress = (typeof progress === "number" && Number.isFinite(progress) && progress >= 0) ||
        (isRecord(progress) && finiteNumber(progress.position) && progress.position >= 0 && finiteNumber(progress.updatedAt));
      if (!validProgress) continue;
      const current = await db.settings.get(value.key);
      if (!current || progressTimestamp(progress) > progressTimestamp(current.value)) {
        await setSetting(value.key, progress);
        progressImported++;
      }
    }
  }

  // Папки каталога: реестр в JSON-копии (новый формат { folders, updatedAt } или старый массив).
  // Файл импортируем слиянием, облачную копию (updateExisting) — по времени изменения.
  const foldersImport = { merge: !options.updateExisting };
  if (data && data.folders !== undefined) {
    await applyStationFoldersDoc(Array.isArray(data.folders) ? { folders: data.folders, updatedAt: 0 } : data.folders, foldersImport);
  }
  if (data && Array.isArray(data.stationFolders)) {
    await applyStationFoldersDoc({ folders: data.stationFolders, updatedAt: 0 }, foldersImport);
  }

  return { added: list.length, sessions, events, tracks, playlists, progress: progressImported };
}
