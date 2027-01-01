// Cloudflare Pages: /api/v1/*. Логика — в server/v1, общая с Vercel.
import { fetchWithGuardedRedirects, isPrivateIpLiteral, isProxyableUrl } from "../../../src/lib/netGuard";
import { probeNowPlaying } from "../nowplaying";
import { handleApiRequest } from "../../../server/v1/router";
import type { Platform } from "../../../server/v1/types";

type EdgeStore = { match(key: string): Promise<Response | undefined>; put(key: string, value: Response): Promise<void> };

/** В workerd нет dns.lookup: имя проверяем через DNS-over-HTTPS (localtest.me и т. п. → отказ). */
async function assertPublicDns(hostname: string): Promise<void> {
  if (/^[\d.]+$/.test(hostname) || hostname.startsWith("[")) return; // литералы уже проверил isProxyableUrl
  let resolved = 0;
  for (const type of ["A", "AAAA"]) {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=${type}`, {
      headers: { Accept: "application/dns-json" },
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) throw new Error("dns_unavailable");
    const data = (await res.json()) as { Answer?: { type: number; data: string }[] };
    for (const answer of data.Answer ?? []) {
      if (answer.type !== 1 && answer.type !== 28) continue; // только A/AAAA, CNAME пропускаем
      if (isPrivateIpLiteral(answer.data)) throw new Error("forbidden_host");
      resolved++;
    }
  }
  if (!resolved) throw Object.assign(new Error("dns_empty"), { code: "ENOTFOUND" });
}

function cloudflarePlatform(env: Record<string, unknown>, waitUntil?: (p: Promise<unknown>) => void): Platform {
  const store = (globalThis as { caches?: { default?: EdgeStore } }).caches?.default;
  const strings = Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => typeof e[1] === "string"));
  return {
    env: strings,
    // DNS-пиннинг в workerd недоступен, внутренние адреса блокирует сама платформа;
    // литеральные приватные хосты и каждый редирект проверяет общий guard.
    safeFetch: (url, options) =>
      fetchWithGuardedRedirects(fetch, url, {
        headers: { "User-Agent": "PocketRadio/1.0 (api v1)", ...options.headers },
        signal: AbortSignal.timeout(options.timeoutMs),
      }),
    async assertPublicUrl(url) {
      if (!isProxyableUrl(url)) throw new Error("forbidden_host");
      await assertPublicDns(url.hostname);
    },
    nowPlaying: probeNowPlaying,
    ...(store
      ? {
          edgeCache: {
            async get(key: string) {
              const hit = await store.match(key);
              return hit ? hit.text() : null;
            },
            async put(key: string, body: string, ttl: number) {
              const write = store.put(key, new Response(body, { headers: { "Cache-Control": `public, max-age=${ttl}` } })).catch(() => undefined);
              if (waitUntil) waitUntil(write);
              else await write;
            },
          },
        }
      : {}),
  };
}

export async function onRequest(context: {
  request: Request;
  env?: Record<string, unknown>;
  waitUntil?: (p: Promise<unknown>) => void;
}): Promise<Response> {
  const { request } = context;
  const url = new URL(request.url);
  const platform = cloudflarePlatform(context.env ?? {}, context.waitUntil?.bind(context));
  return handleApiRequest(request, platform, {
    base: url.origin,
    path: url.pathname.replace(/^\/api\/v1/, ""),
    clientIp: request.headers.get("cf-connecting-ip") ?? "unknown",
  });
}
