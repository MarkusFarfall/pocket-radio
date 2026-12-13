// Cloudflare Pages Function: GET /api/radio-browser/byurl
// Same-origin прокси поиска станции по адресу потока (порт api/radio-browser/byurl.ts, аудит №56).

import { fail, fromMirrors } from "./_rb";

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

  return fromMirrors("json/stations/byurl", new URLSearchParams({ url: target }).toString(), 3000, "public, s-maxage=300, stale-while-revalidate=1800");
}
