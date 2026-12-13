// Cloudflare Pages Function: GET /api/radio-browser/add
// Вклад пользовательского потока в открытый каталог (порт api/radio-browser/[action].ts → add).
import { fail, fromMirrors } from "./_rb";

const ALLOWED_QUERY = new Set(["name", "url", "homepage", "favicon", "tags", "country", "state", "language"]);

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;
  if (request.method !== "GET") return fail(405, "Метод не поддерживается");

  const query = new URL(request.url).searchParams;
  if ([...query].length > 8) return fail(400, "Слишком много параметров запроса");
  const name = (query.get("name") ?? "").trim();
  const target = query.get("url") ?? "";
  if (name.length < 2 || name.length > 200) return fail(400, "Название станции обязательно (2–200 символов)");
  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return fail(400, "Некорректный адрес потока");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return fail(400, "Поддерживаются только http(s)-адреса");
  if (target.length > 500) return fail(400, "Слишком длинный адрес потока");
  for (const [key, value] of query) {
    if (!ALLOWED_QUERY.has(key)) return fail(400, "Параметр запроса не поддерживается");
    if (value.length > 500) return fail(400, "Слишком длинное значение параметра");
  }
  const cc = query.get("country");
  if (cc && !/^[A-Za-z]{2}$/.test(cc)) return fail(400, "Некорректный код страны");

  // Регистрация станции — без кэша: повтор должен реально отправляться.
  return fromMirrors("json/add", query.toString(), 6000, null);
}
