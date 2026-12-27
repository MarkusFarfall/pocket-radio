import type { DynamicBgPalette, MeshPresetMode, PulsarShapeMode } from "../../design/theme";

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface AudioFrame {
  sub: number;
  bass: number;
  mid: number;
  high: number;
  energy: number;
  beat: boolean;
  beatPower: number;
  pulse: number;
  playing: boolean;
  /** true если спектр читается из реального Web Audio AnalyserNode */
  liveFft: boolean;
  bins: Float32Array;
}

export interface PointerRipple {
  /** Нормализованные координаты 0..1 (слева направо, сверху вниз) */
  u: number;
  v: number;
  /** NDC координаты -1..1 */
  nx: number;
  ny: number;
  age: number;
  power: number;
}

export interface InputFrame {
  /** 0..1 */
  u: number;
  v: number;
  /** -1..1 */
  nx: number;
  ny: number;
  /** плавное присутствие курсора (0 — автономный дрейф, 1 — активный указатель) */
  presence: number;
  /** накопленный заряд удержания (0..1) */
  charge: number;
  scrollOffset: number;
  tiltX: number;
  tiltY: number;
  /** приращение орбитального вращения от перетаскивания (для 3D-сцен) */
  orbitDeltaX: number;
  orbitDeltaY: number;
  /** множитель зума (0.45..2.5) */
  zoom: number;
  ripples: PointerRipple[];
}

export interface SmoothPaletteState {
  bg: RgbColor;
  bgAlt: RgbColor;
  primary: RgbColor;
  secondary: RgbColor;
  accent: RgbColor;
  /** 0 = тёмная тема, 1 = светлая тема (плавно интерполируется при переключении темы!) */
  isLightMix: number;
}

/** Уровень детализации движка: 0 = Ультра-Эко, 1 = Эко, 2 = Среднее, 3 = Высокое */
export type QualityTier = 0 | 1 | 2 | 3;

export interface SceneRenderOptions {
  /** Множитель качества 0.35..1.0 */
  quality: number;
  /** Уровень детализации шейдеров и постобработки (0..3) */
  tier: QualityTier;
  /** Режим: "shell" — деликатный фон под интерфейсом, "stage" — полноэкранный плеер, "preview" — миниатюра в настройках */
  variant: "shell" | "stage" | "preview";
  pulsarShape: PulsarShapeMode;
  meshPreset?: MeshPresetMode;
}

export interface DynamicSceneEngine {
  resize(width: number, height: number, dpr: number): void;
  setQuality?(quality: number, tier?: QualityTier): void;
  impulse?(nx: number, ny: number, u: number, v: number, power: number): void;
  nextMode?(dir?: number): number;
  setShapeMode?(shape: PulsarShapeMode): void;
  render(
    dt: number,
    elapsed: number,
    audio: AudioFrame,
    input: InputFrame,
    palette: SmoothPaletteState,
    opts: SceneRenderOptions
  ): void;
  dispose(): void;
}

export function hexToRgb(hex: string): RgbColor {
  const clean = hex.replace("#", "");
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.padEnd(6, "0").slice(0, 6);
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return { r: 16, g: 18, b: 28 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpRgb(a: RgbColor, b: RgbColor, t: number): RgbColor {
  return {
    r: lerpNum(a.r, b.r, t),
    g: lerpNum(a.g, b.g, t),
    b: lerpNum(a.b, b.b, t),
  };
}

export function rgbCss(c: RgbColor, alpha = 1): string {
  return `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${alpha.toFixed(3)})`;
}

function stepRgbMut(cur: RgbColor, tgt: RgbColor, k: number): number {
  const dr = tgt.r - cur.r;
  const dg = tgt.g - cur.g;
  const db = tgt.b - cur.b;
  cur.r += dr * k;
  cur.g += dg * k;
  cur.b += db * k;
  return Math.abs(dr) + Math.abs(dg) + Math.abs(db);
}

export class SmoothPalette {
  state: SmoothPaletteState;
  transitioning = false;
  private tgtBg: RgbColor;
  private tgtBgAlt: RgbColor;
  private tgtPrimary: RgbColor;
  private tgtSecondary: RgbColor;
  private tgtAccent: RgbColor;
  private tgtLight: number;

  constructor(initial: DynamicBgPalette) {
    this.tgtBg = hexToRgb(initial.bg);
    this.tgtBgAlt = hexToRgb(initial.bgAlt);
    this.tgtPrimary = hexToRgb(initial.primary);
    this.tgtSecondary = hexToRgb(initial.secondary);
    this.tgtAccent = hexToRgb(initial.accent);
    this.tgtLight = initial.isLight ? 1 : 0;
    this.state = {
      bg: { ...this.tgtBg },
      bgAlt: { ...this.tgtBgAlt },
      primary: { ...this.tgtPrimary },
      secondary: { ...this.tgtSecondary },
      accent: { ...this.tgtAccent },
      isLightMix: this.tgtLight,
    };
  }

  setTarget(next: DynamicBgPalette) {
    this.tgtBg = hexToRgb(next.bg);
    this.tgtBgAlt = hexToRgb(next.bgAlt);
    this.tgtPrimary = hexToRgb(next.primary);
    this.tgtSecondary = hexToRgb(next.secondary);
    this.tgtAccent = hexToRgb(next.accent);
    this.tgtLight = next.isLight ? 1 : 0;
    this.transitioning = true;
  }

  update(dt: number): SmoothPaletteState {
    if (!this.transitioning) return this.state;
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 4.4);
    let delta = 0;
    delta += stepRgbMut(this.state.bg, this.tgtBg, k);
    delta += stepRgbMut(this.state.bgAlt, this.tgtBgAlt, k);
    delta += stepRgbMut(this.state.primary, this.tgtPrimary, k);
    delta += stepRgbMut(this.state.secondary, this.tgtSecondary, k);
    delta += stepRgbMut(this.state.accent, this.tgtAccent, k);
    const dl = this.tgtLight - this.state.isLightMix;
    this.state.isLightMix += dl * k;
    delta += Math.abs(dl) * 255;
    if (delta < 0.8) {
      this.state.bg.r = this.tgtBg.r;
      this.state.bg.g = this.tgtBg.g;
      this.state.bg.b = this.tgtBg.b;
      this.state.bgAlt.r = this.tgtBgAlt.r;
      this.state.bgAlt.g = this.tgtBgAlt.g;
      this.state.bgAlt.b = this.tgtBgAlt.b;
      this.state.primary.r = this.tgtPrimary.r;
      this.state.primary.g = this.tgtPrimary.g;
      this.state.primary.b = this.tgtPrimary.b;
      this.state.secondary.r = this.tgtSecondary.r;
      this.state.secondary.g = this.tgtSecondary.g;
      this.state.secondary.b = this.tgtSecondary.b;
      this.state.accent.r = this.tgtAccent.r;
      this.state.accent.g = this.tgtAccent.g;
      this.state.accent.b = this.tgtAccent.b;
      this.state.isLightMix = this.tgtLight;
      this.transitioning = false;
    }
    return this.state;
  }
}

export const PULSAR_SHAPE_NAMES = ["Сфера", "Галактика", "Тор-узел"] as const;
export const TERRAIN_CAMERA_NAMES = ["Классический полёт", "Бреющий вираж", "Высокая панорама"] as const;
export const MESH_PRESET_NAMES = ["Обсидиан", "Шёлк", "Контур"] as const;
