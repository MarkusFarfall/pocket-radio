import { test, expect, type Page } from "@playwright/test";

async function startRadio(page: Page) {
  await page.clock.install();
  await page.addInitScript(() => {
    localStorage.setItem("pr.guest", "1");
    localStorage.setItem("radio.timeMachine", "0");
    // Ускоренные часы не должны обгонять реальный HTTP-запрос к Vite.
    // Сценарий полного обрыва отдельно подменяет доступность сети.
    const fetch = window.fetch.bind(window);
    window.fetch = (input, init) => String(input).includes("connectivity.txt")
      ? Promise.resolve(new Response("pocket-radio-online"))
      : fetch(input, init);
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60000 });
  await page.evaluate(async () => {
    const { player } = await import("/src/lib/player.ts");
    const { draftToStation } = await import("/src/lib/db.ts");
    const station = draftToStation({ id: "live-test", name: "Test", kind: "http", url: "https://stream.example.test/radio.mp3" });
    let calls = 0;
    let signal: (type: string) => void;
    HTMLMediaElement.prototype.load = function () {};
    HTMLMediaElement.prototype.play = function () {
      Object.defineProperty(this, "paused", { configurable: true, value: false });
      Object.defineProperty(this, "currentTime", { configurable: true, get: () => Date.now() / 1000 });
      signal = (type) => this.dispatchEvent(new Event(type));
      if (++calls > 1) return new Promise<void>(() => {});
      this.dispatchEvent(new Event("playing"));
      return Promise.resolve();
    };
    Object.assign(window, {
      radioTest: {
        signal: (type: string) => signal(type),
        pause: () => player.pause(),
        state: () => ({ status: player.getState().status, calls }),
      },
    });
    await player.play(station);
  });
}

declare global {
  interface Window {
    radioTest: {
      signal(type: string): void;
      pause(): void;
      state(): { status: string; calls: number };
    };
  }
}

async function state(page: Page) {
  return page.evaluate(() => window.radioTest.state());
}

test("a hung live reconnect is retried and stops within the recovery budget", async ({ page }) => {
  await startRadio(page);
  await page.evaluate(() => window.radioTest.signal("error"));
  await page.clock.fastForward(1600);
  expect(await state(page)).toEqual({ status: "loading", calls: 2 });
  await page.clock.fastForward(10100);
  await page.clock.fastForward(3100);
  expect(await state(page)).toEqual({ status: "loading", calls: 3 });
  await page.clock.fastForward(10100);
  await page.clock.fastForward(5100);
  await page.clock.fastForward(5200);
  expect(await state(page)).toEqual({ status: "error", calls: 4 });
  await page.clock.fastForward(180000);
  expect(await state(page)).toEqual({ status: "error", calls: 4 });
});

test("spontaneous recovery cancels a queued retry and pause cancels a hung one", async ({ page }) => {
  await startRadio(page);
  await page.evaluate(() => {
    window.radioTest.signal("error");
    window.radioTest.signal("playing");
  });
  await page.clock.fastForward(2000);
  expect(await state(page)).toEqual({ status: "playing", calls: 1 });
  await page.evaluate(() => window.radioTest.signal("error"));
  await page.clock.fastForward(3200);
  expect(await state(page)).toEqual({ status: "loading", calls: 2 });
  await page.evaluate(() => window.radioTest.pause());
  await page.clock.fastForward(180000);
  expect(await state(page)).toEqual({ status: "paused", calls: 2 });
});

test("three minutes offline use fallback and reconnect once when the network returns", async ({ page }) => {
  await startRadio(page);
  await page.evaluate(async () => {
    const { connectivity } = await import("/src/lib/connectivity.ts");
    await connectivity.probe();
    const fetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (/connectivity|cp\.cloudflare/.test(String(input))) return Promise.reject(new TypeError("offline"));
      return fetch(input, init);
    };
    await connectivity.probe();
  });
  const fallback = () => page.evaluate(async () => (await import("/src/lib/player.ts")).player.getState().fallback?.kind);
  await expect.poll(fallback).toBe("ambient");
  await page.clock.fastForward(180000);
  expect(await fallback()).toBe("ambient");
  expect((await state(page)).calls).toBe(1);
  await page.evaluate(async () => {
    const { connectivity } = await import("/src/lib/connectivity.ts");
    const fetch = window.fetch.bind(window);
    window.fetch = (input, init) => String(input).includes("connectivity.txt")
      ? Promise.resolve(new Response("pocket-radio-online"))
      : fetch(input, init);
    await connectivity.probe();
  });
  await page.clock.fastForward(1600);
  await expect.poll(() => state(page)).toEqual({ status: "loading", calls: 2 });
  await page.evaluate(() => window.radioTest.signal("playing"));
  expect(await fallback()).toBeUndefined();
  expect(await state(page)).toEqual({ status: "playing", calls: 2 });
});

test("a stream that sends only headers times out without detaching a newer source", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const { startDelayed } = await import("/src/lib/delayBuffer.ts");
    const audio = new Audio();
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (String(input) !== "/silent") return fetch(input, init);
      return new Response(new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener("abort", () => controller.error(new Error("timeout")));
        },
      }));
    };
    const pending = startDelayed(audio, ["/silent"]);
    audio.setAttribute("src", "/new-source");
    const setup = await pending;
    return { ok: setup.ok, src: audio.getAttribute("src") };
  });
  expect(result).toEqual({ ok: false, src: "/new-source" });
});

test("route changes coalesce, leave healthy audio alone and expedite a single pending retry", async ({ page }) => {
  await startRadio(page);
  const switchNetwork = async () => {
    await page.evaluate(() => {
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
      (navigator as Navigator & { connection?: EventTarget }).connection?.dispatchEvent(new Event("change"));
    });
    await page.clock.fastForward(450);
  };
  await switchNetwork();
  expect(await state(page)).toEqual({ status: "playing", calls: 1 });
  await page.evaluate(() => {
    window.radioTest.signal("error");
    window.radioTest.signal("error");
  });
  await switchNetwork();
  await expect.poll(() => state(page), { timeout: 900 }).toEqual({ status: "loading", calls: 2 });
  await page.clock.fastForward(1600);
  expect((await state(page)).calls).toBe(2);
  await page.evaluate(() => window.radioTest.pause());
  await switchNetwork();
  expect(await state(page)).toEqual({ status: "paused", calls: 2 });
});

test("hidden playback reduces metadata traffic and refreshes when visible", async ({ page }) => {
  await startRadio(page);
  await page.evaluate(async () => {
    const { connectivity } = await import("/src/lib/connectivity.ts");
    await connectivity.probe();
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (String(input).includes("/api/nowplaying")) {
        document.documentElement.dataset.polls = String(Number(document.documentElement.dataset.polls ?? 0) + 1);
        return Response.json({ title: "Test" });
      }
      return fetch(input, init);
    };
  });
  const visibility = (hidden: boolean) => page.evaluate((hidden) => {
    Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: hidden ? "hidden" : "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  const polls = () => page.evaluate(() => Number(document.documentElement.dataset.polls ?? 0));
  await visibility(true);
  await page.clock.fastForward(25000);
  expect(await polls()).toBe(0);
  await page.clock.fastForward(36000);
  expect(await polls()).toBe(1);
  await visibility(false);
  await page.clock.fastForward(1700);
  expect(await polls()).toBe(2);
});
