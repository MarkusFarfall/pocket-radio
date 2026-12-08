import { rgbCss, type DynamicSceneEngine } from "./types";

const VS_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FS_SRC = `
precision highp float;
varying vec2 vUv;
uniform vec2 uRes;
uniform vec2 uPointer;
uniform vec2 uTilt;
uniform float uTime;
uniform float uSub;
uniform float uBass;
uniform float uMid;
uniform float uHigh;
uniform float uBeat;
uniform float uScroll;
uniform float uIsLight;
uniform vec3 uBg;
uniform vec3 uBgAlt;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uAccent;
uniform vec4 uRipples[4];

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = m * p * 2.02;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 asp = vec2(uRes.x / max(1.0, uRes.y), 1.0);
  vec2 p = (vUv - 0.5) * asp;
  vec2 ptr = (uPointer - 0.5) * asp;

  vec2 uv = p * (1.65 + uScroll * 0.28 - uSub * 0.14) + uTilt * 0.12;
  float lens = exp(-length(p - ptr) * 3.2);
  uv += (p - ptr) * lens * (0.28 + uMid * 0.25);

  float rippleGlow = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 rp = uRipples[i];
    if (rp.w > 0.001) {
      vec2 rd = p - (rp.xy - 0.5) * asp;
      float dist = length(rd) + 1e-4;
      float wave = exp(-pow((dist - rp.z * 0.85) * 9.5, 2.0)) * rp.w * exp(-rp.z * 1.45);
      uv -= (rd / dist) * wave * 0.14;
      rippleGlow += wave;
    }
  }

  vec2 q = vec2(
    fbm(uv + vec2(uTime * 0.16, -uTime * 0.11)),
    fbm(uv + vec2(5.2, 1.3) - uTime * 0.14)
  );
  vec2 r = vec2(
    fbm(uv + (2.4 + uBass * 1.15) * q + vec2(1.7, 9.2) + uTime * 0.18),
    fbm(uv + (2.2 + uMid) * q + vec2(8.3, 2.8) - uTime * 0.15)
  );
  float f = fbm(uv + (2.1 + uBeat * 0.45) * r);

  vec3 base = mix(uBg, uBgAlt, smoothstep(-0.6, 0.7, p.y + f * 0.45));
  vec3 aur = mix(
    mix(uPrimary, uSecondary, clamp(r.x * 1.25, 0.0, 1.0)),
    uAccent,
    clamp(pow(clamp(dot(r, q), 0.0, 1.0), 2.0) * (0.6 + uHigh + uBeat), 0.0, 1.0)
  );
  float amt = smoothstep(0.18, 0.74, f) * mix(0.68 + uSub * 0.28 + uBeat * 0.24, 0.36 + uSub * 0.16 + uBeat * 0.12, uIsLight);
  float crest = pow(smoothstep(0.46, 0.78, f), 2.2);
  vec3 col = mix(base, aur, clamp(amt, 0.0, 0.92))
    + crest * mix(uSecondary, uAccent, 0.5) * mix(0.22 + uHigh * 0.18, 0.06, uIsLight)
    + lens * uPrimary * mix(0.24, -0.05, uIsLight)
    + rippleGlow * mix(uAccent, uSecondary, 0.45) * mix(0.48, -0.14, uIsLight);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export function createAuroraEngine(canvas: HTMLCanvasElement): DynamicSceneEngine {
  const gl = (canvas.getContext("webgl2", { antialias: false, depth: false, stencil: false, powerPreference: "high-performance" }) ||
    canvas.getContext("webgl", { antialias: false, depth: false, stencil: false, powerPreference: "high-performance" })) as WebGLRenderingContext | null;

  const waves = [
    [0.5, 0.5, 9, 0],
    [0.5, 0.5, 9, 0],
    [0.5, 0.5, 9, 0],
    [0.5, 0.5, 9, 0],
  ];
  let waveIdx = 0;

  if (!gl) {
    const ctx = canvas.getContext("2d");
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

  const buf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const uRes = gl.getUniformLocation(prog, "uRes");
  const uTime = gl.getUniformLocation(prog, "uTime");
  const uSub = gl.getUniformLocation(prog, "uSub");
  const uBass = gl.getUniformLocation(prog, "uBass");
  const uMid = gl.getUniformLocation(prog, "uMid");
  const uHigh = gl.getUniformLocation(prog, "uHigh");
  const uBeat = gl.getUniformLocation(prog, "uBeat");
  const uScroll = gl.getUniformLocation(prog, "uScroll");
  const uIsLight = gl.getUniformLocation(prog, "uIsLight");
  const uPointer = gl.getUniformLocation(prog, "uPointer");
  const uTilt = gl.getUniformLocation(prog, "uTilt");
  const uBg = gl.getUniformLocation(prog, "uBg");
  const uBgAlt = gl.getUniformLocation(prog, "uBgAlt");
  const uPrimary = gl.getUniformLocation(prog, "uPrimary");
  const uSecondary = gl.getUniformLocation(prog, "uSecondary");
  const uAccent = gl.getUniformLocation(prog, "uAccent");
  const uRipples = [0, 1, 2, 3].map((i) => gl.getUniformLocation(prog, `uRipples[${i}]`));

  let sTime = 0;

  return {
    resize(w, h, dpr) {
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      gl.viewport(0, 0, canvas.width, canvas.height);
    },
    impulse(_nx, _ny, u, v, power) {
      waves[waveIdx++ % 4] = [u, 1 - v, 0, Math.min(power, 2.2)];
    },
    render(dt, _elapsed, audio, inp, pal) {
      sTime += dt * (0.68 + audio.energy * 0.95 + audio.pulse * 0.4);
      if (audio.beat) {
        waves[waveIdx++ % 4] = [0.5 + (Math.random() - 0.5) * 0.24, 0.5 + (Math.random() - 0.5) * 0.24, 0, 0.35 + audio.bass * 0.35];
      }
      for (let i = 0; i < 4; i++) waves[i][2] += dt;

      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, sTime);
      gl.uniform1f(uSub, audio.sub);
      gl.uniform1f(uBass, audio.bass);
      gl.uniform1f(uMid, audio.mid);
      gl.uniform1f(uHigh, audio.high);
      gl.uniform1f(uBeat, audio.pulse);
      gl.uniform1f(uScroll, inp.scrollOffset);
      gl.uniform1f(uIsLight, pal.isLightMix);
      gl.uniform2f(uPointer, inp.u, 1 - inp.v);
      gl.uniform2f(uTilt, inp.nx, -inp.ny);

      gl.uniform3f(uBg, pal.bg.r / 255, pal.bg.g / 255, pal.bg.b / 255);
      gl.uniform3f(uBgAlt, pal.bgAlt.r / 255, pal.bgAlt.g / 255, pal.bgAlt.b / 255);
      gl.uniform3f(uPrimary, pal.primary.r / 255, pal.primary.g / 255, pal.primary.b / 255);
      gl.uniform3f(uSecondary, pal.secondary.r / 255, pal.secondary.g / 255, pal.secondary.b / 255);
      gl.uniform3f(uAccent, pal.accent.r / 255, pal.accent.g / 255, pal.accent.b / 255);

      for (let i = 0; i < 4; i++) {
        const w = waves[i];
        gl.uniform4f(uRipples[i], w[0], w[1], w[2], w[3]);
      }

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() {
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
    },
  };
}
