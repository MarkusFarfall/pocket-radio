/**
 * Что может сыграть iPad (MP3 и AAC, в т.ч. Icecast/Shoutcast) и по какому адресу.
 */
import { isProxyableUrl } from "../../src/lib/netGuard.js";
import { audioFormat, fetchMetadata, type FileRow, type MetaData } from "../../src/lib/archive.js";
import { createMemo, mapLimit, UPSTREAM_TIMEOUT_MS } from "./http.js";
import type { Context, Playback } from "./types.js";

/** unknown — расширения нет (обычный эфир/подкаст): считаем пригодным, пока проба не скажет обратное. */
const PLAYABLE = new Set(["mp3", "aac", "m4a", "unknown"]);
export const isPlayableFormat = (format: string) => PLAYABLE.has(format);

const EXTENSIONS: Record<string, string> = {
  mp3: "mp3", mp2: "mp3", mpga: "mp3", aac: "aac", aacp: "aac", m4a: "m4a", m4b: "m4a", mp4: "m4a",
  ogg: "ogg", oga: "ogg", opus: "opus", flac: "flac", wav: "wav", aif: "aiff", aiff: "aiff",
  m3u8: "hls", m3u: "m3u", pls: "pls", wma: "wma", webm: "webm", ape: "ape", wv: "wv",
  bin: "cdda", img: "cdda", iso: "cdda", cue: "cue", zip: "archive", rar: "archive", "7z": "archive",
};

export function detectFormat(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return "unknown";
  }
  const path = url.pathname.toLowerCase();
  const ext = /\.([a-z0-9]{1,5})$/.exec(path)?.[1];
  if (ext && EXTENSIONS[ext]) return EXTENSIONS[ext];
  // Маунты эфиров без расширения: /groovesalad-128-mp3, /stream_aac, /radio.ogg/;
  const token = /(?:^|[-_/.])(mp3|aacp?|ogg|opus|flac)(?=$|[-_/.;0-9])/.exec(path)?.[1];
  if (token) return EXTENSIONS[token];
  const query = (url.searchParams.get("format") ?? "").toLowerCase(); // Jamendo: ?format=mp31
  if (query.startsWith("mp3")) return "mp3";
  return "unknown";
}

export function formatFromContentType(contentType: string): string | null {
  const type = contentType.toLowerCase().split(";")[0].trim();
  if (type === "audio/mpeg" || type === "audio/mp3") return "mp3";
  if (type === "audio/aac" || type === "audio/aacp") return "aac";
  if (type === "audio/mp4" || type === "audio/x-m4a") return "m4a";
  if (type === "audio/opus") return "opus";
  if (type === "audio/ogg" || type === "application/ogg") return "ogg";
  if (type === "audio/flac" || type === "audio/x-flac") return "flac";
  if (type === "audio/wav" || type === "audio/x-wav") return "wav";
  if (type === "application/vnd.apple.mpegurl" || type === "application/x-mpegurl") return "hls";
  return null;
}

export const proxyUrl = (base: string, target: string) => `${base}/api/stream?u=${encodeURIComponent(target)}`;

const blocked = (format: string): Playback => ({ stream_url: null, proxy_url: null, playable: false, format });

/** Правило отдачи: публичный http(s) URL — напрямую, прокси всегда рядом запасным путём. */
export function playbackFor(base: string, rawUrl: string, options: { hls?: boolean; format?: string } = {}): Playback {
  if (!rawUrl) return blocked("unknown");
  // Собственные эндпоинты приложения (обложки/диапазоны) сохранены в аккаунте как относительные.
  if (rawUrl.startsWith("/api/")) {
    const mode = new URLSearchParams(rawUrl.split("?")[1] ?? "").get("mode") ?? "";
    return blocked(mode === "cdda" ? "cdda" : "7z");
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return blocked("local");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return blocked("local");
  // Виртуальные адреса веб-плеера: CD-образ и дорожка внутри .7z декодируются только в браузере.
  if (url.hash.startsWith("#pocket-radio-cdda=")) return blocked("cdda");
  if (url.hash.startsWith("#pocket-radio-7z=")) return blocked("7z");
  // Внутренние адреса (LAN-станции) наружу не отдаём и не проксируем.
  if (!isProxyableUrl(url)) return blocked("lan");
  const format = options.hls ? "hls" : (options.format ?? detectFormat(rawUrl));
  const playable = isPlayableFormat(format);
  const proxied = proxyUrl(base, url.href);
  // Логин:пароль в URL нативные загрузчики не принимают — только прокси.
  const direct = url.username || url.password ? proxied : url.href;
  return { stream_url: direct, proxy_url: proxied, playable, format };
}

/* ----------------------------- обёртки .pls/.m3u ---------------------------- */

const wrapperMemo = createMemo<string | null>(10 * 60_000);

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    while (size < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return text;
}

/** Достаёт первый поток из плейлиста-обёртки. null — не удалось; "#hls" — это HLS. */
export function unwrapPlaylist(ctx: Context, rawUrl: string): Promise<string | null> {
  return wrapperMemo(rawUrl, async () => {
    const res = await ctx.platform.safeFetch(new URL(rawUrl), { timeoutMs: 6_000 });
    if (!res.ok) throw new Error("wrapper_unavailable");
    const text = await readCapped(res, 64_000);
    if (/#EXT-X-/i.test(text)) return "#hls";
    for (const line of text.split(/\r?\n/)) {
      const value = line.trim().replace(/^File\d+\s*=\s*/i, "");
      if (/^https?:\/\//i.test(value)) return value;
    }
    return null;
  }).catch(() => null);
}

/** playbackFor с разворачиванием .pls/.m3u (станции часто сохранены именно так). */
export async function resolvePlayback(ctx: Context, rawUrl: string, options: { hls?: boolean; format?: string } = {}): Promise<Playback> {
  const first = playbackFor(ctx.base, rawUrl, options);
  if (first.format !== "pls" && first.format !== "m3u") return first;
  const inner = await unwrapPlaylist(ctx, rawUrl);
  if (inner === "#hls") return { ...first, format: "hls" };
  return inner ? playbackFor(ctx.base, inner) : first;
}

const probeMemo = createMemo<string | null>(10 * 60_000);

/** Уточняет unknown-формат по Content-Type (ловит OGG/HLS без расширения). Сбой пробы — не приговор. */
export async function probePlayback(ctx: Context, playback: Playback): Promise<Playback> {
  if (playback.format !== "unknown" || !playback.stream_url) return playback;
  const target = playback.stream_url;
  const format = await probeMemo(target, async () => {
    const res = await ctx.platform.safeFetch(new URL(target), { timeoutMs: 6_000, headers: { "Icy-MetaData": "0" } });
    await res.body?.cancel().catch(() => undefined);
    return res.ok ? formatFromContentType(res.headers.get("content-type") ?? "") : null;
  }).catch(() => null);
  return format ? { ...playback, format, playable: isPlayableFormat(format) } : playback;
}

/* ------------------------------- Internet Archive ------------------------------ */

const metaMemo = createMemo<MetaData>(10 * 60_000, 300);

export const archiveMetadata = (identifier: string): Promise<MetaData> =>
  metaMemo(identifier, () => fetchMetadata(identifier, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)));

export const archiveFileUrl = (identifier: string, file: string) =>
  `https://archive.org/download/${encodeURIComponent(identifier)}/${file.split("/").map(encodeURIComponent).join("/")}`;

const stripExt = (name: string) => name.replace(/\.[^./]+$/, "").toLowerCase();
const originalOf = (file: FileRow) => (Array.isArray(file.original) ? file.original[0] : file.original) || file.name;

const MIME_FORMAT: Record<string, string> = {
  "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/ogg": "ogg",
  'audio/ogg; codecs="opus"': "opus", "audio/flac": "flac", "audio/wav": "wav", "audio/aiff": "aiff",
};
const FORMAT_RANK = ["mp3", "m4a", "aac", "ogg", "opus", "flac", "wav", "aiff"];

export interface ArchiveVariant {
  file: FileRow;
  format: string;
}

function variantRank({ file, format }: ArchiveVariant): number {
  const label = (file.format ?? "").toLowerCase();
  // Внутри MP3: VBR-производный, затем прочие, 64 Кбит/с — в последнюю очередь.
  const quality = format !== "mp3" ? 0 : label.includes("vbr") ? 0 : label.includes("64kbps") ? 2 : 1;
  return FORMAT_RANK.indexOf(format) * 10 + quality;
}

/** Файлы релиза → дорожки; в каждой варианты отсортированы «лучший для iPad первым». */
export function archiveTracks(meta: MetaData): ArchiveVariant[][] {
  if (meta.restricted) return [];
  const groups = new Map<string, ArchiveVariant[]>();
  for (const file of meta.files) {
    if (file.private === true || file.private === "true" || file.private === "1") continue;
    const mime = audioFormat(file)?.mime;
    if (!mime) continue;
    const key = stripExt(originalOf(file));
    const variants = groups.get(key) ?? [];
    variants.push({ file, format: MIME_FORMAT[mime] ?? "unknown" });
    groups.set(key, variants);
  }
  return [...groups.values()]
    .map((variants) => variants.sort((a, b) => variantRank(a) - variantRank(b)))
    .sort((a, b) => {
      const ta = parseInt(a[0].file.track ?? "", 10);
      const tb = parseInt(b[0].file.track ?? "", 10);
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
      return a[0].file.name.localeCompare(b[0].file.name, undefined, { numeric: true });
    });
}

export function archiveRef(rawUrl: string): { identifier: string; file: string } | null {
  try {
    const url = new URL(rawUrl);
    if (!/^(?:www\.)?archive\.org$/i.test(url.hostname) || url.hash) return null;
    const match = /^\/download\/([^/]+)\/(.+)$/.exec(url.pathname);
    return match ? { identifier: decodeURIComponent(match[1]), file: decodeURIComponent(match[2]) } : null;
  } catch {
    return null;
  }
}

/**
 * Для элементов плейлиста: если сохранён FLAC/OGG/WAV из Archive.org — подменяем
 * на MP3/M4A-производный того же трека. Нет производного — остаётся playable:false.
 */
export async function preferArchiveDerivatives<T extends Playback & { url: string | null }>(ctx: Context, items: T[]): Promise<T[]> {
  return mapLimit(items, 6, async (item) => {
    const ref = item.url && !item.playable ? archiveRef(item.url) : null;
    if (!ref || !["flac", "ogg", "opus", "wav", "aiff"].includes(item.format)) return item;
    try {
      const track = archiveTracks(await archiveMetadata(ref.identifier)).find((variants) => variants.some((v) => v.file.name === ref.file));
      const best = track?.[0];
      if (!best || !isPlayableFormat(best.format)) return item;
      return { ...item, ...playbackFor(ctx.base, archiveFileUrl(ref.identifier, best.file.name), { format: best.format }) };
    } catch {
      return item;
    }
  });
}
