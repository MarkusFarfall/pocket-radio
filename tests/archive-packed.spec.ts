import { expect, test } from "@playwright/test";

test("opens playable RAR archive tracks and falls back with contents + playable alternatives for empty 7z discographies", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));

  await page.route("https://archive.org/advancedsearch.php*", async (route) => {
    const parsed = new URL(route.request().url());
    const q = parsed.searchParams.get("q") ?? "";

    // Alternative search triggered by ArchiveIssuePanel
    if (q.includes("Михаил Круг") || q.includes("Mikhail Krug")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          response: {
            numFound: 2,
            docs: [
              {
                identifier: "1994-2011-36-cd-flac-image.cue-lossless",
                title: "(Шансон) Михаил Круг. Дискография 1994-2011 (36 CD), FLAC (image+.cue), lossless",
                creator: "",
                year: "2011",
                downloads: 304,
                mediatype: "audio",
              },
              {
                identifier: "krug-duets-playable",
                title: "Михаил Круг — Дуэты (2012)",
                creator: "Михаил Круг",
                year: "2012",
                downloads: 6278,
                mediatype: "audio",
              },
            ],
          },
        }),
      });
      return;
    }

    // Feed items: one broken 7z discography and one playable RAR release
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        response: {
          numFound: 2,
          docs: [
            {
              identifier: "1994-2011-36-cd-flac-image.cue-lossless",
              title: "(Шансон) Михаил Круг. Дискография 1994-2011 (36 CD), FLAC (image+.cue), lossless",
              creator: "",
              year: "2011",
              downloads: 304,
              mediatype: "audio",
            },
            {
              identifier: "20251123_20251123_0859",
              title: "Михаил Круг RAR",
              creator: "Михаил Круг",
              year: "1994",
              downloads: 123,
              mediatype: "audio",
            },
          ],
        },
      }),
    });
  });

  await page.route("https://archive.org/metadata/**", async (route) => {
    const url = route.request().url();
    if (url.includes("1994-2011-36-cd-flac-image.cue-lossless")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          metadata: {
            title: "(Шансон) Михаил Круг. Дискография 1994-2011 (36 CD), FLAC (image+.cue), lossless",
            creator: "",
          },
          files: [
            { name: "М.КРУГ.7z", format: "7z", size: "13281598509" },
            { name: "1994-2011-36-cd-flac-image.cue-lossless_archive.torrent", format: "Archive BitTorrent", size: "65673" },
          ],
        }),
      });
      return;
    }
    if (url.includes("20251123_20251123_0859")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          metadata: { title: "Михаил Круг RAR", creator: "Михаил Круг" },
          files: [{ name: "Михаил Круг.rar", format: "RAR", size: "420000000" }],
        }),
      });
      return;
    }
    if (url.includes("krug-duets-playable")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          metadata: { title: "Михаил Круг — Дуэты (2012)", creator: "Михаил Круг" },
          files: [
            { name: "01_duet.mp3", format: "VBR MP3", title: "Приходите в мой дом", length: "215", size: "4200000" },
          ],
        }),
      });
      return;
    }
    await route.fulfill({ status: 404, body: "{}" });
  });

  await page.route("**/api/archive-file*", async (route) => {
    const parsed = new URL(route.request().url());
    const mode = parsed.searchParams.get("mode");
    const identifier = parsed.searchParams.get("identifier");
    if (mode === "archivedir" && identifier === "20251123_20251123_0859") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          playable: true,
          probeStatus: "ok",
          archiveSize: 420000000,
          totalMembers: 2,
          members: [
            { name: "01 Жиган-лимон (1994)/01.Электричка.mp3", size: 2998272 },
            { name: "01 Жиган-лимон (1994)/02.Фраер.mp3", size: 2850816 },
          ],
        }),
      });
      return;
    }
    if (mode === "archivedir" && identifier === "1994-2011-36-cd-flac-image.cue-lossless") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          playable: false,
          probeStatus: "empty",
          archiveSize: 13281598509,
          totalMembers: 2,
          members: [
            { name: "М.КРУГ - ВЛАДИМИРСКИЙ ЦЕНТРАЛ (1999)/М.КРУГ - ВЛАДИМИРСКИЙ ЦЕНТРАЛ.flac", size: 422675691 },
            { name: "М.КРУГ - ВЛАДИМИРСКИЙ ЦЕНТРАЛ (1999)/М.КРУГ - ВЛАДИМИРСКИЙ ЦЕНТРАЛ.cue", size: 2122 },
          ],
        }),
      });
      return;
    }
    await route.fulfill({ status: 404, body: "{}" });
  });

  await page.route("https://itunes.apple.com/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ results: [] }) }));
  await page.route("https://api.audius.co/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [] }) }));
  await page.route("**/api/openverse**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ results: [] }) }));
  await page.route("https://commons.wikimedia.org/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ query: { pages: {} } }) }));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/discover");
  const feed = page.locator('[data-discover-panel="feed"]');
  await expect(feed).toBeVisible({ timeout: 60_000 });

  await feed.getByRole("button", { name: "Только Archive.org" }).first().click();

  // 1. Open playable RAR album — should list real MP3 tracks with NO warning banner
  const rarCard = feed.locator('article[data-feed-source="ia"]').filter({ hasText: "Михаил Круг RAR" });
  await expect(rarCard).toBeVisible({ timeout: 15_000 });
  await rarCard.getByRole("button", { name: "Открыть альбом" }).click();
  await expect(page.getByText("Электричка")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Фраер")).toBeVisible();
  await expect(page.getByText("Аудио упаковано в")).toHaveCount(0);
  await page.getByRole("button", { name: "Закрыть" }).click();

  // 2. Open broken 7z discography — should show real contents + download/torrent + verified playable alternative
  const sevenZCard = feed.locator('article[data-feed-source="ia"]').filter({ hasText: "Дискография 1994-2011" });
  await expect(sevenZCard).toBeVisible({ timeout: 15_000 });
  await sevenZCard.getByRole("button", { name: "Открыть альбом" }).click();
  await expect(page.getByText("Аудио упаковано в 7Z")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/отдаёт 0 байт/i)).toBeVisible();
  await expect(page.getByRole("link", { name: /Скачать 7Z/i })).toBeVisible();
  await expect(page.getByRole("link", { name: "Торрент" })).toBeVisible();

  // Expand collapsible archive contents
  await page.getByRole("button", { name: /Что внутри архива/i }).click();
  await expect(page.getByText("М.КРУГ - ВЛАДИМИРСКИЙ ЦЕНТРАЛ (1999)")).toBeVisible();

  // Playable alternative found automatically and opens directly into tracklist
  const altBtn = page.getByRole("button", { name: /Михаил Круг — Дуэты \(2012\)/i }).first();
  await expect(altBtn).toBeVisible({ timeout: 10_000 });
  await altBtn.click();
  await expect(page.getByText("Приходите в мой дом")).toBeVisible({ timeout: 10_000 });
});

test("unlocks direct streaming tracklist for ZSTD RAW_BLOCK .7z archives via mode=7zindex", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));

  await page.route("https://archive.org/advancedsearch.php*", (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        response: {
          numFound: 1,
          docs: [
            {
              identifier: "1994-2011-36-cd-flac-image.cue-lossless",
              title: "(Шансон) Михаил Круг. Дискография 1994-2011 (36 CD), FLAC (image+.cue), lossless",
              creator: "",
              year: "2011",
              downloads: 304,
              mediatype: "audio",
            },
          ],
        },
      }),
    }),
  );

  await page.route("https://archive.org/metadata/**", (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        metadata: {
          title: "(Шансон) Михаил Круг. Дискография 1994-2011 (36 CD), FLAC (image+.cue), lossless",
          creator: "",
        },
        files: [{ name: "М.КРУГ.7z", format: "7z", size: "13281598509" }],
      }),
    }),
  );

  await page.route("**/api/archive-file*", async (route) => {
    const parsed = new URL(route.request().url());
    const mode = parsed.searchParams.get("mode");
    if (mode === "archivedir") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ playable: false, probeStatus: "empty", archiveSize: 13281598509, totalMembers: 72, members: [] }),
      });
      return;
    }
    if (mode === "7zindex") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          archiveSize: 13281598509,
          codec: "zstd",
          streamable: true,
          files: [
            {
              name: "М.КРУГ/01. М.КРУГ - ЖИГАН - ЛИМОН (1994)/М.КРУГ - ЖИГАН - ЛИМОН.flac",
              size: 375060846,
              packStart: 19232890,
              packEnd: 394525401,
              codec: "zstd",
              streamable: true,
            },
            {
              name: "М.КРУГ/02. М.КРУГ - ЗЕЛЕНЫЙ ПРОКУРОР (1996)/М.КРУГ - ЗЕЛЕНЫЙ ПРОКУРОР.flac",
              size: 452351165,
              packStart: 452978194,
              packEnd: 905500721,
              codec: "zstd",
              streamable: true,
            },
          ],
        }),
      });
      return;
    }
    await route.fulfill({ status: 404, body: "{}" });
  });

  await page.route("https://itunes.apple.com/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ results: [] }) }));
  await page.route("https://api.audius.co/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [] }) }));
  await page.route("**/api/openverse**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ results: [] }) }));
  await page.route("https://commons.wikimedia.org/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ query: { pages: {} } }) }));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/discover");
  const feed = page.locator('[data-discover-panel="feed"]');
  await expect(feed).toBeVisible({ timeout: 60_000 });

  await feed.getByRole("button", { name: "Только Archive.org" }).first().click();
  const card = feed.locator('article[data-feed-source="ia"]').filter({ hasText: "Дискография 1994-2011" });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.getByRole("button", { name: "Открыть альбом" }).click();

  await expect(page.getByText(/ЖИГАН - ЛИМОН \(1994\)/)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/ЗЕЛЕНЫЙ ПРОКУРОР \(1996\)/)).toBeVisible();
  await expect(page.getByText(/Прямой поток из 7Z \(ZSTD RAW-блоки\)/)).toBeVisible();
  await expect(page.getByText("Аудио упаковано в 7Z")).toHaveCount(0);
});
