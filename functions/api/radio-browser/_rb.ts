// Общая часть Cloudflare Pages Functions каталога Radio Browser.
// Файлы с префиксом «_» не маршрутизируются — это только общий модуль.
//
// Зеркала: официальная рекомендация API — не хардкодить один сервер, пробовать
// несколько (в октябре 2026 одновременно 503 отдавали all/de1/de2). all.api — пул
// round-robin, держим последним: его IPv4 известен блокировкам из отдельных стран.
export const MIRRORS = [
  "https://de1.api.radio-browser.info",
  "https://de2.api.radio-browser.info",
  "https://nl1.api.radio-browser.info",
  "https://at1.api.radio-browser.info",
  "https://fi1.api.radio-browser.info",
  "https://all.api.radio-browser.info",
];

const UA = "PocketRadio/1.0 (radio discovery)";

export function fail(status: number, error: string, cache = "no-store"): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": cache },
  });
}

/** Race «первый успешный»: резолв первым выполненным промисом, отказ — только если не удались все. */
export function firstSuccess<T>(tasks: Promise<T>[]): Promise<T> {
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

/**
 * Запрос к каталогу: race зеркал — все уходят одновременно, отвечаем первым живым.
 * Последовательный перебор на деградировавшем зеркале стоил 2,2 с на каждую попытку.
 * Успешный ответ помечается зеркалом (X-RB-Mirror) для диагностики.
 */
export async function fromMirrors(
  path: string,
  search: string,
  timeoutMs: number,
  cache: string | null,
  post?: { body: string },
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs + 500);
  try {
    const attempts = MIRRORS.map(async (upstream) => {
      const url = new URL(path, `${upstream}/`);
      url.search = post ? "" : search;
      const response = await fetch(url, {
        method: post ? "POST" : "GET",
        body: post?.body,
        headers: post
          ? { Accept: "application/json", "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }
          : { Accept: "application/json", "User-Agent": UA },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`${upstream} -> HTTP ${response.status}`);
      const payload: unknown = await response.json();
      return { payload, mirror: upstream };
    });
    const winner = await firstSuccess(attempts);
    controller.abort(); // остальные зеркала больше не нужны
    const headers: Record<string, string> = { "Content-Type": "application/json; charset=utf-8", "X-RB-Mirror": new URL(winner.mirror).hostname.split(".")[0] };
    // L2-фолбэк: клиент другого домена приложения может читать GET-ответы из браузера.
    // POST add намеренно без CORS — вклад станции только с собственного origin.
    if (!post) headers["Access-Control-Allow-Origin"] = "*";
    if (cache) headers["Cache-Control"] = cache;
    return new Response(JSON.stringify(winner.payload), { status: 200, headers });
  } catch {
    return fail(502, "Каталог Radio Browser временно недоступен. Попробуйте ещё раз позже.");
  } finally {
    clearTimeout(timer);
  }
}
