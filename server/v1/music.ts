/** Каталог музыки: Internet Archive, Audius, Openverse, Wikimedia Commons. Переиспользует src/lib. */
import { searchTextAlbums, textQuery, type Album, type MetaData } from "../../src/lib/archive.js";
import { mapTrack as mapAudius, searchAudiusTracks, type AudiusTrack } from "../../src/lib/audius.js";
import { mapResult as mapOpenverse, type OpenverseAudio } from "../../src/lib/openverse.js";
import { mapPage as mapCommons } from "../../src/lib/commons.js";
import { fixText } from "../../src/lib/text.js";
import { transliterateForOpenCatalog, type DiscoveredMusicTrack } from "../../src/lib/discoveredMusic.js";
import { ApiError, createMemo, mapLimit, notFound, upstreamJson } from "./http.js";
import { archiveFileUrl, archiveMetadata, archiveTracks, detectFormat, playbackFor, type ArchiveVariant } from "./media.js";
import type { Context, MusicSource, MusicTrackDto } from "./types.js";

export const SOURCES: MusicSource[] = ["archive", "audius", "openverse", "wikimedia"];

interface Found {
  items: MusicTrackDto[];
  more: boolean;
}

/* ------------------------------- Internet Archive ------------------------------ */

const PER_ALBUM = 12;

function seconds(value: string | undefined): number | null {
  if (!value) return null;
  const total = value.includes(":") ? value.split(":").reduce((sum, part) => sum * 60 + Number(part), 0) : Number(value);
  return Number.isFinite(total) && total > 0 ? Math.round(total) : null;
}

function archiveDto(ctx: Context, identifier: string, meta: MetaData, variants: ArchiveVariant[], album?: Album): MusicTrackDto {
  const { file, format } = variants[0];
  // Теги и длительность у производных файлов часто пустые — берём у соседних вариантов.
  const pick = (key: "title" | "creator" | "artist" | "album" | "length") => variants.map((v) => v.file[key]).find(Boolean);
  const size = Number(file.size) || null;
  const duration = seconds(pick("length"));
  const bitrate = Math.round(Number(file.bitrate)) || (size && duration ? Math.round((size * 8) / duration / 1000) : null);
  const name = file.name.split("/").pop()!.replace(/\.[^.]+$/, "").replace(/_/g, " ");
  return {
    id: `archive:${identifier}:${file.name}`,
    source: "archive",
    title: fixText(pick("title") || name),
    artist: fixText(pick("creator") || pick("artist") || meta.creator || album?.creator || ""),
    album: fixText(pick("album") || meta.album || meta.title || "") || null,
    year: meta.year || album?.year || null,
    duration_s: duration,
    thumbnail: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
    ...playbackFor(ctx.base, archiveFileUrl(identifier, file.name), { format }),
    page_url: `https://archive.org/details/${encodeURIComponent(identifier)}`,
    bitrate,
    size_bytes: size,
  };
}

/** Запасной прямой запрос, если «умный» поиск по исполнителю не уложился в таймаут. */
async function plainAlbums(q: string): Promise<Album[]> {
  const params = new URLSearchParams({ q: `(${textQuery(q, "all")}) AND mediatype:audio`, rows: "30", output: "json" });
  for (const field of ["identifier", "title", "creator", "year", "downloads"]) params.append("fl[]", field);
  params.append("sort[]", "downloads desc");
  const data = await upstreamJson<{ response?: { docs?: { identifier: string; title?: string; creator?: string | string[]; year?: string }[] } }>(
    `https://archive.org/advancedsearch.php?${params}`,
  );
  return (data.response?.docs ?? []).map((d) => ({
    id: d.identifier,
    title: String(d.title ?? d.identifier),
    creator: Array.isArray(d.creator) ? d.creator.join(", ") : (d.creator ?? ""),
    year: d.year ? String(d.year) : "",
    downloads: 0,
    cover: "",
  })) as Album[];
}

async function albumPage(q: string, page: number): Promise<{ albums: Album[]; hasMore: boolean }> {
  if (!textQuery(q, "all")) return { albums: [], hasMore: false };
  try {
    return await searchTextAlbums(q, "artist", page, AbortSignal.timeout(8_000));
  } catch {
    return page === 1 ? { albums: await plainAlbums(q), hasMore: false } : { albums: [], hasMore: false };
  }
}

async function searchArchive(ctx: Context, q: string, offset: number, limit: number): Promise<Found> {
  const wanted = offset + limit + 1;
  const items: MusicTrackDto[] = [];
  let failed = 0;
  let loaded = 0;
  let more = false;
  const deadline = Date.now() + 20_000;
  for (let page = 1; page <= 4 && items.length < wanted && Date.now() < deadline; page++) {
    const { albums, hasMore } = await albumPage(q, page);
    for (let i = 0; i < albums.length && items.length < wanted && Date.now() < deadline; i += 4) {
      const batch = albums.slice(i, i + 4);
      const metas = await mapLimit(batch, 4, (a) => archiveMetadata(a.id).catch(() => null));
      metas.forEach((meta, n) => {
        if (!meta) return void failed++;
        loaded++;
        // Только то, что iPad сыграет; релизы из одних FLAC доступны через /music/track.
        const tracks = archiveTracks(meta).map((v) => archiveDto(ctx, batch[n].id, meta, v, batch[n]));
        items.push(...tracks.filter((t) => t.playable).slice(0, PER_ALBUM));
      });
      more = i + 4 < albums.length || hasMore;
    }
    if (!hasMore) break;
  }
  if (!loaded && failed) throw new ApiError(502, "upstream_error", "Internet Archive не отдал данные релизов");
  return { items: items.slice(offset, offset + limit), more: items.length > offset + limit || (more && items.length >= offset + limit) };
}

async function archiveTrack(ctx: Context, identifier: string, file: string) {
  if (!/^[a-z0-9][a-z0-9._-]{0,255}$/i.test(identifier)) throw notFound("Трек не найден");
  let meta: MetaData;
  try {
    meta = await archiveMetadata(identifier);
  } catch {
    throw new ApiError(502, "upstream_error", "Internet Archive не ответил");
  }
  const variants = archiveTracks(meta).find((v) => v.some((x) => x.file.name === file));
  if (!variants) throw notFound("Трек не найден в релизе Internet Archive");
  const track = archiveDto(ctx, identifier, meta, variants);
  const alternatives = variants.slice(1).map((v) => {
    const alt = archiveDto(ctx, identifier, meta, [v, ...variants]);
    return { id: alt.id, format: alt.format, bitrate: alt.bitrate, size_bytes: alt.size_bytes, playable: alt.playable, stream_url: alt.stream_url, proxy_url: alt.proxy_url };
  });
  return { ...track, alternatives };
}

/* ------------------------------ открытые каталоги ------------------------------ */

function discovered(ctx: Context, source: MusicSource, id: string, track: DiscoveredMusicTrack, playUrl = track.url, format?: string): MusicTrackDto {
  const known = format ?? detectFormat(playUrl);
  const declared = (track.filetype ?? "").replace(/^audio\//, "");
  const guessed = declared.startsWith("mp") && declared !== "mp4" ? "mp3" : declared || "unknown";
  return {
    id,
    source,
    title: track.title,
    artist: track.creator ?? track.subtitle ?? "",
    album: track.album ?? null,
    year: null,
    duration_s: track.duration ? Math.round(track.duration) : null,
    thumbnail: track.logo ?? null,
    ...playbackFor(ctx.base, playUrl, { format: known === "unknown" ? guessed : known }),
    page_url: track.landingUrl,
    bitrate: null,
    size_bytes: track.size ?? null,
  };
}

async function searchAudius(ctx: Context, q: string, offset: number, limit: number): Promise<Found> {
  const page = await searchAudiusTracks({ text: q, page: 1, limit, offset, sort: "relevant", signal: AbortSignal.timeout(7_000) });
  return { items: page.tracks.map((t) => discovered(ctx, "audius", t.id, t, t.url, "mp3")), more: page.hasMore };
}

const OV = "https://api.openverse.org/v1/audio/";
const OV_PAGE = 20; // предел анонимного доступа

async function searchOpenverse(ctx: Context, q: string, offset: number, limit: number): Promise<Found> {
  const query = transliterateForOpenCatalog(q).slice(0, 200);
  const raw: OpenverseAudio[] = [];
  const first = Math.floor(offset / OV_PAGE) + 1;
  let pageCount = first;
  for (let page = first; page <= pageCount && (page - 1) * OV_PAGE < offset + limit; page++) {
    const params = new URLSearchParams({ q: query, page: String(page), page_size: String(OV_PAGE), category: "music" });
    const data = await upstreamJson<{ page_count?: number; results?: OpenverseAudio[] }>(`${OV}?${params}`);
    raw.push(...(data.results ?? []));
    pageCount = data.page_count ?? page;
  }
  const start = offset - (first - 1) * OV_PAGE;
  const items = raw.slice(start, start + limit).flatMap((audio) => {
    const track = mapOpenverse(audio);
    return track ? [discovered(ctx, "openverse", `openverse:${audio.id}`, track)] : [];
  });
  return { items, more: raw.length > start + limit || (pageCount * OV_PAGE > offset + limit) };
}

const COMMONS = "https://commons.wikimedia.org/w/api.php";
type CommonsPage = Parameters<typeof mapCommons>[0] & { index?: number; videoinfo?: { derivatives?: { src?: string; type?: string }[] }[] };

const commonsParams = (extra: Record<string, string>) =>
  new URLSearchParams({
    action: "query",
    format: "json",
    prop: "imageinfo|videoinfo",
    iiprop: "url|extmetadata|size|mime|mediatype",
    iiurlwidth: "180",
    viprop: "derivatives",
    ...extra,
  });

/** OGG/FLAC на Commons почти всегда имеют MP3-транскод — берём его. */
function commonsDto(ctx: Context, page: CommonsPage): MusicTrackDto | null {
  const track = mapCommons(page);
  if (!track) return null;
  const mp3 = page.videoinfo?.[0]?.derivatives?.find((d) => d.type?.startsWith("audio/mpeg") && d.src)?.src;
  const dto = discovered(ctx, "wikimedia", `wikimedia:${page.pageid}`, track, mp3 ?? track.url, mp3 ? "mp3" : undefined);
  return mp3 ? { ...dto, size_bytes: null } : dto;
}

async function searchWikimedia(ctx: Context, q: string, offset: number, limit: number): Promise<Found> {
  const query = transliterateForOpenCatalog(q).replace(/["\\]/g, " ").trim().slice(0, 160);
  const params = commonsParams({
    generator: "search",
    gsrsearch: `filemime:audio "${query}"`,
    gsrnamespace: "6",
    gsrlimit: String(Math.min(limit, 50)),
    gsroffset: String(offset),
  });
  type CommonsResp = { query?: { pages?: Record<string, CommonsPage> }; continue?: { gsroffset?: number }; error?: { code?: string } };
  const url = `${COMMONS}?${params}`;
  let data = await upstreamJson<CommonsResp>(url);
  // Перегрузку поиска Commons отдаёт с HTTP 200 (cirrussearch-too-busy-error) — это ошибка,
  // а не «ничего не найдено»; один короткий повтор обычно проходит.
  if (data.error) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    data = await upstreamJson<CommonsResp>(url);
  }
  if (data.error) throw new ApiError(502, "upstream_error", "Wikimedia Commons временно не отвечает на поиск");
  const pages = Object.values(data.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const items = pages.flatMap((p) => commonsDto(ctx, p) ?? []);
  return { items, more: typeof data.continue?.gsroffset === "number" };
}

const SEARCHERS = { archive: searchArchive, audius: searchAudius, openverse: searchOpenverse, wikimedia: searchWikimedia };

const searchMemo = createMemo<{ items: MusicTrackDto[]; next_offset: number | null }>(5 * 60_000);

export function searchMusic(ctx: Context, q: string, source: MusicSource | "all", offset: number, limit: number) {
  return searchMemo(`${ctx.base}|${source}|${offset}|${limit}|${q.toLowerCase()}`, async () => {
    if (source !== "all") {
      let found: Found;
      try {
        found = await SEARCHERS[source](ctx, q, offset, limit);
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(502, "upstream_error", `Источник ${source} не ответил`);
      }
      return { items: found.items, next_offset: found.more ? offset + limit : null };
    }
    // all: первые offset+limit из каждого источника, чередуем — пагинация детерминирована.
    const need = Math.min(100, offset + limit);
    const results = await Promise.allSettled(SOURCES.map((s) => SEARCHERS[s](ctx, q, 0, s === "audius" || s === "wikimedia" ? Math.min(need, 50) : need)));
    const lists = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    if (!lists.length) throw new ApiError(502, "upstream_error", "Ни один источник музыки не ответил");
    const merged: MusicTrackDto[] = [];
    for (let i = 0; i < need; i++) for (const list of lists) if (list.items[i]) merged.push(list.items[i]);
    const more = merged.length > offset + limit || lists.some((l) => l.more);
    return { items: merged.slice(offset, offset + limit), next_offset: more && offset + limit < 100 ? offset + limit : null };
  });
}

export async function musicTrack(ctx: Context, id: string): Promise<MusicTrackDto & { alternatives: unknown[] }> {
  const colon = id.indexOf(":");
  const source = id.slice(0, colon);
  const rest = id.slice(colon + 1);
  if (source === "archive") {
    const split = rest.indexOf(":");
    if (split < 1) throw notFound("Ожидается id вида archive:<identifier>:<file>");
    return archiveTrack(ctx, rest.slice(0, split), rest.slice(split + 1));
  }
  let dto: MusicTrackDto | null = null;
  if (source === "audius" && /^[a-z0-9]{1,32}$/i.test(rest)) {
    const data = await upstreamJson<{ data?: AudiusTrack }>(`https://api.audius.co/v1/tracks/${rest}?app_name=PocketRadio`);
    const track = data.data ? mapAudius(data.data) : null;
    if (track) dto = discovered(ctx, "audius", id, track, track.url, "mp3");
  } else if (source === "openverse" && /^[0-9a-f-]{36}$/i.test(rest)) {
    const track = mapOpenverse(await upstreamJson<OpenverseAudio>(`${OV}${rest}/`));
    if (track) dto = discovered(ctx, "openverse", id, track);
  } else if (source === "wikimedia" && /^\d{1,12}$/.test(rest)) {
    const data = await upstreamJson<{ query?: { pages?: Record<string, CommonsPage> } }>(`${COMMONS}?${commonsParams({ pageids: rest })}`);
    const page = Object.values(data.query?.pages ?? {})[0];
    if (page) dto = commonsDto(ctx, page);
  }
  if (!dto) throw notFound("Трек не найден");
  return { ...dto, alternatives: [] };
}
