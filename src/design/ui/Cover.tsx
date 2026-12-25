import { memo, useEffect, useState, useSyncExternalStore } from "react";
import { artworkUrl, isGeneratedWaveformCover } from "../../lib/artwork";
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
const artworkMetaCache = new Map<string, { w: number; h?: number; rejected: boolean }>();
const artworkMetaListeners = new Set<() => void>();
let artworkMetaVersion = 0;

function subscribeArtworkMeta(cb: () => void) {
  artworkMetaListeners.add(cb);
  return () => {
    artworkMetaListeners.delete(cb);
  };
}

function getArtworkMetaVersion() {
  return artworkMetaVersion;
}

function rememberArtworkMeta(url: string, entry: { w: number; h?: number; rejected: boolean }) {
  const prev = artworkMetaCache.get(url);
  if (prev && prev.w === entry.w && prev.rejected === entry.rejected) return;
  if (artworkMetaCache.has(url)) artworkMetaCache.delete(url);
  else if (artworkMetaCache.size >= ARTWORK_META_LIMIT) {
    const oldest = artworkMetaCache.keys().next().value;
    if (oldest !== undefined) artworkMetaCache.delete(oldest);
  }
  artworkMetaCache.set(url, entry);
  artworkMetaVersion++;
  artworkMetaListeners.forEach((fn) => fn());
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
  useSyncExternalStore(subscribeArtworkMeta, getArtworkMetaVersion, getArtworkMetaVersion);

  // Логотип: artworkUrl отсекает заглушки Archive (services/img — их отличает прокси
  // mode=cover по пустому телу), stationLogoFallback даёт сохранённый логотип или
  // favicon домена; proxiedLogoUrl переписывает gstatic/services-img через same-origin
  // прокси (без CORS-шума и с чистым canvas).
  const cleanLogo = proxiedLogoUrl(artworkUrl(s.logo) ?? stationLogoFallback(s)) ?? undefined;
  const cachedMeta = cleanLogo ? artworkMetaCache.get(cleanLogo) : undefined;
  const [nat, setNat] = useState<{ url: string; w: number; h?: number } | null>(() =>
    cleanLogo && cachedMeta && !cachedMeta.rejected ? { url: cleanLogo, w: cachedMeta.w } : null
  );
  const [corsFallbackUrl, setCorsFallbackUrl] = useState<string | null>(null);
  const [rejected, setRejected] = useState<string | null>(() =>
    cleanLogo && cachedMeta?.rejected ? cleanLogo : null
  );
  // Пока картинка едет — на плитке живёт мягкий шиммер; доехала — плавно проявляется.
  // Если метаданные уже в кеше (картинка проверена ранее) — считаем готовой сразу,
  // чтобы не мигать шиммером поверх уже загруженной картинки.
  const [ready, setReady] = useState(() => !!(cleanLogo && cachedMeta && !cachedMeta.rejected));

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
    if (cleanLogo && meta && !meta.rejected) {
      setReady(true);
    } else {
      setReady(false);
    }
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
      if (!nat || nat.url !== url) setNat({ url, w: known.w, h: known.h });
      setReady(true);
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
    if (!nat || nat.url !== url) {
      setNat({ url, w: el.naturalWidth, h: el.naturalHeight });
    }
    setReady(true);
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

  return (
    <div
      className={cn("art", glass && "art-glass", className)}
      style={style}
      data-playing={playing ? "true" : "false"}
      data-lowres={logo && !big ? "true" : undefined}
      data-has-full={logo && big ? "true" : undefined}
    >
      {motion && <Motion />}
      {logo && !ready && <span className="shimmer absolute inset-0 z-[1]" aria-hidden />}
      {logo && big && (
        <img
          key={effectiveCors ? "full-cors" : "full-plain"}
          className={cn("art-full", ready && "art-in")}
          src={logo}
          alt=""
          loading={imgLoading}
          decoding="async"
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
          <span className="art-plate" style={{ width: `min(58%, ${Math.max(natW ?? 64, 32) * 2}px)`, ...(plateRatio ? { aspectRatio: String(plateRatio) } : {}) }}>
            <img
              key={effectiveCors ? "plate-cors" : "plate-plain"}
              className={cn(ready && "art-in")}
              src={logo}
              alt=""
              decoding="async"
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
            <span className="art-monogram font-display font-bold uppercase leading-none tracking-tight" style={{ fontSize: "round(up, 38cqw, 1px)" }}>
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
