import type { Page } from "@playwright/test";

/**
 * Аудит №92 (обновление локаторов): разделы «Слушать» переключаются табами
 * `role="tab"` (aria-label табилиста «Разделы обзора») вместо старого Select
 * «Раздел обзора». На мобильной ширине видна сетка 2×3, на планшете/десктопе —
 * капсула-док; скрытый дубликат не попадает в accessibility tree, поэтому
 * `getByRole("tab")` резолвится ровно в один видимый таб.
 */
const TAB_LABELS: Record<string, string> = {
  feed: "Лента",
  packs: "Паки",
  search: "Поиск станций",
  podcasts: "Подкасты",
  collections: "Музыка офлайн",
  playlists: "Каталоги M3U",
};

export async function openDiscoverSection(page: Page, id: keyof typeof TAB_LABELS | string) {
  const label = TAB_LABELS[id] ?? id;
  // В песочнице первый батч ленты может грузиться >12с — ждём таб дольше дефолта.
  await page.getByRole("tab", { name: label }).click({ timeout: 30_000 });
}
