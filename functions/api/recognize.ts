// Cloudflare Pages Function: POST /api/recognize
// Порт серверного шлюза акустического распознавания (исходник — api/recognize.ts под Vercel).
// Принимает спектральный отпечаток `data:audio/vnd.shazam.sig;base64,…` из браузера,
// спрашивает Shazam Discovery v5 (без ключа) и опционально AudD как резерв.

interface RecognizeRequestBody {
  signatureUri?: string;
  sampleMs?: number;
  auddToken?: string;
  wavBase64?: string;
}

export interface RecognizedTrackPayload {
  title: string;
  artist: string;
  album?: string | null;
  year?: string | null;
  genre?: string | null;
  coverUrl?: string | null;
  isrc?: string | null;
  appleMusicUrl?: string | null;
  shazamUrl?: string | null;
  youtubeSearchUrl: string;
  lyrics?: string | null;
  provider: "shazam" | "audd";
}

import { sameOriginFetchSite, createRateLimiter } from "../../src/lib/netGuard";

/** 10 распознаваний в минуту на IP (аудит №37). */
const rateLimit = createRateLimiter(10, 60_000);

const USER_AGENTS = [
  "Dalvik/2.1.0 (Linux; U; Android 6.0.1; SM-G920F Build/MMB29K)",
  "Dalvik/2.1.0 (Linux; U; Android 6.0.1; SM-G930F Build/MMB29K)",
  "Dalvik/2.1.0 (Linux; U; Android 6.0.1; SM-G935R4 Build/MMB29M)",
  "Dalvik/2.1.0 (Linux; U; Android 5.1.1; SM-G920I Build/LMY47X)",
] as const;

const TIMEZONES = ["Europe/Berlin", "Europe/Helsinki", "Europe/London", "Europe/Paris", "Europe/Warsaw"] as const;

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function upscaleCover(url?: string | null): string | null {
  if (!url || typeof url !== "string") return null;
  const https = url.replace(/^http:\/\//i, "https://");
  if (/\d+x\d+cc/.test(https)) return https.replace(/\d+x\d+cc/, "800x800cc");
  return https;
}

function base64ToBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function fetchLyricsFallback(title: string, artist: string): Promise<string | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 1600);
  try {
    const u = new URL("https://lrclib.net/api/get");
    u.searchParams.set("track_name", title);
    u.searchParams.set("artist_name", artist);
    const res = await fetch(u.toString(), {
      headers: { "User-Agent": "PocketRadio/1.0 (https://github.com/MarkusFarfall/pocket-radio)" },
      signal: ctl.signal,
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { plainLyrics?: string; syncedLyrics?: string };
    const plain = j.plainLyrics?.trim();
    if (plain) return plain.slice(0, 4000);
    if (j.syncedLyrics?.trim()) {
      return j.syncedLyrics
        .split("\n")
        .map((line) => line.replace(/^\[\d{2}:\d{2}(?:\.\d{2,3})?\]\s*/, "").trim())
        .filter(Boolean)
        .join("\n")
        .slice(0, 4000);
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface ShazamRawResponse {
  track?: {
    title?: string;
    subtitle?: string;
    url?: string;
    isrc?: string;
    genres?: { primary?: string };
    images?: { coverarthq?: string; coverart?: string; background?: string };
    sections?: Array<{
      type?: string;
      text?: string[];
      metadata?: Array<{ title?: string; text?: string }>;
    }>;
    hub?: {
      options?: Array<{
        type?: string;
        providername?: string;
        actions?: Array<{ name?: string; uri?: string }>;
      }>;
    };
  };
}

type MatchResult =
  | { status: "matched"; track: RecognizedTrackPayload }
  | { status: "no_matches" }
  | { status: "rate_limited" }
  | { status: "error"; msg: string };

async function queryShazamLocale(locale: "ru/RU" | "en/US", langHeader: string, signatureUri: string, sampleMs: number): Promise<MatchResult> {
  const nowEpoch = Math.floor(Date.now() / 1000);
  const ua = USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
  const tz = TIMEZONES[Math.floor(Math.random() * TIMEZONES.length)];
  const u1 = crypto.randomUUID().toUpperCase();
  const u2 = crypto.randomUUID();
  const endpoint = new URL(`https://amp.shazam.com/discovery/v5/${locale}/android/-/tag/${u1}/${u2}`);
  endpoint.searchParams.set("sync", "true");
  endpoint.searchParams.set("webv3", "true");
  endpoint.searchParams.set("sampling", "true");
  endpoint.searchParams.set("connected", "");
  endpoint.searchParams.set("shazamapiversion", "v3");
  endpoint.searchParams.set("sharehub", "true");
  endpoint.searchParams.set("video", "v3");

  const body = {
    geolocation: {
      altitude: Math.round(120 + Math.random() * 260),
      latitude: Number((48 + Math.random() * 12).toFixed(4)),
      longitude: Number((10 + Math.random() * 25).toFixed(4)),
    },
    signature: {
      samplems: Math.max(1000, Math.min(15000, Math.round(sampleMs))),
      timestamp: nowEpoch,
      uri: signatureUri,
    },
    timestamp: nowEpoch,
    timezone: tz,
  };

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8500);
  try {
    const res = await fetch(endpoint.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": ua,
        "Content-Language": langHeader,
      },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    if (res.status === 429) return { status: "rate_limited" };
    if (!res.ok) return { status: "error", msg: `HTTP ${res.status}` };
    const data = (await res.json()) as ShazamRawResponse;
    const raw = data.track;
    const title = raw?.title?.trim();
    const artist = raw?.subtitle?.trim();
    if (!raw || !title || !artist) return { status: "no_matches" };

    const songSec = raw.sections?.find((s) => s.type?.toUpperCase() === "SONG");
    const album = songSec?.metadata?.find((m) => /ALBUM|АЛЬБОМ/i.test(m.title ?? ""))?.text?.trim() ?? null;
    const yearRaw = songSec?.metadata?.find((m) => /RELEASED|ГОД|ВЫПУСК/i.test(m.title ?? ""))?.text?.trim() ?? null;
    const yearMatch = yearRaw ? /\b(19\d{2}|20\d{2})\b/.exec(yearRaw) : null;
    const year = yearMatch ? yearMatch[1] : null;

    const lyricsSec = raw.sections?.find((s) => s.type?.toUpperCase() === "LYRICS");
    let lyrics = lyricsSec?.text?.join("\n")?.trim() || null;
    if (!lyrics) {
      lyrics = await fetchLyricsFallback(title, artist);
    }

    const appleOpt = raw.hub?.options?.find((o) => o.type?.toUpperCase() === "OPEN" && o.providername?.toUpperCase() === "APPLEMUSIC");
    const appleUri = appleOpt?.actions?.find((a) => a.name === "hub:applemusic:deeplink")?.uri;
    let appleMusicUrl: string | null = null;
    if (appleUri) {
      const cleaned = appleUri.replace(/^.*music\.apple\.com/, "https://music.apple.com").split("&")[0];
      if (cleaned.startsWith("https://")) appleMusicUrl = cleaned;
    }

    const coverUrl = upscaleCover(raw.images?.coverarthq ?? raw.images?.coverart ?? raw.images?.background);
    const q = encodeURIComponent(`${artist} — ${title}`);

    return {
      status: "matched",
      track: {
        title,
        artist,
        album,
        year,
        genre: raw.genres?.primary?.trim() || null,
        coverUrl,
        isrc: raw.isrc?.trim() || null,
        appleMusicUrl,
        shazamUrl: raw.url?.startsWith("https://") ? raw.url : null,
        youtubeSearchUrl: `https://www.youtube.com/results?search_query=${q}`,
        lyrics,
        provider: "shazam",
      },
    };
  } catch (e) {
    return { status: "error", msg: e instanceof Error ? e.message : "network_error" };
  } finally {
    clearTimeout(timer);
  }
}

async function queryAuddFallback(auddToken: string, wavBase64: string): Promise<MatchResult> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 9000);
  try {
    const wavBytes = base64ToBytes(wavBase64);
    const fd = new FormData();
    fd.append("api_token", auddToken.trim());
    fd.append("return", "apple_music,spotify,deezer");
    fd.append("file", new Blob([wavBytes.buffer as ArrayBuffer], { type: "audio/wav" }), "sample.wav");
    const res = await fetch("https://api.audd.io/", { method: "POST", body: fd, signal: ctl.signal });
    if (!res.ok) return { status: "error", msg: `AudD HTTP ${res.status}` };
    const j = (await res.json()) as {
      status?: string;
      result?: {
        title?: string;
        artist?: string;
        album?: string;
        release_date?: string;
        isrc?: string;
        song_link?: string;
        apple_music?: { url?: string; artwork?: { url?: string } };
        deezer?: { album?: { cover_xl?: string; cover_big?: string } };
        spotify?: { album?: { images?: Array<{ url?: string }> } };
      } | null;
      error?: { error_message?: string };
    };
    if (j.status === "error") return { status: "error", msg: j.error?.error_message || "AudD error" };
    const r = j.result;
    const title = r?.title?.trim();
    const artist = r?.artist?.trim();
    if (!r || !title || !artist) return { status: "no_matches" };

    const appleArt = r.apple_music?.artwork?.url?.replace("{w}x{h}", "800x800");
    const coverUrl = r.deezer?.album?.cover_xl || r.deezer?.album?.cover_big || appleArt || r.spotify?.album?.images?.[0]?.url || null;
    const yearMatch = r.release_date ? /^(\d{4})/.exec(r.release_date) : null;
    const lyrics = await fetchLyricsFallback(title, artist);
    const q = encodeURIComponent(`${artist} — ${title}`);

    return {
      status: "matched",
      track: {
        title,
        artist,
        album: r.album?.trim() || null,
        year: yearMatch ? yearMatch[1] : null,
        genre: null,
        coverUrl,
        isrc: r.isrc?.trim() || null,
        appleMusicUrl: r.apple_music?.url || null,
        shazamUrl: r.song_link || null,
        youtubeSearchUrl: `https://www.youtube.com/results?search_query=${q}`,
        lyrics,
        provider: "audd",
      },
    };
  } catch (e) {
    return { status: "error", msg: e instanceof Error ? e.message : "audd_failed" };
  } finally {
    clearTimeout(timer);
  }
}

export const onRequestOptions = (): Response => new Response(null, { status: 204 });

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;
  if (request.method === "OPTIONS") return onRequestOptions();
  if (request.method !== "POST") {
    return json({ status: "error", message: "Method not allowed" }, 405);
  }
  if (!sameOriginFetchSite(Object.fromEntries(request.headers))) {
    return json({ status: "error", message: "cross_origin" }, 403);
  }
  const clientIp = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for") ?? "unknown";
  if (!rateLimit(clientIp)) {
    return json({ status: "error", message: "rate_limited" }, 429, { "Retry-After": "30" });
  }

  let body: RecognizeRequestBody;
  try {
    const raw = await request.text();
    if (raw.length > 2_500_000) throw new Error("payload_too_large");
    body = raw ? (JSON.parse(raw) as RecognizeRequestBody) : {};
  } catch (e) {
    return json({ status: "error", message: e instanceof Error && e.message === "payload_too_large" ? "payload_too_large" : "invalid_json" }, 400);
  }

  const sig = typeof body.signatureUri === "string" ? body.signatureUri.trim() : "";
  const sampleMs = typeof body.sampleMs === "number" && Number.isFinite(body.sampleMs) ? body.sampleMs : 8000;

  if (!sig.startsWith("data:audio/vnd.shazam.sig;base64,") || sig.length < 64 || sig.length > 8_000) {
    return json({ status: "error", message: "Некорректный аудио-отпечаток" }, 400);
  }

  let primary = await queryShazamLocale("ru/RU", "ru_RU", sig, sampleMs);
  if (primary.status === "rate_limited" || primary.status === "error") {
    primary = await queryShazamLocale("en/US", "en_US", sig, sampleMs);
  }

  if (primary.status === "matched") {
    return json({ status: "matched", track: primary.track });
  }

  if (body.auddToken?.trim() && body.wavBase64 && body.wavBase64.length > 100) {
    const fallback = await queryAuddFallback(body.auddToken, body.wavBase64);
    if (fallback.status === "matched") {
      return json({ status: "matched", track: fallback.track });
    }
  }

  if (primary.status === "no_matches") {
    return json({ status: "no_matches" });
  }

  if (primary.status === "rate_limited") {
    return json({ status: "error", message: "Сервис распознавания перегружен — попробуйте через несколько секунд" }, 429);
  }

  return json({ status: "error", message: primary.msg || "Не удалось связаться с сервисом распознавания" }, 502);
}
