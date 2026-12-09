import { useEffect, useRef } from "react";
import type { Rgb } from "./engine/globeEngine";

/**
 * Единый визуальный язык с Tint / DynamicBG: глобус не хранит палитру сам,
 * а читает CSS-токены хоста:  --tint (основной), --tint-2 (вторичный), --bg-0 (фон сцены).
 * Любая смена сцены DynamicBG (CSS-переменные, класс на <html>, событие `pocket:tint`) перекрашивает
 * океаны, контуры, свечение городов и атмосферу — без перезагрузки текстур.
 */

export interface ThemeTokens {
  tint: Rgb;
  tint2: Rgb;
  bg: Rgb;
}

let probe: CanvasRenderingContext2D | null = null;

/** Любой валидный CSS-цвет (hex, rgb, hsl, oklch, color-mix …) → [r,g,b] в 0..1. */
export function parseCssColor(input: string): Rgb | null {
  const s = input.trim();
  if (!s) return null;
  probe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!probe) return null;
  probe.fillStyle = "#010203";
  probe.fillStyle = s;
  if (probe.fillStyle === "#010203" && s.toLowerCase() !== "#010203") return null;
  probe.clearRect(0, 0, 1, 1);
  probe.fillRect(0, 0, 1, 1);
  const d = probe.getImageData(0, 0, 1, 1).data;
  return [d[0] / 255, d[1] / 255, d[2] / 255];
}

const FALLBACK: ThemeTokens = {
  tint: [0.43, 0.91, 0.85],
  tint2: [0.55, 0.58, 1],
  bg: [0.02, 0.03, 0.05],
};

export function readTokens(el: Element): ThemeTokens {
  const cs = getComputedStyle(el);
  const get = (name: string, fb: Rgb) => parseCssColor(cs.getPropertyValue(name)) ?? fb;
  return { tint: get("--tint", FALLBACK.tint), tint2: get("--tint-2", FALLBACK.tint2), bg: get("--bg-0", FALLBACK.bg) };
}

const diff = (a: Rgb, b: Rgb) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

export function useThemeTokens(ref: React.RefObject<HTMLElement | null>, onChange: (t: ThemeTokens) => void, enabled = true) {
  const cb = useRef(onChange);
  cb.current = onChange;

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let last: ThemeTokens | null = null;
    const read = () => {
      if (document.hidden) return;
      const t = readTokens(el);
      if (!last || diff(t.tint, last.tint) + diff(t.tint2, last.tint2) + diff(t.bg, last.bg) > 0.004) {
        last = t;
        cb.current(t);
      }
    };
    read();
    // CSS-переходы @property --tint дают плавные промежуточные значения → опрос 5 Гц + взгляд на события
    const iv = window.setInterval(read, 200);
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-scene"] });
    window.addEventListener("pocket:tint", read);
    return () => {
      clearInterval(iv);
      mo.disconnect();
      window.removeEventListener("pocket:tint", read);
    };
  }, [ref, enabled]);
}
