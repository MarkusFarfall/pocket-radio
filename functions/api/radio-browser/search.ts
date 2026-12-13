// Cloudflare Pages Function: GET /api/radio-browser/search
// Same-origin прокси каталога Radio Browser (порт api/radio-browser/search.ts).
import { fail, fromMirrors } from "./_rb";

const ALLOWED_QUERY = new Set(["name", "tag", "countrycode", "language", "codec", "bitrateMin", "order", "reverse", "limit", "offset", "hidebroken", "is_https"]);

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

  return fromMirrors("json/stations/search", query.toString(), 2200, "public, s-maxage=30, stale-while-revalidate=120");
}
