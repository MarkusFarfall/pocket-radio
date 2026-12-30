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

test("folder registry round-trips through cloud docs and station membership survives import", async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { db, saveStation, createStationFolder, foldStations } = await import("/src/lib/db.ts");
    const { buildAllDocs, applyDocs } = await import("/src/lib/syncDocs.ts");
    await Promise.all([db.stations.clear(), db.settings.clear(), db.syncMeta.clear()]);

    const station = await saveStation({ name: "Папочная", url: "https://example.test/folder.mp3", kind: "http" });
    const folder = await createStationFolder("Джаз для вечера");
    await foldStations([station.id], folder.id, true);

    const docs = await buildAllDocs();
    const folderDoc = docs.get("folders:registry");
    const stationDoc = docs.get(`station:${station.syncId ?? station.id}`);

    // «Другое устройство»: пустые базы, применяем документы из облака.
    await Promise.all([db.stations.clear(), db.settings.clear()]);
    await applyDocs([...docs.values()].filter((d) => d.key === "folders:registry" || d.key.startsWith("station:")));

    const foldersRow = await db.settings.get("stationFolders");
    const restoredFolder = foldersRow?.value as { folders?: { id: string; name: string }[] } | undefined;
    const restoredStation = (await db.stations.toArray())[0];
    return {
      hasFolderDoc: !!folderDoc,
      folderName: folder.name,
      folderDocName: (folderDoc?.data as { folders?: { name: string }[] } | undefined)?.folders?.[0]?.name,
      stationGroupIds: (stationDoc?.data as { groupIds?: string[] } | undefined)?.groupIds,
      restoredFolders: restoredFolder?.folders?.map((f) => f.name) ?? [],
      restoredGroupIds: restoredStation?.groupIds ?? [],
      restoredFolderId: folder.id,
    };
  });

  expect(result.hasFolderDoc).toBe(true);
  expect(result.folderDocName).toBe("Джаз для вечера");
  expect(result.stationGroupIds).toContain(result.restoredFolderId);
  expect(result.restoredFolders).toContain("Джаз для вечера");
  expect(result.restoredGroupIds).toContain(result.restoredFolderId);
});

test("a stale folder registry from the cloud never overwrites a fresher local one", async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { db, createStationFolder, getStationFolders } = await import("/src/lib/db.ts");
    const { applyStationFoldersDoc } = await import("/src/lib/db.ts");
    await Promise.all([db.stations.clear(), db.settings.clear()]);
    await createStationFolder("Свежая папка");
    const applied = await applyStationFoldersDoc({ folders: [{ id: "old", name: "Старая", createdAt: 1 }], updatedAt: 1000 });
    const folders = await getStationFolders();
    return { applied, names: folders.map((f) => f.name) };
  });
  expect(result.applied).toBe(false);
  expect(result.names).toEqual(["Свежая папка"]);
});

test("bulk favorite toggle bumps updatedAt and signals sync for every station", async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { db, saveStation, setFavoriteMany } = await import("/src/lib/db.ts");
    const { pendingSyncKeys, clearPendingSyncKeys } = await import("/src/lib/syncBus.ts");
    const { stationDocKey } = await import("/src/lib/syncKeys.ts");
    await Promise.all([db.stations.clear(), db.settings.clear(), db.syncMeta.clear()]);
    clearPendingSyncKeys();
    const a = await saveStation({ name: "Один", url: "https://example.test/fav-a.mp3", kind: "http" });
    const b = await saveStation({ name: "Два", url: "https://example.test/fav-b.mp3", kind: "http" });
    const before = { a: a.updatedAt, b: b.updatedAt };
    await new Promise((resolve) => setTimeout(resolve, 5));
    clearPendingSyncKeys();
    await setFavoriteMany([a.id, b.id], true);
    const after = await db.stations.bulkGet([a.id, b.id]);
    return {
      favorites: after.map((s) => s.favorite),
      bumped: after.every((s) => (s.updatedAt ?? 0) > before.a),
      keys: pendingSyncKeys().sort(),
      expected: [stationDocKey(a.syncId ?? a.id), stationDocKey(b.syncId ?? b.id)].sort(),
    };
  });
  expect(result.favorites).toEqual([true, true]);
  expect(result.bumped).toBe(true);
  expect(result.keys).toEqual(result.expected);
});

test("folder creation, deletion and membership changes signal the sync bus", async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { db, saveStation, createStationFolder, deleteStationFolder, foldStations } = await import("/src/lib/db.ts");
    const { pendingSyncKeys, clearPendingSyncKeys } = await import("/src/lib/syncBus.ts");
    const { stationDocKey } = await import("/src/lib/syncKeys.ts");
    await Promise.all([db.stations.clear(), db.settings.clear(), db.syncMeta.clear()]);
    clearPendingSyncKeys();

    const folder = await createStationFolder("Синк-папка");
    await new Promise((r) => setTimeout(r, 0));
    const afterCreate = pendingSyncKeys();
    clearPendingSyncKeys();

    const station = await saveStation({ name: "В папке", url: "https://example.test/in-folder.mp3", kind: "http" });
    await new Promise((r) => setTimeout(r, 0));
    clearPendingSyncKeys();
    await foldStations([station.id], folder.id, true);
    const afterFold = pendingSyncKeys();
    clearPendingSyncKeys();

    await deleteStationFolder(folder.id);
    const afterDelete = pendingSyncKeys();
    return {
      afterCreate,
      afterFold,
      afterDelete,
      stationKey: stationDocKey(station.syncId ?? station.id),
    };
  });
  expect(result.afterCreate).toContain("folders:registry");
  expect(result.afterFold).toContain(result.stationKey);
  expect(result.afterDelete).toContain("folders:registry");
  expect(result.afterDelete).toContain(result.stationKey);
});

test("saving a track during applyDocs still queues the user track while suppressing cloud keys", async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { db, saveTrack } = await import("/src/lib/db.ts");
    const { applyDocs } = await import("/src/lib/syncDocs.ts");
    const { clearPendingSyncKeys, pendingSyncKeys } = await import("/src/lib/syncBus.ts");
    const { playlistDocKey, trackDocKey } = await import("/src/lib/syncKeys.ts");

    await Promise.all([db.stations.clear(), db.settings.clear(), db.tracks.clear(), db.syncMeta.clear()]);
    clearPendingSyncKeys();

    const cloudPlaylistKey = playlistDocKey("cloud-pl-concurrent");
    const applyPromise = applyDocs([
      {
        key: cloudPlaylistKey,
        data: {
          id: "cloud-pl-concurrent",
          name: "Из облака",
          desc: "",
          items: [{ id: "e1", title: "Облачный трек", url: "https://example.test/cloud.mp3", kind: "vod", addedAt: 10 }],
          createdAt: 10,
          updatedAt: 20,
        },
      },
    ]);

    // Параллельно с асинхронным applyDocs пользователь сохраняет свой трек.
    await saveTrack({
      title: "Мой трек во время синка",
      artist: "Тестовый артист",
      station: "DFM",
      stationId: "dfm",
      ts: Date.now(),
    });
    await applyPromise;

    return {
      queued: pendingSyncKeys(),
      cloudPlaylistKey,
      userTrackKey: trackDocKey("Мой трек во время синка", "Тестовый артист"),
    };
  });
  expect(result.queued).toContain(result.userTrackKey);
  expect(result.queued).not.toContain(result.cloudPlaylistKey);
});

test("pref:app round-trips startTab=tracks, noAutoSkip, crossfadeSec, and timeMachine", async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { applyPrefDoc, buildPrefDoc } = await import("/src/lib/syncPrefs.ts");
    const { player } = await import("/src/lib/player.ts");
    const { getAppPrefs } = await import("/src/lib/appPrefs.ts");

    const applied = applyPrefDoc("app", {
      wake: true,
      autoplay: true,
      startTab: "tracks",
      dataSaver: true,
      noAutoSkip: true,
      crossfadeSec: 3.5,
      timeMachine: false,
    });
    const built = buildPrefDoc("app") as Record<string, unknown>;
    const ps = player.getState();
    const ap = getAppPrefs();
    return { applied, built, ps: { dataSaver: ps.dataSaver, noAutoSkip: ps.noAutoSkip, crossfadeSec: ps.crossfadeSec, timeMachine: ps.timeMachine }, startTab: ap.startTab };
  });
  expect(result.applied).toBe(true);
  expect(result.startTab).toBe("tracks");
  expect(result.ps).toEqual({ dataSaver: true, noAutoSkip: true, crossfadeSec: 3.5, timeMachine: false });
  expect(result.built).toMatchObject({ startTab: "tracks", noAutoSkip: true, crossfadeSec: 3.5, timeMachine: false });
});

test("applyDocs preserves station.homepage and track ts/hash (no ping-pong) plus /api/ track logo", async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { db } = await import("/src/lib/db.ts");
    const { applyDocs, buildDoc } = await import("/src/lib/syncDocs.ts");
    const { hashDoc, stationDocKey, trackDocKey } = await import("/src/lib/syncKeys.ts");

    await Promise.all([db.stations.clear(), db.tracks.clear(), db.syncMeta.clear()]);

    const remoteTrack = {
      title: "Midnight City",
      artist: "M83",
      station: "DFM",
      stationId: "st-home",
      logo: "/api/logo?d=dfm.ru",
      url: "https://example.test/m83.mp3",
      source: "radio",
      ts: 1700000123456,
    };
    const trackKey = trackDocKey(remoteTrack.title, remoteTrack.artist);
    const stationKey = stationDocKey("st-home");

    await applyDocs([
      {
        key: stationKey,
        data: {
          id: "st-home",
          syncId: "st-home",
          name: "Homepage FM",
          url: "https://example.test/home.mp3",
          kind: "http",
          homepage: "https://homepage.example.test",
          favorite: false,
          tags: [],
          createdAt: 100,
          updatedAt: 200,
          plays: 0,
          totalSeconds: 0,
        },
      },
      { key: trackKey, data: remoteTrack },
    ]);

    const rebuiltStation = await buildDoc(stationKey);
    const rebuiltTrack = await buildDoc(trackKey);
    return {
      homepage: (rebuiltStation?.data as { homepage?: string } | null)?.homepage,
      trackLogo: (rebuiltTrack?.data as { logo?: string } | null)?.logo,
      trackTs: (rebuiltTrack?.data as { ts?: number } | null)?.ts,
      sameTrackHash: rebuiltTrack ? hashDoc(rebuiltTrack.data) === hashDoc(remoteTrack) : false,
    };
  });
  expect(result.homepage).toBe("https://homepage.example.test");
  expect(result.trackLogo).toBe("/api/logo?d=dfm.ru");
  expect(result.trackTs).toBe(1700000123456);
  expect(result.sameTrackHash).toBe(true);
});

