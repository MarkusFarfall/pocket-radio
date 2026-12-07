import { useSyncExternalStore } from "react";
import { markSyncKey } from "../lib/syncBus";
import { prefDocKey } from "../lib/syncKeys";

/**
 * Настройки внешнего вида Tint. Всё сводится к атрибутам и переменным на <html>:
 *   .dark                    — тёмная тема (ключ localStorage "radio.theme": light | dark | system)
 *   --tint-h                 — оттенок интерфейса (по станции или фиксированный)
 *   --rs                     — множитель скруглений
 *   data-motion="off|on"     — «меньше анимаций»
 *   html font-size           — размер интерфейса
 *   data-art="rings|drift|still" — движение обложки в плеере
 */
export type ThemeMode = "light" | "dark" | "system";
export type ArtMotion = "rings" | "drift" | "still";

export interface Appearance {
  mode: ThemeMode;
  /** null — цвет берётся у играющей станции; число — фиксированный оттенок */
  accentHue: number | null;
  radius: 0.5 | 1 | 1.5;
  fontSize: 15 | 16 | 17;
  artMotion: ArtMotion;
  reduceMotion: boolean;
  tintByStation: boolean;
}

const APPEARANCE_KEY = "radio.appearance";
const THEME_KEY = "radio.theme";
const FALLBACK_HUE = 118;

export const DEFAULT_APPEARANCE: Appearance = {
  mode: "system",
  accentHue: null,
  radius: 1,
  fontSize: 16,
  artMotion: "rings",
  reduceMotion: false,
  tintByStation: true,
};

export const ACCENT_PRESETS: { name: string; hue: number }[] = [
  { name: "Лайм", hue: 118 },
  { name: "Коралл", hue: 35 },
  { name: "Янтарь", hue: 80 },
  { name: "Бирюза", hue: 190 },
  { name: "Лазурь", hue: 245 },
  { name: "Фиолет", hue: 305 },
  { name: "Роза", hue: 350 },
];

export function normalizeAppearance(raw: unknown): Appearance {
  const v = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const mode: ThemeMode = v.mode === "light" || v.mode === "dark" || v.mode === "system" ? v.mode : DEFAULT_APPEARANCE.mode;
  const accentHue =
    v.accentHue === null
      ? null
      : typeof v.accentHue === "number" && Number.isFinite(v.accentHue)
        ? ((Math.round(v.accentHue) % 360) + 360) % 360
        : DEFAULT_APPEARANCE.accentHue;
  const radius: 0.5 | 1 | 1.5 = v.radius === 0.5 || v.radius === 1 || v.radius === 1.5 ? v.radius : DEFAULT_APPEARANCE.radius;
  const fontSize: 15 | 16 | 17 = v.fontSize === 15 || v.fontSize === 16 || v.fontSize === 17 ? v.fontSize : DEFAULT_APPEARANCE.fontSize;
  const artMotion: ArtMotion = v.artMotion === "rings" || v.artMotion === "drift" || v.artMotion === "still" ? v.artMotion : DEFAULT_APPEARANCE.artMotion;
  const reduceMotion = typeof v.reduceMotion === "boolean" ? v.reduceMotion : DEFAULT_APPEARANCE.reduceMotion;
  const tintByStation = typeof v.tintByStation === "boolean" ? v.tintByStation : DEFAULT_APPEARANCE.tintByStation;
  return { mode, accentHue, radius, fontSize, artMotion, reduceMotion, tintByStation };
}

function readStoredAppearance(): Appearance {
  try {
    const raw = localStorage.getItem(APPEARANCE_KEY);
    if (raw) return normalizeAppearance(JSON.parse(raw));
    const legacyMode = localStorage.getItem(THEME_KEY);
    if (legacyMode === "light" || legacyMode === "dark" || legacyMode === "system") {
      return { ...DEFAULT_APPEARANCE, mode: legacyMode };
    }
  } catch {
    /* приватный режим */
  }
  return { ...DEFAULT_APPEARANCE };
}

function persistAppearance(next: Appearance) {
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(next));
    localStorage.setItem(THEME_KEY, next.mode);
  } catch {
    /* приватный режим */
  }
}

let state: Appearance = readStoredAppearance();
let stationHue: number | null = null;
const subs = new Set<() => void>();

function systemDark() {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolvedTheme(mode: ThemeMode = state.mode): "light" | "dark" {
  return mode === "dark" || (mode === "system" && systemDark()) ? "dark" : "light";
}

function apply() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const dark = resolvedTheme() === "dark";
  root.classList.toggle("dark", dark);
  const hue = state.accentHue ?? (state.tintByStation && stationHue != null ? stationHue : FALLBACK_HUE);
  root.style.setProperty("--tint-h", String(hue));
  root.style.setProperty("--rs", String(state.radius));
  root.style.fontSize = state.fontSize + "px";
  root.dataset.motion = state.reduceMotion ? "off" : "on";
  root.dataset.art = state.artMotion;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", dark ? "#0d0e0b" : "#f1efe8");
}

export function getAppearance(): Appearance {
  return state;
}

export function setAppearance(patch: Partial<Appearance>, opts?: { sync?: boolean }) {
  state = normalizeAppearance({ ...state, ...patch });
  persistAppearance(state);
  if (opts?.sync !== false) markSyncKey(prefDocKey("appearance"));
  apply();
  subs.forEach((f) => f());
}

/** Вызывайте при смене текущей станции: интерфейс плавно перекрасится. */
export function setStationHue(hue: number | null) {
  if (stationHue === hue) return;
  stationHue = hue;
  apply();
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
    () => state
  );
}

export function useResolvedTheme(): "light" | "dark" {
  const a = useAppearance();
  return resolvedTheme(a.mode);
}

export function initTheme() {
  apply();
  if (typeof matchMedia !== "undefined") {
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      if (state.mode === "system") {
        apply();
        subs.forEach((f) => f());
      }
    });
  }
}
