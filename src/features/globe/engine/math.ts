/** Лёгкая математика без зависимостей: кватернионы, геокоординаты, положение Солнца. */

export type Quat = [number, number, number, number]; // x, y, z, w
export type Vec3 = [number, number, number];

export const DEG = Math.PI / 180;
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export const qIdentity = (): Quat => [0, 0, 0, 1];

export function qMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function qNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export function qAxisAngle(x: number, y: number, z: number, angle: number): Quat {
  const l = Math.hypot(x, y, z) || 1;
  const s = Math.sin(angle / 2) / l;
  return [x * s, y * s, z * s, Math.cos(angle / 2)];
}

export function qSlerp(a: Quat, b: Quat, t: number): Quat {
  let cos = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bb = b;
  if (cos < 0) {
    cos = -cos;
    bb = [-b[0], -b[1], -b[2], -b[3]];
  }
  if (cos > 0.9995) {
    return qNormalize([lerp(a[0], bb[0], t), lerp(a[1], bb[1], t), lerp(a[2], bb[2], t), lerp(a[3], bb[3], t)]);
  }
  const th = Math.acos(cos);
  const s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s;
  const wb = Math.sin(t * th) / s;
  return [a[0] * wa + bb[0] * wb, a[1] * wa + bb[1] * wb, a[2] * wa + bb[2] * wb, a[3] * wa + bb[3] * wb];
}

/** Угол поворота между двумя ориентациями (рад). */
export function qAngle(a: Quat, b: Quat): number {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(clamp(d, 0, 1));
}

/** Матрица 3×3 (column-major) для gl.uniformMatrix3fv. */
export function qToMat3(q: Quat, out: Float32Array): Float32Array {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  out[0] = 1 - (yy + zz); out[1] = xy + wz; out[2] = xz - wy;
  out[3] = xy - wz; out[4] = 1 - (xx + zz); out[5] = yz + wx;
  out[6] = xz + wy; out[7] = yz - wx; out[8] = 1 - (xx + yy);
  return out;
}

export function qRotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
}

export function qConj(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

/** Кратчайший поворот из единичного вектора u в единичный вектор v. */
export function qFromTo(u: Vec3, v: Vec3): Quat {
  const d = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  if (d > 0.999999) return [0, 0, 0, 1];
  if (d < -0.999999) {
    // противоположные векторы — любая перпендикулярная ось
    const ax: Vec3 = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const cx = u[1] * ax[2] - u[2] * ax[1];
    const cy = u[2] * ax[0] - u[0] * ax[2];
    const cz = u[0] * ax[1] - u[1] * ax[0];
    return qAxisAngle(cx, cy, cz, Math.PI);
  }
  const cx = u[1] * v[2] - u[2] * v[1];
  const cy = u[2] * v[0] - u[0] * v[2];
  const cz = u[0] * v[1] - u[1] * v[0];
  return qNormalize([cx, cy, cz, 1 + d]);
}

/** Единичный вектор точки (lat, lon в градусах) в системе глобуса: y — север, +z — lon 0. */
export function latLonToVec(lat: number, lon: number): Vec3 {
  const la = lat * DEG, lo = lon * DEG;
  const c = Math.cos(la);
  return [c * Math.sin(lo), Math.sin(la), c * Math.cos(lo)];
}

export function vecToLatLon(v: Vec3): { lat: number; lon: number } {
  return { lat: Math.asin(clamp(v[1], -1, 1)) / DEG, lon: Math.atan2(v[0], v[2]) / DEG };
}

/** Ориентация, при которой точка (lat, lon) в центре экрана, север сверху. */
export function qForLatLon(lat: number, lon: number): Quat {
  return qMul(qAxisAngle(1, 0, 0, lat * DEG), qAxisAngle(0, 1, 0, -lon * DEG));
}

export function dot3(a: Vec3, b: Vec3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function angleBetweenVecs(a: Vec3, b: Vec3) {
  return Math.acos(clamp(dot3(a, b), -1, 1));
}

/**
 * Подсолнечная точка по UTC (упрощённая модель NOAA, точность ≈ 0.01°… достаточно для глобуса).
 * Возвращает широту (склонение Солнца) и долготу в градусах.
 */
export function sunPosition(date: Date): { lat: number; lon: number } {
  const d = date.getTime() / 86400000 + 2440587.5 - 2451545.0; // дни от J2000
  const g = (357.529 + 0.98560028 * d) * DEG;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG;
  const e = (23.439 - 0.00000036 * d) * DEG;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (((18.697374558 + 24.06570982441908 * d) % 24) + 24) % 24; // часы
  let lon = ra / DEG - gmst * 15;
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  return { lat: dec / DEG, lon };
}
