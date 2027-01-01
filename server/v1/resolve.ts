/** POST /api/v1/resolve — единая точка «что включить». */
import { findPlaylistDoc, findStationDoc, loadDocs, playlistDto, savedTracksFrom, stationDto } from "./account.js";
import { ApiError, badRequest, notFound } from "./http.js";
import { probePlayback, resolvePlayback } from "./media.js";
import { musicTrack, SOURCES } from "./music.js";
import { radioStation } from "./radio.js";
import type { SupabaseConfig } from "./supabase.js";
import type { Context, Playback, StationDto } from "./types.js";

interface ResolveResult extends Playback {
  kind: "station" | "playlist" | "track" | "url";
  title: string;
  subtitle: string;
  logo: string | null;
  duration_s: number | null;
  queue: Array<Playback & { index: number; title: string; subtitle: string; duration_s: number | null }>;
}

const pickPlayback = (p: Playback): Playback => ({ stream_url: p.stream_url, proxy_url: p.proxy_url, playable: p.playable, format: p.format });

async function fromStation(ctx: Context, s: StationDto): Promise<ResolveResult> {
  return {
    ...pickPlayback(await probePlayback(ctx, s)),
    kind: "station",
    title: s.name,
    subtitle: [s.genre || s.tags[0], s.city, s.country].filter(Boolean).join(" · "),
    logo: s.logo,
    duration_s: null,
    queue: [],
  };
}

/** Адрес от клиента: только публичный http(s), проверяется до любой отдачи. */
async function resolveUrl(ctx: Context, raw: string): Promise<ResolveResult> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiError(422, "invalid_url", "Некорректный URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new ApiError(422, "invalid_url", "Поддерживаются только http и https");
  try {
    await ctx.platform.assertPublicUrl(url);
  } catch (error) {
    if ((error as { code?: string }).code === "ENOTFOUND") throw new ApiError(422, "invalid_url", "Имя хоста не найдено");
    throw new ApiError(403, "forbidden_url", "Адреса внутренней сети запрещены");
  }
  const playback = await probePlayback(ctx, await resolvePlayback(ctx, url.href));
  return {
    ...pickPlayback(playback),
    kind: "url",
    title: decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() ?? "") || url.hostname,
    subtitle: url.hostname,
    logo: null,
    duration_s: null,
    queue: [],
  };
}

export async function resolve(ctx: Context, config: SupabaseConfig, token: string, body: Record<string, unknown>): Promise<ResolveResult> {
  const kind = body.kind;
  const id = typeof body.id === "string" ? body.id : "";
  if (kind === "url") {
    if (typeof body.url !== "string" || !body.url) throw badRequest("Для kind=url нужно поле url");
    return resolveUrl(ctx, body.url);
  }
  if (kind !== "station" && kind !== "playlist" && kind !== "track") throw badRequest("kind: station | playlist | track | url");
  if (!id) throw badRequest("Нужно поле id");

  if (kind === "station") {
    if (id.startsWith("rb:")) {
      const station = await radioStation(ctx, id.slice(3));
      if (!station) throw notFound("Станция не найдена в Radio Browser");
      return fromStation(ctx, station);
    }
    const doc = findStationDoc(await loadDocs(config, token), id);
    if (!doc) throw notFound("Станция не найдена");
    return fromStation(ctx, await stationDto(ctx, doc));
  }

  if (kind === "playlist") {
    const doc = findPlaylistDoc(await loadDocs(config, token), id);
    if (!doc) throw notFound("Плейлист не найден");
    const playlist = await playlistDto(ctx, doc);
    const queue = playlist.items.map((i) => ({ index: i.index, id: i.id, title: i.title, subtitle: i.subtitle, duration_s: i.duration_s, ...pickPlayback(i) }));
    const start = queue.find((i) => i.playable);
    return {
      ...(start ? pickPlayback(start) : { stream_url: null, proxy_url: null, playable: false, format: "none" }),
      kind: "playlist",
      title: playlist.name,
      subtitle: `${queue.length} треков`,
      logo: playlist.cover,
      duration_s: queue.reduce((sum, i) => sum + (i.duration_s ?? 0), 0) || null,
      queue,
    };
  }

  const track = SOURCES.some((s) => id.startsWith(`${s}:`))
    ? await musicTrack(ctx, id)
    : (await savedTracksFrom(ctx, await loadDocs(config, token))).find((t) => t.id === id);
  if (!track) throw notFound("Трек не найден");
  return {
    ...pickPlayback(track),
    kind: "track",
    title: track.title,
    subtitle: track.artist ?? "",
    logo: "thumbnail" in track ? track.thumbnail : track.logo,
    duration_s: "duration_s" in track ? track.duration_s : null,
    queue: [],
  };
}
