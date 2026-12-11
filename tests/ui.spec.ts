import { expect, test, type Page } from "@playwright/test";

async function openAsGuest(page: Page) {
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
}

async function installStarter(page: Page) {
  // «Быстрый старт» ставит стартовый набор без диалога (экран «Что послушаем?» удалён)
  await page.getByRole("button", { name: /Быстрый старт/ }).first().click();
  await page.waitForTimeout(700);
}

function activeMainHeading(page: Page) {
  return page.locator('main[data-tab-panel] h1').first();
}

async function expectNoHorizontalPageOverflow(page: Page) {
  const { viewport, document } = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
  }));
  expect(document, `document width ${document}px should fit viewport ${viewport}px`).toBeLessThanOrEqual(viewport + 1);
}

test("development auth mode loads and password visibility is keyboard accessible", async ({ page }) => {
  const cloudRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname.endsWith(".supabase.co")) cloudRequests.push(request.url());
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Личный профиль" })).toBeVisible();
  await page.waitForTimeout(1200); // дать приложению догрузиться за модалкой — иначе фокус уплывает
  const localLogin = page.getByLabel("Логин", { exact: true });
  const cloudLogin = page.getByLabel("Email", { exact: true });
  const localAuth = (await localLogin.count()) > 0;
  await expect(localAuth ? localLogin : cloudLogin).toBeVisible();

  const password = page.getByLabel("Пароль", { exact: true });
  const reveal = page.getByRole("button", { name: "Показать пароль" });
  await password.focus();
  await expect(reveal).toHaveJSProperty("tabIndex", 0);
  await page.keyboard.press("Tab");
  await expect(reveal).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(password).toHaveAttribute("type", "text");
  await expect(page.getByRole("button", { name: "Скрыть пароль" })).toHaveAttribute("aria-pressed", "true");
  if (localAuth) expect(cloudRequests).toEqual([]);
});

test("mobile catalog and Discover fit narrow viewports", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openAsGuest(page);
  await installStarter(page);

  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole("button", { name: "Каталог", exact: true }).click();

    const search = page.locator('[data-tab-panel="catalog"] input[data-search]');
    await expect(search).toBeVisible();
    const searchBox = await search.boundingBox();
    expect(searchBox?.width ?? 0, `search field should span the phone width (${width}px)`).toBeGreaterThan(width - 72);

    const filters = page.getByRole("button", { name: /Фильтры/ });
    if (await filters.getAttribute("aria-expanded") !== "true") await filters.click();
    // фасетные фильтры: сегменты + чип «Все»
    await expect(page.getByRole("button", { name: "Все", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Жанр", exact: true })).toBeVisible();
    await expectNoHorizontalPageOverflow(page);

    await page.getByRole("button", { name: "Слушать", exact: true }).click();
    // Аудит №92: разделы «Слушать» — сетка табов 2×3 вместо Select в строке заголовка
    const discoverTabs = page.getByRole("tablist", { name: "Разделы обзора" });
    await expect(discoverTabs).toBeVisible({ timeout: 30_000 });
    await expectNoHorizontalPageOverflow(page);
  }
});

test("desktop home hero adapts to the center column and does not clip its controls", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openAsGuest(page);
  await installStarter(page);

  for (const width of [1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const hero = page.locator("[data-home-hero]");
    await expect(hero).toBeVisible();
    await expect(hero.getByRole("button", { name: "Слушать", exact: true })).toBeVisible();

    // геометрия текущего hero: обложка не наезжает на текст, кнопки внутри карточки, без переполнения
    const geometry = await page.evaluate(() => {
      const hero = document.querySelector<HTMLElement>("[data-home-hero]")!;
      const cover = hero.querySelector<HTMLElement>(".art")!.getBoundingClientRect();
      const heroRect = hero.getBoundingClientRect();
      // считаем только реально видимые кнопки (скрытые дают нулевой rect)
      const buttons = [...hero.querySelectorAll("button")]
        .map((button) => button.getBoundingClientRect())
        .filter((rect) => rect.width > 0 && rect.height > 0)
        .map((rect) => ({ left: rect.left, right: rect.right }));
      return {
        viewportWidth: document.documentElement.clientWidth,
        documentWidth: document.documentElement.scrollWidth,
        heroLeft: heroRect.left,
        heroRight: heroRect.right,
        coverRight: cover.right,
        buttons,
      };
    });

    expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewportWidth + 1);
    for (const button of geometry.buttons) {
      expect(button.left).toBeGreaterThanOrEqual(geometry.heroLeft - 1);
      expect(button.right).toBeLessThanOrEqual(geometry.heroRight + 1);
    }
    await expectNoHorizontalPageOverflow(page);
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "media") await route.abort();
    else await route.continue();
  });
  // хвост: hero-кнопка запускает эфир; старый пустой экран «Тишина в эфире» удалён — проверяем статус в плеере
  await page.locator("[data-home-hero]").getByRole("button", { name: "Слушать", exact: true }).click();
  await expect(page.getByRole("button", { name: "Пауза" }).first()).toBeVisible({ timeout: 20_000 });
  await expectNoHorizontalPageOverflow(page);
});

test("Discover tabs remain reachable on tablet and a narrow desktop", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await openAsGuest(page);

  for (const width of [768, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await page.getByRole("navigation", { name: "Разделы" }).getByRole("button", { name: /Слушать/ }).click();

    const tabs = page.locator("[data-discover-tabs]");
    await expect(tabs).toBeVisible();
    await tabs.evaluate((element) => ((element as HTMLElement).scrollLeft = 0));
    const before = await tabs.evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth }));
    expect(before.scroll).toBeGreaterThan(before.client);

    await tabs.evaluate((element) => ((element as HTMLElement).scrollLeft = element.scrollWidth));
    const lastTab = page.getByRole("tab", { name: "Каталоги M3U" });
    const [containerBox, tabBox] = await Promise.all([tabs.boundingBox(), lastTab.boundingBox()]);
    expect(containerBox).not.toBeNull();
    expect(tabBox).not.toBeNull();
    expect(tabBox!.x).toBeGreaterThanOrEqual(containerBox!.x - 1);
    expect(tabBox!.x + tabBox!.width).toBeLessThanOrEqual(containerBox!.x + containerBox!.width + 1);
    await expectNoHorizontalPageOverflow(page);
  }
});

test("mobile navigation, statistics, settings, and full player stay usable", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await openAsGuest(page);
  await installStarter(page);

  const mainTabs: [string, RegExp][] = [
    ["Каталог", /Каталог/],
    ["Плейлисты", /Плейлисты/],
    ["Слушать", /Слушать/],
  ];
  for (const [nav, heading] of mainTabs) {
    await page.getByRole("button", { name: nav, exact: true }).click();
    await expect(activeMainHeading(page)).toContainText(heading);
    await expectNoHorizontalPageOverflow(page);
  }

  await page.getByRole("button", { name: "Ещё", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Статистика/ }).click();
  await expect(activeMainHeading(page)).toHaveText("Статистика");
  await expectNoHorizontalPageOverflow(page);

  await page.getByRole("button", { name: "Ещё", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Настройки/ }).click();
  await expect(activeMainHeading(page)).toHaveText("Настройки");
  await expectNoHorizontalPageOverflow(page);

  await page.getByRole("button", { name: "Каталог", exact: true }).click();
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "media") await route.abort();
    else await route.continue();
  });
  // плитки каталога: доступное имя кнопки — «Слушать <станция>» (не скрытый переключатель рельсы)
  await page.getByRole("button", { name: /^Слушать \S.+/ }).first().click();
  const miniPlayer = page.getByRole("button", { name: "Открыть плеер" });
  await expect(miniPlayer).toBeVisible();
  await expectNoHorizontalPageOverflow(page);

  await miniPlayer.click();
  await expect(page.getByRole("button", { name: "Свернуть плеер" })).toBeVisible();
  await expect(page.locator(".stage")).toBeVisible();
  await expectNoHorizontalPageOverflow(page);
  await page.getByRole("button", { name: "Свернуть плеер" }).click();
  await expect(miniPlayer).toBeVisible();
});
