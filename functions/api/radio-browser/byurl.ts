// Cloudflare Pages Function: GET /api/radio-browser/byurl
// Same-origin прокси поиска станции по адресу потока (порт api/radio-browser/byurl.ts, аудит №56).

const UPSTREAMS = ["https://all.api.radio-browser.info", "https://de1.api.radio-browser.info", "https://nl1.api.radio-browser.info", "https://de2.api.radio-browser.info"];

function fail(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;
  if (request.method !== "GET") return fail(405, "Метод не поддерживается");

  const query = new URL(request.url).searchParams;
  if ([...query].length > 4) return fail(400, "Слишком много параметров запроса");
  const target = query.get("url") ?? "";
  if (!target) return fail(400, "Укажите параметр url");
  if (target.length > 512) return fail(400, "Слишком длинный адрес");
  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return fail(400, "Некорректный адрес потока");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return fail(400, "Поддерживаются только http(s)-адреса");
  }
  if (/^(localhost|127\.|0\.|10\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|\[)/i.test(parsed.hostname)) {
    return fail(422, "Внутренние адреса не ищутся в каталоге");
  }

  for (const upstream of UPSTREAMS) {
    try {
      const url = new URL("json/stations/byurl", `${upstream}/`);
      url.searchParams.set("url", target);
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
