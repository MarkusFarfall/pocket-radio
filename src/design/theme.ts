import { useSyncExternalStore } from "react";
import { markSyncKey } from "../lib/syncBus";
import { prefDocKey } from "../lib/syncKeys";
import { safeStorage } from "../lib/safeStorage";

/**
 * Настройки внешнего вида Tint + движок синхронизации палитр Динамического фона.
 * Всё сводится к атрибутам и переменным на <html>:
 *   .dark                        — тёмная тема (ключ localStorage "radio.theme": light | dark | system)
 *   --tint-h                     — оттенок интерфейса (по станции, фиксированный или из палитры фона)
 *   --rs                         — множитель скруглений
 *   data-motion="off|on"         — «меньше анимаций»
 *   data-dynbg="on|off"          — адаптивные полупрозрачные стеклянные поверхности под динамический фон
 *   --dyn-veil                   — плотность вуали для читаемости текста поверх шейдера
 *   html font-size               — размер интерфейса
 *   data-art="rings|drift|still" — движение обложки в плеере
 */
export type ThemeMode = "light" | "dark" | "system";
export type ArtMotion = "rings" | "drift" | "still";
export type DynamicBgSceneId = "mesh" | "aurora" | "pulsar" | "terrain" | "vinyl";
export type DynamicBgScope = "everywhere" | "stage";
export type DynamicBgQuality = "auto" | "high" | "medium" | "low";
export type PulsarShapeMode = "auto" | "sphere" | "galaxy" | "torus";
export type MeshPresetMode = "obsidian" | "silk" | "contour";

export interface DynamicBgPalette {
  id: string;
  name: string;
  hint: string;
  bg: string;
  bgAlt: string;
  primary: string;
  secondary: string;
  accent: string;
  /** Оттенок OKLCH (0..360) для синхронизации --tint-h всего интерфейса */
  hue: number;
  isLight: boolean;
}

export interface Appearance {
  mode: ThemeMode;
  /** null — цвет берётся у играющей станции; число — фиксированный оттенок */
  accentHue: number | null;
  radius: 0.5 | 1 | 1.5;
  fontSize: 15 | 16 | 17;
  artMotion: ArtMotion;
  reduceMotion: boolean;
  /** Аудит v2 A11Y-17: true — пользователь сам двигал тумблер, false — значение по умолчанию */
  reduceMotionTouched?: boolean;
  tintByStation: boolean;

  /** Включён ли живой аудио-реактивный фон */
  dynamicBg: boolean;
  /** Выбранная сцена визуализации (архитектура готова к добавлению новых сцен) */
  dynamicBgScene: DynamicBgSceneId;
  /** "station" — автоматическая палитра от станции/темы, либо id из DYNAMIC_BG_PALETTES */
  dynamicBgPalette: string;
  /** Синхронизировать ли оттенок и тему интерфейса с выбранной палитрой фона */
  dynamicBgSyncTheme: boolean;
  /** Где показывать: везде под интерфейсом + в плеере, или только в полноэкранном плеере */
  dynamicBgScope: DynamicBgScope;
  /** Яркость/насыщенность динамического фона под интерфейсом (0.25..1) */
  dynamicBgIntensity: number;
  /** Размытость «стекла» интерфейса над живым фоном (0..100 → 4..20px, 0 = почти глухие панели) */
  dynamicBgBlur: number;
  /** Чувствительность реакции на звук и биты (0.3..2.2) */
  dynamicBgReactivity: number;
  /** Режим качества рендера: автооптимизация по FPS или ручной уровень */
  dynamicBgQuality: DynamicBgQuality;
  dynamicBgFps: "auto" | 30 | 60;
  /** Форма 3D-облака в сцене «Пульсар» */
  dynamicBgPulsarShape: PulsarShapeMode;
  dynamicBgMeshPreset: MeshPresetMode;
}

const APPEARANCE_KEY = "radio.appearance";
const THEME_KEY = "radio.theme";
const FALLBACK_HUE = 268;

export const DYNAMIC_BG_SCENES: {
  id: DynamicBgSceneId;
  name: string;
  badge: string;
  desc: string;
}[] = [
  {
    id: "mesh",
    name: "Mesh Gradient",
    badge: "Шейдер · Зерно",
    desc: "Плавные объёмные переливы из цветов станции с тонким плёночным зерном, реакцией на бас и мягким параллаксом курсора.",
  },
  {
    id: "aurora",
    name: "Жидкая Аврора",
    badge: "Шейдер FBM",
    desc: "Шёлковые потоки северного сияния с гравитационной линзой курсора, волнами от касаний и мягким дыханием под бас.",
  },
  {
    id: "pulsar",
    name: "Пульсар",
    badge: "3D-частицы · Bloom",
    desc: "Облако из десятков тысяч светящихся частиц: сфера, галактика и тор-узел, ударные волны в бит и живое свечение.",
  },
  {
    id: "terrain",
    name: "Неоновый ландшафт",
    badge: "3D-сетка · Синтвейв",
    desc: "Полёт над 3D-долиной к полосатому солнцу: хребты растут в такт реальному спектру частот, а касания пускают волну по рельефу.",
  },
  {
    id: "vinyl",
    name: "Виниловый резонанс",
    badge: "Киматика · GLSL",
    desc: "Узоры стоячих волн Хладни на вращающихся дорожках винила: бас раскачивает ядро, а средние и высокие сплетают фигуры.",
  },
];

export const DYNAMIC_BG_PALETTES: DynamicBgPalette[] = [
  {
    id: "midnight-vinyl",
    name: "Полуночный винил",
    hint: "Индиго и циан",
    bg: "#07080f",
    bgAlt: "#111428",
    primary: "#7c5cff",
    secondary: "#22d3ee",
    accent: "#f43f5e",
    hue: 282,
    isLight: false,
  },
  {
    id: "cyberpunk",
    name: "Киберпанк",
    hint: "Неоновый пурпур",
    bg: "#06040d",
    bgAlt: "#170824",
    primary: "#ff2a6d",
    secondary: "#05d9e8",
    accent: "#d1f7ff",
    hue: 352,
    isLight: false,
  },
  {
    id: "emerald-club",
    name: "Изумрудный клуб",
    hint: "Мята и лайм",
    bg: "#040d0a",
    bgAlt: "#0a211b",
    primary: "#10b981",
    secondary: "#06b6d4",
    accent: "#a3e635",
    hue: 162,
    isLight: false,
  },
  {
    id: "solaris-gold",
    name: "Золото Соляриса",
    hint: "Тёплый янтарь",
    bg: "#0d0907",
    bgAlt: "#1f1510",
    primary: "#f59e0b",
    secondary: "#fb7185",
    accent: "#fde68a",
    hue: 72,
    isLight: false,
  },
  {
    id: "crimson-studio",
    name: "Алая студия",
    hint: "Рубин и закат",
    bg: "#0d0609",
    bgAlt: "#210e16",
    primary: "#e11d48",
    secondary: "#f97316",
    accent: "#fda4af",
    hue: 22,
    isLight: false,
  },
  {
    id: "vapor-dusk",
    name: "Неоновый закат",
    hint: "Фуксия и кобальт",
    bg: "#0c0617",
    bgAlt: "#1c1033",
    primary: "#ec4899",
    secondary: "#3b82f6",
    accent: "#a855f7",
    hue: 328,
    isLight: false,
  },
  {
    id: "polar-ice",
    name: "Северный лёд",
    hint: "Кристалл и сапфир",
    bg: "#040914",
    bgAlt: "#0d1b38",
    primary: "#60a5fa",
    secondary: "#80ffdb",
    accent: "#c4b5fd",
    hue: 235,
    isLight: false,
  },
  {
    id: "arctic-glass",
    name: "Арктическое стекло",
    hint: "Светлый сапфир",
    bg: "#eef2f9",
    bgAlt: "#dfe7f5",
    primary: "#4f46e5",
    secondary: "#0ea5e9",
    accent: "#ec4899",
    hue: 262,
    isLight: true,
  },
  {
    id: "warm-dawn",
    name: "Солнечный рассвет",
    hint: "Светлый персик",
    bg: "#f6efe6",
    bgAlt: "#ebe0cf",
    primary: "#ea580c",
    secondary: "#f59e0b",
    accent: "#db2777",
    hue: 48,
    isLight: true,
  },
];

export const DEFAULT_APPEARANCE: Appearance = {
  mode: "system",
  accentHue: null,
  radius: 1,
  fontSize: 16,
  artMotion: "rings",
  reduceMotion: false,
  tintByStation: true,
  dynamicBg: false,
  dynamicBgScene: "mesh",
  dynamicBgPalette: "station",
  dynamicBgSyncTheme: true,
  dynamicBgScope: "everywhere",
  dynamicBgIntensity: 0.72,
  dynamicBgBlur: 70,
  dynamicBgReactivity: 1.15,
  dynamicBgQuality: "auto",
  dynamicBgFps: "auto",
  dynamicBgPulsarShape: "auto",
  dynamicBgMeshPreset: "obsidian",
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

const clampNum = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const VALID_PALETTE_IDS = new Set(["station", ...DYNAMIC_BG_PALETTES.map((p) => p.id)]);

/** Перевод HSL (h: 0..360, s: 0..1, l: 0..1) в #rrggbb для плавной генерации палитры от оттенка станции. */
function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0,
    g = 0,
    b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const hex = (n: number) =>
    Math.round(clampNum((n + m) * 255, 0, 255))
      .toString(16)
      .padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/** Приближённый сдвиг OKLCH-оттенка в градусы цветового круга HSL, чтобы шейдер совпадал с --tint-h. */
function oklchHueToCssDeg(oklchHue: number): number {
  return (((oklchHue - 28) % 360) + 360) % 360;
}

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
  const reduceMotionTouched = typeof v.reduceMotionTouched === "boolean" ? v.reduceMotionTouched : false;
  const tintByStation = typeof v.tintByStation === "boolean" ? v.tintByStation : DEFAULT_APPEARANCE.tintByStation;

  const dynamicBg = typeof v.dynamicBg === "boolean" ? v.dynamicBg : DEFAULT_APPEARANCE.dynamicBg;
  const dynamicBgScene: DynamicBgSceneId =
    v.dynamicBgScene === "mesh" ||
    v.dynamicBgScene === "aurora" ||
    v.dynamicBgScene === "pulsar" ||
    v.dynamicBgScene === "terrain" ||
    v.dynamicBgScene === "vinyl"
      ? v.dynamicBgScene
      : DEFAULT_APPEARANCE.dynamicBgScene;
  const dynamicBgPalette =
    typeof v.dynamicBgPalette === "string" && VALID_PALETTE_IDS.has(v.dynamicBgPalette)
      ? v.dynamicBgPalette
      : DEFAULT_APPEARANCE.dynamicBgPalette;
  const dynamicBgSyncTheme =
    typeof v.dynamicBgSyncTheme === "boolean" ? v.dynamicBgSyncTheme : DEFAULT_APPEARANCE.dynamicBgSyncTheme;
  const dynamicBgScope: DynamicBgScope =
    v.dynamicBgScope === "everywhere" || v.dynamicBgScope === "stage" ? v.dynamicBgScope : DEFAULT_APPEARANCE.dynamicBgScope;
  const dynamicBgIntensity =
    typeof v.dynamicBgIntensity === "number" && Number.isFinite(v.dynamicBgIntensity)
      ? clampNum(Math.round(v.dynamicBgIntensity * 100) / 100, 0.25, 1)
      : DEFAULT_APPEARANCE.dynamicBgIntensity;
  const dynamicBgBlur =
    typeof v.dynamicBgBlur === "number" && Number.isFinite(v.dynamicBgBlur)
      ? clampNum(Math.round(v.dynamicBgBlur), 0, 100)
      : DEFAULT_APPEARANCE.dynamicBgBlur;
  const dynamicBgReactivity =
    typeof v.dynamicBgReactivity === "number" && Number.isFinite(v.dynamicBgReactivity)
      ? clampNum(Math.round(v.dynamicBgReactivity * 100) / 100, 0.3, 2.2)
      : DEFAULT_APPEARANCE.dynamicBgReactivity;
  const dynamicBgQuality: DynamicBgQuality =
    v.dynamicBgQuality === "auto" ||
    v.dynamicBgQuality === "high" ||
    v.dynamicBgQuality === "medium" ||
    v.dynamicBgQuality === "low"
      ? v.dynamicBgQuality
      : DEFAULT_APPEARANCE.dynamicBgQuality;
  const dynamicBgPulsarShape: PulsarShapeMode =
    v.dynamicBgPulsarShape === "auto" ||
    v.dynamicBgPulsarShape === "sphere" ||
    v.dynamicBgPulsarShape === "galaxy" ||
    v.dynamicBgPulsarShape === "torus"
      ? v.dynamicBgPulsarShape
      : DEFAULT_APPEARANCE.dynamicBgPulsarShape;
  const dynamicBgMeshPreset: MeshPresetMode =
    v.dynamicBgMeshPreset === "obsidian" ||
    v.dynamicBgMeshPreset === "silk" ||
    v.dynamicBgMeshPreset === "contour"
      ? v.dynamicBgMeshPreset
      : DEFAULT_APPEARANCE.dynamicBgMeshPreset;

  return {
    mode,
    accentHue,
    radius,
    fontSize,
    artMotion,
    reduceMotion,
    reduceMotionTouched,
    tintByStation,
    dynamicBg,
    dynamicBgScene,
    dynamicBgPalette,
    dynamicBgSyncTheme,
    dynamicBgScope,
    dynamicBgIntensity,
    dynamicBgBlur,
    dynamicBgReactivity,
    dynamicBgQuality,
    dynamicBgFps: v.dynamicBgFps === 60 || v.dynamicBgFps === 30 ? v.dynamicBgFps : "auto",
    dynamicBgPulsarShape,
    dynamicBgMeshPreset,
  };
}

function readStoredAppearance(): Appearance {
  try {
    const raw = safeStorage.getItem(APPEARANCE_KEY);
    if (raw) return normalizeAppearance(JSON.parse(raw));
    const legacyMode = safeStorage.getItem(THEME_KEY);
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
    safeStorage.setItem(APPEARANCE_KEY, JSON.stringify(next));
    safeStorage.setItem(THEME_KEY, next.mode);
  } catch {
    /* приватный режим */
  }
}

let state: Appearance = readStoredAppearance();
let stationHue: number | null = null;
let hueRafId = 0;
let cachedPaletteKey = "";
let cachedPalette: DynamicBgPalette | null = null;
const subs = new Set<() => void>();

function systemDark() {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolvedTheme(mode: ThemeMode = state.mode): "light" | "dark" {
  return mode === "dark" || (mode === "system" && systemDark()) ? "dark" : "light";
}

export function effectiveAccentHue(ap: Appearance = state): number {
  if (ap.dynamicBg && ap.dynamicBgSyncTheme && ap.dynamicBgPalette !== "station") {
    const named = DYNAMIC_BG_PALETTES.find((p) => p.id === ap.dynamicBgPalette);
    if (named) return named.hue;
  }
  return ap.accentHue ?? (ap.tintByStation && stationHue != null ? stationHue : FALLBACK_HUE);
}

/** Вычисляет целевую цветовую палитру шейдера, согласованную с текущей станцией и светлой/тёмной темой интерфейса. */
export function resolveDynamicPalette(ap: Appearance = state): DynamicBgPalette {
  const isLightTheme = resolvedTheme(ap.mode) === "light";
  if (ap.dynamicBgPalette !== "station") {
    const found = DYNAMIC_BG_PALETTES.find((p) => p.id === ap.dynamicBgPalette);
    if (found) {
      // Если тема интерфейса переключена пользователем вручную в противоположную полярность — мягко адаптируем подложку, сохраняя характерные акценты палитры!
      if (found.isLight !== isLightTheme) {
        const deg = oklchHueToCssDeg(found.hue);
        return {
          ...found,
          bg: isLightTheme ? hslToHex(deg, 0.28, 0.94) : hslToHex(deg, 0.38, 0.05),
          bgAlt: isLightTheme ? hslToHex((deg + 24) % 360, 0.34, 0.88) : hslToHex((deg + 24) % 360, 0.44, 0.11),
          isLight: isLightTheme,
        };
      }
      return found;
    }
  }

  const okHue = ap.accentHue ?? (ap.tintByStation && stationHue != null ? stationHue : FALLBACK_HUE);
  const h = oklchHueToCssDeg(okHue);
  const h2 = (h + 52) % 360;
  const h3 = (h + 312) % 360;

  if (isLightTheme) {
    return {
      id: "station",
      name: "По станции",
      hint: "Светлая тема",
      bg: hslToHex(h, 0.24, 0.94),
      bgAlt: hslToHex(h2, 0.32, 0.88),
      primary: hslToHex(h, 0.82, 0.52),
      secondary: hslToHex(h2, 0.84, 0.48),
      accent: hslToHex(h3, 0.82, 0.56),
      hue: okHue,
      isLight: true,
    };
  }

  return {
    id: "station",
    name: "По станции",
    hint: "Тёмная тема",
    bg: hslToHex(h, 0.42, 0.045),
    bgAlt: hslToHex(h2, 0.46, 0.105),
    primary: hslToHex(h, 0.88, 0.62),
    secondary: hslToHex(h2, 0.88, 0.56),
    accent: hslToHex(h3, 0.9, 0.66),
    hue: okHue,
    isLight: false,
  };
}

function apply() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const dark = resolvedTheme() === "dark";
  root.classList.toggle("dark", dark);
  const hue = effectiveAccentHue(state);
  root.style.setProperty("--tint-h", String(hue));
  root.style.setProperty("--rs", String(state.radius));
  root.style.fontSize = state.fontSize + "px";
  // Аудит v2 A11Y-17: «auto» уважает системный prefers-reduced-motion, пока пользователь не трогал тумблер
  root.dataset.motion = state.reduceMotion ? "off" : state.reduceMotionTouched ? "on" : "auto";
  root.dataset.art = state.artMotion;

  const shellDynActive = state.dynamicBg && state.dynamicBgScope === "everywhere";
  root.dataset.dynbg = shellDynActive ? "on" : "off";
  if (state.dynamicBg) {
    const pal = resolveDynamicPalette(state);
    root.style.setProperty("--dyn-intensity", String(state.dynamicBgIntensity));
    // Размытость «стекла» интерфейса над живым фоном: один CSS-параметр вместо десятков
    // backdrop-фильтров — композитор платит один раз, а слайдер в настройках рулит всем стеклом.
    const blurPx = state.reduceMotion ? Math.min(8, 4 + (state.dynamicBgBlur / 100) * 8) : 4 + (state.dynamicBgBlur / 100) * 16;
    root.style.setProperty("--bg-blur", `${Math.round(blurPx)}px`);
    // Чем выше интенсивность фона, тем прозрачнее вуаль, но с гарантированным порогом контраста для текста
    const veilAlpha = dark
      ? clampNum(0.62 - state.dynamicBgIntensity * 0.34, 0.24, 0.65)
      : clampNum(0.68 - state.dynamicBgIntensity * 0.32, 0.32, 0.72);
    root.style.setProperty("--dyn-veil", veilAlpha.toFixed(3));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", pal.bg);
  } else {
    root.style.removeProperty("--dyn-intensity");
    root.style.removeProperty("--dyn-veil");
    root.style.removeProperty("--bg-blur");
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#0d0e0b" : "#f1efe8");
  }
}

export function getAppearance(): Appearance {
  return state;
}

export function setAppearance(patch: Partial<Appearance>, opts?: { sync?: boolean }) {
  const nextRaw: Partial<Appearance> = { ...state, ...patch };
  // Если пользователь выбирает именованную палитру при включённой синхронизации темы (и не меняет mode в том же вызове) —
  // плавно переключаем светлую/тёмную тему под характер выбранной палитры!
  const syncTheme = nextRaw.dynamicBgSyncTheme ?? state.dynamicBgSyncTheme;
  if (patch.dynamicBgPalette && patch.dynamicBgPalette !== "station" && patch.mode === undefined && syncTheme) {
    const chosen = DYNAMIC_BG_PALETTES.find((p) => p.id === patch.dynamicBgPalette);
    if (chosen) {
      nextRaw.mode = chosen.isLight ? "light" : "dark";
    }
  }
  state = normalizeAppearance(nextRaw);
  persistAppearance(state);
  if (opts?.sync !== false) markSyncKey(prefDocKey("appearance"));
  apply();
  subs.forEach((f) => f());
}

function getPaletteSnapshot(): DynamicBgPalette {
  const isLightTheme = resolvedTheme(state.mode) === "light";
  const okHue = state.accentHue ?? (state.tintByStation && stationHue != null ? stationHue : FALLBACK_HUE);
  const key = `${state.dynamicBgPalette}|${isLightTheme ? 1 : 0}|${okHue}`;
  if (cachedPalette && cachedPaletteKey === key) return cachedPalette;
  cachedPaletteKey = key;
  cachedPalette = resolveDynamicPalette(state);
  return cachedPalette;
}

/** Вызывайте при смене текущей станции: интерфейс и динамический фон плавно перекрасятся без блокировки кадра клика. */
export function setStationHue(hue: number | null) {
  if (stationHue === hue) return;
  stationHue = hue;
  if (typeof window === "undefined") {
    apply();
    return;
  }
  if (hueRafId) cancelAnimationFrame(hueRafId);
  hueRafId = requestAnimationFrame(() => {
    hueRafId = 0;
    apply();
    if (state.dynamicBg && state.dynamicBgPalette === "station") {
      getPaletteSnapshot();
      subs.forEach((f) => f());
    }
  });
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

export function useDynamicPalette(): DynamicBgPalette {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    getPaletteSnapshot,
    getPaletteSnapshot
  );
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
