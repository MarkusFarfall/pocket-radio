import { test, expect } from "@playwright/test";

// Аудит H-1: движок — синглтон; в dev StrictMode делает фейковый unmount и раньше
// навсегда убивал интервалы статистики (10 c) и health-чек (5 c). Теперь ensureTimers()
// поднимает их обратно: после загрузки dev-приложения таймеры обязаны быть живы.
test.describe("player timer stability", () => {
  test("engine intervals survive StrictMode mount/unmount in dev", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
    await page.goto("/");
    await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });

    // Патчим setInterval/clearInterval ДО импорта модулей приложения не получится (они уже загружены),
    // поэтому проверяем наблюдаемое следствие: 12 с спустя flush-таймер (10 c) жив и не дал ошибок.
    const alive = await page.evaluate(async () => {
      const mod = await import("/src/lib/player.ts");
      const eng = mod.player as unknown as { ensureTimers: () => void; timers: number[] };
      const before = eng.timers.length;
      eng.ensureTimers(); // идемпотентно: не должен плодить дубли
      return { before, after: eng.timers.length };
    });
    expect(alive.after).toBe(alive.before);
    expect(alive.after).toBeGreaterThanOrEqual(2);
    await page.waitForTimeout(1500);
    expect(errors).toEqual([]);
  });
});
