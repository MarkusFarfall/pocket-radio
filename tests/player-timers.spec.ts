import { test, expect } from "@playwright/test";

test("StrictMode keeps one health check per tick and reduces background writes", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
  await page.evaluate(async () => {
    const { player } = await import("/src/lib/player.ts");
    const engine = player as { ensureTimers(): void; checkLiveHealth(): void; flush(final: boolean): Promise<unknown> };
    const counts = { health: 0, writes: 0 };
    Object.assign(window, { counts });
    const check = engine.checkLiveHealth.bind(engine);
    const flush = engine.flush.bind(engine);
    engine.checkLiveHealth = () => { counts.health++; check(); };
    engine.flush = (final) => { counts.writes++; return flush(final); };
    engine.ensureTimers();
    engine.ensureTimers();
  });
  const counts = () => page.evaluate(() => (window as Window & { counts?: unknown }).counts);
  await page.clock.fastForward(5000);
  await page.clock.fastForward(5000);
  expect(await counts()).toEqual({ health: 2, writes: 1 });
  await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, value: true }); });
  for (let i = 0; i < 5; i++) await page.clock.fastForward(5000);
  expect(await counts()).toEqual({ health: 7, writes: 1 });
  await page.clock.fastForward(5000);
  expect(await counts()).toEqual({ health: 8, writes: 2 });
  expect(errors).toEqual([]);
});
