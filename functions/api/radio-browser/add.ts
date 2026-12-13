// Cloudflare Pages Function: GET /api/radio-browser/add
// Вклад пользовательского потока в открытый каталог (порт api/radio-browser/[action].ts → add).
import { fail, fromMirrors } from "./_rb";

const ALLOWED_QUERY = new Set(["name", "url", "homepage", "favicon", "tags", "country", "state", "language"]);

/** Тело POST: JSON клиента → form-urlencoded upstream. Строка = ошибка, URLSearchParams = готово. */
function validateAddBody(raw: string): string | URLSearchParams {
  if (!raw) return "Пустое тело запроса";
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return "Некорректный JSON";
  }
  if (typeof parsed !== "object" || parsed === null) return "Некорректный JSON";
  const obj = parsed as Record<string, unknown>;
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  const url = typeof obj.url === "string" ? obj.url.trim() : "";
  const countrycode = typeof obj.countrycode === "string" ? obj.countrycode.trim().toUpperCase() : "";
  if (name.length < 2 || name.length > 200) return "Название станции обязательно (2–200 символов)";
  if (!/^https?:\/\/\S{4,}$/i.test(url) || url.length > 500) return "Некорректный адрес потока";
  if (!/^[A-Z]{2}$/.test(countrycode)) return "Код страны обязателен (2 символа, ISO 3166-1 alpha-2)";
  const form = new URLSearchParams({ name, url, countrycode });
  for (const key of ["homepage", "favicon", "tags", "state", "language"]) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) form.set(key, value.trim().slice(0, 500));
  }
  return form;
}

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;
  // POST — основной путь вклада в каталог (клиент шлёт JSON с name/url/countrycode).
  if (request.method === "POST") {
    const raw = await request.text().catch(() => "");
    const parsed = validateAddBody(raw.slice(0, 2048));
    if (typeof parsed === "string") return fail(400, parsed);
    return fromMirrors("json/add", "", 6000, null, { body: parsed.toString() });
  }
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
