import type { IncomingMessage, ServerResponse } from "node:http";

interface VercelRequest extends IncomingMessage {}
interface VercelResponse extends ServerResponse {
  status(code: number): VercelResponse;
  json(body: unknown): VercelResponse;
}

const UPSTREAM = "https://api.openverse.org/v1/audio/";
const ALLOWED_QUERY = new Set(["q", "creator", "category", "license_type", "filter_dead", "mature", "page_size", "page", "genre"]);
const MAX_PAGE = 200;
const MAX_PAGE_SIZE = 50;

function fail(res: VercelResponse, status: number, error: string) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json({ error });
}

/** Same-origin proxy для Openverse (аудит №18): браузер не ходит на чужой API напрямую. */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return fail(res, 405, "Метод не поддерживается");
  }

  const query = new URL(req.url ?? "/", "http://localhost").searchParams;
  if ([...query].length > 10) return fail(res, 400, "Слишком много параметров запроса");
  for (const [key, value] of query) {
    if (!ALLOWED_QUERY.has(key)) return fail(res, 400, "Параметр запроса не поддерживается");
    if (value.length > 200) return fail(res, 400, "Слишком длинное значение параметра");
  }
  const page = Number(query.get("page") ?? 1);
  const pageSize = Number(query.get("page_size") ?? 20);
  if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE) return fail(res, 400, "Некорректное значение page");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) return fail(res, 400, "Некорректное значение page_size");

  res.setHeader("Cache-Control", "no-store");
  try {
    const response = await fetch(`${UPSTREAM}?${query.toString()}`, {
      headers: { Accept: "application/json", "User-Agent": "PocketRadio/1.0 (open music discovery)" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const message =
        response.status === 429
          ? "Openverse временно ограничил частоту поиска. Подождите немного и повторите."
          : `Openverse ответил ${response.status}`;
      return fail(res, response.status, message);
    }
    const payload: unknown = await response.json();
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "public, s-maxage=120, stale-while-revalidate=600");
    return res.status(200).json(payload);
  } catch {
    return fail(res, 502, "Openverse временно недоступен. Попробуйте ещё раз позже.");
  }
}
