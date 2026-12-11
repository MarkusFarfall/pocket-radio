import { expect, test, type Page } from "@playwright/test";
import { openDiscoverSection } from "./discover";

/**
 * Карточка релиза («Где слушать»: Archive-совпадения, проверка Openverse/Commons по
 * требованию, честный пустой итог) была частью удалённой панели «Дискография
 * исполнителя» — эти 7 сценариев нечего проверять, UI не рендерится нигде.
 * Живой сценарий здесь один: Audius как основной источник поиска «Музыка офлайн».
 * Поиск запускается дебаунсом (360 мс) после ввода — кнопки «Найти» в UI нет.
 */

const json = (value: unknown) => ({
  status: 200,
  contentType: "application/json",
  headers: { "Access-Control-Allow-Origin": "*" },
  body: JSON.stringify(value),
});

const audiusTrack = (overrides: Record<string, unknown> = {}) => ({
  id: "track2",
  title: "Небо Лондона",
  duration: 198,
  is_streamable: true,
  is_downloadable: false,
  permalink: "/sidxkick/nebo-londona",
  artwork: { "480x480": "https://example.test/art.jpg" },
  user: { name: "SIDXKICK", handle: "sidxkick" },
  license: "",
  ...overrides,
});

test("Audius доступен и как основной источник поиска", async ({ page }) => {
  const queries: URL[] = [];
  await page.route("https://api.audius.co/**", (route) => route.fulfill(json({ data: [] })));
  await page.route("https://api.audius.co/v1/tracks/search**", (route) => {
    queries.push(new URL(route.request().url()));
    return route.fulfill(json({ data: [audiusTrack()] }));
  });
  await page.route("https://api.openverse.org/**", (route) => route.fulfill(json({ results: [], page_count: 0 })));
  await page.route("https://commons.wikimedia.org/**", (route) => route.fulfill(json({ query: { pages: {} } })));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Слушать", exact: true }).click();
  await openDiscoverSection(page, "collections");
  await page.getByLabel("Источник музыки").selectOption("audius");
  await page.getByLabel("Запрос для поиска офлайн-музыки").fill("Земфира");

  const row = page.locator("main .card.divide-y .row-hover").filter({ hasText: "Небо Лондона" });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Небо Лондона");
  await expect(row).toContainText("SIDXKICK · Audius");
  // Автор не разрешил скачивание — кнопки «Скачать в плейлист» у трека нет.
  await expect(row.getByRole("button", { name: "Скачать в плейлист" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "В плейлист", exact: true })).toBeVisible();

  const search = queries.find((u) => u.searchParams.get("query") === "Земфира");
  expect(search).toBeTruthy();
  expect(search!.searchParams.get("app_name")).toBeTruthy();
  expect(queries.length).toBeGreaterThan(0);
});
