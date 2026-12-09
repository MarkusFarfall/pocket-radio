/**
 * Логотип станции «по адресу», когда favicon не сохранился в каталоге.
 * Тот же приём, что у витрин-паков (packs.ts): сервис фавиконок Google по домену.
 * Cover сам отбраковывает неликвидные картинки, а домен без иконки даст 404 —
 * Cover отрисует свою букву-плитку, как раньше.
 */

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

/** Логотип сайта через сервис фавиконок Google (совпадает с packs.ts хоста). */
export function faviconLogoForDomain(domain: string): string {
  return `https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${domain}&size=128`;
}

/**
 * Логотип станции с доменным фолбэком: сохранённая картинка → favicon сайта станции
 * (homepage точнее, чем домен потока) → домен URL потока.
 */
export function stationLogoFallback(st: { logo?: string | null; url?: string | null; homepage?: string | null }): string | undefined {
  if (st.logo && /^(https:\/\/|data:image\/)/i.test(st.logo) && !/^data:image\/svg/i.test(st.logo)) return st.logo;
  const domain = domainFromUrl(st.homepage) ?? domainFromUrl(st.url);
  return domain ? faviconLogoForDomain(domain) : undefined;
}
