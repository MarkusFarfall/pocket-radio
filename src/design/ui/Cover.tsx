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
}: {
  s: CoverSource;
  size?: number | "fill";
  className?: string;
  /** процент скругления (по умолчанию 24%) */
  radius?: number;
  playing?: boolean;
  /** кольца/блики, как в плеере */
  motion?: boolean;
}) {
  const cleanLogo = artworkUrl(s.logo);
  const [nat, setNat] = useState<{ url: string; w: number } | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const logo = cleanLogo && rejected !== cleanLogo ? cleanLogo : undefined;
  const fallbackGlyph =
    s.icon ||
    (s.kind === "vod" || /подкаст|podcast|музык|music|альбом|album/i.test(`${s.genre ?? ""}`) ? "g:music2" : undefined);
  const Icon = glyphIcon(fallbackGlyph);
  const natW = nat && nat.url === logo ? nat.w : null;
  const big = natW !== null && natW >= HI_RES;

  const handleImgLoad = (el: HTMLImageElement, url: string) => {
    if (el.naturalWidth < 2 || el.naturalHeight < 2 || isGeneratedWaveformCover(el)) {
      setRejected(url);
      return;
    }
    if (!nat || nat.url !== url) {
      setNat({ url, w: el.naturalWidth });
    }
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
    <div className={cn("art", className)} style={style} data-playing={playing ? "true" : "false"} data-lowres={logo && !big ? "true" : undefined}>
      {motion && <Motion />}
      {logo && big && (
        <img
          className="art-full"
          src={logo}
          alt=""
          loading="lazy"
          crossOrigin={corsAttr(logo)}
          referrerPolicy="no-referrer"
          onLoad={(e) => handleImgLoad(e.currentTarget, logo)}
          onError={() => setRejected(logo)}
        />
      )}
      {logo && !big && (
        <>
          <img className="art-bg" src={logo} alt="" aria-hidden loading="lazy" crossOrigin={corsAttr(logo)} referrerPolicy="no-referrer" />
          <span className="art-plate" style={{ width: `min(58%, ${Math.max(natW ?? 64, 32) * 2}px)` }}>
            <img
              src={logo}
              alt=""
              loading="lazy"
              crossOrigin={corsAttr(logo)}
              referrerPolicy="no-referrer"
              onLoad={(e) => handleImgLoad(e.currentTarget, logo)}
              onError={() => setRejected(logo)}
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
            <span className="font-display font-bold uppercase leading-none tracking-tight" style={{ fontSize: "38cqw" }}>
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
