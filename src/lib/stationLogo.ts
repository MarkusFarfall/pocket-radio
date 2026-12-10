/**
 * Логотип станции «по адресу», когда favicon не сохранился в каталоге.
 * Тот же приём, что у витрин-паков (packs.ts): сервис фавиконок Google по домену.
 * Важно: gstatic при missing-иконке (fallback_opts) рисует глобус-заглушку, поэтому
 * домены общих стрим-хостингов и IP-литералы в фолбэк не допускаются — для них
 * Cover рисует букву-плитку, как раньше.
 */

import { isPlaceholderArtwork } from "./artwork";

export function domainFromUrl(url?: string | null): string | null {
  if (!url) return null;
  try {
    const raw = /^https?:\/\//i.test(url) ? url : `https://${url.replace(/^\/+/, "")}`;
    const u = new URL(raw);
    return u.hostname || null;
  } catch {
    return null;
  }
}

/** IPv4/IPv6-литерал: у IP-адресов потоков нет «сайта станции» — иконку не ищем. */
function isIpLiteral(host: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || (host.includes(":") && /^[0-9a-f:]+$/i.test(host));
}

/**
 * Общие стрим-платформы: у их домена иконка платформы (глобус-заглушка, логотип
 * хостинга), а не станции. Проверено на живых данных: zeno.fm, streams.ovh,
 * laut.fm и т.д. дают в gstatic узнаваемую синюю заглушку.
 */
const SHARED_STREAM_HOSTS =
  /^(?:.+\.)?(?:zeno\.fm|streams\.ovh|laut\.fm|radio\.co|securenetsystems\.net|revma\.com|hostingradio\.ru|radyotvonline\.net|rautemusik\.fm|fmplay\.ru|asurahosting\.com|radiocdn\.de|digitalradio\.mx|torontocast\.com|azuracast\.com|shoutcast\.com|icecast\.org|streams\.yandex\.net|audio\.soundpark\.fm)$/i;

/** Домен не годится для поиска иконки: IP-литерал или общий стрим-хостинг. */
export function isGenericStreamHost(domain: string | null | undefined): boolean {
  if (!domain) return true;
  return isIpLiteral(domain) || SHARED_STREAM_HOSTS.test(domain);
}

/**
 * Логотип сайта через наш микро-прокси /api/logo (сервис фавиконок Google + фильтр
 * заглушек): gstatic на «нет иконки» рисует глобус — прокси отсекает его и логотипы
 * платформ по SHA-256 и отдаёт честный 404, чтобы Cover рисовал букву-плитку.
 */
export function faviconLogoForDomain(domain: string): string {
  return `/api/logo?d=${encodeURIComponent(domain)}`;
}

/**
 * Переписываем сохранённые gstatic-ссылки (витрины, старые паки) через /api/logo:
 * тот же домен-источник, но с фильтром заглушек — глобусы «нет иконки» и логотипы
 * платформ превратятся в честный 404 и букву-плитку. Остальные URL не трогаем.
 */
export function proxiedLogoUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    // Обложки Archive.org — через same-origin прокси: прямой crossOrigin-запрос падает
    // по CORS и шумит консоль, а same-origin не портит canvas-доступ к пикселям.
    if (/\barchive\.org$/i.test(u.hostname) && u.pathname.startsWith("/services/img/")) {
      const id = decodeURIComponent(u.pathname.slice("/services/img/".length));
      return id ? `/api/archive-file?mode=cover&identifier=${encodeURIComponent(id)}` : undefined;
    }
    if (!/^(?:t\d\.)?gstatic\.com$/i.test(u.hostname) || !/faviconV2/i.test(u.pathname)) return url;
    const target = u.searchParams.get("url");
    const domain = domainFromUrl(target);
    return domain ? `/api/logo?d=${encodeURIComponent(domain)}` : undefined;
  } catch {
    return url;
  }
}

/**
 * Логотип станции с доменным фолбэком: сохранённая картинка → favicon сайта станции
 * (homepage точнее, чем домен потока) → домен URL потока. Домены общих стрим-хостингов
 * и IP-адреса пропускаются — по ним вернётся заглушка, лучше честная буква-плитка.
 */
export function stationLogoFallback(st: {
  logo?: string | null;
  url?: string | null;
  homepage?: string | null;
}): string | undefined {
  if (
    st.logo &&
    /^(https:\/\/|data:image\/)/i.test(st.logo) &&
    !/^data:image\/svg/i.test(st.logo) &&
    // waveform/__ia_thumb/services-img — не логотипы: пусть Cover рисует букву-плитку
    !isPlaceholderArtwork(st.logo)
  )
    return st.logo;
  for (const raw of [st.homepage, st.url]) {
    const domain = domainFromUrl(raw);
    if (domain && !isGenericStreamHost(domain)) return faviconLogoForDomain(domain);
  }
  return undefined;
}
