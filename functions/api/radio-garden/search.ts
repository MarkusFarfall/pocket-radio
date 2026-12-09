// Cloudflare Pages Function: GET /api/radio-garden/search
// Same-origin прокси неофициального, без-CORS API поиска Radio Garden.

interface GardenPayload {
  hits?: { hits?: unknown[] };
}

function json(body: unknown, status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;
  if (request.method !== "GET") return json({ error: "Метод не поддерживается" }, 405, { Allow: "GET" });

  const query = (new URL(request.url).searchParams.get("q") ?? "").trim();
  if (!query) return json({ error: "Введите название станции или города" }, 400);
  if (query.length > 100) return json({ error: "Слишком длинный запрос (максимум 100 символов)" }, 400);

  try {
    const upstream = await fetch(`https://radio.garden/api/search?q=${encodeURIComponent(query)}`, {
      headers: { Accept: "application/json", "User-Agent": "PocketRadio/1.0 (radio discovery)" },
      signal: AbortSignal.timeout(8_000),
    });

    if (!upstream.ok) {
      return json({ error: `Radio Garden временно недоступен (HTTP ${upstream.status})` }, 502);
    }

    const payload = (await upstream.json()) as GardenPayload;
    if (!Array.isArray(payload.hits?.hits)) {
      return json({ error: "Radio Garden вернул неожиданный формат ответа" }, 502);
    }

    return json(payload, 200, { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return json(
      { error: timedOut ? "Поиск Radio Garden превысил время ожидания" : "Не удалось связаться с Radio Garden" },
      502
    );
  }
}
