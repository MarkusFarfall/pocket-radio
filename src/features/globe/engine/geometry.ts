/**
 * Векторная геометрия мира → equirectangular-текстуры (мировая — один раз при старте,
 * детальная — окном вокруг центра камеры при сильном приближении).
 *
 * Источник — world-atlas (Natural Earth, TopoJSON):
 *   110m (~105 КБ) — мгновенный первый кадр;
 *   50m  (~750 КБ) — подгружается лениво и «доуточняет» текстуру без мерцания.
 *
 * Каналы текстуры (opaque canvas, аддитивное смешивание):
 *   R — суша, G — границы стран, B — береговая линия.
 * Тема (цвета) применяется уже в шейдере, поэтому перекраска по --tint бесплатна.
 */

interface TopoGeom {
  type: string;
  arcs?: unknown;
  geometries?: TopoGeom[];
}

export interface Topology {
  transform?: { scale: [number, number]; translate: [number, number] };
  arcs: number[][][];
  objects: Record<string, TopoGeom>;
}

export type Canvas2D = HTMLCanvasElement | OffscreenCanvas;
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface MapWindow {
  lon0: number; // центр, градусы
  lat0: number;
  lonSpan: number;
  latSpan: number;
}

interface Poly {
  rings: number[][];
  bbox: [number, number, number, number];
}

function makeCanvas(w: number, h: number): Canvas2D {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function collectArcIds(a: unknown, into: Set<number>) {
  if (typeof a === "number") into.add(a < 0 ? ~a : a);
  else if (Array.isArray(a)) for (const x of a) collectArcIds(x, into);
}

const geometries = (g: TopoGeom): TopoGeom[] => (g.type === "GeometryCollection" ? (g.geometries ?? []) : [g]);

export class PreparedMap {
  private arcs: Float32Array[];
  private arcBox: Float32Array; // minLon, minLat, maxLon, maxLat на дугу
  private polys: Poly[] = [];
  private borders: number[] = [];
  private coast: number[] = [];

  constructor(topo: Topology) {
    const sc = topo.transform?.scale ?? [1, 1];
    const tr = topo.transform?.translate ?? [0, 0];
    this.arcs = topo.arcs.map((arc) => {
      const out = new Float32Array(arc.length * 2);
      let x = 0, y = 0;
      for (let i = 0; i < arc.length; i++) {
        x += arc[i][0];
        y += arc[i][1];
        out[2 * i] = x * sc[0] + tr[0];
        out[2 * i + 1] = y * sc[1] + tr[1];
      }
      return out;
    });
    this.arcBox = new Float32Array(this.arcs.length * 4);
    this.arcs.forEach((p, i) => {
      let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
      for (let k = 0; k < p.length; k += 2) {
        if (p[k] < a) a = p[k];
        if (p[k] > c) c = p[k];
        if (p[k + 1] < b) b = p[k + 1];
        if (p[k + 1] > d) d = p[k + 1];
      }
      this.arcBox.set([a, b, c, d], i * 4);
    });

    // суша
    const landObj = topo.objects.land ?? topo.objects.countries;
    for (const g of geometries(landObj)) {
      const polys: number[][][] = g.type === "Polygon" ? [g.arcs as number[][]] : g.type === "MultiPolygon" ? (g.arcs as number[][][]) : [];
      for (const rings of polys) {
        let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
        for (const ring of rings)
          for (const ai of ring) {
            const o = (ai < 0 ? ~ai : ai) * 4;
            a = Math.min(a, this.arcBox[o]);
            b = Math.min(b, this.arcBox[o + 1]);
            c = Math.max(c, this.arcBox[o + 2]);
            d = Math.max(d, this.arcBox[o + 3]);
          }
        this.polys.push({ rings, bbox: [a, b, c, d] });
      }
    }

    // классификация дуг: общие (границы) / внешние (берег)
    const use = new Map<number, Set<number>>();
    const countries = topo.objects.countries ? geometries(topo.objects.countries) : [];
    countries.forEach((g, gi) => {
      const ids = new Set<number>();
      collectArcIds(g.arcs, ids);
      ids.forEach((id) => {
        let s = use.get(id);
        if (!s) use.set(id, (s = new Set()));
        s.add(gi);
      });
    });
    use.forEach((set, id) => (set.size > 1 ? this.borders : this.coast).push(id));
    if (!countries.length) for (let i = 0; i < this.arcs.length; i++) this.coast.push(i);
  }

  private ringPoints(ring: number[]): number[] {
    const out: number[] = [];
    for (const ai of ring) {
      const pts = this.arcs[ai < 0 ? ~ai : ai];
      const n = pts.length / 2;
      const skip = out.length ? 1 : 0;
      if (ai >= 0) for (let i = skip; i < n; i++) out.push(pts[2 * i], pts[2 * i + 1]);
      else for (let i = n - 1 - skip; i >= 0; i--) out.push(pts[2 * i], pts[2 * i + 1]);
    }
    // Острова/страны на антимеридиане (Врангеля, Фиджи, Чукотка) в TopoJSON «прыгают» ±360° —
    // разворачиваем долготу по ближайшему значению к предыдущей точке. Полярную кромку Антарктиды не трогаем.
    for (let i = 2; i < out.length; i += 2) {
      if (Math.abs(out[i + 1]) > 88 || Math.abs(out[i - 1]) > 88) continue;
      out[i] += 360 * Math.round((out[i - 2] - out[i]) / 360);
    }
    return out;
  }

  private draw(ctx: Ctx, W: number, H: number, lonMin: number, lonSpan: number, latMax: number, latSpan: number, lwBorder: number, lwCoast: number) {
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    const lonMax = lonMin + lonSpan;
    const latMin = latMax - latSpan;
    const sx = W / lonSpan;
    const sy = H / latSpan;
    const offsets = [-360, 0, 360]; // развёрнутые на антимеридиане контуры уходят за ±180 — рисуем с обёрткой

    ctx.fillStyle = "#f00";
    for (const off of offsets) {
      for (const poly of this.polys) {
        const [a, b, c, d] = poly.bbox;
        if (c + off < lonMin || a + off > lonMax || d < latMin || b > latMax) continue;
        ctx.beginPath();
        for (const ring of poly.rings) {
          const p = this.ringPoints(ring);
          for (let i = 0; i < p.length; i += 2) {
            const x = (p[i] + off - lonMin) * sx;
            const y = (latMax - p[i + 1]) * sy;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
        }
        ctx.fill("evenodd");
      }
    }

    ctx.globalCompositeOperation = "lighter";
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const stroke = (ids: number[], color: string, lw: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.beginPath();
      for (const off of offsets) {
        for (const id of ids) {
          const o = id * 4;
          if (this.arcBox[o + 2] + off < lonMin || this.arcBox[o] + off > lonMax || this.arcBox[o + 3] < latMin || this.arcBox[o + 1] > latMax) continue;
          const pts = this.arcs[id];
          const n = pts.length / 2;
          let pen = false;
          let prevLon = 0;
          for (let i = 0; i < n; i++) {
            let lon = pts[2 * i];
            const lat = pts[2 * i + 1];
            let seam = false;
            if (i > 0) {
              const plon = pts[2 * i - 2], plat = pts[2 * i - 1];
              // вертикальные «швы» разреза по антимеридиану и нижняя кромка Антарктиды — не контуры
              seam = (Math.abs(lon) > 179.98 && Math.abs(plon) > 179.98 && lon * plon > 0) || (lat < -89.5 && plat < -89.5);
              if (Math.abs(lat) < 88 && Math.abs(plat) < 88) lon += 360 * Math.round((prevLon - lon) / 360);
            }
            prevLon = lon;
            const x = (lon + off - lonMin) * sx;
            const y = (latMax - lat) * sy;
            if (seam || !pen) {
              ctx.moveTo(x, y);
              pen = !seam;
            } else ctx.lineTo(x, y);
          }
        }
      }
      ctx.stroke();
    };
    stroke(this.borders, "#0f0", lwBorder);
    stroke(this.coast, "#00f", lwCoast);
    ctx.globalCompositeOperation = "source-over";
  }

  /** Мировая текстура 2:1. */
  renderWorld(width: number): Canvas2D {
    const W = width, H = width / 2;
    const c = makeCanvas(W, H);
    const ctx = c.getContext("2d", { alpha: false }) as Ctx;
    const k = W / 4096;
    this.draw(ctx, W, H, -180, 360, 90, 180, 1.0 * k + 0.3, 1.5 * k + 0.4);
    return c;
  }

  /** Детальный тайл вокруг (lon0, lat0). Переиспользует canvas, если передан. */
  renderWindow(win: MapWindow, size: number, reuse?: Canvas2D): Canvas2D {
    const c = reuse ?? makeCanvas(size, size);
    const ctx = c.getContext("2d", { alpha: false }) as Ctx;
    this.draw(ctx, size, size, win.lon0 - win.lonSpan / 2, win.lonSpan, win.lat0 + win.latSpan / 2, win.latSpan, 1.3, 1.9);
    return c;
  }
}

export const loadTopo110 = () => import("world-atlas/countries-110m.json").then((m) => (m.default ?? m) as unknown as Topology);
export const loadTopo50 = () => import("world-atlas/countries-50m.json").then((m) => (m.default ?? m) as unknown as Topology);
