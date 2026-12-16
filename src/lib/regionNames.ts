/**
 * Локализованные названия стран/языков через Intl.DisplayNames.
 * Вынесено из radiobrowser.ts (P6): sources.ts нужен только countryName,
 * а тянуть ради него весь Radio Browser клиент в стартовый чанк не нужно.
 */

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["ru"], { type: "region" });
  } catch {
    return null;
  }
})();
const langNames = (() => {
  try {
    return new Intl.DisplayNames(["ru"], { type: "language" });
  } catch {
    return null;
  }
})();

export function countryName(code: string, fallback = ""): string {
  try {
    return regionNames?.of(code.toUpperCase()) || fallback || code;
  } catch {
    return fallback || code;
  }
}

export function languageName(code: string, fallback = ""): string {
  try {
    return langNames?.of(code) || fallback || code;
  } catch {
    return fallback || code;
  }
}
