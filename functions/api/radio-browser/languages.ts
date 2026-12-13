// Cloudflare Pages Function: GET /api/radio-browser/languages
// Same-origin прокси каталога Radio Browser (порт api/radio-browser/languages.ts).
import { fail, fromMirrors } from "./_rb";

const ALLOWED_QUERY = new Set(["order", "reverse", "limit", "hidebroken"]);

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

  return fromMirrors("json/languages", query.toString(), 2200, "public, s-maxage=300, stale-while-revalidate=3600");
}
