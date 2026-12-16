import { expect, test } from "@playwright/test";

// Аудит v2 (переписано под фактический UI): вместо удалённого «3D Auth Studio» —
// модалка «Личный профиль» (Account.tsx): табы «Войти»/«Создать»/«Забыл пароль»,
// ключ восстановления, стилизованные аватары. Старые экраны и тестовые кнопки
// («тест моушена», «сигнал захвачен», .auth-telemetry-tag) удалены.
test.describe("Личный профиль: контролы, создание и код восстановления", () => {
  test("every non-submit control works without triggering form submission and test buttons are removed", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    // мобильная раскладка модалки (mobile="page") — стабильные клики; десктопная
    // ширина проверяется в тесте создания (320–1440, overflow)
    await page.setViewportSize({ width: 390, height: 844 });
    // без гостевого флага приложение само открывает «Личный профиль» на первом входе
    await page.goto("/");
    const heading = page.getByRole("heading", { name: "Личный профиль" });
    if (!(await heading.isVisible())) await page.getByRole("button", { name: "Аккаунт", exact: true }).click();
    await expect(heading).toBeVisible();

    // Тестовые кнопки и телеметрический бейдж старого студии удалены
    await expect(page.getByText(/тест моушена/i)).toHaveCount(0);
    await expect(page.getByText(/сигнал захвачен/i)).toHaveCount(0);
    await expect(page.locator(".auth-telemetry-tag")).toHaveCount(0);

    const dlg = page.locator('[role="dialog"]').last();

    // 1. «Запомнить меня» — switch с состоянием в aria-label; клики не сабмитят форму
    const remember = dlg.getByRole("switch");
    await expect(remember).toHaveAttribute("aria-label", "Запомнить меня: включено");
    await expect(remember).toHaveAttribute("aria-checked", "true");
    await remember.click();
    await expect(remember).toHaveAttribute("aria-label", "Запомнить меня: выключено");
    await expect(remember).toHaveAttribute("aria-checked", "false");
    await remember.click();
    await expect(remember).toHaveAttribute("aria-checked", "true");
    await expect(dlg).toBeVisible();

    // 2. Кнопка видимости пароля переключает type и свой aria-pressed; клик не сабмитит
    const eye = dlg.getByRole("button", { name: "Показать пароль" });
    const pwInput = dlg.locator('input[type="password"]');
    await eye.click();
    const hideBtn = dlg.getByRole("button", { name: "Скрыть пароль" });
    await expect(hideBtn).toHaveAttribute("aria-pressed", "true");
    await expect(dlg.locator("input").last()).toHaveAttribute("type", "text");
    await hideBtn.click();
    await expect(pwInput).toHaveAttribute("type", "password");
    await expect(dlg.getByRole("button", { name: "Показать пароль" })).toHaveCount(1);

    // 3. Табы «Создать» и «Забыл пароль» меняют форму без сабмита
    await dlg.getByRole("button", { name: "Создать", exact: true }).first().dispatchEvent("click");
    await expect(dlg.getByLabel("Как вас называть")).toBeVisible();
    await expect(dlg.getByText("от 3 символов (латиница, цифры, _.-)")).toBeVisible();
    await dlg.getByRole("button", { name: "Забыл пароль" }).dispatchEvent("click");
    await expect(dlg.getByLabel("Код восстановления")).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Сменить пароль и войти" })).toBeVisible();

    // 4. Пустой сабмит «Войти» не закрывает модалку и не ломает приложение
    await dlg.getByRole("button", { name: "Войти", exact: true }).first().click({ force: true });
    await page.waitForTimeout(1_200);
    await expect(page.getByRole("heading", { name: "Личный профиль" })).toBeVisible();

    // 5. «Продолжить без аккаунта» закрывает модалку
    await dlg.getByRole("button", { name: "Продолжить без аккаунта" }).click({ force: true });
    await expect(page.getByRole("heading", { name: "Личный профиль" })).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test("создание профиля: аватары-опции, живой псевдоним, код восстановления, 320–1440", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const heading = page.getByRole("heading", { name: "Личный профиль" });
    if (!(await heading.isVisible())) await page.getByRole("button", { name: "Аккаунт", exact: true }).click();
    await expect(heading).toBeVisible();
    const dlg = page.locator('[role="dialog"]').last();

    // Модалка не даёт горизонтального переполнения от 320px до 1440px
    for (const vp of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(250);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(1);
    }

    await dlg.getByRole("button", { name: "Создать", exact: true }).first().click({ force: true });
    await expect(dlg.getByLabel("Как вас называть")).toBeVisible();

    // Аватары: listbox с опциями, категории-чипы, случайный выбор
    // пикер аватаров: на узких широтах один компактный (grid-cols-5), на широких —
    // ещё и полный с чипом «Все (15)»; работаем с первым видимым listbox
    const listbox = dlg.getByRole("listbox", { name: "Набор пользовательских аватаров" }).first();
    await expect(listbox).toBeVisible();
    const dj = listbox.getByRole("option", { name: "Аватар: Кот-диджей" });
    await dj.click({ force: true });
    await expect(dj).toHaveAttribute("aria-selected", "true");
    await expect(listbox.getByRole("option", { name: "Аватар: Приёмник" }).first()).toHaveAttribute("aria-selected", "false");

    // Живой псевдоним и пароли
    await dlg.getByLabel("Как вас называть").fill("Markus");
    await dlg.getByLabel("Логин").fill("markus_studio");
    const pw = dlg.locator('input[type="password"]');
    await pw.nth(0).fill("RadioWave#2026!");
    await pw.nth(1).fill("RadioWave#2026!");

    // В каждом поле пароля ровно одна кнопка-глаз (дубль подавлен)
    for (let i = 0; i < 2; i++) {
      expect(await pw.nth(i).locator("..").locator("button").count(), `eye duplicates in field ${i}`).toBe(1);
    }

    // ::-ms-reveal подавлен в поставляемых стилях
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

    // Создание профиля → шаг «Сохраните код»
    await dlg.locator('button[type="submit"]').click({ force: true });
    const key = page.locator('[role="dialog"]').last();
    await expect(key.getByRole("heading", { name: "Сохраните код" })).toBeVisible();
    await expect(key.getByText(/Если забудете пароль/)).toBeVisible();
    const keyText = (await key.textContent()) ?? "";
    expect(keyText, "ключ восстановления показан в формате XXXX-XXXX-XXXX-XXXX").toMatch(/[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/);
    await expect(key.getByRole("button", { name: "Копировать" })).toBeVisible();

    // Подтверждение сохранения кода и вход
    await key.getByText("Я сохранил код восстановления в надёжном месте").click({ force: true });
    await expect(key.locator('input[type="checkbox"]')).toBeChecked();
    await key.locator('button[type="submit"]').click({ force: true });
    await expect(page.getByRole("heading", { name: "Сохраните код" })).toHaveCount(0);
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
    await expect(page.getByText("Markus").first()).toBeVisible();

    expect(errors).toEqual([]);
  });
});

test("weak password in the signup form explains the requirement before submit", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const heading = page.getByRole("heading", { name: "Личный профиль" });
  if (!(await heading.isVisible())) await page.getByRole("button", { name: "Аккаунт", exact: true }).click();
  await expect(heading).toBeVisible();
  const dlg = page.locator('[role="dialog"]').last();
  await dlg.getByRole("button", { name: "Создать", exact: true }).first().click();
  await dlg.getByLabel("Логин").fill("weak_pw_probe");
  const pw = dlg.locator('input[type="password"]');
  await pw.nth(0).fill("qwerty");
  await pw.nth(1).fill("qwerty");
  // Короткий пароль: кнопка заблокирована, но рядом есть объяснение и подсказка по требованиям.
  await expect(dlg.locator('button[type="submit"]')).toBeDisabled();
  await expect(dlg.getByRole("status")).toContainText("Пароль — минимум 8 символов");
  await expect(dlg.getByText(/станет активной, когда пароль пройдёт/)).toBeVisible();
  await pw.nth(0).fill("abcdefgh");
  await pw.nth(1).fill("abcdefgh");
  await expect(dlg.getByRole("status")).toContainText("Пароль слишком простой");
});
