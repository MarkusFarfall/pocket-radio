import { expect, test } from "@playwright/test";

test.describe("Redesigned High-Contrast 3D Auth & Registration Pass Studio", () => {
  test("every non-submit control works without triggering form submission and test buttons are removed", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "С возвращением" })).toBeVisible();

    // Ensure motion test buttons and telemetry lock badge were removed
    await expect(page.getByText(/тест моушена/i)).toHaveCount(0);
    await expect(page.getByText(/сигнал захвачен/i)).toHaveCount(0);
    await expect(page.locator(".auth-telemetry-tag")).toHaveCount(0);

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

    // 4. Forgot password & back navigation
    await page.getByRole("button", { name: "Забыли пароль?" }).click();
    await expect(page.getByRole("heading", { name: "Восстановление доступа" })).toBeVisible();
    await expect(page.getByLabel("Код восстановления")).toBeVisible();
    await page.getByRole("button", { name: /Назад ко входу/ }).click();
    await expect(page.getByRole("heading", { name: "С возвращением" })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("unique Registration Pass Studio updates live callsign, suppresses duplicate password eye, plays real 3D portals, and fits 320px–1440px", async ({ page }) => {
    const viewports = [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1440, height: 900 },
    ];

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "С возвращением" })).toBeVisible();
    await page.getByRole("tab", { name: "Регистрация" }).click();
    await expect(page.getByRole("heading", { name: "Создайте аккаунт" })).toBeVisible();

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(1);
    }

    await expect(page.getByText(/спектр профиля/i)).toHaveCount(0);
    await expect(page.getByText("от 3 символов")).toBeVisible();
    await expect(page.getByRole("button", { name: "Аватар: Буква" })).toHaveCount(0);

    // Random avatar button + categorized PNG avatar dropdown
    await page.getByRole("button", { name: "Случайный аватар" }).click();
    await page.getByRole("button", { name: /Выбрать аватар/ }).click();
    await expect(page.getByRole("listbox", { name: "Набор минималистичных аватаров" })).toBeVisible();
    await page.getByRole("button", { name: "Персонажи и знаки" }).click();
    await page.getByRole("option", { name: "Аватар: Кот-диджей" }).click();
    await expect(page.locator(".auth-pass-studio")).toContainText("Кот-диджей");

    await page.getByLabel("Логин", { exact: true }).fill("markus_studio");
    await page.getByLabel("Как вас называть").fill("Markus");
    await expect(page.locator(".auth-pass-studio")).toContainText("@markus_studio");
    await expect(page.locator(".auth-pass-studio")).toContainText("Markus");

    const pwInput = page.getByLabel("Пароль", { exact: true });
    await pwInput.fill("RadioWave#2026!");
    await page.getByLabel("Повторите пароль").fill("RadioWave#2026!");

    // Verify native browser ::-ms-reveal is suppressed in delivered CSS and password input box never overlaps custom eye button
    const hasMsRevealHide = await page.evaluate(async () => {
      for (const s of Array.from(document.querySelectorAll("style"))) {
        if (s.textContent?.includes("::-ms-reveal")) return true;
      }
      for (const l of Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))) {
        const txt = await fetch(l.href).then((r) => r.text()).catch(() => "");
        if (txt.includes("::-ms-reveal")) return true;
      }
      return false;
    });
    expect(hasMsRevealHide).toBe(true);

    const pwWrapButtons = page.locator("#auth-password").locator("..").locator("button");
    await expect(pwWrapButtons).toHaveCount(1);
    const pwBox = await pwInput.boundingBox();
    const eyeBox = await pwWrapButtons.first().boundingBox();
    expect(pwBox && eyeBox && pwBox.x + pwBox.width <= eyeBox.x + 1).toBe(true);

    await page.getByRole("button", { name: "Создать аккаунт" }).click();

    // Real registration motion portal plays!
    const regPortal = page.getByRole("status", { name: "Создание частотного профиля" });
    await expect(regPortal).toBeVisible();
    await expect(regPortal).toContainText("FREQUENCY PASS");
    await page.keyboard.press("Escape");

    await expect(page.getByRole("heading", { name: "Сохраните код восстановления" })).toBeVisible();
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Войти в эфир" }).click();
    await expect(page.getByRole("heading", { name: "Сохраните код восстановления" })).toHaveCount(0);
  });
});
