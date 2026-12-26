import { expect, test } from "@playwright/test";

function makeSilentWav(seconds: number, sampleRate = 8000): Buffer {
  const numSamples = seconds * sampleRate;
  const buf = Buffer.alloc(44 + numSamples);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + numSamples, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate, 28); // byte rate
  buf.writeUInt16LE(1, 32); // block align
  buf.writeUInt16LE(8, 34); // bits per sample
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(numSamples, 40);
  buf.fill(128, 44); // unsigned 8-bit silence
  return buf;
}

test("800-track playlist opens Stage quickly, searches/shuffles/clears queue, and lazily restores track progress", async ({ page }) => {
  const wav60 = makeSilentWav(60);
  await page.route("https://audio.example.invalid/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "audio/wav",
      headers: { "Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*" },
      body: wav60,
    });
  });

  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });

  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("local-radio");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const items = Array.from({ length: 800 }, (_, i) => {
      const n = i + 1;
      return {
        id: `scale-t-${n}`,
        title: `Track ${n}`,
        subtitle: `Artist ${(n % 20) + 1}`,
        url: `https://audio.example.invalid/track-${n}.wav`,
        kind: "vod",
        genre: "Музыка",
        duration: 60,
        addedAt: n,
      };
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("settings", "readwrite");
      const store = tx.objectStore("settings");
      store.put({
        key: "pl:scale-800",
        value: {
          id: "scale-800",
          name: "Scale 800",
          desc: "800 tracks fixture",
          items,
          createdAt: 1,
          updatedAt: 1,
        },
      });
      store.put({
        key: "pp:pli:scale-t-500",
        value: { position: 42, updatedAt: Date.now() },
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  });

  await page.goto("/playlists/scale-800");
  await expect(page.getByRole("heading", { name: "Scale 800" })).toBeVisible({ timeout: 30_000 });

  // Start playing Track 1
  await page.getByRole("main").getByRole("button", { name: "Слушать", exact: true }).click();
  const openPlayerBtn = page.getByRole("button", { name: "Открыть плеер" });
  await expect(openPlayerBtn).toBeVisible({ timeout: 10_000 });
  await openPlayerBtn.dispatchEvent("click");

  const stage = page.getByRole("dialog").last();
  await expect(stage.getByRole("heading", { name: "Track 1" })).toBeVisible({ timeout: 10_000 });

  // Queue must be windowed (current + 24 upcoming = 25), NOT all 800 items
  const queueItemsCount = await stage.locator("section ul li").count();
  expect(queueItemsCount).toBeLessThan(40);
  expect(queueItemsCount).toBeGreaterThanOrEqual(20);

  // Search inside the 800-item queue for Track 500 and play it
  const searchInput = stage.getByRole("textbox", { name: "Поиск в очереди" });
  await expect(searchInput).toBeVisible();
  await searchInput.fill("Track 500");
  const track500Btn = stage.getByRole("button", { name: /Track 500/ }).first();
  await expect(track500Btn).toBeVisible();
  await track500Btn.click();

  await expect(stage.getByRole("heading", { name: "Track 500" })).toBeVisible({ timeout: 10_000 });
  // Lazy loadProgress should restore saved position (~42s -> 0:42+)
  await expect(stage.getByText(/0:4[2-9]/)).toBeVisible({ timeout: 10_000 });

  // Clear search, shuffle remaining queue, then clear queue
  await stage.getByRole("button", { name: "Сбросить поиск в очереди" }).click();
  await stage.getByRole("button", { name: "Перемешать очередь" }).click();
  await expect(page.getByText("Очередь перемешана")).toBeVisible();

  await stage.getByRole("button", { name: "Очистить очередь" }).click();
  await expect(page.getByText("Очередь очищена")).toBeVisible();
  await expect(stage.getByText(/В очереди больше ничего нет/)).toBeVisible();
});

test("drag-and-drop rejects random text/prose files and imports dropped WAV audio into Свои песни", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });

  const dispatchFileDrop = async (name: string, mime: string, bytes: number[]) => {
    await page.evaluate(
      ({ fileName, mimeType, data }) => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(data)], fileName, { type: mimeType }));
        window.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: dt }));
        window.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
      },
      { fileName: name, mimeType: mime, data: bytes },
    );
  };

  const stationCount = () =>
    page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("local-radio");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const count = await new Promise<number>((resolve, reject) => {
        const tx = db.transaction("stations", "readonly");
        const req = tx.objectStore("stations").count();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return count;
    });

  const initialStations = await stationCount();

  // 1. Random .txt file with a URL must be rejected without creating stations
  const txtBytes = Array.from(Buffer.from("Some random notes with link https://random.invalid/stream.mp3 inside.\n", "utf8"));
  await dispatchFileDrop("notes.txt", "text/plain", txtBytes);
  await expect(page.getByText(/Поддерживаются аудиофайлы/)).toBeVisible();
  expect(await stationCount()).toBe(initialStations);

  // 2. Fake .m3u containing prose + URL without #EXTM3U must be rejected by strict parseM3U
  const fakeM3uBytes = Array.from(Buffer.from("hello this is not a playlist\nhttps://random.invalid/stream.mp3\n", "utf8"));
  await dispatchFileDrop("fake.m3u", "audio/x-mpegurl", fakeM3uBytes);
  await expect(page.getByText("Не нашли ни одной станции в файле")).toBeVisible();
  expect(await stationCount()).toBe(initialStations);

  // 3. Valid dropped WAV audio file must be imported into «Свои песни»
  const wavBytes = Array.from(makeSilentWav(1));
  await dispatchFileDrop("dropped-song.wav", "audio/wav", wavBytes);
  await expect(page.getByText(/Создан плейлист «Свои песни»/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /^Открыть: Создан плейлист «Свои песни»/ }).click();
  await expect(page.getByRole("heading", { name: "Свои песни" })).toBeVisible();
  await expect(page.getByText("dropped-song")).toBeVisible();
});
