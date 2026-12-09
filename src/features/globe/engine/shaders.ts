/** GLSL ES 3.00. Ноль внешних 3D-зависимостей: сфера — аналитически, без полигональной сетки. */

export const GLOBE_VS = /* glsl */ `#version 300 es
void main() {
  // один полноэкранный треугольник без буферов
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const GLOBE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;

uniform vec2 uRes;
uniform vec2 uOff;        // смещение центра проекции, device px (y вверх)
uniform float uDist;
uniform float uTf;
uniform mat3 uR;          // глобус → вид
uniform vec3 uSun;        // направление на Солнце в системе глобуса
uniform float uSunLon;    // долгота подсолнечной точки, рад
uniform sampler2D uMap;   // R суша, G границы, B берег
uniform sampler2D uDetail;
uniform vec4 uDetailWin;  // lon0, lat0, lonSpan, latSpan (рад)
uniform float uDetailOn;
uniform vec3 uTint;
uniform vec3 uTint2;
uniform vec3 uBg;
uniform float uTime;
uniform float uNight;
uniform float uPpd;
uniform float uStars;
uniform float uDpr;

out vec4 outColor;

const float PI = 3.14159265359;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 p = ((gl_FragCoord.xy - uOff) * 2.0 - uRes) / uRes.y;
  vec3 ro = vec3(0.0, 0.0, uDist);
  vec3 rd = normalize(vec3(p * uTf, -1.0));

  float b = dot(ro, rd);
  float h2 = dot(ro, ro) - b * b;          // квадрат расстояния луча до центра
  float h = sqrt(max(h2, 0.0));
  float sd = sqrt(max(1.0 - h2, 0.0));
  float t = -b - sd;                        // на промахе → точка у лимба: производные непрерывны
  vec3 n = normalize(ro + rd * t);
  vec3 nG = n * uR;                         // Rᵀ·n

  float lat = asin(clamp(nG.y, -1.0, 1.0));
  float lon = atan(nG.x, nG.z);

  // ── текстура с корректными производными на шве ±180°
  vec2 uv = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI);
  vec2 uv2 = vec2(fract(uv.x + 0.5) - 0.5, uv.y);
  vec2 gx = dFdx(uv), gy = dFdy(uv);
  vec2 gx2 = dFdx(uv2), gy2 = dFdy(uv2);
  if (abs(gx.x) + abs(gy.x) > abs(gx2.x) + abs(gy2.x)) { gx = gx2; gy = gy2; }
  vec4 tx = textureGrad(uMap, uv, gx, gy);

  // ── детальный тайл при сильном приближении
  if (uDetailOn > 0.001) {
    float dl = mod(lon - uDetailWin.x + PI, 2.0 * PI) - PI;
    vec2 dq = vec2(dl / uDetailWin.z + 0.5, 0.5 - (lat - uDetailWin.y) / uDetailWin.w);
    vec2 inside = min(dq, 1.0 - dq);
    float f = smoothstep(0.0, 0.07, min(inside.x, inside.y)) * uDetailOn;
    if (f > 0.0) {
      vec4 td = textureGrad(uDetail, dq, dFdx(dq), dFdy(dq));
      tx = mix(tx, td, f);
    }
  }

  float ndl = dot(nG, uSun);
  float day = smoothstep(-0.12, 0.25, ndl);
  float term = exp(-pow(ndl / 0.055, 2.0));

  float land = tx.r;
  float gain = mix(3.4, 1.1, smoothstep(5.0, 45.0, uPpd));
  float coast = clamp(tx.b * gain, 0.0, 1.0);
  float border = clamp(tx.g * gain * 0.9, 0.0, 1.0);

  vec3 oceanN = uBg * 0.5 + uTint * 0.05 + vec3(0.003, 0.006, 0.012);
  vec3 landN  = uBg * 0.6 + uTint * 0.13 + vec3(0.012, 0.02, 0.03);
  vec3 oceanD = oceanN * 1.9 + uTint2 * 0.035;
  vec3 landD  = landN * 1.65 + uTint * 0.035;
  vec3 col = mix(mix(oceanN, oceanD, day), mix(landN, landD, day), land);

  // свечение края (Fresnel rim)
  float mu = clamp(dot(n, -rd), 0.0, 1.0);
  float fres = pow(1.0 - mu, 3.2);
  vec3 atmoCol = mix(uTint, uTint2, 0.35);
  col += atmoCol * fres * (0.22 + 0.55 * day);

  // контуры: берег и границы
  col += uTint * coast * (0.50 + 0.40 * day);
  col += mix(uTint, uTint2, 0.5) * border * (0.16 + 0.20 * day);

  // градусная сетка 15° (аналитический AA, без шва)
  vec2 g = vec2(lon, lat) * (12.0 / PI);
  float gsx = fract(g.x / 24.0) * 24.0;
  vec2 gw = vec2(min(fwidth(g.x), fwidth(gsx)), fwidth(g.y));
  vec2 gd = abs(fract(g - 0.5) - 0.5) / max(gw, vec2(1e-5));
  float grid = 1.0 - min(min(gd.x, gd.y), 1.0);
  col += uTint * grid * 0.032 * (1.0 - 0.5 * land) * (1.0 - smoothstep(30.0, 80.0, uPpd));

  // линия дня и ночи
  col += mix(uTint, uTint2, 0.6) * term * 0.09;

  // «ночная полоса» экспедиции 23:00–04:00 (по солнечному времени, приблизительно)
  float sl = mod(lon - uSunLon + 4.0 * PI, 2.0 * PI);
  float band = smoothstep(2.88, 3.05, sl) * (1.0 - smoothstep(4.05, 4.19, sl));
  col += uTint * band * uNight * (0.085 + 0.045 * sin(uTime * 1.4));

  // ── край сферы: аналитический AA
  float aa = clamp((1.0 - h) / max(fwidth(h), 1e-6) + 0.5, 0.0, 1.0);

  // ── атмосфера снаружи
  float oh = max(h - 1.0, 0.0);
  float ag = exp(-oh * 11.0) * 0.5 + exp(-oh * 3.5) * 0.07;
  vec3 pc = normalize(ro + rd * (-b));
  float dayA = smoothstep(-0.35, 0.45, dot(pc * uR, uSun));
  float atmoK = ag * (0.35 + 0.65 * dayA);

  // ── звёзды
  float star = 0.0;
  if (uStars > 0.0) {
    vec2 cs = gl_FragCoord.xy / (uDpr * 3.0);
    vec2 cell = floor(cs);
    float r = hash21(cell);
    vec2 lc = fract(cs) - 0.5;
    star = step(0.9955, r) * (0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * (0.4 + r * 2.0) + r * 60.0))) * smoothstep(0.5, 0.18, length(lc));
    star *= uStars * (1.0 - smoothstep(0.0, 0.5, atmoK * 4.0));
  }

  vec3 outside = atmoCol * atmoK + vec3(star) * 0.75;
  vec3 rgb = mix(outside, col, aa);
  float alpha = mix(clamp(max(atmoK * 1.1, star), 0.0, 1.0), 1.0, aa);
  rgb += (hash21(gl_FragCoord.xy) - 0.5) / 255.0;   // дизеринг тёмных градиентов
  alpha = clamp(max(alpha, max(rgb.r, max(rgb.g, rgb.b))), 0.0, 1.0);
  outColor = vec4(max(rgb, 0.0), alpha);
}`;

export const DOT_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec3 aPos;
layout(location = 2) in vec3 aW;      // вес хаба, сумма кластера L0, сумма кластера L1
layout(location = 3) in vec2 aMeta;   // флаг «мои точки», фаза

uniform vec2 uRes;
uniform vec2 uOff;
uniform float uDist;
uniform float uTf;
uniform mat3 uR;
uniform vec3 uSun;
uniform float uTime;
uniform float uA;          // планета → регион
uniform float uB;          // регион → город
uniform float uScale;
uniform float uDpr;
uniform float uGenreOn;
uniform vec3 uGenreCol;
uniform vec3 uTint;
uniform vec3 uTint2;
uniform vec3 uGold;

out vec2 vC;
out vec3 vCol;
out vec2 vP;   // alpha, ночь

float sz(float w) { return 1.7 + 2.0 * log2(1.0 + w); }

void main() {
  vec3 pv = uR * aPos;
  float edge = 1.0 / uDist;
  float vis = smoothstep(edge - 0.012, edge + 0.09, pv.z);
  if (vis < 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vC = vec2(0.0); vCol = vec3(0.0); vP = vec2(0.0);
    return;
  }
  float w = uDist - pv.z;
  vec2 ndc = vec2(pv.x / (w * uTf * (uRes.x / uRes.y)), pv.y / (w * uTf));

  float spark = 1.5, ghost = 1.1;
  bool l0 = aW.y > 0.0;
  bool l1 = aW.z > 0.0;
  bool l2 = aW.x > 0.0;

  float s0 = l0 ? sz(aW.y) : spark;
  float s1 = l1 ? sz(aW.z) : spark * 1.25;
  float s2 = l2 ? sz(aW.x) * (0.9 + 0.5 * uB) : ghost;
  float a0 = l0 ? 0.95 : 0.34;
  float a1 = l1 ? 0.95 : 0.38;
  float a2 = l2 ? 0.95 : 0.11;

  float s = mix(mix(s0, s1, uA), s2, uB);
  float a = mix(mix(a0, a1, uA), a2, uB);

  float flag = aMeta.x;
  if (flag > 0.5 && l2) {
    s = max(s * 1.25, 7.0);
    a = 1.0;
  }

  float ndl = dot(aPos, uSun);
  float night = smoothstep(0.12, -0.28, ndl);
  float tw = 0.9 + 0.1 * sin(uTime * 1.3 + aMeta.y * 40.0);
  a *= vis * tw;

  vec3 base = uGenreOn > 0.5 ? uGenreCol : mix(uTint, uTint2, aMeta.y * 0.5);
  if (flag > 1.5) base = mix(uGold, uTint, 0.45);
  else if (flag > 0.5) base = uGold;

  s *= uScale;
  vec2 px = aCorner * s * 1.0 * uDpr;   // полуразмер квада = s (css px)
  gl_Position = vec4(ndc + (px + uOff) * 2.0 / uRes, 0.0, 1.0);
  vC = aCorner;
  vCol = base;
  vP = vec2(a, night);
}`;

export const DOT_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vC;
in vec3 vCol;
in vec2 vP;
out vec4 o;
void main() {
  float r = length(vC);
  if (r > 1.0) discard;
  float core = smoothstep(0.5, 0.16, r);
  float halo = pow(max(1.0 - r, 0.0), 2.6) * 0.62;
  float inten = (core + halo) * vP.x;
  vec3 col = vCol * (0.8 + 0.55 * vP.y);
  col = mix(col, vec3(1.0), core * 0.55 * (0.25 + 0.75 * vP.y));
  o = vec4(col * inten, inten * 0.9);
}`;
