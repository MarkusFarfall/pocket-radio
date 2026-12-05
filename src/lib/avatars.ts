export interface StockAvatar {
  id: string;
  label: string;
  src: string;
}

/**
 * Коллекция стоковых минималистичных ИИ-аватаров в индустриальной эстетике Pocket Radio
 * (Braun / Teenage Engineering: тёмный обсидиан #16171d, тёплый крем #f5f3ee, сигнальный коралл #e4532b).
 */
export const STOCK_AVATARS: readonly StockAvatar[] = [
  { id: "01-radio", label: "Приёмник", src: "/avatars/01-radio.webp" },
  { id: "02-vinyl", label: "Винил", src: "/avatars/02-vinyl.webp" },
  { id: "03-cassette", label: "Кассета", src: "/avatars/03-cassette.webp" },
  { id: "04-headphones", label: "Наушники", src: "/avatars/04-headphones.webp" },
  { id: "05-mic", label: "Микрофон", src: "/avatars/05-mic.webp" },
  { id: "06-wave", label: "Импульс", src: "/avatars/06-wave.webp" },
  { id: "07-synth", label: "Тюнер", src: "/avatars/07-synth.webp" },
  { id: "08-speaker", label: "Монитор", src: "/avatars/08-speaker.webp" },
  { id: "09-antenna", label: "Радиовышка", src: "/avatars/09-antenna.webp" },
  { id: "10-satellite", label: "Спутник", src: "/avatars/10-satellite.webp" },
] as const;

export const INITIALS_AVATAR_ID = "initials";

export function getStockAvatar(id?: string | null): StockAvatar | null {
  if (!id || id === INITIALS_AVATAR_ID) return null;
  return STOCK_AVATARS.find((a) => a.id === id) ?? null;
}

export function normalizeAvatarId(id?: string | null): string | undefined {
  if (!id) return undefined;
  if (id === INITIALS_AVATAR_ID) return INITIALS_AVATAR_ID;
  return STOCK_AVATARS.some((a) => a.id === id) ? id : undefined;
}

/** Детерминированный стоковый аватар по строке (логину/ID), если пользователь не выбрал вручную «Букву». */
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
