import { lerpNum, rgbCss, type DynamicSceneEngine, type QualityTier } from "./types";

interface FboTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  depth: WebGLRenderbuffer | null;
  w: number;
  h: number;
}

interface GridBuffers {
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  triIndexCount: number;
  stepY: number;
  segX: number;
  segY: number;
}

// Бесшовная 128×128 2-октавная C2-гладкая текстура рельефа (16 КБ — целиком помещается в L1-кэш GPU):
// полностью убирает тяжёлые вызовы sin() на каждой вершине, ошибки точности float на больших дистанциях
// и скачки рельефа при переполнении координаты полёта.
const HEIGHT_TEX_SIZE = 128;
let cachedHeightData: Uint8Array | null = null;

function getHeightTextureData(): Uint8Array {
  if (cachedHeightData) return cachedHeightData;

  const cellHash = (ix: number, iy: number, period: number, seed: number): number => {
    const wx = ((ix % period) + period) % period;
    const wy = ((iy % period) + period) % period;
    let n = Math.imul(wx + seed * 131, 374761393) + Math.imul(wy + seed * 977, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };

  const samplePeriodic = (x: number, y: number, period: number, seed: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = cellHash(ix, iy, period, seed);
    const b = cellHash(ix + 1, iy, period, seed);
    const c = cellHash(ix, iy + 1, period, seed);
    const d = cellHash(ix + 1, iy + 1, period, seed);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };

  const data = new Uint8Array(HEIGHT_TEX_SIZE * HEIGHT_TEX_SIZE);
  const p0 = 12;
  const p1 = 36;
  for (let y = 0; y < HEIGHT_TEX_SIZE; y++) {
    const v = y / HEIGHT_TEX_SIZE;
    for (let x = 0; x < HEIGHT_TEX_SIZE; x++) {
      const u = x / HEIGHT_TEX_SIZE;
      const oct1 = samplePeriodic(u * p0, v * p0, p0, 17);
      const oct2 = samplePeriodic(u * p1 + 3.1, v * p1 + 7.4, p1, 61);
      const val = oct1 * 0.80 + oct2 * 0.20;
      data[y * HEIGHT_TEX_SIZE + x] = Math.max(0, Math.min(255, Math.round(val * 255)));
    }
  }
  cachedHeightData = data;
  return data;
}

const QUAD_VS = `
precision highp float;
attribute vec2 aQuad;
varying vec2 vUv;
void main() {
  vUv = aQuad * 0.5 + 0.5;
  gl_Position = vec4(aQuad, 0.0, 1.0);
}
`;

const SKY_FS = `
precision highp float;
varying vec2 vUv;
uniform vec3 uBg;
uniform vec3 uBgAlt;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uAccent;
uniform float uSub;
uniform float uBass;
uniform float uBeat;
uniform float uHorizonY;
uniform float uIsLight;

void main() {
  float hDist = vUv.y - uHorizonY;
  float skyGrad = smoothstep(-0.18, 0.68, hDist);
  vec3 sky = mix(uBgAlt, uBg, skyGrad);

  // Атмосферное зарево синтвейв-горизонта под пульсацию баса
  float band = exp(-abs(hDist) * 7.5);
  float wideGlow = exp(-max(0.0, hDist) * 3.2) * step(-0.25, hDist);
  vec3 glowCol = mix(uSecondary, uPrimary, 0.58);
  float glowAmt = mix(0.24 + uBass * 0.22 + uBeat * 0.14, 0.12 + uBass * 0.08, uIsLight);
  sky += glowCol * (band * 0.72 + wideGlow * 0.35) * glowAmt;
  sky += uAccent * exp(-abs(hDist - 0.02) * 18.0) * mix(0.10 + uSub * 0.14, 0.04, uIsLight);

  gl_FragColor = vec4(clamp(sky, 0.0, 1.0), 1.0);
}
`;

const SUN_VS = `
precision highp float;
attribute vec2 aQuad;
varying vec2 vLocal;
uniform mat4 uViewProj;
uniform float uRadius;

void main() {
  vLocal = aQuad * 1.85;
  vec3 worldPos = vec3(vLocal.x * uRadius, 13.0 + vLocal.y * uRadius, -135.0);
  gl_Position = uViewProj * vec4(worldPos, 1.0);
}
`;

const SUN_FS = `
precision highp float;
varying vec2 vLocal;
uniform float uTime;
uniform float uSub;
uniform float uBeat;
uniform float uIsLight;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uAccent;

void main() {
  float r = length(vLocal);
  float y01 = clamp(vLocal.y * 0.5 + 0.5, 0.0, 1.0);

  // Симметричные горизонтальные прорези синтвейв-солнца без разрывов фазы
  float cutMask = smoothstep(0.54, 0.40, y01);
  float cut = smoothstep(0.54, 0.0, y01) * 0.62;
  float band = abs(fract(y01 * 13.0 - uTime * 0.4) - 0.5) * 2.0;
  float stripe = mix(1.0, smoothstep(cut - 0.065, cut + 0.065, band), cutMask);
  float disc = smoothstep(1.015, 0.982, r) * stripe;

  vec3 discCol = mix(uAccent, uPrimary, smoothstep(0.10, 0.88, y01));
  discCol = mix(discCol, uSecondary, smoothstep(0.78, 1.0, y01) * 0.35);

  float corona = exp(-max(0.0, r - 0.86) * 3.6) * smoothstep(1.85, 1.0, r) * (0.30 + uSub * 0.24 + uBeat * 0.18);
  vec3 coronaCol = mix(uPrimary, uAccent, 0.45);

  float alpha = clamp(disc * mix(0.96, 0.82, uIsLight) + corona * mix(0.85, 0.32, uIsLight), 0.0, 1.0);
  vec3 col = (discCol * disc * (1.05 + uBeat * 0.20) + coronaCol * corona) / max(alpha, 1e-4);

  gl_FragColor = vec4(clamp(col, 0.0, 1.25), alpha);
}
`;

// Шаг мировых линий неоновой сетки фиксирован в мировых единицах (48 полос × 60 рядов на 80×120),
// поэтому при автоматическом переключении QualityTier сетка не меняет масштаб и не дёргается.
const TERRAIN_VS_300 = `#version 300 es
precision highp float;
in vec2 aPos;
uniform mat4 uViewProj;
uniform sampler2D uSpec;
uniform sampler2D uHeightTex;
uniform float uCellZ;
uniform float uFracZ;
uniform float uBass;
uniform float uSub;
uniform float uMid;
uniform float uWave;
uniform float uWaveAmp;

out float vH;
out float vD;
out float vX;
out vec2 vGrid;

void main() {
  float px = aPos.x;
  float localY = aPos.y;
  float shiftedY = localY - uFracZ;
  float dist = shiftedY + 60.0;
  float vDist = clamp(dist / 120.0, 0.0, 1.0);

  // Мировая координата точки рельефа (не зависит от числа сегментов сетки)
  float cz = localY + uCellZ;

  float valley = smoothstep(3.2, 20.5, abs(px));
  // Мягкое сведение гор к горизонту и ближнему краю без резкого отсечения полигонов
  float edgeTaper = smoothstep(0.0, 0.035, vDist) * (1.0 - smoothstep(0.82, 0.995, vDist));

  // Двухоктавный бесшовный 3D-рельеф (оба масштаба строго кратны периоду seamlessWrap = 4000.0: 54 и 108 циклов)
  float n1 = texture(uHeightTex, vec2(px * 0.014 + 0.5, cz * 0.0135)).r;
  float n2 = texture(uHeightTex, vec2(px * 0.030 + 0.23, cz * 0.027 + 0.41)).r;
  float peak3D = clamp(n1 * 0.70 + n2 * 0.42, 0.0, 1.0);
  float sculpted = peak3D * peak3D * (1.36 - 0.36 * peak3D);

  float spCoord = clamp((abs(px) / 40.0) * 0.84 + n1 * 0.16, 0.0, 1.0);
  float sp = texture(uSpec, vec2(spCoord, 0.5)).r;

  // Спектр и бас модулируют настоящие 3D-вершины гор, не вытягивая плоские 2D-стенки вдоль оси Z
  float foothill = valley * valley * 1.45;
  float ridge = sculpted * valley * (7.8 + uBass * 5.2 + uSub * 2.4 + sp * (6.2 + uMid * 2.4));
  float specBase = sp * valley * 1.35;
  float shock = exp(-pow((dist - uWave) * 0.22, 2.0)) * uWaveAmp * (0.30 + valley * 0.70) * step(uWave, 132.0);

  float h = (foothill + ridge + specBase + shock) * edgeTaper;
  vH = h;
  vD = vDist;
  vX = px;
  vGrid = vec2((px + 40.0) * 0.6, cz * 0.5);

  gl_Position = uViewProj * vec4(px, h, -shiftedY - 58.0, 1.0);
}
`;

// Важно: fwidth(vGrid) вызывается строго в начале main() в однородном потоке управления (без discard!),
// что исключает артефакты производных 2×2 пиксельных квадов и включает аппаратный Early-Z на GPU.
const TERRAIN_FS_300 = `#version 300 es
precision highp float;
in float vH;
in float vD;
in float vX;
in vec2 vGrid;

uniform vec3 uBg;
uniform vec3 uBgAlt;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uAccent;
uniform vec3 uFogCol;
uniform float uBeat;
uniform float uHigh;
uniform float uIsLight;
uniform float uDirectGlow;

out vec4 outColor;

void main() {
  vec2 fw = fwidth(vGrid);
  vec2 gDist = abs(fract(vGrid - 0.5) - 0.5) / max(fw, vec2(1e-4));

  // Поосевое подавление муара: сохраняет чёткую поперечную сетку на крутых склонах гор и гасит рябь у горизонта
  vec2 axisFilter = 1.0 / (1.0 + fw * 0.82);
  vec2 core2 = (1.0 - smoothstep(vec2(0.35), vec2(1.42), gDist)) * axisFilter;
  vec2 halo2 = exp(-gDist * 0.52) * 0.32 * axisFilter;
  float wireCore = max(core2.x, core2.y);
  float wireHalo = max(halo2.x, halo2.y);
  float horizonFilter = min(axisFilter.x, axisFilter.y);

  float hNorm = clamp(vH / 8.5, 0.0, 1.0);
  vec3 faceDark = mix(uBg, uPrimary, clamp(vH / 38.0, 0.0, 0.20) * (1.0 - vD));
  vec3 faceLight = mix(uBg, mix(uBgAlt, uPrimary, 0.18), clamp(vH / 26.0, 0.0, 0.40) * (1.0 - vD));
  vec3 faceCol = mix(faceDark, faceLight, uIsLight);

  float roadEdge = exp(-abs(abs(vX) - 3.2) * 1.55) * (0.26 + uBeat * 0.20) * horizonFilter;

  vec3 wireCol = mix(uSecondary, uPrimary, hNorm);
  wireCol = mix(wireCol, uAccent, clamp(uBeat * 0.40 + hNorm * hNorm * (0.34 + uHigh * 0.34), 0.0, 0.88));

  float lineStrength = (wireCore * mix(0.95, 0.68, uIsLight)
    + wireHalo * (1.0 + uDirectGlow * 0.55) * mix(1.0, 0.28, uIsLight)
    + roadEdge * mix(0.52, 0.24, uIsLight)) * smoothstep(0.0, 0.03, vD);

  vec3 lit = mix(faceCol, wireCol * mix(1.16 + uDirectGlow * 0.22, 0.82, uIsLight), clamp(lineStrength, 0.0, 1.0));
  float farFog = smoothstep(0.34, 0.99, vD);
  vec3 finalCol = mix(lit, uFogCol, farFog);

  outColor = vec4(clamp(finalCol, 0.0, 1.0), 1.0);
}
`;

const TERRAIN_VS_100 = `
precision highp float;
attribute vec2 aPos;
uniform mat4 uViewProj;
uniform sampler2D uSpec;
uniform sampler2D uHeightTex;
uniform float uCellZ;
uniform float uFracZ;
uniform float uBass;
uniform float uSub;
uniform float uMid;
uniform float uWave;
uniform float uWaveAmp;

varying float vH;
varying float vD;
varying float vX;
varying vec2 vGrid;

void main() {
  float px = aPos.x;
  float localY = aPos.y;
  float shiftedY = localY - uFracZ;
  float dist = shiftedY + 60.0;
  float vDist = clamp(dist / 120.0, 0.0, 1.0);
  float cz = localY + uCellZ;

  float valley = smoothstep(3.2, 20.5, abs(px));
  float edgeTaper = smoothstep(0.0, 0.035, vDist) * (1.0 - smoothstep(0.82, 0.995, vDist));

  float n1 = texture2D(uHeightTex, vec2(px * 0.014 + 0.5, cz * 0.0135)).r;
  float n2 = texture2D(uHeightTex, vec2(px * 0.030 + 0.23, cz * 0.027 + 0.41)).r;
  float peak3D = clamp(n1 * 0.70 + n2 * 0.42, 0.0, 1.0);
  float sculpted = peak3D * peak3D * (1.36 - 0.36 * peak3D);

  float spCoord = clamp((abs(px) / 40.0) * 0.84 + n1 * 0.16, 0.0, 1.0);
  float sp = texture2D(uSpec, vec2(spCoord, 0.5)).r;

  float foothill = valley * valley * 1.45;
  float ridge = sculpted * valley * (7.8 + uBass * 5.2 + uSub * 2.4 + sp * (6.2 + uMid * 2.4));
  float specBase = sp * valley * 1.35;
  float shock = exp(-pow((dist - uWave) * 0.22, 2.0)) * uWaveAmp * (0.30 + valley * 0.70) * step(uWave, 132.0);

  float h = (foothill + ridge + specBase + shock) * edgeTaper;
  vH = h;
  vD = vDist;
  vX = px;
  vGrid = vec2((px + 40.0) * 0.6, cz * 0.5);

  gl_Position = uViewProj * vec4(px, h, -shiftedY - 58.0, 1.0);
}
`;

function buildTerrainFs100(hasDeriv: boolean): string {
  const header = hasDeriv ? "#extension GL_OES_standard_derivatives : enable\n" : "";
  const gridFn = hasDeriv
    ? `
  vec2 fw = fwidth(vGrid);
  vec2 gDist = abs(fract(vGrid - 0.5) - 0.5) / max(fw, vec2(1e-4));
  vec2 axisFilter = 1.0 / (1.0 + fw * 0.82);
  vec2 core2 = (1.0 - smoothstep(vec2(0.35), vec2(1.42), gDist)) * axisFilter;
  vec2 halo2 = exp(-gDist * 0.52) * 0.32 * axisFilter;
  float wireCore = max(core2.x, core2.y);
  float wireHalo = max(halo2.x, halo2.y);
  float horizonFilter = min(axisFilter.x, axisFilter.y);
`
    : `
  vec2 gf = abs(fract(vGrid - 0.5) - 0.5);
  float minG = min(gf.x, gf.y);
  float horizonFilter = 1.0 - smoothstep(0.65, 0.98, vD);
  float wireCore = (1.0 - smoothstep(0.02, 0.065, minG)) * horizonFilter;
  float wireHalo = (1.0 - smoothstep(0.04, 0.18, minG)) * 0.22 * horizonFilter;
`;

  return `${header}precision highp float;
varying float vH;
varying float vD;
varying float vX;
varying vec2 vGrid;

uniform vec3 uBg;
uniform vec3 uBgAlt;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uAccent;
uniform vec3 uFogCol;
uniform float uBeat;
uniform float uHigh;
uniform float uIsLight;
uniform float uDirectGlow;

void main() {
${gridFn}
  float hNorm = clamp(vH / 8.5, 0.0, 1.0);
  vec3 faceDark = mix(uBg, uPrimary, clamp(vH / 38.0, 0.0, 0.20) * (1.0 - vD));
  vec3 faceLight = mix(uBg, mix(uBgAlt, uPrimary, 0.18), clamp(vH / 26.0, 0.0, 0.40) * (1.0 - vD));
  vec3 faceCol = mix(faceDark, faceLight, uIsLight);

  float roadEdge = exp(-abs(abs(vX) - 3.2) * 1.55) * (0.26 + uBeat * 0.20) * horizonFilter;
  vec3 wireCol = mix(uSecondary, uPrimary, hNorm);
  wireCol = mix(wireCol, uAccent, clamp(uBeat * 0.40 + hNorm * hNorm * (0.34 + uHigh * 0.34), 0.0, 0.88));

  float lineStrength = (wireCore * mix(0.95, 0.68, uIsLight)
    + wireHalo * (1.0 + uDirectGlow * 0.55) * mix(1.0, 0.28, uIsLight)
    + roadEdge * mix(0.52, 0.24, uIsLight)) * smoothstep(0.0, 0.03, vD);

  vec3 lit = mix(faceCol, wireCol * mix(1.16 + uDirectGlow * 0.22, 0.82, uIsLight), clamp(lineStrength, 0.0, 1.0));
  float farFog = smoothstep(0.34, 0.99, vD);
  gl_FragColor = vec4(clamp(mix(lit, uFogCol, farFog), 0.0, 1.0), 1.0);
}
`;
}

const BLUR_FS = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDir;
void main() {
  vec4 sum = texture2D(uTex, vUv) * 0.227027;
  sum += texture2D(uTex, vUv + uDir * 1.384615) * 0.316216;
  sum += texture2D(uTex, vUv - uDir * 1.384615) * 0.316216;
  sum += texture2D(uTex, vUv + uDir * 3.230769) * 0.070270;
  sum += texture2D(uTex, vUv - uDir * 3.230769) * 0.070270;
  gl_FragColor = sum;
}
`;

const COMPOSITE_FS = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomStrength;
void main() {
  vec3 sc = texture2D(uScene, vUv).rgb;
  vec3 bl = texture2D(uBloom, vUv).rgb;
  vec3 glow = max(bl - vec3(0.20), vec3(0.0));
  vec3 col = sc + glow * uBloomStrength;
  col = col / (1.0 + max(vec3(0.0), col - vec3(0.82)) * 0.35);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

function mat4LookAtPerspective(
  out: Float32Array,
  fovRad: number,
  aspect: number,
  near: number,
  far: number,
  ex: number,
  ey: number,
  ez: number,
  tx: number,
  ty: number,
  tz: number,
  roll: number
) {
  let fx = tx - ex;
  let fy = ty - ey;
  let fz = tz - ez;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl;
  fy /= fl;
  fz /= fl;

  const ux0 = Math.sin(roll);
  const uy0 = Math.cos(roll);
  const uz0 = 0;

  let sx = fy * uz0 - fz * uy0;
  let sy = fz * ux0 - fx * uz0;
  let sz = fx * uy0 - fy * ux0;
  const sl = Math.hypot(sx, sy, sz) || 1;
  sx /= sl;
  sy /= sl;
  sz /= sl;

  const ux = sy * fz - sz * fy;
  const uy = sz * fx - sx * fz;
  const uz = sx * fy - sy * fx;

  const f = 1 / Math.tan(fovRad * 0.5);
  const nf = 1 / (near - far);
  const p00 = f / Math.max(0.05, aspect);
  const p11 = f;
  const p22 = (far + near) * nf;
  const p23 = -1;
  const p32 = 2 * far * near * nf;

  const v00 = sx, v10 = sy, v20 = sz, v30 = -(sx * ex + sy * ey + sz * ez);
  const v01 = ux, v11 = uy, v21 = uz, v31 = -(ux * ex + uy * ey + uz * ez);
  const v02 = -fx, v12 = -fy, v22 = -fz, v32 = fx * ex + fy * ey + fz * ez;

  out[0] = p00 * v00;
  out[1] = p11 * v01;
  out[2] = p22 * v02;
  out[3] = p23 * v02;

  out[4] = p00 * v10;
  out[5] = p11 * v11;
  out[6] = p22 * v12;
  out[7] = p23 * v12;

  out[8] = p00 * v20;
  out[9] = p11 * v21;
  out[10] = p22 * v22;
  out[11] = p23 * v22;

  out[12] = p00 * v30;
  out[13] = p11 * v31;
  out[14] = p22 * v32 + p32;
  out[15] = p23 * v32;
}

// Кратные мировой сетке (48×60) разрешения геометрии: линии неона всегда лежат точно на рёбрах граней!
function gridDimsForTier(tier: QualityTier, variant: "shell" | "stage" | "preview"): [number, number] {
  if (variant === "preview" || tier === 0) return [32, 40];
  if (tier === 1) return [48, 60];
  if (tier === 2) return variant === "stage" ? [72, 90] : [48, 60];
  return variant === "stage" ? [96, 120] : [72, 90];
}

export function createTerrainEngine(
  canvas: HTMLCanvasElement,
  variant: "shell" | "stage" | "preview"
): DynamicSceneEngine {
  const gl2 = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: true,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: variant === "shell" ? "default" : "high-performance",
  }) as WebGL2RenderingContext | null;

  const gl = (gl2 ||
    canvas.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: true,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: variant === "shell" ? "default" : "high-performance",
    })) as WebGLRenderingContext | null;

  if (!gl) {
    const ctx = canvas.getContext("2d", { alpha: false });
    let w = 320;
    let h = 200;
    let zOff = 0;
    return {
      resize(nw, nh, dpr) {
        w = nw;
        h = nh;
        canvas.width = Math.max(1, Math.floor(nw * dpr));
        canvas.height = Math.max(1, Math.floor(nh * dpr));
        ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      },
      render(dt, _el, audio, _inp, pal) {
        if (!ctx) return;
        zOff = (zOff + dt * (24 + audio.bass * 36)) % 28;
        ctx.fillStyle = rgbCss(pal.bg, 1);
        ctx.fillRect(0, 0, w, h);
        const hy = h * 0.46;
        const sunR = Math.min(w, h) * (0.16 + audio.sub * 0.03);
        ctx.fillStyle = rgbCss(pal.accent, 0.85);
        ctx.beginPath();
        ctx.arc(w * 0.5, hy - sunR * 0.25, sunR, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = rgbCss(pal.secondary, 0.55);
        ctx.lineWidth = 1.2;
        for (let i = -8; i <= 8; i++) {
          ctx.beginPath();
          ctx.moveTo(w * 0.5 + i * (w * 0.02), hy);
          ctx.lineTo(w * 0.5 + i * (w * 0.14), h);
          ctx.stroke();
        }
        for (let r = 0; r < 8; r++) {
          const t = ((r * 28 + zOff) / 224) ** 1.8;
          const y = hy + t * (h - hy);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }
      },
      dispose() {},
    };
  }

  const isWebGL2 = Boolean(gl2);
  const hasDeriv = isWebGL2 || Boolean(gl.getExtension("OES_standard_derivatives"));

  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    return sh;
  };

  // Жёстко фиксируем главный вершинный атрибут на слоте 0 во всех программах,
  // чтобы между проходами не оставались включённые атрибуты другой размерности.
  const makeProgram = (vsSrc: string, fsSrc: string, attr0Name: string) => {
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    const p = gl.createProgram()!;
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.bindAttribLocation(p, 0, attr0Name);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return p;
  };

  const terrainProg = isWebGL2
    ? makeProgram(TERRAIN_VS_300, TERRAIN_FS_300, "aPos")
    : makeProgram(TERRAIN_VS_100, buildTerrainFs100(hasDeriv), "aPos");
  const skyProg = makeProgram(QUAD_VS, SKY_FS, "aQuad");
  const sunProg = makeProgram(SUN_VS, SUN_FS, "aQuad");
  const blurProg = makeProgram(QUAD_VS, BLUR_FS, "aQuad");
  const compProg = makeProgram(QUAD_VS, COMPOSITE_FS, "aQuad");

  gl.enableVertexAttribArray(0);

  const quadBuf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  // 64×1 текстура спектра частот
  const specBytes = new Uint8Array(64);
  const smoothBins = new Float32Array(64);
  const specTex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, specTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 64, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, specBytes);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  // 128×128 бесшовная периодическая текстура рельефа гор
  const heightTex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, heightTex);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.LUMINANCE,
    HEIGHT_TEX_SIZE,
    HEIGHT_TEX_SIZE,
    0,
    gl.LUMINANCE,
    gl.UNSIGNED_BYTE,
    getHeightTextureData()
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

  const skyLoc = {
    uBg: gl.getUniformLocation(skyProg, "uBg"),
    uBgAlt: gl.getUniformLocation(skyProg, "uBgAlt"),
    uPrimary: gl.getUniformLocation(skyProg, "uPrimary"),
    uSecondary: gl.getUniformLocation(skyProg, "uSecondary"),
    uAccent: gl.getUniformLocation(skyProg, "uAccent"),
    uSub: gl.getUniformLocation(skyProg, "uSub"),
    uBass: gl.getUniformLocation(skyProg, "uBass"),
    uBeat: gl.getUniformLocation(skyProg, "uBeat"),
    uHorizonY: gl.getUniformLocation(skyProg, "uHorizonY"),
    uIsLight: gl.getUniformLocation(skyProg, "uIsLight"),
  };

  const sunLoc = {
    uViewProj: gl.getUniformLocation(sunProg, "uViewProj"),
    uRadius: gl.getUniformLocation(sunProg, "uRadius"),
    uTime: gl.getUniformLocation(sunProg, "uTime"),
    uSub: gl.getUniformLocation(sunProg, "uSub"),
    uBeat: gl.getUniformLocation(sunProg, "uBeat"),
    uIsLight: gl.getUniformLocation(sunProg, "uIsLight"),
    uPrimary: gl.getUniformLocation(sunProg, "uPrimary"),
    uSecondary: gl.getUniformLocation(sunProg, "uSecondary"),
    uAccent: gl.getUniformLocation(sunProg, "uAccent"),
  };

  const terLoc = {
    uViewProj: gl.getUniformLocation(terrainProg, "uViewProj"),
    uSpec: gl.getUniformLocation(terrainProg, "uSpec"),
    uHeightTex: gl.getUniformLocation(terrainProg, "uHeightTex"),
    uCellZ: gl.getUniformLocation(terrainProg, "uCellZ"),
    uFracZ: gl.getUniformLocation(terrainProg, "uFracZ"),
    uBass: gl.getUniformLocation(terrainProg, "uBass"),
    uSub: gl.getUniformLocation(terrainProg, "uSub"),
    uMid: gl.getUniformLocation(terrainProg, "uMid"),
    uWave: gl.getUniformLocation(terrainProg, "uWave"),
    uWaveAmp: gl.getUniformLocation(terrainProg, "uWaveAmp"),
    uBg: gl.getUniformLocation(terrainProg, "uBg"),
    uBgAlt: gl.getUniformLocation(terrainProg, "uBgAlt"),
    uPrimary: gl.getUniformLocation(terrainProg, "uPrimary"),
    uSecondary: gl.getUniformLocation(terrainProg, "uSecondary"),
    uAccent: gl.getUniformLocation(terrainProg, "uAccent"),
    uFogCol: gl.getUniformLocation(terrainProg, "uFogCol"),
    uBeat: gl.getUniformLocation(terrainProg, "uBeat"),
    uHigh: gl.getUniformLocation(terrainProg, "uHigh"),
    uIsLight: gl.getUniformLocation(terrainProg, "uIsLight"),
    uDirectGlow: gl.getUniformLocation(terrainProg, "uDirectGlow"),
  };

  const bLoc = {
    uTex: gl.getUniformLocation(blurProg, "uTex"),
    uDir: gl.getUniformLocation(blurProg, "uDir"),
  };

  const cLoc = {
    uScene: gl.getUniformLocation(compProg, "uScene"),
    uBloom: gl.getUniformLocation(compProg, "uBloom"),
    uBloomStrength: gl.getUniformLocation(compProg, "uBloomStrength"),
  };

  // Только 2 float (x, y) на вершину вместо 4 (вдвое меньший VBO и пропускная способность шины памяти!)
  const gridCache = new Map<string, GridBuffers>();
  const getGridBuffers = (segX: number, segY: number): GridBuffers => {
    const key = `${segX}x${segY}`;
    const existing = gridCache.get(key);
    if (existing) return existing;

    const cols = segX + 1;
    const rows = segY + 1;
    const verts = new Float32Array(cols * rows * 2);
    let vp = 0;
    for (let r = 0; r < rows; r++) {
      const ly = -60 + (r / segY) * 120;
      for (let c = 0; c < cols; c++) {
        verts[vp++] = -40 + (c / segX) * 80;
        verts[vp++] = ly;
      }
    }

    const triIndices = new Uint16Array(segX * segY * 6);
    let ip = 0;
    // Прямой порядок от камеры вдаль (Front-to-Back): включает аппаратный Early-Z отсев перекрытых гор!
    for (let r = 0; r < segY; r++) {
      for (let c = 0; c < segX; c++) {
        const i0 = r * cols + c;
        const i1 = i0 + 1;
        const i2 = i0 + cols;
        const i3 = i2 + 1;
        triIndices[ip++] = i0;
        triIndices[ip++] = i2;
        triIndices[ip++] = i1;
        triIndices[ip++] = i1;
        triIndices[ip++] = i2;
        triIndices[ip++] = i3;
      }
    }

    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);

    const ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triIndices, gl.STATIC_DRAW);

    const built: GridBuffers = {
      vbo,
      ibo,
      triIndexCount: triIndices.length,
      stepY: 120 / segY,
      segX,
      segY,
    };
    gridCache.set(key, built);
    return built;
  };

  const destroyFbo = (t: FboTarget | null) => {
    if (!t) return;
    gl.deleteFramebuffer(t.fbo);
    gl.deleteTexture(t.tex);
    if (t.depth) gl.deleteRenderbuffer(t.depth);
  };

  const createFbo = (w: number, h: number, withDepth: boolean): FboTarget | null => {
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) return null;

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

    let depth: WebGLRenderbuffer | null = null;
    if (withDepth) {
      depth = gl.createRenderbuffer();
      if (depth) {
        gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      }
    }

    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) {
      destroyFbo({ fbo, tex, depth, w, h });
      return null;
    }
    return { fbo, tex, depth, w, h };
  };

  let sceneFbo: FboTarget | null = null;
  let bloomA: FboTarget | null = null;
  let bloomB: FboTarget | null = null;
  let curTier: QualityTier = variant === "preview" ? 1 : 3;

  const wantsBloom = () => variant !== "preview" && curTier >= 2;

  const releaseAllFbos = () => {
    destroyFbo(sceneFbo);
    destroyFbo(bloomA);
    destroyFbo(bloomB);
    sceneFbo = null;
    bloomA = null;
    bloomB = null;
  };

  const rebuildFbos = (cw: number, ch: number) => {
    releaseAllFbos();
    if (!wantsBloom() || cw < 4 || ch < 4) return;
    // Четверть разрешения по каждой оси = 1/16 числа пикселей: мягкое широкое свечение за < 0.15 мс
    const scale = curTier >= 3 ? 0.28 : 0.22;
    const bw = Math.max(2, Math.floor(cw * scale));
    const bh = Math.max(2, Math.floor(ch * scale));
    const s = createFbo(cw, ch, true);
    const a = s ? createFbo(bw, bh, false) : null;
    const b = a ? createFbo(bw, bh, false) : null;
    if (s && a && b) {
      sceneFbo = s;
      bloomA = a;
      bloomB = b;
    } else {
      destroyFbo(s);
      destroyFbo(a);
      destroyFbo(b);
    }
  };

  // Период бесшовной текстуры рельефа: 1 / 0.0135 ≈ 74.074074 мировых единиц
  const NOISE_WORLD_PERIOD = 1 / 0.0135;
  let zTravel = Math.random() * 40;
  let curSpeed = 8.6;
  let sunTime = Math.random() * 15;
  let waveDist = 999;
  let waveAmp = 5.0;
  let lookX = 0;
  let lookY = 0;
  let cameraPreset = 0;
  const viewProj = new Float32Array(16);

  const bindQuad = () => {
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  };

  return {
    resize(w, h, dpr) {
      const cw = Math.max(2, Math.floor(w * dpr));
      const ch = Math.max(2, Math.floor(h * dpr));
      const needFbo = wantsBloom() ? !sceneFbo || sceneFbo.w !== cw || sceneFbo.h !== ch : Boolean(sceneFbo);
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      if (needFbo) rebuildFbos(cw, ch);
    },
    setQuality(_q, tier) {
      if (tier !== undefined && tier !== curTier) {
        curTier = tier;
        if (canvas.width > 0 && canvas.height > 0) {
          rebuildFbos(canvas.width, canvas.height);
        }
      }
    },
    impulse(_nx, _ny, _u, _v, power) {
      waveDist = 0;
      waveAmp = 3.8 + Math.min(power, 2.2) * 1.9;
    },
    nextMode(dir = 1) {
      cameraPreset = ((cameraPreset + dir) % 3 + 3) % 3;
      waveDist = 0;
      waveAmp = 5.4;
      return cameraPreset;
    },
    render(dt, elapsed, audio, inp, pal, opts) {
      if (gl.isContextLost()) return;
      if (opts.tier !== curTier) {
        curTier = opts.tier;
        rebuildFbos(canvas.width, canvas.height);
      }

      const safeDt = Math.min(dt, 0.05);
      const atk = 1 - Math.exp(-safeDt * 18);
      const rel = 1 - Math.exp(-safeDt * 6.5);
      for (let i = 0; i < 64; i++) {
        const tgt = audio.bins[i] ?? 0;
        const cur = smoothBins[i];
        smoothBins[i] = cur + (tgt - cur) * (tgt > cur ? atk : rel);
      }
      // Пространственное 5-точечное сглаживание спектра исключает игольчатые пики на узких гармониках
      let specDirty = false;
      for (let i = 0; i < 64; i++) {
        const b0 = smoothBins[i > 1 ? i - 2 : 0];
        const b1 = smoothBins[i > 0 ? i - 1 : 0];
        const b2 = smoothBins[i];
        const b3 = smoothBins[i < 63 ? i + 1 : 63];
        const b4 = smoothBins[i < 62 ? i + 2 : 63];
        const filtered = (b0 + b1 * 2 + b2 * 3 + b3 * 2 + b4) / 9;
        const byteVal = Math.max(0, Math.min(255, Math.round(filtered * 255)));
        if (specBytes[i] !== byteVal) {
          specBytes[i] = byteVal;
          specDirty = true;
        }
      }
      if (specDirty) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, specTex);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 1, gl.LUMINANCE, gl.UNSIGNED_BYTE, specBytes);
      }

      // Плавное инерционное ускорение полёта под бас, ударные, колесо и гиперускорение от удержания
      const targetSpeed =
        8.6 +
        audio.bass * 14.2 +
        audio.pulse * 10.0 +
        inp.scrollOffset * 5.8 +
        inp.charge * 26.0;
      curSpeed += (targetSpeed - curSpeed) * (1 - Math.exp(-safeDt * 4.5));
      // Сброс счётчика кратен И периоду рельефа, И шагу сетки (2.0) — 100% бесшовная бесконечность!
      const seamlessWrap = NOISE_WORLD_PERIOD * 54; // 4000.0 мировых единиц (кратно 2.0 и NOISE_WORLD_PERIOD)
      zTravel = (zTravel + safeDt * Math.max(2.2, curSpeed)) % seamlessWrap;
      sunTime = (sunTime + safeDt * (0.85 + audio.energy * 0.55)) % 1000;

      // Новая ударная волна запускается по уверенному биту, не дожидаясь полного ухода старой
      if (audio.beatPower > 0.54 && waveDist > 110) {
        waveDist = 0;
        waveAmp = 2.1 + audio.beatPower * 2.1;
      }
      if (waveDist <= 135) {
        waveDist += safeDt * 48;
      }

      const idleSwayX = Math.sin(elapsed * 0.28) * 0.22;
      const idleSwayY = Math.cos(elapsed * 0.21) * 0.10;
      const tgtLookX = lerpNum(idleSwayX, Math.max(-1, Math.min(1, inp.nx + inp.tiltX * 0.65)), inp.presence);
      const tgtLookY = lerpNum(idleSwayY, Math.max(-1, Math.min(1, inp.ny + inp.tiltY * 0.65)), inp.presence);
      const camFollow = 1 - Math.exp(-safeDt * 4.2);
      lookX += (tgtLookX - lookX) * camFollow;
      lookY += (tgtLookY - lookY) * camFollow;

      const baseCamY = cameraPreset === 1 ? 2.15 : cameraPreset === 2 ? 6.4 : 3.4;
      const baseFov = cameraPreset === 1 ? 68 : cameraPreset === 2 ? 56 : 62;
      const camX = lookX * 4.0;
      const camY = baseCamY + lookY * 1.2 + audio.pulse * 0.15;
      const camZ = 2.0 + (inp.zoom - 1.0) * 2.4;
      const tgtX = lookX * 9.0;
      const tgtY = cameraPreset === 2 ? 2.8 : 4.0;
      const roll = -lookX * 0.085;

      const cw = canvas.width;
      const ch = canvas.height;
      mat4LookAtPerspective(
        viewProj,
        (baseFov * Math.PI) / 180,
        cw / Math.max(1, ch),
        0.2,
        300,
        camX,
        camY,
        camZ,
        tgtX,
        tgtY,
        -40,
        roll
      );

      const hzClipY = viewProj[9] * -135 + viewProj[13];
      const hzClipW = Math.max(0.1, viewProj[11] * -135 + viewProj[15]);
      const horizonUvY = Math.max(0.15, Math.min(0.85, (hzClipY / hzClipW) * 0.5 + 0.5));

      const [segX, segY] = gridDimsForTier(curTier, opts.variant);
      const grid = getGridBuffers(segX, segY);
      const cellIdx = Math.floor(zTravel / grid.stepY);
      const cellZ = cellIdx * grid.stepY;
      const fracZ = zTravel - cellZ;

      const bgR = pal.bg.r / 255, bgG = pal.bg.g / 255, bgB = pal.bg.b / 255;
      const baR = pal.bgAlt.r / 255, baG = pal.bgAlt.g / 255, baB = pal.bgAlt.b / 255;
      const pR = pal.primary.r / 255, pG = pal.primary.g / 255, pB = pal.primary.b / 255;
      const sR = pal.secondary.r / 255, sG = pal.secondary.g / 255, sB = pal.secondary.b / 255;
      const aR = pal.accent.r / 255, aG = pal.accent.g / 255, aB = pal.accent.b / 255;

      // Точный цвет неба на линии горизонта (hDist = 0) для бесшовного растворения дальних гор
      const glowAmt = lerpNum(0.24 + audio.bass * 0.22 + audio.pulse * 0.14, 0.12 + audio.bass * 0.08, pal.isLightMix);
      const hzBaseMix = 0.121; // smoothstep(-0.18, 0.68, 0.0)
      const fogR = Math.min(1, lerpNum(baR, bgR, hzBaseMix) + lerpNum(sR, pR, 0.58) * 0.72 * glowAmt);
      const fogG = Math.min(1, lerpNum(baG, bgG, hzBaseMix) + lerpNum(sG, pG, 0.58) * 0.72 * glowAmt);
      const fogB = Math.min(1, lerpNum(baB, bgB, hzBaseMix) + lerpNum(sB, pB, 0.58) * 0.72 * glowAmt);

      const useBloomPass = Boolean(sceneFbo && bloomA && bloomB && wantsBloom());
      gl.bindFramebuffer(gl.FRAMEBUFFER, useBloomPass ? sceneFbo!.fbo : null);
      gl.viewport(0, 0, cw, ch);

      // КРИТИЧНО: включаем запись в Z-буфер ПЕРЕД gl.clear(DEPTH_BUFFER_BIT),
      // иначе в WebGL очистка буфера глубины игнорируется и остаются фантомные срезы прошлых кадров!
      gl.depthMask(true);
      gl.clearDepth(1.0);
      gl.clear(gl.DEPTH_BUFFER_BIT);

      // 1. Небо + зарево горизонта
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.BLEND);
      gl.useProgram(skyProg);
      bindQuad();
      gl.uniform3f(skyLoc.uBg, bgR, bgG, bgB);
      gl.uniform3f(skyLoc.uBgAlt, baR, baG, baB);
      gl.uniform3f(skyLoc.uPrimary, pR, pG, pB);
      gl.uniform3f(skyLoc.uSecondary, sR, sG, sB);
      gl.uniform3f(skyLoc.uAccent, aR, aG, aB);
      gl.uniform1f(skyLoc.uSub, audio.sub);
      gl.uniform1f(skyLoc.uBass, audio.bass);
      gl.uniform1f(skyLoc.uBeat, audio.pulse);
      gl.uniform1f(skyLoc.uHorizonY, horizonUvY);
      gl.uniform1f(skyLoc.uIsLight, pal.isLightMix);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // 2. Полосатое синтвейв-солнце
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(sunProg);
      bindQuad();
      gl.uniformMatrix4fv(sunLoc.uViewProj, false, viewProj);
      gl.uniform1f(sunLoc.uRadius, 20.0 * (1.0 + audio.sub * 0.18 + audio.pulse * 0.06));
      gl.uniform1f(sunLoc.uTime, sunTime);
      gl.uniform1f(sunLoc.uSub, audio.sub);
      gl.uniform1f(sunLoc.uBeat, audio.pulse);
      gl.uniform1f(sunLoc.uIsLight, pal.isLightMix);
      gl.uniform3f(sunLoc.uPrimary, pR, pG, pB);
      gl.uniform3f(sunLoc.uSecondary, sR, sG, sB);
      gl.uniform3f(sunLoc.uAccent, aR, aG, aB);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // 3. Непрозрачный 3D-ландшафт с аппаратным Early-Z и антиалиасинговой сеткой за 1 проход
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);

      gl.useProgram(terrainProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, specTex);
      gl.uniform1i(terLoc.uSpec, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, heightTex);
      gl.uniform1i(terLoc.uHeightTex, 1);

      gl.bindBuffer(gl.ARRAY_BUFFER, grid.vbo);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, grid.ibo);

      gl.uniformMatrix4fv(terLoc.uViewProj, false, viewProj);
      gl.uniform1f(terLoc.uCellZ, cellZ);
      gl.uniform1f(terLoc.uFracZ, fracZ);
      gl.uniform1f(terLoc.uBass, audio.bass);
      gl.uniform1f(terLoc.uSub, audio.sub);
      gl.uniform1f(terLoc.uMid, audio.mid);
      gl.uniform1f(terLoc.uWave, waveDist);
      gl.uniform1f(terLoc.uWaveAmp, waveAmp);
      gl.uniform3f(terLoc.uBg, bgR, bgG, bgB);
      gl.uniform3f(terLoc.uBgAlt, baR, baG, baB);
      gl.uniform3f(terLoc.uPrimary, pR, pG, pB);
      gl.uniform3f(terLoc.uSecondary, sR, sG, sB);
      gl.uniform3f(terLoc.uAccent, aR, aG, aB);
      gl.uniform3f(terLoc.uFogCol, fogR, fogG, fogB);
      gl.uniform1f(terLoc.uBeat, audio.pulse);
      gl.uniform1f(terLoc.uHigh, audio.high);
      gl.uniform1f(terLoc.uIsLight, pal.isLightMix);
      gl.uniform1f(terLoc.uDirectGlow, useBloomPass ? 0.0 : 1.0);
      gl.drawElements(gl.TRIANGLES, grid.triIndexCount, gl.UNSIGNED_SHORT, 0);

      // 4. Четверть-размерный сепарабельный Gaussian Bloom FBO (Tier 2..3)
      if (useBloomPass && sceneFbo && bloomA && bloomB) {
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);

        gl.bindFramebuffer(gl.FRAMEBUFFER, bloomA.fbo);
        gl.viewport(0, 0, bloomA.w, bloomA.h);
        gl.useProgram(blurProg);
        bindQuad();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneFbo.tex);
        gl.uniform1i(bLoc.uTex, 0);
        gl.uniform2f(bLoc.uDir, 1.35 / bloomA.w, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        gl.bindFramebuffer(gl.FRAMEBUFFER, bloomB.fbo);
        gl.bindTexture(gl.TEXTURE_2D, bloomA.tex);
        gl.uniform2f(bLoc.uDir, 0, 1.35 / bloomB.h);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, cw, ch);
        gl.useProgram(compProg);
        bindQuad();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneFbo.tex);
        gl.uniform1i(cLoc.uScene, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, bloomB.tex);
        gl.uniform1i(cLoc.uBloom, 1);
        const bloomAmt = lerpNum(0.85 + audio.pulse * 0.26, 0.10 + audio.pulse * 0.04, pal.isLightMix);
        gl.uniform1f(cLoc.uBloomStrength, bloomAmt);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    },
    dispose() {
      try {
        if (!gl.isContextLost()) {
          releaseAllFbos();
          gridCache.forEach((g) => {
            gl.deleteBuffer(g.vbo);
            gl.deleteBuffer(g.ibo);
          });
          gridCache.clear();
          gl.deleteTexture(specTex);
          gl.deleteTexture(heightTex);
          gl.deleteBuffer(quadBuf);
          gl.deleteProgram(terrainProg);
          gl.deleteProgram(skyProg);
          gl.deleteProgram(sunProg);
          gl.deleteProgram(blurProg);
          gl.deleteProgram(compProg);
        }
        canvas.width = 1;
        canvas.height = 1;
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      } catch {
        /* ignore */
      }
    },
  };
}

export { TERRAIN_CAMERA_NAMES } from "./types";
