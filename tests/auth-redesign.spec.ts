import { expect, test } from "@playwright/test";

test.describe("Redesigned 3D Minimalist Auth Experience (Full Click & Motion Audit)", () => {
  test("every non-submit control works without triggering form submission", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "С возвращением" })).toBeVisible();

    // 1. Clicking «Запомнить меня» switch AND its label text must NEVER submit the form
    const rememberSwitch = page.getByRole("switch", { name: "Запомнить меня" });
    await expect(rememberSwitch).toHaveAttribute("aria-checked", "true");
    await rememberSwitch.click();
    await expect(rememberSwitch).toHaveAttribute("aria-checked", "false");
    await expect(page.getByText("Введите логин")).toHaveCount(0);
    await expect(page.getByText("Введите пароль")).toHaveCount(0);

    await page.locator("form button", { hasText: "Запомнить меня" }).click();
    await expect(rememberSwitch).toHaveAttribute("aria-checked", "true");
    await expect(page.getByText("Введите логин")).toHaveCount(0);

    // 2. Clicking Password visibility button must toggle type and survive validation shake
    const pwInput = page.getByLabel("Пароль", { exact: true });
    const eyeBtn = page.getByRole("button", { name: "Показать пароль" });
    await eyeBtn.click();
    await expect(pwInput).toHaveAttribute("type", "text");
    await expect(page.getByText("Введите логин")).toHaveCount(0);

    // Now submit empty form intentionally: errors appear, but password reveal stays open (no DOM remount!)
    await page.getByRole("button", { name: "Войти", exact: true }).click();
    await expect(page.getByText("Введите логин")).toBeVisible();
    await expect(pwInput).toHaveAttribute("type", "text");

    // 3. Preset frequency pills & theme toggle
    await page.locator(".auth-freq-pill", { hasText: "96.4" }).click();
    await expect(page.locator(".auth-dial-readout")).toContainText("96.4");

    const themeBtn = page.getByRole("button", { name: /Включить (тёмную|светлую) тему/ });
    const wasDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
    await themeBtn.click();
    expect(await page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(!wasDark);

    // 4. Forgot password & back navigation (login-only recovery code flow, zero email UI)
    await page.getByRole("button", { name: "Забыли пароль?" }).click();
    await expect(page.getByRole("heading", { name: "Восстановление доступа" })).toBeVisible();
    await expect(page.getByLabel("Код восстановления")).toBeVisible();
    await expect(page.getByText(/email/i)).toHaveCount(0);
    await page.getByRole("button", { name: /Назад ко входу/ }).click();
    await expect(page.getByRole("heading", { name: "С возвращением" })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("motion preview buttons play 3D login & register portals and return cleanly", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "С возвращением" })).toBeVisible();

    await page.getByLabel("Логин", { exact: true }).fill("dj_monolith");

    // Trigger Login Motion Demo
    await page.locator("footer button", { hasText: "Вход" }).click();
    const loginPortal = page.getByRole("status", { name: "Вход в эфир" });
    await expect(loginPortal).toBeVisible();
    await expect(loginPortal).toContainText("@dj_monolith");
    // Dismiss via Escape
    await page.keyboard.press("Escape");
    await expect(loginPortal).toHaveCount(0);

    // Trigger Register Motion Demo
    await page.locator("footer button", { hasText: "Регистрация" }).click();
    const regPortal = page.getByRole("status", { name: "Создание частотного профиля" });
    await expect(regPortal).toBeVisible();
    await expect(regPortal).toContainText("FREQUENCY PASS");
    await page.keyboard.press("Escape");
    await expect(regPortal).toHaveCount(0);
  });

  test("supports pure login, legacy email-as-login, motion transition on real auth, and 320px–1440px responsiveness", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "С возвращением" })).toBeVisible();
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(mobileOverflow).toBeLessThanOrEqual(1);

    // Verify Supabase login-only identifier mapping (legacy email stays intact, pure login maps deterministically)
    const mapped = await page.evaluate(async () => {
      const { loginToAuthIdentifier } = await import("/src/lib/auth/supabase.ts");
      return {
        pure: loginToAuthIdentifier("Markus_FM"),
        legacyEmail: loginToAuthIdentifier("Existing.User@Gmail.com"),
        cyrillic: loginToAuthIdentifier("радио_волна"),
      };
    });
    expect(mapped.pure).toBe("markus_fm@login.pocketradio.app");
    expect(mapped.legacyEmail).toBe("existing.user@gmail.com");
    expect(mapped.cyrillic).toMatch(/^u-[0-9a-f]+@login\.pocketradio\.app$/);

    // Register with legacy email-formatted login to prove backwards compatibility
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.getByRole("tab", { name: "Регистрация" }).click();
    await page.getByLabel("Логин", { exact: true }).fill("old.listener@example.com");
    await page.getByLabel("Пароль", { exact: true }).fill("RadioWave#2026!");
    await page.getByLabel("Повторите пароль").fill("RadioWave#2026!");
    await page.getByRole("button", { name: "Создать аккаунт" }).click();

    // Motion portal appears first, skip it via Escape to reach RecoveryStep
    await expect(page.getByRole("status", { name: "Создание частотного профиля" })).toBeVisible();
    await page.keyboard.press("Escape");

    await expect(page.getByRole("heading", { name: "Сохраните код восстановления" })).toBeVisible();
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Войти в эфир" }).click();

    // Verify we entered the main app
    await expect(page.getByRole("heading", { name: "Сохраните код восстановления" })).toHaveCount(0);
  });
});
