// Cloudflare Pages Function: GET /api/radio-browser/byuuid
// Same-origin прокси метаданных станций по stationuuid (порт api/radio-browser/byuuid.ts, аудит №38).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_UUIDS = 150;

import { fail, fromMirrors } from "./_rb";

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

  return fromMirrors("json/stations/byuuid", new URLSearchParams({ uuids: uuids.join(",") }).toString(), 3000, "public, s-maxage=300, stale-while-revalidate=1800");
}
