import { expect, test, type Page } from "@playwright/test";

async function openAsGuest(page: Page, viewport = { width: 1280, height: 800 }) {
  await page.setViewportSize(viewport);
  await page.addInitScript(() => {
    localStorage.setItem("pr.guest", "1");
    const media = HTMLMediaElement.prototype;
    media.load = function () {
      try {
        Object.defineProperty(this, "ended", { configurable: true, value: false });
      } catch {
        /* non-configurable in some browsers */
      }
    };
    media.play = function () {
      const w = window as Window & { __radioLastMedia?: HTMLAudioElement };
      w.__radioLastMedia = this as HTMLAudioElement;
      queueMicrotask(() => this.dispatchEvent(new Event("playing")));
      return Promise.resolve();
    };
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Быстрый старт/ }).first().click();
  await page.waitForTimeout(700);
}

test("live radio in a playlist reconnects on EOF while finite HTTP file still advances", async ({ page }) => {
  await openAsGuest(page, { width: 390, height: 800 });

  const result = await page.evaluate(async () => {
    const { player } = await import("/src/lib/player.ts");
    const { db } = await import("/src/lib/db.ts");
    await db.stations.clear();

    const makeTrack = (id: string, name: string, kind: "vod" | "http" | "shoutcast") => ({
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

    const getMedia = () =>
      (window as Window & { __radioLastMedia?: HTMLAudioElement }).__radioLastMedia!;

    // 1. Live HTTP stream in playlist: observed Infinity duration, then chunked EOF sets finite duration + ended
    const liveHttp = makeTrack("live-http", "Live HTTP Radio", "http");
    const nextTrack = makeTrack("next-track", "Next Track", "vod");
    player.pin([liveHttp, nextTrack]);
    await player.play(liveHttp, [liveHttp.id, nextTrack.id], { sourcePlaylistId: "pl-live" });
    await new Promise((r) => setTimeout(r, 80));
    const media1 = getMedia();
    Object.defineProperty(media1, "duration", { configurable: true, value: Infinity });
    media1.dispatchEvent(new Event("durationchange"));
    Object.defineProperty(media1, "duration", { configurable: true, value: 120 });
    Object.defineProperty(media1, "ended", { configurable: true, value: true });
    media1.dispatchEvent(new Event("ended"));
    await new Promise((r) => setTimeout(r, 80));
    const afterLiveHttpEof = player.getState().station?.id;

    // 2. Shoutcast stream in playlist: even without Infinity event, shoutcast kind must not advance
    const shoutcast = makeTrack("live-shout", "Shoutcast Radio", "shoutcast");
    player.pin([shoutcast, nextTrack]);
    await player.play(shoutcast, [shoutcast.id, nextTrack.id], { sourcePlaylistId: "pl-shout" });
    await new Promise((r) => setTimeout(r, 80));
    const media2 = getMedia();
    Object.defineProperty(media2, "duration", { configurable: true, value: 90 });
    Object.defineProperty(media2, "ended", { configurable: true, value: true });
    media2.dispatchEvent(new Event("ended"));
    await new Promise((r) => setTimeout(r, 80));
    const afterShoutcastEof = player.getState().station?.id;

    // 3. Finite HTTP file in playlist (never Infinity): should advance on ended
    const finiteHttp = makeTrack("finite-http", "Finite File", "http");
    player.pin([finiteHttp, nextTrack]);
    await player.play(finiteHttp, [finiteHttp.id, nextTrack.id], { sourcePlaylistId: "pl-finite" });
    await new Promise((r) => setTimeout(r, 80));
    const media3 = getMedia();
    Object.defineProperty(media3, "duration", { configurable: true, value: 180 });
    Object.defineProperty(media3, "ended", { configurable: true, value: true });
    media3.dispatchEvent(new Event("ended"));
    await new Promise((r) => setTimeout(r, 80));
    const afterFiniteHttpEof = player.getState().station?.id;

    return { afterLiveHttpEof, afterShoutcastEof, afterFiniteHttpEof };
  });

  expect(result.afterLiveHttpEof).toBe("pli:live-http");
  expect(result.afterShoutcastEof).toBe("pli:live-shout");
  expect(result.afterFiniteHttpEof).toBe("pli:next-track");
});

test("resilience.leave(true) restores original queue and context after offline playlist fallback", async ({ page }) => {
  await openAsGuest(page, { width: 390, height: 800 });

  const restored = await page.evaluate(async () => {
    const { player } = await import("/src/lib/player.ts");
    const { resilience } = await import("/src/lib/resilience.ts");
    const { db } = await import("/src/lib/db.ts");
    await db.stations.clear();

    const station = {
      id: "orig-radio",
      name: "Original Live",
      url: "https://example.test/orig.mp3",
      kind: "icecast" as const,
      genre: "Jazz",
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
    };
    const other = { ...station, id: "orig-other", name: "Other Live", url: "https://example.test/other.mp3" };
    const offTrack = { ...station, id: "pli:off-1", name: "Offline Track", url: "https://example.test/off.mp3", kind: "vod" as const };

    player.setCatalog([station, other]);
    await player.play(station, [station.id, other.id], {
      sourcePlaylistId: null,
      sourceContext: { kind: "collection", title: "Live Mix" },
    });
    await new Promise((r) => setTimeout(r, 80));

    // Enter fallback preserving original metadata, then simulate choosing an offline playlist which overwrites active queue/playlist
    player.enterFallback(
      {
        kind: "library",
        title: "Offline Mix",
        original: station,
        originalQueue: [station.id, other.id],
        originalPlaylistId: null,
        originalContext: { kind: "collection", title: "Live Mix" },
        since: Date.now(),
        manual: false,
      },
      station,
      "paused"
    );
    player.pin([offTrack]);
    await player.play(offTrack, [offTrack.id], {
      sourcePlaylistId: "offline-pl-1",
      sourceContext: { kind: "playlist", title: "Offline Mix" },
      fallback: {
        kind: "library",
        title: "Offline Mix",
        original: station,
        originalQueue: [station.id, other.id],
        originalPlaylistId: null,
        originalContext: { kind: "collection", title: "Live Mix" },
        since: Date.now(),
        manual: false,
      },
    });
    await new Promise((r) => setTimeout(r, 80));

    await resilience.leave(true);
    await new Promise((r) => setTimeout(r, 80));
    const st = player.getState();
    return {
      stationId: st.station?.id,
      queue: st.queue,
      sourcePlaylistId: st.sourcePlaylistId,
      sourceContext: st.sourceContext,
      fallback: st.fallback,
    };
  });

  expect(restored.stationId).toBe("orig-radio");
  expect(restored.queue).toEqual(["orig-radio", "orig-other"]);
  expect(restored.sourcePlaylistId).toBeNull();
  expect(restored.sourceContext).toEqual({ kind: "collection", title: "Live Mix" });
  expect(restored.fallback).toBeNull();
});

test("Stage supports Space/P hotkeys, unlocks nav immediately on close, and keeps document.title synced", async ({ page }) => {
  await openAsGuest(page, { width: 1280, height: 800 });

  // Switch to Catalog and check document.title while paused/idle
  await page.locator("aside, nav").getByRole("button", { name: /^Каталог/ }).first().click();
  await expect(page).toHaveTitle(/Каталог — Pocket Radio/);

  // Start first station
  await page.getByRole("button", { name: /^Слушать \S.+/ }).first().click();
  await expect(page.getByRole("button", { name: "Открыть плеер" })).toBeVisible();
  await expect(page).toHaveTitle(/^▶ .+ — Pocket Radio$/);

  // Open Stage
  await page.getByRole("button", { name: "Развернуть плеер" }).click();
  const stage = page.locator(".stage");
  await expect(stage).toBeVisible();

  // Space pauses playback inside Stage (focus root so button doesn't swallow Space)
  await stage.focus();
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(async () => (await import("/src/lib/player.ts")).player.getState().status)).toBe("paused");
  // When paused, document.title falls back to active tab
  await expect(page).toHaveTitle(/Каталог — Pocket Radio/);

  // Space resumes playback inside Stage
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(async () => (await import("/src/lib/player.ts")).player.getState().status)).toBe("playing");
  await expect(page).toHaveTitle(/^▶ .+ — Pocket Radio$/);

  // P closes Stage and nav button behind it becomes clickable right away
  await page.keyboard.press("KeyP");
  await page.locator("aside, nav").getByRole("button", { name: /^Плейлисты/ }).first().click();
  await expect(page.getByRole("heading", { name: "Плейлисты" })).toBeVisible();
  // Active playback title stays visible after tab switch
  await expect(page).toHaveTitle(/^▶ .+ — Pocket Radio$/);
});

test("EqualizerModal fader Home and End set +12 and -12 dB directly", async ({ page }) => {
  await openAsGuest(page, { width: 390, height: 844 });
  await page.getByRole("button", { name: "Ещё", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Настройки/ }).click();
  await page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("button", { name: /Плеер/ }).click();
  await page.locator('[data-setting="Эквалайзер"]').getByRole("button", { name: "Настроить эквалайзер" }).click();

  const dialog = page.getByRole("dialog");
  const band = dialog.getByRole("slider", { name: "Полоса 62 Гц" });
  await band.focus();
  await page.keyboard.press("ArrowDown"); // -0.5 dB
  await expect(band).toHaveAttribute("aria-valuenow", "-0.5");

  await page.keyboard.press("Home");
  await expect(band).toHaveAttribute("aria-valuenow", "12");

  await page.keyboard.press("End");
  await expect(band).toHaveAttribute("aria-valuenow", "-12");
});

test("Waveform End key seeks to duration - 0.25 instead of duration squared", async ({ page }) => {
  await openAsGuest(page, { width: 1280, height: 800 });

  await page.evaluate(async () => {
    const { player } = await import("/src/lib/player.ts");
    const vod = {
      id: "pli:vod-waveform-test",
      name: "Waveform VOD Episode",
      url: "https://example.test/episode.mp3",
      kind: "vod" as const,
      genre: "Подкаст",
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
    };
    player.pin([vod]);
    await player.play(vod, [vod.id], { sourcePlaylistId: "vod-pl" });
    await new Promise((r) => setTimeout(r, 80));
    const media = (window as Window & { __radioLastMedia?: HTMLAudioElement }).__radioLastMedia!;
    Object.defineProperty(media, "duration", { configurable: true, value: 300 });
    Object.defineProperty(media, "currentTime", {
      configurable: true,
      get: () => (window as Window & { __seekedTo?: number }).__seekedTo ?? 10,
      set: (v: number) => {
        (window as Window & { __seekedTo?: number }).__seekedTo = v;
      },
    });
    media.dispatchEvent(new Event("durationchange"));
  });

  await page.getByRole("button", { name: "Развернуть плеер" }).click();
  const slider = page.getByRole("slider", { name: /Перемотка выпусков/ });
  await expect(slider).toBeVisible();
  await slider.focus();
  await page.keyboard.press("End");

  const seekedTo = await page.evaluate(() => (window as Window & { __seekedTo?: number }).__seekedTo ?? -1);
  expect(seekedTo).toBeGreaterThanOrEqual(298);
  expect(seekedTo).toBeLessThanOrEqual(300);
});

test("volume, mute, crossfade, and sleep timer update cleanly via selectors without console or page errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    const text = msg.text();
    if (/Failed to load resource:.*status of 404/i.test(text)) return;
    if (msg.type() === "error" || /Maximum update depth|getSnapshot should be cached/i.test(text)) {
      errors.push(`console.${msg.type()}: ${text}`);
    }
  });

  await openAsGuest(page, { width: 1280, height: 800 });

  // Switch to Catalog and start playback so MiniPlayer and Stage are active
  await page.locator("aside, nav").getByRole("button", { name: /^Каталог/ }).first().click();
  await page.getByRole("button", { name: /^Слушать \S.+/ }).first().click();
  await expect(page.getByRole("button", { name: "Открыть плеер" })).toBeVisible();

  const state = await page.evaluate(async () => {
    const { player } = await import("/src/lib/player.ts");
    player.setVolume(0.42);
    player.toggleMute();
    const afterMute = { volume: player.getState().volume, muted: player.getState().muted };
    player.toggleMute();
    player.setCrossfade(4);
    player.setSleep(15);
    const afterSleep = {
      volume: player.getState().volume,
      muted: player.getState().muted,
      crossfadeSec: player.getState().crossfadeSec,
      sleepAt: player.getState().sleepAt,
    };
    player.setSleep(null);
    return { afterMute, afterSleep, sleepCleared: player.getState().sleepAt };
  });

  expect(state.afterMute).toEqual({ volume: 0.42, muted: true });
  expect(state.afterSleep.volume).toBe(0.42);
  expect(state.afterSleep.muted).toBe(false);
  expect(state.afterSleep.crossfadeSec).toBe(4);
  expect(state.afterSleep.sleepAt).toBeGreaterThan(Date.now());
  expect(state.sleepCleared).toBeNull();

  // Open Stage and verify the live volume slider reflects the selector-updated state
  await page.getByRole("button", { name: "Развернуть плеер" }).click();
  const stage = page.locator(".stage");
  await expect(stage).toBeVisible();
  await expect(stage.getByRole("slider", { name: "Громкость" })).toHaveValue("42");

  // Trigger mute via Stage hotkey M and confirm no errors or loops
  await stage.focus();
  await page.keyboard.press("KeyM");
  await expect.poll(() => page.evaluate(async () => (await import("/src/lib/player.ts")).player.getState().muted)).toBe(true);
  await expect(stage.getByRole("button", { name: "Включить звук" })).toBeVisible();

  expect(errors).toEqual([]);
});

