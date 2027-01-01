/** Документы sync_docs (или старый снимок user_data) → DTO API. */
import { foldersDocKey, playlistDocKey, stationDocKey, trackDocKey } from "../../src/lib/syncKeys.js";
import { mapLimit } from "./http.js";
import { playbackFor, preferArchiveDerivatives, resolvePlayback } from "./media.js";
import { select, type SupabaseConfig } from "./supabase.js";
import type { Context, FolderDto, PlaylistDto, PlaylistItemDto, PlaylistSummaryDto, SavedTrackDto, StationDto } from "./types.js";

export interface Doc {
  key: string;
  data: unknown;
  deleted?: boolean;
  updated_at?: string;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const iso = (ms: unknown): string | null => {
  const n = num(ms);
  return n > 0 && n < 8.64e15 ? new Date(n).toISOString() : null;
};

const ACCOUNT_KEYS = `(key.like.station:*,key.like.playlist:*,key.like.track:*,key.eq.${foldersDocKey()})`;

/** Старые аккаунты без sync_docs: весь профиль одной записью user_data (формат резервной копии). */
function legacyDocs(data: unknown, updatedAt: string | undefined): Doc[] {
  if (!isRec(data)) return [];
  const docs: Doc[] = [];
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(isRec) : []);
  for (const s of list(data.stations)) {
    const id = str(s.syncId) || str(s.id);
    if (id) docs.push({ key: stationDocKey(id), data: s, updated_at: updatedAt });
  }
  for (const p of list(data.playlists)) if (str(p.id)) docs.push({ key: playlistDocKey(str(p.id)), data: p, updated_at: updatedAt });
  for (const t of list(data.tracks)) if (str(t.title)) docs.push({ key: trackDocKey(str(t.title), str(t.artist)), data: t, updated_at: updatedAt });
  if (data.folders) docs.push({ key: foldersDocKey(), data: data.folders, updated_at: updatedAt });
  return docs;
}

export async function loadDocs(config: SupabaseConfig, token: string, since?: Date): Promise<Doc[]> {
  const docs = await select<Doc>(config, token, "sync_docs", {
    select: "key,data,deleted,updated_at",
    or: ACCOUNT_KEYS,
    order: "key.asc",
    ...(since ? { updated_at: `gt.${since.toISOString()}` } : {}),
  });
  if (docs.length) return docs;
  if (since) {
    // Пустая дельта у синхронизированного аккаунта — это норма, а не повод читать legacy.
    const any = await select<Doc>(config, token, "sync_docs", { select: "key", or: ACCOUNT_KEYS, order: "key.asc" });
    if (any.length) return [];
  }
  let rows: { data: unknown; updated_at?: string }[] = [];
  try {
    rows = await select(config, token, "user_data", { select: "data,updated_at" });
  } catch (error) {
    if ((error as { status?: number }).status === 401) throw error; // таблицы user_data может не быть
  }
  const legacy = rows[0];
  if (!legacy || (since && legacy.updated_at && Date.parse(legacy.updated_at) <= since.getTime())) return [];
  return legacyDocs(legacy.data, legacy.updated_at);
}

const live = (docs: Doc[], prefix: string) => docs.filter((d) => !d.deleted && d.key.startsWith(prefix) && isRec(d.data));

function imageUrl(base: string, value: unknown): string | null {
  const s = str(value);
  if (!s) return null;
  if (s.startsWith("/")) return `${base}${s}`;
  return /^(https?:|data:image\/)/i.test(s) ? s : null;
}

/* --------------------------------- станции --------------------------------- */

export async function stationDto(ctx: Context, doc: Doc): Promise<StationDto> {
  const s = doc.data as Rec;
  const syncId = doc.key.slice("station:".length);
  const url = str(s.url);
  const kind = str(s.kind) || "http";
  const playback = await resolvePlayback(ctx, url, { hls: kind === "hls" });
  return {
    id: str(s.id) || syncId,
    sync_id: syncId,
    name: str(s.name) || url,
    url,
    ...playback,
    ...(playback.format === "hls" ? { hls_url: url } : {}),
    kind,
    genre: str(s.genre),
    mood: str(s.mood),
    city: str(s.city),
    country: str(s.country),
    tags: strings(s.tags),
    logo: imageUrl(ctx.base, s.logo),
    homepage: str(s.homepage) || null,
    bitrate: num(s.bitrate),
    favorite: s.favorite === true,
    created_at: iso(s.createdAt),
    updated_at: iso(s.updatedAt) ?? doc.updated_at ?? null,
    last_played_at: iso(s.lastPlayedAt),
    plays: num(s.plays),
    group_ids: strings(s.groupIds),
  };
}

export const stationDocs = (docs: Doc[]) => live(docs, "station:").filter((d) => str((d.data as Rec).url));
export const stationsFrom = (ctx: Context, docs: Doc[]) => mapLimit(stationDocs(docs), 6, (d) => stationDto(ctx, d));

export function findStationDoc(docs: Doc[], id: string): Doc | undefined {
  const all = stationDocs(docs);
  return all.find((d) => str((d.data as Rec).id) === id) ?? all.find((d) => d.key === stationDocKey(id));
}

/* -------------------------------- плейлисты -------------------------------- */

function itemSource(url: string, item: Rec): string {
  if (item.local === true) return "local";
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return "local";
  }
  if (/(^|\.)archive\.org$/i.test(host)) return "archive";
  if (/(^|\.)audius\.(co|org)$/i.test(host)) return "audius";
  if (/(^|\.)(wikimedia|wikipedia)\.org$/i.test(host)) return "wikimedia";
  if (/(^|\.)(jamendo|freesound|openverse)\./i.test(host)) return "openverse";
  return ["http", "icecast", "shoutcast", "hls", "lan"].includes(str(item.kind)) ? "station" : "web";
}

async function playlistItem(ctx: Context, item: Rec, index: number): Promise<PlaylistItemDto> {
  const url = str(item.url);
  const kind = str(item.kind) || "vod";
  const playback =
    item.local === true ? { stream_url: null, proxy_url: null, playable: false, format: "local" } : await resolvePlayback(ctx, url, { hls: kind === "hls" });
  return {
    index,
    id: str(item.id) || String(index),
    title: str(item.title) || url,
    subtitle: str(item.subtitle),
    album: str(item.album) || null,
    url,
    ...playback,
    kind,
    logo: imageUrl(ctx.base, item.logo),
    genre: str(item.genre),
    duration_s: num(item.duration) > 0 ? Math.round(num(item.duration)) : null,
    source: itemSource(url, item),
  };
}

const playlistDocs = (docs: Doc[]) => live(docs, "playlist:");
const itemsOf = (p: Rec) => (Array.isArray(p.items) ? p.items.filter(isRec) : []);

export function playlistSummary(ctx: Context, doc: Doc): PlaylistSummaryDto {
  const p = doc.data as Rec;
  return {
    id: str(p.id) || doc.key.slice("playlist:".length),
    name: str(p.name) || "Без названия",
    cover: imageUrl(ctx.base, p.cover),
    items_count: itemsOf(p).length,
    updated_at: iso(p.updatedAt) ?? doc.updated_at ?? null,
  };
}

export async function playlistDto(ctx: Context, doc: Doc): Promise<PlaylistDto> {
  const { items_count: _count, ...summary } = playlistSummary(ctx, doc);
  const items = await mapLimit(itemsOf(doc.data as Rec), 6, (item, i) => playlistItem(ctx, item, i));
  return { ...summary, items: await preferArchiveDerivatives(ctx, items) };
}

export const playlistsFrom = (docs: Doc[]) => playlistDocs(docs);

export function findPlaylistDoc(docs: Doc[], id: string): Doc | undefined {
  return playlistDocs(docs).find((d) => d.key === playlistDocKey(id) || str((d.data as Rec).id) === id);
}

/* ------------------------------ папки и треки ------------------------------ */

export function foldersFrom(docs: Doc[]): FolderDto[] {
  const doc = docs.find((d) => d.key === foldersDocKey() && !d.deleted);
  const value = doc?.data;
  const list = Array.isArray(value) ? value : isRec(value) && Array.isArray(value.folders) ? value.folders : [];
  return list.filter(isRec).filter((f) => str(f.id)).map((f) => ({ id: str(f.id), name: str(f.name), created_at: iso(f.createdAt) }));
}

export async function savedTracksFrom(ctx: Context, docs: Doc[]): Promise<SavedTrackDto[]> {
  const tracks = live(docs, "track:").map((doc): SavedTrackDto => {
    const t = doc.data as Rec;
    const url = str(t.url);
    // Трек, пойманный в эфире, часто не имеет своего аудиоадреса — только название.
    const playback = url ? playbackFor(ctx.base, url) : { stream_url: null, proxy_url: null, playable: false, format: "none" };
    return {
      id: doc.key,
      title: str(t.title),
      artist: str(t.artist) || null,
      album: str(t.album) || null,
      station: str(t.station) || null,
      station_id: str(t.stationId) || null,
      url: url || null,
      ...playback,
      logo: imageUrl(ctx.base, t.logo),
      source: str(t.source) || "radio",
      saved_at: iso(t.ts),
      updated_at: doc.updated_at ?? null,
    };
  });
  return preferArchiveDerivatives(ctx, tracks);
}
