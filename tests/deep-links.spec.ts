import { expect, test, type Page } from "@playwright/test";

async function boot(page: Page, path = "/") {
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto(path);
  await expect(page.getByRole("button", { name: /^Главная|^Каталог/ }).first()).toBeVisible({ timeout: 60_000 });
}

const visibleTab = (page: Page) =>
  page.evaluate(() => {
    const el = [...document.querySelectorAll("[data-tab-panel]")].find((panel) => !panel.hasAttribute("hidden"));
    return el?.getAttribute("data-tab-panel") ?? null;
  });

const tabButton = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name}(?: \\d)?$`) }).first();

test("tab navigation updates URL path and reload restores the exact tab", async ({ page }) => {
  await boot(page, "/");
  await tabButton(page, "Каталог").click();
  await expect(page).toHaveURL(/\/catalog$/);
  await expect.poll(() => visibleTab(page)).toBe("catalog");

  await page.reload();
  await expect.poll(() => visibleTab(page)).toBe("catalog");
  await expect(page).toHaveURL(/\/catalog$/);

  await tabButton(page, "Настройки").click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.reload();
  await expect.poll(() => visibleTab(page)).toBe("settings");
});

test("opening a playlist syncs /playlists/<id>, reload reopens it, Back closes it, and QR modal renders", async ({ page }) => {
  await boot(page, "/playlists");
  await expect(page.getByRole("heading", { name: "Плейлисты" })).toBeVisible();
  await expect(page.getByText(/0 плейлистов/)).toBeVisible();
  await page.evaluate(async () => {
    const req = indexedDB.open("local-radio");
    await new Promise((res, rej) => {
      req.onsuccess = res;
      req.onerror = () => rej(req.error);
    });
    const db = req.result;
    const tx = db.transaction(["settings"], "readwrite");
    tx.objectStore("settings").put({
      key: "pl:deep-pl-1",
      value: {
        id: "deep-pl-1",
        name: "Ночная волна",
        desc: "Тестовая подборка",
        items: [
          {
            id: "it-1",
            title: "Ambient Track 1",
            subtitle: "Synth Artist",
            url: "https://example.com/audio/track-1.mp3",
            kind: "vod",
            addedAt: Date.now(),
          },
        ],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    });
    await new Promise((res, rej) => {
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  });

  await page.reload();
  await expect(page.getByText("Ночная волна", { exact: true }).first()).toBeVisible();
  await page.getByText("Ночная волна", { exact: true }).first().click();

  await expect(page).toHaveURL(/\/playlists\/deep-pl-1$/);
  await expect(page.getByRole("heading", { name: "Ночная волна" })).toBeVisible();

  // Reload directly on /playlists/deep-pl-1 keeps the playlist open
  await page.reload();
  await expect(page.getByRole("heading", { name: "Ночная волна" })).toBeVisible();
  await expect(page).toHaveURL(/\/playlists\/deep-pl-1$/);

  // Share / QR modal renders QR image
  await page.getByRole("button", { name: "Поделиться плейлистом" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('img[alt="QR-код Ночная волна"]')).toBeVisible();
  await dialog.getByRole("button", { name: "Закрыть" }).click();
  await expect(dialog).toBeHidden();

  // Back button closes playlist and returns to /playlists
  await page.getByRole("button", { name: "Плейлисты", exact: true }).last().click();
  await expect(page).toHaveURL(/\/playlists$/);
});

test("opening a portable #pl= share link offers one-click import and opens the new playlist", async ({ page }) => {
  await boot(page, "/");
  const payload = {
    n: "Общий эфир",
    d: "Из ссылки",
    i: [{ t: "Wave One", s: "DJ Test", u: "https://example.com/stream.mp3", k: "http" }],
  };
  const b64 = Buffer.from(JSON.stringify(payload), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  await page.goto(`/playlists/remote-pl-99#pl=${b64}`);
  await expect(page.getByText("Плейлист «Общий эфир» (1 треков)")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Добавить:/ }).click();
  await expect(page.getByRole("heading", { name: "Общий эфир" })).toBeVisible();
  await expect(page).toHaveURL(/\/playlists\/.+/);
  await expect(page).not.toHaveURL(/#pl=/);
});
