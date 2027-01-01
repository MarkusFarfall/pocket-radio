import type { IncomingMessage, ServerResponse } from "node:http";
import { guardedFetch, guardedFetchText, clientKey } from "./_net.js";
import { sameOriginFetchSite, createRateLimiter } from "../src/lib/netGuard.js";

/** Лимит запросов на IP: шлюз «что в эфире» публичный, но не безлимитный (аудит №2). */
const rateLimit = createRateLimiter(60, 60_000);

// Keep this serverless function self-contained; Vercel bundles `api/` separately from the Vite client.
//
// Серверный шлюз «что сейчас в эфире»: браузер не может читать метаданные чужих потоков
// (CORS + mixed content), поэтому статусы Icecast/SHOUTcast и ICY-теги забирает наш домен:
// 1) Icecast /status-json.xsl → icestats.source[].title / yp_currently_playing
// 2) SHOUTcast v2 /stats?sid=1&json=1 → currentSong
// 3) SHOUTcast v1 /7.html → 7-е поле CSV
// 4) ICY-проба самого потока: Icy-MetaData: 1 → первый блок метаданных → StreamTitle
//
// Защита от SSRF: внутренние адреса не запрашиваем.

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

interface NowPlayingBody {
  url?: string;
}

/** JSON-«гиды» станций без icy-metaint: KEXP (api.kexp.org/v2/plays), SomaFM (/songs/{канал}.json). */
async function probeJsonMeta(u: URL): Promise<{ title: string; artist?: string } | null> {
  const host = u.hostname.toLowerCase();
  if (/(?:^|\.)kexp\./i.test(host)) { // api.kexp.org и потоки kexp.streamguys*.com
    const res = await fetchTimeout("https://api.kexp.org/v2/plays/?limit=10", 6000);
    if (res) {
      try {
        const j = (await res.json()) as { results?: Array<{ play_type?: string; song?: string; artist?: string }> };
        // первый play_type=trackplay (последней записью бывает airbreak — диджей без песни)
        const song = j.results?.find((r) => (!r.play_type || r.play_type === "trackplay") && r.song);
        if (song?.song) return { title: song.song, artist: song.artist || undefined };
      } catch {
        /* ignore */
      }
    }
    return null;
  }
  if (/(?:^|\.)somafm\.com$/i.test(host)) {
    const m = u.pathname.match(/([a-z0-9]+?)\d*\.(?:pls|m3u)$/i);
    if (m) {
      const res = await fetchTimeout(`https://somafm.com/songs/${m[1].toLowerCase()}.json`, 6000);
      if (res) {
        try {
          const j = (await res.json()) as { songs?: Array<{ title?: string; artist?: string }> };
          const song = j.songs?.[0];
          if (song?.title) return { title: song.title, artist: song.artist || undefined };
        } catch {
          /* ignore */
        }
      }
    }
    return null;
  }
  return null;
}

import { isProxyableUrl, isPrivateHostname } from "../src/lib/netGuard.js";

function sendJson(res: ServerResponse, code: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(data);
}

function readJsonBody(req: IncomingMessage, maxBytes = 16_000): Promise<NowPlayingBody> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error("payload_too_large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as NowPlayingBody) : {});
      } catch (e) {
        reject(e instanceof Error ? e : new Error("invalid_json"));
      }
    });
    req.on("error", reject);
  });
}

/** Разбор «Artist - Title» / «Title» в аккуратную пару. */
function splitTitle(raw: string): { title: string; artist?: string } {
  const s = raw.replace(/\s+/g, " ").trim();
  const i = s.indexOf(" - ");
  return i > 0
    ? { artist: s.slice(0, i).trim(), title: s.slice(i + 3).trim() }
    : { title: s };
}


/**
 * Промо-строки в эфире («Donate to …», «Support us») — не песни: в метаданные
 * не пропускаем, чтобы плеер показывал название станции, а не призывы.
 */
const PROMO_TITLE_RE =
  /donate|pledge|support (us|this|your|our)|become a (member|supporter|patron)|commercial[- ]free|поддержа|поддержи|реклам|follow us|visit (us|our)|listen (on |at )?(us|here)|on[- ]air (now|pledge)/i;

function junkTitle(t: string, hostname: string): boolean {
  const s = t.trim().toLowerCase();
  if (s.length < 2) return true;
  if (s === "." || s === "-" || s === "/" || s === "stream" || s === "unnamed") return true;
  if (PROMO_TITLE_RE.test(s)) return true;
  return s === hostname.toLowerCase() || s.endsWith(`.${hostname.toLowerCase()}`);
}

async function fetchTimeout(url: string, ms: number, headers?: Record<string, string>): Promise<Response | null> {
  try {
    // SSRF-guard: DNS-резолв всех адресов, соединение с проверенным IP, редиректы вручную (аудит №1/2/6).
    const res = await guardedFetchText(new URL(url), { headers: { "User-Agent": UA, Accept: "*/*", ...headers }, headerTimeoutMs: ms, idleTimeoutMs: 10_000 });
    if (!res.ok) return null;
    return res;
  } catch {
    return null;
  }
}

async function probeIcecast(origin: string, pathname: string): Promise<{ title: string; artist?: string } | null> {
  const res = await fetchTimeout(`${origin}/status-json.xsl`, 4500);
  if (!res) return null;
  try {
    const j = (await res.json()) as {
      icestats?: { source?: unknown };
    };
    const src = j?.icestats?.source;
    const arr = Array.isArray(src) ? src : src ? [src] : [];
    const mounts = arr as Array<{ listenurl?: string; title?: string; artist?: string; yp_currently_playing?: string }>;
    const mount = mounts.find((m) => m.listenurl && m.listenurl.endsWith(pathname)) ?? mounts[0];
    const rawTitle = mount?.title || mount?.yp_currently_playing;
    if (!rawTitle) return null;
    if (mount?.artist && mount.artist.trim()) {
      const artist = mount.artist.trim();
      const escaped = artist.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const title = rawTitle.replace(new RegExp(`^${escaped}\\s*-\\s*`), "").trim() || rawTitle;
      return { artist, title };
    }
    return splitTitle(rawTitle);
  } catch {
    return null;
  }
}

async function probeShoutcast(origin: string): Promise<{ title: string; artist?: string } | null> {
  const stats = await fetchTimeout(`${origin}/stats?sid=1&json=1`, 4000);
  if (stats) {
    try {
      const j = (await stats.json()) as { currentSong?: string; songtitle?: string };
      const raw = (j.currentSong || j.songtitle || "").trim();
      if (raw && !raw.includes("<")) return splitTitle(raw);
    } catch {
      /* не JSON — идём дальше */
    }
  }
  const v1 = await fetchTimeout(`${origin}/7.html`, 4000);
  if (v1) {
    try {
      const body = (await v1.text()).replace(/<[^>]*>/g, " ").trim();
      const parts = body.split(",");
      if (parts.length >= 7) {
        const raw = parts.slice(6).join(",").trim();
        if (raw) return splitTitle(raw);
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

/** Читаем первые байты потока с ICY-метаданными до первого блока StreamTitle. */
async function probeIcy(url: string): Promise<{ title: string; artist?: string } | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 7000);
  let res: Response | null = null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    res = await guardedFetch(new URL(url), {
      headers: { "User-Agent": UA, "Icy-MetaData": "1", Accept: "*/*" },
      headerTimeoutMs: 7000,
      idleTimeoutMs: 8000,
      signal: ctl.signal,
    });
    const metaint = Number(res.headers.get("icy-metaint") || 0);
    if (!res.ok || !res.body || !Number.isFinite(metaint) || metaint <= 0 || metaint > 64_000) return null;

    reader = res.body.getReader();
    let buffer = new Uint8Array(0);
    const read = async (need: number): Promise<Uint8Array | null> => {
      while (buffer.length < need) {
        const { done, value } = await reader!.read();
        if (done) return null;
        const merged = new Uint8Array(buffer.length + value.length);
        merged.set(buffer);
        merged.set(value, buffer.length);
        buffer = merged;
      }
      const out = buffer.slice(0, need);
      buffer = buffer.slice(need);
      return out;
    };

    // Первый блок метаданных бывает пустым — читаем дальше, пока не появится StreamTitle.
    const decoder = new TextDecoder("utf-8", { fatal: false });
    for (let block = 0; block < 12; block++) {
      const audio = await read(metaint);
      if (!audio) return null;
      const lenByte = await read(1);
      if (!lenByte) return null;
      const metaLen = lenByte[0] * 16;
      if (metaLen <= 0) continue;
      const meta = await read(metaLen);
      if (!meta) return null;
      const m = decoder.decode(meta).match(/StreamTitle\s*=\s*'([^']*)'/i);
      const raw = m?.[1]?.trim();
      if (raw) return splitTitle(raw);
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (reader) {
      await reader.cancel().catch(() => undefined);
    } else if (res?.body) {
      await res.body.cancel().catch(() => undefined);
    }
  }
}

/** Каскад проб «что в эфире». Общий для этого обработчика и /api/v1/stations/{id}/now. */
export async function probeNowPlaying(u: URL): Promise<{ title: string; artist?: string; source: "stream" | "guide" } | null> {
  const probes: Array<Promise<{ title: string; artist?: string } | null>> =
    u.protocol === "https:"
      ? [probeIcecast(u.origin, u.pathname), probeShoutcast(u.origin), probeIcy(u.href)]
      : [probeIcy(u.href), probeIcecast(u.origin, u.pathname), probeShoutcast(u.origin)];

  for (const p of probes) {
    const meta = await p;
    if (meta?.title && !junkTitle(meta.title, u.hostname)) return { title: meta.title, artist: meta.artist, source: "stream" };
  }
  // Поток без метаданных — спрашиваем «гид» станции (KEXP, SomaFM), если он есть
  const guided = await probeJsonMeta(u);
  if (guided?.title && !junkTitle(guided.title, u.hostname)) return { title: guided.title, artist: guided.artist, source: "guide" };
  return null;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Только POST+JSON с нашего сайта: GET-форма вызывалась чужими <img> без preflight (аудит №2).
  if (req.method !== "POST") {
    sendJson(res, 405, { status: "error", message: "Method not allowed" });
    return;
  }
  if (!sameOriginFetchSite(req.headers as Record<string, string>)) {
    sendJson(res, 403, { status: "error", message: "cross_origin" });
    return;
  }
  if (!rateLimit(clientKey(req))) {
    res.setHeader("Retry-After", "30");
    sendJson(res, 429, { status: "error", message: "rate_limited" });
    return;
  }
  let target = "";
  try {
    const body = await readJsonBody(req);
    target = (body.url ?? "").trim();
  } catch {
    sendJson(res, 400, { status: "error", message: "invalid_json" });
    return;
  }
  if (!target) {
    sendJson(res, 400, { status: "error", message: "url_required" });
    return;
  }
  let u: URL;
  try {
    u = new URL(target);
  } catch {
    sendJson(res, 400, { status: "error", message: "invalid_url" });
    return;
  }
  if (!isProxyableUrl(u) || isPrivateHostname(u.hostname)) {
    sendJson(res, 422, { status: "error", message: "unreachable_url" });
    return;
  }

  const meta = await probeNowPlaying(u);
  sendJson(res, 200, meta ? { status: "ok", ...meta } : { status: "no_meta" });
}
