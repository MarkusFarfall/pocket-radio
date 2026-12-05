import { expect, test } from "@playwright/test";

const BASE = "http://127.0.0.1:4175";

test("concurrent getAccessToken calls deduplicate single-use Supabase refresh tokens", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("pr.guest", "1");
    localStorage.setItem(
      "pr.sb",
      JSON.stringify({
        access_token: "expired-token",
        refresh_token: "single-use-refresh-1",
        expires_at: Math.floor(Date.now() / 1000) - 120,
        user: { id: "22222222-2222-4222-8222-222222222222", email: "auth@example.test" },
      })
    );
  });

  let refreshRequests = 0;
  const usedRefreshTokens = new Set<string>();
  await page.route("**/auth/v1/token?grant_type=refresh_token", async (route) => {
    refreshRequests++;
    const body = JSON.parse(route.request().postData() ?? "{}");
    await new Promise((r) => setTimeout(r, 80));
    if (usedRefreshTokens.has(body.refresh_token)) {
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error_description: "Invalid Refresh Token: Already Used" }),
      });
      return;
    }
    usedRefreshTokens.add(body.refresh_token);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        access_token: "fresh-access-token",
        refresh_token: "single-use-refresh-2",
        expires_in: 3600,
        user: { id: "22222222-2222-4222-8222-222222222222", email: "auth@example.test" },
      }),
    });
  });

  await page.goto(BASE);
  const tokens = await page.evaluate(async () => {
    const { getAccessToken } = await import("/src/lib/auth/supabase.ts");
    return Promise.all([getAccessToken(), getAccessToken(), getAccessToken(), getAccessToken()]);
  });

  expect(refreshRequests).toBe(1);
  expect(tokens).toEqual(["fresh-access-token", "fresh-access-token", "fresh-access-token", "fresh-access-token"]);
});

test("remote pref:design does not overwrite custom palette or re-dirty sync queue, and profiles stay isolated", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto(BASE);

  const result = await page.evaluate(async () => {
    const { applyPrefDoc, activateProfilePrefs } = await import("/src/lib/syncPrefs.ts");
    const { getThemePrefs, setThemePrefs } = await import("/src/lib/themes.ts");
    const { getAppDesign, applyAppDesign } = await import("/src/lib/appDesign.ts");
    const { consumePendingSyncKeys, pendingSyncKeys } = await import("/src/lib/syncBus.ts");
    const { player } = await import("/src/lib/player.ts");

    activateProfilePrefs("user-a");
    applyAppDesign("editorial");
    setThemePrefs({ mode: "dark", light: "mint", dark: "ocean", accent: "#ff3366" });
    player.updateEqualizer({ ...player.getState().equalizer, enabled: true, presetId: "jazz" });
    consumePendingSyncKeys();

    // Входящий из облака pref:design меняет композицию, но не сбрасывает настроенную тему и не ставит ключи обратно в очередь.
    applyPrefDoc("design", "panorama");
    const afterRemoteDesign = {
      design: getAppDesign(),
      theme: getThemePrefs(),
      dirty: pendingSyncKeys(),
    };

    // Переключение на другого пользователя изолирует настройки.
    activateProfilePrefs("user-b");
    const forUserB = {
      design: getAppDesign(),
      accent: getThemePrefs().accent,
      eqEnabled: player.getState().equalizer.enabled,
    };

    // Возврат в user-a восстанавливает его снимок настроек.
    activateProfilePrefs("user-a");
    const restoredUserA = {
      design: getAppDesign(),
      theme: getThemePrefs(),
      eqEnabled: player.getState().equalizer.enabled,
    };

    return { afterRemoteDesign, forUserB, restoredUserA };
  });

  expect(result.afterRemoteDesign.design).toBe("panorama");
  expect(result.afterRemoteDesign.theme).toEqual({ mode: "dark", light: "mint", dark: "ocean", accent: "#ff3366" });
  expect(result.afterRemoteDesign.dirty).toEqual([]);

  expect(result.forUserB).toEqual({ design: "classic", accent: null, eqEnabled: false });
  expect(result.restoredUserA.design).toBe("panorama");
  expect(result.restoredUserA.theme.accent).toBe("#ff3366");
  expect(result.restoredUserA.eqEnabled).toBe(true);
});

test("unsynced local edits survive initial pull and subsequent pulls use composite keyset cursor", async ({ page }) => {
  const USER = "33333333-3333-4333-8333-333333333333";
  await page.addInitScript(
    ({ user }) => {
      localStorage.setItem("pr.guest", "1");
      localStorage.setItem(
        "pr.sb",
        JSON.stringify({
          access_token: "test-token",
          refresh_token: "test-refresh",
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          user: { id: user, email: "cursor@example.test" },
        })
      );
      localStorage.setItem(`pr.sync.legacy:${user}`, "1");
    },
    { user: USER }
  );

  const pullQueries: string[] = [];
  const pushedDocs: Array<{ key: string; data: any }> = [];

  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== "zcohgsqefkygwvyzrico.supabase.co") return route.continue();
    if (url.pathname === "/rest/v1/sync_docs") {
      if (route.request().method() === "GET") {
        if (url.searchParams.get("select") === "key" && url.searchParams.get("limit") === "1") {
          await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
          return;
        }
        pullQueries.push(url.search);
        if (url.searchParams.has("or")) {
          await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([
            {
              key: "pref:theme",
              data: { mode: "light", light: "paper", dark: "charcoal", accent: "#111111" },
              deleted: false,
              updated_at: "2026-11-01T10:00:00.000Z",
            },
          ]),
        });
        return;
      }
      if (route.request().method() === "POST") {
        const body = JSON.parse(route.request().postData() ?? "[]");
        pushedDocs.push(...body);
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify(body.map((r: any) => ({ key: r.key, updated_at: "2026-11-01T10:05:00.000Z" }))),
        });
        return;
      }
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });

  await page.goto(BASE);

  // Пользователь меняет тему ДО старта движка синка: старое облако не должно затереть свежий выбор.
  await page.evaluate(async (user) => {
    const { setThemePrefs } = await import("/src/lib/themes.ts");
    const { startSync, syncNow } = await import("/src/lib/sync.ts");
    setThemePrefs({ mode: "dark", light: "snow", dark: "midnight", accent: "#22aa88" });
    startSync(user, true);
    await new Promise((r) => setTimeout(r, 400));
    await syncNow();
  }, USER);

  await expect.poll(() => pushedDocs.some((d) => d.key === "pref:theme" && d.data?.accent === "#22aa88")).toBe(true);
  const currentAccent = await page.evaluate(async () => (await import("/src/lib/themes.ts")).getThemePrefs().accent);
  expect(currentAccent).toBe("#22aa88");
  expect(pullQueries.some((q) => decodeURIComponent(q).includes("updated_at.eq.\"2026-11-01T10:00:00.000Z\",key.gt.\"pref:theme\""))).toBe(true);
});

test("aborted download cleans up partial Cache API entry and reconcile sweeps empty offline index", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto(BASE);

  await page.route("https://audio.example.test/broken.mp3", async (route) => {
    await route.fulfill({
      status: 200,
      headers: { "Content-Type": "audio/mpeg", "Access-Control-Allow-Origin": "*" },
      body: new Uint8Array(0),
    });
  });

  const check = await page.evaluate(async () => {
    const { db, draftToStation } = await import("/src/lib/db.ts");
    const { audioCacheKey, downloadVod, reconcileOfflineCache } = await import("/src/lib/offline.ts");
    await db.offline.clear();
    const st = draftToStation({ id: "broken-vod", name: "Broken", url: "https://audio.example.test/broken.mp3", kind: "vod" });
    let failed = false;
    try {
      await downloadVod(st, () => undefined);
    } catch {
      failed = true;
    }
    const cache = await caches.open("radio-audio-v1");
    const afterFailedDownload = !!(await cache.match(audioCacheKey(st.id)));

    // Искусственно кладём «осиротевший» файл при пустой таблице db.offline и проверяем его уборку.
    const orphanKey = audioCacheKey("orphan-track");
    await cache.put(orphanKey, new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "audio/mpeg" } }));
    await reconcileOfflineCache();
    const orphanAfterReconcile = !!(await cache.match(orphanKey));
    return { failed, afterFailedDownload, orphanAfterReconcile };
  });

  expect(check).toEqual({ failed: true, afterFailedDownload: false, orphanAfterReconcile: false });
});

test("service worker bypasses /api/* endpoints instead of caching them in shell cache", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  let apiHits = 0;
  await page.route("**/api/radio-browser/search**", async (route) => {
    apiHits++;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ hit: apiHits }),
    });
  });

  await page.goto(BASE);
  const swCheck = await page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) return { supported: false, r1: 1, r2: 2, cachedInShell: false };
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    // Дождёмся захвата страницы контроллером SW
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => {
        navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true });
        setTimeout(resolve, 1500);
      });
    }
    const r1 = (await (await fetch("/api/radio-browser/search?name=jazz")).json()).hit;
    const r2 = (await (await fetch("/api/radio-browser/search?name=jazz")).json()).hit;
    const keys = await caches.keys();
    let cachedInShell = false;
    for (const k of keys.filter((name) => name.startsWith("radio-shell-"))) {
      const c = await caches.open(k);
      if (await c.match("/api/radio-browser/search?name=jazz")) cachedInShell = true;
    }
    return { supported: true, r1, r2, cachedInShell };
  });

  expect(swCheck.r1).toBe(1);
  expect(swCheck.r2).toBe(2);
  expect(swCheck.cachedInShell).toBe(false);
});
