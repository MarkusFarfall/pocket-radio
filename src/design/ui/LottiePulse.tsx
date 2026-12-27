import { useEffect, useRef } from "react";
import { cn } from "../../utils/cn";

/** Компактная Lottie-анимация пульсирующих радиоволн (After Effects JSON). */
const RADIO_WAVES_LOTTIE = {
  v: "5.7.4",
  fr: 30,
  ip: 0,
  op: 60,
  w: 80,
  h: 80,
  nm: "radio-waves",
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: "ring-1",
      sr: 1,
      ks: {
        o: { a: 1, k: [{ t: 0, s: [85] }, { t: 59, s: [0] }] },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [40, 40, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 1, k: [{ t: 0, s: [35, 35, 100] }, { t: 59, s: [120, 120, 100] }] },
      },
      shapes: [
        {
          ty: "el",
          p: { a: 0, k: [0, 0] },
          s: { a: 0, k: [48, 48] },
          nm: "circle",
        },
        {
          ty: "st",
          c: { a: 0, k: [0.46, 0.72, 1, 1] },
          o: { a: 0, k: 100 },
          w: { a: 0, k: 3 },
          lc: 2,
          lj: 2,
          nm: "stroke",
        },
      ],
      ip: 0,
      op: 60,
      st: 0,
    },
    {
      ddd: 0,
      ind: 2,
      ty: 4,
      nm: "ring-2",
      sr: 1,
      ks: {
        o: { a: 1, k: [{ t: 0, s: [0] }, { t: 20, s: [80] }, { t: 59, s: [0] }] },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [40, 40, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 1, k: [{ t: 20, s: [35, 35, 100] }, { t: 59, s: [110, 110, 100] }] },
      },
      shapes: [
        {
          ty: "el",
          p: { a: 0, k: [0, 0] },
          s: { a: 0, k: [48, 48] },
          nm: "circle",
        },
        {
          ty: "st",
          c: { a: 0, k: [0.46, 0.72, 1, 1] },
          o: { a: 0, k: 100 },
          w: { a: 0, k: 2.5 },
          lc: 2,
          lj: 2,
          nm: "stroke",
        },
      ],
      ip: 0,
      op: 60,
      st: 0,
    },
  ],
};

/** Ленивая Lottie-подсветка для пустых состояний (lottie_light подгружается только при монтировании). */
export function LottiePulse({ className, size = 72 }: { className?: string; size?: number }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    let anim: { destroy: () => void } | null = null;
    const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    void import("lottie-web/build/player/lottie_light").then((mod) => {
      if (cancelled || !ref.current) return;
      const lottie = mod.default ?? mod;
      anim = lottie.loadAnimation({
        container: ref.current,
        renderer: "svg",
        loop: true,
        autoplay: true,
        animationData: RADIO_WAVES_LOTTIE,
      });
    });

    return () => {
      cancelled = true;
      anim?.destroy();
    };
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={cn("pointer-events-none select-none", className)}
    />
  );
}
