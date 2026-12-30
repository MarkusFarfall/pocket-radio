// Cloudflare Pages Function: GET /api/logo?d=<домен>
// Порт микро-прокси фавиконок (исходник — api/logo.ts под Vercel/Vite):
// сервис фавиконок Google на «нет иконки» отдаёт картинку-заглушку (глобус) или
// логотип платформы вместо станции — сверяем SHA-256 тела с набором заглушек
// и отдаём браузеру либо картинку (кеш 7 дней), либо честный 404.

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

// Вердикт по домену (живёт в пределах изолята воркера): false = заглушка.
const verdicts = new Map<string, boolean>();
const VERDICT_LIMIT = 500;
function rememberVerdict(domain: string, ok: boolean) {
  if (verdicts.size >= VERDICT_LIMIT) {
    const first = verdicts.keys().next().value;
    if (first !== undefined) verdicts.delete(first);
  }
  verdicts.set(domain, ok);
}

async function sha256(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const notFound = (cacheable = true): Response =>
  new Response(null, { status: 404, headers: { "Cache-Control": cacheable ? "public, max-age=86400" : "no-store" } });

export async function onRequest(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const domain = (url.searchParams.get("d") ?? "").trim().toLowerCase();
  if (!domain || domain.length > 100 || !DOMAIN_RE.test(domain)) return notFound();
  if (verdicts.get(domain) === false) return notFound();

  try {
    const upstream = await fetch(
      `https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${domain}&size=128`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8_000) },
    );
    if (!upstream.ok) {
      try { await upstream.body?.cancel(); } catch { /* ignore */ }
      if (upstream.status === 404) {
        rememberVerdict(domain, false);
        return notFound(true);
      }
      return notFound(false);
    }
    const type = (upstream.headers.get("content-type") ?? "image/png").toLowerCase();
    if (!type.startsWith("image/")) {
      try { await upstream.body?.cancel(); } catch { /* ignore */ }
      rememberVerdict(domain, false);
      return notFound(true);
    }
    const body = await upstream.arrayBuffer();
    if (body.byteLength < 24 || body.byteLength > 200_000) {
      rememberVerdict(domain, false);
      return notFound(true);
    }
    if (PLACEHOLDER_SHA.has(await sha256(body))) {
      rememberVerdict(domain, false);
      return notFound(true);
    }
    rememberVerdict(domain, true);
    return new Response(body, {
      status: 200,
      headers: { "Content-Type": type, "Cache-Control": "public, max-age=604800" },
    });
  } catch {
    return notFound(false);
  }
}
