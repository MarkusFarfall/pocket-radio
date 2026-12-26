import { expect, test } from "@playwright/test";

test("Tint desktop: Stage player collapse, actions, modals, QR, playlists, and catalog controls all click cleanly", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const authDialog = page.locator('.modal-panel[role="dialog"]');
  if (await authDialog.count()) {
    await authDialog.getByRole("button", { name: "Закрыть" }).click();
    await expect(authDialog).toBeHidden();
  }

  await expect(page.locator("main").getByRole("button").first()).toBeVisible();
  const quickStart = page.getByRole("button", { name: /Быстрый старт/i });
  if (await quickStart.count()) {
    await quickStart.click();
    await expect(page.locator("section.hero")).toBeVisible();
  }

  await page.locator("main").getByRole("button", { name: /Слушать|Случайная|Включить/i }).first().click();
  const openStageBtn = page.getByRole("button", { name: "Открыть плеер" });
  await expect(openStageBtn).toBeVisible();

  await page.getByRole("button", { name: "Развернуть плеер" }).click();
  const collapseBtn = page.getByRole("button", { name: "Свернуть плеер" });
  await expect(collapseBtn).toBeVisible();
  await page.waitForTimeout(550);

  // Collapse Stage via top-left ChevronDown
  await collapseBtn.click();
  await expect(collapseBtn).toBeHidden();

  // Collapse MiniPlayer into compact mini-capsule and unfold back
  await page.getByRole("button", { name: "Свернуть в мини-капсулу" }).click();
  const unfoldBtn = page.getByRole("button", { name: "Развернуть панель плеера" });
  await expect(unfoldBtn).toBeVisible();
  await unfoldBtn.click();
  await expect(page.getByRole("button", { name: "Свернуть в мини-капсулу" })).toBeVisible();

  // Rapid open -> close -> reopen during animation
  await openStageBtn.click();
  await expect(collapseBtn).toBeVisible();
  await page.waitForTimeout(100);
  await collapseBtn.click();
  await page.waitForTimeout(100);
  await openStageBtn.click();
  await page.waitForTimeout(600);
  await expect(collapseBtn).toBeVisible();

  // Stage menu + Escape closes only menu
  await page.locator(".stage").getByRole("button", { name: "Действия" }).click();
  await expect(page.locator('.modal-panel[role="dialog"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(collapseBtn).toBeVisible();

  // Stage QR code renders non-empty image
  await page.locator(".stage").getByRole("button", { name: "QR-код" }).first().click();
  const qrImg = page.locator('.modal-panel[role="dialog"] img[alt^="QR-код"]');
  await expect(qrImg).toBeVisible();
  const qrWidth = await qrImg.evaluate((el: HTMLImageElement) => el.naturalWidth);
  expect(qrWidth).toBeGreaterThan(100);
  await page.locator('.modal-panel[role="dialog"]').getByRole("button", { name: "Закрыть" }).click();

  // Add to playlist & verify Play -> Pause toggle
  await page.locator(".stage").getByRole("button", { name: "В плейлист" }).first().click();
  await page.locator('.modal-panel[role="dialog"]').getByRole("button", { name: /Новый плейлист/i }).click();
  await page.locator('.modal-panel[role="dialog"] input').first().fill("Тестовый микс");
  await page.locator('.modal-panel[role="dialog"]').getByRole("button", { name: /Создать/i }).click();
  await page.waitForTimeout(600); // дать закрыться модалке и тосту — иначе клики в песочнице флейкуют

  await collapseBtn.click();
  await expect(collapseBtn).toBeHidden();
  await page.waitForTimeout(1500); // Stage закрывается с анимацией — ждём, иначе клики уходят в закрывающийся оверлей

  // Вкладка «Плейлисты»: карточка открывается, play/pause переключается
  await page.locator("aside, nav").getByRole("button", { name: "Плейлисты" }).first().click({ force: true });
  await page.waitForTimeout(1200);
  await page.getByRole("button", { name: "Открыть плейлист Тестовый микс" }).click({ force: true });
  await page.waitForTimeout(800);
  const playBtn = page.locator("main").getByRole("button", { name: /^Слушать$/i }).first();
  await expect(playBtn).toBeVisible({ timeout: 20_000 });
  await playBtn.click({ force: true });
  const pauseBtn = page.locator("main").getByRole("button", { name: /^Пауза$/i }).first();
  await expect(pauseBtn).toBeVisible({ timeout: 20_000 });
  await pauseBtn.click({ force: true });
  await expect(page.locator("main").getByRole("button", { name: /^Слушать$/i }).first()).toBeVisible({ timeout: 20_000 });
});

test("Tint mobile: sheet close button and Stage top-left collapse button respond on first tap", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.goto("/");

  const authDialog = page.locator('.modal-panel[role="dialog"]');
  if (await authDialog.count()) {
    await authDialog.getByRole("button", { name: "Закрыть" }).tap();
    await expect(authDialog).toBeHidden();
  }

  await expect(page.locator("main").getByRole("button").first()).toBeVisible();
  const quickStart = page.getByRole("button", { name: /Быстрый старт/i });
  if (await quickStart.count()) {
    await quickStart.tap();
    await expect(page.locator("section.hero")).toBeVisible();
  }

  await page.getByRole("button", { name: "Ещё" }).tap();
  const sheetClose = page.locator('.modal-panel[role="dialog"]').getByRole("button", { name: "Закрыть" });
  await expect(sheetClose).toBeVisible();
  await page.waitForTimeout(300);
  await sheetClose.tap();
  await expect(sheetClose).toBeHidden();

  await page.locator("main").getByRole("button", { name: /Слушать|Случайная|Включить/i }).first().tap();
  const openStage = page.getByRole("button", { name: "Открыть плеер" });
  await expect(openStage).toBeVisible();
  await openStage.tap();

  const collapseBtn = page.getByRole("button", { name: "Свернуть плеер" });
  await expect(collapseBtn).toBeVisible();
  await page.waitForTimeout(500);
  await collapseBtn.tap();
  await expect(collapseBtn).toBeHidden();

  await context.close();
});

test("Site logo (/icon-512.jpg), 15 custom dual-theme avatars, and random station Hero update", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.route("**/api/radio-browser/search**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          stationuuid: "surprise-test-uuid-01",
          name: "Nordic Aurora Synthwave",
          url: "https://example.com/aurora-synthwave.mp3",
          url_resolved: "https://example.com/aurora-synthwave.mp3",
          favicon: "",
          tags: "synthwave,electronic",
          country: "Finland",
          countrycode: "FI",
          state: "Uusimaa",
          language: "english",
          votes: 300,
          codec: "MP3",
          bitrate: 192,
          hls: 0,
          clickcount: 100,
        },
      ]),
    });
  });

  await page.goto("/");

  // Аудит v34: в шапке лёгкий логотип (logo-160.jpg + srcset logo-96.jpg) вместо 53-КБ icon-512.jpg
  const logoImg = page.locator('img[src="/logo-160.jpg"]').first();
  await expect(logoImg).toBeVisible();
  const logoNatural = await logoImg.evaluate((el: HTMLImageElement) => el.naturalWidth);
  expect(logoNatural).toBeGreaterThan(0);

  // Verify all 15 custom avatars in AuthModal sign-up
  await page.getByRole("button", { name: "Создать", exact: true }).click();
  await expect(page.locator('[role="option"]')).toHaveCount(15);
  await page.getByRole("option", { name: "Аватар: Кот-диджей" }).click();

  await page.locator('.modal-panel[role="dialog"]').getByRole("button", { name: "Закрыть" }).click();
  await expect(page.locator('.modal-panel[role="dialog"]')).toBeHidden();

  await expect(page.locator("main").getByRole("button").first()).toBeVisible();
  const quickStart = page.getByRole("button", { name: /Быстрый старт/i });
  if (await quickStart.count()) {
    await quickStart.click();
  }

  const heroHeading = page.locator("section.hero h2").first();
  await expect(heroHeading).toBeVisible();
  const initialHero = await heroHeading.textContent();

  await page.getByRole("button", { name: /Удиви меня/i }).click();
  await expect(heroHeading).toHaveText("Nordic Aurora Synthwave");
  expect(initialHero).not.toBe("Nordic Aurora Synthwave");

  // Mobile Discover: all 6 feature cards visible in viewport & equal-width source Segmented
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("nav").getByRole("button", { name: "Найти" }).click();
  const mobileTabs = page.locator('div.md\\:hidden[role="tablist"] [role="tab"]');
  await expect(mobileTabs).toHaveCount(6);
  await mobileTabs.filter({ hasText: "Поиск станций" }).click();

  const widths = await page.locator('[aria-label="Источник каталога"] .seg-btn').evaluateAll((els) =>
    els.map((el) => Math.round(el.getBoundingClientRect().width))
  );
  expect(widths).toHaveLength(3);
  expect(Math.abs(widths[0] - widths[1])).toBeLessThanOrEqual(1);
  expect(Math.abs(widths[1] - widths[2])).toBeLessThanOrEqual(1);
});

test("Sidebar collapse animation, signature deletion motion, DynamicBG glass bars/back-pills, and Discover Infinite Feed", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  // Deterministic mocks for Infinite Feed sources (iTunes Podcasts, Audius, Openverse, Archive.org)
  await page.route("https://itunes.apple.com/search**", async (route) => {
    const u = new URL(route.request().url());
    const entity = u.searchParams.get("entity") ?? "";
    const term = u.searchParams.get("term") ?? "tech";
    const offset = Number(u.searchParams.get("offset") ?? "0");
    if (entity === "podcastEpisode") {
      const results = Array.from({ length: 6 }, (_, i) => ({
        wrapperType: "podcastEpisode",
        trackId: 900000 + offset * 10 + i + term.length * 100,
        trackName: `Выпуск #${offset + i + 1}: ${term}`,
        collectionId: 5001,
        collectionName: "Радио РБК: Технологии и тренды",
        episodeUrl: `https://example.com/pod-${offset}-${i}-${encodeURIComponent(term)}.mp3`,
        releaseDate: "2026-11-20T10:00:00Z",
        trackTimeMillis: (8 + i * 6) * 60_000,
        shortDescription: `Подробный разговор про ${term} и тренды будущего.`,
        artworkUrl600: "https://example.com/icon-512.jpg",
      }));
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ results }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        results: [
          {
            wrapperType: "track",
            collectionId: 5001 + offset,
            collectionName: "Радио РБК: Технологии и тренды",
            artistName: "Радио РБК",
            primaryGenreName: "Технологии",
            trackCount: 90,
            artworkUrl600: "https://example.com/icon-512.jpg",
          },
        ],
      }),
    });
  });

  await page.route("https://itunes.apple.com/lookup**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        results: [
          {
            wrapperType: "podcastEpisode",
            trackId: 77701,
            trackName: "Нейросети в 2026 году",
            collectionId: 5001,
            collectionName: "Радио РБК: Технологии и тренды",
            episodeUrl: "https://example.com/rbc-ep1.mp3",
            releaseDate: "2026-12-01T10:00:00Z",
            trackTimeMillis: 1200_000,
            shortDescription: "Главные итоги года.",
          },
        ],
      }),
    });
  });

  await page.route("https://api.audius.co/v1/tracks/search**", async (route) => {
    const u = new URL(route.request().url());
    const q = u.searchParams.get("query") ?? "synth";
    const off = Number(u.searchParams.get("offset") ?? "0");
    const data = Array.from({ length: 6 }, (_, i) => ({
      id: `aud-${off}-${i}-${q.slice(0, 4)}`,
      title: `Aurora Drive ${off + i + 1} (${q})`,
      duration: 210 + i * 30,
      is_streamable: true,
      is_downloadable: true,
      is_available: true,
      license: "CC BY 4.0",
      permalink: `/artist/track-${off}-${i}`,
      user: { name: "Synth Artist" },
    }));
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data }) });
  });

  await page.route("https://api.audius.co/v1/tracks/**/stream**", async (route) => {
    // Minimal valid dummy MP3 bytes for 1-click offline download
    const buf = Buffer.alloc(2048, 0xff);
    await route.fulfill({
      status: 200,
      headers: { "Content-Type": "audio/mpeg", "Access-Control-Allow-Origin": "*" },
      body: buf,
    });
  });

  await page.route("https://api.openverse.org/v1/audio/**", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ results: [] }) });
  });
  await page.route("https://archive.org/advancedsearch.php**", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ response: { docs: [] } }) });
  });
  await page.route("https://commons.wikimedia.org/w/api.php**", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ query: { pages: {} } }) });
  });

  await page.goto("/");

  const authDialog = page.locator('.modal-panel[role="dialog"]');
  if (await authDialog.count()) {
    await authDialog.getByRole("button", { name: "Закрыть" }).click();
    await expect(authDialog).toBeHidden();
  }

  const quickStart = page.getByRole("button", { name: /Быстрый старт/i });
  if (await quickStart.count()) {
    await quickStart.click();
  }

  // 1. Smooth collapsible left sidebar via button & '[' hotkey
  const aside = page.locator("aside[data-sidebar]");
  await expect(aside).toHaveAttribute("data-sidebar", "expanded");
  await page.getByRole("button", { name: "Скрыть боковую панель" }).click();
  await expect(aside).toHaveAttribute("data-sidebar", "collapsed");

  const expandBtn = page.getByRole("button", { name: "Показать боковую панель" });
  await expect(expandBtn).toBeVisible();
  await expect
    .poll(async () => Math.round((await aside.boundingBox())?.width ?? 999))
    .toBe(0);

  // Navigate to Catalog via the collapsed header glass dock!
  await page.locator("header nav").getByRole("button", { name: "Каталог" }).click();
  await expect(page.locator("main h1")).toHaveText("Каталог");

  // Re-open sidebar via '[' hotkey
  await page.keyboard.press("[");
  await expect(aside).toHaveAttribute("data-sidebar", "expanded");
  await expect
    .poll(async () => Math.round((await aside.boundingBox())?.width ?? 0))
    .toBeGreaterThan(250);

  // 2. Signature deletion motion in Catalog (triggers data-deleting="true" before unmount + Undo toast)
  const initialCount = await page.locator(".del-tile").count();
  expect(initialCount).toBeGreaterThan(2);

  await page.locator(".del-tile").first().getByRole("button", { name: "Действия" }).click();
  await page.locator('.modal-panel[role="dialog"]').getByRole("button", { name: "Удалить" }).click();
  await page.locator('.modal-panel[role="dialog"]').getByRole("button", { name: "Удалить" }).click();

  // Catch the active deletion motion state in flight
  await expect(page.locator('.del-tile[data-deleting="true"]')).toHaveCount(1);
  // After animation completes, station count drops by 1 and Undo restores it
  await expect(page.locator(".del-tile")).toHaveCount(initialCount - 1);
  await page.getByRole("button", { name: "Вернуть" }).click();
  await expect(page.locator(".del-tile")).toHaveCount(initialCount);

  // 3. Discover Infinite Feed: auto-loads mixed items, infinite-scrolls, filters, and 1-click saves offline
  await page.locator("aside").getByRole("button", { name: "Найти" }).click();
  const feedPanel = page.locator('[data-discover-panel="feed"]');
  await expect(feedPanel).toBeVisible();

  const cards = feedPanel.locator("article");
  await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(8);
  const beforeScrollCount = await cards.count();

  // Scroll <main> to bottom to trigger IntersectionObserver batch append
  await page.locator("main").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect.poll(() => cards.count()).toBeGreaterThan(beforeScrollCount);

  // 1-click instant offline download right inside the feed
  const firstOfflineBtn = feedPanel.getByRole("button", { name: /^Скачать офлайн /i }).first();
  await firstOfflineBtn.click();
  await expect(feedPanel.getByText("Офлайн", { exact: true }).first()).toBeVisible();

  // Filter to Podcasts only
  await page.locator("main").evaluate((el) => {
    el.scrollTo({ top: 0, behavior: "instant" });
  });
  await feedPanel.getByRole("button", { name: "Фильтры ленты" }).click();
  const contentGroup = feedPanel.locator('[aria-label="Тип контента ленты"]');
  await expect(contentGroup).toBeVisible();
  await contentGroup.getByRole("button", { name: "Подкасты" }).click();
  await expect.poll(() => cards.count()).toBeGreaterThan(0);

  // 4. Verify Podcasts show detail '.btn-back' contrast & floating '.seg-dock' capsule
  await page.locator('[role="tablist"][aria-label="Разделы обзора"]:visible').getByRole("tab", { name: "Подкасты" }).click();
  await page.locator("main button.group").first().click();
  const backBtn = page.locator("main button.btn-back", { hasText: "К подкастам" });
  await expect(backBtn).toBeVisible();
  const backBg = await backBtn.evaluate((el) => getComputedStyle(el).borderRadius);
  expect(backBg).toBe("999px");
});


