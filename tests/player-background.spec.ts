import { expect, test, type Page } from "@playwright/test";

async function openAsGuest(page: Page) {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.addInitScript(() => {
    localStorage.setItem("pr.guest", "1");
    const media = HTMLMediaElement.prototype;
    media.load = function () {
      try {
        Object.defineProperty(this, "ended", { configurable: true, value: false });
      } catch {
        /* native property may be non-configurable in some browsers */
      }
    };
    media.play = function () {
      const w = window as Window & { __radioPlayCount?: number; __radioLastMedia?: HTMLAudioElement };
      w.__radioPlayCount = (w.__radioPlayCount ?? 0) + 1;
      w.__radioLastMedia = this as HTMLAudioElement;
      queueMicrotask(() => this.dispatchEvent(new Event("playing")));
      return Promise.resolve();
    };
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Быстрый старт/ }).first().click();
  // «Быстрый старт» ставит стартовый набор без диалога (старый экран удалён)
  await page.waitForTimeout(700);
}

test("a finite playlist track advances after the browser defers its ended event in background", async ({ page }) => {
  await openAsGuest(page);
  const state = await page.evaluate(async () => {
    const { player } = await import("/src/lib/player.ts");
    const { db } = await import("/src/lib/db.ts");
    await db.stations.clear();
    const makeTrack = (id: string, name: string, kind: "vod" | "http" = "vod") => ({
      id: `pli:${id}`,
      name,
      url: `https://example.test/${id}.mp3`,
      kind,
      genre: "Музыка",
      mood: "",
      city: "",
      tags: [],
      icon: "",
      note: "",
      bitrate: 128,
      favorite: false,
      createdAt: 1,
      updatedAt: 1,
      plays: 0,
      totalSeconds: 0,
    });
    const first = makeTrack("background-first", "Background first", "http");
    const second = makeTrack("background-second", "Background second");
    player.pin([first, second]);
    await player.play(first, [first.id, second.id], { sourcePlaylistId: "background-test" });
    const audio = document.querySelector("audio") ?? (window as Window & { __playerAudio?: HTMLAudioElement }).__playerAudio;
    // Engine creates its media element with `new Audio()`; the play spy captures it below.
    const media = audio ?? (window as Window & { __radioLastMedia?: HTMLAudioElement }).__radioLastMedia;
    if (!media) throw new Error("Player audio element was not captured");
    Object.defineProperty(media, "ended", { configurable: true, value: false });
    Object.defineProperty(media, "duration", { configurable: true, value: 180 });

    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    // Simulate the browser suspending the page before it dispatches `ended`.
    Object.defineProperty(media, "ended", { configurable: true, value: true });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((resolve) => setTimeout(resolve, 80));
    return { stationId: player.getState().station?.id };
  });

  expect(state.stationId).toBe("pli:background-second");
  // под нагрузкой attach второго трека занимает дольше 80мс — ждём playing опросом
  await expect.poll(
    () => page.evaluate(async () => (await import("/src/lib/player.ts")).player.getState().status),
    { timeout: 15_000, intervals: [300, 600] }
  ).toBe("playing");
  await expect.poll(
    () => page.evaluate(() => (window as Window & { __radioPlayCount?: number }).__radioPlayCount ?? 0),
    { timeout: 15_000, intervals: [300, 600] }
  ).toBeGreaterThanOrEqual(2);
});

test("restores the last playlist track, queue, and position after a PWA reload", async ({ page }) => {
  await openAsGuest(page);
  await page.evaluate(async () => {
    const { db, setSetting } = await import("/src/lib/db.ts");
    await Promise.all([db.stations.clear(), db.settings.clear()]);
    const playlist = {
      id: "reload-playlist",
      name: "Reload Mix",
      desc: "",
      items: [
        { id: "reload-first", title: "First podcast", url: "https://example.test/first.mp3", kind: "vod", addedAt: 1 },
        { id: "reload-second", title: "Second podcast", url: "https://example.test/second.mp3", kind: "vod", addedAt: 2 },
      ],
      createdAt: 1,
      updatedAt: 2,
    };
    await db.settings.put({ key: "pl:reload-playlist", value: playlist });
    await setSetting("pp:pli:reload-second", { position: 87, updatedAt: 10 });
    await setSetting("lastStationId", "pli:reload-second");
    await setSetting("lastQueue", ["pli:reload-first", "pli:reload-second"]);
    await setSetting("lastSourcePlaylistId", "reload-playlist");
  });

  await page.reload();
  // В песочнице страница после reload поднимается медленно — ждём интерактивность приложения
  // (герой установки или восстановленный мини-плеер), прежде чем опрашивать движок.
  await expect(page.getByRole("button", { name: /Быстрый старт|Открыть плеер/ }).first()).toBeVisible({ timeout: 45_000 });
  const readRestored = () => page.evaluate(async () => {
    const { player } = await import("/src/lib/player.ts");
    return {
      stationId: player.getState().station?.id,
      status: player.getState().status,
      sourcePlaylistId: player.getState().sourcePlaylistId,
      queue: player.queueItems().map((station) => station.name),
      position: player.getTime().position,
    };
  });

  // Poll through page.evaluate in the app's main world; waitForFunction runs in
  // a separate execution world and can observe a different module singleton.
  await expect.poll(readRestored, { timeout: 45_000, intervals: [1_000, 2_000] }).toEqual({
    stationId: "pli:reload-second",
    status: "paused",
    sourcePlaylistId: "reload-playlist",
    queue: ["First podcast", "Second podcast"],
    position: 87,
  });
});

test("preserves manually enqueued tracks when restoring a playlist queue after reload", async ({ page }) => {
  await openAsGuest(page);
  await page.evaluate(async () => {
    const { db, setSetting } = await import("/src/lib/db.ts");
    const { player } = await import("/src/lib/player.ts");
    const { itemToStation } = await import("/src/lib/playlistModel.ts");
    await Promise.all([db.stations.clear(), db.settings.clear(), db.tracks.clear()]);
    const playlist = {
      id: "enq-playlist",
      name: "Enqueue Mix",
      desc: "",
      items: [
        { id: "enq-first", title: "First track", url: "https://example.test/enq-1.mp3", kind: "vod" as const, addedAt: 1 },
        { id: "enq-second", title: "Second track", url: "https://example.test/enq-2.mp3", kind: "vod" as const, addedAt: 2 },
      ],
      createdAt: 1,
      updatedAt: 2,
    };
    await db.settings.put({ key: "pl:enq-playlist", value: playlist });
    const trkId = await db.tracks.add({
      title: "Queued Next",
      artist: "Guest",
      station: "Archive.org",
      stationId: "archive",
      url: "https://example.test/queued-next.mp3",
      source: "archive",
      ts: 100,
    });
    const first = itemToStation(playlist.items[0]);
    const second = itemToStation(playlist.items[1]);
    player.pin([first, second]);
    await player.play(first, [first.id, second.id], { sourcePlaylistId: playlist.id });
    const extra = itemToStation({
      id: `trk:${trkId}`,
      title: "Queued Next",
      subtitle: "Guest",
      url: "https://example.test/queued-next.mp3",
      kind: "vod",
      addedAt: 100,
    });
    if (!player.enqueue(extra, true)) throw new Error("enqueue failed");
    await setSetting("lastSourcePlaylistId", playlist.id);
    // give IndexedDB a moment to commit the bulk write
    await new Promise((r) => setTimeout(r, 150));
  });

  const readQueue = () =>
    page.evaluate(async () => {
      const { player } = await import("/src/lib/player.ts");
      return player.queueItems().map((s) => s.name);
    });

  await page.reload();
  await expect(page.getByRole("button", { name: /Быстрый старт|Открыть плеер/ }).first()).toBeVisible({ timeout: 45_000 });
  await expect.poll(readQueue, { timeout: 45_000, intervals: [500, 1000] }).toEqual([
    "First track",
    "Queued Next",
    "Second track",
  ]);

  // Also verify legacy fallback when lastQueueSnapshots is absent.
  await page.evaluate(async () => {
    const { setSetting } = await import("/src/lib/db.ts");
    await setSetting("lastQueueSnapshots", []);
  });
  await page.reload();
  await expect(page.getByRole("button", { name: /Быстрый старт|Открыть плеер/ }).first()).toBeVisible({ timeout: 45_000 });
  await expect.poll(readQueue, { timeout: 45_000, intervals: [500, 1000] }).toEqual([
    "First track",
    "Queued Next",
    "Second track",
  ]);
});
