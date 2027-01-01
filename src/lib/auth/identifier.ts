/** Чистый модуль без зависимостей: используют веб-клиент и серверный API /api/v1. */
export const SYNTHETIC_DOMAIN = "login.pocketradio.app";

/**
 * Преобразует пользовательский логин во внутренний GoTrue-идентификатор.
 * Если в логине уже есть `@` (старый аккаунт, зарегистрированный по почте), используется как есть.
 */
export function loginToAuthIdentifier(rawLogin: string): string {
  const clean = rawLogin.trim().toLowerCase();
  if (clean.includes("@")) return clean;
  if (/^[a-z0-9](?:[a-z0-9._+-]*[a-z0-9])?$/.test(clean) && !clean.includes("..") && !clean.startsWith("u-")) {
    return `${clean}@${SYNTHETIC_DOMAIN}`;
  }
  const bytes = new TextEncoder().encode(clean);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `u-${hex}@${SYNTHETIC_DOMAIN}`;
}
