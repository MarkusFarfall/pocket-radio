import type { IncomingMessage, ServerResponse } from "node:http";

interface VercelRequest extends IncomingMessage {}
interface VercelResponse extends ServerResponse {
  status(code: number): VercelResponse;
  json(body: unknown): VercelResponse;
}

const UPSTREAMS = [
  "https://all.api.radio-browser.info",
  "https://de1.api.radio-browser.info",
  "https://nl1.api.radio-browser.info",
  "https://de2.api.radio-browser.info",
];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_UUIDS = 150;

function fail(res: VercelResponse, status: number, error: string) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json({ error });
}

/** Same-origin proxy: метаданные станций по stationuuid (аудит №38). */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return fail(res, 405, "Метод не поддерживается");
  }

  const query = new URL(req.url ?? "/", "http://localhost").searchParams;
  if ([...query].length > 4) return fail(res, 400, "Слишком много параметров запроса");
  const raw = query.get("uuids") ?? "";
  if (raw.length > 6000) return fail(res, 400, "Слишком длинный список uuid");
  const uuids = raw.split(",").filter(Boolean);
  if (!uuids.length) return fail(res, 400, "Укажите параметр uuids");
  if (uuids.length > MAX_UUIDS) return fail(res, 400, `Не более ${MAX_UUIDS} uuid за запрос`);
  if (uuids.some((u) => !UUID_RE.test(u))) return fail(res, 400, "Некорректный stationuuid");

  res.setHeader("Cache-Control", "no-store");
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
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=1800");
      return res.status(200).json(payload);
    } catch {
      // Пробуем следующее зеркало.
    }
  }
  return fail(res, 502, "Каталог Radio Browser временно недоступен. Попробуйте ещё раз позже.");
}
