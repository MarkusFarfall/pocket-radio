// Cloudflare Pages Function: GET /api/archive-file
// Порт bounded-прокси CUE-текста и байтовых диапазонов CD-аудио с Internet Archive
// (исходник — api/archive-file.ts под Vercel/Node).

const CDDA_SECTOR_BYTES = 2_352;
const MAX_RANGE_BYTES = 144 * 1024 * 1024;
const MAX_CUE_BYTES = 512 * 1024;

function json(body: unknown, status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

function safeFilePath(value: string): string | null {
  if (!value || value.length > 1_024 || value.startsWith("/") || value.includes("\\") || /[\u0000-\u001f]/.test(value)) return null;
  const parts = value.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return null;
  return value;
}

function byteRange(value: string | null): { start: number; end: number } | null {
  const match = value?.match(/^bytes=(\d+)-(\d+)$/i);
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const length = end - start + 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || length > MAX_RANGE_BYTES) return null;
  if (start % CDDA_SECTOR_BYTES !== 0 || (end + 1) % CDDA_SECTOR_BYTES !== 0) return null;
  return { start, end };
}

/** Читает поток целиком с жёстким потолком размера. */
async function readBounded(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    loaded += value.byteLength;
    if (loaded > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;
  if (request.method !== "GET") {
    return json({ error: "Метод не поддерживается" }, 405, { Allow: "GET" });
  }

  const params = new URL(request.url).searchParams;
  const mode = (params.get("mode") ?? "").trim();
  const identifier = (params.get("identifier") ?? "").trim();
  const file = safeFilePath((params.get("file") ?? "").trim());
  if (!/^[a-z0-9][a-z0-9._-]{0,255}$/i.test(identifier)) {
    return json({ error: "Некорректный адрес файла Internet Archive" }, 400);
  }

  // cover: превью релиза services/img/{id} — same-origin (без CORS-ошибок Cover, чистый canvas)
  if (mode === "cover") {
    try {
      const upstream = await fetch(`https://archive.org/services/img/${encodeURIComponent(identifier)}`, {
        headers: { Accept: "image/*" },
        redirect: "follow",
      });
      const type = upstream.headers.get("content-type") ?? "";
      if (!upstream.ok || !type.startsWith("image/")) {
        await upstream.body?.cancel().catch(() => undefined);
        return json({ error: "Обложка релиза недоступна" }, 502);
      }
      const buf = await upstream.arrayBuffer();
      if (!buf.byteLength || buf.byteLength > 2_000_000) return json({ error: "Обложка недоступна" }, 502);
      return new Response(buf, {
        status: 200,
        headers: { "Content-Type": type, "Cache-Control": "public, max-age=604800" },
      });
    } catch {
      return json({ error: "Обложка недоступна" }, 502);
    }
  }

  // zipdir: Range-чтение тела ZIP (клиент парсит центральный каталог), zipfile: стриминг члена ZIP
  if (mode === "zipdir" || mode === "zipfile") {
    if (!file) return json({ error: "Некорректный адрес файла Internet Archive" }, 400);
    const upstreamUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${file.split("/").map(encodeURIComponent).join("/")}`;
    const headers: Record<string, string> = { Accept: "application/octet-stream" };
    const range = request.headers.get("range");
    if (range && /^bytes=/i.test(range)) headers.Range = range;
    try {
      const upstream = await fetch(upstreamUrl, { headers, redirect: "follow" });
      if (!upstream.ok && upstream.status !== 206) {
        await upstream.body?.cancel().catch(() => undefined);
        return json({ error: `Internet Archive ответил ${upstream.status}` }, 502);
      }
      if (mode === "zipdir") {
        const buf = await upstream.arrayBuffer();
        if (!buf.byteLength || buf.byteLength > 1_048_576) return json({ error: "ZIP слишком большой" }, 502);
        const out = new Headers({ "Cache-Control": "no-store" });
        for (const h of ["Content-Range", "Accept-Ranges", "Content-Type"]) { const v = upstream.headers.get(h); if (v) out.set(h, v); }
        return new Response(buf, { status: upstream.status, headers: out });
      }
      const out = new Headers({ "Cache-Control": "public, max-age=86400" });
      for (const h of ["Content-Range", "Accept-Ranges", "Content-Length", "Content-Type"]) { const v = upstream.headers.get(h); if (v) out.set(h, v); }
      if (!out.get("Content-Type")) out.set("Content-Type", "application/octet-stream");
      return new Response(upstream.body, { status: upstream.status, headers: out });
    } catch {
      return json({ error: "ZIP-источник недоступен" }, 502);
    }
  }

  if (!file) {
    return json({ error: "Некорректный адрес файла Internet Archive" }, 400);
  }
  const isCue = mode === "cue" && /\.cue$/i.test(file);
  const isCdda = mode === "cdda" && /\.(?:bin|img|raw|iso)$/i.test(file);
  if (!isCue && !isCdda) return json({ error: "Поддерживаются только CUE-файлы и образы CD-аудио" }, 400);

  const range = isCdda ? byteRange(request.headers.get("range")) : null;
  if (isCdda && !range) return json({ error: "Нужен один выровненный по CD-секторам диапазон" }, 416);
  if (isCue && request.headers.get("range")) return json({ error: "Для CUE-файла диапазон не нужен" }, 400);

  const path = file.split("/").map((part) => encodeURIComponent(part)).join("/");
  const upstreamUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${path}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);

  try {
    const headers = new Headers({ Accept: isCue ? "text/plain, application/octet-stream;q=0.9" : "application/octet-stream" });
    if (range) headers.set("Range", `bytes=${range.start}-${range.end}`);
    const upstream = await fetch(upstreamUrl, { headers, signal: controller.signal });

    if (isCue) {
      const declaredLength = Number(upstream.headers.get("content-length")) || 0;
      if (declaredLength > MAX_CUE_BYTES) {
        await upstream.body?.cancel().catch(() => undefined);
        return json({ error: "CUE-файл слишком большой" }, 413);
      }
      if (!upstream.ok) return json({ error: `Internet Archive ответил ${upstream.status}` }, 502);
      if (!upstream.body) return json({ error: "CUE-файл пуст" }, 502);
      const bytes = await readBounded(upstream.body, MAX_CUE_BYTES);
      if (bytes === null) return json({ error: "CUE-файл слишком большой" }, 413);
      const text = new TextDecoder().decode(bytes);
      return new Response(text, {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, max-age=300" },
      });
    }

    if (upstream.status !== 206 || !upstream.body) {
      await upstream.body?.cancel().catch(() => undefined);
      return json({ error: "Internet Archive не вернул запрошенный диапазон" }, 502);
    }
    const contentRange = upstream.headers.get("content-range") ?? "";
    const declaredRange = contentRange.match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/i);
    const contentLength = Number(upstream.headers.get("content-length")) || 0;
    const expectedLength = range!.end - range!.start + 1;
    if (!declaredRange || Number(declaredRange[1]) !== range!.start || Number(declaredRange[2]) !== range!.end || (contentLength && contentLength !== expectedLength)) {
      await upstream.body.cancel().catch(() => undefined);
      return json({ error: "Internet Archive вернул неверный диапазон" }, 502);
    }

    // Workers отдают Response-тело стримом нативно — без ручного backpressure.
    return new Response(upstream.body, {
      status: 206,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Range": contentRange,
        "Content-Length": String(expectedLength),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    if (controller.signal.aborted) {
      return json({ error: "Internet Archive превысил время ожидания" }, 504);
    }
    return json({ error: "Не удалось прочитать файл Internet Archive" }, 502);
  } finally {
    clearTimeout(timeout);
  }
}
