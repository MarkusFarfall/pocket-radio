import { lerpNum, rgbCss, type DynamicSceneEngine, type QualityTier } from "./types";

interface FboTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  depth?: WebGLRenderbuffer | null;
  w: number;
  h: number;
}

interface GridBuffers {
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  lineIbo: WebGLBuffer;
  triIndexCount: number;
  lineIndexCount: number;
  stepY: number;
  segX: number;
  segY: number;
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
  // Расширяем квад до 1.85 радиуса, чтобы вместить мягкую солнечную корону без обрезки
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
  if (r > 1.85) discard;

  float y01 = clamp(vLocal.y * 0.5 + 0.5, 0.0, 1.0);
  // Классические симметричные горизонтальные прорези синтвейв-солнца без разрыва фазы fract()
  float cutMask = smoothstep(0.54, 0.40, y01);
  float cut = smoothstep(0.54, 0.0, y01) * 0.62;
  float band = abs(fract(y01 * 13.0 - uTime * 0.4) - 0.5) * 2.0;
  float stripe = mix(1.0, smoothstep(cut - 0.065, cut + 0.065, band), cutMask);
  float disc = smoothstep(1.015, 0.982, r) * stripe;

  vec3 discCol = mix(uAccent, uPrimary, smoothstep(0.10, 0.88, y01));
  discCol = mix(discCol, uSecondary, smoothstep(0.78, 1.0, y01) * 0.35);

  float corona = exp(-max(0.0, r - 0.86) * 3.6) * (0.30 + uSub * 0.24 + uBeat * 0.18);
  vec3 coronaCol = mix(uPrimary, uAccent, 0.45);

  float alpha = clamp(disc * mix(0.96, 0.82, uIsLight) + corona * mix(0.85, 0.32, uIsLight), 0.0, 1.0);
  vec3 col = (discCol * disc * (1.05 + uBeat * 0.20) + coronaCol * corona) / max(alpha, 1e-4);

  gl_FragColor = vec4(clamp(col, 0.0, 1.4), alpha);
}
`;

const TERRAIN_VS = `
precision highp float;
attribute vec4 aGrid;
uniform mat4 uViewProj;
uniform sampler2D uSpec;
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

float h21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
    mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

void main() {
  float px = aGrid.x;
  float localY = aGrid.y;
  // Привязка вершин к мировой сетке (clipmap snapping): исключает «плавание» полигонов
  // и заставляет поперечные линии дорожного полотна реально нестись под камерой.
  float shiftedY = localY - uFracZ;
  float dist = shiftedY + 60.0;
  float cz = localY + uCellZ;

  float valley = smoothstep(3.0, 20.0, abs(px));
  float sp = texture2D(uSpec, vec2(clamp(abs(px) / 40.0, 0.0, 1.0), 0.5)).r;

  float ridge = (vnoise(vec2(px, cz) * 0.16) * 5.8 + vnoise(vec2(px, cz) * 0.5) * 1.4)
    * valley * (0.45 + uBass * 1.18 + uSub * 0.48);
  float specLift = sp * valley * (6.8 + uMid * 2.1);
  float shock = exp(-pow((dist - uWave) * 0.22, 2.0)) * uWaveAmp * (0.32 + valley * 0.68) * step(uWave, 128.0);

  float h = ridge + specLift + shock;
  vH = h;
  vD = clamp(dist / 120.0, 0.0, 1.0);
  vX = px;
  vGrid = aGrid.zw;

  vec3 worldPos = vec3(px, h, -shiftedY - 58.0);
  gl_Position = uViewProj * vec4(worldPos, 1.0);
}
`;

function buildTerrainFs(webgl2: boolean, hasDeriv: boolean): string {
  const header = !webgl2 && hasDeriv ? "#extension GL_OES_standard_derivatives : enable\n" : "";
  const gridFn =
    webgl2 || hasDeriv
      ? `
  vec2 fw = fwidth(vGrid);
  vec2 gDist = abs(fract(vGrid - 0.5) - 0.5) / max(fw, vec2(1e-4));
  float minPx = min(gDist.x, gDist.y);
  // Плавное подавление муара на дальнем горизонте, когда шаг сетки меньше пикселя
  float horizonFilter = 1.0 / (1.0 + max(fw.x, fw.y) * 0.65);
  float wireCore = (1.0 - smoothstep(0.35, 1.45, minPx)) * horizonFilter;
  float wireHalo = exp(-minPx * 0.52) * 0.34 * horizonFilter;
`
      : `
  vec2 gf = abs(fract(vGrid - 0.5) - 0.5);
  float minG = min(gf.x, gf.y);
  float wireCore = 1.0 - smoothstep(0.02, 0.065, minG);
  float wireHalo = (1.0 - smoothstep(0.04, 0.18, minG)) * 0.22;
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
uniform float uBeat;
uniform float uHigh;
uniform float uIsLight;
uniform float uDirectGlow;

void main() {
  // Плавное растворение у самого края перед камерой и в тумане дальнего горизонта
  float nearFade = smoothstep(0.0, 0.035, vD);
  float farFog = smoothstep(0.30, 0.985, vD);
  float vis = nearFade * (1.0 - farFog);
  if (vis <= 0.002) discard;

  // Тёмная заливка граней гор перекрывает нижний край солнца и задние хребты
  float hNorm = clamp(vH / 8.5, 0.0, 1.0);
  vec3 faceDark = mix(uBg, uPrimary, clamp(vH / 38.0, 0.0, 0.22) * (1.0 - vD));
  vec3 faceLight = mix(uBg, mix(uBgAlt, uPrimary, 0.18), clamp(vH / 26.0, 0.0, 0.42) * (1.0 - vD));
  vec3 faceCol = mix(faceDark, faceLight, uIsLight);

${gridFn}
  // Центральная осевая линия шоссе слегка подсвечена акцентом
  float roadEdge = exp(-abs(abs(vX) - 3.0) * 1.6) * (0.28 + uBeat * 0.22);

  vec3 wireCol = mix(uSecondary, uPrimary, hNorm);
  wireCol = mix(wireCol, uAccent, clamp(uBeat * 0.42 + hNorm * hNorm * (0.35 + uHigh * 0.35), 0.0, 0.88));

  float lineStrength = wireCore * mix(0.95, 0.68, uIsLight)
    + wireHalo * (1.0 + uDirectGlow * 0.55) * mix(1.0, 0.28, uIsLight)
    + roadEdge * mix(0.55, 0.25, uIsLight);

  vec3 lit = mix(faceCol, wireCol * mix(1.18 + uDirectGlow * 0.24, 0.82, uIsLight), clamp(lineStrength, 0.0, 1.0));
  vec3 fogCol = mix(uBgAlt, uBg, 0.38);
  vec3 finalCol = mix(lit, fogCol, farFog);

  // Мягкое появление у ближнего среза и бесшовное растворение самой дальней кромки в зареве солнца
  float horizonAlpha = 1.0 - smoothstep(0.80, 0.995, vD);
  gl_FragColor = vec4(clamp(finalCol, 0.0, 1.35), nearFade * horizonAlpha);
}
`;
}

const TERRAIN_LINE_FS = `
precision highp float;
varying float vH;
varying float vD;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uAccent;
uniform float uBeat;
uniform float uIsLight;

void main() {
  float nearFade = smoothstep(0.0, 0.035, vD);
  float farFog = smoothstep(0.28, 0.98, vD);
  float alpha = nearFade * (1.0 - farFog) * mix(0.86, 0.56, uIsLight);
  if (alpha <= 0.004) discard;
  float hNorm = clamp(vH / 8.5, 0.0, 1.0);
  vec3 col = mix(uSecondary, uPrimary, hNorm);
  col = mix(col, uAccent, uBeat * 0.42 + hNorm * 0.28);
  gl_FragColor = vec4(col, alpha);
}
`;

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
  // Мягкий порог свечения только для ярких неоновых рёбер и диска солнца
  vec3 glow = max(bl - vec3(0.18), vec3(0.0));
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

  // s = f × up
  let sx = fy * uz0 - fz * uy0;
  let sy = fz * ux0 - fx * uz0;
  let sz = fx * uy0 - fy * ux0;
  const sl = Math.hypot(sx, sy, sz) || 1;
  sx /= sl;
  sy /= sl;
  sz /= sl;

  // u = s × f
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

  // Column-major P * V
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

function gridDimsForTier(tier: QualityTier, variant: "shell" | "stage" | "preview"): [number, number] {
  if (variant === "preview" || tier === 0) return [44, 56];
  if (tier === 1) return [60, 78];
  if (tier === 2) return [84, 108];
  return variant === "stage" ? [110, 140] : [92, 118];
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
    powerPreference: "high-performance",
  }) as WebGL2RenderingContext | null;

  const gl = (gl2 ||
    canvas.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: true,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    })) as WebGLRenderingContext | null;

  if (!gl) {
    // Надёжный 2D-фолбэк на случай отключённого WebGL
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

  const makeProgram = (vsSrc: string, fsSrc: string) => {
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    const p = gl.createProgram()!;
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return p;
  };

  // Примечание: в WebGL2 стандартный GLSL 1.00 не включает fwidth без #version 300 es,
  // поэтому проверим линковку шейдера с fwidth и при необходимости используем GL_OES_standard_derivatives / линейный фолбэк.
  let terrainProg: WebGLProgram;
  let useLineOverlay = false;
  if (isWebGL2) {
    const vs300 = `#version 300 es
precision highp float;
in vec4 aGrid;
uniform mat4 uViewProj;
uniform sampler2D uSpec;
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
float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float px = aGrid.x;
  float localY = aGrid.y;
  float shiftedY = localY - uFracZ;
  float dist = shiftedY + 60.0;
  float cz = localY + uCellZ;
  float valley = smoothstep(3.0, 20.0, abs(px));
  float sp = texture(uSpec, vec2(clamp(abs(px) / 40.0, 0.0, 1.0), 0.5)).r;
  float ridge = (vnoise(vec2(px, cz) * 0.16) * 5.8 + vnoise(vec2(px, cz) * 0.5) * 1.4)
    * valley * (0.45 + uBass * 1.18 + uSub * 0.48);
  float specLift = sp * valley * (6.8 + uMid * 2.1);
  float shock = exp(-pow((dist - uWave) * 0.22, 2.0)) * uWaveAmp * (0.32 + valley * 0.68) * step(uWave, 128.0);
  float h = ridge + specLift + shock;
  vH = h;
  vD = clamp(dist / 120.0, 0.0, 1.0);
  vX = px;
  vGrid = aGrid.zw;
  gl_Position = uViewProj * vec4(px, h, -shiftedY - 58.0, 1.0);
}`;
    const fs300 = `#version 300 es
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
uniform float uBeat;
uniform float uHigh;
uniform float uIsLight;
uniform float uDirectGlow;
out vec4 outColor;
void main() {
  float nearFade = smoothstep(0.0, 0.035, vD);
  float farFog = smoothstep(0.30, 0.985, vD);
  if (nearFade * (1.0 - farFog) <= 0.002) discard;
  float hNorm = clamp(vH / 8.5, 0.0, 1.0);
  vec3 faceDark = mix(uBg, uPrimary, clamp(vH / 38.0, 0.0, 0.22) * (1.0 - vD));
  vec3 faceLight = mix(uBg, mix(uBgAlt, uPrimary, 0.18), clamp(vH / 26.0, 0.0, 0.42) * (1.0 - vD));
  vec3 faceCol = mix(faceDark, faceLight, uIsLight);
  vec2 fw = fwidth(vGrid);
  vec2 gDist = abs(fract(vGrid - 0.5) - 0.5) / max(fw, vec2(1e-4));
  float minPx = min(gDist.x, gDist.y);
  float horizonFilter = 1.0 / (1.0 + max(fw.x, fw.y) * 0.65);
  float wireCore = (1.0 - smoothstep(0.35, 1.45, minPx)) * horizonFilter;
  float wireHalo = exp(-minPx * 0.52) * 0.34 * horizonFilter;
  float roadEdge = exp(-abs(abs(vX) - 3.0) * 1.6) * (0.28 + uBeat * 0.22);
  vec3 wireCol = mix(uSecondary, uPrimary, hNorm);
  wireCol = mix(wireCol, uAccent, clamp(uBeat * 0.42 + hNorm * hNorm * (0.35 + uHigh * 0.35), 0.0, 0.88));
  float lineStrength = wireCore * mix(0.95, 0.68, uIsLight)
    + wireHalo * (1.0 + uDirectGlow * 0.55) * mix(1.0, 0.28, uIsLight)
    + roadEdge * mix(0.55, 0.25, uIsLight);
  vec3 lit = mix(faceCol, wireCol * mix(1.18 + uDirectGlow * 0.24, 0.82, uIsLight), clamp(lineStrength, 0.0, 1.0));
  vec3 fogCol = mix(uBgAlt, uBg, 0.38);
  float horizonAlpha = 1.0 - smoothstep(0.80, 0.995, vD);
  outColor = vec4(clamp(mix(lit, fogCol, farFog), 0.0, 1.35), nearFade * horizonAlpha);
}`;
    terrainProg = makeProgram(vs300, fs300);
  } else {
    terrainProg = makeProgram(TERRAIN_VS, buildTerrainFs(false, hasDeriv));
    useLineOverlay = !hasDeriv;
  }

  const lineProg = useLineOverlay ? makeProgram(TERRAIN_VS, TERRAIN_LINE_FS) : null;
  const skyProg = makeProgram(QUAD_VS, SKY_FS);
  const sunProg = makeProgram(SUN_VS, SUN_FS);
  const blurProg = makeProgram(QUAD_VS, BLUR_FS);
  const compProg = makeProgram(QUAD_VS, COMPOSITE_FS);

  const quadBuf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  // 64×1 текстура реального спектра частот (сглаженные логарифмические бины)
  const specBytes = new Uint8Array(64);
  const smoothBins = new Float32Array(64);
  const specTex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, specTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 64, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, specBytes);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const skyLoc = {
    aQuad: gl.getAttribLocation(skyProg, "aQuad"),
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
    aQuad: gl.getAttribLocation(sunProg, "aQuad"),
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
    aGrid: gl.getAttribLocation(terrainProg, "aGrid"),
    uViewProj: gl.getUniformLocation(terrainProg, "uViewProj"),
    uSpec: gl.getUniformLocation(terrainProg, "uSpec"),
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
    uBeat: gl.getUniformLocation(terrainProg, "uBeat"),
    uHigh: gl.getUniformLocation(terrainProg, "uHigh"),
    uIsLight: gl.getUniformLocation(terrainProg, "uIsLight"),
    uDirectGlow: gl.getUniformLocation(terrainProg, "uDirectGlow"),
  };

  const lineLoc = lineProg
    ? {
        aGrid: gl.getAttribLocation(lineProg, "aGrid"),
        uViewProj: gl.getUniformLocation(lineProg, "uViewProj"),
        uSpec: gl.getUniformLocation(lineProg, "uSpec"),
        uCellZ: gl.getUniformLocation(lineProg, "uCellZ"),
        uFracZ: gl.getUniformLocation(lineProg, "uFracZ"),
        uBass: gl.getUniformLocation(lineProg, "uBass"),
        uSub: gl.getUniformLocation(lineProg, "uSub"),
        uMid: gl.getUniformLocation(lineProg, "uMid"),
        uWave: gl.getUniformLocation(lineProg, "uWave"),
        uWaveAmp: gl.getUniformLocation(lineProg, "uWaveAmp"),
        uPrimary: gl.getUniformLocation(lineProg, "uPrimary"),
        uSecondary: gl.getUniformLocation(lineProg, "uSecondary"),
        uAccent: gl.getUniformLocation(lineProg, "uAccent"),
        uBeat: gl.getUniformLocation(lineProg, "uBeat"),
        uIsLight: gl.getUniformLocation(lineProg, "uIsLight"),
      }
    : null;

  const bLoc = {
    aQuad: gl.getAttribLocation(blurProg, "aQuad"),
    uTex: gl.getUniformLocation(blurProg, "uTex"),
    uDir: gl.getUniformLocation(blurProg, "uDir"),
  };

  const cLoc = {
    aQuad: gl.getAttribLocation(compProg, "aQuad"),
    uScene: gl.getUniformLocation(compProg, "uScene"),
    uBloom: gl.getUniformLocation(compProg, "uBloom"),
    uBloomStrength: gl.getUniformLocation(compProg, "uBloomStrength"),
  };

  const gridCache = new Map<string, GridBuffers>();
  const getGridBuffers = (segX: number, segY: number): GridBuffers => {
    const key = `${segX}x${segY}`;
    const existing = gridCache.get(key);
    if (existing) return existing;

    const cols = segX + 1;
    const rows = segY + 1;
    const verts = new Float32Array(cols * rows * 4);
    let vp = 0;
    for (let r = 0; r < rows; r++) {
      const ly = -60 + (r / segY) * 120;
      for (let c = 0; c < cols; c++) {
        const lx = -40 + (c / segX) * 80;
        verts[vp++] = lx;
        verts[vp++] = ly;
        verts[vp++] = c;
        verts[vp++] = r;
      }
    }

    const triIndices = new Uint16Array(segX * segY * 6);
    let ip = 0;
    // Порядок рядов от дальнего горизонта к камере для идеального смешивания полупрозрачной кромки с диском солнца
    for (let r = segY - 1; r >= 0; r--) {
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

    const lineIndices = useLineOverlay ? new Uint16Array(segX * rows * 2 + cols * segY * 2) : new Uint16Array(0);
    if (useLineOverlay) {
      let lp = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < segX; c++) {
          lineIndices[lp++] = r * cols + c;
          lineIndices[lp++] = r * cols + c + 1;
        }
      }
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < segY; r++) {
          lineIndices[lp++] = r * cols + c;
          lineIndices[lp++] = (r + 1) * cols + c;
        }
      }
    }

    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);

    const ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triIndices, gl.STATIC_DRAW);

    const lineIbo = gl.createBuffer()!;
    if (useLineOverlay) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lineIbo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, lineIndices, gl.STATIC_DRAW);
    }

    const built: GridBuffers = {
      vbo,
      ibo,
      lineIbo,
      triIndexCount: triIndices.length,
      lineIndexCount: lineIndices.length,
      stepY: 120 / segY,
      segX,
      segY,
    };
    gridCache.set(key, built);
    return built;
  };

  const createFbo = (w: number, h: number, withDepth: boolean): FboTarget => {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

    let depth: WebGLRenderbuffer | null = null;
    if (withDepth) {
      depth = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex, depth, w, h };
  };

  const destroyFbo = (t: FboTarget | null) => {
    if (!t) return;
    gl.deleteFramebuffer(t.fbo);
    gl.deleteTexture(t.tex);
    if (t.depth) gl.deleteRenderbuffer(t.depth);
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
    if (!wantsBloom()) return;
    const scale = curTier >= 3 ? 0.33 : 0.25;
    const bw = Math.max(2, Math.floor(cw * scale));
    const bh = Math.max(2, Math.floor(ch * scale));
    sceneFbo = createFbo(cw, ch, true);
    bloomA = createFbo(bw, bh, false);
    bloomB = createFbo(bw, bh, false);
  };

  let zTravel = Math.random() * 40;
  let sunTime = Math.random() * 15;
  let waveDist = 999;
  let waveAmp = 5.0;
  let lookX = 0;
  let lookY = 0;
  let cameraPreset = 0;
  const viewProj = new Float32Array(16);

  const bindQuad = (loc: number) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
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
      waveAmp = 5.6;
      return cameraPreset;
    },
    render(dt, elapsed, audio, inp, pal, opts) {
      if (gl.isContextLost()) return;
      if (opts.tier !== curTier) {
        curTier = opts.tier;
        rebuildFbos(canvas.width, canvas.height);
      }

      const safeDt = Math.min(dt, 0.05);
      // Плавное сглаживание 64 полос спектра с быстрой атакой (18/с) и певучим спадом (6.5/с)
      const atk = 1 - Math.exp(-safeDt * 18);
      const rel = 1 - Math.exp(-safeDt * 6.5);
      for (let i = 0; i < 64; i++) {
        const tgt = audio.bins[i] ?? 0;
        const cur = smoothBins[i];
        const next = cur + (tgt - cur) * (tgt > cur ? atk : rel);
        smoothBins[i] = next;
        specBytes[i] = Math.max(0, Math.min(255, Math.round(next * 255)));
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, specTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 1, gl.LUMINANCE, gl.UNSIGNED_BYTE, specBytes);

      // Скорость полёта над неоновой долиной: бас, ударные, колесо и гиперускорение от удержания
      const speed =
        8.6 +
        audio.bass * 14.5 +
        audio.pulse * 10.5 +
        inp.scrollOffset * 5.8 +
        inp.charge * 26.0;
      zTravel = (zTravel + safeDt * Math.max(2.2, speed)) % 4096;
      sunTime = (sunTime + safeDt * (0.85 + audio.energy * 0.55)) % 1024;

      if (audio.beat && audio.pulse > 0.56 && waveDist > 52) {
        waveDist = 0;
        waveAmp = 2.1 + audio.pulse * 2.2;
      }
      if (waveDist < 135) {
        waveDist += safeDt * 48;
      }

      // Плавный вираж камеры: курсор/наклон или мягкое автономное покачивание на автопилоте
      const idleSwayX = Math.sin(elapsed * 0.28) * 0.22;
      const idleSwayY = Math.cos(elapsed * 0.21) * 0.10;
      const tgtLookX = lerpNum(idleSwayX, Math.max(-1, Math.min(1, inp.nx + inp.tiltX * 0.65)), inp.presence);
      const tgtLookY = lerpNum(idleSwayY, Math.max(-1, Math.min(1, inp.ny + inp.tiltY * 0.65)), inp.presence);
      const camFollow = 1 - Math.exp(-safeDt * 4.2);
      lookX += (tgtLookX - lookX) * camFollow;
      lookY += (tgtLookY - lookY) * camFollow;

      // Три ракурса камеры по двойному клику в полном плеере: Классический / Бреющий / Панорама
      const baseCamY = cameraPreset === 1 ? 2.15 : cameraPreset === 2 ? 6.4 : 3.4;
      const baseFov = cameraPreset === 1 ? 68 : cameraPreset === 2 ? 56 : 62;
      const camX = lookX * 4.0;
      const camY = baseCamY + lookY * 1.2 + audio.pulse * 0.16;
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
        0.1,
        300,
        camX,
        camY,
        camZ,
        tgtX,
        tgtY,
        -40,
        roll
      );

      // Точная проекция горизонта (0, 0, -135) в экранные UV для зарева неба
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

      const useBloomPass = Boolean(sceneFbo && bloomA && bloomB && wantsBloom());
      gl.bindFramebuffer(gl.FRAMEBUFFER, useBloomPass ? sceneFbo!.fbo : null);
      gl.viewport(0, 0, cw, ch);
      gl.clearDepth(1.0);
      gl.clear(gl.DEPTH_BUFFER_BIT);

      // 1. Небо + зарево горизонта
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.BLEND);
      gl.useProgram(skyProg);
      bindQuad(skyLoc.aQuad);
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

      // 2. Полосатое синтвейв-солнце в мировых координатах (0, 13, -135)
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(sunProg);
      bindQuad(sunLoc.aQuad);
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

      // 3. 3D-ландшафт со встроенной антиалиасинговой неоновой сеткой и перекрытием гор по Z-буферу
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      if (useLineOverlay) {
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.0, 1.0);
      }

      gl.useProgram(terrainProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, specTex);
      gl.uniform1i(terLoc.uSpec, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, grid.vbo);
      gl.enableVertexAttribArray(terLoc.aGrid);
      gl.vertexAttribPointer(terLoc.aGrid, 4, gl.FLOAT, false, 0, 0);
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
      gl.uniform1f(terLoc.uBeat, audio.pulse);
      gl.uniform1f(terLoc.uHigh, audio.high);
      gl.uniform1f(terLoc.uIsLight, pal.isLightMix);
      gl.uniform1f(terLoc.uDirectGlow, useBloomPass ? 0.0 : 1.0);
      gl.drawElements(gl.TRIANGLES, grid.triIndexCount, gl.UNSIGNED_SHORT, 0);

      if (useLineOverlay && lineProg && lineLoc) {
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.depthMask(false);
        gl.useProgram(lineProg);
        gl.uniform1i(lineLoc.uSpec, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, grid.vbo);
        gl.enableVertexAttribArray(lineLoc.aGrid);
        gl.vertexAttribPointer(lineLoc.aGrid, 4, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, grid.lineIbo);
        gl.uniformMatrix4fv(lineLoc.uViewProj, false, viewProj);
        gl.uniform1f(lineLoc.uCellZ, cellZ);
        gl.uniform1f(lineLoc.uFracZ, fracZ);
        gl.uniform1f(lineLoc.uBass, audio.bass);
        gl.uniform1f(lineLoc.uSub, audio.sub);
        gl.uniform1f(lineLoc.uMid, audio.mid);
        gl.uniform1f(lineLoc.uWave, waveDist);
        gl.uniform1f(lineLoc.uWaveAmp, waveAmp);
        gl.uniform3f(lineLoc.uPrimary, pR, pG, pB);
        gl.uniform3f(lineLoc.uSecondary, sR, sG, sB);
        gl.uniform3f(lineLoc.uAccent, aR, aG, aB);
        gl.uniform1f(lineLoc.uBeat, audio.pulse);
        gl.uniform1f(lineLoc.uIsLight, pal.isLightMix);
        gl.drawElements(gl.LINES, grid.lineIndexCount, gl.UNSIGNED_SHORT, 0);
      }

      // 4. Сепарабельный Gaussian Bloom FBO для Tier 2..3 (отключается в Эко/Превью)
      if (useBloomPass && sceneFbo && bloomA && bloomB) {
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.disable(gl.BLEND);

        gl.bindFramebuffer(gl.FRAMEBUFFER, bloomA.fbo);
        gl.viewport(0, 0, bloomA.w, bloomA.h);
        gl.useProgram(blurProg);
        bindQuad(bLoc.aQuad);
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
        bindQuad(cLoc.aQuad);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneFbo.tex);
        gl.uniform1i(cLoc.uScene, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, bloomB.tex);
        gl.uniform1i(cLoc.uBloom, 1);
        const bloomAmt = lerpNum(0.82 + audio.pulse * 0.28, 0.10 + audio.pulse * 0.04, pal.isLightMix);
        gl.uniform1f(cLoc.uBloomStrength, bloomAmt);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    },
    dispose() {
      releaseAllFbos();
      gridCache.forEach((g) => {
        gl.deleteBuffer(g.vbo);
        gl.deleteBuffer(g.ibo);
        gl.deleteBuffer(g.lineIbo);
      });
      gridCache.clear();
      gl.deleteTexture(specTex);
      gl.deleteBuffer(quadBuf);
      gl.deleteProgram(terrainProg);
      if (lineProg) gl.deleteProgram(lineProg);
      gl.deleteProgram(skyProg);
      gl.deleteProgram(sunProg);
      gl.deleteProgram(blurProg);
      gl.deleteProgram(compProg);
    },
  };
}

export const TERRAIN_CAMERA_NAMES = ["Классический полёт", "Бреющий вираж", "Высокая панорама"] as const;
