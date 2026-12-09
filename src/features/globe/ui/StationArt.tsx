import { useMemo, useState } from "react";
import type { GlobeStation } from "../types";
import { cx } from "./cx";

/**
 * Обложка станции для модуля глобуса — «ищет картинку по адресу», как хост:
 * 1) favicon станции (http→https), 2) {домен сайта}/favicon.ico,
 * 3) сервис фавиконок Google по домену (тот же, что в packs.ts хоста).
 * Ничего не найдено — буква-плитка. Результат кешируется на сессию.
 */

const resolved = new Map<string, string | null>();

const httpsUp = (u: string) => u.trim().replace(/^http:\/\//i, "https://");

function domainOf(s: GlobeStation): string | null {
  for (const raw of [s.homepage, s.url]) {
    if (!raw) continue;
    try {
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw.replace(/^\/+/, "")}`);
      if (u.hostname) return u.hostname;
    } catch {
      /* не URL — пропускаем */
    }
  }
  return null;
}

function candidates(s: GlobeStation): string[] {
  const out: string[] = [];
  if (s.favicon) {
    const f = httpsUp(s.favicon);
    if (/^https:\/\/.+/i.test(f)) out.push(f);
  }
  const domain = domainOf(s);
  if (domain) {
    out.push(`https://${domain}/favicon.ico`);
    out.push(
      `https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${domain}&size=128`,
    );
  }
  return out;
}

export function StationArt({ station, letterClass }: { station: GlobeStation; letterClass?: string }) {
  const list = useMemo(
    () => candidates(station),
    [station.id, station.favicon, station.homepage, station.url],
  );
  const cached = resolved.get(station.id);
  const [dead, setDead] = useState(cached === null);
  const [idx, setIdx] = useState(0);

  const src = cached ?? (dead ? undefined : list[idx]);

  const advance = () => {
    // сломался уже закешированный адрес — сбрасываем кеш и идём по цепочке заново
    if (cached && cached === list[idx]) {
      resolved.set(station.id, null);
      setDead(true);
      return;
    }
    const next = idx + 1;
    if (next < list.length) setIdx(next);
    else {
      resolved.set(station.id, null);
      setDead(true);
    }
  };

  if (!src) {
    return (
      <span
        className={cx("grid h-full w-full place-items-center bg-white/[0.08] font-extrabold text-white/75", letterClass)}
        aria-hidden
      >
        {station.name.trim().charAt(0).toUpperCase()}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      className="h-full w-full object-cover"
      onError={advance}
      onLoad={(e) => {
        // защита от «страниц-заглушек» размером 1×1
        if (e.currentTarget.naturalWidth >= 2) {
          resolved.set(station.id, src);
          setDead(true); // найдено — фиксируем (src уже не меняется)
        } else {
          advance();
        }
      }}
    />
  );
}
