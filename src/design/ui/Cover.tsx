import { memo, useState } from "react";
import { artworkUrl, isGeneratedWaveformCover } from "../../lib/artwork";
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
}

/** Если у картинки натуральная ширина ≥ этого значения — считаем её «настоящей обложкой» и растягиваем на плитку. */
const HI_RES = 220;
const ARTWORK_META_LIMIT = 600;
const artworkMetaCache = new Map<string, { w: number; rejected: boolean }>();

function rememberArtworkMeta(url: string, entry: { w: number; rejected: boolean }) {
  if (artworkMetaCache.has(url)) artworkMetaCache.delete(url);
  else if (artworkMetaCache.size >= ARTWORK_META_LIMIT) {
    const oldest = artworkMetaCache.keys().next().value;
    if (oldest !== undefined) artworkMetaCache.delete(oldest);
  }
  artworkMetaCache.set(url, entry);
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
  const cleanLogo = artworkUrl(s.logo);
  const cachedMeta = cleanLogo ? artworkMetaCache.get(cleanLogo) : undefined;
  const [nat, setNat] = useState<{ url: string; w: number } | null>(() =>
    cleanLogo && cachedMeta && !cachedMeta.rejected ? { url: cleanLogo, w: cachedMeta.w } : null
  );
  const [rejected, setRejected] = useState<string | null>(() =>
    cleanLogo && cachedMeta?.rejected ? cleanLogo : null
  );
  const isRejected = !!(cleanLogo && (rejected === cleanLogo || cachedMeta?.rejected));
  const logo = cleanLogo && !isRejected ? cleanLogo : undefined;
  const fallbackGlyph =
    s.icon ||
    (s.kind === "vod" || /подкаст|podcast|музык|music|альбом|album/i.test(`${s.genre ?? ""}`) ? "g:music2" : undefined);
  const Icon = glyphIcon(fallbackGlyph);
  const natW = logo ? (nat && nat.url === logo ? nat.w : cachedMeta && !cachedMeta.rejected ? cachedMeta.w : null) : null;
  const big = natW !== null && natW >= HI_RES;

  const handleImgLoad = (el: HTMLImageElement, url: string) => {
    const known = artworkMetaCache.get(url);
    if (known) {
      if (known.rejected) {
        if (rejected !== url) setRejected(url);
        return;
      }
      if (!nat || nat.url !== url) setNat({ url, w: known.w });
      return;
    }
    if (el.naturalWidth < 2 || el.naturalHeight < 2 || isGeneratedWaveformCover(el)) {
      rememberArtworkMeta(url, { w: 0, rejected: true });
      setRejected(url);
      return;
    }
    rememberArtworkMeta(url, { w: el.naturalWidth, rejected: false });
    if (!nat || nat.url !== url) {
      setNat({ url, w: el.naturalWidth });
    }
  };

  const handleImgError = (url: string) => {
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
      {logo && big && (
        <img
          className="art-full"
          src={logo}
          alt=""
          loading="lazy"
          decoding="async"
          crossOrigin={corsAttr(logo)}
          referrerPolicy="no-referrer"
          onLoad={(e) => handleImgLoad(e.currentTarget, logo)}
          onError={() => handleImgError(logo)}
        />
      )}
      {logo && !big && (
        <>
          <img className="art-bg" src={logo} alt="" aria-hidden loading="lazy" decoding="async" crossOrigin={corsAttr(logo)} referrerPolicy="no-referrer" />
          <span className="art-plate" style={{ width: `min(58%, ${Math.max(natW ?? 64, 32) * 2}px)` }}>
            <img
              src={logo}
              alt=""
              loading="lazy"
              decoding="async"
              crossOrigin={corsAttr(logo)}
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
            <span className="art-monogram font-display font-bold uppercase leading-none tracking-tight" style={{ fontSize: "38cqw" }}>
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
