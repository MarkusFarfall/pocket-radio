import type { PulsarShapeMode } from "../../design/theme";
import { lerpNum, rgbCss, type DynamicSceneEngine, type QualityTier } from "./types";

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (x: number) => x * x * (3 - 2 * x);

/**
 * Генератор 3D-координат частицы из оригинального 01-pulsar.html:
 * 0 — сфера с плотной оболочкой и внутренним гало
 * 1 — 4-рукавная спиральная галактика
 * 2 — торический узел (2, 3)
 */
function shapePoint(mode: number, out: Float32Array, o: number) {
  const r = Math.random;
  if (mode === 0) {
    const u = r() * 2 - 1;
    const th = r() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const rad = r() < 0.75 ? 1.5 + (r() - 0.5) * 0.08 : 0.3 + Math.pow(r(), 0.5) * 2.4;
    out[o] = s * Math.cos(th) * rad;
    out[o + 1] = u * rad;
    out[o + 2] = s * Math.sin(th) * rad;
  } else if (mode === 1) {
    const arms = 4;
    const arm = Math.floor(r() * arms);
    const d = Math.pow(r(), 0.7) * 3.2;
    const a = (arm / arms) * Math.PI * 2 + d * 1.7 + ((r() - 0.5) * 0.35) / (d + 0.3);
    const sp = (r() - 0.5) * 0.25 * (1 + d * 0.2);
    out[o] = Math.cos(a) * d + sp;
    out[o + 1] = (r() - 0.5) * 0.3 * Math.exp(-d * 0.6);
    out[o + 2] = Math.sin(a) * d + sp;
  } else {
    const t = r() * Math.PI * 2;
    const R = 1.1 + 0.45 * Math.cos(3 * t);
    const j = 0.16;
    out[o] = R * Math.cos(2 * t) + (r() - 0.5) * j;
    out[o + 1] = 0.63 * Math.sin(3 * t) + (r() - 0.5) * j;
    out[o + 2] = R * Math.sin(2 * t) + (r() - 0.5) * j;
  }
}

function makePerspective(out: Float32Array, fovRad: number, aspect: number, near: number, far: number) {
  const f = 1 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / Math.max(0.01, aspect);
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
}

function makeLookAtWithRoll(
  out: Float32Array,
  ex: number,
  ey: number,
  ez: number,
  rollZ: number
) {
  // Камера смотрит в (0,0,0), вектор up = (0,1,0), плюс лёгкий крен частиц вокруг Z
  let zx = ex,
    zy = ey,
    zz = ez;
  const zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl;
  zy /= zl;
  zz /= zl;

  let xx = zz,
    xy = 0,
    xz = -zx;
  const xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl;
  xy /= xl;
  xz /= xl;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  const cz = Math.cos(rollZ);
  const sz = Math.sin(rollZ);

  // View matrix V * RollZ(rollZ)
  const v00 = xx,
    v01 = yx,
    v02 = zx;
  const v10 = xy,
    v11 = yy,
    v12 = zy;
  const v20 = xz,
    v21 = yz,
    v22 = zz;
  const tx = -(xx * ex + xy * ey + xz * ez);
  const ty = -(yx * ex + yy * ey + yz * ez);
  const tz = -(zx * ex + zy * ey + zz * ez);

  // Column-major V * Rz
  out[0] = v00 * cz + v10 * sz;
  out[1] = v01 * cz + v11 * sz;
  out[2] = v02 * cz + v12 * sz;
  out[3] = 0;

  out[4] = -v00 * sz + v10 * cz;
  out[5] = -v01 * sz + v11 * cz;
  out[6] = -v02 * sz + v12 * cz;
  out[7] = 0;

  out[8] = v20;
  out[9] = v21;
  out[10] = v22;
  out[11] = 0;

  out[12] = tx;
  out[13] = ty;
  out[14] = tz;
  out[15] = 1;
}

const PARTICLE_VS = `
uniform mat4 uProj;
uniform mat4 uView;
uniform float uTime, uWavePhase, uBass, uMid, uHigh, uSub, uPulse, uMorph, uSize, uPixel, uPresence, uCharge, uAspect, uHasWaves;
uniform vec2 uMouse;
uniform vec4 uWaves[4];
attribute vec3 aPos;
attribute vec3 aStart;
attribute float aRnd;
varying float vR;
varying float vGlow;

void main() {
  float m = smoothstep(0.0, 1.0, clamp(uMorph * 1.3 - aRnd * 0.3, 0.0, 1.0));
  vec3 p = mix(aStart, aPos, m);
  float rDist = length(p);
  // Радиальная волна от ядра наружу на басах/томах вместо резкого рывка всего облака сразу
  float coreWave = sin(rDist * 2.65 - uWavePhase) * 0.5 + 0.5;
  float n = sin(p.x * 2.7 + uTime * 0.9) * sin(p.y * 3.1 - uTime * 0.7) * sin(p.z * 2.3 + uTime * 1.1);
  p *= 1.0 + uSub * 0.075 + uPulse * 0.085 + coreWave * (uBass * 0.17 + uSub * 0.07) * (0.45 + 0.55 * aRnd) + n * (0.055 + uMid * 0.19);
  float shimmerMask = step(0.66, aRnd);
  if (uHigh > 0.015) {
    p += vec3(
      sin(aRnd * 91.0 + uTime * 5.2),
      cos(aRnd * 57.0 + uTime * 4.7),
      sin(aRnd * 33.0 + uTime * 5.9)
    ) * uHigh * 0.024 * (0.35 + 0.65 * shimmerMask);
  }

  vec4 mv = uView * vec4(p, 1.0);
  vec4 cp = uProj * mv;
  vec2 ndc = cp.xy / max(0.0001, cp.w);

  // Силовое поле курсора в экранном пространстве: отталкивание, при удержании — притяжение
  vec2 push = vec2(0.0);
  float glow = coreWave * uBass * 0.22;
  if (uPresence > 0.004) {
    vec2 d = ndc - uMouse;
    d.x *= uAspect;
    float dl2 = dot(d, d);
    if (dl2 < 0.55) {
      float dl = sqrt(dl2) + 1e-4;
      float f = uPresence * exp(-dl2 * 14.0) * 0.22 * mix(1.0, -2.2, uCharge);
      push += (d / dl) * f;
      glow += abs(f) * 2.0;
    }
  }

  if (uHasWaves > 0.5) {
    for (int i = 0; i < 4; i++) {
      vec4 w = uWaves[i];
      if (w.w > 0.002 && w.z < 3.2) {
        vec2 wd = ndc - w.xy;
        wd.x *= uAspect;
        float wl = length(wd) + 1e-4;
        float dr = (wl - w.z * 1.4) * 7.0;
        float ring = exp(-dr * dr) * w.w * exp(-w.z * 1.3);
        push += (wd / wl) * ring * 0.11;
        glow += ring;
      }
    }
  }

  push.x /= max(0.01, uAspect);
  cp.xy += push * cp.w;
  gl_Position = cp;
  vR = aRnd;
  vGlow = glow;
  gl_PointSize = uSize * uPixel * (0.5 + aRnd) * (1.0 + uHigh * 0.62 * (0.35 + aRnd) + glow * 1.42 + uPulse * 0.32) * (6.0 / max(0.65, -mv.z));
}
`;

const PARTICLE_FS = `
precision highp float;
uniform vec3 uC1, uC2, uC3;
uniform float uHigh, uPulse, uIsLight, uDirectGlow;
varying float vR;
varying float vGlow;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c);
  // Без discard и sqrt(): за пределами круга (r2 >= 0.25) alpha = 0.0, аппаратный блендинг пропускает пиксель на полной скорости Early-Z!
  float edge = clamp(1.0 - r2 * 4.0, 0.0, 1.0);
  float core = edge * edge;
  // В однопроходном Эко-режиме встраиваем мягкое гало свечения прямо в спрайт частицы (0 FBO!)
  float a = mix(core, core * 0.78 + edge * 0.34, uDirectGlow);
  vec3 col = mix(uC1, uC2, smoothstep(0.22, 0.78, vR));
  col = mix(col, uC3, clamp(vGlow * 0.85 + uHigh * 0.5 * step(0.84, vR), 0.0, 1.0));
  float darkEnergy = (0.48 + uPulse * 0.48 + vGlow * 0.75) * (1.0 + uDirectGlow * (0.42 + uPulse * 0.25));
  float lightEnergy = mix(0.92 + uPulse * 0.15, 0.76, uDirectGlow);
  float energy = mix(darkEnergy, lightEnergy, uIsLight);
  float alpha = a * mix(0.68, mix(0.58, 0.82, uDirectGlow), uIsLight);
  gl_FragColor = vec4(col * energy, alpha);
}
`;

const DIRECT_BG_FS = `
precision mediump float;
varying vec2 vUv;
uniform vec3 uBg;
uniform vec3 uBgAlt;
uniform vec3 uPrimary;
uniform float uIsLight;
uniform float uPulse;

void main() {
  vec2 centered = vUv - 0.5;
  float vig = clamp(1.0 - dot(centered, centered) * 1.15, 0.0, 1.0);
  vec3 base = mix(uBg, uBgAlt, smoothstep(-0.35, 0.85, vUv.y * 0.7 + vig * 0.45));
  base += uPrimary * vig * uPulse * mix(0.09, 0.04, uIsLight);
  gl_FragColor = vec4(clamp(base, 0.0, 1.0), 1.0);
}
`;

const QUAD_VS = `
attribute vec2 aQuad;
varying vec2 vUv;
void main() {
  vUv = aQuad * 0.5 + 0.5;
  gl_Position = vec4(aQuad, 0.0, 1.0);
}
`;

const BLUR_FS = `
precision mediump float;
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
uniform vec3 uBg;
uniform vec3 uBgAlt;
uniform vec3 uPrimary;
uniform float uBloomStrength;
uniform float uIsLight;
uniform float uPulse;

void main() {
  vec2 centered = vUv - 0.5;
  float vig = clamp(1.0 - dot(centered, centered) * 1.15, 0.0, 1.0);
  vec3 base = mix(uBg, uBgAlt, smoothstep(-0.35, 0.85, vUv.y * 0.7 + vig * 0.45));
  base += uPrimary * vig * uPulse * mix(0.09, 0.04, uIsLight);

  vec4 sc = texture2D(uScene, vUv);
  vec4 bl = texture2D(uBloom, vUv);

  vec3 glow = sc.rgb * 0.76 + bl.rgb * uBloomStrength * 0.88;
  float peak = max(glow.r, max(glow.g, glow.b));
  vec3 mappedGlow = glow / (1.0 + peak * 0.48);
  vec3 darkComp = base + mappedGlow;
  vec3 lightSpark = mix(base, sc.rgb, clamp(sc.a * 1.25, 0.0, 0.92));
  vec3 lightComp = mix(lightSpark, bl.rgb, clamp(bl.a * uBloomStrength * 0.42, 0.0, 0.55));
  vec3 col = mix(darkComp, lightComp, uIsLight);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

interface FboTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

const SHAPE_TO_INDEX: Record<Exclude<PulsarShapeMode, "auto">, number> = {
  sphere: 0,
  galaxy: 1,
  torus: 2,
};

export { PULSAR_SHAPE_NAMES } from "./types";

export function createPulsarEngine(
  canvas: HTMLCanvasElement,
  variant: "shell" | "stage" | "preview" = "shell"
): DynamicSceneEngine {
  const gl = (canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: "high-performance",
  }) ||
    canvas.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    })) as WebGLRenderingContext | null;

  const waves = [
    [0, 0, 9, 0],
    [0, 0, 9, 0],
    [0, 0, 9, 0],
    [0, 0, 9, 0],
  ];
  let waveIdx = 0;

  if (!gl) {
    // 2D-фолбэк из 01-pulsar.html
    const ctx = canvas.getContext("2d");
    let w = 300;
    let h = 200;
    let rings: { x: number; y: number; r: number; p: number }[] = [];
    return {
      resize(nw, nh, dpr) {
        w = nw;
        h = nh;
        canvas.width = Math.max(1, Math.floor(nw * dpr));
        canvas.height = Math.max(1, Math.floor(nh * dpr));
        ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      },
      impulse(_nx, _ny, u, v, p) {
        rings.push({ x: u * w, y: v * h, r: 0, p });
      },
      render(dt, elapsed, audio, inp, pal) {
        if (!ctx) return;
        ctx.fillStyle = rgbCss(pal.bg, 0.34);
        ctx.fillRect(0, 0, w, h);
        const cx = lerpNum(w / 2, inp.u * w, 0.15 * inp.presence);
        const cy = lerpNum(h / 2, inp.v * h, 0.15 * inp.presence);
        const n = 72;
        const R = Math.min(w, h) * (0.16 + audio.bass * 0.06 + audio.pulse * 0.03);
        ctx.lineWidth = 2.6;
        ctx.lineCap = "round";
        const cols = [rgbCss(pal.primary, 0.9), rgbCss(pal.secondary, 0.9), rgbCss(pal.accent, 0.9)];
        for (let i = 0; i < n; i++) {
          const bin = audio.bins[Math.min(63, Math.floor((i / n) * 64))] ?? 0.1;
          const a = (i / n) * Math.PI * 2 + elapsed * 0.22;
          const r2 = R + 5 + bin * R * 1.15 + Math.sin(elapsed * 2 + i * 0.3) * 3;
          ctx.strokeStyle = cols[i % 3];
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
          ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
          ctx.stroke();
        }
        rings = rings.filter((rg) => {
          rg.r += dt * 420;
          ctx.strokeStyle = rgbCss(pal.accent, Math.max(0, 1 - rg.r / 520));
          ctx.lineWidth = 2 + rg.p * 2.5;
          ctx.beginPath();
          ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2);
          ctx.stroke();
          return rg.r < 520;
        });
      },
      dispose() {},
    };
  }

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

  const particleCount = variant === "preview" ? 2000 : variant === "stage" ? 24000 : 14000;
  const posArr = new Float32Array(particleCount * 3);
  const startArr = new Float32Array(particleCount * 3);
  const rndArr = new Float32Array(particleCount);
  for (let i = 0; i < particleCount; i++) {
    shapePoint(0, posArr, i * 3);
    rndArr[i] = Math.random();
  }
  startArr.set(posArr);

  const particleProg = makeProgram(PARTICLE_VS, PARTICLE_FS);
  const blurProg = makeProgram(QUAD_VS, BLUR_FS);
  const compProg = makeProgram(QUAD_VS, COMPOSITE_FS);
  const directBgProg = makeProgram(QUAD_VS, DIRECT_BG_FS);

  const posBuf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, posArr, gl.DYNAMIC_DRAW);

  const startBuf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, startBuf);
  gl.bufferData(gl.ARRAY_BUFFER, startArr, gl.DYNAMIC_DRAW);

  const rndBuf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, rndBuf);
  gl.bufferData(gl.ARRAY_BUFFER, rndArr, gl.STATIC_DRAW);

  const quadBuf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  const pLoc = {
    aPos: gl.getAttribLocation(particleProg, "aPos"),
    aStart: gl.getAttribLocation(particleProg, "aStart"),
    aRnd: gl.getAttribLocation(particleProg, "aRnd"),
    uProj: gl.getUniformLocation(particleProg, "uProj"),
    uView: gl.getUniformLocation(particleProg, "uView"),
    uTime: gl.getUniformLocation(particleProg, "uTime"),
    uWavePhase: gl.getUniformLocation(particleProg, "uWavePhase"),
    uBass: gl.getUniformLocation(particleProg, "uBass"),
    uMid: gl.getUniformLocation(particleProg, "uMid"),
    uHigh: gl.getUniformLocation(particleProg, "uHigh"),
    uSub: gl.getUniformLocation(particleProg, "uSub"),
    uPulse: gl.getUniformLocation(particleProg, "uPulse"),
    uMorph: gl.getUniformLocation(particleProg, "uMorph"),
    uSize: gl.getUniformLocation(particleProg, "uSize"),
    uPixel: gl.getUniformLocation(particleProg, "uPixel"),
    uPresence: gl.getUniformLocation(particleProg, "uPresence"),
    uCharge: gl.getUniformLocation(particleProg, "uCharge"),
    uAspect: gl.getUniformLocation(particleProg, "uAspect"),
    uHasWaves: gl.getUniformLocation(particleProg, "uHasWaves"),
    uMouse: gl.getUniformLocation(particleProg, "uMouse"),
    uWaves: [0, 1, 2, 3].map((i) => gl.getUniformLocation(particleProg, `uWaves[${i}]`)),
    uC1: gl.getUniformLocation(particleProg, "uC1"),
    uC2: gl.getUniformLocation(particleProg, "uC2"),
    uC3: gl.getUniformLocation(particleProg, "uC3"),
    uIsLight: gl.getUniformLocation(particleProg, "uIsLight"),
    uDirectGlow: gl.getUniformLocation(particleProg, "uDirectGlow"),
  };

  const dLoc = {
    aQuad: gl.getAttribLocation(directBgProg, "aQuad"),
    uBg: gl.getUniformLocation(directBgProg, "uBg"),
    uBgAlt: gl.getUniformLocation(directBgProg, "uBgAlt"),
    uPrimary: gl.getUniformLocation(directBgProg, "uPrimary"),
    uIsLight: gl.getUniformLocation(directBgProg, "uIsLight"),
    uPulse: gl.getUniformLocation(directBgProg, "uPulse"),
  };

  const bLoc = {
    aQuad: gl.getAttribLocation(blurProg, "aQuad"),
    uTex: gl.getUniformLocation(blurProg, "uTex"),
    uDir: gl.getUniformLocation(blurProg, "uDir"),
  };

  const cLoc = {
    aQuad: gl.getAttribLocation(compProg, "aQuad"),
    uScene: gl.getUniformLocation(compProg, "uScene"),
    uBloom: gl.getUniformLocation(compProg, "uBloom"),
    uBg: gl.getUniformLocation(compProg, "uBg"),
    uBgAlt: gl.getUniformLocation(compProg, "uBgAlt"),
    uPrimary: gl.getUniformLocation(compProg, "uPrimary"),
    uBloomStrength: gl.getUniformLocation(compProg, "uBloomStrength"),
    uIsLight: gl.getUniformLocation(compProg, "uIsLight"),
    uPulse: gl.getUniformLocation(compProg, "uPulse"),
  };

  const createFbo = (w: number, h: number): FboTarget => {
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
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex, w, h };
  };

  const destroyFbo = (t: FboTarget | null) => {
    if (!t) return;
    gl.deleteFramebuffer(t.fbo);
    gl.deleteTexture(t.tex);
  };

  let sceneFbo: FboTarget | null = null;
  let bloomA: FboTarget | null = null;
  let bloomB: FboTarget | null = null;

  let curDpr = 1;
  let curTier: QualityTier = variant === "preview" ? 1 : 3;
  let drawCount = particleCount;
  let mode = 0;
  let morph = 1;
  let autoMorphTimer = 0;
  let lastShapePref: PulsarShapeMode = "auto";

  const wantsBloomFbo = () => variant !== "preview" && curTier >= 2;

  const releaseAllFbos = () => {
    destroyFbo(sceneFbo);
    destroyFbo(bloomA);
    destroyFbo(bloomB);
    sceneFbo = null;
    bloomA = null;
    bloomB = null;
  };

  // Сферическая камера с инерцией + монотонные фазы музыкального потока
  let theta = 0.25;
  let phi = 1.32;
  let rollZ = 0;
  let velTheta = 0;
  let velPhi = 0;
  let flowPhase = Math.random() * 20;
  let wavePhase = 0;
  const projMat = new Float32Array(16);
  const viewMat = new Float32Array(16);

  const morphToMode = (nextMode: number) => {
    const target = ((nextMode % 3) + 3) % 3;
    if (target === mode && morph >= 0.99) return mode;
    for (let i = 0; i < particleCount; i++) {
      const m = smooth(clamp(morph * 1.3 - rndArr[i] * 0.3, 0, 1));
      const base = i * 3;
      startArr[base] += (posArr[base] - startArr[base]) * m;
      startArr[base + 1] += (posArr[base + 1] - startArr[base + 1]) * m;
      startArr[base + 2] += (posArr[base + 2] - startArr[base + 2]) * m;
    }
    mode = target;
    for (let i = 0; i < particleCount; i++) {
      shapePoint(mode, posArr, i * 3);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, posArr);
    gl.bindBuffer(gl.ARRAY_BUFFER, startBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, startArr);
    morph = 0;
    return mode;
  };

  const rebuildFbos = (cw: number, ch: number) => {
    releaseAllFbos();
    if (!wantsBloomFbo()) return;
    const bloomScale = curTier >= 3 ? 0.33 : 0.25;
    const bw = Math.max(2, Math.floor(cw * bloomScale));
    const bh = Math.max(2, Math.floor(ch * bloomScale));
    sceneFbo = createFbo(cw, ch);
    bloomA = createFbo(bw, bh);
    bloomB = createFbo(bw, bh);
  };

  return {
    resize(w, h, dpr) {
      curDpr = dpr;
      const cw = Math.max(2, Math.floor(w * dpr));
      const ch = Math.max(2, Math.floor(h * dpr));
      const needBloom = wantsBloomFbo();
      if (canvas.width !== cw || canvas.height !== ch || (needBloom && !sceneFbo) || (!needBloom && sceneFbo)) {
        canvas.width = cw;
        canvas.height = ch;
        if (needBloom) rebuildFbos(cw, ch);
        else releaseAllFbos();
      }
    },
    setQuality(q, tier) {
      if (tier !== undefined && variant !== "preview") {
        const prevBloom = wantsBloomFbo();
        curTier = tier;
        const nextBloom = wantsBloomFbo();
        if (prevBloom !== nextBloom) {
          if (nextBloom) rebuildFbos(Math.max(2, canvas.width), Math.max(2, canvas.height));
          else releaseAllFbos();
        }
      }
      if (variant === "preview") {
        drawCount = particleCount;
        return;
      }
      const tierFraction =
        curTier >= 3 ? 1.0 : curTier === 2 ? 0.58 : curTier === 1 ? 0.32 : 0.16;
      const fineScale = clamp(q, 0.45, 1);
      drawCount = Math.max(1600, Math.floor(particleCount * tierFraction * (0.7 + 0.3 * fineScale)));
    },
    impulse(nx, ny, _u, _v, power) {
      const slot = waves[waveIdx++ & 3];
      slot[0] = nx;
      slot[1] = ny;
      slot[2] = 0;
      slot[3] = Math.min(power, 2.8);
    },
    nextMode(dir = 1) {
      autoMorphTimer = 0;
      return morphToMode(mode + dir);
    },
    setShapeMode(shape) {
      if (shape !== "auto") {
        const idx = SHAPE_TO_INDEX[shape];
        if (idx !== mode) morphToMode(idx);
      }
      lastShapePref = shape;
    },
    render(dt, _elapsed, audio, inp, pal, opts) {
      if (gl.isContextLost()) return;
      const useBloom = variant !== "preview" && opts.tier >= 2;
      if (useBloom && (!sceneFbo || !bloomA || !bloomB)) {
        curTier = opts.tier;
        rebuildFbos(Math.max(2, canvas.width), Math.max(2, canvas.height));
      } else if (!useBloom && sceneFbo) {
        curTier = opts.tier;
        releaseAllFbos();
      }

      if (opts.pulsarShape !== lastShapePref) {
        lastShapePref = opts.pulsarShape;
        if (opts.pulsarShape !== "auto") {
          morphToMode(SHAPE_TO_INDEX[opts.pulsarShape]);
        }
      } else if (opts.pulsarShape === "auto") {
        autoMorphTimer += dt * (audio.playing ? 1 : 0.4);
        if (autoMorphTimer > 18) {
          autoMorphTimer = 0;
          morphToMode(mode + 1);
        }
      }

      if (morph < 1) {
        morph = Math.min(1, morph + dt / 1.85);
      }

      flowPhase = (flowPhase + dt * (0.72 + audio.mid * 1.85 + audio.energy * 0.55)) % 6283.185;
      wavePhase = (wavePhase + dt * (1.75 + audio.bass * 4.1 + audio.sub * 2.3 + audio.pulse * 2.1)) % 6283.185;

      if (audio.beat) {
        const slot = waves[waveIdx++ & 3];
        slot[0] = 0;
        slot[1] = 0;
        slot[2] = 0;
        slot[3] = 0.22 + audio.beatPower * 0.36;
      }
      let hasActiveWaves = 0;
      for (let i = 0; i < 4; i++) {
        waves[i][2] += dt;
        if (waves[i][3] > 0.002 && waves[i][2] < 3.2) hasActiveWaves = 1;
      }

      // Камера: автовращение + пользовательская инерция перетаскивания
      velTheta = velTheta * Math.exp(-dt * 4.5) + inp.orbitDeltaX * 3.2;
      velPhi = velPhi * Math.exp(-dt * 4.5) + inp.orbitDeltaY * 2.6;
      theta += dt * 0.14 * (1 + audio.mid * 1.9 + audio.energy * 0.65) + velTheta * dt + inp.tiltX * dt * 0.25;
      phi = clamp(phi - velPhi * dt + inp.tiltY * dt * 0.16, 0.42, 2.65);
      rollZ += dt * 0.03;

      const baseDist = variant === "preview" ? 5.2 : 5.6;
      const dist = clamp(baseDist / clamp(inp.zoom, 0.45, 2.4), 2.1, 12.5);
      const sinPhi = Math.sin(phi);
      const ex = dist * sinPhi * Math.sin(theta);
      const ey = dist * Math.cos(phi);
      const ez = dist * sinPhi * Math.cos(theta);

      const aspect = canvas.width / Math.max(1, canvas.height);
      makePerspective(projMat, (60 * Math.PI) / 180, aspect, 0.08, 80);
      makeLookAtWithRoll(viewMat, ex, ey, ez, rollZ);

      // 1) Подготовка целевого буфера: либо FBO сцены (для Bloom), либо прямой однопроходный рендер на экран (Эко / Превью — 0 FBO!)
      if (useBloom) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo!.fbo);
        gl.viewport(0, 0, sceneFbo!.w, sceneFbo!.h);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.disable(gl.BLEND);
        gl.useProgram(directBgProg);
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
        gl.enableVertexAttribArray(dLoc.aQuad);
        gl.vertexAttribPointer(dLoc.aQuad, 2, gl.FLOAT, false, 0, 0);
        gl.uniform3f(dLoc.uBg, pal.bg.r / 255, pal.bg.g / 255, pal.bg.b / 255);
        gl.uniform3f(dLoc.uBgAlt, pal.bgAlt.r / 255, pal.bgAlt.g / 255, pal.bgAlt.b / 255);
        gl.uniform3f(dLoc.uPrimary, pal.primary.r / 255, pal.primary.g / 255, pal.primary.b / 255);
        gl.uniform1f(dLoc.uIsLight, pal.isLightMix);
        gl.uniform1f(dLoc.uPulse, audio.pulse);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.disableVertexAttribArray(dLoc.aQuad);
      }

      gl.enable(gl.BLEND);
      if (pal.isLightMix > 0.55) {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      } else {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      }

      gl.useProgram(particleProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.enableVertexAttribArray(pLoc.aPos);
      gl.vertexAttribPointer(pLoc.aPos, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, startBuf);
      gl.enableVertexAttribArray(pLoc.aStart);
      gl.vertexAttribPointer(pLoc.aStart, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, rndBuf);
      gl.enableVertexAttribArray(pLoc.aRnd);
      gl.vertexAttribPointer(pLoc.aRnd, 1, gl.FLOAT, false, 0, 0);

      gl.uniformMatrix4fv(pLoc.uProj, false, projMat);
      gl.uniformMatrix4fv(pLoc.uView, false, viewMat);
      gl.uniform1f(pLoc.uTime, flowPhase);
      gl.uniform1f(pLoc.uWavePhase, wavePhase);
      gl.uniform1f(pLoc.uBass, audio.bass);
      gl.uniform1f(pLoc.uMid, audio.mid);
      gl.uniform1f(pLoc.uHigh, audio.high);
      gl.uniform1f(pLoc.uSub, audio.sub);
      gl.uniform1f(pLoc.uPulse, audio.pulse);
      gl.uniform1f(pLoc.uMorph, morph);
      const logicalH = canvas.height / Math.max(0.4, curDpr);
      const sparseCompensation =
        variant === "preview"
          ? 1.28
          : clamp(Math.pow(particleCount / Math.max(1400, drawCount), 0.22), 1.0, 1.48);
      const densityBoost = (variant === "shell" ? 1.18 : 1.0) * sparseCompensation * (useBloom ? 1.0 : 1.22);
      const scaledSize =
        variant === "preview"
          ? clamp(logicalH / 105, 1.35, 1.95) * sparseCompensation
          : clamp(logicalH / 390, 1.75, 2.55) * densityBoost;
      gl.uniform1f(pLoc.uSize, scaledSize);
      gl.uniform1f(pLoc.uPixel, curDpr);
      gl.uniform1f(pLoc.uPresence, inp.presence);
      gl.uniform1f(pLoc.uCharge, inp.charge);
      gl.uniform1f(pLoc.uAspect, aspect);
      gl.uniform1f(pLoc.uHasWaves, hasActiveWaves);
      gl.uniform2f(pLoc.uMouse, inp.nx, inp.ny);
      gl.uniform1f(pLoc.uIsLight, pal.isLightMix);
      gl.uniform1f(pLoc.uDirectGlow, useBloom ? 0 : 1);

      gl.uniform3f(pLoc.uC1, pal.primary.r / 255, pal.primary.g / 255, pal.primary.b / 255);
      gl.uniform3f(pLoc.uC2, pal.secondary.r / 255, pal.secondary.g / 255, pal.secondary.b / 255);
      gl.uniform3f(pLoc.uC3, pal.accent.r / 255, pal.accent.g / 255, pal.accent.b / 255);

      if (hasActiveWaves) {
        for (let i = 0; i < 4; i++) {
          const wv = waves[i];
          gl.uniform4f(pLoc.uWaves[i], wv[0], wv[1], wv[2], wv[3]);
        }
      }

      gl.drawArrays(gl.POINTS, 0, drawCount);
      gl.disableVertexAttribArray(pLoc.aPos);
      gl.disableVertexAttribArray(pLoc.aStart);
      gl.disableVertexAttribArray(pLoc.aRnd);
      gl.disable(gl.BLEND);

      if (!useBloom) return;

      // 2) Двухпроходный Gaussian Bloom в пониженном разрешении
      gl.useProgram(blurProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(bLoc.aQuad);
      gl.vertexAttribPointer(bLoc.aQuad, 2, gl.FLOAT, false, 0, 0);
      gl.uniform1i(bLoc.uTex, 0);

      // Горизонтальный проход: sceneFbo -> bloomA
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomA!.fbo);
      gl.viewport(0, 0, bloomA!.w, bloomA!.h);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneFbo!.tex);
      gl.uniform2f(bLoc.uDir, 1.35 / bloomA!.w, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Вертикальный проход: bloomA -> bloomB
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomB!.fbo);
      gl.viewport(0, 0, bloomB!.w, bloomB!.h);
      gl.bindTexture(gl.TEXTURE_2D, bloomA!.tex);
      gl.uniform2f(bLoc.uDir, 0, 1.35 / bloomB!.h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disableVertexAttribArray(bLoc.aQuad);

      // 3) Финальная композиция фона + частиц + свечения Bloom на экран
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(compProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(cLoc.aQuad);
      gl.vertexAttribPointer(cLoc.aQuad, 2, gl.FLOAT, false, 0, 0);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneFbo!.tex);
      gl.uniform1i(cLoc.uScene, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bloomB!.tex);
      gl.uniform1i(cLoc.uBloom, 1);

      const bloomStrength = 0.92 * (0.72 + audio.pulse * 0.85 + audio.high * 0.4 + inp.charge * 0.65);
      gl.uniform3f(cLoc.uBg, pal.bg.r / 255, pal.bg.g / 255, pal.bg.b / 255);
      gl.uniform3f(cLoc.uBgAlt, pal.bgAlt.r / 255, pal.bgAlt.g / 255, pal.bgAlt.b / 255);
      gl.uniform3f(cLoc.uPrimary, pal.primary.r / 255, pal.primary.g / 255, pal.primary.b / 255);
      gl.uniform1f(cLoc.uBloomStrength, bloomStrength);
      gl.uniform1f(cLoc.uIsLight, pal.isLightMix);
      gl.uniform1f(cLoc.uPulse, audio.pulse);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disableVertexAttribArray(cLoc.aQuad);
    },
    dispose() {
      try {
        if (!gl.isContextLost()) {
          releaseAllFbos();
          gl.deleteBuffer(posBuf);
          gl.deleteBuffer(startBuf);
          gl.deleteBuffer(rndBuf);
          gl.deleteBuffer(quadBuf);
          gl.deleteProgram(particleProg);
          gl.deleteProgram(blurProg);
          gl.deleteProgram(compProg);
          gl.deleteProgram(directBgProg);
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
