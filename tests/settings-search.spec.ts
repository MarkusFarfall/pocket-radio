import { expect, test, type Page } from "@playwright/test";

/**
 * Поиск по настройкам доводит до строки (аудит v34).
 *
 * Раньше индекс находил пункт, но после клика ничего не происходило: `data-setting` ставили
 * только `SettingRow` (не `SettingGroup`), названия в INDEX не совпадали с реальными title,
 * а строки внутри свёрнутой «Тонкой настройки» вообще отсутствовали в DOM.
 *
 * Проверяем полный путь: запрос → результат → клик → строка в DOM, в зоне видимости, с подсветкой.
 */
async function openSettings(page: Page) {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /^Настройки/ }).first().click();
  const input = page.getByLabel("Поиск по настройкам");
  await expect(input).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(600);
  return input;
}

const CASES: { q: string; title: string }[] = [
  { q: "машина", title: "Машина времени прямого эфира" }, // INDEX-название не совпадало с title
  { q: "импорт", title: "Импорт" }, // заголовок группы, не строка (SettingGroup без data-setting)
  { q: "очистка", title: "Очистка" },
  { q: "диагностика", title: "Диагностика" },
  { q: "энергос", title: "Динамический фон" }, // ключевое слово отсутствовало
  { q: "палитра", title: "Палитра динамического фона" }, // строка в свёрнутой «Тонкой настройке»
  { q: "скругления", title: "Скругления" },
  { q: "не гасить", title: "Не гасить экран" },
];

test("settings search scrolls to and highlights every found row", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const input = await openSettings(page);

  for (const { q, title } of CASES) {
    await input.fill(q);
    const result = page.locator('[aria-label="Результаты поиска"] button').filter({ hasText: title }).first();
    await expect(result, `поиск «${q}» должен находить «${title}»`).toBeVisible();
    await result.click();
    // Подсветка живёт 1,8 с и снимается сама — ловим её опросом, а не «разовым» чтением.
    await expect
      .poll(
        () =>
          page.evaluate((t) => {
            const els = [...document.querySelectorAll(`[data-setting="${CSS.escape(t)}"]`)];
            if (!els.length) return null;
            const el = els.find((e) => e.classList.contains("flash")) ?? els[0];
            const r = el.getBoundingClientRect();
            return { flash: el.classList.contains("flash"), inView: r.top > -10 && r.bottom < innerHeight + 10 };
          }, title),
        { message: `строка «${title}»: скролл и подсветка после перехода`, timeout: 3_000 }
      )
      .toEqual({ flash: true, inView: true });
    await page.waitForTimeout(250);
  }
  expect(errors).toEqual([]);
});

test("background FPS can change without reducing the chosen detail level", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("radio.appearance", JSON.stringify({
    dynamicBg: true, dynamicBgScope: "stage", dynamicBgQuality: "high",
  })));
  const input = await openSettings(page);
  await input.fill("частота кадров");
  await page.locator('[aria-label="Результаты поиска"] button').filter({ hasText: "Частота кадров фона" }).first().click();
  const group = page.getByRole("group", { name: "Частота кадров фона" });
  await expect(group.getByText("Авто")).toHaveAttribute("aria-pressed", "true");
  for (const fps of [60, 30, "auto"]) {
    const button = group.getByText(fps === "auto" ? "Авто" : fps + " FPS");
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("radio.appearance")!));
    expect(saved).toMatchObject({ dynamicBgQuality: "high", dynamicBgFps: fps });
  }
});
