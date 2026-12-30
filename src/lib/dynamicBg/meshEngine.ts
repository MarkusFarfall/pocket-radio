import type { AudioFrame, DynamicSceneEngine, InputFrame, SceneRenderOptions, SmoothPaletteState } from "./types";

/**
 * WebGL2-движок «Obsidian Liquid Mesh» (GLSL ES 3.00).
 *
 * Архитектура горячего пути (render):
 *  - один fullscreen-треугольник, один draw call;
 *  - ни одной аллокации в render(): все буферы и слоты преаллоцированы;
 *  - никаких чтений состояния GPU (getError, readPixels, getParameter);
 *  - uniform-ы уходят единым uniform4fv (5 × vec4) + uniform3fv (палитра 6 × vec3 в OKLCH);
 *  - время передаётся как 4 фазы по модулю 2π — аудио ускоряет интеграл без рывков;
 *  - KHR_parallel_shader_compile не блокирует главный поток при компиляции;
 *  - при отсутствии WebGL2 — безопасный Canvas 2D фолбек.
 */

const VERT = /* glsl */ `#version 300 es
layout(location = 0) in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG = /* glsl */ `#version 300 es
precision highp float;

uniform vec2 uRes;      // размер буфера, px
uniform vec4 uV[7];     // единый блок скаляров: один uniform4fv за кадр
uniform vec3 uPal[6];   // 0 base, 1 body, 2 glowA, 3 glowB, 4 highlight, 5 lines

#define uPh uV[0]       // 4 фазы, рад (0..2π)
#define uP  uV[1]       // x warp, y freq, z bump, w плотность изолиний
#define uQ  uV[2]       // x яркость линий, y glow, z spec, w амплитуда grain
#define uA  uV[3]       // bass, mid, treble, beat (двухступенчато сглажены)
#define uM  uV[4]       // x dark-mix 0..1, y presence 0..1, z/w смещение от указателя/наклона
#define uPtr uV[5]      // x/y позиция курсора (uv 0..1), z/w позиция клика-импульса (uv 0..1)
#define uImp uV[6]      // x/y волна клика (прогресс, сила), z/w акустическая волна бита (прогресс, сила)

out vec4 fragColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Высота «жидкого стекла»: три каскадных искажения координат + две волны.
float field(vec2 p) {
  vec2 q = p;
  float w = uP.x;
  q += w * 0.50 * vec2(sin(q.y * 1.7 + uPh.x),                cos(q.x * 1.4 + uPh.y));
  q += w * 0.32 * vec2(sin(q.y * 2.9 - uPh.y * 2.0 + 1.3),    cos(q.x * 2.5 + uPh.z + 2.1));
  q += w * 0.16 * vec2(sin(q.y * 4.6 + uPh.z * 2.0 + 0.7),    cos(q.x * 4.1 - uPh.w + 0.4));
  return 0.55 * sin(q.x * 1.5 + q.y * 0.8 + uPh.w)
       + 0.45 * sin(q.y * 2.1 - q.x * 0.6 - uPh.x * 2.0);
}

void main() {
  vec2 fc  = gl_FragCoord.xy;
  vec2 uv  = fc / uRes;
  float asp = uRes.x / max(1.0, uRes.y);
  // Масштаб привязан к «смешанной» стороне + плавное «дыхание» (зум) от баса и бита без тряски сетки.
  float ref = mix(min(uRes.x, uRes.y), max(uRes.x, uRes.y), 0.35);
  float breathScale = 1.0 - 0.085 * uA.x - 0.045 * uA.w;
  vec2 p = (fc - 0.5 * uRes) / max(1.0, ref) * 3.1 * uP.y * breathScale + uM.zw;

  // Интерактивное притяжение/рябь стекла вокруг курсора и клика.
  vec2 dPtr = (uv - uPtr.xy) * vec2(asp, 1.0);
  float ptrDist2 = dot(dPtr, dPtr);
  float ptrPull = exp(-ptrDist2 * 7.5) * uM.y;
  p -= dPtr * (ptrPull * 0.28);

  vec2 dImp = (uv - uPtr.zw) * vec2(asp, 1.0);
  float impDist = length(dImp);
  float impRadius = uImp.x * 1.15;
  float impRing = exp(-pow((impDist - impRadius) * 9.5, 2.0)) * uImp.y;
  p += normalize(dImp + vec2(0.0001)) * (impRing * 0.22);

  // Акустическая волна от удара бита: плавное световое кольцо расходится по жидкому стеклу из центра.
  vec2 dBeat = (uv - vec2(0.5 + 0.14 * sin(uPh.y), 0.5 + 0.10 * cos(uPh.x))) * vec2(asp, 1.0);
  float beatDist = length(dBeat);
  float beatRadius = uImp.z * 1.25;
  float beatRing = exp(-pow((beatDist - beatRadius) * 5.8, 2.0)) * uImp.w;
  p += normalize(dBeat + vec2(0.0001)) * (beatRing * 0.16);

  const float E = 0.02;
  float h  = field(p);
  float hx = field(p + vec2(E, 0.0));
  float hy = field(p + vec2(0.0, E));
  vec3 n = normalize(vec3(vec2(h - hx, h - hy) / E * uP.z, 1.0));
  float fold = smoothstep(-0.85, 0.85, h);

  // Медленный дрейфующий источник света + мягкое смещение к курсору.
  vec3 L  = normalize(vec3(0.60 * sin(uPh.x) + (uPtr.x - 0.5) * 0.45 * uM.y, 0.50 * cos(uPh.y) + (uPtr.y - 0.5) * 0.45 * uM.y, 0.72));
  vec3 Hv = normalize(L + vec3(0.0, 0.0, 1.0));
  float nh   = max(dot(n, Hv), 0.0001);
  float spec = pow(nh, 44.0) + 0.14 * pow(nh, 10.0);
  float sh   = (dot(n, L) - L.z) * 1.75;

  // Цветные источники — преломляются через нормаль (линза стекла).
  // Каждое пятно выразительно и плавно «дышит» в своём диапазоне (бас / середина / воздух).
  vec2 lens = n.xy * (0.075 + 0.045 * uA.x + 0.03 * uA.w);
  float beat = uA.w;
  vec2 q1 = (uv + lens - vec2(0.18 + 0.12 * sin(uPh.x + 1.0), 0.80 + 0.09 * cos(uPh.y)))       * vec2(asp, 1.0);
  vec2 q2 = (uv + lens - vec2(0.84 + 0.10 * cos(uPh.z),       0.22 + 0.11 * sin(uPh.w + 2.0))) * vec2(asp, 1.0);
  vec2 q3 = (uv + lens - vec2(0.50 + 0.22 * sin(uPh.y + 3.0), 0.50 + 0.16 * cos(uPh.x + 1.0))) * vec2(asp, 1.0);
  float g1 = exp(-dot(q1, q1) * max(1.4, 5.2 - 2.4 * uA.x - 1.3 * beat));
  float g2 = exp(-dot(q2, q2) * max(1.7, 6.2 - 2.5 * uA.y - 1.1 * beat));
  float g3 = exp(-dot(q3, q3) * max(2.4, 8.4 - 3.0 * uA.z - 1.6 * beat));
  float gPtr = exp(-ptrDist2 * 5.2) * uM.y * (0.34 + 0.20 * beat);

  // Автономное «дыхание» + динамический контраст от музыки.
  float glow = uQ.y * (0.68 + 0.08 * sin(uPh.z) + 0.65 * uA.x + 0.35 * uA.y + 0.55 * beat);

  // ───── композиция (всё через mix + аддитивный bloom на музыкальных пиках) ─────
  vec3 col = mix(uPal[0], uPal[1], 0.20 + 0.64 * fold);
  col = mix(col, uPal[1], clamp(-sh, 0.0, 1.0) * 0.55);
  col = mix(col, uPal[2], clamp(g1 * glow * (0.48 + 0.55 * fold), 0.0, 0.94));
  col = mix(col, uPal[3], clamp(g2 * glow * (0.95 - 0.45 * fold), 0.0, 0.90));
  col = mix(col, uPal[2], clamp(g3 * glow * (0.28 + 0.42 * uA.z), 0.0, 0.72));
  col = mix(col, uPal[4], clamp((gPtr * 0.42 + impRing * 0.55) * (0.55 + 0.45 * fold), 0.0, 0.68));

  // Аддитивное музыкальное свечение в тёмной теме: делает бас, вокал и волну бита по-настоящему живыми.
  float darkGlow = uM.x * uQ.y;
  col += uPal[2] * g1 * (0.34 * uA.x + 0.28 * beat) * (0.45 + 0.55 * fold) * darkGlow;
  col += uPal[3] * g2 * (0.32 * uA.y + 0.24 * beat) * (0.85 - 0.35 * fold) * darkGlow;
  col += mix(uPal[2], uPal[4], 0.45) * beatRing * (0.42 + 0.35 * fold) * (0.35 + 0.65 * uM.x);

  float lit = clamp(g1 + g2 + 0.5 * g3 + gPtr + impRing + beatRing * 0.85, 0.0, 1.0);
  col = mix(col, uPal[4], clamp(spec * uQ.z * (0.32 + 0.68 * lit) + clamp(sh, 0.0, 1.0) * 0.045, 0.0, 0.56));

  // Изолинии «сетки»: ширина ≈1.4px независимо от разрешения.
  float x  = h * uP.w;
  float fw = fwidth(x);
  float ln = 1.0 - smoothstep(0.0, fw * 1.4, abs(fract(x) - 0.5));
  col = mix(col, uPal[5], ln * uQ.x * (0.08 + 0.92 * lit));

  // Лёгкая виньетка только по самым краям — фон остаётся объёмным и не «проваливается» в темноту.
  float vg = smoothstep(0.55, 1.25, length((uv - 0.5) * vec2(asp * 0.65 + 0.35, 1.0)) * 1.05);
  col = mix(col, uPal[0], vg * 0.20);

  // Мягкий потолок яркости (soft knee) в тёмной теме: бережёт контраст текста, но не «съедает» музыкальные пики.
  float yl = dot(col * col, vec3(0.2126, 0.7152, 0.0722));
  float over = max(yl - 0.12, 0.0);
  float yc = yl - over + over / (1.0 + over / 0.22);
  col *= mix(1.0, sqrt(yc / max(yl, 0.0001)), uM.x);

  // Статичный треугольный dither убирает бандинг на градиентах без мерцания «телевизионного шума».
  float nz = hash12(fc) + hash12(fc * 1.37 + 11.0) - 1.0;
  col += nz * uQ.w;

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const TAU = Math.PI * 2;
/** Потолок пикселей буфера: мягкий жидкий градиент отлично выглядит и не перегружает GPU на Retina/4K. */
const MAX_PIXELS = 1_200_000;

/* Слоты параметров сцены. */
const WARP = 0;
const FREQ = 1;
const SPEED = 2;
const LDENS = 3;
const LAMT = 4;
const GLOW = 5;
const SPEC = 6;
const BUMP = 7;
const HUEB = 8;
const P_N = 9;

//                       warp  freq  speed ldens lamt  glow  spec  bump  hueB°
const SCENE_PARAMS: readonly (readonly number[])[] = [
  /* 0: obsidian */ [1.0, 1.0, 1.0, 12, 0.15, 0.95, 0.6, 0.5, 42],
  /* 1: silk     */ [1.35, 0.78, 0.8, 10, 0.0, 1.0, 0.95, 0.8, 72],
  /* 2: contour  */ [0.85, 1.3, 1.15, 26, 0.2, 0.6, 0.4, 0.38, -38],
];

/** Скорость каждой фазы, рад/с (при speed=1). */
const PHASE_RATE: readonly number[] = [0.16, 0.12, 0.09, 0.07];

/**
 * Палитра в OKLCH — одинаковая воспринимаемая яркость при любом акценте,
 * поэтому контраст текста не зависит от выбранного оттенка.
 * Колонки: L(dark), L(light), C(dark), C(light), источник оттенка (0 акцент, 1 акцент+hueB, 2 акцент−14°), масштаб хромы по акценту.
 */
const PAL: readonly (readonly number[])[] = [
  /* base      */ [0.165, 0.975, 0.026, 0.01, 0, 0],
  /* body      */ [0.255, 0.915, 0.045, 0.022, 0, 0],
  /* glow A    */ [0.47, 0.86, 0.135, 0.065, 0, 1],
  /* glow B    */ [0.42, 0.88, 0.115, 0.055, 1, 1],
  /* highlight */ [0.72, 1.0, 0.055, 0.0, 2, 0],
  /* lines     */ [0.68, 0.6, 0.07, 0.05, 0, 1],
];

function ema(dt: number, tau: number): number {
  return dt <= 0 ? 1 : 1 - Math.exp(-dt / tau);
}

/** Сглаживание с «защёлкой»: за конечное время значение достигает цели точно, и тогда пересчёты прекращаются. */
function settle(x: number, target: number, k: number): number {
  const d = target - x;
  return d < 0.0005 && d > -0.0005 ? target : x + d * k;
}

function clamp01(v: number): number {
  return v > 0 ? (v < 1 ? v : 1) : 0; // NaN → 0
}

function srgbToLinear(c255: number): number {
  const c = clamp01(c255 / 255);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(x: number): number {
  const c = x < 0 ? 0 : x > 1 ? 1 : x;
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** Извлекает (hueDeg, chroma) в OKLCH из sRGB 0..255 без аллокаций (пишет в out[0], out[1]). */
function rgbToOklchHC(r255: number, g255: number, b255: number, out: Float32Array): void {
  const r = srgbToLinear(r255);
  const g = srgbToLinear(g255);
  const b = srgbToLinear(b255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(a, bb);
  let H = (Math.atan2(bb, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  out[0] = H;
  out[1] = C;
}

/** OKLCH → sRGB (0..1) прямо в слот Float32Array. */
function oklchToSrgb(out: Float32Array, o: number, L: number, C: number, hDeg: number): void {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  out[o] = linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  out[o + 1] = linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  out[o + 2] = linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
}

class ObsidianLiquidMeshEngine implements DynamicSceneEngine {
  private canvas: HTMLCanvasElement | null;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;

  private linked = false;
  private failed = false;
  private lost = false;

  private uRes: WebGLUniformLocation | null = null;
  private uV: WebGLUniformLocation | null = null;
  private uPal: WebGLUniformLocation | null = null;

  private bw = 0;
  private bh = 0;
  private sizeDirty = true;

  /* ─── преаллоцированное состояние (0 аллокаций в render) ─── */
  private sceneIndex = 0;
  private lastPresetPref: string | undefined;
  private readonly phase = new Float32Array([1.3, 4.1, 2.2, 5.0]);
  private readonly cur = new Float32Array(P_N);
  private readonly audRaw = new Float32Array(4);
  private readonly aud = new Float32Array(4);
  private energyEnv = 0;
  private flowSpeed = 1;
  private readonly pal = new Float32Array(18);
  /** Единый блок uniform-ов (7 × vec4): заполняется на месте, уходит одним uniform4fv. */
  private readonly uni = new Float32Array(28);
  private readonly tmpHC = new Float32Array(2);
  private palDirty = true;
  private pkHue = -1;
  private pkChroma = -1;
  private pkDm = -1;
  private pkHueB = -1e9;
  private dm = 1;
  private hue = 285;
  private chroma = 0.1;
  private seeded = false;
  private ptrX = 0;
  private ptrY = 0;
  private ptrU = 0.5;
  private ptrV = 0.5;
  private ptrPresence = 0;
  private impU = 0.5;
  private impV = 0.5;
  private impAge = 10;
  private impPower = 0;
  private beatWaveAge = 10;
  private beatWavePower = 0;
  private impulseBoost = 0;

  constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.canvas = canvas;
    this.gl = gl;
    canvas.addEventListener("webglcontextlost", this.handleLost, false);
    canvas.addEventListener("webglcontextrestored", this.handleRestored, false);
    if (!this.buildGL(gl)) {
      this.failed = true;
    }
  }

  resize(width: number, height: number, dpr: number): void {
    const canvas = this.canvas;
    if (!canvas) return;
    let s = dpr;
    const px = width * height * s * s;
    if (px > MAX_PIXELS) s *= Math.sqrt(MAX_PIXELS / px);
    const bw = Math.max(2, Math.round(width * s));
    const bh = Math.max(2, Math.round(height * s));
    if (bw === this.bw && bh === this.bh) return;
    this.bw = bw;
    this.bh = bh;
    canvas.width = bw;
    canvas.height = bh;
    this.sizeDirty = true;
  }

  nextMode(dir = 1): number {
    const len = SCENE_PARAMS.length;
    this.sceneIndex = (((this.sceneIndex + dir) % len) + len) % len;
    return this.sceneIndex;
  }

  impulse(_nx: number, _ny: number, u: number, v: number, power: number): void {
    const p = clamp01(power);
    this.impU = clamp01(u);
    this.impV = clamp01(1 - v);
    this.impAge = 0;
    this.impPower = Math.max(0.45, p);
    if (p > this.impulseBoost) this.impulseBoost = p;
  }

  render(
    dtIn: number,
    _elapsed: number,
    audio: AudioFrame,
    input: InputFrame,
    palette: SmoothPaletteState,
    opts: SceneRenderOptions
  ): void {
    const gl = this.gl;
    if (!gl || this.lost || this.failed || this.bw === 0 || gl.isContextLost()) return;
    try {
      if (!this.ensureProgram(gl)) return;
      this.simulate(dtIn, audio, input, palette, opts);
      this.draw(gl);
    } catch {
      this.failed = true;
    }
  }

  dispose(): void {
    const canvas = this.canvas;
    const gl = this.gl;
    if (canvas) {
      canvas.removeEventListener("webglcontextlost", this.handleLost, false);
      canvas.removeEventListener("webglcontextrestored", this.handleRestored, false);
    }
    if (gl) {
      try {
        if (!gl.isContextLost()) {
          gl.bindVertexArray(null);
          gl.bindBuffer(gl.ARRAY_BUFFER, null);
          gl.useProgram(null);
          if (this.program) gl.deleteProgram(this.program);
          if (this.vbo) gl.deleteBuffer(this.vbo);
          if (this.vao) gl.deleteVertexArray(this.vao);
        }
        if (canvas) {
          canvas.width = 1;
          canvas.height = 1;
        }
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      } catch {
        /* ignore */
      }
    }
    this.program = null;
    this.vbo = null;
    this.vao = null;
    this.gl = null;
    this.canvas = null;
    this.linked = false;
  }

  /* ─────────────────────── GPU-ресурсы ─────────────────────── */

  private readonly handleLost = (e: Event): void => {
    e.preventDefault();
    this.lost = true;
    this.linked = false;
    this.program = null;
    this.vbo = null;
    this.vao = null;
  };

  private readonly handleRestored = (): void => {
    const gl = this.gl;
    if (!gl) return;
    this.lost = false;
    this.sizeDirty = true;
    this.buildGL(gl);
  };

  private buildGL(gl: WebGL2RenderingContext): boolean {
    try {
      const vs = gl.createShader(gl.VERTEX_SHADER);
      const fs = gl.createShader(gl.FRAGMENT_SHADER);
      const prog = gl.createProgram();
      const vbo = gl.createBuffer();
      const vao = gl.createVertexArray();
      if (!vs || !fs || !prog || !vbo || !vao) return false;

      gl.shaderSource(vs, VERT);
      gl.shaderSource(fs, FRAG);
      gl.compileShader(vs);
      gl.compileShader(fs);
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);

      // Один «большой» треугольник вместо квада: нет диагонального шва и лишних вершин.
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      gl.disable(gl.DITHER);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);

      this.program = prog;
      this.vbo = vbo;
      this.vao = vao;
      this.linked = false;
      return true;
    } catch {
      return false;
    }
  }

  private ensureProgram(gl: WebGL2RenderingContext): boolean {
    if (this.linked) return true;
    const prog = this.program;
    if (!prog) return false;
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      this.failed = true;
      return false;
    }
    gl.useProgram(prog);
    this.uRes = gl.getUniformLocation(prog, "uRes");
    this.uV = gl.getUniformLocation(prog, "uV");
    this.uPal = gl.getUniformLocation(prog, "uPal");
    this.linked = true;
    this.sizeDirty = true;
    this.palDirty = true;
    return true;
  }

  /* ─────────────────────── симуляция ─────────────────────── */

  private simulate(
    dtIn: number,
    audio: AudioFrame,
    input: InputFrame,
    palette: SmoothPaletteState,
    opts: SceneRenderOptions
  ): void {
    const snap = dtIn <= 0 || !this.seeded;
    this.seeded = true;
    const dt = dtIn > 0.1 ? 0.1 : dtIn < 0 ? 0 : dtIn;
    const cur = this.cur;
    const aud = this.aud;
    if (opts.meshPreset && opts.meshPreset !== this.lastPresetPref) {
      this.lastPresetPref = opts.meshPreset;
      this.sceneIndex = opts.meshPreset === "silk" ? 1 : opts.meshPreset === "contour" ? 2 : 0;
    }
    const sc = SCENE_PARAMS[this.sceneIndex] ?? SCENE_PARAMS[0];

    const k = snap ? 1 : ema(dt, 1.1);
    for (let i = 0; i < P_N; i++) cur[i] = settle(cur[i], sc[i], k);

    // Извлекаем акцентный оттенок и хрому из текущей палитры темы (OKLCH).
    rgbToOklchHC(palette.primary.r, palette.primary.g, palette.primary.b, this.tmpHC);
    if (this.tmpHC[1] < 0.025) {
      rgbToOklchHC(palette.accent.r, palette.accent.g, palette.accent.b, this.tmpHC);
    }
    const targetHue = this.tmpHC[1] >= 0.02 ? this.tmpHC[0] : 285;
    const targetChroma = Math.min(0.26, Math.max(0.04, this.tmpHC[1] >= 0.02 ? this.tmpHC[1] : 0.1));
    const targetDark = clamp01(1 - palette.isLightMix);

    const kt = snap ? 1 : ema(dt, 0.55);
    this.dm = settle(this.dm, targetDark, kt);
    this.chroma = settle(this.chroma, targetChroma, kt);
    const dh = ((((targetHue - this.hue) % 360) + 540) % 360) - 180;
    this.hue = dh < 0.01 && dh > -0.01 ? targetHue : (this.hue + dh * kt + 360) % 360;

    // Двухступенчатое (C¹) сглаживание аудио: быстрая, но скруглённая атака (~130 мс) + бархатный спад —
    // реакция на музыку отчётливо живая и выразительная, без резких «углов» и дёргания.
    const audRaw = this.audRaw;
    const stageGain = opts.variant === "stage" ? 1.2 : 1.05;
    const target0 = clamp01(Math.max(audio.bass, audio.sub * 0.9, this.impulseBoost * 0.65) * stageGain);
    const target1 = clamp01(audio.mid * stageGain);
    const target2 = clamp01(audio.high * stageGain);
    const target3 = clamp01(Math.max(audio.pulse, audio.beatPower * 0.85, this.impulseBoost) * stageGain);
    const targetEnergy = clamp01(audio.energy * stageGain);
    this.impulseBoost *= Math.exp(-dt * 2.4);
    if (this.impulseBoost < 0.002) this.impulseBoost = 0;

    // Ступень 1: отзывчивая атака, мягкий спад.
    audRaw[0] = settle(audRaw[0], target0, ema(dt, target0 > audRaw[0] ? 0.075 : 0.45));
    audRaw[1] = settle(audRaw[1], target1, ema(dt, target1 > audRaw[1] ? 0.095 : 0.55));
    audRaw[2] = settle(audRaw[2], target2, ema(dt, target2 > audRaw[2] ? 0.08 : 0.42));
    audRaw[3] = settle(audRaw[3], target3, ema(dt, target3 > audRaw[3] ? 0.06 : 0.44));

    // Ступень 2: скругляет переломы в S-кривую (плавность жидкого стекла без потери живости).
    aud[0] = settle(aud[0], audRaw[0], ema(dt, 0.07));
    aud[1] = settle(aud[1], audRaw[1], ema(dt, 0.085));
    aud[2] = settle(aud[2], audRaw[2], ema(dt, 0.07));
    aud[3] = settle(aud[3], audRaw[3], ema(dt, 0.06));

    // Медленная огибающая общей энергетики трека (для глубины складок без дрожания).
    this.energyEnv = settle(
      this.energyEnv,
      targetEnergy,
      ema(dt, targetEnergy > this.energyEnv ? 0.35 : 1.2)
    );

    // Плавное интерактивное следование за курсором и волна от клика/тапа.
    const targetPtrX = ((input.nx * 0.22) * input.presence + input.tiltX * 0.08);
    const targetPtrY = ((input.ny * 0.22) * input.presence + input.tiltY * 0.08);
    const kp = snap ? 1 : ema(dt, 0.16);
    this.ptrX = settle(this.ptrX, targetPtrX, kp);
    this.ptrY = settle(this.ptrY, targetPtrY, kp);
    this.ptrU = settle(this.ptrU, clamp01(input.u), snap ? 1 : ema(dt, 0.12));
    this.ptrV = settle(this.ptrV, clamp01(1 - input.v), snap ? 1 : ema(dt, 0.12));
    this.ptrPresence = settle(
      this.ptrPresence,
      clamp01(input.presence),
      snap ? 1 : ema(dt, input.presence > this.ptrPresence ? 0.18 : 0.75)
    );
    if (this.impAge < 2.2) {
      this.impAge += dt;
    } else {
      this.impPower = 0;
    }
    if (this.beatWaveAge < 2.2) {
      this.beatWaveAge += dt;
    } else {
      this.beatWavePower = 0;
    }
    if (audio.beat && this.beatWaveAge > 0.34) {
      this.beatWaveAge = 0;
      this.beatWavePower = clamp01(Math.max(0.45, audio.beatPower * 0.95) * stageGain);
    }

    // Фазы: инерционная скорость течения — ощутимо ускоряется на ритме и плавно замедляется.
    const targetFlow = 1 + 1.15 * this.energyEnv + 0.95 * aud[0] + 0.85 * aud[3];
    this.flowSpeed = settle(
      this.flowSpeed,
      targetFlow,
      ema(dt, targetFlow > this.flowSpeed ? 0.16 : 0.65)
    );
    const speed = cur[SPEED] * this.flowSpeed;
    const ph = this.phase;
    for (let i = 0; i < 4; i++) ph[i] = (ph[i] + PHASE_RATE[i] * speed * dt) % TAU;

    // Палитра пересчитывается и загружается в GPU только пока тема/акцент/сцена реально «едут».
    const hueB = cur[HUEB];
    if (this.hue !== this.pkHue || this.chroma !== this.pkChroma || this.dm !== this.pkDm || hueB !== this.pkHueB) {
      this.pkHue = this.hue;
      this.pkChroma = this.chroma;
      this.pkDm = this.dm;
      this.pkHueB = hueB;
      this.buildPalette(hueB);
      this.palDirty = true;
    }
  }

  private buildPalette(hueB: number): void {
    const dm = this.dm;
    const kc = Math.min(1.2, Math.max(0.45, this.chroma / 0.13));
    const pal = this.pal;
    for (let i = 0; i < 6; i++) {
      const d = PAL[i];
      const L = d[1] + (d[0] - d[1]) * dm;
      let C = d[3] + (d[2] - d[3]) * dm;
      if (d[5] > 0) C *= kc;
      const src = d[4];
      const h = src === 0 ? this.hue : src === 1 ? this.hue + hueB : this.hue - 14;
      oklchToSrgb(pal, i * 3, L, C, h);
    }
  }

  private draw(gl: WebGL2RenderingContext): void {
    if (this.sizeDirty) {
      gl.viewport(0, 0, this.bw, this.bh);
      gl.uniform2f(this.uRes, this.bw, this.bh);
      this.sizeDirty = false;
    }
    const ph = this.phase;
    const cur = this.cur;
    const aud = this.aud;
    const dm = this.dm;
    const treble = aud[2];
    const u = this.uni;
    const impT = clamp01(this.impAge / 1.45);
    const impStrength = this.impPower > 0 ? this.impPower * Math.sin(impT * Math.PI) * (1 - impT * 0.55) : 0;
    const beatT = clamp01(this.beatWaveAge / 1.35);
    const beatStrength = this.beatWavePower > 0 ? this.beatWavePower * Math.sin(beatT * Math.PI) * (1 - beatT * 0.45) : 0;

    u[0] = ph[0];
    u[1] = ph[1];
    u[2] = ph[2];
    u[3] = ph[3];
    // Warp модулируется только медленной энергетикой — никаких рывков координатной сетки на бочке.
    u[4] = cur[WARP] * (1 + 0.08 * this.energyEnv);
    u[5] = cur[FREQ];
    u[6] = cur[BUMP] * (1 + 0.45 * aud[0] + 0.30 * aud[3]);
    u[7] = cur[LDENS];
    u[8] = cur[LAMT] * (0.55 + 0.45 * dm) * (1 + 0.55 * treble + 0.40 * aud[3]);
    u[9] = cur[GLOW];
    u[10] = cur[SPEC] * (1 + 0.65 * treble + 0.50 * aud[3]);
    u[11] = 0.009 + 0.009 * dm;
    u[12] = aud[0];
    u[13] = aud[1];
    u[14] = treble;
    u[15] = aud[3];
    u[16] = dm;
    u[17] = this.ptrPresence;
    u[18] = this.ptrX;
    u[19] = this.ptrY;
    u[20] = this.ptrU;
    u[21] = this.ptrV;
    u[22] = this.impU;
    u[23] = this.impV;
    u[24] = impT;
    u[25] = impStrength;
    u[26] = beatT;
    u[27] = beatStrength;

    gl.uniform4fv(this.uV, u);
    if (this.palDirty) {
      gl.uniform3fv(this.uPal, this.pal);
      this.palDirty = false;
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

function createMesh2DFallback(canvas: HTMLCanvasElement): DynamicSceneEngine {
  const ctx = canvas.getContext("2d");
  let w = 1;
  let h = 1;
  let mode = 0;
  let sBass = 0;
  let sBeat = 0;

  return {
    resize(width, height, dpr) {
      w = Math.max(1, Math.round(width * dpr));
      h = Math.max(1, Math.round(height * dpr));
      canvas.width = w;
      canvas.height = h;
    },
    nextMode(dir = 1) {
      mode = (((mode + dir) % 3) + 3) % 3;
      return mode;
    },
    render(dtIn, elapsed, audio, _input, palette) {
      if (!ctx) return;
      const dt = dtIn > 0.1 ? 0.1 : dtIn < 0 ? 0 : dtIn;
      sBass = settle(sBass, clamp01(audio.bass), ema(dt, audio.bass > sBass ? 0.25 : 0.9));
      sBeat = settle(sBeat, clamp01(audio.pulse), ema(dt, audio.pulse > sBeat ? 0.22 : 0.85));
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, `rgb(${Math.round(palette.bg.r)},${Math.round(palette.bg.g)},${Math.round(palette.bg.b)})`);
      g.addColorStop(1, `rgb(${Math.round(palette.bgAlt.r)},${Math.round(palette.bgAlt.g)},${Math.round(palette.bgAlt.b)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      const cx = w * (0.3 + Math.sin(elapsed * 0.25) * 0.14);
      const cy = h * (0.35 + Math.cos(elapsed * 0.22) * 0.12);
      const r = Math.max(w, h) * (0.55 + sBass * 0.09);
      const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(
        0,
        `rgba(${Math.round(palette.primary.r)},${Math.round(palette.primary.g)},${Math.round(palette.primary.b)},${(0.32 + sBeat * 0.11).toFixed(3)})`
      );
      rg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);
    },
    dispose() {
      ctx?.clearRect(0, 0, w, h);
    },
  };
}

export function createMeshEngine(canvas: HTMLCanvasElement): DynamicSceneEngine {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
    powerPreference: "low-power",
    failIfMajorPerformanceCaveat: false,
  });
  if (!gl) return createMesh2DFallback(canvas);
  return new ObsidianLiquidMeshEngine(canvas, gl);
}
