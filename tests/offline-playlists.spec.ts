import { Buffer } from "node:buffer";
import { deflateSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { openDiscoverSection } from "./discover";

const BASE = "http://127.0.0.1:4175";

async function openAsGuest(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
  await page.goto(BASE);
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
}

function wav(seconds = 3, frequency = 440, sampleRate = 8_000): Buffer {
  const samples = seconds * sampleRate;
  const bytes = samples * 2;
  const out = Buffer.alloc(44 + bytes);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + bytes, 4);
  out.write("WAVE", 8);
  out.write("fmt ", 12);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(bytes, 40);
  for (let i = 0; i < samples; i++) {
    out.writeInt16LE(Math.round(Math.sin((i * 2 * Math.PI * frequency) / sampleRate) * 3_500), 44 + i * 2);
  }
  return out;
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const name = Buffer.from(type);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([size, name, data, check]);
}

function png(): Buffer {
  const width = 64;
  const height = 64;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const pixels = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 4);
    pixels[row] = 0; // PNG filter: none
    for (let x = 0; x < width; x++) {
      const pos = row + 1 + x * 4;
      pixels[pos] = 40;
      pixels[pos + 1] = 130;
      pixels[pos + 2] = 210;
      pixels[pos + 3] = 255;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(pixels)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

interface FixtureTrack {
  file: string;
  title: string;
  seconds: number;
  frequency: number;
}

async function mockArchive(page: Page, id: string, title: string, tracks: FixtureTrack[]) {
  const image = png();
  await page.route("https://archive.org/advancedsearch.php**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({ response: { docs: [{ identifier: id, title, creator: "Fixture ensemble", year: 1962, downloads: 20 }] } }),
    })
  );
  await page.route(`https://archive.org/metadata/${id}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({
        metadata: { title, creator: "Fixture ensemble" },
        files: [
          ...tracks.map((track, i) => ({
            name: track.file,
            format: "VBR MP3",
            title: track.title,
            track: String(i + 1),
            length: `00:${String(track.seconds).padStart(2, "0")}`,
            size: String(wav(track.seconds, track.frequency).length),
          })),
          { name: "cover.jpg", format: "JPEG", size: "25000" },
        ],
      }),
    })
  );
  await page.route(`https://archive.org/services/img/${id}`, (route) =>
    route.fulfill({ status: 200, contentType: "image/png", headers: { "Access-Control-Allow-Origin": "*" }, body: image })
  );
  await page.route(`https://archive.org/download/${id}/**`, (route) => {
    const filename = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1) ?? "");
    if (filename === "cover.jpg") {
      return route.fulfill({ status: 200, contentType: "image/png", headers: { "Access-Control-Allow-Origin": "*" }, body: image });
    }
    const track = tracks.find((item) => item.file === filename);
    if (!track) return route.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" }, body: "Not found" });
    const body = wav(track.seconds, track.frequency);
    return route.fulfill({
      status: 200,
      contentType: "audio/wav",
      headers: { "Access-Control-Allow-Origin": "*", "Content-Length": String(body.length) },
      body,
    });
  });
}

async function openFixtureAlbum(page: Page) {
  await page.getByRole("button", { name: "Найти", exact: true }).click();
  await openDiscoverSection(page, "collections");
  await page.getByRole("button", { name: "Джаз 20–50-х" }).click();
  await page.getByRole("button", { name: /Fixture jazz album/ }).waitFor({ state: "visible", timeout: 30_000 });
  await page.getByRole("button", { name: /Fixture jazz album/ }).click();
  await expect(page.getByRole("button", { name: "Выбрать треки", exact: true })).toBeVisible();
}

async function deleteCurrentPlaylist(page: Page) {
  // кнопка «Действия» в деталях плейлиста постоянно анимируется — обычный клик «не стабильна»
  await page.getByRole("button", { name: "Действия", exact: true }).dispatchEvent("click");
  await page.getByRole("button", { name: "Удалить плейлист", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Удалить", exact: true }).click();
}

async function selectAllAndDownload(page: Page) {
  // «Скачать офлайн» открывает пикер «В плейлист» — после добавления скачивание стартует само;
  // имя нового плейлиста уже подставлено из альбома, жмём «Создать».
  await page.getByRole("button", { name: "Скачать офлайн" }).click();
  const picker = page.locator('[role="dialog"]').last();
  await picker.getByRole("button", { name: "Новый плейлист" }).click();
  await expect(picker.getByLabel("Название нового плейлиста")).not.toBeFocused();
  await picker.getByRole("button", { name: "Создать", exact: true }).click();
}

async function offlineState(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("local-radio");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(["offline", "settings"], "readonly");
    const offline = await new Promise<{ stationId: string; size: number }[]>((resolve, reject) => {
      const request = tx.objectStore("offline").getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const settings = await new Promise<{ key: string; value: unknown }[]>((resolve, reject) => {
      const request = tx.objectStore("settings").getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const cache = await caches.open("radio-audio-v1");
    const prefix = `${location.origin}/__pocket_radio_audio__/local-radio/`;
    const keys = (await cache.keys()).map((key) => key.url).filter((url) => url.startsWith(prefix));
    db.close();
    return { offline, playlists: settings.filter((row) => row.key.startsWith("pl:")), keys };
  });
}

test("repairs CP1251 mojibake in Archive track titles before playback", async ({ page }) => {
  const firstTitle = "Романс - Первая любовь";
  const secondTitle = "Романс - Вторая любовь";
  await mockArchive(page, "mojibake-track-fixture", "Fixture jazz album", [
    { file: "01 - first.mp3", title: "Ðîìàíñ - Ïåðâàÿ ëþáîâü", seconds: 20, frequency: 440 },
    { file: "02 - second.mp3", title: "Ðîìàíñ - Âòîðàÿ ëþáîâü", seconds: 20, frequency: 660 },
  ]);
  await openAsGuest(page);
  await openFixtureAlbum(page);
  await expect(page.getByRole("button", { name: `Включить «${firstTitle}»` })).toBeVisible();

  await page.getByRole("button", { name: `Включить «${firstTitle}»` }).click();
  // запуск трека поднимает мини-плеер — сцену открываем вручную; в песочнице клик по острову
  // съедает бесконечный spin-аниматор (stability), поэтому шлём click напрямую
  await page.getByRole("button", { name: "Открыть плеер" }).dispatchEvent("click");
  await expect(page.getByRole("heading", { name: firstTitle })).toBeVisible();
  await expect(page.getByRole("dialog").last().getByRole("button", { name: new RegExp(secondTitle) }).first()).toBeVisible();
});

test("repairs a plain Latin-1 CP1251 title in an offline playlist and its restored player", async ({ page }) => {
  const title = "Наутилус Помпилиус";
  await openAsGuest(page);
  await page.evaluate(async (rawTitle) => {
    const { db } = await import("/src/lib/db.ts");
    await db.settings.bulkPut([
      {
        key: "pl:legacy-title-fixture",
        value: {
          id: "legacy-title-fixture",
          name: "Legacy Archive songs",
          desc: "",
          items: [{ id: "legacy-title-track", title: rawTitle, url: "https://archive.org/download/legacy-title-fixture/track.mp3", kind: "vod", genre: "Музыка", addedAt: 1 }],
          createdAt: 1,
          updatedAt: 1,
        },
      },
      { key: "lastStationId", value: "pli:legacy-title-track" },
      { key: "lastQueue", value: ["pli:legacy-title-track"] },
      { key: "lastSourcePlaylistId", value: "legacy-title-fixture" },
    ]);
  }, "Íàóòèëóñ Ïîìïèëèóñ");

  await page.reload();
  await expect(page.getByRole("button", { name: /Открыть плеер/ })).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: /Открыть плеер/ }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: "Свернуть плеер" }).click();

  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();
  const legacyPlaylist = page.getByRole("button", { name: 'Открыть плейлист Legacy Archive songs' });
  await expect(legacyPlaylist).toBeVisible();
  await legacyPlaylist.click();
  await expect(page.getByRole("button", { name: `Включить «${title}»` })).toBeVisible();
});

test("archive audio thumbnails never become default covers in the player or playlist", async ({ page }) => {
  const thumbnail = "https://archive.org/services/img/waveform-cover-fixture";
  const waveformCover = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 64 64"><rect width="64" height="64" fill="#000"/><path fill="#f4dfd5" d="M0 28L2 22 4 30 6 17 8 26 10 20 12 29 14 15 16 24 18 18 20 28 22 20 24 30 26 18 28 27 30 16 32 25 34 19 36 29 38 18 40 27 42 15 44 25 46 19 48 28 50 17 52 26 54 18 56 30 58 19 60 27 62 16 64 26 64 39 62 48 60 38 58 46 56 40 54 50 52 39 50 47 48 38 46 49 44 40 42 47 40 38 38 49 36 39 34 48 32 38 30 50 28 40 26 48 24 39 22 48 20 38 18 50 16 39 14 48 12 38 10 49 8 39 6 48 4 38 2 46 0 38Z"/></svg>')}`;
  await openAsGuest(page);
  const waveformDetected = await page.evaluate(async (src) => {
    const { isGeneratedWaveformCover } = await import("/src/lib/artwork.ts");
    const image = new Image();
    image.src = src;
    await image.decode();
    return isGeneratedWaveformCover(image);
  }, waveformCover);
  expect(waveformDetected).toBe(true);
  await page.evaluate(async ({ logo, legacyLogo }) => {
    const { db } = await import("/src/lib/db.ts");
    await db.settings.bulkPut([
      {
        key: "pl:waveform-cover-fixture",
        value: {
          id: "waveform-cover-fixture",
          name: "Waveform cover fixture",
          desc: "",
          cover: logo,
          items: [
            { id: "waveform-current", title: "Track without real art", url: "https://archive.org/download/waveform-cover-fixture/current.mp3", kind: "vod", genre: "Музыка", logo, addedAt: 1 },
            { id: "waveform-next", title: "Next track", url: "https://archive.org/download/waveform-cover-fixture/next.mp3", kind: "vod", genre: "Музыка", logo: legacyLogo, addedAt: 2 },
          ],
          createdAt: 1,
          updatedAt: 1,
        },
      },
      { key: "lastStationId", value: "pli:waveform-current" },
      { key: "lastQueue", value: ["pli:waveform-current", "pli:waveform-next"] },
      { key: "lastSourcePlaylistId", value: "waveform-cover-fixture" },
    ]);
  }, { logo: waveformCover, legacyLogo: thumbnail });

  await page.reload();
  await expect(page.getByRole("button", { name: /Открыть плеер/ })).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: /Открыть плеер/ }).click();
  await expect(page.getByRole("heading", { name: "Track without real art" })).toBeVisible();
  await expect(page.locator(".player-art-wrap .art img")).toHaveCount(0);
  await expect(page.locator(".player-more .art img")).toHaveCount(0);
  await page.getByRole("button", { name: "Свернуть плеер" }).click();

  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();
  const playlist = page.getByRole("button", { name: "Открыть плейлист Waveform cover fixture" });
  await expect(playlist).toBeVisible();
  await expect(playlist.locator(".art img")).toHaveCount(0);
});

test("FullPlayer lists the unsaved album tracks in its queue", async ({ page }) => {
  await mockArchive(page, "unsaved-return-fixture", "Fixture jazz album", [
    { file: "01 - unsaved.mp3", title: "Unsaved Track", seconds: 20, frequency: 440 },
    { file: "02 - next.mp3", title: "Next Track", seconds: 20, frequency: 660 },
  ]);
  await openAsGuest(page);
  await openFixtureAlbum(page);

  // строки альбома стартуют только мини-плеер (Stage не открывается сам); island-анимация
  // съедает обычный клик, поэтому шлём click напрямую
  await page.getByRole("button", { name: 'Включить «Unsaved Track»' }).click();
  await page.getByRole("button", { name: "Открыть плеер" }).dispatchEvent("click");

  await expect(page.getByRole("heading", { name: "Unsaved Track" })).toBeVisible();
  await page.locator(".stage").getByRole("button", { name: "Далее" }).click({ force: true });
  // в очереди — оба трека альбома: текущий (шапка + h1 + строка очереди) и следующий
  await expect(page.locator(".stage").getByText("Unsaved Track", { exact: true })).toHaveCount(3);
  await expect(page.locator(".stage ul").getByText("Unsaved Track", { exact: true })).toBeVisible();
  await expect(page.locator(".stage").getByText("Next Track", { exact: true })).toBeVisible();
});

test("offline playlist tracks retry a transient first-play failure before skipping", async ({ page, context }) => {
  await page.addInitScript(() => {
    const w = window as Window & { __transientBlobPlayFailures?: number };
    w.__transientBlobPlayFailures = 0;
    let rejectFirstBlobPlay = true;
    const nativePlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (rejectFirstBlobPlay && this.src.startsWith("blob:")) {
        rejectFirstBlobPlay = false;
        w.__transientBlobPlayFailures = (w.__transientBlobPlayFailures ?? 0) + 1;
        return Promise.reject(new DOMException("transient offline playback failure", "NotSupportedError"));
      }
      return nativePlay.call(this);
    };
  });
  await openAsGuest(page);
  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();
  await page.locator("main").getByRole("button", { name: "Создать плейлист" }).click();
  await page.getByLabel("Название").fill("Retry Mix");
  await page.getByRole("dialog").getByRole("button", { name: "Создать", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Retry Mix" })).toBeVisible();
  await page.getByTestId("playlist-local-upload").setInputFiles([
    { name: "01 - Alpha.wav", mimeType: "audio/wav", buffer: wav(20, 440) },
    { name: "02 - Beta.wav", mimeType: "audio/wav", buffer: wav(20, 660) },
  ]);
  await expect(page.getByText("Alpha", { exact: true })).toBeVisible({ timeout: 12_000 });
  await expect(page.getByText("Beta", { exact: true })).toBeVisible({ timeout: 12_000 });

  await context.setOffline(true);
  await page.getByRole("main").getByRole("button", { name: "Слушать", exact: true }).click();
  await expect(page.getByRole("button", { name: "Открыть плеер" })).toBeVisible();
  await page.getByRole("button", { name: "Открыть плеер" }).click();
  await expect(page.getByRole("heading", { name: "Alpha" })).toBeVisible();
  await expect.poll(async () => page.evaluate(() => (window as Window & { __transientBlobPlayFailures?: number }).__transientBlobPlayFailures)).toBe(1);
  await expect(page.getByRole("button", { name: "Пауза" }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Beta" })).toHaveCount(0);
});

test("offline playlists exhaust retries before skipping a permanently unavailable track", async ({ page, context }) => {
  await page.addInitScript(() => {
    const w = window as Window & { __persistentAlphaPlayFailures?: number };
    w.__persistentAlphaPlayFailures = 0;
    const nativePlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = async function () {
      if (this.src.startsWith("blob:")) {
        const blob = await fetch(this.src).then((response) => response.blob());
        if (blob.size === 44 + 20 * 8_000 * 2) {
          w.__persistentAlphaPlayFailures = (w.__persistentAlphaPlayFailures ?? 0) + 1;
          throw new DOMException("persistent offline playback failure", "NotSupportedError");
        }
      }
      return nativePlay.call(this);
    };
  });
  await openAsGuest(page);
  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();
  await page.locator("main").getByRole("button", { name: "Создать плейлист" }).click();
  await page.getByLabel("Название").fill("Unavailable Mix");
  await page.getByRole("dialog").getByRole("button", { name: "Создать", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Unavailable Mix" })).toBeVisible();
  await page.getByTestId("playlist-local-upload").setInputFiles([
    { name: "01 - Alpha.wav", mimeType: "audio/wav", buffer: wav(20, 440) },
    { name: "02 - Beta.wav", mimeType: "audio/wav", buffer: wav(21, 660) },
  ]);
  await expect(page.getByText("Alpha", { exact: true })).toBeVisible({ timeout: 12_000 });
  await expect(page.getByText("Beta", { exact: true })).toBeVisible({ timeout: 12_000 });

  await context.setOffline(true);
  await page.getByRole("main").getByRole("button", { name: "Слушать", exact: true }).click();
  await expect(page.getByRole("button", { name: "Открыть плеер" })).toBeVisible();
  await page.getByRole("button", { name: "Открыть плеер" }).click();
  await expect(page.getByRole("heading", { name: "Alpha" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Beta" })).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => page.evaluate(() => (window as Window & { __persistentAlphaPlayFailures?: number }).__persistentAlphaPlayFailures)).toBe(3);
  await expect(page.getByRole("button", { name: "Пауза" }).first()).toBeVisible();
});

test("downloaded collection tracks play from cache offline and advance in queue", async ({ page, context }) => {
  await mockArchive(page, "offline-fixture", "Fixture jazz album", [
    { file: "01 - track-one.mp3", title: "Track One", seconds: 3, frequency: 440 },
    { file: "02 - track-two.mp3", title: "Track Two", seconds: 8, frequency: 660 },
  ]);
  const mediaRequests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname === "archive.org" && url.pathname.endsWith(".mp3")) mediaRequests.push(url.pathname);
  });

  await openAsGuest(page);
  await openFixtureAlbum(page);
  await selectAllAndDownload(page);
  await expect(page.getByText(/Готово: скачано 2/)).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await offlineState(page)).offline.filter((row) => row.stationId.startsWith("pli:")).length).toBe(2);
  expect((await offlineState(page)).keys).toHaveLength(2);
  await expect.poll(async () => {
    const row = (await offlineState(page)).playlists.map((item) => item.value as { name?: string; cover?: string }).find((item) => item.name === "Fixture jazz album");
    return row?.cover?.startsWith("data:image/jpeg;base64,") ?? false;
  }).toBe(true);

  // пикер закрылся, но лист релиза остался — ждём размонтирования пикера и закрываем крестиком
  await expect(page.locator('[role="dialog"]')).toHaveCount(1, { timeout: 10_000 });
  const releaseSheet = page.locator('[role="dialog"]').last();
  await releaseSheet.getByRole("button", { name: "Закрыть" }).click({ force: true });
  await expect(releaseSheet).not.toBeAttached({ timeout: 10_000 });
  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();
  const sections = page.getByRole("group", { name: "Раздел плейлистов" });
  await sections.getByRole("button", { name: /Музыка офлайн/ }).click();
  const search = page.getByPlaceholder("Найти в офлайн-музыке…");
  await expect(search).toBeVisible();
  await expect(search).not.toBeFocused();
  await expect(page.getByRole("button", { name: /Удалить из кэша/ })).toHaveCount(2);
  await search.fill("Track Two");
  await expect(page.getByRole("button", { name: /Удалить из кэша/ })).toHaveCount(1);
  await sections.getByRole("button", { name: /Плейлисты/ }).click();
  const albumCard = page.getByRole("button", { name: "Открыть плейлист Fixture jazz album" });
  await expect(albumCard.locator("img")).toHaveCount(1);
  await expect(albumCard.locator("img")).toHaveAttribute("src", /^data:image\/jpeg/);
  await albumCard.click();
  await context.setOffline(true);
  mediaRequests.length = 0;
  await page.getByRole("main").getByRole("button", { name: "Слушать", exact: true }).click();
  await page.getByRole("button", { name: "Открыть плеер" }).click();
  // индикатор офлайн-источника в плеере — строка «N трека · … всё офлайн · … КБ»
  await expect(page.getByText(/всё офлайн/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Track One" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Track Two" })).toBeVisible({ timeout: 8_000 });
  expect(mediaRequests, "offline playback should use the cached Blob, not request the Archive URL").toEqual([]);
});

test("stale download metadata is repaired and deleting a playlist frees its unused audio", async ({ page }) => {
  await mockArchive(page, "cleanup-fixture", "Fixture jazz album", [
    { file: "01 - track-one.mp3", title: "Track One", seconds: 2, frequency: 440 },
    { file: "02 - track-two.mp3", title: "Track Two", seconds: 2, frequency: 660 },
  ]);
  await openAsGuest(page);
  await openFixtureAlbum(page);
  await selectAllAndDownload(page);
  await expect(page.getByText(/Готово: скачано 2/)).toBeVisible({ timeout: 15_000 });
  // Тот же трек можно переиспользовать: общий offline blob должен жить, пока есть хотя бы одна ссылка.
  await page.getByRole("button", { name: "Добавить альбом", exact: true }).click();
  const picker = page.getByRole("dialog").last();
  await picker.getByRole("button", { name: "Новый плейлист" }).click();
  await expect(picker.getByLabel("Название нового плейлиста")).not.toBeFocused();
  await picker.getByPlaceholder("Например, «Дорога» или «Хиты шансона»").fill("Second use");
  await picker.getByRole("button", { name: "Создать", exact: true }).click();
  await expect(page.getByText(/Создан плейлист «Second use»/)).toBeVisible();
  // пикер «В плейлист» закрывается сам после «Создать»; лист релиза закрываем крестиком
  await expect(page.locator('[role="dialog"]')).toHaveCount(1, { timeout: 10_000 });
  const releaseSheet = page.locator('[role="dialog"]').last();
  await releaseSheet.getByRole("button", { name: "Закрыть" }).click({ force: true });
  await expect(releaseSheet).not.toBeAttached({ timeout: 10_000 });

  const before = await offlineState(page);
  expect(before.offline.filter((row) => row.stationId.startsWith("pli:")).length).toBe(2);
  expect(before.playlists).toHaveLength(2);

  const missingId = before.offline.find((row) => row.stationId.startsWith("pli:"))!.stationId;
  await page.evaluate(async (stationId) => {
    const cache = await caches.open("radio-audio-v1");
    await cache.delete(`${location.origin}/__pocket_radio_audio__/local-radio/${encodeURIComponent(stationId)}`);
  }, missingId);
  await page.reload();
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await offlineState(page)).offline.filter((row) => row.stationId.startsWith("pli:")).length).toBe(1);

  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();
  await page.getByRole("button", { name: "Открыть плейлист Fixture jazz album" }).click();
  await expect(page.getByText(/офлайн 1\/2/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Скачать офлайн", exact: true })).toBeEnabled();

  await page.getByRole("button", { name: "Действия", exact: true }).click();
  await page.getByRole("button", { name: "Удалить загрузки", exact: true }).click();
  // общие с «Second use» треки защищены: removeOffline не удаляет их → «Скачанных файлов нет»
  await expect(page.getByText("Скачанных файлов нет", { exact: true })).toBeVisible();
  await expect.poll(async () => (await offlineState(page)).offline.filter((row) => row.stationId.startsWith("pli:")).length).toBe(1);

  await deleteCurrentPlaylist(page);
  await expect.poll(async () => (await offlineState(page)).offline.filter((row) => row.stationId.startsWith("pli:")).length, { timeout: 13_000, intervals: [250, 500, 1_000] }).toBe(1);
  expect((await offlineState(page)).keys.filter((url) => url.includes("pli%3A"))).toHaveLength(1);
  // после удаления деталей список может остаться на подвкладке «Музыка офлайн» — вернёмся на «Плейлисты»
  await page.locator("main").getByRole("button", { name: /Плейлисты \(/ }).dispatchEvent("click");
  const secondCard = page.getByRole("button", { name: "Открыть плейлист Second use" });
  await expect(secondCard).toBeVisible();
  // карточки перерисовываются с анимацией — обычный клик «не стабильна»
  await secondCard.dispatchEvent("click");
  await expect(page.getByText(/офлайн 1\/2/)).toBeVisible();

  await deleteCurrentPlaylist(page);
  await expect.poll(async () => (await offlineState(page)).offline.filter((row) => row.stationId.startsWith("pli:")).length, { timeout: 13_000, intervals: [250, 500, 1_000] }).toBe(0);
  expect((await offlineState(page)).keys.filter((url) => url.includes("pli%3A"))).toHaveLength(0);
});

test("uploaded covers persist in the playlist and local songs remain playable offline in edited order", async ({ page, context }) => {
  await openAsGuest(page);
  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();
  await page.locator("main").getByRole("button", { name: "Создать плейлист" }).click();
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: png() });
  await expect(page.locator('[role="dialog"] .art img[src^="data:image/jpeg"]').first()).toBeVisible();
  await page.getByLabel("Название").fill("Weekend Mix");
  await page.getByRole("dialog").getByRole("button", { name: "Создать", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Weekend Mix" })).toBeVisible();
  await expect.poll(async () => (await offlineState(page)).playlists.some((row) => String((row.value as { name?: string; cover?: string }).name) === "Weekend Mix")).toBe(true);

  await page.reload();
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();
  await expect(page.locator('main .art img[src^="data:image/jpeg"]')).toBeVisible();
  await page.getByRole("button", { name: "Открыть плейлист Weekend Mix" }).click();

  await page.getByTestId("playlist-local-upload").setInputFiles([
    { name: "01 - Alpha.wav", mimeType: "audio/wav", buffer: wav(7, 440) },
    { name: "02 - Beta.wav", mimeType: "audio/wav", buffer: wav(7, 660) },
  ]);
  await expect(page.getByText("Alpha", { exact: true })).toBeVisible({ timeout: 12_000 });
  await expect(page.getByText("Beta", { exact: true })).toBeVisible({ timeout: 12_000 });

  await page.getByRole("button", { name: "Действия", exact: true }).click();
  await page.getByRole("button", { name: "Изменить порядок треков" }).click();
  await page.locator("main ul li").filter({ hasText: "Alpha" }).getByRole("button", { name: "Ниже" }).click();
  await expect.poll(async () => (await page.locator("main ul li").allTextContents()).map((text) => text.replace(/\s+/g, " ").trim())[0]).toContain("Beta");

  await context.setOffline(true);
  await page.getByRole("main").getByRole("button", { name: "Слушать", exact: true }).click();
  await page.getByRole("button", { name: "Открыть плеер" }).click();
  // индикатор офлайн-источника в плеере — строка «N трека · … всё офлайн · … КБ»
  await expect(page.getByText(/всё офлайн/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Beta" })).toBeVisible();
});

test("offline music playlists persist one main cover from the first track", async ({ page }) => {
  await openAsGuest(page);
  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();
  const first = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#c23450"/></svg>')}`;
  const second = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#2459c2"/></svg>')}`;
  await page.evaluate(async ({ firstCover, secondCover }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("local-radio");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("settings", "readwrite");
      tx.objectStore("settings").put({
        key: "pl:cover-selection-fixture",
        value: {
          id: "cover-selection-fixture",
          name: "Cover selection fixture",
          desc: "",
          items: [
            { id: "cover-track-first", title: "First cover", url: "https://example.invalid/first.mp3", kind: "vod", genre: "Музыка", logo: firstCover, addedAt: 1 },
            { id: "cover-track-second", title: "Second cover", url: "https://example.invalid/second.mp3", kind: "vod", genre: "Музыка", logo: secondCover, addedAt: 2 },
          ],
          createdAt: 1,
          updatedAt: 1,
        },
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, { firstCover: first, secondCover: second });
  await page.reload();
  await expect(page.getByRole("button", { name: /Быстрый старт/ }).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();

  const card = page.getByRole("button", { name: "Открыть плейлист Cover selection fixture" });
  await expect(card).toBeVisible();
  // Cover рисует и размытый фон .art-bg, и основную обложку
  await expect(card.locator("img:not(.art-bg)")).toHaveCount(1);
  await expect(card.locator("img:not(.art-bg)")).toHaveAttribute("src", first);
  await expect.poll(async () => {
    const state = await offlineState(page);
    const row = state.playlists.find((item) => item.key === "pl:cover-selection-fixture");
    return (row?.value as { cover?: string } | undefined)?.cover === first;
  }).toBe(true);
});

test("adding offline music to an empty playlist saves its first track cover", async ({ page }) => {
  await mockArchive(page, "playlist-cover-fixture", "Fixture jazz album", [
    { file: "01 - track-one.mp3", title: "Track One", seconds: 2, frequency: 440 },
  ]);
  await openAsGuest(page);
  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();
  await page.locator("main").getByRole("button", { name: "Создать плейлист" }).click();
  await page.getByLabel("Название").fill("Empty to album");
  await page.getByRole("dialog").getByRole("button", { name: "Создать", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Empty to album" })).toBeVisible();

  // после создания пустого плейлиста мы в его деталях: hero-«Слушать» disabled — идём в раздел через нижнее меню
  await page.getByRole("navigation", { name: "Разделы" }).getByRole("button", { name: "Найти" }).click();
  await openDiscoverSection(page, "collections");
  await page.getByRole("button", { name: "Джаз 20–50-х" }).click();
  await page.getByRole("button", { name: /Fixture jazz album/ }).waitFor({ state: "visible", timeout: 30_000 });
  await page.getByRole("button", { name: /Fixture jazz album/ }).click();
  await expect(page.getByRole("button", { name: "Выбрать треки", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Добавить альбом", exact: true }).click();
  const picker = page.getByRole("dialog").last();
  await picker.getByRole("button", { name: /Empty to album/ }).click();
  await expect(page.getByText(/«Empty to album» добавлено: 1/)).toBeVisible();
  await expect.poll(async () => {
    const row = (await offlineState(page)).playlists.map((item) => item.value as { name?: string; cover?: string }).find((item) => item.name === "Empty to album");
    return row?.cover?.startsWith("data:image/jpeg;base64,") ?? false;
  }).toBe(true);

  // лист релиза остался открытым: ждём размонтирования пикера и закрываем крестиком
  await expect(page.locator('[role="dialog"]')).toHaveCount(1, { timeout: 10_000 });
  const releaseSheet = page.locator('[role="dialog"]').last();
  await releaseSheet.getByRole("button", { name: "Закрыть" }).click({ force: true });
  await expect(releaseSheet).not.toBeAttached({ timeout: 10_000 });

  // приложение осталось в деталях «Empty to album» (автопереход при создании пустого плейлиста)
  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Empty to album" })).toBeVisible();
  // назад к списку — кнопка «Плейлисты» со стрелкой в шапке деталей
  await page.locator("main .btn-back").click();
  const card = page.getByRole("button", { name: "Открыть плейлист Empty to album" });
  await expect(card.locator("img:not(.art-bg)")).toHaveCount(1);
  await expect(card.locator("img:not(.art-bg)")).toHaveAttribute("src", /^data:image\/jpeg/);
});

test("local and online search modes remain distinct and usable", async ({ page }) => {
  await page.route("**/api/radio-browser/**", async (route) => {
    const url = new URL(route.request().url());
    let data: unknown[] = [];
    if (url.pathname.endsWith("/search")) {
      data = [{ stationuuid: "00000000-0000-0000-0000-000000000123", name: "Fixture Jazz Radio", url: "https://example.invalid/radio.mp3", url_resolved: "https://example.invalid/radio.mp3", favicon: "", tags: "jazz,fixture", country: "Germany", countrycode: "DE", state: "Hesse", language: "english", votes: 45, codec: "MP3", bitrate: 128, hls: 0, clickcount: 200 }];
    } else if (url.pathname.includes("/tags")) data = [{ name: "jazz", stationcount: 200 }];
    else if (url.pathname.includes("/countries")) data = [{ name: "Germany", iso_3166_1: "DE", stationcount: 100 }];
    else if (url.pathname.includes("/languages")) data = [{ name: "english", iso_639: "en", stationcount: 100 }];
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(data) });
  });
  await page.route("https://somafm.com/channels.json", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify({ channels: [{ id: "fixture", title: "Fixture Jazz Channel", description: "Test channel", genre: "jazz|ambient", image: "", largeimage: "", listeners: "123", playlists: [{ url: "https://somafm.com/fixture.pls", format: "mp3", quality: "high" }] }] }) })
  );
  await page.route("**/api/radio-garden/search**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ hits: { hits: [{ _source: { code: "DE", page: { url: "/listen/fixture123", type: "channel", title: "Fixture Garden Jazz", subtitle: "Frankfurt" } } }] } }) })
  );
  await page.route("https://itunes.apple.com/**", async (route) => {
    const url = new URL(route.request().url());
    let results: unknown[] = [];
    if (url.searchParams.get("entity") === "podcastEpisode") {
      results = [{ wrapperType: "podcastEpisode", trackId: 222, trackName: "Fixture episode", episodeUrl: "https://example.invalid/episode.mp3", releaseDate: "2025-03-01T00:00:00Z", trackTimeMillis: 90_000, description: "An example episode", collectionName: "Fixture Podcast" }];
    } else if (url.pathname.endsWith("/search")) {
      results = [{ wrapperType: "track", collectionId: 111, collectionName: "Fixture Podcast", artistName: "Fixture creator", artworkUrl600: "", primaryGenreName: "Technology", trackCount: 3 }];
    }
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify({ results }) });
  });
  await page.route("https://raw.githubusercontent.com/AlonDrilich/radio-playlists/main/index.json", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify({ playlists: [{ type: "country", id: "DE", name: "Germany", stations: 12, url: "https://raw.githubusercontent.com/test/fixture.m3u" }] }) })
  );
  await page.route("https://raw.githubusercontent.com/test/fixture.m3u", (route) =>
    route.fulfill({ status: 200, contentType: "text/plain", headers: { "Access-Control-Allow-Origin": "*" }, body: "#EXTM3U\n#EXTINF:-1,Fixture M3U Station\nhttps://stream.example.invalid/test.mp3\n" })
  );

  await openAsGuest(page);
  await page.getByRole("button", { name: /Быстрый старт/ }).first().click();
  // «Быстрый старт» ставит стартовый набор без диалога (старый экран удалён)
  await page.waitForTimeout(700);
  await expect(page.locator('header button[aria-label="Поиск"]')).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator("header").getByRole("button", { name: /Поиск станций, жанров/ })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Быстрый поиск" })).toHaveCount(0);
  await page.keyboard.press("/");
  await expect(page.getByRole("dialog", { name: "Быстрый поиск" })).toHaveCount(0);

  await page.getByRole("button", { name: "Каталог", exact: true }).click();
  await page.locator('[data-tab-panel="catalog"] input[data-search]').fill("SomaFM");
  await expect(page.locator('[data-tab-panel="catalog"]').getByText("SomaFM · Groove Salad", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Плейлисты" })).toBeVisible();

  await page.getByRole("button", { name: "Найти", exact: true }).click();
  await openDiscoverSection(page, "search");
  const discoverSearch = page.locator('main input[data-search]');
  await discoverSearch.fill("jazz");
  await expect(page.getByText("Fixture Jazz Radio")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "SomaFM" }).click();
  await expect(page.getByText("Fixture Jazz Channel")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: "Radio Garden" }).click();
  await discoverSearch.fill("jazz");
  await expect(page.getByText("Fixture Garden Jazz")).toBeVisible({ timeout: 10_000 });

  await openDiscoverSection(page, "podcasts");
  const podcastSearch = page.locator('main input[data-search]');
  await podcastSearch.fill("fixture");
  await expect(page.getByText("Fixture Podcast").first()).toBeVisible({ timeout: 10_000 });
  // Segmented — role="group" + aria-pressed кнопки (не radiogroup)
  await page.getByRole("group", { name: "Что искать" }).getByRole("button", { name: "Серии" }).click();
  await expect(page.getByText("Fixture episode")).toBeVisible({ timeout: 10_000 });

  await openDiscoverSection(page, "playlists");
  await page.locator('main input[data-search]').fill("Германия");
  // каталог M3U рендерится div-строками (.row-hover), а не кнопками
  await page.locator("main .card .row-hover", { hasText: "Германия" }).first().getByRole("button", { name: "Открыть" }).click();
  // каталог открывается модалкой «Каталог M3U»: строки станций — кнопки «Слушать {название}»
  await expect(page.getByText("Fixture M3U Station")).toBeVisible({ timeout: 10_000 });

  await page.getByRole("button", { name: "Слушать Fixture M3U Station" }).click();
  // воспроизведение из каталога M3U: мини-плеер появляется, «Вернуться к плейлисту» не утечёт
  // в контекст, где его не существует; каталог остаётся открытым поверх
  await expect(page.getByRole("button", { name: "Открыть плеер" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Вернуться к плейлисту" })).toHaveCount(0);

  // бегущая строка мини-плеера делает кнопку «не стабильна» — шлём click напрямую
  await page.getByRole("button", { name: "Открыть плеер", exact: true }).dispatchEvent("click");
  await expect(page.getByRole("button", { name: "Вернуться к плейлисту" })).toHaveCount(0);
});

test("one offline track is accessible before storage and the playlist editor waits for input", async ({ page }) => {
  await openAsGuest(page);
  await page.getByRole("button", { name: "Плейлисты", exact: true }).click();
  await page.locator("main").getByRole("button", { name: "Создать плейлист" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeFocused();
  const name = dialog.getByLabel("Название");
  await name.click();
  await expect(name).toBeFocused();
  await name.fill("Длинное название плейлиста для проверки узкого экрана");
  await dialog.getByRole("button", { name: "Создать", exact: true }).click();
  await page.getByTestId("playlist-local-upload").setInputFiles([
    { name: "01 - Alpha.wav", mimeType: "audio/wav", buffer: wav(8, 440) },
  ]);
  await page.getByRole("button", { name: /В памяти: 1/ }).click();
  const track = page.locator("main").getByRole("button", { name: /Alpha/ }).first();
  await expect(track).toBeInViewport();
  const storage = page.locator("details").filter({ hasText: "Распределение памяти" });
  await expect(storage).not.toHaveAttribute("open");
  await storage.locator("summary").click();
  await expect(storage.getByText("Распределение памяти")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 680 });
  await expect(track).toBeVisible();
  expect(await page.locator("main").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});
