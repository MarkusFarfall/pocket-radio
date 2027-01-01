/** Глобальный поиск станций Radio Browser (те же зеркала, что и у веб-прокси). */
import { MIRRORS } from "../../src/lib/rbMirrors.js";
import { ApiError, createMemo, upstreamJson } from "./http.js";
import { detectFormat, playbackFor } from "./media.js";
import type { Context, StationDto } from "./types.js";

interface RbStation {
  stationuuid: string;
  name?: string;
  url?: string;
  url_resolved?: string;
  favicon?: string;
  tags?: string;
  countrycode?: string;
  state?: string;
  codec?: string;
  bitrate?: number;
  hls?: number;
  homepage?: string;
  clickcount?: number;
}

const memo = createMemo<RbStation[]>(5 * 60_000);

async function fromMirrors(path: string): Promise<RbStation[]> {
  return memo(path, async () => {
    try {
      // Все зеркала сразу: берём первое живое (Promise.any недоступен при lib ES2020).
      return await new Promise<RbStation[]>((resolve, reject) => {
        let failed = 0;
        for (const mirror of MIRRORS) {
          upstreamJson<RbStation[]>(`${mirror}/${path}`, {}, 6_000).then(resolve, (error) => {
            if (++failed === MIRRORS.length) reject(error);
          });
        }
      });
    } catch {
      throw new ApiError(502, "upstream_error", "Каталог Radio Browser временно недоступен");
    }
  });
}

const CODECS: Record<string, string> = { MP3: "mp3", AAC: "aac", "AAC+": "aac", OGG: "ogg", FLAC: "flac", OPUS: "opus" };

function rbDto(ctx: Context, s: RbStation): StationDto {
  const url = s.url_resolved || s.url || "";
  const codec = CODECS[(s.codec ?? "").toUpperCase()];
  const playback = playbackFor(ctx.base, url, { hls: s.hls === 1, format: codec ?? detectFormat(url) });
  return {
    id: `rb:${s.stationuuid}`,
    sync_id: null,
    name: (s.name ?? "").trim() || url,
    url,
    ...playback,
    ...(playback.format === "hls" ? { hls_url: url } : {}),
    kind: s.hls === 1 ? "hls" : "http",
    genre: "",
    mood: "",
    city: s.state ?? "",
    country: s.countrycode ?? "",
    tags: (s.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean).slice(0, 12),
    logo: /^https?:\/\//i.test(s.favicon ?? "") ? s.favicon! : null,
    homepage: s.homepage || null,
    bitrate: s.bitrate ?? 0,
    favorite: false,
    created_at: null,
    updated_at: null,
    last_played_at: null,
    plays: 0,
    group_ids: [],
  };
}

export async function searchRadio(ctx: Context, query: { q: string; country: string; tag: string; limit: number; offset: number }) {
  const params = new URLSearchParams({
    hidebroken: "true",
    order: "clickcount",
    reverse: "true",
    limit: String(query.limit),
    offset: String(query.offset),
  });
  if (query.q) params.set("name", query.q);
  if (query.tag) params.set("tag", query.tag.toLowerCase());
  if (query.country) params.set(/^[a-z]{2}$/i.test(query.country) ? "countrycode" : "country", query.country);
  const rows = await fromMirrors(`json/stations/search?${params}`);
  return {
    items: rows.map((s) => rbDto(ctx, s)).filter((s) => s.stream_url),
    next_offset: rows.length >= query.limit ? query.offset + query.limit : null,
  };
}

export async function radioStation(ctx: Context, uuid: string): Promise<StationDto | null> {
  if (!/^[0-9a-f-]{36}$/i.test(uuid)) return null;
  const rows = await fromMirrors(`json/stations/byuuid?uuids=${uuid}`);
  return rows[0] ? rbDto(ctx, rows[0]) : null;
}
