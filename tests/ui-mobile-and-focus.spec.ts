import { expect, test } from "@playwright/test";

test("mobile Tracks rows keep generous title width and put actions into menu", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("pr.guest", "1");
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Быстрый старт/ }).first().click();
  await page.waitForTimeout(500);

  await page.evaluate(async () => {
    const { db } = await import("/src/lib/db.ts");
    await db.tracks.clear();
    await db.tracks.bulkAdd([
      {
        title: "Ночной проспект — ремикс",
        artist: "Исполнитель",
        station: "Archive.org",
        stationId: "archive",
        url: "https://example.test/night-1.mp3",
        source: "archive",
        ts: 300,
      },
      {
        title: "Ночной город — акустика",
        artist: "Исполнитель",
        station: "Archive.org",
        stationId: "archive",
        url: "https://example.test/night-2.mp3",
        source: "archive",
        ts: 200,
      },
    ]);
  });

  await page.locator('button:visible:has-text("Треки")').first().click();
  const panel = page.locator('[data-tab-panel="tracks"]');
  const titleEl = panel.getByText("Ночной проспект — ремикс");
  await expect(titleEl).toBeVisible({ timeout: 15_000 });

  // At 320 px: inline actions hidden, title gets substantial width (> 120 px)
  const box320 = await titleEl.boundingBox();
  expect(box320?.width ?? 0).toBeGreaterThan(120);
  await expect(panel.getByRole("button", { name: "В плейлист: Ночной проспект — ремикс" })).toBeHidden();
  await expect(panel.getByRole("button", { name: "Скачать офлайн: Ночной проспект — ремикс" })).toBeHidden();
  await expect(panel.getByRole("button", { name: "Удалить из Треков: Ночной проспект — ремикс" })).toBeHidden();

  // Single ⋯ menu holds all moved actions
  await panel.getByRole("button", { name: "Действия с «Ночной проспект — ремикс»" }).click();
  await expect(page.getByRole("button", { name: "В плейлист", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Скачать офлайн", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Удалить из Треков", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  // Also check 390 px width
  await page.setViewportSize({ width: 390, height: 844 });
  const box390 = await titleEl.boundingBox();
  expect(box390?.width ?? 0).toBeGreaterThan(180);
});

test("closing chained ConfirmDialog via Escape restores focus to the playlist menu button", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("pr.guest", "1");
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Быстрый старт/ }).first().click();
  await page.waitForTimeout(500);

  await page.evaluate(async () => {
    const { db } = await import("/src/lib/db.ts");
    await db.settings.put({
      key: "pl:focus-test-pl",
      value: {
        id: "focus-test-pl",
        name: "Фокус тест",
        desc: "",
        items: [
          { id: "ft-1", title: "Track One", url: "https://example.test/ft1.mp3", kind: "vod", addedAt: 1 },
        ],
        createdAt: 1,
        updatedAt: 1,
      },
    });
  });

  await page.getByRole("button", { name: /Плейлисты/ }).first().click();
  await expect(page.getByText("Фокус тест")).toBeVisible({ timeout: 15_000 });
  await page.getByText("Фокус тест").click();

  const moreBtn = page.getByRole("button", { name: "Действия", exact: true });
  await expect(moreBtn).toBeVisible({ timeout: 15_000 });
  await moreBtn.focus();
  await moreBtn.press("Enter");

  const deleteBtn = page.getByRole("button", { name: "Удалить плейлист" });
  await expect(deleteBtn).toBeVisible();
  await deleteBtn.click();

  await expect(page.getByRole("heading", { name: "Удалить плейлист?" })).toBeVisible();
  // Wait for the first modal's 200ms exit transition to unmount it, matching real user timing.
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Удалить плейлист?" })).toBeHidden();
  await page.waitForTimeout(300);

  await expect(moreBtn).toBeFocused();
});
