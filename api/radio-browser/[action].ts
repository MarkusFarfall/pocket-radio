import type { IncomingMessage, ServerResponse } from "node:http";

interface VercelRequest extends IncomingMessage {
  /** Vercel кладёт динамические сегменты пути ([action]) и параметры запроса сюда. */
  query?: Record<string, string | string[] | undefined>;
}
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

const LIST_QUERY = new Set(["order", "reverse", "limit", "hidebroken"]);
const SEARCH_QUERY = new Set(["name", "tag", "countrycode", "language", "codec", "bitrateMin", "order", "reverse", "limit", "offset", "hidebroken", "is_https"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_UUIDS = 150;

interface ValidateError {
  status: number;
  error: string;
}

interface ActionConfig {
  /** Путь на зеркале Radio Browser. */
  upstream: string;
  /** Кэш успешного ответа; отсутствует — не ставить Cache-Control вовсе. */
  cache?: string;
  timeout: number;
  validate?: (query: URLSearchParams) => string | ValidateError | null;
  /** Собрать upstream query заново (byuuid/byurl/click), если не нужна прямая пересылка. */
  rewrite?: (query: URLSearchParams) => string;
}

const ACTIONS: Record<string, ActionConfig> = {
  search: {
    upstream: "json/stations/search",
    cache: "public, s-maxage=30, stale-while-revalidate=120",
    timeout: 2_200,
    validate: (query) => {
      if ([...query].length > 16) return "Слишком много параметров запроса";
      const seen = new Set<string>();
      for (const [key, value] of query) {
        if (!SEARCH_QUERY.has(key) || seen.has(key)) return "Параметр запроса не поддерживается";
        if (value.length > 200) return "Слишком длинное значение параметра";
        if (key === "limit" && (!/^\d+$/.test(value) || Number(value) > 1_000)) return "Некорректное значение limit";
        if (key === "offset" && (!/^\d+$/.test(value) || Number(value) > 1_000_000)) return "Некорректное значение offset";
        seen.add(key);
      }
      return null;
    },
  },
  countries: {
    upstream: "json/countries",
    cache: "public, s-maxage=300, stale-while-revalidate=3600",
    timeout: 2_200,
    validate: validateListQuery,
  },
  languages: {
    upstream: "json/languages",
    cache: "public, s-maxage=300, stale-while-revalidate=3600",
    timeout: 2_200,
    validate: validateListQuery,
  },
  tags: {
    upstream: "json/tags",
    cache: "public, s-maxage=300, stale-while-revalidate=3600",
    timeout: 2_200,
    validate: validateListQuery,
  },
  byuuid: {
    upstream: "json/stations/byuuid",
    cache: "public, s-maxage=300, stale-while-revalidate=1800",
    timeout: 3_000,
    validate: (query) => {
      if ([...query].length > 4) return "Слишком много параметров запроса";
      const raw = query.get("uuids") ?? "";
      if (raw.length > 6000) return "Слишком длинный список uuid";
      const uuids = raw.split(",").filter(Boolean);
      if (!uuids.length) return "Укажите параметр uuids";
      if (uuids.length > MAX_UUIDS) return `Не более ${MAX_UUIDS} uuid за запрос`;
      if (uuids.some((u) => !UUID_RE.test(u))) return "Некорректный stationuuid";
      return null;
    },
    rewrite: (query) => {
      const params = new URLSearchParams();
      params.set("uuids", (query.get("uuids") ?? "").split(",").filter(Boolean).join(","));
      return params.toString();
    },
  },
  byurl: {
    upstream: "json/stations/byurl",
    cache: "public, s-maxage=300, stale-while-revalidate=1800",
    timeout: 3_000,
    validate: (query) => {
      if ([...query].length > 4) return "Слишком много параметров запроса";
      const target = query.get("url") ?? "";
      if (!target) return "Укажите параметр url";
      if (target.length > 512) return "Слишком длинный адрес";
      let parsed: URL;
      try {
        parsed = new URL(target);
      } catch {
        return "Некорректный адрес потока";
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "Поддерживаются только http(s)-адреса";
      if (/^(localhost|127\.|0\.|10\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|\[)/i.test(parsed.hostname)) {
        return { status: 422, error: "Внутренние адреса не ищутся в каталоге" };
      }
      return null;
    },
    rewrite: (query) => {
      const params = new URLSearchParams();
      params.set("url", query.get("url") ?? "");
      return params.toString();
    },
  },
  click: {
    upstream: "json/url",
    timeout: 2_200,
    validate: (query) => {
      const ids = query.getAll("uuid");
      if (ids.length !== 1 || !/^[0-9a-f-]{20,}$/i.test(ids[0])) return "Некорректный идентификатор станции";
      if ([...query.keys()].some((key) => key !== "uuid")) return "Параметр запроса не поддерживается";
      return null;
    },
    rewrite: (query) => {
      const params = new URLSearchParams();
      params.set("uuid", query.get("uuid") ?? "");
      return params.toString();
    },
  },
};

function validateListQuery(query: URLSearchParams): string | null {
  if ([...query].length > 16) return "Слишком много параметров запроса";
  const seen = new Set<string>();
  for (const [key, value] of query) {
    if (!LIST_QUERY.has(key) || seen.has(key)) return "Параметр запроса не поддерживается";
    if (value.length > 200) return "Слишком длинное значение параметра";
    if (key === "limit" && (!/^\d+$/.test(value) || Number(value) > 1_000)) return "Некорректное значение limit";
    seen.add(key);
  }
  return null;
}

function fail(res: VercelResponse, status: number, error: string) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json({ error });
}

function actionOf(req: VercelRequest): string {
  const fromQuery = req.query?.action;
  if (typeof fromQuery === "string" && fromQuery) return fromQuery;
  if (Array.isArray(fromQuery) && fromQuery[0]) return fromQuery[0];
  const url = new URL(req.url ?? "/", "http://localhost");
  return url.pathname.match(/radio-browser\/([^/?]+)/)?.[1] ?? "";
}

function queryOf(req: VercelRequest): URLSearchParams {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.search) return url.searchParams;
  const q = req.query;
  if (!q) return new URLSearchParams();
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(q)) {
    if (key === "action" || value === undefined) continue;
    if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
    else params.set(key, value);
  }
  return params;
}

/**
 * Same-origin proxy каталога Radio Browser. Единая serverless-функция на все
 * конечные точки (Vercel Hobby: не более 12 функций на деплой) — URLs не изменились:
 * /api/radio-browser/{search,tags,countries,languages,byuuid,byurl,click}.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const action = actionOf(req);
  const config = action && ACTIONS[action];
  if (!config) return fail(res, 404, "Неизвестная конечная точка каталога");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return fail(res, 405, "Метод не поддерживается");
  }

  const query = queryOf(req);
  const invalid = config.validate?.(query);
  if (invalid) {
    const { status, error } = typeof invalid === "string" ? { status: 400, error: invalid } : invalid;
    return fail(res, status, error);
  }

  if (config.cache) res.setHeader("Cache-Control", config.cache);
  const forward = config.rewrite ? config.rewrite(query) : query.toString();
  for (const upstream of UPSTREAMS) {
    try {
      const url = new URL(
        action === "click" ? `json/url/${query.get("uuid") ?? ""}` : config.upstream,
        `${upstream}/`,
      );
      url.search = forward;
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "PocketRadio/1.0 (radio discovery)" },
        signal: AbortSignal.timeout(config.timeout),
      });
      if (!response.ok) continue;
      const payload: unknown = await response.json();
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      return res.status(200).json(payload);
    } catch {
      // Пробуем следующее зеркало.
    }
  }
  return fail(res, 502, "Каталог Radio Browser временно недоступен. Попробуйте ещё раз позже.");
}
