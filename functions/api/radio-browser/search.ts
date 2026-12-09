// Cloudflare Pages Function: GET /api/radio-browser/search
// Same-origin прокси поиска станций Radio Browser (порт api/radio-browser/search.ts).

const UPSTREAMS = ["https://all.api.radio-browser.info", "https://de1.api.radio-browser.info", "https://nl1.api.radio-browser.info", "https://de2.api.radio-browser.info"];
const ALLOWED_QUERY = new Set(["name", "tag", "countrycode", "language", "codec", "bitrateMin", "order", "reverse", "limit", "offset", "hidebroken", "is_https"]);

function fail(status: number, error: string, cache: string = "no-store"): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": cache } });
}

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;
  if (request.method !== "GET") return fail(405, "Метод не поддерживается");

  const query = new URL(request.url).searchParams;
  if ([...query].length > 16) return fail(400, "Слишком много параметров запроса");
  const seen = new Set<string>();
  for (const [key, value] of query) {
    if (!ALLOWED_QUERY.has(key) || seen.has(key)) return fail(400, "Параметр запроса не поддерживается");
    if (value.length > 200) return fail(400, "Слишком длинное значение параметра");
    if (key === "limit" && (!/^\d+$/.test(value) || Number(value) > 1_000)) return fail(400, "Некорректное значение limit");
    if (key === "offset" && (!/^\d+$/.test(value) || Number(value) > 1_000_000)) return fail(400, "Некорректное значение offset");
    seen.add(key);
  }

  for (const upstream of UPSTREAMS) {
    try {
      const url = new URL("json/stations/search", `${upstream}/`);
      url.search = query.toString();
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "PocketRadio/1.0 (radio discovery)" },
        signal: AbortSignal.timeout(2_200),
      });
      if (!response.ok) continue;
      const payload: unknown = await response.json();
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120" },
      });
    } catch {
      // Пробуем следующее зеркало.
    }
  }
  return fail(502, "Каталог Radio Browser временно недоступен. Попробуйте ещё раз позже.");
}
