import { lerpNum, rgbCss, type DynamicSceneEngine } from "./types";

const VS_SRC = `
precision highp float;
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

uniform sampler2D uSpec;
uniform vec2 uRes;
uniform vec2 uPointer;
uniform vec2 uTilt;
uniform float uTime;
uniform float uSub;
uniform float uBass;
uniform float uMid;
uniform float uHigh;
uniform float uBeat;
uniform float uSym0;
uniform float uSym1;
uniform float uSymMix;
uniform float uZoom;
uniform float uIsLight;
uniform float uTier;
uniform float uHasRipples;
uniform vec3 uBg;
uniform vec3 uBgAlt;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uAccent;
uniform vec4 uRipples[4];

float cymaticField(float a, float r, float sym, float midFreq, float subPhase, float hiAmp) {
  return cos(a * sym + uTime * 0.45) * sin(r * midFreq - uTime * 1.15) * 0.60
    + cos(a * sym * 2.0 - uTime * 0.65) * cos(r * 16.0 + subPhase) * hiAmp;
}

void main() {
  vec2 asp = vec2(uRes.x / max(1.0, uRes.y), 1.0);
  vec2 shift = ((uPointer - 0.5) * 0.14 + uTilt * 0.08) * asp;
  vec2 p = ((vUv - 0.5) * asp - shift) / max(0.55, uZoom);
  float r = length(p);
  float a = atan(p.y, p.x);

  float midFreq = 6.0 + uMid * 5.2;
  float subPhase = uSub * 6.2;
  float hiAmp = 0.28 + uHigh * 0.36;

  float field = cymaticField(a, r, uSym0, midFreq, subPhase, hiAmp);
  if (uSymMix > 0.002) {
    float f1 = cymaticField(a, r, uSym1, midFreq, subPhase, hiAmp);
    field = mix(field, f1, uSymMix);
  }

  // Акустические круги от касаний и сильных ударных долей
  float rippleGlow = 0.0;
  if (uHasRipples > 0.5) {
    for (int i = 0; i < 4; i++) {
      vec4 rp = uRipples[i];
      if (rp.w > 0.002 && rp.z < 2.8) {
        vec2 rd = (vUv - rp.xy) * asp;
        float dist = length(rd);
        float ring = dist - rp.z * 0.62;
        float w = exp(-ring * ring * 110.0) * rp.w * exp(-rp.z * 1.55);
        field += w * 0.28;
        rippleGlow += w;
      }
    }
  }

  float spec = 0.0;
  if (uTier >= 1.5) {
    spec = texture2D(uSpec, vec2(clamp(r * 1.18, 0.0, 1.0), 0.5)).r;
    field += sin(r * 28.0 - uTime * 1.8) * spec * 0.12;
  }

  // Узловые линии стоячих волн Хладни (расширяются на ударах бочки)
  float nodal = exp(-abs(field) * (10.5 - uBeat * 3.1 - spec * 1.2)) * smoothstep(1.06, 0.14, r);

  // Концентрические дорожки винила с автоматической защитой от муара на малых разрешениях
  float minEdge = max(48.0, min(uRes.x, uRes.y));
  float grooveFade = clamp(2.15 - 135.0 / minEdge, 0.22, 1.0);
  float grooveWave = 0.5 + 0.5 * sin(r * 135.0 - uTime * 1.6);
  float groove = grooveWave * grooveWave * grooveWave * grooveWave
    * smoothstep(0.08, 0.55, r) * smoothstep(0.95, 0.35, r) * grooveFade;

  // Анизотропный лаковый отблеск вращающейся пластинки на высоких уровнях качества
  float vinylSheen = 0.0;
  if (uTier >= 1.5) {
    float cSheen = max(0.0, cos(a * 2.0 - 0.85 + uTime * 0.10));
    vinylSheen = cSheen * cSheen * cSheen * cSheen
      * smoothstep(0.09, 0.36, r) * smoothstep(0.96, 0.46, r);
  }

  vec3 base = mix(uBg, uBgAlt, exp(-r * 2.4) * 0.85);
  vec3 cym = mix(uPrimary, uSecondary, 0.5 + 0.5 * sin(a * 2.0 + r * 4.0 - uTime * 0.4));
  cym = mix(cym, uAccent, clamp(uHigh * 0.58 + uBeat * 0.48 + spec * 0.22, 0.0, 0.92));

  // Тёмная тема: светящиеся неоновые фигуры Хладни на чёрном лаке пластинки
  vec3 colDark = base
    + cym * nodal * (0.72 + uMid * 0.44 + spec * 0.18)
    + uSecondary * groove * (0.14 + uHigh * 0.26 + spec * 0.16)
    + mix(uBgAlt, uSecondary, 0.35) * vinylSheen * 0.11
    + uPrimary * (0.15 + uBass * 0.35) * exp(-r * 5.0)
    + mix(uAccent, uSecondary, 0.4) * rippleGlow * 0.42;

  // Светлая тема: графичные окрашенные узловые линии на матовом светлом виниле без засветки текста
  float inkAmt = clamp(nodal * (0.52 + uMid * 0.24) + groove * (0.12 + uHigh * 0.12) + rippleGlow * 0.28, 0.0, 0.78);
  vec3 colLight = mix(base, cym * 0.86, inkAmt)
    - vec3(vinylSheen * 0.03)
    + (uPrimary - base) * (0.10 + uBass * 0.16) * exp(-r * 5.2);

  vec3 col = mix(colDark, colLight, uIsLight);

  // Мягкий дитеринг против бандинга радиального градиента
  float dither = fract(dot(gl_FragCoord.xy, vec2(0.75487766, 0.56984029))) - 0.5;
  col += dither * (1.2 / 255.0);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

const SYMMETRY_PRESETS = [4, 5, 6, 8, 3, 7] as const;

export function createVinylEngine(canvas: HTMLCanvasElement): DynamicSceneEngine {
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

  const ripples = [
    [0.5, 0.5, 9, 0],
    [0.5, 0.5, 9, 0],
    [0.5, 0.5, 9, 0],
    [0.5, 0.5, 9, 0],
  ];
  let rippleIdx = 0;

  if (!gl) {
    const ctx = canvas.getContext("2d", { alpha: false });
    let w = 320;
    let h = 200;
    let phase = 0;
    return {
      resize(nw, nh, dpr) {
        w = nw;
        h = nh;
        canvas.width = Math.max(1, Math.floor(nw * dpr));
        canvas.height = Math.max(1, Math.floor(nh * dpr));
        ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      },
      render(dt, _el, audio, inp, pal) {
        if (!ctx) return;
        phase += dt * (0.8 + audio.energy);
        ctx.fillStyle = rgbCss(pal.bg, 1);
        ctx.fillRect(0, 0, w, h);
        const cx = lerpNum(w * 0.5, inp.u * w, 0.14 * inp.presence);
        const cy = lerpNum(h * 0.5, inp.v * h, 0.14 * inp.presence);
        const maxR = Math.min(w, h) * 0.44;
        for (let i = 1; i <= 7; i++) {
          ctx.strokeStyle = rgbCss(i % 2 ? pal.primary : pal.secondary, 0.26 + audio.mid * 0.25);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cx, cy, (maxR * i) / 7 + Math.sin(phase + i) * 3, 0, Math.PI * 2);
          ctx.stroke();
        }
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

  const vs = compile(gl.VERTEX_SHADER, VS_SRC);
  const fs = compile(gl.FRAGMENT_SHADER, FS_SRC);
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  gl.useProgram(prog);

  const quadBuf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const specBytes = new Uint8Array(64);
  const smoothBins = new Float32Array(64);
  const specTex = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, specTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 64, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, specBytes);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const loc = {
    uSpec: gl.getUniformLocation(prog, "uSpec"),
    uRes: gl.getUniformLocation(prog, "uRes"),
    uPointer: gl.getUniformLocation(prog, "uPointer"),
    uTilt: gl.getUniformLocation(prog, "uTilt"),
    uTime: gl.getUniformLocation(prog, "uTime"),
    uSub: gl.getUniformLocation(prog, "uSub"),
    uBass: gl.getUniformLocation(prog, "uBass"),
    uMid: gl.getUniformLocation(prog, "uMid"),
    uHigh: gl.getUniformLocation(prog, "uHigh"),
    uBeat: gl.getUniformLocation(prog, "uBeat"),
    uSym0: gl.getUniformLocation(prog, "uSym0"),
    uSym1: gl.getUniformLocation(prog, "uSym1"),
    uSymMix: gl.getUniformLocation(prog, "uSymMix"),
    uZoom: gl.getUniformLocation(prog, "uZoom"),
    uIsLight: gl.getUniformLocation(prog, "uIsLight"),
    uTier: gl.getUniformLocation(prog, "uTier"),
    uHasRipples: gl.getUniformLocation(prog, "uHasRipples"),
    uBg: gl.getUniformLocation(prog, "uBg"),
    uBgAlt: gl.getUniformLocation(prog, "uBgAlt"),
    uPrimary: gl.getUniformLocation(prog, "uPrimary"),
    uSecondary: gl.getUniformLocation(prog, "uSecondary"),
    uAccent: gl.getUniformLocation(prog, "uAccent"),
    uRipples: [0, 1, 2, 3].map((i) => gl.getUniformLocation(prog, `uRipples[${i}]`)),
  };

  let sTime = Math.random() * 20;
  let presetIdx = 0;
  let smoothSym: number = SYMMETRY_PRESETS[0];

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
      const slot = ripples[rippleIdx++ & 3];
      slot[0] = u;
      slot[1] = 1 - v;
      slot[2] = 0;
      slot[3] = Math.min(power, 2.2);
    },
    nextMode(dir = 1) {
      presetIdx = ((presetIdx + dir) % SYMMETRY_PRESETS.length + SYMMETRY_PRESETS.length) % SYMMETRY_PRESETS.length;
      const slot = ripples[rippleIdx++ & 3];
      slot[0] = 0.5;
      slot[1] = 0.5;
      slot[2] = 0;
      slot[3] = 0.95;
      return SYMMETRY_PRESETS[presetIdx];
    },
    render(dt, _elapsed, audio, inp, pal, opts) {
      if (gl.isContextLost()) return;
      const safeDt = Math.min(dt, 0.05);

      sTime = (sTime + safeDt * (0.66 + audio.energy * 0.96 + audio.pulse * 0.42)) % 1024;

      // Плавный переход между порядками симметрии без шва на разрезе atan2 (±π)
      const baseSym = SYMMETRY_PRESETS[presetIdx];
      const tgtSym = Math.max(2, Math.min(9, Math.round(baseSym + inp.scrollOffset * 2.2)));
      smoothSym += (tgtSym - smoothSym) * (1 - Math.exp(-safeDt * 6.5));
      if (Math.abs(tgtSym - smoothSym) < 0.003) smoothSym = tgtSym;
      const sym0 = Math.floor(smoothSym);
      const sym1 = Math.min(10, sym0 + 1);
      const symMix = smoothSym - sym0;

      if (opts.tier >= 2) {
        let specDirty = false;
        const atk = 1 - Math.exp(-safeDt * 16);
        const rel = 1 - Math.exp(-safeDt * 5.8);
        for (let i = 0; i < 64; i++) {
          const tgt = audio.bins[i] ?? 0;
          const cur = smoothBins[i];
          const next = cur + (tgt - cur) * (tgt > cur ? atk : rel);
          smoothBins[i] = next;
          const byte = Math.max(0, Math.min(255, Math.round(next * 255)));
          if (specBytes[i] !== byte) {
            specBytes[i] = byte;
            specDirty = true;
          }
        }
        if (specDirty) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, specTex);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 1, gl.LUMINANCE, gl.UNSIGNED_BYTE, specBytes);
        }
      }

      if (audio.beatPower > 0.48) {
        const slot = ripples[rippleIdx++ & 3];
        slot[0] = 0.5;
        slot[1] = 0.5;
        slot[2] = 0;
        slot[3] = 0.16 + audio.beatPower * 0.24;
      }

      let hasActiveRipples = 0;
      for (let i = 0; i < 4; i++) {
        ripples[i][2] += safeDt;
        if (ripples[i][3] > 0.002 && ripples[i][2] < 2.8) hasActiveRipples = 1;
      }

      gl.useProgram(prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, specTex);
      gl.uniform1i(loc.uSpec, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      gl.uniform2f(loc.uRes, canvas.width, canvas.height);
      gl.uniform2f(loc.uPointer, inp.u, 1 - inp.v);
      gl.uniform2f(loc.uTilt, inp.tiltX, -inp.tiltY);
      gl.uniform1f(loc.uTime, sTime);
      gl.uniform1f(loc.uSub, audio.sub);
      gl.uniform1f(loc.uBass, audio.bass);
      gl.uniform1f(loc.uMid, audio.mid);
      gl.uniform1f(loc.uHigh, audio.high);
      gl.uniform1f(loc.uBeat, audio.pulse);
      gl.uniform1f(loc.uSym0, sym0);
      gl.uniform1f(loc.uSym1, sym1);
      gl.uniform1f(loc.uSymMix, symMix);
      gl.uniform1f(loc.uZoom, opts.variant === "stage" ? inp.zoom : 1.0);
      gl.uniform1f(loc.uIsLight, pal.isLightMix);
      gl.uniform1f(loc.uTier, opts.tier);
      gl.uniform1f(loc.uHasRipples, hasActiveRipples);

      gl.uniform3f(loc.uBg, pal.bg.r / 255, pal.bg.g / 255, pal.bg.b / 255);
      gl.uniform3f(loc.uBgAlt, pal.bgAlt.r / 255, pal.bgAlt.g / 255, pal.bgAlt.b / 255);
      gl.uniform3f(loc.uPrimary, pal.primary.r / 255, pal.primary.g / 255, pal.primary.b / 255);
      gl.uniform3f(loc.uSecondary, pal.secondary.r / 255, pal.secondary.g / 255, pal.secondary.b / 255);
      gl.uniform3f(loc.uAccent, pal.accent.r / 255, pal.accent.g / 255, pal.accent.b / 255);

      if (hasActiveRipples) {
        for (let i = 0; i < 4; i++) {
          const rp = ripples[i];
          gl.uniform4f(loc.uRipples[i], rp[0], rp[1], rp[2], rp[3]);
        }
      }

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() {
      try {
        if (!gl.isContextLost()) {
          gl.deleteTexture(specTex);
          gl.deleteBuffer(quadBuf);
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
