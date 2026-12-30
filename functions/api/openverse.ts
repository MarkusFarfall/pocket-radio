// Cloudflare Pages Function: GET /api/openverse
// Same-origin прокси Openverse (порт api/openverse.ts, аудит №18).

const UPSTREAM = "https://api.openverse.org/v1/audio/";
const ALLOWED_QUERY = new Set(["q", "creator", "category", "license_type", "filter_dead", "mature", "page_size", "page", "genre"]);
const MAX_PAGE = 200;
const MAX_PAGE_SIZE = 50;

function fail(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;
  if (request.method !== "GET") return fail(405, "Метод не поддерживается");

  const query = new URL(request.url).searchParams;
  if ([...query].length > 10) return fail(400, "Слишком много параметров запроса");
  for (const [key, value] of query) {
    if (!ALLOWED_QUERY.has(key)) return fail(400, "Параметр запроса не поддерживается");
    if (value.length > 200) return fail(400, "Слишком длинное значение параметра");
  }
  const page = Number(query.get("page") ?? 1);
  const pageSize = Number(query.get("page_size") ?? 20);
  if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE) return fail(400, "Некорректное значение page");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) return fail(400, "Некорректное значение page_size");

  try {
    const response = await fetch(`${UPSTREAM}?${query.toString()}`, {
      headers: { Accept: "application/json", "User-Agent": "PocketRadio/1.0 (open music discovery)" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      try { await response.body?.cancel(); } catch { /* ignore */ }
      const message =
        response.status === 429
          ? "Openverse временно ограничил частоту поиска. Подождите немного и повторите."
          : `Openverse ответил ${response.status}`;
      return fail(response.status, message);
    }
    const payload: unknown = await response.json();
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, s-maxage=120, stale-while-revalidate=600" },
    });
  } catch {
    return fail(502, "Openverse временно недоступен. Попробуйте ещё раз позже.");
  }
}
