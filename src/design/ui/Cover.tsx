import { memo, useState } from "react";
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

/**
 * Обложка станции — рассчитана на ЛОГОТИПЫ НИЗКОГО КАЧЕСТВА (у интернет-радио они обычно 48–128 px).
 *   • логотип ≥ 220 px            → на всю плитку (cover)
 *   • логотип меньше              → маленькая плашка нативного размера (растяжение не более ×2)
 *                                   поверх размытой копии самого логотипа и фона цвета станции
 *   • логотипа нет / не загрузился → значок из набора (icon: "g:…") или инициалы
 * API совместим с `Cover` старого проекта: <Cover s={station} size={56} />.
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
  const [nat, setNat] = useState<number | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const logo = s.logo && failed !== s.logo ? s.logo : undefined;
  const Icon = glyphIcon(s.icon);
  const big = nat !== null && nat >= HI_RES;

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
      {logo && big && <img className="art-full" src={logo} alt="" loading="lazy" onError={() => setFailed(logo)} />}
      {logo && !big && (
        <>
          <img className="art-bg" src={logo} alt="" aria-hidden loading="lazy" />
          <span className="art-plate" style={{ width: `min(58%, ${Math.max(nat ?? 64, 32) * 2}px)` }}>
            <img
              src={logo}
              alt=""
              loading="lazy"
              onLoad={(e) => setNat(e.currentTarget.naturalWidth)}
              onError={() => setFailed(logo)}
              ref={(el) => {
                if (el && el.complete && el.naturalWidth && nat === null) setNat(el.naturalWidth);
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
