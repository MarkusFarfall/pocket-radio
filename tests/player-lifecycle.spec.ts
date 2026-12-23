import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60000 });
});

test("pause during offline lookup prevents a late start and resume still works", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { player } = await import("/src/lib/player.ts");
    const { db, draftToStation } = await import("/src/lib/db.ts");
    const st = draftToStation({ id: "paused-load", name: "Slow", kind: "vod", url: "https://example.test/slow.mp3" });
    let calls = 0;
    HTMLMediaElement.prototype.load = () => {};
    HTMLMediaElement.prototype.play = async function () {
      calls++;
      this.dispatchEvent(new Event("playing"));
    };
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const reading = new Promise<void>((resolve) => { started = resolve; });
    const get = db.offline.get.bind(db.offline);
    db.offline.get = async (id: string) => {
      if (id === st.id) { started(); await pending; }
      return get(id);
    };
    const load = player.play(st);
    await reading;
    player.pause();
    release();
    await load;
    const paused = { calls, status: player.getState().status };
    await player.resume();
    return { paused, calls, status: player.getState().status };
  });
  expect(result).toEqual({ paused: { calls: 0, status: "paused" }, calls: 1, status: "playing" });
});

test("duplicate playing events count once and a failed launch counts zero", async ({ page }) => {
  const counts = await page.evaluate(async () => {
    const { player } = await import("/src/lib/player.ts");
    const { PlayStats } = await import("/src/lib/player/stats.ts");
    const { draftToStation } = await import("/src/lib/db.ts");
    const ids: string[] = [];
    PlayStats.prototype.recordPlay = (st: { id: string }) => { ids.push(st.id); };
    HTMLMediaElement.prototype.load = () => {};
    HTMLMediaElement.prototype.play = async function () {
      if (this.src.includes("bad")) throw new DOMException("blocked", "NotAllowedError");
      this.dispatchEvent(new Event("playing"));
      this.dispatchEvent(new Event("waiting"));
      this.dispatchEvent(new Event("playing"));
    };
    for (const id of ["bad", "one", "two"]) {
      await player.play(draftToStation({ id, name: id, kind: "vod", url: "https://example.test/" + id }));
    }
    return ids;
  });
  expect(counts).toEqual(["one", "two"]);
});

test("metadata timeout covers the response body and allows the fallback request", async ({ page }) => {
  const title = await page.evaluate(async () => {
    const { fetchMeta } = await import("/src/lib/player/meta.ts");
    const { draftToStation } = await import("/src/lib/db.ts");
    const st = draftToStation({ id: "hung-meta", kind: "shoutcast", name: "Radio", url: "https://example.test/live" });
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (String(input).endsWith("/7.html")) return new Response("1,2,3,4,5,6,Recovered");
      if (!String(input).endsWith("/currentsong?sid=1")) return fetch(input, init);
      return new Response(new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener("abort", () => controller.error(new DOMException("timeout", "AbortError")));
        },
      }));
    };
    return (await fetchMeta(st))?.title;
  });
  expect(title).toBe("Recovered");
});

test("rapid system pauses stop after three automatic restarts", async ({ page }) => {
  const outcome = await page.evaluate(async () => {
    const { player } = await import("/src/lib/player.ts");
    const { draftToStation } = await import("/src/lib/db.ts");
    let interrupt!: () => void;
    Object.defineProperty(HTMLMediaElement.prototype, "src", { writable: true, value: "" });
    let starts = 0;
    HTMLMediaElement.prototype.load = () => {};
    HTMLMediaElement.prototype.play = async function () {
      interrupt = () => this.dispatchEvent(new Event("pause"));
      starts++;
      this.dispatchEvent(new Event("playing"));
    };
    await player.play(draftToStation({ id: "interrupted", name: "Test", kind: "vod", url: "https://example.test/a.mp3" }));
    for (let i = 0; i < 4; i++) {
      interrupt();
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    const paused = player.getState().status;
    await player.resume();
    return { starts, paused, resumed: player.getState().status };
  });
  expect(outcome).toEqual({ starts: 5, paused: "paused", resumed: "playing" });
});
