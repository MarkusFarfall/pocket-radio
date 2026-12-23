import { test, expect } from "@playwright/test";

test.use({ launchOptions: { args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] } });

test("buffer reserve grows across real stalls and decays after stable playback", async ({ page }) => {
  await page.goto("/");
  const levels = await page.evaluate(async () => {
    const { LiveBuffer } = await import("/src/lib/player/liveBuffer.ts");
    const buffer = new LiveBuffer();
    return {
      waits: [0, 100, 8000, 15000, 23000].map((t) => buffer.underrun(t)),
      reserve: [23000, 83000, 143000, 203000].map((t) => buffer.reserve(t)),
      afterRecovery: buffer.underrun(210000),
    };
  });
  expect(levels.waits).toEqual([750, 0, 1500, 3000, 3000]);
  expect(levels.reserve).toEqual([8, 5, 3.5, 2.5]);
  expect(levels.afterRecovery).toBe(750);
});

test("a broken MSE download reconnects once without replacing the playing audio or losing history", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60000 });
  const result = await page.evaluate(async () => {
    const { player } = await import("/src/lib/player.ts");
    const { draftToStation } = await import("/src/lib/db.ts");
    const url = "https://stream.example.test/buffer.mp3";
    const fetch = window.fetch.bind(window);
    let probes = 0;
    let requests = 0;
    let closed = 0;
    let cut = () => {};
    window.fetch = async (input, init) => {
      if (String(input).includes("/api/stream?u=probe")) probes++;
      if (String(input) !== url) return fetch(input, init);
      requests++;
      const chunk = new Uint8Array(417 * 220);
      for (let i = 0; i < chunk.length; i += 417) chunk.set([0xff, 0xfb, 0x90, 0x64], i);
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(chunk);
          cut = () => controller.error(new TypeError("disconnected"));
        },
        cancel() { closed++; },
      }));
    };
    const station = draftToStation({ id: "buffer-test", name: "Test", kind: "http", url });
    await player.play(station);
    const before = player.bufferedAhead();
    const states: string[] = [];
    const unsubscribe = player.subscribe(() => states.push(player.getState().status));
    cut();
    const end = performance.now() + 4500;
    while (performance.now() < end && player.bufferedAhead() <= before + 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const after = player.bufferedAhead();
    unsubscribe();
    player.pause();
    await new Promise((resolve) => setTimeout(resolve, 500));
    return { before, after, probes, requests, closed, states };
  });
  expect(result.before).toBeGreaterThan(3);
  expect(result.after).toBeGreaterThan(result.before + 1);
  expect(result.states.every((s) => s === "playing")).toBe(true);
  expect(result.probes).toBe(0);
  expect(result.requests).toBe(2);
  expect(result.closed).toBe(1);
});

test("after a real underrun the player accumulates new MP3 data before resuming at normal speed", async ({ page }) => {
  await page.goto("/");
  const sample = await page.evaluate(async () => {
    const { startDelayed } = await import("/src/lib/delayBuffer.ts");
    const audio = new Audio();
    audio.muted = true;
    const fetch = window.fetch.bind(window);
    let feed = () => {};
    window.fetch = async (input, init) => {
      if (String(input) !== "/burst.mp3") return fetch(input, init);
      return new Response(new ReadableStream({
        start(controller) {
          const chunk = new Uint8Array(417 * 48);
          for (let i = 0; i < chunk.length; i += 417) chunk.set([0xff, 0xfb, 0x90, 0x64], i);
          feed = () => controller.enqueue(chunk);
          feed();
        },
      }));
    };
    const setup = await startDelayed(audio, ["/burst.mp3"]);
    if (!setup.ok) throw new Error(setup.reason);
    const next = (event: string) => new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(event)), 6000);
      audio.addEventListener(event, () => { clearTimeout(t); resolve(); }, { once: true });
    });
    await audio.play();
    await next("waiting");
    const resume = next("playing");
    const start = performance.now();
    feed();
    feed();
    await resume;
    const sample = { wait: performance.now() - start, ahead: setup.handle.getSnapshot().ahead, rate: audio.playbackRate };
    setup.handle.stop();
    return sample;
  });
  expect(sample.wait).toBeGreaterThanOrEqual(700);
  expect(sample.wait).toBeLessThan(4000);
  expect(sample.ahead).toBeGreaterThan(0.9);
  expect(sample.rate).toBe(1);
});
