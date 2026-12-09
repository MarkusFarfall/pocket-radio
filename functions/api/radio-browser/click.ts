// Cloudflare Pages Function: GET /api/radio-browser/click
const UPSTREAMS = ["https://all.api.radio-browser.info", "https://de1.api.radio-browser.info", "https://nl1.api.radio-browser.info", "https://de2.api.radio-browser.info"];

function fail(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;
  if (request.method !== "GET") return fail(405, "Метод не поддерживается");

  const query = new URL(request.url).searchParams;
  const ids = query.getAll("uuid");
  if (ids.length !== 1 || !/^[0-9a-f-]{20,}$/i.test(ids[0])) return fail(400, "Некорректный идентификатор станции");
  if ([...query.keys()].some((key) => key !== "uuid")) return fail(400, "Параметр запроса не поддерживается");

  for (const upstream of UPSTREAMS) {
    try {
      const url = new URL(`json/url/${ids[0]}`, `${upstream}/`);
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "PocketRadio/1.0 (radio discovery)" },
        signal: AbortSignal.timeout(2_200),
      });
      if (!response.ok) continue;
      const payload: unknown = await response.json();
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      });
    } catch {
      // Пробуем следующее зеркало.
    }
  }
  return fail(502, "Каталог Radio Browser временно недоступен. Попробуйте ещё раз позже.");
}
