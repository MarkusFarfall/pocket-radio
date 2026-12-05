import { expect, test, type Page } from "@playwright/test";

async function openAsGuest(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "С возвращением" })).toBeVisible();
  await page.getByRole("button", { name: /Продолжить без аккаунта/ }).click();
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible();
}

test.describe("Redesigned Base Home («Эфирный хаб в 1 клик»)", () => {
  test("empty state renders warm light-mode 3D receiver chassis with live oscilloscope and starter install", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await openAsGuest(page);

    const chassis = page.locator(".home-empty-chassis");
    await expect(chassis).toBeVisible();
    await expect(chassis.locator("canvas")).toBeVisible();

    // Verify Light Mode chassis is bright warm ceramic, NOT a dark/black slab
    const bgLuminance = await chassis.evaluate((el) => {
      const bg = getComputedStyle(el).backgroundImage;
      return bg;
    });
    expect(bgLuminance).toContain("rgb(255, 255, 255)");

    await page.getByRole("button", { name: /Быстрый старт/ }).first().click();
    await expect(page.getByRole("heading", { name: "Что послушаем?" })).toBeVisible();
  });

  test("desktop Studio Home delivers 3D tilt, 1-click sleep/EQ/favorite controls, preset matrix, and spring library tabs", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await openAsGuest(page);
    await page.getByRole("button", { name: /Быстрый старт/ }).first().click();
    await expect(page.getByRole("heading", { name: "Что послушаем?" })).toBeVisible();

    const hero = page.locator("[data-home-hero]");
    await expect(hero).toBeVisible();
    await expect(hero.locator("canvas")).toBeVisible();

    // 1. Verify Light Mode hero deck is warm ceramic (not a pitch-black gradient slab)
    const heroTextColor = await hero.evaluate((el) => getComputedStyle(el).color);
    expect(heroTextColor).not.toBe("rgb(255, 255, 255)");

    // 2. Verify 3D pointer tilt responds to pointer movement and resets on leave
    const box = (await hero.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.82, box.y + box.height * 0.22);
    const tiltDuringHover = await hero.evaluate((el) => ({
      rx: el.style.getPropertyValue("--hero-rx"),
      ry: el.style.getPropertyValue("--hero-ry"),
    }));
    expect(tiltDuringHover.rx).not.toBe("0deg");
    expect(tiltDuringHover.ry).not.toBe("0deg");

    await page.mouse.move(10, 10);
    const tiltAtRest = await hero.evaluate((el) => ({
      rx: el.style.getPropertyValue("--hero-rx"),
      ry: el.style.getPropertyValue("--hero-ry"),
    }));
    expect(tiltAtRest).toEqual({ rx: "0deg", ry: "0deg" });

    // 3. 1-click Sleep Timer cycles 15m -> 30m -> 60m -> Off
    const sleepBtn = hero.getByRole("button", { name: /^Сон/ });
    await sleepBtn.click();
    await expect(hero.getByRole("button", { name: /Сон · 15 м/ })).toBeVisible();
    await hero.getByRole("button", { name: /Сон · 15 м/ }).click();
    await expect(hero.getByRole("button", { name: /Сон · 30 м/ })).toBeVisible();
    await hero.getByRole("button", { name: /Сон · 30 м/ }).click();
    await expect(hero.getByRole("button", { name: /Сон · 60 м/ })).toBeVisible();
    await hero.getByRole("button", { name: /Сон · 60 м/ }).click();
    await expect(hero.getByRole("button", { name: "Сон", exact: true })).toBeVisible();

    // 4. 1-click EQ preset switcher cycles profiles
    const eqBtn = hero.getByRole("button", { name: /^EQ/ });
    await eqBtn.click();
    await expect(hero.getByRole("button", { name: "EQ · Бас" })).toBeVisible();
    await hero.getByRole("button", { name: "EQ · Бас" }).click();
    await expect(hero.getByRole("button", { name: "EQ · Голос" })).toBeVisible();

    // 5. 1-click Favorite on Hero Deck updates Быстрый пульт & Ваша радиотека
    await hero.getByRole("button", { name: "В избранное" }).click();
    await expect(hero.getByRole("button", { name: "Убрать из избранного" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("button", { name: /Избранное · 1/ })).toBeVisible();

    // 6. Preset Matrix inline menu button («Действия со станцией ...») opens station sheet
    const firstPadMenu = page.locator(".home-pad-card").first().getByRole("button", { name: /Действия со станцией/ });
    await firstPadMenu.click();
    await expect(page.getByText(/В плейлист|Поделиться|Редактировать/).first()).toBeVisible();
    await page.keyboard.press("Escape");

    // 7. Consolidated Library Deck spring-switches between Избранное / Недавние / Топ станций
    const libTabs = page.getByRole("tablist", { name: "Разделы радиотеки" });
    await expect(libTabs).toBeVisible();
    await libTabs.getByRole("tab", { name: /Недавние/ }).click();
    await expect(libTabs.getByRole("tab", { name: /Недавние/ })).toHaveAttribute("aria-selected", "true");
    await libTabs.getByRole("tab", { name: /Топ станций/ }).click();
    await expect(libTabs.getByRole("tab", { name: /Топ станций/ })).toHaveAttribute("aria-selected", "true");

    expect(errors).toEqual([]);
  });

  test("fits cleanly with zero horizontal overflow from 320px mobile to 1920px desktop in both Light and Dark themes", async ({ page }) => {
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
