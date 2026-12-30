import { useSyncExternalStore } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { activeDbName, db, setSetting } from "./db";
import { itemStationId, itemToStation, loadProgress } from "./playlistModel";
export { itemStationId, itemToStation, loadProgress } from "./playlistModel";
import { player } from "./player";
import { connectivity } from "./connectivity";
import { downloadVod, reconcileOfflineCache, removeVod } from "./offline";
import { isLanUrl, uid } from "./templates";
import { gotoPlaylist } from "./picker";
import { toast } from "./toast";
import type { FallbackInfo, Playlist, PlaylistFollow, PlaylistItem, PodcastAutoDownloadMode, Station } from "./types";
import { snapshotImage } from "./images";
import { markSyncKey } from "./syncBus";
import { playlistDocKey } from "./syncKeys";
import { artworkUrl, isPlaceholderArtwork } from "./artwork";
import { fixText } from "./text";
import { proxiedLogoUrl } from "./stationLogo";

/**
 * Плейлисты: серии подкастов, песни, файлы с устройства и обычные станции в одном списке.
 * Хранятся в таблице настроек аккаунта (ключи «pl:<id>»), поэтому уходят в резервную копию и
 * переносятся при регистрации вместе с остальными данными.
 */

const PL = "pl:";
const PP = "pp:";
const coverMigrations = new Set<string>();

function usableArtwork(value?: string | null): string | undefined {
  const cleaned = artworkUrl(value);
  if (cleaned) return cleaned;
  // services/img — штатный thumb тира Archive: у аудио-релизов это часто НАСТОЯЩАЯ
  // обложка. Храним как same-origin прокси (волна/превью отсеет пиксельный детектор
  // Cover при рендере — тогда останется фирменная плитка).
  const raw = value?.trim();
  if (raw && /archive\.org\/services\/img\//i.test(raw)) return proxiedLogoUrl(raw) || undefined;
  return undefined;
}

export const localUrl = (itemId: string) => `https://local.pocket-radio.invalid/${encodeURIComponent(itemId)}`;

/* ------------------------------------ хранилище ------------------------------------ */

let prevPlDb = "";
let prevPlCache = new Map<string, { raw: Playlist; normalized: Playlist }>();

function sameRawFollow(a?: PlaylistFollow, b?: PlaylistFollow): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.showId !== b.showId ||
    a.country !== b.country ||
    a.name !== b.name ||
    a.artist !== b.artist ||
    a.art !== b.art ||
    a.genre !== b.genre ||
    a.checkedAt !== b.checkedAt ||
    a.autoCheck !== b.autoCheck ||
    a.autoDownload !== b.autoDownload
  ) {
    return false;
  }
  const au = a.unseenIds;
  const bu = b.unseenIds;
  if (au === bu) return true;
  if (!au || !bu || au.length !== bu.length) return false;
  for (let i = 0; i < au.length; i++) if (au[i] !== bu[i]) return false;
  return true;
}

function sameRawPlaylist(a: Playlist, b: Playlist): boolean {
  if (
    a.id !== b.id ||
    a.name !== b.name ||
    a.desc !== b.desc ||
    a.cover !== b.cover ||
    a.createdAt !== b.createdAt ||
    a.updatedAt !== b.updatedAt ||
    !sameRawFollow(a.follow, b.follow)
  ) {
    return false;
  }
  const ai = a.items ?? [];
  const bi = b.items ?? [];
  if (ai.length !== bi.length) return false;
  for (let i = 0; i < ai.length; i++) {
    const x = ai[i];
    const y = bi[i];
    if (
      x.id !== y.id ||
      x.title !== y.title ||
      x.subtitle !== y.subtitle ||
      x.url !== y.url ||
      x.kind !== y.kind ||
      x.logo !== y.logo ||
      x.duration !== y.duration ||
      x.size !== y.size ||
      x.date !== y.date ||
      x.album !== y.album ||
      x.genre !== y.genre ||
      x.note !== y.note ||
      x.local !== y.local ||
      x.addedAt !== y.addedAt
    ) {
      return false;
    }
  }
  return true;
}

async function loadAll(): Promise<Playlist[]> {
  try {
    const scope = activeDbName();
    if (scope !== prevPlDb) {
      prevPlDb = scope;
      prevPlCache = new Map();
    }
    const rows = await db.settings.where(":id").startsWith(PL).toArray();
    const rawByKey = new Map<string, Playlist>();
    const nextCache = new Map<string, { raw: Playlist; normalized: Playlist }>();
    const lists: Playlist[] = [];
    for (const r of rows) {
      const rawVal = r?.value as Playlist | null | undefined;
      if (!rawVal || typeof rawVal !== "object" || typeof rawVal.id !== "string" || !rawVal.id) continue;
      rawByKey.set(r.key, rawVal);
      const hit = prevPlCache.get(rawVal.id);
      if (hit && sameRawPlaylist(hit.raw, rawVal)) {
        nextCache.set(rawVal.id, hit);
        lists.push(hit.normalized);
        continue;
      }
      const normalized = normalizePlaylist(rawVal);
      nextCache.set(rawVal.id, { raw: rawVal, normalized });
      lists.push(normalized);
    }
    lists.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    prevPlCache = nextCache;
    // Старые плейлисты получают одну главную обложку с первого трека и пытаются сохранить её локально.
    for (const p of lists) {
      if (!p.cover) scheduleCoverLookup(p);
      if (!p.cover || coverMigrations.has(p.id)) continue;
      const raw = rawByKey.get(PL + p.id);
      if (raw?.cover) continue;
      coverMigrations.add(p.id);
      const candidate = p.cover;
      // loadAll может вызываться внутри Dexie liveQuery; откладываем запись до закрытия read-транзакции.
      setTimeout(() => {
        if (scope !== activeDbName()) {
          coverMigrations.delete(p.id);
          return;
        }
        void mutate(p.id, (current) => {
          if (!current.cover) current.cover = candidate;
        })
          .then(() => snapshotPlaylistCover(p.id, candidate))
          .catch(() => coverMigrations.delete(p.id));
      }, 0);
    }
    return lists;
  } catch (err) {
    console.warn("[playlists] loadAll fallback:", err);
    return Array.from(prevPlCache.values(), (v) => v.normalized);
  }
}

export const listPlaylists = loadAll;

export function usePlaylists(): Playlist[] | undefined {
  return useLiveQuery(loadAll, []);
}

export async function getPlaylist(id: string): Promise<Playlist | undefined> {
  const r = await db.settings.get(PL + id);
  const val = r?.value as Playlist | null | undefined;
  return val && typeof val === "object" && typeof val.id === "string" ? normalizePlaylist(val) : undefined;
}

const save = (p: Playlist) => setSetting(PL + p.id, p);

/** Сохраняет сетевую обложку в playlist data, но не перезаписывает выбор пользователя. */
/**
 * Старые плейлисты, собранные до передачи обложек в пикер, не имеют ни cover,
 * ни логотипов у треков (их вырезал санитайзер на записи). Если треки ведут на
 * archive.org/download/{id}/ — один запрос ensureAlbumMeta достаёт настоящую
 * обложку релиза и вписывает её (и трекам — для мозаики) навсегда.
 */
const coverLookups = new Set<string>();

function scheduleCoverLookup(p: Playlist): void {
  if (coverLookups.has(p.id)) return;
  const archiveId = p.items
    .map((item) => /archive\.org\/download\/([^/]+)\//i.exec(item.url ?? "")?.[1] ?? "")
    .find(Boolean);
  if (!archiveId) return;
  coverLookups.add(p.id);
  setTimeout(() => {
    void import("./archive")
      .then((m) => m.ensureAlbumMeta(archiveId))
      .then((meta) => {
        const cover = usableArtwork(meta.cover);
        if (!cover) return;
        return mutate(p.id, (current) => {
          if (current.cover) return;
          current.cover = cover;
          for (const item of current.items) if (!item.logo) item.logo = cover;
        });
      })
      .catch(() => coverLookups.delete(p.id));
  }, 1500);
}

function snapshotPlaylistCover(id: string, source: string): void {
  if (!source || source.startsWith("data:") || isPlaceholderArtwork(source)) return;
  void snapshotImage(source)
    .then(async (cover) => {
      if (cover === source) return;
      const current = await getPlaylist(id);
      if (current?.cover === source) await updatePlaylist(id, { cover });
    })
    .catch(() => undefined);
}

async function mutate(id: string, fn: (p: Playlist) => void): Promise<void> {
  await db.transaction("rw", db.settings, async () => {
    const p = await getPlaylist(id);
    if (!p) return;
    fn(p);
    p.updatedAt = Date.now();
    await save(p);
  });
}

function dedupe(items: PlaylistItem[] | undefined | null): PlaylistItem[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  return items
    .filter((i): i is PlaylistItem => !!i && typeof i === "object" && typeof i.id === "string" && i.id.length > 0)
    .map((i) => ({
      ...i,
      title: fixText(i.title),
      subtitle: fixText(i.subtitle) || undefined,
      note: fixText(i.note) || undefined,
      album: fixText(i.album) || undefined,
      genre: fixText(i.genre) || undefined,
      logo: usableArtwork(i.logo),
    }))
    .filter((i) => !seen.has(i.id) && !!seen.add(i.id));
}

function normalizeFollow(follow?: PlaylistFollow): PlaylistFollow | undefined {
  if (!follow) return undefined;
  const autoDownload: PodcastAutoDownloadMode | undefined =
    follow.autoDownload === "latest-1" || follow.autoDownload === "latest-3" || follow.autoDownload === "off"
      ? follow.autoDownload
      : undefined;
  const unseenIds = Array.isArray(follow.unseenIds)
    ? Array.from(new Set(follow.unseenIds.filter((id): id is string => typeof id === "string" && id.length > 0))).slice(0, 100)
    : undefined;
  return {
    ...follow,
    name: fixText(follow.name),
    artist: fixText(follow.artist),
    genre: fixText(follow.genre),
    art: usableArtwork(follow.art) ?? "",
    ...(typeof follow.autoCheck === "boolean" ? { autoCheck: follow.autoCheck } : {}),
    ...(autoDownload ? { autoDownload } : {}),
    ...(unseenIds?.length ? { unseenIds } : { unseenIds: undefined }),
  };
}

function normalizePlaylist(playlist: Playlist): Playlist {
  const items = dedupe(playlist.items ?? []);
  const follow = normalizeFollow(playlist.follow);
  return {
    ...playlist,
    name: fixText(playlist.name),
    desc: fixText(playlist.desc),
    cover: usableArtwork(playlist.cover) || usableArtwork(follow?.art) || items.find((item) => item.logo)?.logo,
    items,
    follow,
  };
}

export async function createPlaylist(name: string, items: PlaylistItem[] = [], extra: { desc?: string; follow?: PlaylistFollow; cover?: string } = {}): Promise<Playlist> {
  const now = Date.now();
  const normalizedItems = dedupe(items);
  const candidate =
    usableArtwork(extra.cover) || usableArtwork(extra.follow?.art) || normalizedItems.map((item) => usableArtwork(item.logo)).find(Boolean);
  const follow = normalizeFollow(extra.follow);
  const p: Playlist = {
    id: uid(),
    name: fixText(name).trim().slice(0, 80) || "Новый плейлист",
    desc: fixText(extra.desc).trim(),
    cover: candidate,
    items: normalizedItems,
    follow,
    createdAt: now,
    updatedAt: now,
  };
  await save(p);
  // Автоматически используем только реальную обложку из доверенного источника; подозрительные thumbs пропускаются.
  if (candidate) snapshotPlaylistCover(p.id, candidate);
  return p;
}

export async function updatePlaylist(id: string, patch: { name?: string; desc?: string; cover?: string | null }): Promise<void> {
  await mutate(id, (p) => {
    if (patch.name !== undefined) p.name = fixText(patch.name).trim().slice(0, 80) || p.name;
    if (patch.desc !== undefined) p.desc = fixText(patch.desc).trim();
    if (patch.cover !== undefined) p.cover = usableArtwork(patch.cover);
  });
}

/** Добавляет треки; уже имеющиеся пропускает. Возвращает, сколько добавлено. */
export async function addItems(id: string, items: PlaylistItem[], extra: { cover?: string } = {}): Promise<number> {
  let added = 0;
  let coverCandidate: string | undefined;
  await mutate(id, (p) => {
    const have = new Set(p.items.map((i) => i.id));
    const fresh = dedupe(items).filter((i) => !have.has(i.id));
    added = fresh.length;
    p.items = [...p.items, ...fresh];
    if (!p.cover) {
      coverCandidate = usableArtwork(extra.cover) ?? fresh.map((i) => usableArtwork(i.logo)).find(Boolean);
      if (coverCandidate) p.cover = coverCandidate;
    }
  });
  if (coverCandidate) snapshotPlaylistCover(id, coverCandidate);
  return added;
}

export async function removeItem(id: string, itemId: string): Promise<void> {
  const removed = (await getPlaylist(id))?.items.find((item) => item.id === itemId);
  await mutate(id, (p) => {
    p.items = p.items.filter((i) => i.id !== itemId);
  });
  setTimeout(() => void gcUnusedPlaylistAudio(removed ? [removed] : []), 9000);
}

export async function moveItem(id: string, itemId: string, dir: -1 | 1): Promise<void> {
  await mutate(id, (p) => {
    const i = p.items.findIndex((x) => x.id === itemId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= p.items.length) return;
    const next = [...p.items];
    [next[i], next[j]] = [next[j], next[i]];
    p.items = next;
  });
}

/** Атомарно переставляет трек на новую позицию за одну запись в хранилище. */
export async function reorderItem(id: string, fromIndex: number, toIndex: number): Promise<void> {
  await mutate(id, (p) => {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= p.items.length || toIndex >= p.items.length) return;
    const next = [...p.items];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    p.items = next;
  });
}

/** Удаляет плейлист и возвращает его, чтобы можно было отменить; неиспользуемые загрузки очищаются позже. */
export async function deletePlaylist(id: string): Promise<Playlist | undefined> {
  const p = await getPlaylist(id);
  if (!p) return undefined;
  await db.settings.delete(PL + id);
  markSyncKey(playlistDocKey(id));
  // Оставляем время на «Отменить»; общие с другими плейлистами загрузки GC сохранит.
  setTimeout(() => void gcUnusedPlaylistAudio(p.items), 9000);
  return p;
}

export async function restorePlaylist(p: Playlist): Promise<void> {
  await save(p);
  markSyncKey(playlistDocKey(p.id));
}

/** Удаляет из кэша аудио всех треков «pli:», которые больше не используются ни одним плейлистом. */
export async function gcUnusedPlaylistAudio(extraItems: PlaylistItem[] = []): Promise<void> {
  const scope = activeDbName();
  try {
    const [lists, offline] = await Promise.all([loadAll(), db.offline.toArray()]);
    if (scope !== activeDbName()) return;
    const used = new Set(lists.flatMap((p) => p.items.map((i) => itemStationId(i.id))));
    const urls = new Map(lists.flatMap((p) => p.items.map((i) => [itemStationId(i.id), i.url] as const)));
    for (const item of extraItems) urls.set(itemStationId(item.id), item.url);
    for (const item of offline) {
      if (scope !== activeDbName()) return;
      if (item.stationId.startsWith("pli:") && !used.has(item.stationId)) {
        // Удаляем и новый изолированный ключ, и legacy URL-ключ, если он сохранился.
        await removeVod({ id: item.stationId, url: urls.get(item.stationId) ?? "" });
      }
    }
  } catch {
    /* хранилище недоступно */
  }
}

/* ---------------------------------- прогресс по трекам ---------------------------------- */

// Современный формат хранит время изменения для безопасного объединения прогресса между устройствами.
// Старые числовые значения по-прежнему читаются в loadProgress и импортируются как legacy.
player.setProgressSink((st, pos) => {
  if (st.id.startsWith("pli:")) void setSetting(PP + st.id, { position: Math.max(0, Math.floor(pos)), updatedAt: Date.now() });
});

/* ------------------------------------ преобразования ------------------------------------ */

export function stationToItem(s: Station): PlaylistItem {
  return {
    id: s.id.startsWith("pli:") ? s.id.slice(4) : s.id,
    title: s.name,
    subtitle: [s.genre, s.city].filter(Boolean).join(" · ") || undefined,
    url: s.url,
    kind: s.kind,
    logo: s.logo,
    genre: s.genre || undefined,
    note: s.note || undefined,
    addedAt: Date.now(),
  };
}

/** Адрес-заглушка локального файла устройства (`https://local.pocket-radio.invalid/...`). */
export const isLocalDeviceUrl = (url?: string | null): boolean =>
  /^https?:\/\/local\.pocket-radio\.invalid\//i.test(url ?? "");

export const isLocalItem = (i: Pick<PlaylistItem, "local" | "url">): boolean =>
  Boolean(i.local || isLocalDeviceUrl(i.url));

/** Локальный трек, добавленный на другом устройстве и ещё не привязанный в кэше этого браузера. */
export function isMissingLocalItem(i: Pick<PlaylistItem, "id" | "local" | "url">, off: Set<string>): boolean {
  return isLocalItem(i) && !off.has(itemStationId(i.id));
}

/** Обновляет недостающие метаданные трека во всех плейлистах после привязки файла на новом устройстве. */
export async function enrichLinkedItemMeta(
  itemId: string,
  patch: { duration?: number; logo?: string; subtitle?: string; album?: string }
): Promise<void> {
  if (!patch.duration && !patch.logo && !patch.subtitle && !patch.album) return;
  const all = await loadAll();
  for (const pl of all) {
    if (!pl.items.some((x) => x.id === itemId)) continue;
    await mutate(pl.id, (cur) => {
      cur.items = cur.items.map((it) => {
        if (it.id !== itemId) return it;
        return {
          ...it,
          duration: it.duration ?? patch.duration,
          logo: it.logo || usableArtwork(patch.logo),
          subtitle: it.subtitle || (patch.subtitle ? fixText(patch.subtitle) : undefined),
          album: it.album || (patch.album ? fixText(patch.album) : undefined),
        };
      });
      if (!cur.cover && patch.logo) cur.cover = usableArtwork(patch.logo);
    });
  }
}

/** Можно ли включить трек без интернета. */
export function playableOffline(i: PlaylistItem, off: Set<string>): boolean {
  // И свои файлы, и скачанные эпизоды лежат в Cache API; признак local сам по себе кэша не гарантирует.
  if (isLocalItem(i) || i.kind === "vod") return off.has(itemStationId(i.id));
  return i.kind === "lan" || isLanUrl(i.url);
}

export function playlistSeconds(p: Pick<Playlist, "items">): number {
  return p.items.reduce((a, i) => a + (i.duration ?? 0), 0);
}

export async function exportPlaylistM3U(p: Playlist): Promise<string> {
  const { exportM3U } = await import("./m3u");
  return exportM3U(p.items.filter((i) => !isLocalItem(i)).map((i) => itemToStation(i)));
}

/* -------------------------------------- воспроизведение -------------------------------------- */

const shuffled = <T,>(a: T[]): T[] => {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
};

/** Включает плейлист как очередь: треки идут друг за другом, файлы с чужого устройства мягко пропускаются без ошибок. */
export async function playPlaylist(pl: Playlist, o: { startId?: string; shuffle?: boolean; fallback?: FallbackInfo } = {}): Promise<void> {
  const progressIds =
    pl.items.length > 80 && !o.shuffle
      ? [o.startId || pl.items[0]?.id].filter((id): id is string => !!id)
      : pl.items.length > 80
        ? []
        : pl.items.map((i) => i.id);
  const [offlineRows, prog] = await Promise.all([
    db.offline.toArray(),
    progressIds.length ? loadProgress(progressIds) : Promise.resolve(new Map<string, number>()),
  ]);
  const off = new Set(offlineRows.map((x) => x.stationId));
  const online = connectivity.isOnline();
  const missingLocal = pl.items.filter((i) => isMissingLocalItem(i, off));
  const availableOnDevice = pl.items.filter((i) => !isMissingLocalItem(i, off));
  let items = online ? availableOnDevice : availableOnDevice.filter((i) => playableOffline(i, off));

  if (!items.length) {
    if (missingLocal.length > 0 && missingLocal.length === pl.items.length) {
      toast("Файлы этого плейлиста добавлены на другом устройстве — привяжите их на этом устройстве", "info");
      return;
    }
    if (!online && missingLocal.length > 0) {
      toast("Нет сети, а локальные файлы этого плейлиста остались на другом устройстве", "info");
      return;
    }
    toast(pl.items.length ? "Нет сети, а в плейлисте нет скачанных треков. Скачайте их заранее" : "В плейлисте пока пусто", "info");
    return;
  }

  const requestedMissing = o.startId ? missingLocal.find((i) => i.id === o.startId) : undefined;
  if (requestedMissing) {
    toast(`«${requestedMissing.title}» на другом устройстве — пропускаем`, "info");
  } else if (!online && items.length < availableOnDevice.length) {
    toast(`Без сети доступно ${items.length} из ${pl.items.length} треков`, "info");
  } else if (missingLocal.length > 0 && !o.startId) {
    toast(`Пропущено файлов с другого устройства: ${missingLocal.length}`, "info");
  }

  if (o.shuffle) items = shuffled(items);
  const cover = artworkUrl(pl.cover) || artworkUrl(pl.follow?.art);
  const stations = items.map((i) => itemToStation({ ...i, logo: artworkUrl(i.logo) || cover }, prog.get(i.id)));
  const startSid = o.startId ? itemStationId(o.startId) : null;
  const start = (startSid && stations.find((s) => s.id === startSid)) || stations[0];
  player.pin(stations);
  await player.play(start, stations.map((s) => s.id), { fallback: o.fallback, sourcePlaylistId: pl.id, sourceContext: { kind: "playlist", title: pl.name } });
}

/* ------------------------------------ скачивание офлайн ------------------------------------ */

export interface DlState {
  running: boolean;
  playlistId: string | null;
  label: string;
  done: number;
  total: number;
  failed: number;
  current: string;
  pct: number;
}

const IDLE: DlState = { running: false, playlistId: null, label: "", done: 0, total: 0, failed: 0, current: "", pct: 0 };
let dl: DlState = IDLE;
let ctl: AbortController | null = null;
const dlSubs = new Set<() => void>();

function setDl(next: DlState) {
  dl = next;
  dlSubs.forEach((f) => f());
}

export function useDownloads(): DlState {
  return useSyncExternalStore(
    (f) => {
      dlSubs.add(f);
      return () => {
        dlSubs.delete(f);
      };
    },
    () => dl
  );
}

export function cancelDownloads() {
  ctl?.abort();
}

/** Сколько треков из списка ещё можно скачать. */
export function downloadable(items: PlaylistItem[], off: Set<string>): PlaylistItem[] {
  return items.filter((i) => !isLocalItem(i) && i.kind === "vod" && !off.has(itemStationId(i.id)));
}

/** Скачивает треки в офлайн-хранилище по одному. Работает в фоне, пока приложение открыто. */
export async function downloadItems(playlistId: string, items: PlaylistItem[], label: string): Promise<void> {
  if (dl.running) {
    toast("Уже идёт скачивание — дождитесь окончания или остановите его", "info");
    return;
  }
  if (!connectivity.isOnline()) {
    toast("Нет интернета: скачать сейчас нельзя", "error");
    return;
  }
  await reconcileOfflineCache();
  const off = new Set((await db.offline.toArray()).map((o) => o.stationId));
  const todo = downloadable(items, off);
  if (!todo.length) {
    toast("Всё уже скачано", "ok");
    return;
  }
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* необязательно */
  }
  if (dl.running) { toast("Уже идёт скачивание", "info"); return; }
  const ac = new AbortController();
  ctl = ac;
  setDl({ running: true, playlistId, label, done: 0, total: todo.length, failed: 0, current: "", pct: 0 });
  let quota = false;
  let failure = "";
  for (const it of todo) {
    if (ac.signal.aborted) break;
    setDl({ ...dl, current: it.title, pct: 0 });
    try {
      await downloadVod(
        itemToStation(it),
        (loaded, total) => {
          const pct = total ? loaded / total : 0;
          if (Math.abs(pct - dl.pct) >= 0.01) setDl({ ...dl, pct });
        },
        ac.signal
      );
      setDl({ ...dl, done: dl.done + 1, pct: 0 });
    } catch (e) {
      const err = e as Error;
      if (err.name === "AbortError") break;
      if (err.name === "QuotaExceededError") {
        quota = true;
        break;
      }
      failure ||= /fetch|network|load failed/i.test(err.message) ? "Нет связи с источником или сервер запрещает скачивание" : err.message || "Не удалось сохранить аудио";
      setDl({ ...dl, failed: dl.failed + 1 });
    }
  }
  const fin = dl;
  const aborted = ac.signal.aborted;
  ctl = null;
  setDl(IDLE);
  // Скачивание могло завершиться уже после удаления трека/плейлиста.
  await gcUnusedPlaylistAudio(todo);
  if (quota) toast("Не хватило места на устройстве. Удалите лишнее в Настройки → Данные", "error");
  else if (aborted) toast(`Скачивание остановлено: готово ${fin.done} из ${fin.total}`, "info");
  else if (fin.failed) toast(`Скачано ${fin.done}, не удалось ${fin.failed}. ${failure}`, "error");
  else toast(`Готово: скачано ${fin.done} — теперь это работает без интернета`, "ok");
}

/** Удаляет загрузки этого плейлиста, сохраняя файл, если тот же трек нужен другому плейлисту. */
export async function removeOffline(items: PlaylistItem[], playlistId: string): Promise<number> {
  const lists = await listPlaylists();
  const usedElsewhere = new Set(
    lists.filter((playlist) => playlist.id !== playlistId).flatMap((playlist) => playlist.items.map((item) => itemStationId(item.id)))
  );
  let removed = 0;
  for (const item of items) {
    if (item.local) continue;
    const id = itemStationId(item.id);
    if (usedElsewhere.has(id)) continue;
    await removeVod({ id, url: item.url });
    removed++;
  }
  return removed;
}

/* ------------------------------------ подписки на подкасты ------------------------------------ */

/**
 * Подтягивает метаданные новых серий подписки и кладёт их в начало списка БЕЗ скачивания аудио по умолчанию.
 * Скачивание MP3 включается исключительно при явном выборе `follow.autoDownload` ("latest-1" | "latest-3").
 */
export async function refreshFollow(
  p: Playlist,
  opts: { markUnseen?: boolean; honorAutoDownload?: boolean; dataSaver?: boolean } = {}
): Promise<number> {
  const f = p.follow;
  if (!f) return 0;
  // podcasts/sources грузим лениво: они нужны только при обновлении подписки, а playlists.ts попадает в стартовый чанк.
  const { episodeToItem, showEpisodes } = await import("./podcasts");
  const eps = await showEpisodes({ id: f.showId, name: f.name, artist: f.artist, art: f.art, genre: f.genre, episodes: 0 }, f.country, undefined, 60);
  let fresh: ReturnType<typeof episodeToItem>[] = [];
  let coverCandidate: string | undefined;
  let autoDlMode: PodcastAutoDownloadMode = f.autoDownload ?? "off";
  await mutate(p.id, (pl) => {
    const have = new Set(pl.items.map((i) => i.id));
    fresh = eps.filter((e) => !have.has(e.id)).map(episodeToItem);
    pl.items = [...fresh, ...pl.items];
    if (!pl.cover && f.art) {
      pl.cover = f.art;
      coverCandidate = f.art;
    }
    if (pl.follow) {
      pl.follow.checkedAt = Date.now();
      autoDlMode = pl.follow.autoDownload ?? "off";
      if (opts.markUnseen && fresh.length > 0) {
        const merged = [...fresh.map((i) => i.id), ...(pl.follow.unseenIds ?? [])];
        pl.follow.unseenIds = Array.from(new Set(merged)).slice(0, 100);
      }
    }
  });
  if (coverCandidate) snapshotPlaylistCover(p.id, coverCandidate);

  if (opts.honorAutoDownload && !opts.dataSaver && fresh.length > 0 && (autoDlMode === "latest-1" || autoDlMode === "latest-3")) {
    const cap = autoDlMode === "latest-3" ? 3 : 1;
    const scopeDb = activeDbName();
    for (const item of fresh.slice(0, cap)) {
      if (!quickProgress.has(item.id)) {
        quickProgress.set(item.id, 0);
        quickQueue.push({ item, playlistId: p.id, dbName: scopeDb });
      }
    }
    emitQuick();
    void runQuickWorker();
  }

  return fresh.length;
}

/** Настройка политики проверки и автоскачивания новых выпусков подписки (по умолчанию autoDownload = "off"). */
export async function setFollowOptions(
  playlistId: string,
  patch: { autoCheck?: boolean; autoDownload?: PodcastAutoDownloadMode }
): Promise<void> {
  await mutate(playlistId, (pl) => {
    if (!pl.follow) return;
    if (typeof patch.autoCheck === "boolean") pl.follow.autoCheck = patch.autoCheck;
    if (patch.autoDownload) pl.follow.autoDownload = patch.autoDownload;
  });
}

/** Снимает отметку «новый выпуск» со всех или указанных серий подписки. */
export async function markFollowEpisodesSeen(playlistId: string, episodeIds?: string[]): Promise<void> {
  await mutate(playlistId, (pl) => {
    if (!pl.follow?.unseenIds?.length) return;
    if (!episodeIds) {
      delete pl.follow.unseenIds;
      return;
    }
    const drop = new Set(episodeIds);
    const left = pl.follow.unseenIds.filter((id) => !drop.has(id));
    if (left.length) pl.follow.unseenIds = left;
    else delete pl.follow.unseenIds;
  });
}

/**
 * Фоновая проверка свежих выпусков подписок (только лёгкий JSON метаданных, без загрузки аудио).
 * Закладывает готовую базу для ленты/бейджей «Новые выпуски» при запуске приложения.
 */
export async function checkDuePodcastFollows(
  opts: { minAgeMs?: number; dataSaver?: boolean } = {}
): Promise<{ checked: number; added: number }> {
  if (!connectivity.isOnline()) return { checked: 0, added: 0 };
  const minAge = opts.minAgeMs ?? 4 * 60 * 60 * 1000;
  const now = Date.now();
  const all = await listPlaylists();
  const due = all.filter((p) => p.follow && p.follow.autoCheck !== false && now - (p.follow.checkedAt || 0) >= minAge);
  let checked = 0;
  let added = 0;
  for (const pl of due) {
    if (!connectivity.isOnline()) break;
    try {
      added += await refreshFollow(pl, {
        markUnseen: true,
        honorAutoDownload: true,
        dataSaver: opts.dataSaver,
      });
      checked++;
    } catch {
      /* ошибка одного фида не прерывает остальные подписки */
    }
  }
  return { checked, added };
}

/* ------------------------ Быстрое скачивание в 1 клик (лента Обзора) ------------------------ */

const quickProgress = new Map<string, number>(); // itemId -> 0..100 (в очереди / качается)
const quickSubs = new Set<() => void>();
const quickQueue: { item: PlaylistItem; playlistId: string; dbName: string }[] = [];
let quickWorkerRunning = false;

function emitQuick() {
  quickSubs.forEach((fn) => fn());
}

export function useItemQuickDownload(itemId: string): { busy: boolean; pct: number } {
  const raw = useSyncExternalStore(
    (fn) => {
      quickSubs.add(fn);
      return () => {
        quickSubs.delete(fn);
      };
    },
    () => quickProgress.get(itemId) ?? -1,
    () => -1
  );
  return { busy: raw >= 0, pct: Math.max(0, raw) };
}

async function ensureQuickOfflinePlaylist(kind: "podcast" | "music", cover?: string): Promise<Playlist> {
  const targetName = kind === "podcast" ? "Подкасты офлайн" : "Музыка из ленты";
  const targetDesc =
    kind === "podcast"
      ? "Выпуски подкастов, сохранённые в 1 клик для прослушивания без сети"
      : "Треки из бесконечной ленты «Обзора», скачанные для офлайна";
  const all = await listPlaylists();
  const found = all.find((p) => !p.follow && p.name === targetName);
  if (found) return found;
  return createPlaylist(targetName, [], { desc: targetDesc, cover });
}

async function runQuickWorker(): Promise<void> {
  if (quickWorkerRunning) return;
  quickWorkerRunning = true;
  try {
    try {
      await navigator.storage?.persist?.();
    } catch {
      /* ignore */
    }
    while (quickQueue.length > 0) {
      const next = quickQueue.shift()!;
      const { item, playlistId, dbName } = next;
      if (activeDbName() !== dbName) {
        quickProgress.delete(item.id);
        emitQuick();
        continue;
      }
      if (!connectivity.isOnline()) {
        quickProgress.delete(item.id);
        emitQuick();
        toast("Связь пропала — скачивание приостановлено", "error");
        continue;
      }
      quickProgress.set(item.id, 2);
      emitQuick();
      try {
        await downloadVod(itemToStation(item), (loaded, total) => {
          const pct = total > 0 ? Math.min(99, Math.max(3, Math.round((loaded / total) * 100))) : 25;
          if (quickProgress.get(item.id) !== pct) {
            quickProgress.set(item.id, pct);
            emitQuick();
          }
        });
        if (activeDbName() === dbName) {
          toast(`«${item.title}» сохранено для офлайна`, "ok", {
            label: "Открыть",
            run: () => gotoPlaylist(playlistId),
          });
        }
      } catch (e) {
        const err = e as Error;
        if (err.name === "QuotaExceededError") {
          toast("Не хватило места на устройстве для сохранения офлайн", "error");
        } else if (err.name !== "AbortError") {
          toast(`Не удалось скачать «${item.title}»`, "error");
        }
      } finally {
        quickProgress.delete(item.id);
        emitQuick();
      }
    }
  } finally {
    quickWorkerRunning = false;
  }
}

/**
 * В 1 клик добавляет трек или выпуск подкаста в умный офлайн-плейлист и ставит в фоновую очередь загрузки.
 * Поддерживает серию быстрых нажатий подряд без блокировки «Уже идёт скачивание».
 */
export async function quickSaveOffline(item: PlaylistItem, kind: "podcast" | "music" = "music"): Promise<void> {
  if (!connectivity.isOnline()) {
    toast("Нет интернета: скачать для офлайна сейчас нельзя", "error");
    return;
  }
  if (quickProgress.has(item.id)) return;
  const scopeDb = activeDbName();

  const off = new Set((await db.offline.toArray()).map((o) => o.stationId));
  if (activeDbName() !== scopeDb) return;
  const pl = await ensureQuickOfflinePlaylist(kind, item.logo);
  if (activeDbName() !== scopeDb) return;
  await addItems(pl.id, [item]);

  if (off.has(itemStationId(item.id))) {
    toast(`«${item.title}» уже в офлайн-памяти`, "ok", {
      label: "Открыть",
      run: () => gotoPlaylist(pl.id),
    });
    return;
  }

  quickProgress.set(item.id, 0);
  emitQuick();
  quickQueue.push({ item, playlistId: pl.id, dbName: scopeDb });
  void runQuickWorker();
}

