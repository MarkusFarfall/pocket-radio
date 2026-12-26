import { expect, test, type Page } from "@playwright/test";

async function openFeed(page: Page) {
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto("/discover");
  await expect(page.locator('[data-discover-panel="feed"]')).toBeVisible({ timeout: 60_000 });
  return page.locator('[data-discover-panel="feed"]');
}

function makeArchiveDocs(prefix: string, count: number, startIdx = 1) {
  return Array.from({ length: count }, (_, i) => {
    const n = startIdx + i;
    return {
      identifier: `${prefix}-alb-${n}`,
      title: `${prefix} Album ${n}`,
      creator: `Artist ${n}`,
      year: String(1990 + (n % 30)),
      downloads: 5000 - n,
      mediatype: "audio",
    };
  });
}

test("1-click Only Archive.org chip loads 18 albums, randomizes on refresh, paginates, plays directly, searches, and handles format filters", async ({ page }) => {
  const seenArchiveUrls: string[] = [];

  await page.route("https://archive.org/advancedsearch.php*", async (route) => {
    const url = route.request().url();
    seenArchiveUrls.push(url);
    const parsed = new URL(url);
    const q = parsed.searchParams.get("q") ?? "";
    const pageNum = Number(parsed.searchParams.get("page") ?? "1");

    if (q.includes("space") && q.includes("rock")) {
      const isExactPhrase = q.includes('"space rock"');
      const docs = isExactPhrase ? [] : makeArchiveDocs("SpaceRock", 5, 1);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ response: { docs, numFound: docs.length } }),
      });
      return;
    }

    const qHash = [...q].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 997, 7);
    const sortTag = (parsed.searchParams.get("sort[]") ?? "dl").slice(0, 4);
    const docs = makeArchiveDocs(`IA-${qHash}-${sortTag}-P${pageNum}`, 30, 1);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ response: { docs, numFound: 150 } }),
    });
  });

  await page.route("https://archive.org/metadata/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        metadata: { title: "Mock Archive Album", creator: "Mock Artist" },
        files: [
          { name: "01_intro.mp3", format: "VBR MP3", title: "Intro Track", length: "180", size: "3000000" },
        ],
      }),
    });
  });

  await page.route("https://itunes.apple.com/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ results: [] }) }));
  await page.route("https://api.audius.co/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [] }) }));
  await page.route("**/api/openverse**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ results: [] }) }));
  await page.route("https://commons.wikimedia.org/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ query: { pages: {} } }) }));

  await page.setViewportSize({ width: 1280, height: 800 });
  const feed = await openFeed(page);

  // 1-click "Только Archive.org" chip right on the main bar
  const onlyIaChip = feed.getByRole("button", { name: "Только Archive.org" }).first();
  await expect(onlyIaChip).toBeVisible();
  await onlyIaChip.click();
  await expect(onlyIaChip).toHaveAttribute("aria-pressed", "true");

  // Hero shows Archive.org mode with play & random buttons
  await expect(feed.getByText(/Archive\.org · Микс для вас · 18 альбомов/)).toBeVisible();
  await expect(feed.getByRole("button", { name: "Слушать альбом", exact: true })).toBeVisible();
  await expect(feed.getByRole("button", { name: "Случайный", exact: true })).toBeVisible();

  const iaCards = feed.locator('article[data-feed-source="ia"]');
  await expect(iaCards).toHaveCount(18);
  expect(await feed.locator('article:not([data-feed-source="ia"])').count()).toBe(0);

  // Direct 1-click "Слушать" button exists on album cards
  await expect(iaCards.first().getByRole("button", { name: /^Слушать альбом / })).toBeVisible();

  // Refresh re-rolls seed and produces a different album order/selection
  const firstTitlesBefore = await iaCards.locator("h3").allTextContents();
  await feed.getByRole("button", { name: "Обновить ленту" }).click();
  await expect(iaCards).toHaveCount(18);
  await expect
    .poll(async () => JSON.stringify(await iaCards.locator("h3").allTextContents()))
    .not.toBe(JSON.stringify(firstTitlesBefore));

  // Load next batch via button
  await feed.getByRole("button", { name: "Показать ещё" }).click();
  await expect(iaCards).toHaveCount(36);

  // Switching format to "Только аудиодорожки" shows clear Archive.org explanation (no runaway refetch loop)
  await feed.getByRole("button", { name: "Фильтры ленты" }).click();
  const reqCountBeforeFilter = seenArchiveUrls.length;
  await feed.getByRole("button", { name: "Только аудиодорожки", exact: true }).click();
  await expect(feed.getByText("В Archive.org — альбомы и сборники")).toBeVisible();
  await page.waitForTimeout(300);
  expect(seenArchiveUrls.length).toBe(reqCountBeforeFilter);

  await feed.getByRole("button", { name: "Показать альбомы" }).click();
  await expect(iaCards).toHaveCount(36);

  // Free-text multi-word search uses searchArchiveAudio fallback (exact phrase -> AND tokens)
  await feed.getByRole("textbox", { name: "Поиск по бесконечной ленте" }).fill("space rock");
  await expect(feed.getByText("SpaceRock Album 1")).toBeVisible();
  await expect(feed.getByText(/Вы долистали до конца/)).toBeVisible();

  // Switching content to "Подкасты" auto-enables Apple Podcasts (no empty deadlock)
  const filterBtn = feed.getByRole("button", { name: "Фильтры ленты" });
  if ((await filterBtn.getAttribute("aria-expanded")) !== "true") await filterBtn.click();
  await feed.locator('[aria-label="Тип контента ленты"]').getByRole("button", { name: "Подкасты" }).click();
  await expect(feed.getByRole("button", { name: "Apple Podcasts", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("Feed shows real error state with retry when all sources fail", async ({ page }) => {
  await page.route("https://archive.org/advancedsearch.php*", (r) => r.fulfill({ status: 500, body: "error" }));
  await page.route("https://itunes.apple.com/**", (r) => r.fulfill({ status: 500, body: "error" }));
  await page.route("https://api.audius.co/**", (r) => r.fulfill({ status: 500, body: "error" }));
  await page.route("**/api/openverse**", (r) => r.fulfill({ status: 500, body: "error" }));
  await page.route("https://commons.wikimedia.org/**", (r) => r.fulfill({ status: 500, body: "error" }));

  const feed = await openFeed(page);
  await expect(feed.getByText("Лента не загрузилась")).toBeVisible({ timeout: 20_000 });
  await expect(feed.getByRole("button", { name: "Повторить" })).toBeVisible();
});
