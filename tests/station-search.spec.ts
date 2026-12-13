import { expect, test, type Page } from "@playwright/test";
import { openDiscoverSection } from "./discover";

async function openStationSearch(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Быстрый старт/ }).first().click();
  await page.getByRole("navigation", { name: "Разделы" }).getByRole("button", { name: "Найти", exact: true }).click();
  await openDiscoverSection(page, "search");
  await expect(page.getByRole("button", { name: "Radio Browser" })).toBeVisible();
}

const station = {
  stationuuid: "00000000-0000-4000-8000-000000000001",
  name: "Jazz FM",
  url: "https://stream.example.test/jazz",
  url_resolved: "https://stream.example.test/jazz",
  favicon: "",
  tags: "jazz",
  country: "Germany",
  countrycode: "DE",
  state: "",
  language: "english",
  votes: 42,
  codec: "MP3",
  bitrate: 128,
  hls: 0,
  clickcount: 10,
};

test("station categories are Russian and category filters remain combined with station-name search", async ({ page }) => {
  const stationQueries: URL[] = [];
  const radioBrowserRequests: URL[] = [];
  await page.route("**/api/radio-browser/**", async (route) => {
    const url = new URL(route.request().url());
    radioBrowserRequests.push(url);
    if (url.pathname.endsWith("/tags")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          { name: "jazz", stationcount: 500 },
          { name: "downtempo", stationcount: 300 },
          { name: "very-rare-raw-tag", stationcount: 1 },
        ]),
      });
      return;
    }
    if (url.pathname.endsWith("/countries")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ name: "Germany", iso_3166_1: "DE", stationcount: 30 }]) });
      return;
    }
    if (url.pathname.endsWith("/languages")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ name: "english", iso_639: "en", stationcount: 30 }]) });
      return;
    }
    if (url.pathname.endsWith("/search")) {
      stationQueries.push(url);
      const name = url.searchParams.get("name") ?? "";
      // The client also searches transliterations. Do not return Jazz FM for
      // every non-English query (e.g. the Cyrillic variant of "No Match Radio").
      const matchesFixture = !name || /jazz|йазз/i.test(name);
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(matchesFixture ? [station] : []) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
  });

  await openStationSearch(page);
  // Жанровые чипы локализованы по-русски и не показывают сырые теги каталога
  await expect(page.getByRole("button", { name: "Джаз", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Хаус", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ретро", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Lo-Fi", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "jazz", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "very-rare-raw-tag", exact: true })).toHaveCount(0);

  // Чип жанра комбинируется с поиском по названию станции
  await page.getByRole("button", { name: "Джаз", exact: true }).click();
  await expect.poll(() => stationQueries.some((url) => url.searchParams.get("tag") === "jazz")).toBe(true);
  const search = page.locator("input[data-search]");
  await search.fill("Jazz FM");
  await expect(page.getByText("Jazz FM", { exact: true })).toBeVisible();
  await expect.poll(() => stationQueries.some((url) => url.searchParams.get("name") === "Jazz FM" && url.searchParams.get("tag") === "jazz")).toBe(true);

  // Повторный клик по активному чипу снимает жанровый фильтр
  await page.getByRole("button", { name: "Джаз", exact: true }).click();
  await expect.poll(() => stationQueries.some((url) => url.searchParams.get("name") === "Jazz FM" && !url.searchParams.has("tag"))).toBe(true);

  await page.getByRole("button", { name: "Джаз", exact: true }).click();
  await search.fill("No Match Radio");
  await expect(page.getByText("Ничего не нашлось. Попробуйте другой запрос или источник.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Фильтры" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Очистить", exact: true })).toBeVisible();
  // Снятие чипа повторяет запрос без жанрового фильтра
  await page.getByRole("button", { name: "Джаз", exact: true }).click();
  await expect.poll(() => stationQueries.some((url) => url.searchParams.get("name") === "No Match Radio" && !url.searchParams.has("tag"))).toBe(true);
  await page.getByRole("button", { name: "Очистить", exact: true }).click();
  await expect(search).toHaveValue("");
  expect(radioBrowserRequests.length).toBeGreaterThan(0);
  expect(radioBrowserRequests.every((url) => url.origin === new URL(page.url()).origin)).toBe(true);
});

test("Radio Browser недоступен: каскад L1–L3 падает — включается Radio Garden с честным баннером", async ({ page }) => {
  const requests: URL[] = [];
  // L1+L2 (same-origin и резервные origin'ы приложения) — шаблон покрывает все три.
  await page.route("**/api/radio-browser/**", async (route) => {
    requests.push(new URL(route.request().url()));
    await route.abort("failed");
  });
  // L3: прямые CORS-зеркала Radio Browser.
  for (const mirror of ["de1", "nl1", "at1"]) {
    await page.route(`https://${mirror}.api.radio-browser.info/**`, async (route) => {
      requests.push(new URL(route.request().url()));
      await route.abort("failed");
    });
  }

  await openStationSearch(page);

  // Полный отказ каталога — не «Повторить», а запасной эфир: баннер и переключение источника.
  await expect(page.getByText(/показан Radio Garden/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Radio Garden", exact: true })).toHaveAttribute("aria-pressed", "true");
  // Попытки уходили только в наш каскад (прокси/резервные origin'ы) и в официальные зеркала.
  expect(requests.some((url) => url.pathname.endsWith("/search") || url.pathname.endsWith("stations/search"))).toBe(true);
  expect(requests.every((url) => url.pathname.includes("/api/radio-browser") || /\.api\.radio-browser\.info$/.test(url.hostname))).toBe(true);
});

test("Radio Garden searches go through the same-origin proxy and map station results", async ({ page }) => {
  const gardenRequests: URL[] = [];
  await page.route("**/api/radio-browser/**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.route("**/api/radio-garden/search**", async (route) => {
    const url = new URL(route.request().url());
    gardenRequests.push(url);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        hits: {
          hits: [
            {
              _source: {
                code: "GB",
                page: {
                  url: "/listen/bbc-world-service/FXyhz9Xk",
                  type: "channel",
                  title: "BBC World Service",
                  subtitle: "London, United Kingdom",
                },
              },
            },
            {
              _source: {
                code: "GB",
                page: { url: "/visit/london/abc123", type: "place", title: "London" },
              },
            },
          ],
        },
      }),
    });
  });

  await openStationSearch(page);
  await page.getByRole("button", { name: "Radio Garden" }).click();
  const search = page.locator("input[data-search]");
  await search.fill("b");
  await page.waitForTimeout(550);
  expect(gardenRequests).toHaveLength(0);
  await search.fill("bbc");

  await expect(page.getByText("BBC World Service", { exact: true })).toBeVisible();
  await expect.poll(() => gardenRequests.some((url) => url.searchParams.get("q") === "bbc")).toBe(true);
  expect(gardenRequests.every((url) => url.origin === new URL(page.url()).origin)).toBe(true);
  await expect(page.getByText("London, United Kingdom")).toBeVisible();
});
