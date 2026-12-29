import { db, getSetting } from "../db";
import { itemStationId, itemToStation, loadProgress } from "../playlistModel";
import { artworkUrl } from "../artwork";
import { fixText } from "../text";
import type { Playlist, Station } from "../types";
import type { PlayerSourceContext } from "./types";

export type CatalogSyncResult =
  | { action: "none" }
  | { action: "stop" }
  | { action: "update"; station: Station; queue: string[]; idChanged: boolean; urlChanged: boolean };

export interface RestoredPlayback {
  station: Station;
  queue: string[];
  sourcePlaylistId: string | null;
  sourceContext: PlayerSourceContext | null;
}

const cleanUrlKey = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();

/**
 * Управляет источниками станций для очереди воспроизведения (каталог, временная выдача «Обзора»,
 * закреплённый плейлист) и восстановлением последнего состояния без запуска звука.
 */
export class PlayerQueue {
  private catalog = new Map<string, Station>();
  /** Станции из «Обзора»: можно слушать, не добавляя в каталог. */
  private ephemeral = new Map<string, Station>();
  /** Очередь воспроизведения (плейлист, серии подкаста): не зависит от открытого экрана. */
  private pinned = new Map<string, Station>();

  lookup(id: string): Station | undefined {
    return this.catalog.get(id) ?? this.pinned.get(id) ?? this.ephemeral.get(id);
  }

  /** Регистрирует станцию, чтобы её можно было поставить в очередь без каталога. */
  register(s: Station) {
    if (!this.lookup(s.id)) this.ephemeral.set(s.id, s);
  }

  pin(list: Station[]) {
    this.pinned = new Map(list.map((s) => [s.id, s]));
  }

  setEphemeral(list: Station[], current: Station | null, queue: string[]) {
    const next = new Map<string, Station>();
    if (current && this.ephemeral.has(current.id)) next.set(current.id, this.ephemeral.get(current.id)!);
    for (const qid of queue) {
      const prev = this.ephemeral.get(qid);
      if (prev) next.set(qid, prev);
    }
    for (const s of list) next.set(s.id, s);
    if (current && !this.catalog.has(current.id) && !this.pinned.has(current.id) && !current.id.startsWith("ambient:") && !next.has(current.id)) {
      next.set(current.id, current);
    }
    this.ephemeral = next;
  }

  queueItems(queue: string[]): Station[] {
    return queue.map((id) => this.lookup(id)).filter((s): s is Station => !!s);
  }

  hasNext(queue: string[], station: Station | null): boolean {
    if (!station) return false;
    const ids = queue.filter((id) => this.lookup(id));
    const i = ids.indexOf(station.id);
    return i >= 0 && i < ids.length - 1;
  }

  /** Следующая ещё не опробованная станция в текущей очереди (без возврата на уже упавшие). */
  nextUntriedInQueue(queue: string[], fromId: string, failedIds: Set<string>): Station | undefined {
    const ids = queue.filter((id) => this.lookup(id));
    if (ids.length <= 1) return undefined;
    const startIdx = ids.indexOf(fromId);
    const base = startIdx >= 0 ? startIdx : 0;
    for (let offset = 1; offset < ids.length; offset++) {
      const candidateId = ids[(base + offset) % ids.length];
      if (candidateId !== fromId && !failedIds.has(candidateId)) {
        const found = this.lookup(candidateId);
        if (found) return found;
      }
    }
    return undefined;
  }

  /** Соседний элемент очереди с зацикливанием (для next/prev). */
  stepTarget(queue: string[], station: Station | null, dir: 1 | -1): Station | undefined {
    if (!station) return undefined;
    const ids = queue.filter((id) => this.lookup(id));
    if (!ids.length) return undefined;
    const i = ids.indexOf(station.id);
    const next = this.lookup(ids[(i + dir + ids.length) % ids.length]);
    return next && next.id !== station.id ? next : undefined;
  }

  shuffle(list: Station[]): string[] {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a.map((s) => s.id);
  }

  setCatalog(list: Station[], current: Station | null, queue: string[], hasFallback: boolean): CatalogSyncResult {
    this.catalog = new Map(list.map((s) => [s.id, s]));
    if (!current) return { action: "none" };
    const curUrl = current.url ? cleanUrlKey(current.url) : "";
    const fresh =
      this.catalog.get(current.id) ??
      (!current.id.startsWith("pli:") && !current.id.startsWith("ambient:") && curUrl
        ? list.find((s) => s.url && cleanUrlKey(s.url) === curUrl)
        : undefined);
    if (!fresh) {
      // эмбиент, предпросмотр и треки плейлистов не лежат в каталоге — их не трогаем
      return !this.lookup(current.id) && !hasFallback ? { action: "stop" } : { action: "none" };
    }
    if (fresh === current) return { action: "none" };
    const idChanged = fresh.id !== current.id;
    const urlChanged = cleanUrlKey(fresh.url) !== curUrl;
    const nextQueue = idChanged ? queue.map((qid) => (qid === current.id ? fresh.id : qid)) : queue;
    return { action: "update", station: fresh, queue: nextQueue, idChanged, urlChanged };
  }

  /** Восстановить последнюю станцию/плейлист/очередь из IndexedDB без автозапуска. */
  async restoreLast(): Promise<RestoredPlayback | null> {
    const [id, savedQueue, savedPlaylistId, savedSnapshot, savedSourceContext] = await Promise.all([
      getSetting<string | null>("lastStationId", null),
      getSetting<string[]>("lastQueue", []),
      getSetting<string | null>("lastSourcePlaylistId", null),
      getSetting<Station | null>("lastStationSnapshot", null),
      getSetting<PlayerSourceContext | null>("lastSourceContext", null),
    ]);
    let queue = Array.isArray(savedQueue) ? savedQueue.filter((x): x is string => typeof x === "string") : [];
    let sourcePlaylistId = savedPlaylistId;
    let sourceContext: PlayerSourceContext | null = savedSourceContext ?? null;
    if (sourcePlaylistId) {
      try {
        const row = await db.settings.get(`pl:${sourcePlaylistId}`);
        const playlist = row?.value as Playlist | undefined;
        if (playlist?.id === sourcePlaylistId) sourceContext = { kind: "playlist", title: fixText(playlist.name) };
      } catch {
        // Старый или удалённый плейлист не должен мешать восстановлению станции.
      }
    }
    let st = id ? this.catalog.get(id) : undefined;

    // Плейлистовые станции (`pli:*`) не входят в каталог, поэтому их нужно собрать из сохранённого плейлиста.
    if (id?.startsWith("pli:") && !st) {
      try {
        const rows = await db.settings.where(":id").startsWith("pl:").toArray();
        const playlists = rows
          .map((row) => row.value as Playlist)
          .filter((playlist) => playlist && typeof playlist.id === "string" && Array.isArray(playlist.items));
        const containsCurrent = (playlist: Playlist) =>
          playlist.items.some((item) => typeof item?.id === "string" && itemStationId(item.id) === id);
        const playlist =
          (sourcePlaylistId ? playlists.find((item) => item.id === sourcePlaylistId && containsCurrent(item)) : undefined) ??
          playlists.find(containsCurrent);
        if (playlist) {
          const items = playlist.items.filter((item) => item && typeof item.id === "string" && typeof item.url === "string");
          const progressIds = items.length > 80 ? [id.slice(4)] : items.map((item) => item.id);
          const progress = await loadProgress(progressIds);
          const stations = items.map((item) =>
            itemToStation(
              { ...item, logo: artworkUrl(item.logo) || artworkUrl(playlist.cover) || artworkUrl(playlist.follow?.art) },
              progress.get(item.id)
            )
          );
          const byId = new Map(stations.map((item) => [item.id, item]));
          st = byId.get(id);
          if (st) {
            this.pin(stations);
            const validQueue = queue.filter((queueId) => byId.has(queueId));
            queue = validQueue.length ? validQueue : stations.map((item) => item.id);
            if (!queue.includes(id)) queue = [id, ...queue];
            sourcePlaylistId = playlist.id;
            sourceContext = { kind: "playlist", title: fixText(playlist.name) };
          }
        }
      } catch {
        // Повреждённый/удалённый плейлист не должен ломать восстановление обычной станции.
      }
    }

    // Если последняя станция не добавлялась в каталог (Обзор, M3U, «Удиви меня»), восстанавливаем из сохранённого снимка.
    if (!st && id && !id.startsWith("ambient:") && savedSnapshot && savedSnapshot.id === id && typeof savedSnapshot.url === "string") {
      st = savedSnapshot;
      this.pin([st]);
    }

    if (!st) return null;
    if (!queue.includes(st.id)) queue = [st.id, ...queue];
    return { station: st, queue, sourcePlaylistId, sourceContext };
  }
}
