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

function fail(res: VercelResponse, status: number, error: string) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json({ error });
}

/** Same-origin proxy: поиск станции по адресу потока (аудит №56). */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return fail(res, 405, "Метод не поддерживается");
  }

  const query = new URL(req.url ?? "/", "http://localhost").searchParams;
  if ([...query].length > 4) return fail(res, 400, "Слишком много параметров запроса");
  const target = query.get("url") ?? "";
  if (!target) return fail(res, 400, "Укажите параметр url");
  if (target.length > 512) return fail(res, 400, "Слишком длинный адрес");
  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return fail(res, 400, "Некорректный адрес потока");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return fail(res, 400, "Поддерживаются только http(s)-адреса");
  }
  if (/^(localhost|127\.|0\.|10\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|\[)/i.test(parsed.hostname)) {
    return fail(res, 422, "Внутренние адреса не ищутся в каталоге");
  }

  res.setHeader("Cache-Control", "no-store");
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
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=1800");
      return res.status(200).json(payload);
    } catch {
      // Пробуем следующее зеркало.
    }
  }
  return fail(res, 502, "Каталог Radio Browser временно недоступен. Попробуйте ещё раз позже.");
}
