// Cloudflare Pages Function: GET /api/radio-browser/click
// Регистрация клика станции в Radio Browser (порт api/radio-browser/click.ts).
import { fail, fromMirrors } from "./_rb";

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;
  if (request.method !== "GET") return fail(405, "Метод не поддерживается");

  const query = new URL(request.url).searchParams;
  const ids = query.getAll("uuid");
  if (ids.length !== 1 || !/^[0-9a-f-]{20,}$/i.test(ids[0])) return fail(400, "Некорректный идентификатор станции");
  if ([...query.keys()].some((key) => key !== "uuid")) return fail(400, "Параметр запроса не поддерживается");

  return fromMirrors(`json/url/${ids[0]}`, "", 2200, null);
}
