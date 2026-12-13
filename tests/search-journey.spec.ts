import { expect, test, type Page } from "@playwright/test";
import { openDiscoverSection } from "./discover";

/**
 * Сценарий первого поиска станций (docs/concept-first-search.md, этап 1):
 *  — вкладка раздела называется «Найти» (лупа) и ведёт в «Поиск станций»;
 *  — с пустой главной есть вход в поиск: лаунчер + пресеты (Популярное / Из России / Джаз / …);
 *  — пустой запрос показывает популярные, запрос запоминается в «Недавние»;
 *  — свой поток пользователя уходит в открытый каталог Radio Browser (/json/add, best-effort).
 */

const json = (value: unknown) => ({
  status: 200,
  contentType: "application/json",
  headers: { "Access-Control-Allow-Origin": "*" },
  body: JSON.stringify(value),
});

const RB_STATION = {
  stationuuid: "9af1aa62-850f-4e0a-b3c7-2f3c3a9d1111",
  name: "Radio Record",
  url: "http://radiorecord.host/rock",
  url_resolved: "http://radiorecord.host/rock",
  favicon: "",
  tags: "rock,dance",
  country: "Russia",
  countrycode: "RU",
  state: "",
  language: "russian",
  votes: 1234,
  codec: "MP3",
  bitrate: 128,
  hls: 0,
  clickcount: 42000,
  homepage: "https://radiorecord.ru",
};

interface Opts {
  searchCalls?: URL[];
}

async function mockCatalog(page: Page, { searchCalls }: Opts = {}) {
  await page.route("**/api/radio-browser/search**", (route) => {
    searchCalls?.push(new URL(route.request().url()));
    return route.fulfill(json([RB_STATION]));
  });
  await page.route("**/api/radio-browser/countries**", (route) =>
    route.fulfill(json([{ name: "Russia", iso_3166_1: "RU", stationcount: 900 }]))
  );
  await page.route("**/api/radio-browser/languages**", (route) =>
    route.fulfill(json([{ name: "russian", iso_639: "ru", stationcount: 800 }]))
  );
  await page.route("**/api/radio-browser/click**", (route) => route.fulfill(json({ ok: true })));
}

const boot = (page: Page) =>
  page.addInitScript(() => {
    localStorage.setItem("pr.guest", "1");
    localStorage.removeItem("radio.recentSearches");
  });

test("раздел «Найти» ведёт в поиск станций; пустой запрос — популярные", async ({ page }) => {
  const searchCalls: URL[] = [];
  await mockCatalog(page, { searchCalls });
  await boot(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });

  const nav = page.getByRole("navigation", { name: "Разделы", exact: true });
  await nav.getByRole("button", { name: /^Найти(?: \d)?$/ }).click();
  await expect(page.locator('main[data-tab-panel="discover"] h1')).toHaveText("Найти");

  await openDiscoverSection(page, "search");
  await expect(page.getByText("Популярные в мировом каталоге")).toBeVisible();
  await expect(page.getByText("Radio Record").first()).toBeVisible();
  const first = searchCalls[0];
  expect(first?.searchParams.get("order")).toBe("clickcount");
});

test("с главной: пресеты открывают поиск, запрос запоминается в «Недавние»", async ({ page }) => {
  const searchCalls: URL[] = [];
  await mockCatalog(page, { searchCalls });
  await boot(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Найти станцию/ })).toBeVisible({ timeout: 60_000 });

  // Пресет «Джаз» открывает «Поиск станций» с уже выбранной подборкой.
  await page.getByRole("button", { name: "Джаз", exact: true }).click();
  await expect(page.getByText("Подборка: jazz")).toBeVisible();
  await expect.poll(() => searchCalls.some((u) => u.searchParams.get("tag") === "jazz")).toBe(true);

  // Запрос → результаты и запись в «Недавние».
  await page.getByPlaceholder("Название, жанр, город…").fill("Ретро ФМ");
  await expect(page.getByText("Результаты: «Ретро ФМ»")).toBeVisible();
  await expect(page.getByText("Radio Record").first()).toBeVisible();

  // Новый заход: недавний запрос доступен одним нажатием.
  const again = await page.context().newPage();
  await again.setViewportSize({ width: 390, height: 844 });
  await again.goto("/");
  await expect(again.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
  await again.getByRole("button", { name: /Найти станцию/ }).click();
  const recentChip = again.getByRole("button", { name: "Ретро ФМ", exact: true });
  await expect(recentChip).toBeVisible();
  await recentChip.click();
  await expect(again.getByText("Результаты: «Ретро ФМ»")).toBeVisible();
  await again.close();
});

test("свой поток пользователя уходит в открытый каталог (POST json/add)", async ({ page }) => {
  const addCalls: { url: string; body: Record<string, string> }[] = [];
  let byurlCalls = 0;
  await page.route("**/api/radio-browser/byurl**", (route) => {
    byurlCalls += 1;
    return route.fulfill(json([]));
  });
  await page.route("**/api/radio-browser/add**", async (route) => {
    addCalls.push({
      url: route.request().url(),
      body: (route.request().postDataJSON() ?? {}) as Record<string, string>,
    });
    return route.fulfill(json({ ok: true }));
  });
  await boot(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Свой адрес потока/ })).toBeVisible({ timeout: 60_000 });

  await page.getByRole("button", { name: /Свой адрес потока/ }).click();
  await page.getByLabel("Адрес потока").fill("http://my-stream.example.test/live.mp3");
  await page.getByLabel("Название").fill("Мой вечерний эфир");
  await page.getByLabel(/^Страна/).fill("ru");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByText("«Мой вечерний эфир» добавлена")).toBeVisible();

  // Вклад в общий каталог: сначала проверка дублей, затем регистрация станции.
  await expect
    .poll(() => addCalls.length, { message: "add должен уйти в прокси", timeout: 10_000 })
    .toBe(1);
  expect(byurlCalls).toBeGreaterThanOrEqual(1);
  // POST с JSON-телом: API требует name, url и countrycode (ISO 3166-1 alpha-2)
  expect(addCalls[0].body.name).toBe("Мой вечерний эфир");
  expect(addCalls[0].body.url).toBe("http://my-stream.example.test/live.mp3");
  expect(addCalls[0].body.countrycode).toBe("RU");
});
