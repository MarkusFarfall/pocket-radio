/** Маршрутизатор /api/v1: Web Request → Response, одинаковый на Vercel и Cloudflare. */
import { createRateLimiter } from "../../src/lib/netGuard.js";
import {
  findPlaylistDoc, findStationDoc, foldersFrom, loadDocs, playlistDto, playlistSummary, playlistsFrom,
  savedTracksFrom, stationDocs, stationDto, stationsFrom, type Doc,
} from "./account.js";
import { ApiError, badRequest, createMemo, errorResponse, intParam, json, notFound, unauthorized } from "./http.js";
import { probePlayback } from "./media.js";
import { musicTrack, searchMusic, SOURCES } from "./music.js";
import { searchRadio } from "./radio.js";
import { resolve } from "./resolve.js";
import { refreshSession, signIn, supabaseConfig, verifyToken } from "./supabase.js";
import type { Context, MusicSource, NowPlayingMeta, Platform, StationDto } from "./types.js";

export const API_VERSION = "1.0.0";
const CATALOG_TTL = 300;

const limits = {
  login: createRateLimiter(10, 60_000),
  refresh: createRateLimiter(30, 60_000),
  catalog: createRateLimiter(90, 60_000),
  account: createRateLimiter(240, 60_000),
};

function limit(kind: keyof typeof limits, key: string) {
  if (!limits[kind](key)) throw new ApiError(429, "rate_limited", "Слишком много запросов", 30);
}

const isPublicGet = (path: string) => path === "/health" || path.startsWith("/music/") || path.startsWith("/radio/");

function corsHeaders(method: string, path: string): Record<string, string> {
  if (!isPublicGet(path) || (method !== "GET" && method !== "HEAD" && method !== "OPTIONS")) return {};
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization",
    "Access-Control-Max-Age": "86400",
  };
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text().catch(() => "");
  if (text.length > 16_000) throw badRequest("Слишком большое тело запроса");
  try {
    const value = JSON.parse(text) as unknown;
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    /* ниже */
  }
  throw badRequest("Ожидается JSON-объект");
}

function bearer(request: Request): string {
  const match = /^Bearer\s+([A-Za-z0-9._~+/=-]+)$/i.exec(request.headers.get("authorization") ?? "");
  if (!match) throw unauthorized();
  return match[1];
}

/* --------------------------------- каталог --------------------------------- */

/**
 * По умолчанию каталог тоже требует Bearer (защита от использования как открытого прокси).
 * API_PUBLIC_CATALOG=1 открывает его и включает публичный CDN-кэш.
 */
async function catalog(ctx: Context, path: string, load: () => Promise<unknown>): Promise<Response> {
  limit("catalog", ctx.clientIp);
  const open = ctx.platform.env.API_PUBLIC_CATALOG === "1";
  if (!open) {
    const token = bearer(ctx.request);
    await verifyToken(supabaseConfig(ctx.platform), token, true);
  }
  const headers = {
    ...corsHeaders("GET", path),
    "Cache-Control": open ? `public, max-age=${CATALOG_TTL}, s-maxage=${CATALOG_TTL}` : `private, max-age=${CATALOG_TTL}`,
    ...(open ? {} : { Vary: "Authorization" }),
  };
  // Edge-кэш читается только после проверки токена; ключ без заголовков — каталог общий для всех.
  const key = `${ctx.base}${path}${ctx.url.search}`;
  const cached = await ctx.platform.edgeCache?.get(key);
  const body = cached ?? JSON.stringify(await load());
  if (!cached) await ctx.platform.edgeCache?.put(key, body, CATALOG_TTL);
  return new Response(body, { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff", ...headers } });
}

/* --------------------------------- аккаунт --------------------------------- */

const nowMemo = createMemo<{ meta: NowPlayingMeta | null; at: string }>(8_000);

function filterStations(items: StationDto[], params: URLSearchParams, folders: ReturnType<typeof foldersFrom>): StationDto[] {
  const q = (params.get("q") ?? "").trim().toLowerCase();
  const genre = (params.get("genre") ?? "").trim().toLowerCase();
  const favorite = params.get("favorite");
  const folder = (params.get("folder") ?? "").trim();
  const folderId = folders.find((f) => f.id === folder || f.name.toLowerCase() === folder.toLowerCase())?.id ?? folder;
  const sort = params.get("sort") ?? "name";
  if (!["name", "last_played", "plays"].includes(sort)) throw badRequest("sort: name | last_played | plays");
  if (favorite && !["1", "0", "true", "false"].includes(favorite)) throw badRequest("favorite: true | false");
  const byName = (a: StationDto, b: StationDto) => a.name.localeCompare(b.name, "ru", { sensitivity: "base", numeric: true });
  return items
    .filter((s) => !q || [s.name, s.genre, s.city, s.country, ...s.tags].join(" ").toLowerCase().includes(q))
    .filter((s) => !genre || s.genre.toLowerCase() === genre)
    .filter((s) => !favorite || s.favorite === (favorite === "1" || favorite === "true"))
    .filter((s) => !folder || s.group_ids.includes(folderId))
    .sort((a, b) => {
      if (sort === "plays") return b.plays - a.plays || byName(a, b);
      if (sort === "last_played") return (b.last_played_at ?? "").localeCompare(a.last_played_at ?? "") || byName(a, b);
      return byName(a, b);
    });
}

async function account(ctx: Context, segments: string[]): Promise<Response> {
  limit("account", ctx.clientIp);
  const token = bearer(ctx.request); // без токена всегда 401, даже на ненастроенном сервере
  const config = supabaseConfig(ctx.platform);
  const user = await verifyToken(config, token);
  const [root, id, sub] = segments;
  const params = ctx.url.searchParams;

  if (ctx.request.method === "POST") {
    return json(await resolve(ctx, config, token, await readBody(ctx.request)));
  }

  if (root === "library") {
    const raw = params.get("since");
    let since: Date | undefined;
    if (raw) {
      since = new Date(raw.replace(/ (\d\d:?\d\d)$/, "+$1")); // «+» в query превращается в пробел
      if (Number.isNaN(since.getTime())) throw badRequest("since должен быть датой ISO 8601");
    }
    // 5 с перекрытия: расхождение часов функции и БД не должно терять изменения.
    const serverTime = new Date(Date.now() - 5_000).toISOString();
    const docs = await loadDocs(config, token, since);
    const [stations, playlists, savedTracks] = await Promise.all([
      stationsFrom(ctx, docs),
      Promise.all(playlistsFrom(docs).map((d) => playlistDto(ctx, d))),
      savedTracksFrom(ctx, docs),
    ]);
    const deleted = (prefix: string) => docs.filter((d: Doc) => d.deleted && d.key.startsWith(prefix)).map((d) => d.key.slice(prefix.length));
    return json({
      server_time: serverTime,
      stations,
      playlists,
      folders: foldersFrom(docs),
      saved_tracks: savedTracks,
      ...(since
        ? {
            folders_changed: docs.some((d) => d.key === "folders:registry"),
            deleted: { stations: deleted("station:"), playlists: deleted("playlist:"), saved_tracks: deleted("track:").map((k) => `track:${k}`) },
          }
        : {}),
    });
  }

  const docs = await loadDocs(config, token);

  if (root === "me") {
    const count = (prefix: string) => docs.filter((d) => !d.deleted && d.key.startsWith(prefix) && d.data).length;
    const updated = docs.map((d) => d.updated_at).filter((v): v is string => !!v).sort((a, b) => Date.parse(a) - Date.parse(b)).pop();
    return json({
      user,
      counts: { stations: stationDocs(docs).length, playlists: count("playlist:"), saved_tracks: count("track:"), folders: foldersFrom(docs).length },
      updated_at: updated ?? null,
    });
  }

  if (root === "stations" && !id) {
    const all = filterStations(await stationsFrom(ctx, docs), params, foldersFrom(docs));
    const offset = intParam(params, "offset", 0, 0, 100_000);
    const size = intParam(params, "limit", all.length, 1, 5_000);
    return json({ items: all.slice(offset, offset + size), total: all.length });
  }

  if (root === "stations") {
    const doc = findStationDoc(docs, id);
    if (!doc) throw notFound("Станция не найдена");
    const station = await stationDto(ctx, doc);
    if (!sub) return json({ ...station, ...(await probePlayback(ctx, station)) });
    let meta: NowPlayingMeta | null = null;
    let fetchedAt = new Date().toISOString();
    if (station.stream_url && station.format !== "hls") {
      const target = new URL(station.url);
      // Обёртки .pls/.m3u пробуем по развёрнутому адресу потока.
      const actual = /\.(pls|m3u)$/i.test(target.pathname) && !/somafm\.com$/i.test(target.hostname) ? new URL(station.stream_url) : target;
      const probed = await nowMemo(actual.href, async () => ({
        meta: await ctx.platform.nowPlaying(actual).catch(() => null),
        at: new Date().toISOString(),
      }));
      meta = probed.meta;
      fetchedAt = probed.at;
    }
    if (!meta) return json({ station_id: station.id, now_playing: null, fetched_at: fetchedAt });
    return json({
      station_id: station.id,
      title: meta.title,
      artist: meta.artist ?? null,
      raw: meta.artist ? `${meta.artist} - ${meta.title}` : meta.title,
      fetched_at: fetchedAt,
    });
  }

  if (!id) return json({ items: playlistsFrom(docs).map((d) => playlistSummary(ctx, d)) });
  const doc = findPlaylistDoc(docs, id);
  if (!doc) throw notFound("Плейлист не найден");
  return json(await playlistDto(ctx, doc));
}

/* ------------------------------------ вход ------------------------------------ */

async function auth(ctx: Context, action: string): Promise<Response> {
  limit(action === "login" ? "login" : "refresh", ctx.clientIp);
  const body = await readBody(ctx.request);
  const config = supabaseConfig(ctx.platform);
  if (action === "refresh") {
    const token = body.refresh_token;
    if (typeof token !== "string" || !token) throw badRequest("Нужно поле refresh_token");
    return json(await refreshSession(config, token));
  }
  const login = typeof body.email === "string" && body.email ? body.email : body.login;
  if (typeof login !== "string" || !login.trim() || typeof body.password !== "string" || !body.password) {
    throw badRequest("Нужны поля email (или login) и password");
  }
  return json(await signIn(config, login, body.password));
}

/* ---------------------------------- маршруты ---------------------------------- */

async function route(ctx: Context, path: string): Promise<Response> {
  const method = ctx.request.method === "HEAD" ? "GET" : ctx.request.method;
  const segments = path.split("/").filter(Boolean);
  const [root, second] = segments;
  const params = ctx.url.searchParams;

  if (method === "GET" && path === "/health") {
    return json({ ok: true, service: "pocket-radio-api", version: API_VERSION, time: new Date().toISOString() }, 200, corsHeaders(method, path));
  }
  if (method === "POST" && root === "auth" && (second === "login" || second === "refresh") && segments.length === 2) {
    return auth(ctx, second);
  }
  if (method === "POST" && path === "/resolve") return account(ctx, segments);

  if (method === "GET") {
    if (path === "/music/search") {
      return catalog(ctx, path, async () => {
        const q = (params.get("q") ?? "").trim();
        if (!q || q.length > 200) throw badRequest("Нужен параметр q (до 200 символов)");
        const source = (params.get("source") || "archive") as MusicSource | "all";
        if (source !== "all" && !SOURCES.includes(source)) throw badRequest("source: archive | audius | openverse | wikimedia | all");
        const result = await searchMusic(ctx, q, source, intParam(params, "offset", 0, 0, 500), intParam(params, "limit", 20, 1, 50));
        return { query: q, source, ...result };
      });
    }
    if (root === "music" && second === "track" && segments.length > 2) {
      let id: string;
      try {
        id = decodeURIComponent(segments.slice(2).join("/"));
      } catch {
        throw badRequest("Некорректный id");
      }
      return catalog(ctx, path, () => musicTrack(ctx, id));
    }
    if (path === "/radio/search") {
      return catalog(ctx, path, async () => {
        const text = (name: string) => (params.get(name) ?? "").trim().slice(0, 100);
        return searchRadio(ctx, {
          q: text("q"),
          country: text("country"),
          tag: text("tag"),
          limit: intParam(params, "limit", 20, 1, 100),
          offset: intParam(params, "offset", 0, 0, 10_000),
        });
      });
    }
    const isAccount =
      ((root === "me" || root === "library") && segments.length === 1) ||
      (root === "stations" && (segments.length <= 2 || (segments.length === 3 && segments[2] === "now"))) ||
      (root === "playlists" && segments.length <= 2);
    if (isAccount) return account(ctx, segments.map((s, i) => (i === 1 ? safeDecode(s) : s)));
  }
  throw notFound("Такого эндпоинта нет");
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw badRequest("Некорректный id");
  }
}

export async function handleApiRequest(request: Request, platform: Platform, options: { base: string; path: string; clientIp: string }): Promise<Response> {
  const path = `/${options.path.replace(/^\/+|\/+$/g, "")}`;
  const cors = corsHeaders(request.method, path);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const base = (platform.env.PUBLIC_BASE_URL?.trim() || options.base).replace(/\/+$/, "");
  const ctx: Context = { platform, base, request, url: new URL(request.url), clientIp: options.clientIp };
  try {
    return await route(ctx, path);
  } catch (error) {
    if (error instanceof ApiError) return errorResponse(error, cors);
    // Только тип ошибки: сообщения и стек могут содержать адреса и данные запроса.
    console.error("api_v1_error", error instanceof Error ? error.name : "unknown");
    return errorResponse(new ApiError(502, "internal_error", "Внутренняя ошибка, повторите запрос"), cors);
  }
}
