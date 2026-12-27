import type { DynamicSceneEngine } from "./types";

const VS_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// Лёгкий аналитический шейдер Mesh Gradient (в духе shadergradient.co):
// 4 мягких плавающих цветовых источника + гравитационный параллакс от курсора +
// деликатное плёночное зерно прямо в шейдере (без текстурных выборок — стабильные 60 FPS).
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
uniform float uHasRipples;
uniform vec3 uBg;
uniform vec3 uBgAlt;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uAccent;
uniform vec4 uRipples[4];

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 asp = vec2(uRes.x / max(1.0, uRes.y), 1.0);
  vec2 p = (vUv - 0.5) * asp;
  vec2 ptr = (uPointer - 0.5) * asp;

  float lowLift = uSub * 0.5 + uBass * 0.5;
  vec2 uv = p * (1.0 - lowLift * 0.025 + uScroll * 0.14) + uTilt * 0.08;

  // Мягкое притяжение сетки к курсору
  vec2 dp = uv - ptr;
  uv -= dp * exp(-dot(dp, dp) * 2.4) * (0.14 + uMid * 0.08);

  // Волны от нажатий в полноэкранном плеере
  float rippleGlow = 0.0;
  if (uHasRipples > 0.5) {
    for (int i = 0; i < 4; i++) {
      vec4 rp = uRipples[i];
      if (rp.w > 0.002 && rp.z < 3.0) {
        vec2 rd = p - (rp.xy - 0.5) * asp;
        float dist = length(rd) + 1e-4;
        float ring = dist - rp.z * 0.85;
        float wave = exp(-ring * ring * 65.0) * rp.w * exp(-rp.z * 1.4);
        uv -= (rd / dist) * wave * 0.08;
        rippleGlow += wave;
      }
    }
  }

  float t = uTime * 0.42;
  vec2 c1 = vec2(0.42 * asp.x * cos(t * 0.72), 0.34 * sin(t * 0.58 + 0.6));
  vec2 c2 = vec2(0.38 * asp.x * sin(t * 0.61 + 2.1), 0.36 * cos(t * 0.49 + 1.4));
  vec2 c3 = vec2(0.32 * asp.x * cos(t * 0.85 + 3.8), -0.32 * sin(t * 0.67 + 2.5));
  vec2 c4 = vec2(-0.34 * asp.x * sin(t * 0.53 + 1.1), 0.28 * sin(t * 0.78 + 4.0));

  float rScale = 0.92 + lowLift * 0.14 + uBeat * 0.08;
  float w1 = exp(-dot(uv - c1, uv - c1) / (0.62 * rScale));
  float w2 = exp(-dot(uv - c2, uv - c2) / (0.58 * rScale));
  float w3 = exp(-dot(uv - c3, uv - c3) / (0.54 * (0.95 + uMid * 0.18)));
  float w4 = exp(-dot(uv - c4, uv - c4) / (0.52 * (0.95 + uHigh * 0.16)));

  vec3 col = mix(uBg, uBgAlt, smoothstep(-0.65, 0.7, p.y));
  float darkMix = mix(0.76, 0.52, uIsLight);

  col = mix(col, mix(col, uPrimary, darkMix), clamp(w1, 0.0, 1.0));
  col = mix(col, mix(col, uSecondary, darkMix * 0.92), clamp(w2, 0.0, 1.0));
  col = mix(col, mix(col, uAccent, darkMix * 0.74), clamp(w3 * 0.85, 0.0, 1.0));
  vec3 prism = mix(uPrimary, uSecondary, 0.5 + 0.5 * sin(t + uv.x * 1.4));
  col = mix(col, mix(col, prism, darkMix * 0.66), clamp(w4 * 0.8, 0.0, 1.0));

  // Лёгкая глубина и виньетка (в светлой теме минимальная)
  float vig = smoothstep(1.38, 0.22, length(p * vec2(0.82, 1.0)));
  col *= mix(0.82 + 0.18 * vig, 0.96 + 0.04 * vig, uIsLight);

  // Мягкое свечение от тапа
  col += mix(uAccent, vec3(1.0), 0.35) * rippleGlow * 0.32;

  // Деликатное плёночное зерно (убирает бандинг 8-битных градиентов)
  float grain = (hash21(gl_FragCoord.xy + fract(uTime * 0.13) * 100.0) - 0.5) * mix(0.042, 0.022, uIsLight);
  col = clamp(col + grain, 0.0, 1.0);

  gl_FragColor = vec4(col, 1.0);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh) || "Shader compile error";
    gl.deleteShader(sh);
    throw new Error(info);
  }
  return sh;
}

export function createMeshEngine(canvas: HTMLCanvasElement): DynamicSceneEngine {
  const gl =
    canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: "low-power" }) ||
    canvas.getContext("webgl", { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: "low-power" });

  if (!gl) {
    const ctx2d = canvas.getContext("2d");
    return {
      resize(w, h, dpr) {
        canvas.width = Math.max(2, Math.round(w * dpr));
        canvas.height = Math.max(2, Math.round(h * dpr));
      },
      render(_dt, elapsed, audio, _input, pal) {
        if (!ctx2d) return;
        const { width: w, height: h } = canvas;
        const r = Math.max(w, h) * (0.58 + audio.bass * 0.08);
        ctx2d.fillStyle = `rgb(${pal.bg.r | 0},${pal.bg.g | 0},${pal.bg.b | 0})`;
        ctx2d.fillRect(0, 0, w, h);
        const cx = w * (0.5 + 0.25 * Math.cos(elapsed * 0.35));
        const cy = h * (0.5 + 0.22 * Math.sin(elapsed * 0.28));
        const g = ctx2d.createRadialGradient(cx, cy, 0, cx, cy, r);
        g.addColorStop(0, `rgba(${pal.primary.r | 0},${pal.primary.g | 0},${pal.primary.b | 0},0.65)`);
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx2d.fillStyle = g;
        ctx2d.fillRect(0, 0, w, h);
      },
      dispose() {},
    };
  }

  const prog = gl.createProgram()!;
  const vs = compileShader(gl, gl.VERTEX_SHADER, VS_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FS_SRC);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) || "Program link error");
  }
  gl.useProgram(prog);

  const buf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const u = (name: string) => gl.getUniformLocation(prog, name);
  const uRes = u("uRes");
  const uPointer = u("uPointer");
  const uTilt = u("uTilt");
  const uTime = u("uTime");
  const uSub = u("uSub");
  const uBass = u("uBass");
  const uMid = u("uMid");
  const uHigh = u("uHigh");
  const uBeat = u("uBeat");
  const uScroll = u("uScroll");
  const uIsLight = u("uIsLight");
  const uHasRipples = u("uHasRipples");
  const uBg = u("uBg");
  const uBgAlt = u("uBgAlt");
  const uPrimary = u("uPrimary");
  const uSecondary = u("uSecondary");
  const uAccent = u("uAccent");
  const uRipples = u("uRipples[0]");

  const rippleBuf = new Float32Array(16);
  // 4-slot zero-alloc ripple ring buffer (u, v, age, power)
  for (let i = 0; i < 4; i++) rippleBuf[i * 4 + 2] = 9;
  let rippleIdx = 0;
  let flowPhase = Math.random() * 18;
  let beatStep = 0;

  return {
    resize(w, h, dpr) {
      const cw = Math.max(2, Math.round(w * dpr));
      const ch = Math.max(2, Math.round(h * dpr));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
        gl.viewport(0, 0, cw, ch);
      }
    },
    impulse(_nx, _ny, pu, pv, power) {
      const o = (rippleIdx++ & 3) * 4;
      rippleBuf[o] = pu;
      rippleBuf[o + 1] = 1 - pv;
      rippleBuf[o + 2] = 0;
      rippleBuf[o + 3] = Math.min(power, 2.2);
    },
    render(dt, _elapsed, audio, input, pal) {
      if (gl.isContextLost()) return;
      const safeDt = Math.min(dt, 0.06);
      flowPhase = (flowPhase + safeDt * (0.42 + audio.mid * 0.58 + audio.energy * 0.42 + audio.pulse * 0.28)) % 1024;

      if (audio.beat && audio.beatPower > 0.42) {
        beatStep++;
        const o = (rippleIdx++ & 3) * 4;
        rippleBuf[o] = 0.5 + 0.16 * Math.sin(beatStep * 2.39996);
        rippleBuf[o + 1] = 0.5 + 0.12 * Math.cos(beatStep * 1.73205);
        rippleBuf[o + 2] = 0;
        rippleBuf[o + 3] = 0.18 + audio.beatPower * 0.34;
      }

      let hasActive = 0;
      for (let i = 0; i < 4; i++) {
        const o = i * 4;
        rippleBuf[o + 2] += safeDt;
        if (rippleBuf[o + 3] > 0.002 && rippleBuf[o + 2] < 3.0) hasActive = 1;
      }

      gl.useProgram(prog);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform2f(uPointer, input.u, 1 - input.v);
      gl.uniform2f(uTilt, input.tiltX, input.tiltY);
      gl.uniform1f(uTime, flowPhase);
      gl.uniform1f(uSub, audio.sub);
      gl.uniform1f(uBass, audio.bass);
      gl.uniform1f(uMid, audio.mid);
      gl.uniform1f(uHigh, audio.high);
      gl.uniform1f(uBeat, audio.pulse);
      gl.uniform1f(uScroll, input.scrollOffset);
      gl.uniform1f(uIsLight, pal.isLightMix);
      gl.uniform1f(uHasRipples, hasActive);
      gl.uniform3f(uBg, pal.bg.r / 255, pal.bg.g / 255, pal.bg.b / 255);
      gl.uniform3f(uBgAlt, pal.bgAlt.r / 255, pal.bgAlt.g / 255, pal.bgAlt.b / 255);
      gl.uniform3f(uPrimary, pal.primary.r / 255, pal.primary.g / 255, pal.primary.b / 255);
      gl.uniform3f(uSecondary, pal.secondary.r / 255, pal.secondary.g / 255, pal.secondary.b / 255);
      gl.uniform3f(uAccent, pal.accent.r / 255, pal.accent.g / 255, pal.accent.b / 255);
      if (hasActive) gl.uniform4fv(uRipples, rippleBuf);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() {
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    },
  };
}
