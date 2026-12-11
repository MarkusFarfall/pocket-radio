import { expect, test, type BrowserContext, type Page } from "@playwright/test";

/** Чистая страница в том же контексте: DB уже с фикстурами, без reload зависшей вкладки. */
async function freshPage(context: BrowserContext) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto("/");
  return page;
}

async function openStats(page: Page) {
  await page.setViewportSize({ width: 320, height: 740 });
  // В песочнице живой WebGL-фон греет main thread и клики флейкуют — гасим анимации.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Ещё", exact: true })).toBeVisible();
}

test("statistics total local listening seconds, offline share, and period totals coherently", async ({ page }) => {
  await openStats(page);
  // открываем раздел заранее: page пустая и лёгкая, reload после вставки в песочнице подвисает
  await page.getByRole("button", { name: "Ещё", exact: true }).click({ force: true });
  await page.getByRole("dialog").getByRole("button", { name: /Статистика/ }).click();
  await expect(page.locator('main[data-tab-panel="stats"] h1')).toHaveText("Статистика");
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayStart = today.getTime();
  const fixtures = {
    todayStart,
    sessions: [
      { stationId: "demo-rock", genre: "Рок", mood: "Энергичное", kind: "http", offset: -1, hour: 10, minute: 0, seconds: 7200, offline: false, stationName: "Rock Radio", city: "Франкфурт" },
      { stationId: "demo-jazz", genre: "Джаз", mood: "Спокойное", kind: "vod", offset: -2, hour: 10, minute: 0, seconds: 3600, offline: true, stationName: "Jazz Radio", city: "Берлин" },
      { stationId: "demo-rock", genre: "Рок", mood: "Энергичное", kind: "http", offset: -5, hour: 10, minute: 0, seconds: 300, offline: false, stationName: "Rock Radio", city: "Франкфурт" },
      { stationId: "demo-rock", genre: "Рок", mood: "Энергичное", kind: "http", offset: -8, hour: 10, minute: 0, seconds: 1800, offline: false, stationName: "Rock Radio", city: "Франкфурт" },
    ],
  };

  await page.evaluate(async ({ todayStart, sessions }) => {
    const request = indexedDB.open("local-radio");
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(["stations", "sessions", "events"], "readwrite");
      const stationRows = [
        { id: "demo-rock", name: "Rock Radio", url: "https://example.test/rock", kind: "http", genre: "Рок", mood: "Энергичное", city: "Франкфурт", tags: [], icon: "", note: "", bitrate: 128, favorite: false, createdAt: todayStart, updatedAt: todayStart, plays: 3, totalSeconds: 0 },
        { id: "demo-jazz", name: "Jazz Radio", url: "https://example.test/jazz", kind: "vod", genre: "Джаз", mood: "Спокойное", city: "Берлин", tags: [], icon: "", note: "", bitrate: 128, favorite: false, createdAt: todayStart, updatedAt: todayStart, plays: 1, totalSeconds: 0 },
      ];
      const stationStore = tx.objectStore("stations");
      stationStore.put(stationRows[0]);
      stationStore.put(stationRows[1]);
      const sessionStore = tx.objectStore("sessions");
      sessionStore.clear();
      for (const row of sessions) {
        const start = new Date(todayStart);
        start.setDate(start.getDate() + row.offset);
        start.setHours(row.hour, row.minute, 0, 0);
        const startedAt = start.getTime();
        sessionStore.add({
          stationId: row.stationId,
          genre: row.genre,
          mood: row.mood,
          kind: row.kind,
          startedAt,
          endedAt: startedAt + row.seconds * 1000,
          seconds: row.seconds,
          offline: row.offline,
          stationName: row.stationName,
          city: row.city,
        });
      }
      const eventStore = tx.objectStore("events");
      eventStore.clear();
      eventStore.add({ stationId: "demo-jazz", type: "buffer", ts: Date.now() - 60_000, ms: 4200, stationName: "Jazz Radio" });
      eventStore.add({ stationId: "demo-rock", type: "error", ts: Date.now() - 30_000, message: "test error", stationName: "Rock Radio" });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    database.close();
  }, fixtures);

  // liveQuery не видит записи из отдельного соединения — открываем свежую страницу (DB уже с данными)
  await page.close();
  const stats = await freshPage(page.context());
  await expect(stats.getByRole("button", { name: "Ещё", exact: true })).toBeVisible();
  await stats.getByRole("button", { name: "Ещё", exact: true }).click({ force: true });
  await stats.getByRole("dialog").getByRole("button", { name: /Статистика/ }).click();
  await expect(stats.locator('main[data-tab-panel="stats"] h1')).toHaveText("Статистика");
  // 12900 c суммарно (7200+3600+300+1800) → герой показывает «3,6ч», период по умолчанию 30 дн.
  await expect(stats.getByTestId("stats-total-time")).toHaveText("3,6ч");
  await expect(stats.getByText("Активные дни", { exact: true })).toBeVisible();
  await expect(stats.getByText("Сессии", { exact: true }).first()).toBeVisible();
  // KPI «Волны и шоу»: значение и подпись — раздельные элементы
  await expect(stats.getByText("Волны и шоу", { exact: true })).toBeVisible();
  await expect(stats.getByText("уникальных источников", { exact: true })).toBeVisible();
  // стабильность потока: события из фикстур
  await expect(stats.getByText("Ошибки потока", { exact: true })).toBeVisible();
  await expect(stats.getByText("Паузы буфера", { exact: true })).toBeVisible();
  // офлайн-доля: 3600/12900 ≈ 28%
  await expect(stats.getByText("28%", { exact: true }).first()).toBeVisible();
  await expect(stats.getByText(/Трафик эфира/)).toBeVisible();

  await stats.getByRole("button", { name: "Год", exact: true }).click();
  await expect(stats.getByTestId("stats-total-time")).toHaveText("3,6ч");
  await stats.getByRole("button", { name: "Всё", exact: true }).click();
  await expect(stats.getByTestId("stats-total-time")).toHaveText("3,6ч");
  expect(await stats.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("analytics blocks: persona, year map, rhythm and records react to real listening", async ({ page }) => {
  await openStats(page);
  await page.getByRole("button", { name: "Ещё", exact: true }).click({ force: true });
  await page.getByRole("dialog").getByRole("button", { name: /Статистика/ }).click();
  await expect(page.locator('main[data-tab-panel="stats"] h1')).toHaveText("Статистика");
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayStart = today.getTime();

  // Ночная история на несколько месяцев: профиль, карта года и достижения должны ожить.
  const plan = [
    { stationId: "demo-night", genre: "Электроника", mood: "Ночное", hour: 1, seconds: 7200, offset: -1, name: "Nightwave" },
    { stationId: "demo-night", genre: "Электроника", mood: "Ночное", hour: 2, seconds: 10800, offset: -2, name: "Nightwave" },
    { stationId: "demo-jazz", genre: "Джаз", mood: "Спокойное", hour: 3, seconds: 5400, offset: -3, name: "Jazz24" },
    { stationId: "demo-rock", genre: "Рок", mood: "Энергичное", hour: 0, seconds: 9000, offset: -4, name: "Rock Radio" },
    { stationId: "demo-night", genre: "Электроника", mood: "Ночное", hour: 1, seconds: 3600, offset: -10, name: "Nightwave" },
    { stationId: "demo-jazz", genre: "Джаз", mood: "Спокойное", hour: 2, seconds: 7200, offset: -40, name: "Jazz24" },
    { stationId: "demo-rock", genre: "Рок", mood: "Энергичное", hour: 23, seconds: 4800, offset: -70, name: "Rock Radio" },
  ];

  await page.evaluate(async ({ todayStart, plan }) => {
    const request = indexedDB.open("local-radio");
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(["stations", "sessions", "events"], "readwrite");
      const stationStore = tx.objectStore("stations");
      for (const row of [
        { id: "demo-night", name: "Nightwave", genre: "Электроника", city: "Токио" },
        { id: "demo-jazz", name: "Jazz24", genre: "Джаз", city: "Сиэтл" },
        { id: "demo-rock", name: "Rock Radio", genre: "Рок", city: "Франкфурт" },
      ]) {
        stationStore.put({ ...row, url: `https://example.test/${row.id}`, kind: "http", mood: "", tags: [], icon: "", note: "", bitrate: 128, favorite: false, createdAt: todayStart, updatedAt: todayStart, plays: 1, totalSeconds: 0 });
      }
      const sessionStore = tx.objectStore("sessions");
      sessionStore.clear();
      for (const row of plan) {
        const start = new Date(todayStart);
        start.setDate(start.getDate() + row.offset);
        start.setHours(row.hour, 0, 0, 0);
        sessionStore.add({
          stationId: row.stationId, genre: row.genre, mood: row.mood, kind: "http",
          startedAt: start.getTime(), endedAt: start.getTime() + row.seconds * 1000,
          seconds: row.seconds, offline: false, stationName: row.name,
        });
      }
      const eventStore = tx.objectStore("events");
      eventStore.clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    database.close();
  }, { todayStart, plan });

  // Свежая страница поверх БД с фикстурами (без reload зависшей вкладки)
  await page.close();
  const stats = await freshPage(page.context());
  await expect(stats.getByRole("button", { name: "Ещё", exact: true })).toBeVisible();
  await stats.getByRole("button", { name: "Ещё", exact: true }).click({ force: true });
  await stats.getByRole("dialog").getByRole("button", { name: /Статистика/ }).click();
  await expect(stats.locator('main[data-tab-panel="stats"] h1')).toHaveText("Статистика");

  // Портрет слушателя: почти всё ночью → «Ночной радист» и ночная подпись.
  await expect(stats.getByTestId("stats-persona-title")).toHaveText("Ночной радист");
  await expect(stats.getByTestId("stats-persona-tagline")).toContainText("после полуночи");

  // Карта года: 53 недели, активные дни посчитаны (сессий 7, одна переходит полночь).
  await expect(stats.getByText(/53 недели · \d+ активн/)).toBeVisible();

  // Ритм недели: матрица 7×24 и подписи частей суток.
  await expect(
    stats.locator('[aria-label="Когда вы слушаете: день недели и час"] button')
  ).toHaveCount(168);
  await expect(stats.getByText("Ночь", { exact: true })).toBeVisible();

  // Рекорды: личные максимумы без игровых механик (3 ч — самая долгая сессия).
  await expect(stats.getByText("Самая долгая сессия", { exact: true })).toBeVisible();
  await expect(stats.getByText("3ч 0м", { exact: true }).first()).toBeVisible();
  await expect(stats.getByText("Достижения", { exact: false })).toHaveCount(0);

  // Сравнения в понятных единицах.
  await expect(stats.getByText("В понятных величинах", { exact: true })).toBeVisible();

  // Ничего не вылезает за экран на 320 px.
  expect(await stats.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
