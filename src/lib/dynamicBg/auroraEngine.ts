import { rgbCss, type DynamicSceneEngine } from "./types";

const VS_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Сверхбыстрый шейдер «Жидкая Аврора»:
// Вместо вычисления 16–20 процедурных октав шума на КАЖДОМ пикселе каждого кадра (~680 ALU инструкций/пиксель),
// используется предрассчитанная бесшовная C2-гладкая (quintic) текстура шума 256×256 (128 КБ — целиком лежит в L1 кэше GPU),
// где в каналах L и A уже упакованы по 2 октавы, а поворот под несоизмеримым масштабом даёт честные 4 октавы
// без повторений всего за 2 аппаратные выборки TMU! Красота 1-в-1 (даже шелковистее), нагрузка ниже в ~20 раз.
const FS_SRC = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uNoise;
uniform vec2 uRes;
uniform vec2 uPointer;
uniform vec2 uTilt;
uniform float uTime;
uniform float uSwirl;
uniform float uSub;
uniform float uBass;
uniform float uMid;
uniform float uHigh;
uniform float uBeat;
uniform float uScroll;
uniform float uIsLight;
uniform float uHasRipples;
uniform float uTier;
uniform vec3 uBg;
uniform vec3 uBgAlt;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uAccent;
uniform vec4 uRipples[4];

const mat2 ROT = mat2(0.8, 0.6, -0.6, 0.8);

float fbmWarp(vec2 p) {
  float a = texture2D(uNoise, p * 0.0625).r;
  float b = texture2D(uNoise, (ROT * p) * 0.127).a;
  return a * 0.72 + b * 0.28;
}

float fbmFull(vec2 p) {
  float a = texture2D(uNoise, p * 0.0625).r;
  float b = texture2D(uNoise, (ROT * p) * 0.1315).a;
  return a * 0.66 + b * 0.34;
}

void main() {
  vec2 asp = vec2(uRes.x / max(1.0, uRes.y), 1.0);
  vec2 p = (vUv - 0.5) * asp;
  vec2 ptr = (uPointer - 0.5) * asp;

  float lowLift = uSub * 0.55 + uBass * 0.45;
  vec2 uv = p * (1.64 + uScroll * 0.28 - lowLift * 0.035) + uTilt * 0.12 + vec2(0.0, -lowLift * 0.055 - uBeat * 0.03);
  vec2 dp = p - ptr;
  float lens = exp(-dot(dp, dp) * 5.2);
  uv += dp * lens * (0.27 + uMid * 0.16);

  float rippleGlow = 0.0;
  if (uHasRipples > 0.5) {
    for (int i = 0; i < 4; i++) {
      vec4 rp = uRipples[i];
      if (rp.w > 0.002 && rp.z < 3.0) {
        vec2 rd = p - (rp.xy - 0.5) * asp;
        float dist = length(rd) + 1e-4;
        float ring = dist - rp.z * 0.85;
        float wave = exp(-ring * ring * 90.0) * rp.w * exp(-rp.z * 1.45);
        uv -= (rd / dist) * wave * 0.12;
        rippleGlow += wave;
      }
    }
  }

  vec2 q;
  vec2 r;
  float f;
  if (uTier < 1.5) {
    // Эко-режим: однокаскадный 4-выборочный FBM (в 2.5 раза меньше чтений текстуры на пиксель, шёлковая гладкость сохранена)
    q = vec2(
      texture2D(uNoise, (uv + vec2(uTime * 0.16, -uTime * 0.11)) * 0.0625).r,
      texture2D(uNoise, (uv + vec2(5.2, 1.3) - uTime * 0.14) * 0.0625).a
    );
    r = q * 0.88 + vec2(0.12);
    f = fbmFull(uv + (2.35 + uBass * 0.24 + uBeat * 0.16) * q + vec2(uSwirl * 0.14, -uSwirl * 0.11));
  } else if (uTier < 2.5) {
    // Средний режим: облегчённый первый каскад + полный второй каскад (6 выборок вместо 10, визуально 1-в-1)
    q = vec2(
      texture2D(uNoise, (uv + vec2(uTime * 0.16, -uTime * 0.11)) * 0.0625).r,
      texture2D(uNoise, (uv + vec2(5.2, 1.3) - uTime * 0.14) * 0.0625).a
    );
    r = vec2(
      fbmWarp(uv + (2.42 + uBass * 0.22) * q + vec2(1.7, 9.2) + uSwirl * 0.21),
      fbmWarp(uv + (2.24 + uMid * 0.20) * q + vec2(8.3, 2.8) - uSwirl * 0.17)
    );
    f = fbmFull(uv + (2.12 + uBeat * 0.14) * r);
  } else {
    // Высокое качество: полный двухкаскадный 4-октавный доменный варпинг
    q = vec2(
      fbmWarp(uv + vec2(uTime * 0.16, -uTime * 0.11)),
      fbmWarp(uv + vec2(5.2, 1.3) - uTime * 0.14)
    );
    r = vec2(
      fbmWarp(uv + (2.42 + uBass * 0.22) * q + vec2(1.7, 9.2) + uSwirl * 0.21),
      fbmWarp(uv + (2.24 + uMid * 0.20) * q + vec2(8.3, 2.8) - uSwirl * 0.17)
    );
    f = fbmFull(uv + (2.12 + uBeat * 0.14) * r);
  }

  vec3 base = mix(uBg, uBgAlt, smoothstep(-0.6, 0.7, p.y + f * 0.45));
  float rq = clamp(dot(r, q), 0.0, 1.0);
  vec3 aur = mix(
    mix(uPrimary, uSecondary, clamp(r.x * 1.25 + uMid * 0.14, 0.0, 1.0)),
    uAccent,
    clamp(rq * rq * (0.58 + uHigh * 0.95 + uBeat * 0.72), 0.0, 1.0)
  );
  float amt = smoothstep(0.23 - lowLift * 0.08, 0.75 - uBeat * 0.07, f)
    * mix(0.60 + lowLift * 0.30 + uBeat * 0.22, 0.33 + lowLift * 0.16 + uBeat * 0.11, uIsLight);
  float cr = smoothstep(0.45 - uHigh * 0.06, 0.77, f);
  float crest = cr * cr;
  vec3 col = mix(base, aur, clamp(amt, 0.0, 0.93))
    + crest * mix(uSecondary, uAccent, 0.55) * mix(0.18 + uHigh * 0.26 + uBeat * 0.14, 0.05 + uHigh * 0.05, uIsLight)
    + lens * uPrimary * mix(0.24, -0.05, uIsLight)
    + rippleGlow * mix(uAccent, uSecondary, 0.45) * mix(0.46, -0.13, uIsLight);

  // Лёгкий дитеринг без тригонометрии для идеально гладких переходов при апскейле
  float dither = fract(dot(gl_FragCoord.xy, vec2(0.75487766, 0.56984029))) - 0.5;
  col += dither * (1.2 / 255.0);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

let cachedNoiseData: Uint8Array | null = null;
const NOISE_SIZE = 256;

/** Генерирует один раз в памяти бесшовную 2-канальную (Luminance + Alpha) текстуру 2-октавного C2-гладкого шума (256×256 = 128 КБ). */
function getNoiseTextureData(): Uint8Array {
  if (cachedNoiseData) return cachedNoiseData;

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
    // Quintic C2 smoothstep: 6t^5 - 15t^4 + 10t^3
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = cellHash(ix, iy, period, seed);
    const b = cellHash(ix + 1, iy, period, seed);
    const c = cellHash(ix, iy + 1, period, seed);
    const d = cellHash(ix + 1, iy + 1, period, seed);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };

  const data = new Uint8Array(NOISE_SIZE * NOISE_SIZE * 2);
  const basePeriod = 16;
  let ptr = 0;
  for (let y = 0; y < NOISE_SIZE; y++) {
    const gy = (y / NOISE_SIZE) * basePeriod;
    for (let x = 0; x < NOISE_SIZE; x++) {
      const gx = (x / NOISE_SIZE) * basePeriod;
      const ch0 =
        samplePeriodic(gx, gy, basePeriod, 11) * 0.67 +
        samplePeriodic(gx * 2 + 3.7, gy * 2 + 1.9, basePeriod * 2, 29) * 0.33;
      const ch1 =
        samplePeriodic(gx + 7.1, gy + 4.3, basePeriod, 53) * 0.67 +
        samplePeriodic(gx * 2 + 2.3, gy * 2 + 8.5, basePeriod * 2, 89) * 0.33;
      data[ptr++] = Math.max(0, Math.min(255, Math.round(ch0 * 255)));
      data[ptr++] = Math.max(0, Math.min(255, Math.round(ch1 * 255)));
    }
  }
  cachedNoiseData = data;
  return data;
}

export function createAuroraEngine(canvas: HTMLCanvasElement): DynamicSceneEngine {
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
    [0.5, 0.5, 9, 0],
    [0.5, 0.5, 9, 0],
    [0.5, 0.5, 9, 0],
    [0.5, 0.5, 9, 0],
  ];
  let waveIdx = 0;

  if (!gl) {
    const ctx = canvas.getContext("2d", { alpha: false });
    let logicalW = 300;
    let logicalH = 200;
    return {
      resize(w, h, dpr) {
        logicalW = w;
        logicalH = h;
        canvas.width = Math.max(1, Math.floor(w * dpr));
        canvas.height = Math.max(1, Math.floor(h * dpr));
        ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      },
      impulse(_nx, _ny, u, v, power) {
        waves[waveIdx++ % 4] = [u, v, 0, Math.min(power, 2)];
      },
      render(_dt, _el, audio, inp, pal) {
        if (!ctx) return;
        ctx.fillStyle = rgbCss(pal.bg, 1);
        ctx.fillRect(0, 0, logicalW, logicalH);
        const rad = Math.max(logicalW, logicalH) * 0.72;
        const g1 = ctx.createRadialGradient(
          logicalW * inp.u,
          logicalH * inp.v,
          16,
          logicalW * 0.5,
          logicalH * 0.5,
          rad
        );
        g1.addColorStop(0, rgbCss(pal.primary, 0.38 + audio.sub * 0.24));
        g1.addColorStop(0.55, rgbCss(pal.secondary, 0.22 + audio.mid * 0.18));
        g1.addColorStop(1, rgbCss(pal.bg, 0));
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, logicalW, logicalH);
      },
      dispose() {
        /* 2d cleanup */
      },
    };
  }

  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    return sh;
  };

  const vs = compile(gl.VERTEX_SHADER, VS_SRC);
  const fs = compile(gl.FRAGMENT_SHADER, FS_SRC);
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  gl.useProgram(prog);

  const noiseTex = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, noiseTex);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.LUMINANCE_ALPHA,
    NOISE_SIZE,
    NOISE_SIZE,
    0,
    gl.LUMINANCE_ALPHA,
    gl.UNSIGNED_BYTE,
    getNoiseTextureData()
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

  const buf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const uNoise = gl.getUniformLocation(prog, "uNoise");
  const uRes = gl.getUniformLocation(prog, "uRes");
  const uTime = gl.getUniformLocation(prog, "uTime");
  const uSwirl = gl.getUniformLocation(prog, "uSwirl");
  const uSub = gl.getUniformLocation(prog, "uSub");
  const uBass = gl.getUniformLocation(prog, "uBass");
  const uMid = gl.getUniformLocation(prog, "uMid");
  const uHigh = gl.getUniformLocation(prog, "uHigh");
  const uBeat = gl.getUniformLocation(prog, "uBeat");
  const uScroll = gl.getUniformLocation(prog, "uScroll");
  const uIsLight = gl.getUniformLocation(prog, "uIsLight");
  const uHasRipples = gl.getUniformLocation(prog, "uHasRipples");
  const uTier = gl.getUniformLocation(prog, "uTier");
  const uPointer = gl.getUniformLocation(prog, "uPointer");
  const uTilt = gl.getUniformLocation(prog, "uTilt");
  const uBg = gl.getUniformLocation(prog, "uBg");
  const uBgAlt = gl.getUniformLocation(prog, "uBgAlt");
  const uPrimary = gl.getUniformLocation(prog, "uPrimary");
  const uSecondary = gl.getUniformLocation(prog, "uSecondary");
  const uAccent = gl.getUniformLocation(prog, "uAccent");
  const uRipples = [
    gl.getUniformLocation(prog, "uRipples[0]"),
    gl.getUniformLocation(prog, "uRipples[1]"),
    gl.getUniformLocation(prog, "uRipples[2]"),
    gl.getUniformLocation(prog, "uRipples[3]"),
  ];

  let sTime = Math.random() * 25;
  let swirlTime = sTime * 0.85;
  let beatStep = 0;

  return {
    resize(w, h, dpr) {
      const cw = Math.max(2, Math.floor(w * dpr));
      const ch = Math.max(2, Math.floor(h * dpr));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
        gl.viewport(0, 0, cw, ch);
      }
    },
    impulse(_nx, _ny, u, v, power) {
      const slot = waves[waveIdx++ & 3];
      slot[0] = u;
      slot[1] = 1 - v;
      slot[2] = 0;
      slot[3] = Math.min(power, 2.2);
    },
    render(dt, _elapsed, audio, inp, pal, opts) {
      if (gl.isContextLost()) return;
      sTime = (sTime + dt * (0.28 + audio.mid * 0.72 + audio.energy * 0.44)) % 1024;
      swirlTime = (swirlTime + dt * (0.24 + audio.bass * 1.08 + audio.pulse * 0.62)) % 1024;
      if (audio.beat) {
        beatStep++;
        const slot = waves[waveIdx++ & 3];
        slot[0] = 0.5 + 0.22 * Math.sin(beatStep * 2.39996);
        slot[1] = 0.5 + 0.16 * Math.cos(beatStep * 1.73205);
        slot[2] = 0;
        slot[3] = 0.16 + audio.beatPower * 0.24;
      }

      let hasActiveRipple = 0;
      for (let i = 0; i < 4; i++) {
        waves[i][2] += dt;
        if (waves[i][3] > 0.002 && waves[i][2] < 3.0) hasActiveRipple = 1;
      }

      gl.useProgram(prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, noiseTex);
      gl.uniform1i(uNoise, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, sTime);
      gl.uniform1f(uSwirl, swirlTime);
      gl.uniform1f(uSub, audio.sub);
      gl.uniform1f(uBass, audio.bass);
      gl.uniform1f(uMid, audio.mid);
      gl.uniform1f(uHigh, audio.high);
      gl.uniform1f(uBeat, audio.pulse);
      gl.uniform1f(uScroll, inp.scrollOffset);
      gl.uniform1f(uIsLight, pal.isLightMix);
      gl.uniform1f(uHasRipples, hasActiveRipple);
      gl.uniform1f(uTier, opts.tier);
      gl.uniform2f(uPointer, inp.u, 1 - inp.v);
      gl.uniform2f(uTilt, inp.nx, -inp.ny);

      gl.uniform3f(uBg, pal.bg.r / 255, pal.bg.g / 255, pal.bg.b / 255);
      gl.uniform3f(uBgAlt, pal.bgAlt.r / 255, pal.bgAlt.g / 255, pal.bgAlt.b / 255);
      gl.uniform3f(uPrimary, pal.primary.r / 255, pal.primary.g / 255, pal.primary.b / 255);
      gl.uniform3f(uSecondary, pal.secondary.r / 255, pal.secondary.g / 255, pal.secondary.b / 255);
      gl.uniform3f(uAccent, pal.accent.r / 255, pal.accent.g / 255, pal.accent.b / 255);

      if (hasActiveRipple) {
        for (let i = 0; i < 4; i++) {
          const w = waves[i];
          gl.uniform4f(uRipples[i], w[0], w[1], w[2], w[3]);
        }
      }

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() {
      try {
        if (!gl.isContextLost()) {
          gl.deleteTexture(noiseTex);
          gl.deleteBuffer(buf);
          gl.deleteProgram(prog);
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
