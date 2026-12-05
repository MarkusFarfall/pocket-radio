import { expect, test, type Page } from "@playwright/test";

async function openAsGuest(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "С возвращением" })).toBeVisible();
  await page.getByRole("button", { name: /Продолжить без аккаунта/ }).click();
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible();
}

test.describe("Redesigned Base Home v2 & Kinetic Equalizer Studio", () => {
  test("empty state renders warm light-mode 3D receiver chassis with live frequency tuner and starter install", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await openAsGuest(page);

    const chassis = page.locator(".home-empty-chassis");
    await expect(chassis).toBeVisible();
    await expect(chassis.locator("canvas")).toBeVisible();

    const bg = await chassis.evaluate((el) => {
      const c = getComputedStyle(el).backgroundColor;
      const m = c.match(/\d+/g) ?? [];
      return { color: c, light: m.length >= 3 && Number(m[0]) > 200 && Number(m[1]) > 200 && Number(m[2]) > 200 };
    });
    expect(bg.light, `тёплый светлый фон шасси: ${bg.color}`).toBe(true);

    await page.getByRole("button", { name: /Быстрый старт/ }).first().click();
    await expect(page.getByRole("heading", { name: "Что послушаем?" })).toBeVisible();
  });

  test("removes Под настроение, Сон, and Весь каталог on hero; places ♥ in top-right; opens kinetic Equalizer modal; renders 8-channel launchpad", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.setViewportSize({ width: 1440, height: 920 });
    await openAsGuest(page);
    await page.getByRole("button", { name: /Быстрый старт/ }).first().click();
    await expect(page.getByRole("heading", { name: "Что послушаем?" })).toBeVisible();

    // 1. «Под настроение» is completely removed
    await expect(page.getByRole("heading", { name: "Под настроение" })).toHaveCount(0);

    const hero = page.locator("[data-home-hero]");
    await expect(hero).toBeVisible();

    // 2. Sleep («Сон») and «Весь каталог» buttons are removed from the Hero card
    await expect(hero.getByRole("button", { name: /Сон/ })).toHaveCount(0);
    await expect(hero.getByRole("button", { name: /Весь каталог/ })).toHaveCount(0);

    // 3. Favorite ♥ latch sits cleanly in the top-right corner above the transport bar
    const favBtn = hero.getByRole("button", { name: "В избранное" });
    const playBtn = hero.getByRole("button", { name: "Слушать" });
    const favBox = (await favBtn.boundingBox())!;
    const playBox = (await playBtn.boundingBox())!;
    expect(favBox.y + favBox.height).toBeLessThan(playBox.y);
    expect(favBox.x).toBeGreaterThan(playBox.x + 120);

    await favBtn.click();
    await expect(hero.getByRole("button", { name: "Убрать из избранного" })).toBeVisible();

    // 4. Плоская «печатная» механика: угловые скобки и установка стрелки тюнера вместо 3D-наклона
    await expect(hero.locator(".home-hero-bracket")).toHaveCount(4);
    const needle = hero.locator(".home-tuner-needle");
    await expect(needle).toBeVisible();
    expect(await hero.evaluate((el) => el.style.getPropertyValue("--hero-rx"))).toBe("");

    // 5. Clicking «Эквалайзер» opens the redesigned kinetic EqualizerPanel modal
    await hero.getByRole("button", { name: /эквалайзер/i }).click();
    const eqDialog = page.getByRole("dialog");
    await expect(eqDialog.getByRole("heading", { name: "Эквалайзер" })).toBeVisible();
    await expect(eqDialog.getByRole("img", { name: "Кривая настроенного эквалайзера" })).toBeVisible();

    await eqDialog.getByRole("button", { name: "Больше баса", exact: true }).click();
    await expect(eqDialog.getByRole("slider", { name: "Полоса 62 Гц" })).toHaveValue("6");
    await eqDialog.getByRole("switch", { name: "Включить эквалайзер" }).click();
    await eqDialog.getByRole("button", { name: "Готово" }).click();
    await expect(eqDialog).toHaveCount(0);

    // Active EQ profile is reflected on the Home receiver button
    await expect(hero.getByText(/Эквалайзер · Больше баса/)).toBeVisible();

    // 6. Пресетная клавиатура («Быстрый пульт») — 8 плоских клавиш с номерами и действиями
    const pads = page.locator(".home-preset-key");
    await expect(pads).toHaveCount(8);
    await expect(pads.first()).toContainText("01");
    await pads.first().getByRole("button", { name: /Действия со станцией/ }).click();
    await expect(page.getByText(/В плейлист|Поделиться|Редактировать/).first()).toBeVisible();
    await page.keyboard.press("Escape");

    expect(errors).toEqual([]);
  });

  test("fits cleanly with zero horizontal overflow from 320px mobile to 1440px desktop in both Light and Dark themes", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openAsGuest(page);
    await page.getByRole("button", { name: /Быстрый старт/ }).first().click();
    await expect(page.getByRole("heading", { name: "Что послушаем?" })).toBeVisible();

    for (const dark of [false, true]) {
      await page.evaluate(async (isDark) => {
        const { setThemePrefs } = await import("/src/lib/themes.ts");
        setThemePrefs({ mode: isDark ? "dark" : "light" });
      }, dark);

      for (const vp of [
        { width: 320, height: 640 },
        { width: 390, height: 844 },
        { width: 768, height: 1024 },
        { width: 1024, height: 900 },
        { width: 1280, height: 900 },
        { width: 1440, height: 900 },
      ]) {
        await page.setViewportSize(vp);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `dark=${dark} at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(1);
      }
    }
  });
});
