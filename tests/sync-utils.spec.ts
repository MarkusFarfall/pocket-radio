import { expect, test } from "@playwright/test";

async function open(page: import("@playwright/test").Page) {
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto("/");
}

test("document hashes ignore key order and track keys normalize ё/case/spacing", async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { hashDoc, stableStringify, trackDocKey } = await import("/src/lib/syncKeys.ts");
    return {
      stable: stableStringify({ b: 1, a: { d: 2, c: 3 } }) === stableStringify({ a: { c: 3, d: 2 }, b: 1 }),
      hash: hashDoc({ a: 1, b: 2 }) === hashDoc({ b: 2, a: 1 }),
      different: hashDoc({ a: 1 }) !== hashDoc({ a: 2 }),
      track: trackDocKey("Ёлка — Песня", "ArTist") === trackDocKey("елка песня", "artist"),
    };
  });
  expect(result).toEqual({ stable: true, hash: true, different: true, track: true });
});

test("buildAllDocs assigns stable ids, keeps user covers and never sends downloaded audio", async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { db, saveStation, setSetting } = await import("/src/lib/db.ts");
    const { buildAllDocs, buildDoc } = await import("/src/lib/syncDocs.ts");
    await Promise.all([db.stations.clear(), db.sessions.clear(), db.events.clear(), db.tracks.clear(), db.settings.clear(), db.syncMeta.clear()]);
    await db.offline.clear();
    const station = await saveStation({ name: "Волна", url: "https://example.test/a.mp3", kind: "http" });
    await setSetting("pl:cover-check", {
      id: "cover-check",
      name: "Обложка",
      desc: "",
      cover: "data:image/png;base64,AAAA",
      items: [],
      createdAt: 1,
      updatedAt: 2,
    });
    const legacy = await db.sessions.add({
      stationId: station.id,
      genre: "",
      mood: "",
      kind: "http",
      startedAt: 1,
      endedAt: 2,
      seconds: 1,
    });
    await db.offline.put({ stationId: station.id, size: 1234, ts: 5 });
    const docs = await buildAllDocs();
    const session = await db.sessions.get(legacy);
    const playlistDoc = docs.get("playlist:cover-check");
    const byLocalId = await buildDoc(`station:${station.id}`);
    return {
      hasStation: !!docs.get(`station:${station.syncId ?? station.id}`),
      sessionSyncId: session?.syncId,
      cover: (playlistDoc?.data as { cover?: string })?.cover,
      audioDoc: docs.get(`audio:${station.id}`),
      resolvedKey: byLocalId?.key,
      docs: docs.size,
    };
  });

  expect(result.hasStation).toBe(true);
  expect(result.sessionSyncId).toMatch(/^s-[0-9a-f]{8}$/);
  expect(result.cover).toBe("data:image/png;base64,AAAA");
  // Скачанное аудио — локальное: документа для него нет.
  expect(result.audioDoc).toBeUndefined();
  expect(result.resolvedKey).toContain("station:");
  expect(result.docs).toBeGreaterThan(5);
});

test("pref documents round-trip Tint appearance and app prefs through the real setters", async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { buildPrefDocs, applyPrefDoc } = await import("/src/lib/syncPrefs.ts");
    const { getAppearance, setAppearance } = await import("/src/design/theme.ts");
    const { getAppPrefs, setAppPrefs } = await import("/src/lib/appPrefs.ts");
    setAppearance({ mode: "dark", accentHue: 80, radius: 0.5, fontSize: 17, artMotion: "drift", reduceMotion: true, tintByStation: false });
    setAppPrefs({ autoplay: true, startTab: "catalog" });
    const docs = buildPrefDocs();
    const appearanceData = docs.find((doc) => doc.name === "appearance")!.data;
    const appData = docs.find((doc) => doc.name === "app")!.data;

    setAppearance({ mode: "light", accentHue: null, radius: 1, fontSize: 16, artMotion: "rings", reduceMotion: false, tintByStation: true });
    setAppPrefs({ autoplay: false, startTab: "home" });
    const appearanceApplied = applyPrefDoc("appearance", appearanceData);
    const appApplied = applyPrefDoc("app", appData);
    return {
      appearanceApplied,
      appApplied,
      appearance: getAppearance(),
      app: getAppPrefs(),
    };
  });

  expect(result.appearanceApplied).toBe(true);
  expect(result.appApplied).toBe(true);
  expect(result.appearance).toMatchObject({ mode: "dark", accentHue: 80, radius: 0.5, fontSize: 17, artMotion: "drift", reduceMotion: true, tintByStation: false });
  expect(result.app.autoplay).toBe(true);
  expect(result.app.startTab).toBe("catalog");
});

test("unknown or broken pref payloads are rejected instead of corrupting local settings", async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { applyPrefDoc } = await import("/src/lib/syncPrefs.ts");
    return {
      missing: applyPrefDoc("nope", {}),
      nonObject: applyPrefDoc("appearance", "bad"),
    };
  });
  expect(result).toEqual({ missing: false, nonObject: false });
});
