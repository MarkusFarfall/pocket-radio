/**
 * Виртуальный адрес и оценка длительности для треков внутри .7z архивов Archive.org.
 * Вынесено отдельно от Web Audio стримера SevenZipStreamPlayer, чтобы не тянуть его в стартовый бандл.
 */

export interface SevenZipTrackRef {
  identifier: string;
  file: string;
  start: number;
  end: number;
  codec: "copy" | "zstd";
  ext: string;
  size: number;
}

const HASH_PREFIX = "pocket-radio-7z=";

export function make7zTrackUrl(
  archiveDownloadUrl: string,
  ref: { start: number; end: number; codec: "copy" | "zstd"; ext: string; size: number },
): string {
  const url = new URL(archiveDownloadUrl);
  url.hash = `${HASH_PREFIX}${ref.codec},${ref.start},${ref.end},${encodeURIComponent(ref.ext)},${ref.size}`;
  return url.toString();
}

export function parse7zTrackUrl(rawUrl: string): SevenZipTrackRef | null {
  try {
    const url = new URL(rawUrl);
    if (!url.hash.startsWith(`#${HASH_PREFIX}`)) return null;
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length < 3 || parts[0] !== "download") return null;
    const identifier = decodeURIComponent(parts[1]);
    const file = parts.slice(2).map(decodeURIComponent).join("/");
    if (!identifier || !file) return null;
    const payload = url.hash.slice(HASH_PREFIX.length + 1);
    const m = payload.match(/^(copy|zstd),(\d+),(\d+),([a-z0-9]+),(\d+)$/i);
    if (!m) return null;
    const codec = m[1].toLowerCase() as "copy" | "zstd";
    const start = Number(m[2]);
    const end = Number(m[3]);
    const ext = decodeURIComponent(m[4]).toLowerCase();
    const size = Number(m[5]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) return null;
    return { identifier, file, start, end, codec, ext, size };
  } catch {
    return null;
  }
}

export function sevenZipCopyStreamUrl(ref: SevenZipTrackRef): string {
  const params = new URLSearchParams({
    mode: "7zcopy",
    identifier: ref.identifier,
    file: ref.file,
    start: String(ref.start),
    end: String(ref.end),
    ext: ref.ext,
  });
  return `/api/archive-file?${params.toString()}`;
}

/** Оценивает длительность файла по размеру и расширению (для индикатора прогресса и seek). */
export function estimate7zAudioDuration(size: number, ext: string): number {
  const bytesPerSec =
    ext === "flac" ? 120_000 :
    ext === "wav" ? 176_400 :
    ext === "mp3" || ext === "mp2" ? 24_000 :
    ext === "ogg" || ext === "oga" || ext === "opus" ? 20_000 :
    ext === "m4a" || ext === "aac" || ext === "mp4" ? 24_000 :
    96_000;
  return Math.max(10, Math.round(size / bytesPerSec));
}
