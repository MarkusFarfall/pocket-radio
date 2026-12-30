/**
 * Общий серверный guard для всех our-domain прокси (/api/stream, /api/nowplaying, /api/recognize).
 * Импортируется И из api/ (Node/Vercel, dev-сервер), И из functions/api/ (Cloudflare Pages):
 * раньше логика защиты дублировалась в двух расходящихся копиях — фикс нельзя было применить наполовину.
 *
 * Только чистый TS без node-зависимостей: рантаймы разные, а правила одни.
 */

/* ---------------------------------- IP ---------------------------------- */

function ipv4ToBytes(host: string): number[] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const bytes: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    bytes.push(n);
  }
  return bytes;
}

function isPrivateIPv4(ip: string): boolean {
  const b = ipv4ToBytes(ip);
  if (!b) return false;
  const [a, c, d] = b;
  if (a === 0) return true; // 0.0.0.0/8 «this network»
  if (a === 10) return true; // RFC1918
  if (a === 100 && c >= 64 && c <= 127) return true; // 100.64/10 CGNAT
  if (a === 127) return true; // loopback
  if (a === 169 && c === 254) return true; // link-local
  if (a === 172 && c >= 16 && c <= 31) return true; // 172.16/12
  if (a === 192 && c === 168) return true; // 192.168/16
  if (a === 192 && c === 0 && (d === 0 || d === 2)) return true; // 192.0.0/24 и 192.0.2/24
  if (a === 198 && (c === 18 || c === 19)) return true; // 198.18/15 бенчмарк
  if (a === 198 && c === 51 && d === 100) return true; // docs
  if (a === 203 && c === 0 && d === 113) return true; // docs
  if (a >= 224) return true; // multicast 224/4, reserved 240/4, broadcast
  return false;
}

function expandIPv6(host: string): string | null {
  let h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h.includes("%")) h = h.slice(0, h.indexOf("%")); // zone id
  // IPv4-mapped: ::ffff:a.b.c.d (или ::ffff:aabb:ccdd) — раскрываем в IPv4
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(h) || /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  if (mapped) {
    if (mapped[1].includes(".")) return isPrivateIPv4(mapped[1]) ? mapped[1] : null;
    const hi = parseInt(mapped[1], 16);
    const lo = parseInt(mapped[2], 16);
    const ip = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
    return isPrivateIPv4(ip) ? ip : null;
  }
  // NAT64 64:ff9b::/96 — вложенный IPv4
  const nat64 = /^64:ff9b::(?:0:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(h);
  if (nat64) return isPrivateIPv4(nat64[1]) ? nat64[1] : null;
  if (h === "::" || h === "::1") return h;
  // полная развёртка групп в 8 полей
  if (h.includes("::")) {
    const [head, tail = ""] = h.split("::");
    const headG = head ? head.split(":") : [];
    const tailG = tail ? tail.split(":") : [];
    const fill = 8 - headG.length - tailG.length;
    if (fill < 0) return null;
    const groups = [...headG, ...Array(fill).fill("0"), ...tailG];
    h = groups.join(":");
  }
  const g = h.split(":");
  if (g.length !== 8) return null;
  const g0 = parseInt(g[0], 16);
  if (!Number.isFinite(g0)) return null;
  if ((g0 & 0xfe00) === 0xfc00) return "fc00::/7"; // ULA (fc00…fdff)
  if ((g0 & 0xffc0) === 0xfe80) return "fe80::/10"; // link-local
  if ((g0 & 0xff00) === 0xff00) return "ff00::/8"; // multicast
  if (g[0] === "2001" && g[1] === "db8") return "2001:db8::/32";
  if (g[0] === "64" && g[1] === "ff9b") {
    // NAT64: вложенный IPv4 сидит в последних двух группах (или в dotted-форме — обработана выше)
    const hi = parseInt(g[6], 16);
    const lo = parseInt(g[7], 16);
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) return null;
    const ip = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
    return isPrivateIPv4(ip) ? ip : null;
  }
  if (g[0] === "0100") return "100::/64"; // discard-only
  return null;
}

/** Литеральный IP-адрес (в любом виде) приватный/служебный? Нестандартные формы тоже считаем опасными. */
export function isPrivateIpLiteral(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").trim();
  if (!h) return true;
  if (h.includes(":")) return expandIPv6(h) !== null;
  return isPrivateIPv4(h);
}

const PRIVATE_SUFFIX = /\.(?:local|lan|home|internal|intranet|arpa|localdomain)$/i;

/** Хост (имя или литерал) ведёт в приватную сеть? Для имён — литералы и служебные суффиксы; DNS проверяет рантайм. */
export function isPrivateHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || h === "localhost.localdomain") return true;
  if (h === "0.0.0.0" || h === "::" || h === "::1") return true;
  if (h.includes(":") || /^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return isPrivateIpLiteral(h);
  if (PRIVATE_SUFFIX.test(h)) return true;
  // IPv4-mapped в текстовой форме вида [::ffff:127.0.0.1] уже покрыто isPrivateIpLiteral выше.
  return false;
}

/* --------------------------------- URL --------------------------------- */

/** URL можно проксировать: только http(s), не приватный литерал, не служебное имя. */
export function isProxyableUrl(target: URL): boolean {
  if (!/^https?:$/.test(target.protocol)) return false;
  if (isPrivateHostname(target.hostname)) return false;
  if (!target.hostname) return false;
  return true;
}

/* ------------------------------ Content-Type ------------------------------ */

/** Типы, которые релей аудио отдавать не имеет права: страницы, картинки, данные. */
export function isBlockedProxyType(contentType: string): boolean {
  const ct = contentType.toLowerCase().split(";")[0].trim();
  if (!ct || ct === "application/octet-stream") return false; // пусто/общий — отдаём (много эфиров так метятся)
  if (/^audio\//.test(ct)) return false;
  if (/^video\/(mp4|webm)$/.test(ct)) return false; // m4a-подкасты иногда метятся video/mp4
  if (ct === "application/ogg" || ct === "application/vnd.apple.mpegurl" || ct === "application/x-mpegurl" || ct === "audio/x-mpegurl") return false;
  return true; // text/html, image/*, application/json, text/*, прочее — блок
}

/* ---------------------------- Same-origin/лимиты ---------------------------- */

/** Same-origin проверка по Sec-Fetch-Site: отсутствует (curl/dev) — разрешаем, cross-site — нет. */
export function sameOriginFetchSite(headers: Record<string, string | string[] | undefined | null>): boolean {
  const get = (k: string) => {
    const v = headers[k] ?? headers[k.replace(/-/g, "_")];
    return Array.isArray(v) ? v[0] : v;
  };
  const sf = (get("sec-fetch-site") ?? "").toLowerCase();
  return sf === "" || sf === "same-origin" || sf === "none";
}

/** Простой in-memory лимитер: N окон на ключ (IP). Достаточно для serverless-инстанса. */
export function createRateLimiter(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  let lastSweep = 0;
  return (key: string): boolean => {
    const now = Date.now();
    if (now - lastSweep > 60_000) {
      lastSweep = now;
      for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    }
    const rec = hits.get(key);
    if (!rec || rec.reset < now) {
      hits.set(key, { n: 1, reset: now + windowMs });
      return true;
    }
    if (rec.n >= max) return false;
    rec.n += 1;
    return true;
  };
}

/* --------------------------- Редиректы (общий) --------------------------- */

const MAX_HOPS = 3;

/**
 * Идёт по редиректам вручную, перепроверяя каждый хоп общим guard'ом.
 * Работает в Node (undici fetch: redirect:"manual" отдаёт 3xx с Location) и в Cloudflare Workers.
 */
export async function fetchWithGuardedRedirects(
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
  url: URL,
  init?: RequestInit,
): Promise<Response> {
  let current = new URL(url.href);
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (!isProxyableUrl(current)) throw new Error("forbidden_redirect");
    const res = await fetchImpl(current.href, { ...init, redirect: "manual" });
    if (res.status === 301 || res.status === 302 || res.status === 303 || res.status === 307 || res.status === 308) {
      const loc = res.headers.get("location");
      if (!loc) return res;
      void res.body?.cancel().catch(() => undefined);
      let next: URL;
      try {
        next = new URL(loc, current);
      } catch {
        throw new Error("bad_redirect");
      }
      if (!isProxyableUrl(next)) throw new Error("forbidden_redirect");
      current = next;
      continue;
    }
    return res;
  }
  throw new Error("too_many_redirects");
}
