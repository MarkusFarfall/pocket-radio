import type { IncomingMessage, ServerResponse } from "node:http";
import { findFlacFrameAndHeader, findMp3FrameOffset, parse7zArchiveHeader, stripZstdRawBlocks } from "./_sevenZip.js";

// Keep this serverless function self-contained; Vercel bundles `api/` separately from the Vite client.
const CDDA_SECTOR_BYTES = 2_352;
const MAX_RANGE_BYTES = 144 * 1024 * 1024;

interface VercelRequest extends IncomingMessage {
  query?: {
    mode?: string | string[];
    identifier?: string | string[];
    file?: string | string[];
    start?: string | string[];
    end?: string | string[];
    len?: string | string[];
    sync?: string | string[];
    ext?: string | string[];
  };
}

interface VercelResponse extends ServerResponse {
  status(code: number): VercelResponse;
  json(body: unknown): VercelResponse;
}

const MAX_CUE_BYTES = 512 * 1024;

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
}

function safeFilePath(value: string): string | null {
  if (!value || value.length > 1_024 || value.startsWith("/") || value.includes("\\") || /[\u0000-\u001f]/.test(value)) return null;
  const parts = value.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return null;
  return value;
}

function byteRange(value: string | undefined): { start: number; end: number } | null {
  const match = value?.match(/^bytes=(\d+)-(\d+)$/i);
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const length = end - start + 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || length > MAX_RANGE_BYTES) return null;
  if (start % CDDA_SECTOR_BYTES !== 0 || (end + 1) % CDDA_SECTOR_BYTES !== 0) return null;
  return { start, end };
}

/** Same-origin, bounded proxy for CUE text and byte ranges from Internet Archive items. */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Метод не поддерживается" });
  }

  const mode = first(req.query?.mode);
  const identifier = first(req.query?.identifier);
  const file = safeFilePath(first(req.query?.file));
  if (!/^[a-z0-9][a-z0-9._-]{0,255}$/i.test(identifier)) {
    return res.status(400).json({ error: "Некорректный адрес файла Internet Archive" });
  }

  const readLimitedBytes = async (upstream: Response, maxBytes: number): Promise<Buffer | null> => {
    const declared = Number(upstream.headers.get("content-length")) || 0;
    if (declared > maxBytes || !upstream.body) {
      await upstream.body?.cancel().catch(() => undefined);
      return null;
    }
    const reader = upstream.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return total > 0 ? Buffer.concat(chunks, total) : null;
  };

  // cover: превью релиза services/img/{id} — same-origin, чтобы Cover не ловил CORS
  // (crossOrigin-запрос к archive.org падает и шумит консоль) и canvas оставался чистым.
  if (mode === "cover") {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    const abortOnClose = () => { if (!res.writableEnded) controller.abort(); };
    res.once("close", abortOnClose);
    try {
      const upstream = await fetch(`https://archive.org/services/img/${encodeURIComponent(identifier)}`, {
        headers: { Accept: "image/*" },
        signal: controller.signal,
        redirect: "follow",
      });
      const type = upstream.headers.get("content-type") ?? "";
      if (!upstream.ok || !type.startsWith("image/")) {
        await upstream.body?.cancel().catch(() => undefined);
        return res.status(502).json({ error: "Обложка релиза недоступна" });
      }
      const buf = await readLimitedBytes(upstream, 2_000_000);
      if (!buf) return res.status(502).json({ error: "Обложка недоступна" });
      res.setHeader("Content-Type", type);
      res.setHeader("Cache-Control", "public, max-age=604800");
      res.status(200);
      return res.end(buf);
    } catch {
      return res.status(502).json({ error: "Обложка недоступна" });
    } finally {
      res.off("close", abortOnClose);
      clearTimeout(timeout);
    }
  }

  // zipdir: Range-чтение тела ZIP (наш клиент парсит центральный каталог сам) —
  // буферизуем, объём ограничен; zipfile: стриминг члена ZIP (Archive сам распаковывает).
  if (mode === "zipdir" || mode === "zipfile") {
    if (!file) return res.status(400).json({ error: "Некорректный адрес файла Internet Archive" });
    const upstreamUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${file.split("/").map(encodeURIComponent).join("/")}`;
    const ctl = new AbortController();
    const timeout = setTimeout(() => ctl.abort(), mode === "zipdir" ? 30_000 : 90_000);
    const abortOnClose = () => { if (!res.writableEnded) ctl.abort(); };
    res.once("close", abortOnClose);
    try {
      const headers: Record<string, string> = { Accept: "application/octet-stream" };
      if (typeof req.headers.range === "string" && /^bytes=/i.test(req.headers.range)) headers.Range = req.headers.range;
      const upstream = await fetch(upstreamUrl, { headers, signal: ctl.signal, redirect: "follow" });
      if (!upstream.ok && upstream.status !== 206) {
        await upstream.body?.cancel().catch(() => undefined);
        return res.status(502).json({ error: `Internet Archive ответил ${upstream.status}` });
      }
      if (mode === "zipdir") {
        const buf = await readLimitedBytes(upstream, 1_048_576);
        if (!buf) return res.status(502).json({ error: "ZIP слишком большой" });
        res.status(upstream.status);
        const pass = ["Content-Range", "Accept-Ranges", "Content-Type"];
        for (const h of pass) { const v = upstream.headers.get(h); if (v) res.setHeader(h, v); }
        return res.end(buf);
      }
      // zipfile: поток (член архива может быть целым треком на десятки мегабайт)
      if (!upstream.body) return res.status(502).json({ error: "Пустой ответ Internet Archive" });
      res.status(upstream.status);
      const pass = ["Content-Range", "Accept-Ranges", "Content-Length", "Content-Type"];
      for (const h of pass) { const v = upstream.headers.get(h); if (v) res.setHeader(h, v); }
      if (!res.getHeader("Content-Type")) res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Cache-Control", "public, max-age=86400");
      const { Readable } = await import("node:stream");
      await new Promise<void>((resolve) => {
        const pipe = Readable.fromWeb(upstream.body as import("node:stream/web").ReadableStream);
        const onPipeClose = () => {
          try { pipe.destroy(); } catch { /* ignore */ }
          resolve();
        };
        pipe.on("error", () => {
          res.off("close", onPipeClose);
          if (!res.writableEnded) res.end();
          resolve();
        });
        pipe.on("end", () => {
          res.off("close", onPipeClose);
          resolve();
        });
        res.once("close", onPipeClose);
        pipe.pipe(res);
      });
      return;
    } catch {
      if (!res.headersSent) return res.status(502).json({ error: "ZIP-источник недоступен" });
      return res.end();
    } finally {
      res.off("close", abortOnClose);
      clearTimeout(timeout);
    }
  }

  // archivedir: безопасное чтение оглавления RAR/TAR/7z/ZIP через view_archive.php
  // с серверной проверкой первых 64 байт аудиочлена (Archive умеет стримить RAR/TAR
  // и часть 7z, но на тяжёлых solid .7z возвращает 0 байт или HTML-заглушку).
  if (mode === "archivedir") {
    if (!file || !/\.(?:zip|rar|7z|tar|tar\.gz|tgz)$/i.test(file)) {
      return res.status(400).json({ error: "Неподдерживаемый формат архива" });
    }
    const ctl = new AbortController();
    const timeout = setTimeout(() => ctl.abort(), 35_000);
    const abortOnClose = () => { if (!res.writableEnded) ctl.abort(); };
    res.once("close", abortOnClose);

    const decodeEntities = (raw: string): string =>
      raw
        .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => {
          const code = Number.parseInt(h, 16);
          return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
        })
        .replace(/&#(\d+);/g, (_, d: string) => {
          const code = Number.parseInt(d, 10);
          return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
        })
        .replace(/&quot;/g, '"')
        .replace(/&apos;|&#39;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");

    const encodePath = (p: string) => p.split("/").map(encodeURIComponent).join("/");
    const AUDIO_RE = /\.(?:mp3|mp2|flac|ogg|oga|opus|m4a|mp4|aac|wav|wv)$/i;
    const LISTABLE_RE = /\.(?:mp3|mp2|flac|ogg|oga|opus|m4a|mp4|aac|wav|wv|cue)$/i;

    try {
      const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, {
        headers: { Accept: "application/json" },
        signal: ctl.signal,
        redirect: "follow",
      });
      if (!metaRes.ok) {
        await metaRes.body?.cancel().catch(() => undefined);
        return res.status(502).json({ error: `Internet Archive metadata: ${metaRes.status}` });
      }
      const metaBuf = await readLimitedBytes(metaRes, 4_000_000);
      if (!metaBuf) return res.status(502).json({ error: "Слишком большой ответ metadata" });
      const meta = JSON.parse(metaBuf.toString("utf8")) as {
        server?: string;
        dir?: string;
        files?: { name?: string; size?: string }[];
      };
      const server = typeof meta.server === "string" ? meta.server.trim() : "";
      const dir = typeof meta.dir === "string" ? meta.dir.trim() : "";
      if (!/^[a-z0-9.-]+\.archive\.org$/i.test(server) || !/^\/[a-z0-9._/-]+$/i.test(dir) || dir.includes("..")) {
        return res.status(502).json({ error: "Не удалось определить узел Internet Archive" });
      }
      const metaFile = Array.isArray(meta.files) ? meta.files.find((f) => f.name === file) : undefined;
      const archiveSize = metaFile?.size ? Number(metaFile.size) || undefined : undefined;

      const archiveParam = `${dir.replace(/\/+$/, "")}/${file}`;
      const vaUrl = `https://${server}/view_archive.php?archive=${encodeURIComponent(archiveParam)}`;
      const vaRes = await fetch(vaUrl, {
        headers: { Accept: "text/html" },
        signal: ctl.signal,
        redirect: "follow",
      });
      if (!vaRes.ok) {
        await vaRes.body?.cancel().catch(() => undefined);
        return res.status(502).json({ error: `view_archive ответил ${vaRes.status}` });
      }
      const vaBuf = await readLimitedBytes(vaRes, 4_000_000);
      if (!vaBuf) return res.status(502).json({ error: "Оглавление архива слишком большое или пустое" });
      const html = vaBuf.toString("utf8");

      const rowRe = /<tr[^>]*>[\s\S]*?<a[^>]+href="(?:https?:)?\/\/archive\.org\/download\/[^"]+"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<td[^>]*id=["']size["'][^>]*>(\d*)/gi;
      const parsed: { name: string; size: number }[] = [];
      let m: RegExpExecArray | null;
      while ((m = rowRe.exec(html)) !== null) {
        const name = decodeEntities(m[1].replace(/<[^>]+>/g, "")).trim();
        if (!name || !LISTABLE_RE.test(name)) continue;
        if (/(?:^|\/)__MACOSX(?:\/|$)/i.test(name) || /(?:^|\/)\._/.test(name)) continue;
        const safe = safeFilePath(name);
        if (!safe) continue;
        parsed.push({ name: safe, size: m[2] ? Number(m[2]) || 0 : 0 });
      }

      const totalMembers = parsed.length;
      const members = parsed.slice(0, 1200);
      const firstAudio = members.find((item) => AUDIO_RE.test(item.name));

      let playable = false;
      let probeStatus: "ok" | "empty" | "html" | "error" | "no-audio" = firstAudio ? "error" : "no-audio";
      if (firstAudio) {
        const probeCtl = new AbortController();
        const probeTimer = setTimeout(() => probeCtl.abort(), 12_000);
        const onOuterAbort = () => probeCtl.abort();
        ctl.signal.addEventListener("abort", onOuterAbort, { once: true });
        try {
          const probeUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodePath(file)}/${encodePath(firstAudio.name)}`;
          const pRes = await fetch(probeUrl, {
            headers: { Range: "bytes=0-63", Accept: "application/octet-stream, audio/*" },
            signal: probeCtl.signal,
            redirect: "follow",
          });
          const pCt = (pRes.headers.get("content-type") ?? "").toLowerCase();
          if (!pRes.ok && pRes.status !== 206) {
            await pRes.body?.cancel().catch(() => undefined);
            probeStatus = "error";
          } else if (pCt.includes("text/html")) {
            await pRes.body?.cancel().catch(() => undefined);
            probeStatus = "html";
          } else if (!pRes.body) {
            probeStatus = "empty";
          } else {
            const reader = pRes.body.getReader();
            let headBytes: Uint8Array = new Uint8Array(0);
            try {
              const { done, value } = await reader.read();
              if (!done && value && value.byteLength > 0) {
                headBytes = value.subarray(0, Math.min(64, value.byteLength));
              }
            } finally {
              await reader.cancel().catch(() => undefined);
              reader.releaseLock();
            }
            if (headBytes.byteLength === 0) {
              probeStatus = "empty";
            } else {
              const prefix = Buffer.from(headBytes).toString("utf8").trimStart().toLowerCase();
              if (prefix.startsWith("<!doctype") || prefix.startsWith("<html")) {
                probeStatus = "html";
              } else {
                playable = true;
                probeStatus = "ok";
              }
            }
          }
        } catch {
          probeStatus = "error";
        } finally {
          ctl.signal.removeEventListener("abort", onOuterAbort);
          clearTimeout(probeTimer);
        }
      }

      res.setHeader("Cache-Control", playable ? "public, max-age=3600, s-maxage=86400" : "public, max-age=600, s-maxage=3600");
      return res.status(200).json({ playable, probeStatus, archiveSize, totalMembers, members });
    } catch {
      return res.status(502).json({ error: "Не удалось прочитать оглавление архива" });
    } finally {
      res.off("close", abortOnClose);
      clearTimeout(timeout);
    }
  }

  // 7zindex / 7zcopy / 7zraw: прямой потоковый доступ к .7z (Copy и ZSTD RAW_BLOCK)
  // без скачивания всего архива и без поддержки zstd на стороне Archive.org.
  if (mode === "7zindex" || mode === "7zcopy" || mode === "7zraw") {
    if (!file || !/\.7z$/i.test(file)) {
      return res.status(400).json({ error: "Ожидается файл .7z" });
    }
    const encodePath = (p: string) => p.split("/").map(encodeURIComponent).join("/");
    const archiveUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodePath(file)}`;
    const ctl = new AbortController();
    const timeout = setTimeout(() => ctl.abort(), 30_000);
    const abortOnClose = () => { if (!res.writableEnded) ctl.abort(); };
    res.once("close", abortOnClose);

    const fetchRange = async (start: number, end: number): Promise<Buffer> => {
      const r = await fetch(archiveUrl, {
        headers: { Range: `bytes=${start}-${end}`, Accept: "application/octet-stream" },
        signal: ctl.signal,
        redirect: "follow",
      });
      if (!r.ok && r.status !== 206) {
        await r.body?.cancel().catch(() => undefined);
        throw new Error(`Archive range ${r.status}`);
      }
      const len = end - start + 1;
      const buf = await readLimitedBytes(r, Math.max(len + 1024, 2_500_000));
      if (!buf) throw new Error("Пустой диапазон");
      return buf;
    };

    try {
      if (mode === "7zindex") {
        // Размер файла берём через 1-байтовый Range-запрос — быстрее и надёжнее, чем полный /metadata
        const probe = await fetch(archiveUrl, {
          headers: { Range: "bytes=0-0", Accept: "application/octet-stream" },
          signal: ctl.signal,
          redirect: "follow",
        });
        await probe.body?.cancel().catch(() => undefined);
        const cr = probe.headers.get("content-range") ?? "";
        const m = cr.match(/\/(\d+)$/);
        const archiveSize = m ? Number(m[1]) : Number(probe.headers.get("content-length")) || 0;
        if (!archiveSize || !Number.isSafeInteger(archiveSize)) {
          return res.status(502).json({ error: "Не удалось определить размер .7z" });
        }
        const index = await parse7zArchiveHeader(async (s, e) => new Uint8Array(await fetchRange(s, e)), archiveSize);
        const streamableFiles = index.files.filter((f) => f.streamable);
        res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=86400");
        return res.status(200).json({
          archiveSize: index.archiveSize,
          codec: index.codec,
          streamable: index.streamable,
          files: streamableFiles.slice(0, 400),
          totalFiles: index.files.length,
        });
      }

      const start = Number(first(req.query?.start));
      const end = Number(first(req.query?.end));
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 32 || end <= start) {
        return res.status(400).json({ error: "Некорректный диапазон 7z" });
      }
      const ext = first(req.query?.ext).toLowerCase();
      const mimeByExt: Record<string, string> = {
        flac: "audio/flac",
        mp3: "audio/mpeg",
        mp2: "audio/mpeg",
        ogg: "audio/ogg",
        oga: "audio/ogg",
        opus: "audio/ogg",
        m4a: "audio/mp4",
        mp4: "audio/mp4",
        aac: "audio/aac",
        wav: "audio/wav",
      };

      if (mode === "7zcopy") {
        // Несжатый 7z (Copy / -mx=0): точный HTTP 206 Range с полной перемоткой в нативном <audio>
        const fileSize = end - start + 1;
        let reqStart = 0;
        let reqEnd = Math.min(fileSize - 1, 2_097_151);
        const rangeHdr = typeof req.headers.range === "string" ? req.headers.range : "";
        const rm = rangeHdr.match(/^bytes=(\d+)-(\d*)$/i);
        if (rm) {
          reqStart = Number(rm[1]);
          const wantedEnd = rm[2] ? Number(rm[2]) : reqStart + 2_097_151;
          reqEnd = Math.min(fileSize - 1, wantedEnd, reqStart + 4_194_303);
        }
        if (!Number.isSafeInteger(reqStart) || reqStart < 0 || reqStart >= fileSize || reqEnd < reqStart) {
          res.setHeader("Content-Range", `bytes */${fileSize}`);
          return res.status(416).end();
        }
        const chunk = await fetchRange(start + reqStart, start + reqEnd);
        res.status(206);
        res.setHeader("Content-Type", mimeByExt[ext] ?? "application/octet-stream");
        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader("Content-Range", `bytes ${reqStart}-${reqStart + chunk.length - 1}/${fileSize}`);
        res.setHeader("Content-Length", String(chunk.length));
        res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=86400");
        return res.end(chunk);
      }

      // mode === "7zraw": один stateless-чанк RAW-блоков ZSTD (до 2 МБ)
      const lenParam = Number(first(req.query?.len)) || 1_400_000;
      const chunkLen = Math.min(2_097_152, Math.max(262_144, lenParam));
      const doSync = first(req.query?.sync) === "1";

      let curOffset = start;
      let hitComp = false;
      let rawOut: Buffer = Buffer.alloc(0);
      let nextOffset = start;
      let flacHeaderB64 = "";
      let flacMeta: { sampleRate: number; channels: number; bitsPerSample: number; blockSize: number } | null = null;

      const maxAttempts = doSync ? 4 : 1;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (curOffset >= end) break;
        const reqEnd = Math.min(end, curOffset + chunkLen - 1);
        const packed = await fetchRange(curOffset, reqEnd);
        const stripped = stripZstdRawBlocks(packed, doSync || attempt > 0);
        nextOffset = Math.min(end, curOffset + Math.max(stripped.consumed, 1));
        hitComp = stripped.hitComp;

        if (!stripped.raw.length) {
          if (!doSync) break;
          curOffset = nextOffset + 65_536;
          continue;
        }

        if (doSync && ext === "flac") {
          const flac = findFlacFrameAndHeader(stripped.raw);
          if (!flac) {
            curOffset = Math.min(end, curOffset + Math.max(stripped.consumed, 524_288));
            continue;
          }
          flacHeaderB64 = flac.header.toString("base64");
          flacMeta = {
            sampleRate: flac.sampleRate,
            channels: flac.channels,
            bitsPerSample: flac.bitsPerSample,
            blockSize: flac.blockSize,
          };
          rawOut = stripped.raw.subarray(flac.offset);
          break;
        }
        if (doSync && (ext === "mp3" || ext === "mp2")) {
          const mp3Off = findMp3FrameOffset(stripped.raw);
          if (mp3Off < 0) {
            curOffset = Math.min(end, curOffset + Math.max(stripped.consumed, 524_288));
            continue;
          }
          rawOut = stripped.raw.subarray(mp3Off);
          break;
        }
        rawOut = stripped.raw;
        break;
      }

      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("X-7z-Next-Offset", String(nextOffset));
      res.setHeader("X-7z-Hit-Comp", hitComp ? "1" : "0");
      res.setHeader("X-7z-End", nextOffset >= end ? "1" : "0");
      if (flacHeaderB64 && flacMeta) {
        res.setHeader("X-7z-Flac-Header", flacHeaderB64);
        res.setHeader("X-7z-Sample-Rate", String(flacMeta.sampleRate));
        res.setHeader("X-7z-Channels", String(flacMeta.channels));
        res.setHeader("X-7z-Bits", String(flacMeta.bitsPerSample));
        res.setHeader("X-7z-Block-Size", String(flacMeta.blockSize));
      }
      res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=86400");
      res.status(200);
      return res.end(rawOut);
    } catch (e) {
      return res.status(502).json({ error: (e as Error).message || "Не удалось прочитать поток .7z" });
    } finally {
      res.off("close", abortOnClose);
      clearTimeout(timeout);
    }
  }

  if (!file) {
    return res.status(400).json({ error: "Некорректный адрес файла Internet Archive" });
  }
  const isCue = mode === "cue" && /\.cue$/i.test(file);
  const isCdda = mode === "cdda" && /\.(?:bin|img|raw|iso)$/i.test(file);
  if (!isCue && !isCdda) return res.status(400).json({ error: "Поддерживаются только CUE-файлы и образы CD-аудио" });

  const range = isCdda ? byteRange(typeof req.headers.range === "string" ? req.headers.range : undefined) : null;
  if (isCdda && !range) return res.status(416).json({ error: "Нужен один выровненный по CD-секторам диапазон" });
  if (isCue && req.headers.range) return res.status(400).json({ error: "Для CUE-файла диапазон не нужен" });

  const path = file.split("/").map((part) => encodeURIComponent(part)).join("/");
  const upstreamUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${path}`;
  const controller = new AbortController();
  let timedOut = false;
  let clientClosed = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 60_000);
  const abortOnClose = () => {
    if (!res.writableEnded) {
      clientClosed = true;
      controller.abort();
    }
  };
  res.once("close", abortOnClose);

  try {
    const headers = new Headers({ Accept: isCue ? "text/plain, application/octet-stream;q=0.9" : "application/octet-stream" });
    if (range) headers.set("Range", `bytes=${range.start}-${range.end}`);
    const upstream = await fetch(upstreamUrl, { headers, signal: controller.signal });

    if (isCue) {
      const declaredLength = Number(upstream.headers.get("content-length")) || 0;
      if (declaredLength > MAX_CUE_BYTES) {
        await upstream.body?.cancel().catch(() => undefined);
        return res.status(413).json({ error: "CUE-файл слишком большой" });
      }
      if (!upstream.ok) return res.status(502).json({ error: `Internet Archive ответил ${upstream.status}` });
      if (!upstream.body) return res.status(502).json({ error: "CUE-файл пуст" });
      const reader = upstream.body.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        loaded += value.byteLength;
        if (loaded > MAX_CUE_BYTES) {
          await reader.cancel().catch(() => undefined);
          return res.status(413).json({ error: "CUE-файл слишком большой" });
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      const text = new TextDecoder().decode(bytes);
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "private, max-age=300");
      return res.status(200).end(text);
    }

    if (upstream.status !== 206 || !upstream.body) {
      await upstream.body?.cancel().catch(() => undefined);
      return res.status(502).json({ error: "Internet Archive не вернул запрошенный диапазон" });
    }
    const contentRange = upstream.headers.get("content-range") ?? "";
    const declaredRange = contentRange.match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/i);
    const contentLength = Number(upstream.headers.get("content-length")) || 0;
    const expectedLength = range!.end - range!.start + 1;
    if (!declaredRange || Number(declaredRange[1]) !== range!.start || Number(declaredRange[2]) !== range!.end || (contentLength && contentLength !== expectedLength)) {
      await upstream.body.cancel().catch(() => undefined);
      return res.status(502).json({ error: "Internet Archive вернул неверный диапазон" });
    }

    res.status(206);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Range", contentRange);
    res.setHeader("Content-Length", String(range!.end - range!.start + 1));
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "private, no-store");
    const reader = upstream.body.getReader();
    let streamed = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      streamed += value.byteLength;
      if (streamed > expectedLength) {
        await reader.cancel().catch(() => undefined);
        controller.abort();
        return res.end();
      }
      if (!res.write(Buffer.from(value))) {
        await new Promise<void>((resolve) => {
          const done = () => {
            res.off("drain", done);
            res.off("close", done);
            resolve();
          };
          res.once("drain", done);
          res.once("close", done);
        });
        if (clientClosed || res.writableEnded || res.destroyed) return;
      }
    }
    return res.end();
  } catch (error) {
    if (clientClosed || res.writableEnded || res.destroyed) return;
    if (res.headersSent) return res.end();
    if (timedOut || controller.signal.aborted || (error instanceof Error && error.name === "TimeoutError")) {
      return res.status(504).json({ error: "Internet Archive превысил время ожидания" });
    }
    return res.status(502).json({ error: "Не удалось прочитать файл Internet Archive" });
  } finally {
    clearTimeout(timeout);
    res.off("close", abortOnClose);
  }
}

export const config = { maxDuration: 60 };
