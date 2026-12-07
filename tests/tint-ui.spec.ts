import { expect, test } from "@playwright/test";

test("Tint desktop: Stage player collapse, actions, modals, QR, playlists, and catalog controls all click cleanly", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const authDialog = page.locator('[role="dialog"]');
  if (await authDialog.count()) {
    await authDialog.getByRole("button", { name: "Закрыть" }).click();
    await expect(authDialog).toBeHidden();
  }

  const quickStart = page.getByRole("button", { name: /Быстрый старт/i });
  if (await quickStart.count()) {
    await quickStart.click();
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
  await expect(page.locator('[role="dialog"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(collapseBtn).toBeVisible();

  // Stage QR code renders non-empty image
  await page.locator(".stage").getByRole("button", { name: "QR-код" }).first().click();
  const qrImg = page.locator('[role="dialog"] img[alt^="QR-код"]');
  await expect(qrImg).toBeVisible();
  const qrWidth = await qrImg.evaluate((el: HTMLImageElement) => el.naturalWidth);
  expect(qrWidth).toBeGreaterThan(100);
  await page.locator('[role="dialog"]').getByRole("button", { name: "Закрыть" }).click();

  // Add to playlist & verify Play -> Pause toggle
  await page.locator(".stage").getByRole("button", { name: "В плейлист" }).first().click();
  await page.locator('[role="dialog"]').getByRole("button", { name: /Новый плейлист/i }).click();
  await page.locator('[role="dialog"] input').first().fill("Тестовый микс");
  await page.locator('[role="dialog"]').getByRole("button", { name: /Создать/i }).click();

  await collapseBtn.click();
  await expect(collapseBtn).toBeHidden();

  await page.locator("aside, nav").getByRole("button", { name: "Плейлисты" }).first().click();
  await page.locator("main").getByText("Тестовый микс").first().click();
  await page.locator("main").getByRole("button", { name: /^Слушать$/i }).first().click();
  const pauseBtn = page.locator("main").getByRole("button", { name: /^Пауза$/i }).first();
  await expect(pauseBtn).toBeVisible();
  await pauseBtn.click();
  await expect(page.locator("main").getByRole("button", { name: /^Слушать$/i }).first()).toBeVisible();
});

test("Tint mobile: sheet close button and Stage top-left collapse button respond on first tap", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.goto("/");

  const authDialog = page.locator('[role="dialog"]');
  if (await authDialog.count()) {
    await authDialog.getByRole("button", { name: "Закрыть" }).tap();
    await expect(authDialog).toBeHidden();
  }

  const quickStart = page.getByRole("button", { name: /Быстрый старт/i });
  if (await quickStart.count()) {
    await quickStart.tap();
  }

  await page.getByRole("button", { name: "Ещё" }).tap();
  const sheetClose = page.locator('[role="dialog"]').getByRole("button", { name: "Закрыть" });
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

  // Verify original /icon-512.jpg logo
  const logoImg = page.locator('img[src="/icon-512.jpg"]').first();
  await expect(logoImg).toBeVisible();
  const logoNatural = await logoImg.evaluate((el: HTMLImageElement) => el.naturalWidth);
  expect(logoNatural).toBeGreaterThan(0);

  // Verify all 15 custom avatars in AuthModal sign-up
  await page.getByRole("button", { name: "Создать", exact: true }).click();
  await expect(page.locator('[role="option"]')).toHaveCount(15);
  await page.getByRole("option", { name: "Аватар: Кот-диджей" }).click();

  await page.locator('[role="dialog"]').getByRole("button", { name: "Закрыть" }).click();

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

  // Mobile Discover: all 5 feature cards visible in viewport & equal-width source Segmented
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("nav").getByRole("button", { name: "Обзор" }).click();
  const mobileTabs = page.locator('div.md\\:hidden[role="tablist"] [role="tab"]');
  await expect(mobileTabs).toHaveCount(5);
  await mobileTabs.filter({ hasText: "Поиск станций" }).click();

  const widths = await page.locator('[aria-label="Источник каталога"] .seg-btn').evaluateAll((els) =>
    els.map((el) => Math.round(el.getBoundingClientRect().width))
  );
  expect(widths).toHaveLength(3);
  expect(Math.abs(widths[0] - widths[1])).toBeLessThanOrEqual(1);
  expect(Math.abs(widths[1] - widths[2])).toBeLessThanOrEqual(1);
});

