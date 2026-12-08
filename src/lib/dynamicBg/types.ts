import type { DynamicBgPalette, PulsarShapeMode } from "../../design/theme";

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

export interface SceneRenderOptions {
  /** Множитель качества 0.4..1.0 (автоматически адаптируется под FPS) */
  quality: number;
  /** Режим: "shell" — деликатный фон под интерфейсом, "stage" — полноэкранный плеер, "preview" — миниатюра в настройках */
  variant: "shell" | "stage" | "preview";
  pulsarShape: PulsarShapeMode;
}

export interface DynamicSceneEngine {
  resize(width: number, height: number, dpr: number): void;
  setQuality?(quality: number): void;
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

export class SmoothPalette {
  state: SmoothPaletteState;
  private target: DynamicBgPalette;

  constructor(initial: DynamicBgPalette) {
    this.target = initial;
    this.state = {
      bg: hexToRgb(initial.bg),
      bgAlt: hexToRgb(initial.bgAlt),
      primary: hexToRgb(initial.primary),
      secondary: hexToRgb(initial.secondary),
      accent: hexToRgb(initial.accent),
      isLightMix: initial.isLight ? 1 : 0,
    };
  }

  setTarget(next: DynamicBgPalette) {
    this.target = next;
  }

  update(dt: number): SmoothPaletteState {
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 4.4);
    this.state.bg = lerpRgb(this.state.bg, hexToRgb(this.target.bg), k);
    this.state.bgAlt = lerpRgb(this.state.bgAlt, hexToRgb(this.target.bgAlt), k);
    this.state.primary = lerpRgb(this.state.primary, hexToRgb(this.target.primary), k);
    this.state.secondary = lerpRgb(this.state.secondary, hexToRgb(this.target.secondary), k);
    this.state.accent = lerpRgb(this.state.accent, hexToRgb(this.target.accent), k);
    this.state.isLightMix = lerpNum(this.state.isLightMix, this.target.isLight ? 1 : 0, k);
    return this.state;
  }
}
