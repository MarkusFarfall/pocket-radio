// Cloudflare Pages Function: POST /api/nowplaying
// Порт серверного шлюза «что сейчас в эфире» (исходник — api/nowplaying.ts под Vercel).
// Браузер не может читать статусы Icecast/SHOUTcast чужих потоков (CORS, mixed content),
// поэтому метаданные забирает наш домен: status-json.xsl → /stats → /7.html → ICY-проба.

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

interface NowPlayingBody {
  url?: string;
}

/** JSON-«гиды» станций без icy-metaint: KEXP (api.kexp.org/v2/plays), SomaFM (/songs/{канал}.json). */
async function probeJsonMeta(u: URL): Promise<{ title: string; artist?: string } | null> {
  const host = u.hostname.toLowerCase();
  if (/(?:^|\.)kexp\./i.test(host)) { // api.kexp.org и потоки kexp.streamguys*.com
    const body = await fetchTextTimeout("https://api.kexp.org/v2/plays/?limit=10", 6000);
    if (body) {
      try {
        const j = JSON.parse(body) as { results?: Array<{ play_type?: string; song?: string; artist?: string }> };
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
      const body = await fetchTextTimeout(`https://somafm.com/songs/${m[1].toLowerCase()}.json`, 6000);
      if (body) {
        try {
          const j = JSON.parse(body) as { songs?: Array<{ title?: string; artist?: string }> };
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

import { isProxyableUrl, isPrivateHostname, sameOriginFetchSite, createRateLimiter, fetchWithGuardedRedirects } from "../../src/lib/netGuard";

/** Лимит на IP (в пределах изолята workerd): публичный шлюз, но не безлимитный. */
const rateLimit = createRateLimiter(60, 60_000);

const json = (body: unknown, code = 200, extraHeaders: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extraHeaders },
  });

export const onRequestOptions = (): Response => new Response(null, { status: 204 });

function splitTitle(raw: string): { title: string; artist?: string } {
  const s = raw.replace(/\s+/g, " ").trim();
  const i = s.indexOf(" - ");
  return i > 0 ? { artist: s.slice(0, i).trim(), title: s.slice(i + 3).trim() } : { title: s };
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

/** Таймаут покрывает и чтение тела: иначе сервер, отдавший заголовки и зависший на теле,
 * вешал /stations/{id}/now и /api/nowplaying (таймер снимался сразу после заголовков). */
async function fetchTextTimeout(url: string, ms: number, headers?: Record<string, string>): Promise<string | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetchWithGuardedRedirects(fetch, new URL(url), { headers: { "User-Agent": UA, Accept: "*/*", ...headers }, signal: ctl.signal });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function probeIcecast(origin: string, pathname: string): Promise<{ title: string; artist?: string } | null> {
  const body = await fetchTextTimeout(`${origin}/status-json.xsl`, 4500);
  if (!body) return null;
  try {
    const j = JSON.parse(body) as { icestats?: { source?: unknown } };
    const src = j?.icestats?.source;
    const arr = Array.isArray(src) ? src : src ? [src] : [];
    const mounts = arr as Array<{ listenurl?: string; title?: string; artist?: string; yp_currently_playing?: string }>;
    const mount = mounts.find((m) => m.listenurl && m.listenurl.endsWith(pathname)) ?? mounts[0];
    const rawTitle = mount?.title || mount?.yp_currently_playing;
    if (!rawTitle) return null;
    if (mount?.artist && mount.artist.trim()) {
      const escaped = mount.artist.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const title = rawTitle.replace(new RegExp(`^${escaped}\\s*-\\s*`, "i"), "").trim() || rawTitle;
      return { artist: mount.artist.trim(), title };
    }
    return splitTitle(rawTitle);
  } catch {
    return null;
  }
}

async function probeShoutcast(origin: string): Promise<{ title: string; artist?: string } | null> {
  const statsBody = await fetchTextTimeout(`${origin}/stats?sid=1&json=1`, 4000);
  if (statsBody) {
    try {
      const j = JSON.parse(statsBody) as { currentSong?: string; songtitle?: string };
      const raw = (j.currentSong || j.songtitle || "").trim();
      if (raw && !raw.includes("<")) return splitTitle(raw);
    } catch {
      /* не JSON — идём дальше */
    }
  }
  const v1Body = await fetchTextTimeout(`${origin}/7.html`, 4000);
  if (v1Body) {
    try {
      const body = v1Body.replace(/<[^>]*>/g, " ").trim();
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

/** ICY-проба: читаем поток до первого блока метаданных StreamTitle. */
async function probeIcy(url: string): Promise<{ title: string; artist?: string } | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 7000);
  let resBody: ReadableStream<Uint8Array> | null = null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    const res = await fetchWithGuardedRedirects(fetch, new URL(url), {
      headers: { "User-Agent": UA, "Icy-MetaData": "1", Accept: "*/*" },
      signal: ctl.signal,
    });
    resBody = res.body;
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
    } else if (resBody) {
      await resBody.cancel().catch(() => undefined);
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

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;
  if (request.method === "OPTIONS") return onRequestOptions();
  if (request.method !== "POST") return json({ status: "error", message: "Method not allowed" }, 405);
  // Только same-origin (GET-форма вызывалась чужими <img>, аудит №2) + лимит на IP.
  if (!sameOriginFetchSite(Object.fromEntries(request.headers))) {
    return json({ status: "error", message: "cross_origin" }, 403);
  }
  const clientIp = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for") ?? "unknown";
  if (!rateLimit(clientIp)) {
    return json({ status: "error", message: "rate_limited" }, 429, { "Retry-After": "30" });
  }

  let body: NowPlayingBody;
  try {
    const raw = await request.text();
    if (raw.length > 16_000) return json({ status: "error", message: "payload_too_large" }, 400);
    body = raw ? (JSON.parse(raw) as NowPlayingBody) : {};
  } catch {
    return json({ status: "error", message: "invalid_json" }, 400);
  }

  const target = (body.url ?? "").trim();
  if (!target) return json({ status: "error", message: "url_required" }, 400);

  let u: URL;
  try {
    u = new URL(target);
  } catch {
    return json({ status: "error", message: "invalid_url" }, 400);
  }
  if (!isProxyableUrl(u) || isPrivateHostname(u.hostname)) {
    return json({ status: "error", message: "unreachable_url" }, 422);
  }

  const meta = await probeNowPlaying(u);
  return json(meta ? { status: "ok", ...meta } : { status: "no_meta" });
}
