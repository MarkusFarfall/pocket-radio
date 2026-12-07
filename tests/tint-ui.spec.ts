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
