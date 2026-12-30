import type { Page } from "@playwright/test";

/**
 * Аудит №92 (обновление локаторов): разделы «Слушать» переключаются табами
 * `role="tab"` (aria-label табилиста «Разделы обзора») вместо старого Select
 * «Раздел обзора». На мобильной ширине видна сетка 2×3, на планшете/десктопе —
 * капсула-док; скрытый дубликат не попадает в accessibility tree, поэтому
 * `getByRole("tab")` резолвится ровно в один видимый таб.
 */
const TAB_LABELS: Record<string, string> = {
  feed: "Лента Подкасты и музыка",
  packs: "Паки Готовые подборки",
  search: "Поиск станций Мировой каталог",
  podcasts: "Подкасты Шоу и выпуски",
  collections: "Каталог музыки Скачать в плеер",
  playlists: "Каталоги M3U Списки потоков со всего мира",
};

export async function openDiscoverSection(page: Page, id: keyof typeof TAB_LABELS | string) {
  const label = TAB_LABELS[id] ?? id;
  // В песочнице первый батч ленты может грузиться >12с — ждём таб дольше дефолта.
  // force: таб может анимироваться под открытой модалкой — проверка стабильности не проходит в песочнице
  // exact: подстроки пересекаются («Подкасты» ⊂ «Лента Подкасты и музыка») — нужен полный
  // accessible name таба (label + sublabel)
  await page.getByRole("tab", { name: label, exact: true }).click({ timeout: 30_000, force: true });
}
