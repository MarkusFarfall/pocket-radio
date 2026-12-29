/**
 * Исправляет mojibake из UTF-8/CP1251/Latin-1/Windows-1252 метаданных.
 * Примеры: «ÐœÑƒÐ·Ñ‹ÐºÐ°» → «Музыка», «Ðîìàíñ» → «Романс».
 */

const UTF8_FATAL_DECODER = new TextDecoder("utf-8", { fatal: true });
const WIN1251_DECODER = new TextDecoder("windows-1251");
const PURE_ASCII_RE = /^[\x20-\x7e]*$/;
const MULTI_SPACE_RE = /\s+/g;

let cp1251Reverse: Map<string, number> | null = null;
let cp1252Reverse: Map<string, number> | null = null;

function cpMap(): Map<string, number> {
  if (cp1251Reverse) return cp1251Reverse;
  const m = new Map<string, number>();
  const bytes = new Uint8Array(256);
  for (let i = 0; i < 256; i++) bytes[i] = i;
  const chars = WIN1251_DECODER.decode(bytes);
  Array.from(chars).forEach((c, i) => m.set(c, i));
  cp1251Reverse = m;
  return m;
}

function cp1252Map(): Map<string, number> {
  if (cp1252Reverse) return cp1252Reverse;
  const m = new Map<string, number>();
  const special = [
    "€", "", "‚", "ƒ", "„", "…", "†", "‡", "ˆ", "‰", "Š", "‹", "Œ", "", "Ž", "",
    "", "‘", "’", "“", "”", "•", "–", "—", "˜", "™", "š", "›", "œ", "", "ž", "Ÿ",
  ];
  for (let byte = 0; byte < 256; byte += 1) {
    const char = byte >= 0x80 && byte <= 0x9f ? special[byte - 0x80] : String.fromCharCode(byte);
    if (char) m.set(char, byte);
  }
  cp1252Reverse = m;
  return m;
}

function bytesLatin(s: string): Uint8Array | null {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const n = s.charCodeAt(i);
    if (n > 255) return null;
    out[i] = n;
  }
  return out;
}

function bytesCp(s: string): Uint8Array | null {
  const map = cpMap();
  const chars = Array.from(s);
  const out = new Uint8Array(chars.length);
  for (let i = 0; i < chars.length; i++) {
    const n = map.get(chars[i]);
    if (n === undefined) return null;
    out[i] = n;
  }
  return out;
}

function bytesCp1252(s: string): Uint8Array | null {
  const map = cp1252Map();
  const chars = Array.from(s);
  const out = new Uint8Array(chars.length);
  for (let i = 0; i < chars.length; i++) {
    const n = map.get(chars[i]);
    if (n === undefined) return null;
    out[i] = n;
  }
  return out;
}

function decode1251(bytes: Uint8Array | null): string | null {
  return bytes ? WIN1251_DECODER.decode(bytes) : null;
}

function utf8(bytes: Uint8Array | null): string | null {
  if (!bytes) return null;
  try {
    return UTF8_FATAL_DECODER.decode(bytes);
  } catch {
    return null;
  }
}

function badness(s: string): number {
  let n = 0;
  n += (s.match(/[\uFFFD□]/g) ?? []).length * 12;
  n += (s.match(/[ÃÂÐÑ]/g) ?? []).length * 4;
  // CP1251 bytes decoded as Latin-1 often become runs like «Íàóòèëóñ»,
  // which have no UTF-8 replacement characters or the usual «Ð/Ñ» markers.
  n += (s.match(/[\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff]{3,}/g) ?? []).reduce((sum, run) => sum + run.length * 2, 0);
  n += (s.match(/[РС][А-Яа-яЁё]/g) ?? []).length * 3;
  n += (s.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g) ?? []).length * 8;
  // Чередование «А + квадратик/мусор» тоже характерно для сломанного UTF.
  n += (s.match(/[А-ЯЁ][^\p{L}\p{N}\s.,!?:;()'"\-]{1,2}/gu) ?? []).length * 2;
  return n;
}

export function fixText(raw: string | undefined | null): string {
  if (typeof raw !== "string" || !raw) return "";
  let value = raw.replace(/\0/g, "").trim();
  if (!value) return "";
  if (PURE_ASCII_RE.test(value)) return value.replace(MULTI_SPACE_RE, " ");
  for (let round = 0; round < 3; round++) {
    const curBad = badness(value);
    if (curBad === 0) break;
    const latinBytes = bytesLatin(value);
    const utf8Candidates = [utf8(latinBytes), utf8(bytesCp1252(value)), utf8(bytesCp(value))]
      .filter((x): x is string => !!x && x !== value);
    // Prefer a valid, improving UTF-8 step before a lossy CP1251 reinterpretation.
    // Double-encoded Archive titles need two steps; greedy CP1251 scoring stranded them
    // in convincing-looking but unreadable Cyrillic after the very first step.
    const utf8Step = utf8Candidates.find((candidate) => badness(candidate) < curBad);
    if (utf8Step) { value = utf8Step; continue; }
    const candidates = [decode1251(latinBytes)].filter((x): x is string => !!x && x !== value);
    let best = value;
    let score = curBad;
    for (const c of candidates) {
      const s = badness(c);
      if (s < score) {
        best = c;
        score = s;
      }
    }
    if (best === value) break;
    value = best;
  }
  return value.replace(MULTI_SPACE_RE, " ").trim();
}

/** Выбирает самый читаемый вариант из нескольких декодировок. */
export function bestText(...variants: string[]): string {
  return variants.map(fixText).filter(Boolean).sort((a, b) => badness(a) - badness(b) || b.length - a.length)[0] ?? "";
}
/** Исполнитель для поиска: отдельное поле метаданных или «Исполнитель — Трек» из названия эфира. */
export function artistOfMeta(meta?: { title?: string; artist?: string } | null): string | null {
  const a = (meta?.artist ?? "").trim();
  if (a) return a;
  const parts = (meta?.title ?? "").trim().split(/\s+[-\u2013\u2014]\s+/);
  return parts.length >= 2 && parts[0].trim() ? parts[0].trim() : null;
}
