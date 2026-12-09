// Cloudflare Pages Function: GET /api/radio-browser/languages
const UPSTREAMS = ["https://all.api.radio-browser.info", "https://de1.api.radio-browser.info", "https://nl1.api.radio-browser.info", "https://de2.api.radio-browser.info"];
const ALLOWED_QUERY = new Set(["order", "reverse", "limit", "hidebroken"]);

function fail(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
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
    seen.add(key);
  }

  for (const upstream of UPSTREAMS) {
    try {
      const url = new URL("json/languages", `${upstream}/`);
      url.search = query.toString();
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "PocketRadio/1.0 (radio discovery)" },
        signal: AbortSignal.timeout(2_200),
      });
      if (!response.ok) continue;
      const payload: unknown = await response.json();
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600" },
      });
    } catch {
      // Пробуем следующее зеркало.
    }
  }
  return fail(502, "Каталог Radio Browser временно недоступен. Попробуйте ещё раз позже.");
}
