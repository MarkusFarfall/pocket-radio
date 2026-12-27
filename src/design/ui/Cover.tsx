import { memo, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { artworkUrl, isGeneratedWaveformCover } from "../../lib/artwork";
import { safeStorage } from "../../lib/safeStorage";
import { proxiedLogoUrl, stationLogoFallback } from "../../lib/stationLogo";
import { cn } from "../../utils/cn";
import { hueOf, initials } from "../util";
import { glyphIcon } from "./glyphs";
import type { StreamKind } from "../types";

export interface CoverSource {
  name: string;
  logo?: string;
  kind?: StreamKind;
  genre?: string;
  icon?: string;
  /** Адрес источника: по домену можно найти иконку, если логотипа нет (см. stationLogoFallback). */
  url?: string;
  homepage?: string;
}

/** Если у картинки натуральная ширина ≥ этого значения — считаем её «настоящей обложкой» и растягиваем на плитку. */
const HI_RES = 220;
const ARTWORK_META_LIMIT = 600;
const ARTWORK_META_STORAGE_KEY = "pr.artworkMeta.v1";
type ArtworkMeta = { w: number; h?: number; rejected: boolean };

function loadPersistedArtworkMeta(): Map<string, ArtworkMeta> {
  const map = new Map<string, ArtworkMeta>();
  try {
    const raw = safeStorage.getItem(ARTWORK_META_STORAGE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return map;
    for (const item of parsed) {
      if (!Array.isArray(item) || typeof item[0] !== "string" || typeof item[1] !== "number") continue;
      map.set(item[0], {
        w: item[1],
        h: typeof item[2] === "number" ? item[2] : undefined,
        rejected: item[3] === 1,
      });
      if (map.size >= ARTWORK_META_LIMIT) break;
    }
  } catch {
    /* ignore corrupted cache */
  }
  return map;
}

const artworkMetaCache = loadPersistedArtworkMeta();
const artworkUrlListeners = new Map<string, Set<() => void>>();
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function schedulePersistArtworkMeta() {
  if (persistTimer !== null) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      const compact: [string, number, number, 0 | 1][] = [];
      for (const [url, meta] of artworkMetaCache.entries()) {
        compact.push([url, meta.w, meta.h ?? 0, meta.rejected ? 1 : 0]);
      }
      safeStorage.setItem(ARTWORK_META_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      /* ignore quota */
    }
  }, 600);
}

function subscribeArtworkUrl(url: string | undefined, cb: () => void) {
  if (!url) return () => {};
  let set = artworkUrlListeners.get(url);
  if (!set) {
    set = new Set();
    artworkUrlListeners.set(url, set);
  }
  set.add(cb);
  return () => {
    set.delete(cb);
    if (set.size === 0) artworkUrlListeners.delete(url);
  };
}

function rememberArtworkMeta(url: string, entry: ArtworkMeta) {
  const prev = artworkMetaCache.get(url);
  if (prev && prev.w === entry.w && prev.h === entry.h && prev.rejected === entry.rejected) return;
  if (artworkMetaCache.has(url)) artworkMetaCache.delete(url);
  else if (artworkMetaCache.size >= ARTWORK_META_LIMIT) {
    const oldest = artworkMetaCache.keys().next().value;
    if (oldest !== undefined) artworkMetaCache.delete(oldest);
  }
  artworkMetaCache.set(url, entry);
  schedulePersistArtworkMeta();
  // Будим ТОЛЬКО те экземпляры Cover, которые показывают именно этот URL (вместо всех 50–100 обложек сразу).
  artworkUrlListeners.get(url)?.forEach((fn) => fn());
}

const preloadedUrls = new Set<string>();

/** Тихий фоновый прогрев значков и обложек в кэш браузера + SW (уважает saveData / 2g). */
export function preloadArtwork(sources: CoverSource[], limit = 14): void {
  if (typeof window === "undefined" || !sources.length) return;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData || /(^|-)(slow-)?2g|3g$/i.test(conn?.effectiveType ?? "")) return;
  let queued = 0;
  for (const s of sources) {
    if (queued >= limit) break;
    const url = proxiedLogoUrl(artworkUrl(s.logo) ?? stationLogoFallback(s));
    if (!url || preloadedUrls.has(url)) continue;
    const known = artworkMetaCache.get(url);
    if (known?.rejected) continue;
    preloadedUrls.add(url);
    queued += 1;
    const img = new Image();
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    const cors = corsAttr(url);
    if (cors) img.crossOrigin = cors;
    img.src = url;
  }
}

function corsAttr(url?: string): "anonymous" | undefined {
  if (!url || /^data:/i.test(url)) return undefined;
  try {
    const { hostname } = new URL(url);
    if (/(?:^|\.)archive\.org$/i.test(hostname)) return "anonymous";
  } catch { /* ignore */ }
  return undefined;
}

/**
 * Обложка станции / трека — рассчитана на логотипы любого качества и отсекает автосгенерированные
 * чёрно-белые/прозрачные спектрограммы и waveform-заглушки Archive.org.
 */
export const Cover = memo(function Cover({
  s,
  size = 56,
  className,
  radius,
  playing,
  motion = false,
  glass = false,
}: {
  s: CoverSource;
  size?: number | "fill";
  className?: string;
  /** процент скругления (по умолчанию 24%) */
  radius?: number;
  playing?: boolean;
  /** кольца/блики, как в плеере */
  motion?: boolean;
  /** полупрозрачное матовое стекло для полноэкранной сцены */
  glass?: boolean;
}) {
  // Логотип: artworkUrl отсекает заглушки Archive (services/img — их отличает прокси
  // mode=cover по пустому телу), stationLogoFallback даёт сохранённый логотип или
  // favicon домена; proxiedLogoUrl переписывает gstatic/services-img через same-origin
  // прокси (без CORS-шума и с чистым canvas).
  const cleanLogo = proxiedLogoUrl(artworkUrl(s.logo) ?? stationLogoFallback(s)) ?? undefined;
  const subscribeMeta = useCallback((cb: () => void) => subscribeArtworkUrl(cleanLogo, cb), [cleanLogo]);
  const getMetaSnapshot = useCallback(() => (cleanLogo ? artworkMetaCache.get(cleanLogo) : undefined), [cleanLogo]);
  const cachedMeta = useSyncExternalStore(subscribeMeta, getMetaSnapshot, () => undefined);
  const [nat, setNat] = useState<{ url: string; w: number; h?: number } | null>(() =>
    cleanLogo && cachedMeta && !cachedMeta.rejected ? { url: cleanLogo, w: cachedMeta.w, h: cachedMeta.h } : null
  );
  const [corsFallbackUrl, setCorsFallbackUrl] = useState<string | null>(null);
  const [rejected, setRejected] = useState<string | null>(() =>
    cleanLogo && cachedMeta?.rejected ? cleanLogo : null
  );
  // Пока картинка едет — на плитке живёт мягкий шиммер; доехала — плавно проявляется.
  // Если метаданные уже в кеше (картинка проверена ранее) — считаем готовой сразу,
  // чтобы не мигать шиммером поверх уже загруженной картинки.
  const [ready, setReady] = useState(() => !!(cleanLogo && cachedMeta && !cachedMeta.rejected));
  const [animateIn] = useState(() => !(cleanLogo && cachedMeta && !cachedMeta.rejected));

  // Если любой экземпляр Cover (например, в полном плеере) успешно загрузил обложку,
  // временная сетевая/CORS-ошибка на других плитках (Главная / Мини-плеер) автоматически снимается.
  const isRejected = !!(
    cleanLogo &&
    (cachedMeta ? cachedMeta.rejected : rejected === cleanLogo)
  );
  const logo = cleanLogo && !isRejected ? cleanLogo : undefined;
  const effectiveCors = logo && corsFallbackUrl !== logo ? corsAttr(logo) : undefined;
  useEffect(() => {
    const meta = cleanLogo ? artworkMetaCache.get(cleanLogo) : undefined;
    if (rejected && rejected !== cleanLogo) setRejected(null);
    const shouldBeReady = !!(cleanLogo && meta && !meta.rejected);
    setReady((prev) => (prev === shouldBeReady ? prev : shouldBeReady));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleanLogo]);
  // eager только у играющей станции: анимация обложки не должна заставлять все плитки каталога грузиться сразу (аудит №83)
  const imgLoading = playing ? "eager" : "lazy";

  // Явно заданный глиф уважаем; автоматически нотный стан для vod не подставляем —
  // вместо «дурацкой заглушки» рисуем генеративную плитку (цвет + буква) в стиле сайта.
  const fallbackGlyph = s.icon;
  const Icon = glyphIcon(fallbackGlyph);
  const natW = logo ? (cachedMeta && !cachedMeta.rejected ? cachedMeta.w : nat && nat.url === logo ? nat.w : null) : null;
  const natH = logo ? (cachedMeta && !cachedMeta.rejected ? cachedMeta.h : nat && nat.url === logo ? nat.h : null) : null;
  const big = natW !== null && natW >= HI_RES;
  // Аудит v2 c25: неквадратный логотип — плашка повторяет пропорции (умеренные 0.6–1.8)
  const plateRatio = natW && natH && natW / natH >= 0.6 && natW / natH <= 1.8 ? natW / natH : null;

  const handleImgLoad = (el: HTMLImageElement, url: string) => {
    const known = artworkMetaCache.get(url);
    if (known) {
      if (known.rejected) {
        if (rejected !== url) setRejected(url);
        return;
      }
      if (!nat || nat.url !== url || nat.w !== known.w || nat.h !== known.h) {
        setNat({ url, w: known.w, h: known.h });
      }
      if (!ready) setReady(true);
      return;
    }
    // Обложки бывают 1:1, 3:2 и 4:3 — а вот автопревью Archive всегда экстремально
    // широкие: waveform-полоса 180×45 (4.0), баннер-кадр 16:9 (1.78). Порог 1.6
    // отсекает их, не трогая настоящие 3:2 обложки (проверено: Mike's Pop Hit's 1.5).
    const ratio = el.naturalWidth / Math.max(1, el.naturalHeight);
    if (el.naturalWidth < 2 || el.naturalHeight < 2 || ratio > 1.6 || isGeneratedWaveformCover(el)) {
      rememberArtworkMeta(url, { w: 0, rejected: true });
      setRejected(url);
      return;
    }
    rememberArtworkMeta(url, { w: el.naturalWidth, h: el.naturalHeight, rejected: false });
    if (!nat || nat.url !== url || nat.w !== el.naturalWidth || nat.h !== el.naturalHeight) {
      setNat({ url, w: el.naturalWidth, h: el.naturalHeight });
    }
    if (!ready) setReady(true);
  };

  const handleImgError = (url: string) => {
    // Если запрос с crossOrigin="anonymous" упал из-за кэша браузера/SW или редиректа без ACAO,
    // прозрачно повторяем загрузку в обычном режиме <img> без CORS перед отказом от обложки.
    if (corsAttr(url) && corsFallbackUrl !== url) {
      setCorsFallbackUrl(url);
      return;
    }
    setRejected(url);
  };

  const style: Record<string, string | number> = { "--h": hueOf(s.name) };
  if (radius != null) style["--rr"] = `${radius}%`;
  if (size === "fill") {
    style.width = "100%";
    style.aspectRatio = "1";
  } else {
    style.width = size;
    style.height = size;
  }

  const isSized = typeof size === "number";
  const showBlurredBg = glass || (isSized && size >= 120);

  return (
    <div
      className={cn("art", glass && "art-glass", className)}
      style={style}
      data-sized={isSized ? "true" : undefined}
      data-playing={playing ? "true" : "false"}
      data-lowres={logo && !big ? "true" : undefined}
      data-has-full={logo && big ? "true" : undefined}
    >
      {motion && <Motion />}
      {logo && !ready && <span className="shimmer absolute inset-0 z-[1]" aria-hidden />}
      {logo && big && (
        <img
          key={effectiveCors ? "full-cors" : "full-plain"}
          className={cn("art-full", animateIn && ready && "art-in")}
          src={logo}
          alt=""
          loading={imgLoading}
          decoding="async"
          fetchPriority={playing ? "high" : "auto"}
          crossOrigin={effectiveCors}
          referrerPolicy="no-referrer"
          onLoad={(e) => handleImgLoad(e.currentTarget, logo)}
          onError={() => handleImgError(logo)}
          ref={(el) => {
            if (el && el.complete && el.naturalWidth && (!ready || !nat || nat.url !== logo)) {
              handleImgLoad(el, logo);
            }
          }}
        />
      )}
      {logo && !big && (
        <>
          {showBlurredBg && (
            <img
              key={effectiveCors ? "bg-cors" : "bg-plain"}
              className="art-bg"
              src={logo}
              alt=""
              aria-hidden
              decoding="async"
              crossOrigin={effectiveCors}
              referrerPolicy="no-referrer"
              onLoad={(e) => handleImgLoad(e.currentTarget, logo)}
            />
          )}
          <span className="art-plate" style={{ width: `min(58%, ${Math.max(natW ?? 64, 32) * 2}px)`, ...(plateRatio ? { aspectRatio: String(plateRatio) } : {}) }}>
            <img
              key={effectiveCors ? "plate-cors" : "plate-plain"}
              className={cn(animateIn && ready && "art-in")}
              src={logo}
              alt=""
              loading={imgLoading}
              decoding="async"
              fetchPriority={playing ? "high" : "auto"}
              crossOrigin={effectiveCors}
              referrerPolicy="no-referrer"
              onLoad={(e) => handleImgLoad(e.currentTarget, logo)}
              onError={() => handleImgError(logo)}
              ref={(el) => {
                if (el && el.complete && el.naturalWidth && (!nat || nat.url !== logo)) {
                  handleImgLoad(el, logo);
                }
              }}
            />
          </span>
        </>
      )}
      {!logo && (
        <span className="art-glyph">
          {Icon ? (
            <Icon strokeWidth={1.7} style={{ width: "46%", height: "46%" }} />
          ) : (
            <span
              className="art-monogram font-display font-bold uppercase leading-none tracking-tight"
              style={{ fontSize: isSized ? `${Math.max(12, Math.ceil(size * 0.38))}px` : "round(up, 38cqw, 1px)" }}
            >
              {initials(s.name)}
            </span>
          )}
        </span>
      )}
    </div>
  );
});

function Motion() {
  return (
    <>
      <span className="art-blob a" />
      <span className="art-blob b" />
      {[0, 1, 2].map((i) => (
        <span key={i} className="art-ring" style={{ ["--i" as string]: i }} />
      ))}
    </>
  );
}
