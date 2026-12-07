export type AvatarCategoryId = "hardware" | "signal" | "characters";

export interface AvatarCategory {
  id: AvatarCategoryId;
  label: string;
}

export interface StockAvatar {
  id: string;
  label: string;
  category: AvatarCategoryId;
  /** Прозрачный PNG для светлого/белого фона */
  lightSrc: string;
  /** Прозрачный PNG для тёмного/чёрного фона */
  darkSrc: string;
}

export const AVATAR_CATEGORIES: readonly AvatarCategory[] = [
  { id: "hardware", label: "Аппаратура" },
  { id: "signal", label: "Эфир и сигнал" },
  { id: "characters", label: "Персонажи и знаки" },
] as const;

/**
 * 15 авторских минималистичных аватаров с прозрачным альфа-каналом (.png)
 * в двух вариантах (для светлой и тёмной темы).
 */
export const STOCK_AVATARS: readonly StockAvatar[] = [
  // Аппаратура
  { id: "radio", label: "Приёмник", category: "hardware", lightSrc: "/avatars/radio-light.png", darkSrc: "/avatars/radio-dark.png" },
  { id: "cassette", label: "Кассета", category: "hardware", lightSrc: "/avatars/cassette-light.png", darkSrc: "/avatars/cassette-dark.png" },
  { id: "headphones", label: "Наушники", category: "hardware", lightSrc: "/avatars/headphones-light.png", darkSrc: "/avatars/headphones-dark.png" },
  { id: "speaker", label: "Монитор", category: "hardware", lightSrc: "/avatars/speaker-light.png", darkSrc: "/avatars/speaker-dark.png" },
  { id: "walkman", label: "Плеер", category: "hardware", lightSrc: "/avatars/walkman-light.png", darkSrc: "/avatars/walkman-dark.png" },

  // Эфир и сигнал
  { id: "wave", label: "Импульс", category: "signal", lightSrc: "/avatars/wave-light.png", darkSrc: "/avatars/wave-dark.png" },
  { id: "synth", label: "Тюнер", category: "signal", lightSrc: "/avatars/synth-light.png", darkSrc: "/avatars/synth-dark.png" },
  { id: "antenna", label: "Радиовышка", category: "signal", lightSrc: "/avatars/antenna-light.png", darkSrc: "/avatars/antenna-dark.png" },
  { id: "satellite", label: "Спутник", category: "signal", lightSrc: "/avatars/satellite-light.png", darkSrc: "/avatars/satellite-dark.png" },
  { id: "bolt", label: "Разряд", category: "signal", lightSrc: "/avatars/bolt-light.png", darkSrc: "/avatars/bolt-dark.png" },

  // Персонажи и знаки
  { id: "cat", label: "Кот-диджей", category: "characters", lightSrc: "/avatars/cat-light.png", darkSrc: "/avatars/cat-dark.png" },
  { id: "astronaut", label: "Космонавт", category: "characters", lightSrc: "/avatars/astronaut-light.png", darkSrc: "/avatars/astronaut-dark.png" },
  { id: "robot", label: "Аудио-бот", category: "characters", lightSrc: "/avatars/robot-light.png", darkSrc: "/avatars/robot-dark.png" },
  { id: "fox", label: "Оригами-лис", category: "characters", lightSrc: "/avatars/fox-light.png", darkSrc: "/avatars/fox-dark.png" },
  { id: "moon", label: "Ночной эфир", category: "characters", lightSrc: "/avatars/moon-light.png", darkSrc: "/avatars/moon-dark.png" },
] as const;

const LEGACY_MAP: Record<string, string> = {
  "01-radio": "radio",
  "02-vinyl": "synth",
  "03-cassette": "cassette",
  "04-headphones": "headphones",
  "05-mic": "radio",
  "06-wave": "wave",
  "07-synth": "synth",
  "08-speaker": "speaker",
  "09-antenna": "antenna",
  "10-satellite": "satellite",
  "g:headphones": "headphones",
  "g:music": "cat",
  "g:disc": "robot",
  "g:piano": "synth",
  "g:guitar": "walkman",
  "g:coffee": "fox",
  "g:waves": "wave",
  "g:radio": "radio",
  "g:mic": "antenna",
  "g:moon": "moon",
  "g:sun": "astronaut",
  "g:sparkles": "bolt",
  "g:tape": "cassette",
  "g:audio": "speaker",
};

const VALID_SET = new Set<string>(STOCK_AVATARS.map((a) => a.id));

export function normalizeAvatarId(id?: string | null): string | undefined {
  if (!id) return undefined;
  const mapped = LEGACY_MAP[id] ?? id;
  return VALID_SET.has(mapped) ? mapped : undefined;
}

export function randomAvatarId(excludeId?: string): string {
  const pool = excludeId ? STOCK_AVATARS.filter((a) => a.id !== excludeId) : STOCK_AVATARS;
  const list = pool.length ? pool : STOCK_AVATARS;
  return list[Math.floor(Math.random() * list.length)].id;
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

export function getStockAvatar(id?: string | null, fallbackSeed = ""): StockAvatar {
  const clean = normalizeAvatarId(id);
  if (clean) return STOCK_AVATARS.find((a) => a.id === clean)!;
  const fallbackId = defaultAvatarIdFor(fallbackSeed);
  return STOCK_AVATARS.find((a) => a.id === fallbackId) ?? STOCK_AVATARS[0];
}
