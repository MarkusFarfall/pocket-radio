// Cloudflare Pages Function: GET /api/radio-browser/byuuid
// Same-origin прокси метаданных станций по stationuuid (порт api/radio-browser/byuuid.ts, аудит №38).

const UPSTREAMS = ["https://all.api.radio-browser.info", "https://de1.api.radio-browser.info", "https://nl1.api.radio-browser.info", "https://de2.api.radio-browser.info"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_UUIDS = 150;

function fail(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;
  if (request.method !== "GET") return fail(405, "Метод не поддерживается");

  const query = new URL(request.url).searchParams;
  if ([...query].length > 4) return fail(400, "Слишком много параметров запроса");
  const raw = query.get("uuids") ?? "";
  if (raw.length > 6000) return fail(400, "Слишком длинный список uuid");
  const uuids = raw.split(",").filter(Boolean);
  if (!uuids.length) return fail(400, "Укажите параметр uuids");
  if (uuids.length > MAX_UUIDS) return fail(400, `Не более ${MAX_UUIDS} uuid за запрос`);
  if (uuids.some((u) => !UUID_RE.test(u))) return fail(400, "Некорректный stationuuid");

  for (const upstream of UPSTREAMS) {
    try {
      const url = new URL("json/stations/byuuid", `${upstream}/`);
      url.searchParams.set("uuids", uuids.join(","));
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "PocketRadio/1.0 (radio discovery)" },
        signal: AbortSignal.timeout(3_000),
      });
      if (!response.ok) continue;
      const payload: unknown = await response.json();
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, s-maxage=300, stale-while-revalidate=1800" },
      });
    } catch {
      // Пробуем следующее зеркало.
    }
  }
  return fail(502, "Каталог Radio Browser временно недоступен. Попробуйте ещё раз позже.");
}
