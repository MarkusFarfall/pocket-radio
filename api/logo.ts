import type { IncomingMessage, ServerResponse } from "node:http";

// Keep this serverless function self-contained; Vercel bundles `api/` separately from the Vite client.
//
// Микро-прокси фавиконок: GET /api/logo?d=<домен>
// Сервис фавиконок Google (t2.gstatic.com/faviconV2) на «нет иконки» отвечает не честным 404,
// а картинкой: HTTP 404 с PNG-телом (глобус-заглушка) или 200 с логотипом платформы вместо
// станции. Прокси скачивает ответ, сверяет SHA-256 с набором известных заглушек и отдаёт
// браузеру либо настоящую картинку (кеш 7 дней), либо честный 404 — Cover тогда рисует
// генеративную букву-плитку, как до появления доменного фолбэка.

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;

/** SHA-256 известных заглушек: глобус «нет иконки» + логотипы стрим-платформ. */
const PLACEHOLDER_SHA = new Set([
  "59bfe9bc385ad69f50793ce4a53397316d7a875a7148a63c16df9b674c6cda64", // глобус gstatic «нет иконки»
  "26d6dcff3e45f5b54760a0cbbf2aa6e8f39e38831133e6b90b003d89af26e64f", // логотип Revma
  "8a2d39e898e2a1c004cfaca423a3327a557fd52c5538ae56fbb8e185696cd204", // логотип Laut.fm
  "cb5ddbd2a25ecf182b6fb16a560d30abe4d2658e38697935be8ab6f5a101cd89", // логотип RadioTVOnline
  "1d4e66bc1e0c594590570f8676e3f8a5a90aabc748e4a9a95e904aec9c15232b", // логотип FMPlay
]);

// Вердикт по домену: false = заглушка (не дёргаем gstatic повторно). LRU ~500 доменов.
const verdicts = new Map<string, boolean>();
const VERDICT_LIMIT = 500;

function remember(domain: string, ok: boolean) {
  verdicts.delete(domain);
  if (verdicts.size >= VERDICT_LIMIT) {
    const oldest = verdicts.keys().next().value;
    if (oldest !== undefined) verdicts.delete(oldest);
  }
  verdicts.set(domain, ok);
}

async function sha256(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { "Cache-Control": "public, max-age=86400" });
  res.end();
}

export default async function logoHandler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const u = new URL(req.url ?? "/", "http://localhost");
  const domain = (u.searchParams.get("d") ?? "").trim().toLowerCase();
  if (!domain || domain.length > 100 || !DOMAIN_RE.test(domain)) return notFound(res);
  if (verdicts.get(domain) === false) return notFound(res);

  try {
    const upstream = await fetch(
      `https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${domain}&size=128`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) },
    );
    const type = (upstream.headers.get("content-type") ?? "").toLowerCase();
    const declared = Number(upstream.headers.get("content-length")) || 0;
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => undefined);
      if (upstream.status === 404) remember(domain, false);
      return notFound(res);
    }
    if (!type.startsWith("image/") || !upstream.body || declared > 200_000) {
      await upstream.body?.cancel().catch(() => undefined);
      return notFound(res);
    }
    const reader = upstream.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > 200_000) {
          await reader.cancel().catch(() => undefined);
          return notFound(res);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    if (total < 24) return notFound(res);
    const buf = Buffer.concat(chunks, total);
    const body = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    if (PLACEHOLDER_SHA.has(await sha256(body))) {
      remember(domain, false);
      return notFound(res);
    }
    remember(domain, true);
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "public, max-age=604800" });
    res.end(buf);
  } catch {
    // сеть моргнула — Cover покажет букву-плитку, в следующий раз попробует снова
    notFound(res);
  }
}
