/**
 * Значки профиля в системе Tint (`g:*` ключи глифов из design/ui/glyphs.tsx).
 * Поддерживает плавную миграцию старых идентификаторов аватаров аккаунта.
 */

export const TINT_AVATAR_IDS = [
  "g:headphones",
  "g:music",
  "g:disc",
  "g:piano",
  "g:guitar",
  "g:coffee",
  "g:waves",
  "g:radio",
  "g:mic",
  "g:moon",
  "g:sun",
  "g:sparkles",
  "g:tape",
  "g:audio",
] as const;

export const STOCK_AVATARS: readonly { id: string; label: string }[] = [
  { id: "g:headphones", label: "Наушники" },
  { id: "g:music", label: "Музыка" },
  { id: "g:disc", label: "Винил" },
  { id: "g:piano", label: "Клавиши" },
  { id: "g:guitar", label: "Гитара" },
  { id: "g:coffee", label: "Кафе" },
  { id: "g:waves", label: "Волна" },
  { id: "g:radio", label: "Приёмник" },
  { id: "g:mic", label: "Микрофон" },
  { id: "g:moon", label: "Ночной эфир" },
  { id: "g:sun", label: "Солнце" },
  { id: "g:sparkles", label: "Искра" },
];

const LEGACY_MAP: Record<string, string> = {
  radio: "g:radio",
  cassette: "g:tape",
  headphones: "g:headphones",
  speaker: "g:audio",
  walkman: "g:headphones",
  wave: "g:waves",
  synth: "g:piano",
  antenna: "g:radio",
  satellite: "g:sparkles",
  bolt: "g:sparkles",
  cat: "g:music",
  astronaut: "g:moon",
  robot: "g:disc",
  fox: "g:sun",
  moon: "g:moon",
  "01-radio": "g:radio",
  "02-vinyl": "g:disc",
  "03-cassette": "g:tape",
  "04-headphones": "g:headphones",
  "05-mic": "g:mic",
  "06-wave": "g:waves",
  "07-synth": "g:piano",
  "08-speaker": "g:audio",
  "09-antenna": "g:radio",
  "10-satellite": "g:sparkles",
};

const VALID_SET = new Set<string>(TINT_AVATAR_IDS);

export function normalizeAvatarId(id?: string | null): string | undefined {
  if (!id) return undefined;
  const mapped = LEGACY_MAP[id] ?? id;
  return VALID_SET.has(mapped) ? mapped : undefined;
}

export function defaultAvatarIdFor(seed: string): string {
  const s = seed.trim().toLowerCase();
  if (!s) return STOCK_AVATARS[0].id;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return STOCK_AVATARS[(h >>> 0) % STOCK_AVATARS.length].id;
}
