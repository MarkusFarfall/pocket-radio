import type { IncomingMessage, ServerResponse } from "node:http";
import { isPrivateHostname } from "../src/lib/netGuard.js";

interface VercelRequest extends IncomingMessage {
  /** Vercel кладёт динамические сегменты пути ([action]) и параметры запроса сюда. */
  query?: Record<string, string | string[] | undefined>;
}
interface VercelResponse extends ServerResponse {
  status(code: number): VercelResponse;
  json(body: unknown): VercelResponse;
}

/**
 * Зеркала Radio Browser. Официальная рекомендация API: не хардкодить один сервер,
 * пробовать несколько — один хост может лежать или не отвечать из отдельных сетей
 * (в октябре 2026 одновременно 503 отдавали all/de1/de2). all.api — пул round-robin,
 * держим последним: его IPv4 известен блокировкам из отдельных стран.
 */
const UPSTREAMS = [
  "https://de1.api.radio-browser.info",
  "https://de2.api.radio-browser.info",
  "https://nl1.api.radio-browser.info",
  "https://at1.api.radio-browser.info",
  "https://fi1.api.radio-browser.info",
  "https://all.api.radio-browser.info",
];

const LIST_QUERY = new Set(["order", "reverse", "limit", "hidebroken"]);
const SEARCH_QUERY = new Set(["name", "tag", "countrycode", "language", "codec", "bitrateMin", "order", "reverse", "limit", "offset", "hidebroken", "is_https"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_UUIDS = 150;
const ADD_QUERY = new Set(["name", "url", "homepage", "favicon", "tags", "country", "state", "language"]);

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
      if (isPrivateHostname(parsed.hostname)) {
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
  add: {
    upstream: "json/add",
    timeout: 6_000,
    validate: (query) => {
      if ([...query].length > 8) return "Слишком много параметров запроса";
      const name = (query.get("name") ?? "").trim();
      const target = query.get("url") ?? "";
      if (name.length < 2 || name.length > 200) return "Название станции обязательно (2–200 символов)";
      let parsed: URL;
      try {
        parsed = new URL(target);
      } catch {
        return "Некорректный адрес потока";
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "Поддерживаются только http(s)-адреса";
      if (target.length > 500) return "Слишком длинный адрес потока";
      for (const [key, value] of query) {
        if (!ADD_QUERY.has(key)) return "Параметр запроса не поддерживается";
        if (value.length > 500) return "Слишком длинное значение параметра";
      }
      const cc = query.get("country");
      if (cc && !/^[A-Za-z]{2}$/.test(cc)) return "Некорректный код страны";
      return null;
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
  // rewrite /api/radio-browser/:path* -> /api/radio-browser-gw?path=:path*
  // клиент зовёт /api/radio-browser/json/<action>?… → action = второй сегмент.
  // req.query в этом рантайме не надёжно — читаем req.url.
  const url = new URL(req.url ?? "/", "http://localhost");
  const segs = (url.searchParams.get("path") ?? "").split("/").filter(Boolean);
  // клиент зовёт /api/radio-browser/<action> (без /json); допускаем и /json/<action>
  if (segs[0] === "json") return segs[1] ?? "";
  return segs[0] ?? "";
}

function queryOf(req: VercelRequest): URLSearchParams {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.search) {
    const params = url.searchParams;
    params.delete("path");
    return params;
  }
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
 * Race «первый успешный»: резолвится первым выполненным промисом, отклоняется,
 * только если не удались все. Аналог Promise.any для lib-таргета ниже ES2021.
 */
function firstSuccess<T>(tasks: Promise<T>[]): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let failed = 0;
    tasks.forEach((task) => {
      task.then(resolve, () => {
        failed += 1;
        if (failed === tasks.length) reject(new Error("все зеркала каталога не ответили"));
      });
    });
  });
}

/** Читает тело запроса целиком, не превышая maxBytes (иначе — пустая строка-отказ). */
function readBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (value: string) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        req.destroy();
        finish("");
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => finish(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => finish(""));
  });
}

/** Тело POST /add: JSON клиента → form-urlencoded upstream. Возвращает ошибку-строку или готовое тело. */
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
  for (const key of ["homepage", "favicon"]) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) {
      const trimmed = value.trim().slice(0, 500);
      try {
        const u = new URL(trimmed);
        if (u.protocol !== "http:" && u.protocol !== "https:") return `Некорректный адрес ${key}`;
        form.set(key, trimmed);
      } catch {
        return `Некорректный адрес ${key}`;
      }
    }
  }
  for (const key of ["tags", "state", "language"]) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) form.set(key, value.trim().slice(0, 500));
  }
  return form;
}

/**
 * Same-origin proxy каталога Radio Browser. Единая serverless-функция на все
 * конечные точки (Vercel Hobby: не более 12 функций на деплой) — URLs не изменились:
 * /api/radio-browser/{search,tags,countries,languages,byuuid,byurl,click,add}.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const action = actionOf(req);
  const config = action && Object.prototype.hasOwnProperty.call(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (!config) return fail(res, 404, "Неизвестная конечная точка каталога");
  // POST разрешён только для add: пользовательский поток уходит в открытый каталог.
  if (req.method !== "GET" && !(action === "add" && req.method === "POST")) {
    res.setHeader("Allow", action === "add" ? "GET, POST" : "GET");
    return fail(res, 405, "Метод не поддерживается");
  }

  const query = queryOf(req);
  // add POST: тело — JSON клиента; на upstream уходит form-urlencoded (формат /json/add).
  let postBody: string | null = null;
  if (action === "add" && req.method === "POST") {
    const raw = await readBody(req, 2048);
    const parsed = validateAddBody(raw);
    if (typeof parsed === "string") return fail(res, 400, parsed);
    postBody = parsed.toString();
  } else {
    const invalid = config.validate?.(query);
    if (invalid) {
      const { status, error } = typeof invalid === "string" ? { status: 400, error: invalid } : invalid;
      return fail(res, status, error);
    }
  }

  if (config.cache) res.setHeader("Cache-Control", config.cache);
  const forward = config.rewrite ? config.rewrite(query) : query.toString();
  // Race зеркал: все запросы уходят одновременно, отвечаем первым живым.
  // Последовательный перебор на деградировавшем зеркале стоил 2,2 с на каждую попытку.
  const path = action === "click" ? `json/url/${query.get("uuid") ?? ""}` : config.upstream;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeout + 500);
  try {
    const attempts = UPSTREAMS.map(async (upstream) => {
      const url = new URL(path, `${upstream}/`);
      if (postBody !== null) url.search = "";
      else url.search = forward;
      const response = await fetch(url, {
        method: postBody !== null ? "POST" : "GET",
        body: postBody ?? undefined,
        headers: postBody !== null
          ? { Accept: "application/json", "User-Agent": "PocketRadio/1.0 (radio discovery)", "Content-Type": "application/x-www-form-urlencoded" }
          : { Accept: "application/json", "User-Agent": "PocketRadio/1.0 (radio discovery)" },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`${upstream} -> HTTP ${response.status}`);
      const payload: unknown = await response.json();
      return { payload, mirror: upstream };
    });
    const winner = await firstSuccess(attempts);
    controller.abort(); // остальные зеркала больше не нужны
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("X-RB-Mirror", new URL(winner.mirror).hostname.split(".")[0]);
    // L2-фолбэк: чтение GET с другого домена приложения разрешено; POST add — только same-origin.
    if (postBody === null) res.setHeader("Access-Control-Allow-Origin", "*");
    return res.status(200).json(winner.payload);
  } catch {
    return fail(res, 502, "Каталог Radio Browser временно недоступен. Попробуйте ещё раз позже.");
  } finally {
    clearTimeout(timer);
  }
}
