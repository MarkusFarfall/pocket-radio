import { expect, test } from "@playwright/test";

test("Tracks artist cards apply exact artist filter for Echo and unknown artist", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    localStorage.setItem("pr.guest", "1");
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Быстрый старт/ }).first().click();
  await page.waitForTimeout(500);

  await page.evaluate(async () => {
    const { db } = await import("/src/lib/db.ts");
    await db.tracks.clear();
    await db.tracks.bulkAdd([
      {
        title: "First Echo Track",
        artist: "Echo",
        station: "Archive.org",
        stationId: "archive",
        url: "https://example.test/1.mp3",
        source: "archive",
        ts: 400,
      },
      {
        title: "Second Echoes Track",
        artist: "Echoes",
        station: "Archive.org",
        stationId: "archive",
        url: "https://example.test/2.mp3",
        source: "archive",
        ts: 300,
      },
      {
        title: "Echo in title",
        artist: "Other",
        station: "Archive.org",
        stationId: "archive",
        url: "https://example.test/3.mp3",
        source: "archive",
        ts: 200,
      },
      {
        title: "No Artist Track",
        artist: undefined,
        station: "Archive.org",
        stationId: "archive",
        url: "https://example.test/4.mp3",
        source: "archive",
        ts: 100,
      },
    ]);
  });

  await page.getByRole("button", { name: /Треки/ }).first().click();
  await expect(page.getByText("First Echo Track")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Second Echoes Track")).toBeVisible();
  await expect(page.getByText("Echo in title")).toBeVisible();
  await expect(page.getByText("No Artist Track")).toBeVisible();

  // Switch to Artists and open "Echo"
  await page.getByRole("button", { name: "Артисты", exact: true }).click();
  await page.getByRole("button", { name: /Echo\s+1 трек/ }).click();

  await expect(page.getByRole("button", { name: /Артист: Echo/ })).toBeVisible();
  await expect(page.getByText("First Echo Track")).toBeVisible();
  await expect(page.getByText("Second Echoes Track")).toBeHidden();
  await expect(page.getByText("Echo in title")).toBeHidden();
  await expect(page.getByText("No Artist Track")).toBeHidden();

  // Bulk select offers deleting only 1 track
  await page.getByRole("button", { name: "Выбрать", exact: true }).click();
  await page.getByRole("button", { name: "Выбрать все", exact: true }).click();
  await expect(page.getByRole("button", { name: "Удалить (1)" })).toBeVisible();

  // Switch back to Artists and open "Без исполнителя"
  await page.getByRole("button", { name: "Артисты", exact: true }).click();
  await page.getByRole("button", { name: /Без исполнителя\s+1 трек/ }).click();

  await expect(page.getByRole("button", { name: /Артист: Без исполнителя/ })).toBeVisible();
  await expect(page.getByText("No Artist Track")).toBeVisible();
  await expect(page.getByText("First Echo Track")).toBeHidden();
  await expect(page.getByText("Second Echoes Track")).toBeHidden();
  await expect(page.getByText("Echo in title")).toBeHidden();

  await expect(page.getByRole("button", { name: "Готово", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Выбрать все", exact: true }).click();
  await expect(page.getByRole("button", { name: "Удалить (1)" })).toBeVisible();

  // Clearing the chip shows all 4 tracks again
  await page.getByRole("button", { name: /Артист: Без исполнителя/ }).click();
  await expect(page.getByText("First Echo Track")).toBeVisible();
  await expect(page.getByText("Second Echoes Track")).toBeVisible();
  await expect(page.getByText("Echo in title")).toBeVisible();
  await expect(page.getByText("No Artist Track")).toBeVisible();
});
