import type { Direction, Hub } from "../types";
import { HubField, INSTANCE_FLOATS, type FieldFilter } from "../data/field";
import {
  type Quat,
  type Vec3,
  clamp,
  easeInOutCubic,
  lerp,
  latLonToVec,
  qAngle,
  qAxisAngle,
  qForLatLon,
  qFromTo,
  qMul,
  qNormalize,
  qSlerp,
  qToMat3,
  smoothstep,
  sunPosition,
  vecToLatLon,
} from "./math";
import { DOT_FS, DOT_VS, GLOBE_FS, GLOBE_VS } from "./shaders";
import { PreparedMap, loadTopo110, loadTopo50, type Canvas2D, type MapWindow } from "./geometry";

export type Rgb = [number, number, number];
export type PlayMode = "playing" | "buffering" | "paused";

export interface EngineEvents {
  /** hubIdx = -1, если курсор ушёл с точки. */
  onHover(hubIdx: number, x: number, y: number): void;
  onPick(hubIdx: number): void;
  onLevel(level: 0 | 1 | 2, ppd: number): void;
  /** Угол «севера» на экране (рад, по часовой от верха). */
  onCompass(angle: number): void;
  onInteract(): void;
}

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  overlay: HTMLCanvasElement;
  hubs: Hub[];
  events: EngineEvents;
  reducedMotion: boolean;
  stars: number;
  getLevel?: () => number;
}

const FOV = (32 * Math.PI) / 180;
const TF = Math.tan(FOV / 2);
const RAD1 = Math.PI / 180;
const MAX_PPD = 120;
const DETAIL_SIZE = 2048;
const TWO_PI = Math.PI * 2;

const sz = (w: number) => 1.7 + 2 * Math.log2(1 + w);
const rgba = (c: Rgb, a: number) => `rgba(${(c[0] * 255) | 0},${(c[1] * 255) | 0},${(c[2] * 255) | 0},${a})`;

interface FlyState {
  t0: number;
  dur: number;
  q0: Quat;
  q1: Quat;
  d0: number;
  d1: number;
  hump: number;
}

export class GlobeEngine {
  readonly field: HubField;
  readonly canvas: HTMLCanvasElement;
  private overlay: HTMLCanvasElement;
  private octx: CanvasRenderingContext2D;
  private gl!: WebGL2RenderingContext;
  private hubs: Hub[];
  private ev: EngineEvents;
  private reduced: boolean;
  private stars: number;
  private getLevel?: () => number;

  // GL
  private progGlobe!: WebGLProgram;
  private progDots!: WebGLProgram;
  private ug: Record<string, WebGLUniformLocation | null> = {};
  private ud: Record<string, WebGLUniformLocation | null> = {};
  private vaoGlobe!: WebGLVertexArrayObject;
  private vaoDots!: WebGLVertexArrayObject;
  private cornerBuf!: WebGLBuffer;
  private instBuf!: WebGLBuffer;
  private mapTex!: WebGLTexture;
  private detailTex!: WebGLTexture;
  private aniso: { ext: EXT_texture_filter_anisotropic | null; max: number } = { ext: null, max: 1 };
  private mapCanvas: Canvas2D | null = null;
  private detailCanvas: Canvas2D | null = null;
  private lost = false;

  // камера
  private q: Quat = qForLatLon(24, 18);
  private dist = 3.4;
  private mat = new Float32Array(9);
  private cssW = 1;
  private cssH = 1;
  private dpr = 1;
  private minDist = 1.2;
  private maxDist = 6;
  private defaultDist = 3.4;
  private fly: FlyState | null = null;
  /** Смещение центра проекции (css px): уводит планету из-под карточки города. */
  private off = { x: 0, y: 0 };
  private offT = { x: 0, y: 0 };
  private omega: { axis: Vec3; rate: number } | null = null;

  // тема
  private tint: Rgb = [0.43, 0.91, 0.85];
  private tint2: Rgb = [0.5, 0.55, 1];
  private bg: Rgb = [0.02, 0.03, 0.05];
  private tintT: Rgb = [0.43, 0.91, 0.85];
  private tint2T: Rgb = [0.5, 0.55, 1];
  private bgT: Rgb = [0.02, 0.03, 0.05];
  private gold: Rgb = [1, 0.78, 0.34];

  // состояние сцены
  private sunVec: Vec3 = [0, 0, 1];
  private sunLon = 0;
  private sunAt = 0;
  private genre = -1;
  private nightBand = 0;
  private nightBandT = 0;
  private selIdx = -1;
  private selT0 = 0;
  private compass = { x: 0, y: 0, init: false };
  private playIdx = -1;
  private playMode: PlayMode = "paused";
  private hoverIdx = -1;
  private autoRotate = true;
  private lastInteract = 0;

  // проекция хабов
  private sx: Float32Array;
  private sy: Float32Array;
  private vis: Float32Array;
  private size: Float32Array;
  private pick: Uint8Array;
  private levelA = 0;
  private levelB = 0;
  private ppd = 5;
  private level: 0 | 1 | 2 = 0;
  private compassAngle = 0;

  // ввод
  private pointers = new Map<number, { x: number; y: number }>();
  private drag: { g0: Vec3; moved: boolean; sx: number; sy: number; t0: number; lastT: number; touch: boolean } | null = null;
  private pinch: { d0: number; dist0: number } | null = null;
  private pointerPos: { x: number; y: number; touch: boolean } | null = null;
  private hoverDirty = false;
  private lastEmptyClick = { t: 0, x: 0, y: 0 };

  // цикл
  private raf = 0;
  private lastRender = 0;
  private activeUntil = 0;
  private visible = true;
  private io?: IntersectionObserver;
  private ro?: ResizeObserver;

  // детальный тайл
  private prep: PreparedMap | null = null;
  private prepIs50 = false;
  private detailWin: MapWindow | null = null;
  private detailPpd = 0;
  private detailTimer = 0;
  private detailReady = false;
  // 50m-геометрия (739 КБ raw / 228 КБ gz) грузится не на старте, а когда пользователь
  // реально приблизился: до ppd ≈ 26 она всё равно не видна (detail-слой включается с 24–36).
  private topo50Loading = false;
  private topo50Ready = false;
  private topo50Wanted = false;

  private labelW = new Map<string, number>();
  private disposed = false;

  constructor(o: EngineOptions) {
    this.canvas = o.canvas;
    this.overlay = o.overlay;
    this.hubs = o.hubs;
    this.ev = o.events;
    this.reduced = o.reducedMotion;
    this.stars = o.stars;
    this.getLevel = o.getLevel;
    this.octx = o.overlay.getContext("2d")!;
    const n = o.hubs.length;
    this.field = new HubField(o.hubs);
    this.sx = new Float32Array(n);
    this.sy = new Float32Array(n);
    this.vis = new Float32Array(n);
    this.size = new Float32Array(n);
    this.pick = new Uint8Array(n);

    const opts = {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
    } as const;
    // «high-performance» возвращает null в режиме энергосбережения и при исчерпании
    // лимита контекстов на мобиле — вторым заходом просим без предпочтения.
    const got = (o.canvas.getContext("webgl2", { ...opts, powerPreference: "high-performance" }) ?? o.canvas.getContext("webgl2", opts)) as WebGL2RenderingContext | null;
    const gl = got;
    if (!gl) throw new Error("Браузер не дал WebGL2-контекст — скорее всего, память устройства занята другими 3D-сценами. Закройте лишние вкладки и попробуйте снова.");
    this.gl = gl;
    this.initGL();

    o.canvas.addEventListener("webglcontextlost", this.onLost);
    o.canvas.addEventListener("webglcontextrestored", this.onRestored);
    o.canvas.addEventListener("pointerdown", this.onPointerDown);
    o.canvas.addEventListener("pointermove", this.onPointerMove);
    o.canvas.addEventListener("pointerup", this.onPointerUp);
    o.canvas.addEventListener("pointercancel", this.onPointerUp);
    o.canvas.addEventListener("pointerleave", this.onPointerLeave);
    o.canvas.addEventListener("wheel", this.onWheel, { passive: false });

    this.ro = new ResizeObserver(() => this.resizeToContainer());
    this.ro.observe(o.canvas.parentElement ?? o.canvas);
    this.io = new IntersectionObserver((e) => {
      this.visible = e[0]?.isIntersecting ?? true;
      if (this.visible) this.wake(600);
    });
    this.io.observe(o.canvas);

    this.resizeToContainer();
    this.dist = this.defaultDist;
    this.updateSun(true);
    this.field.update({ genre: -1, night: false, now: new Date(), saved: new Set(), week: new Set(), showMine: false });
    this.uploadInstances();
    this.raf = requestAnimationFrame(this.loop);
    void this.loadGeometry();
  }

  /* ───────────────────────── GL init ───────────────────────── */

  private compile(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const mk = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("Shader: " + gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("Link: " + gl.getProgramInfoLog(p));
    return p;
  }

  private initGL() {
    const gl = this.gl;
    this.progGlobe = this.compile(GLOBE_VS, GLOBE_FS);
    this.progDots = this.compile(DOT_VS, DOT_FS);
    const loc = (p: WebGLProgram, names: string[]) => Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(p, n)]));
    this.ug = loc(this.progGlobe, [
      "uRes", "uOff", "uDist", "uTf", "uR", "uSun", "uSunLon", "uMap", "uDetail", "uDetailWin", "uDetailOn",
      "uTint", "uTint2", "uBg", "uTime", "uNight", "uPpd", "uStars", "uDpr",
    ]);
    this.ud = loc(this.progDots, [
      "uRes", "uOff", "uDist", "uTf", "uR", "uSun", "uTime", "uA", "uB", "uScale", "uDpr",
      "uGenreOn", "uGenreCol", "uTint", "uTint2", "uGold",
    ]);

    this.vaoGlobe = gl.createVertexArray()!;
    this.vaoDots = gl.createVertexArray()!;
    this.cornerBuf = gl.createBuffer()!;
    this.instBuf = gl.createBuffer()!;

    gl.bindVertexArray(this.vaoDots);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    const stride = INSTANCE_FLOATS * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 12);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, stride, 24);
    gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);

    const ext = gl.getExtension("EXT_texture_filter_anisotropic");
    this.aniso = { ext, max: ext ? (gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 1 };

    this.mapTex = this.makeTexture();
    this.detailTex = this.makeTexture();
    this.fillBlank(this.mapTex, 0);
    this.fillBlank(this.detailTex, 1);
    if (this.mapCanvas) this.uploadTexture(this.mapTex, this.mapCanvas, 0);
    if (this.detailCanvas && this.detailReady) this.uploadTexture(this.detailTex, this.detailCanvas, 1);
    this.uploadInstances();
  }

  private makeTexture(): WebGLTexture {
    return this.gl.createTexture()!;
  }

  private fillBlank(tex: WebGLTexture, unit: number) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }

  private uploadTexture(tex: WebGLTexture, src: Canvas2D, unit: number) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, unit === 0 ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (this.aniso.ext) gl.texParameterf(gl.TEXTURE_2D, this.aniso.ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, this.aniso.max));
  }

  private uploadInstances() {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.field.instances, gl.DYNAMIC_DRAW);
  }

  private onLost = (e: Event) => {
    e.preventDefault();
    this.lost = true;
  };

  private onRestored = () => {
    this.lost = false;
    this.initGL();
    this.wake(800);
  };

  /* ───────────────────────── геометрия ───────────────────────── */

  private mapWidth(): number {
    const max = this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
    const coarse = matchMedia("(pointer: coarse)").matches;
    return Math.min(max, coarse ? 4096 : 6144);
  }

  private async loadGeometry() {
    try {
      const t110 = await loadTopo110();
      if (this.disposed) return;
      const p110 = new PreparedMap(t110);
      this.setMap(p110.renderWorld(Math.min(4096, this.mapWidth())), p110, false);
      // 50m — по приближению (ensureTopo50), а не сразу: до ppd≈26 слой детализации
      // всё равно не рисуется, а это 228 КБ gz на каждое открытие глобуса.
      if (this.topo50Wanted) void this.loadTopo50Map();
    } catch (e) {
      console.warn("[globe] geometry", e);
    }
  }

  /** Просит подгрузить 50m-геометрию (вызывается, когда пользователь приблизился). */
  private ensureTopo50() {
    this.topo50Wanted = true;
    if (this.topo50Ready || this.topo50Loading || !this.mapCanvas) return;
    void this.loadTopo50Map();
  }

  private async loadTopo50Map() {
    if (this.topo50Loading || this.topo50Ready || this.disposed) return;
    this.topo50Loading = true;
    try {
      const t50 = await loadTopo50();
      if (this.disposed) return;
      await new Promise((r) => setTimeout(r, 50));
      const p50 = new PreparedMap(t50);
      this.setMap(p50.renderWorld(this.mapWidth()), p50, true);
      this.topo50Ready = true;
    } catch (e) {
      console.warn("[globe] geometry 50m", e);
    } finally {
      this.topo50Loading = false;
    }
  }

  /** Порог приближения, с которого нужна 50m-геометрия (detail-слой включается на 24–36). */
  private static readonly TOPO50_PPD = 20;

  private setMap(c: Canvas2D, prep: PreparedMap, is50: boolean) {
    this.mapCanvas = c;
    this.prep = prep;
    this.prepIs50 = is50;
    if (!this.lost) this.uploadTexture(this.mapTex, c, 0);
    this.wake(600);
    this.scheduleDetail();
  }

  private scheduleDetail() {
    clearTimeout(this.detailTimer);
    this.detailTimer = window.setTimeout(() => this.refreshDetail(), 160);
  }

  private refreshDetail() {
    if (this.disposed || !this.prep || !this.prepIs50 || this.lost) return;
    if (this.ppd < 26) return;
    const c = this.viewCenter();
    const need =
      !this.detailWin ||
      this.ppd > this.detailPpd * 1.45 ||
      this.ppd < this.detailPpd / 2.6 ||
      Math.abs(c.lat - this.detailWin.lat0) > this.detailWin.latSpan * 0.2 ||
      Math.abs(((c.lon - this.detailWin.lon0 + 540) % 360) - 180) > this.detailWin.lonSpan * 0.2;
    if (!need) return;
    const size = matchMedia("(pointer: coarse)").matches ? 1536 : DETAIL_SIZE;
    const latSpan = clamp(size / this.ppd, 3, 60);
    const lonSpan = clamp(latSpan / Math.max(0.25, Math.cos(c.lat * RAD1)), 3, 300);
    const win: MapWindow = { lon0: c.lon, lat0: c.lat, lonSpan, latSpan };
    this.detailCanvas = this.prep.renderWindow(win, size, this.detailCanvas ?? undefined);
    this.uploadTexture(this.detailTex, this.detailCanvas, 1);
    this.detailWin = win;
    this.detailPpd = this.ppd;
    this.detailReady = true;
    this.wake(400);
  }

  /* ───────────────────────── публичное API ───────────────────────── */

  setFilter(f: FieldFilter) {
    this.field.update(f);
    this.genre = f.genre;
    this.uploadInstances();
    this.wake(700);
  }

  setTheme(tint: Rgb, tint2: Rgb, bg: Rgb) {
    this.tintT = tint;
    this.tint2T = tint2;
    this.bgT = bg;
    this.wake(1200);
  }

  setNightBand(on: boolean) {
    this.nightBandT = on ? 1 : 0;
    this.wake(900);
  }

  setSelected(idx: number) {
    if (idx === this.selIdx) return;
    this.selIdx = idx;
    this.selT0 = performance.now();
    this.compass.init = false;
    this.wake(900);
  }

  setPlaying(idx: number, mode: PlayMode) {
    this.playIdx = idx;
    this.playMode = mode;
    this.wake(500);
  }

  setAutoRotate(on: boolean) {
    this.autoRotate = on;
    this.lastInteract = performance.now();
    this.wake(300);
  }

  setReducedMotion(v: boolean) {
    this.reduced = v;
  }

  setStars(v: number) {
    this.stars = v;
    this.wake(200);
  }

  getLevelInfo() {
    return { level: this.level, ppd: this.ppd };
  }

  getHubScreen(idx: number): { x: number; y: number; visible: boolean } {
    return { x: this.sx[idx], y: this.sy[idx], visible: this.vis[idx] > 0.4 };
  }

  viewCenter(): { lat: number; lon: number } {
    const m = this.mat;
    return vecToLatLon([m[2], m[5], m[8]]);
  }

  /** Перелёт по дуге к хабу. minPpd — минимальная детализация по прибытию (не отдаляет, если уже ближе). */
  flyToHub(idx: number, opts: { ppd?: number; duration?: number } = {}) {
    const h = this.hubs[idx];
    this.flyTo(h.lat, h.lon, opts);
  }

  flyTo(lat: number, lon: number, opts: { ppd?: number; duration?: number } = {}) {
    const q1 = qForLatLon(lat, lon);
    const angle = qAngle(this.q, q1);
    const d1 = opts.ppd ? Math.min(this.dist, this.distForPpd(opts.ppd)) : this.dist;
    const base = opts.duration ?? clamp(0.9 + angle * 0.85, 0.9, 3.2);
    const dur = (this.reduced ? 0.35 : base) * 1000;
    const hump = this.reduced ? 0 : clamp(angle / Math.PI, 0, 1) * (this.maxDist - Math.min(this.dist, d1)) * 0.5;
    this.fly = { t0: performance.now(), dur, q0: this.q, q1, d0: this.dist, d1: clamp(d1, this.minDist, this.maxDist), hump };
    this.omega = null;
    this.wake(dur + 400);
  }

  zoomBy(factor: number) {
    const d1 = clamp(1 + (this.dist - 1) / factor, this.minDist, this.maxDist);
    this.fly = { t0: performance.now(), dur: this.reduced ? 120 : 380, q0: this.q, q1: this.q, d0: this.dist, d1, hump: 0 };
    this.wake(800);
  }

  zoomToLevel(level: 0 | 1 | 2) {
    const ppd = level === 0 ? 4 : level === 1 ? 22 : 62;
    const target = level === 0 ? this.defaultDist : this.distForPpd(ppd);
    this.fly = { t0: performance.now(), dur: this.reduced ? 120 : 800, q0: this.q, q1: this.q, d0: this.dist, d1: clamp(target, this.minDist, this.maxDist), hump: 0 };
    this.wake(1200);
  }

  /** Перелёт к крупнейшему кластеру среди видимых (после смены фильтра — «куда сейчас ночь»). */
  flyToLargestCluster() {
    const f = this.field;
    let best = -1;
    let bs = 0;
    for (let i = 0; i < this.hubs.length; i++) {
      if (f.lead0[i] === i && f.sum0[i] > bs) {
        bs = f.sum0[i];
        best = i;
      }
    }
    if (best >= 0) this.flyToHub(best, {});
  }

  /** Сместить «центр экрана» глобуса (плавно): x вправо, y вниз, css px. */
  setViewOffset(x: number, y: number) {
    this.offT = { x, y };
    this.wake(900);
  }

  resetNorth() {
    const c = this.viewCenter();
    this.flyTo(c.lat, c.lon, { duration: 0.7 });
  }

  /** Ближайший город в направлении (экранные стрелки). −1 — подходящих нет, камера сдвинулась. */
  neighbor(from: number, dir: Direction): number {
    this.project();
    const cx = this.cssW / 2 + this.off.x, cy = this.cssH / 2 + this.off.y;
    const useFrom = from >= 0 && this.vis[from] > 0.3;
    let best = -1;
    if (!useFrom) {
      let bd = Infinity;
      for (let i = 0; i < this.hubs.length; i++) {
        if (!this.pick[i] || this.vis[i] < 0.5) continue;
        const d = Math.hypot(this.sx[i] - cx, this.sy[i] - cy);
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      return best;
    }
    const ox = this.sx[from], oy = this.sy[from];
    const dx = dir === "left" ? -1 : dir === "right" ? 1 : 0;
    const dy = dir === "up" ? -1 : dir === "down" ? 1 : 0;
    let bs = Infinity;
    for (let i = 0; i < this.hubs.length; i++) {
      if (i === from || !this.pick[i] || this.vis[i] < 0.5) continue;
      const vx = this.sx[i] - ox, vy = this.sy[i] - oy;
      const d = Math.hypot(vx, vy);
      if (d < 5) continue;
      const cos = (vx * dx + vy * dy) / d;
      if (cos < 0.5) continue;
      const w = Math.max(this.field.weight[i], 1);
      const score = (d * (1 + (1 - cos) * 2.4)) / (1 + 0.12 * Math.log2(1 + w));
      if (score < bs) {
        bs = score;
        best = i;
      }
    }
    if (best < 0) {
      const c = this.viewCenter();
      const step = clamp(this.cssH / this.ppd / 2.2, 6, 40);
      this.flyTo(c.lat - dy * step, c.lon + dx * step, { duration: 0.6 });
    }
    return best;
  }

  nearestVisibleToCenter(): number {
    this.project();
    return this.neighbor(-1, "up");
  }

  destroy() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.detailTimer);
    this.ro?.disconnect();
    this.io?.disconnect();
    const c = this.canvas;
    c.removeEventListener("webglcontextlost", this.onLost);
    c.removeEventListener("webglcontextrestored", this.onRestored);
    c.removeEventListener("pointerdown", this.onPointerDown);
    c.removeEventListener("pointermove", this.onPointerMove);
    c.removeEventListener("pointerup", this.onPointerUp);
    c.removeEventListener("pointercancel", this.onPointerUp);
    c.removeEventListener("pointerleave", this.onPointerLeave);
    c.removeEventListener("wheel", this.onWheel);
    // Контекст теряем, только когда canvas уже удалён из DOM (глобус закрыт): иначе на
    // мобильных браузерах лимит WebGL-контекстов исчерпывается за несколько открытий и
    // getContext("webgl2") начинает возвращать null. В StrictMode React переиспользует
    // тот же <canvas> (isConnected=true) — там контекст оставляем.
    const gl = this.gl;
    gl.deleteProgram(this.progGlobe);
    gl.deleteProgram(this.progDots);
    gl.deleteBuffer(this.cornerBuf);
    gl.deleteBuffer(this.instBuf);
    gl.deleteTexture(this.mapTex);
    gl.deleteTexture(this.detailTex);
    gl.deleteVertexArray(this.vaoGlobe);
    gl.deleteVertexArray(this.vaoDots);
    this.mapCanvas = null;
    if (!c.isConnected) {
      try {
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      } catch {
        /* не критично */
      }
    }
    this.detailCanvas = null;
    this.octx.clearRect(0, 0, this.overlay.width, this.overlay.height);
  }

  /* ───────────────────────── размеры и камера ───────────────────────── */

  private resizeToContainer() {
    const el = this.canvas.parentElement ?? this.canvas;
    const r = el.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cssW = w;
    this.cssH = h;
    this.dpr = dpr;
    for (const c of [this.canvas, this.overlay]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const fit = (f: number) => {
      const ndcR = f * Math.min(1, w / h);
      return Math.sqrt(1 + 1 / (TF * ndcR) ** 2);
    };
    const hadDefault = Math.abs(this.dist - this.defaultDist) < 1e-3;
    this.defaultDist = fit(0.8);
    this.maxDist = fit(0.34);
    this.minDist = this.distForPpd(MAX_PPD);
    if (hadDefault) this.dist = this.defaultDist;
    this.dist = clamp(this.dist, this.minDist, this.maxDist);
    this.wake(400);
  }

  private distForPpd(ppd: number) {
    return 1 + (RAD1 * (this.cssH / 2)) / (TF * ppd);
  }

  private ppdForDist(d: number) {
    return (RAD1 * (this.cssH / 2)) / (TF * Math.max(d - 1, 1e-4));
  }

  private wake(ms = 400) {
    this.activeUntil = Math.max(this.activeUntil, performance.now() + ms);
  }

  private updateSun(force = false) {
    const now = Date.now();
    if (!force && now - this.sunAt < 15000) return;
    this.sunAt = now;
    const s = sunPosition(new Date(now));
    this.sunVec = latLonToVec(s.lat, s.lon);
    this.sunLon = s.lon * RAD1;
  }

  /* ───────────────────────── ввод ───────────────────────── */

  /** Экранная точка → единичный вектор на сфере в системе вида (или ближайшая точка у лимба). */
  private screenToView(x: number, y: number): { v: Vec3; hit: boolean } {
    const aspect = this.cssW / this.cssH;
    const rx = ((x - this.off.x) / this.cssW) * 2 - 1;
    const ry = 1 - ((y - this.off.y) / this.cssH) * 2;
    let dx = rx * TF * aspect, dy = ry * TF, dz = -1;
    const l = Math.hypot(dx, dy, dz);
    dx /= l; dy /= l; dz /= l;
    const b = this.dist * dz;
    const h2 = this.dist * this.dist - b * b;
    if (h2 <= 1) {
      const t = -b - Math.sqrt(1 - h2);
      const p: Vec3 = [dx * t, dy * t, this.dist + dz * t];
      const pl = Math.hypot(p[0], p[1], p[2]);
      return { v: [p[0] / pl, p[1] / pl, p[2] / pl], hit: true };
    }
    const tc = -b;
    const p: Vec3 = [dx * tc, dy * tc, this.dist + dz * tc];
    const pl = Math.hypot(p[0], p[1], p[2]) || 1;
    return { v: [p[0] / pl, p[1] / pl, p[2] / pl], hit: false };
  }

  /** Вид → глобус: Rᵀ·v. */
  private toGlobe(v: Vec3): Vec3 {
    const m = this.mat;
    return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  }

  private toView(g: Vec3): Vec3 {
    const m = this.mat;
    return [m[0] * g[0] + m[3] * g[1] + m[6] * g[2], m[1] * g[0] + m[4] * g[1] + m[7] * g[2], m[2] * g[0] + m[5] * g[1] + m[8] * g[2]];
  }

  private interact() {
    this.lastInteract = performance.now();
    this.fly = null;
    this.ev.onInteract();
    this.wake(500);
  }

  private startGrab(x: number, y: number) {
    qToMat3(this.q, this.mat);
    const { v } = this.screenToView(x, y);
    return this.toGlobe(v);
  }

  /** Поворот так, чтобы захваченная точка g0 оказалась под (x, y). Возвращает дельта-кватернион. */
  private dragTo(g0: Vec3, x: number, y: number): Quat {
    qToMat3(this.q, this.mat);
    const cur = this.toView(g0);
    const { v } = this.screenToView(x, y);
    const d = qFromTo(cur, v);
    this.q = qNormalize(qMul(d, this.q));
    return d;
  }

  private onPointerDown = (e: PointerEvent) => {
    this.canvas.setPointerCapture(e.pointerId);
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    this.pointers.set(e.pointerId, { x, y });
    this.interact();
    this.omega = null;
    if (this.pointers.size === 1) {
      this.drag = { g0: this.startGrab(x, y), moved: false, sx: x, sy: y, t0: performance.now(), lastT: performance.now(), touch: e.pointerType !== "mouse" };
      this.pinch = null;
    } else if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, dist0: this.dist };
      this.drag = { g0: this.startGrab((a.x + b.x) / 2, (a.y + b.y) / 2), moved: true, sx: 0, sy: 0, t0: 0, lastT: performance.now(), touch: true };
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    this.pointerPos = { x, y, touch: e.pointerType !== "mouse" };
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x, y });

    if (this.pointers.size >= 2 && this.pinch && this.drag) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const nd = 1 + (this.pinch.dist0 - 1) * (this.pinch.d0 / d);
      this.dist = clamp(nd, this.minDist, this.maxDist);
      this.dragTo(this.drag.g0, (a.x + b.x) / 2, (a.y + b.y) / 2);
      this.interact();
      this.scheduleDetailSoon();
      return;
    }
    if (this.drag && this.pointers.size === 1) {
      const dd = Math.hypot(x - this.drag.sx, y - this.drag.sy);
      if (!this.drag.moved && dd > (this.drag.touch ? 8 : 4)) {
        this.drag.moved = true;
        this.ev.onHover(-1, 0, 0);
        this.hoverIdx = -1;
      }
      if (this.drag.moved) {
        const now = performance.now();
        const dq = this.dragTo(this.drag.g0, x, y);
        const dt = Math.max(1, now - this.drag.lastT);
        this.drag.lastT = now;
        const s = Math.hypot(dq[0], dq[1], dq[2]);
        const ang = 2 * Math.atan2(s, dq[3]);
        if (s > 1e-7) {
          const inst = ang / dt;
          const prev = this.omega?.rate ?? 0;
          this.omega = { axis: [dq[0] / s, dq[1] / s, dq[2] / s], rate: prev * 0.55 + inst * 0.45 };
        } else if (this.omega) this.omega.rate *= 0.5;
        this.interact();
      }
      return;
    }
    this.hoverDirty = true;
    this.wake(200);
  };

  private onPointerUp = (e: PointerEvent) => {
    const had = this.pointers.has(e.pointerId);
    this.pointers.delete(e.pointerId);
    if (!had) return;
    if (this.pinch && this.pointers.size < 2) {
      this.pinch = null;
      this.drag = null;
      this.omega = null;
      // оставшийся палец продолжает как новое перетаскивание
      const rest = [...this.pointers.values()][0];
      if (rest) this.drag = { g0: this.startGrab(rest.x, rest.y), moved: true, sx: rest.x, sy: rest.y, t0: 0, lastT: performance.now(), touch: true };
      return;
    }
    const d = this.drag;
    this.drag = null;
    if (!d || e.type === "pointercancel") return;
    const now = performance.now();
    if (!d.moved && now - d.t0 < 600) {
      const idx = this.hitTest(d.sx, d.sy, d.touch);
      if (idx >= 0) {
        this.interact();
        this.ev.onPick(idx);
      } else this.emptyClick(d.sx, d.sy, now);
      this.omega = null;
    } else if (this.omega && now - d.lastT < 70 && this.omega.rate > 0.00005) {
      this.wake(2500);
    } else this.omega = null;
  };

  private onPointerLeave = () => {
    if (this.drag) return;
    this.pointerPos = null;
    if (this.hoverIdx !== -1) {
      this.hoverIdx = -1;
      this.ev.onHover(-1, 0, 0);
    }
  };

  private emptyClick(x: number, y: number, t: number) {
    const l = this.lastEmptyClick;
    if (t - l.t < 320 && Math.hypot(x - l.x, y - l.y) < 24) {
      const { v, hit } = this.screenToView(x, y);
      if (hit) {
        qToMat3(this.q, this.mat);
        const ll = vecToLatLon(this.toGlobe(v));
        this.flyTo(ll.lat, ll.lon, { ppd: clamp(this.ppd * 2.4, 10, 90), duration: 0.9 });
      }
      this.lastEmptyClick = { t: 0, x: 0, y: 0 };
    } else this.lastEmptyClick = { t, x, y };
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const k = e.ctrlKey ? 0.012 : 0.0016;
    const f = Math.exp(clamp(e.deltaY * unit * k, -0.6, 0.6)); // >1 — отдаляем
    this.fly = null;
    qToMat3(this.q, this.mat);
    const before = this.screenToView(x, y);
    const g = this.toGlobe(before.v);
    this.dist = clamp(1 + (this.dist - 1) * f, this.minDist, this.maxDist);
    const after = this.screenToView(x, y);
    if (before.hit && after.hit) {
      const cur = this.toView(g);
      this.q = qNormalize(qMul(qFromTo(cur, after.v), this.q));
    }
    this.omega = null;
    this.lastInteract = performance.now();
    this.ev.onInteract();
    this.hoverDirty = true;
    this.wake(500);
    this.scheduleDetailSoon();
  };

  /* ───────────────────────── проекция и hit-test ───────────────────────── */

  private project() {
    qToMat3(this.q, this.mat);
    const m = this.mat;
    const { hubs, field } = this;
    const aspect = this.cssW / this.cssH;
    const edge = 1 / this.dist;
    this.ppd = this.ppdForDist(this.dist);
    const A = smoothstep(9, 18, this.ppd);
    const B = smoothstep(36, 70, this.ppd);
    this.levelA = A;
    this.levelB = B;
    const scale = this.uiScale();
    for (let i = 0; i < hubs.length; i++) {
      const h = hubs[i];
      const x = m[0] * h.x + m[3] * h.y + m[6] * h.z;
      const y = m[1] * h.x + m[4] * h.y + m[7] * h.z;
      const z = m[2] * h.x + m[5] * h.y + m[8] * h.z;
      const v = smoothstep(edge - 0.012, edge + 0.09, z);
      this.vis[i] = v;
      if (v <= 0) {
        this.pick[i] = 0;
        continue;
      }
      const w = this.dist - z;
      this.sx[i] = ((x / (w * TF * aspect)) * 0.5 + 0.5) * this.cssW + this.off.x;
      this.sy[i] = (0.5 - (y / (w * TF)) * 0.5) * this.cssH + this.off.y;
      const w2 = field.weight[i];
      const l0 = field.lead0[i] === i, l1 = field.lead1[i] === i;
      const s0 = l0 ? sz(field.sum0[i]) : 1.5;
      const s1 = l1 ? sz(field.sum1[i]) : 1.9;
      const s2 = w2 > 0 ? sz(w2) * (0.9 + 0.5 * B) : 1.1;
      this.size[i] = lerp(lerp(s0, s1, A), s2, B) * scale;
      const pk = lerp(lerp(l0 ? 1 : 0, l1 ? 1 : 0, A), w2 > 0 ? 1 : 0, B);
      this.pick[i] = w2 > 0 && pk > 0.5 ? 1 : 0;
    }
    const lvl: 0 | 1 | 2 = B > 0.5 ? 2 : A > 0.5 ? 1 : 0;
    if (lvl !== this.level) {
      this.level = lvl;
      this.ev.onLevel(lvl, this.ppd);
    }
    const ang = Math.atan2(m[3], m[4]);
    if (Math.abs(ang - this.compassAngle) > 0.012) {
      this.compassAngle = ang;
      this.ev.onCompass(ang);
    }
  }

  private uiScale() {
    return clamp(Math.min(this.cssW, this.cssH) / 700, 0.68, 1.15);
  }

  private hitTest(x: number, y: number, touch: boolean): number {
    let best = -1;
    let bs = Infinity;
    const minR = touch ? 20 : 10;
    for (let i = 0; i < this.hubs.length; i++) {
      if (!this.pick[i] || this.vis[i] < 0.55) continue;
      const d = Math.hypot(this.sx[i] - x, this.sy[i] - y);
      const r = Math.max(this.size[i] * 0.5 + 4, minR);
      if (d > r) continue;
      const s = d - this.size[i] * 0.45;
      if (s < bs) {
        bs = s;
        best = i;
      }
    }
    return best;
  }

  private updateHover() {
    if (!this.hoverDirty && !(this.pointerPos && this.fly)) return;
    this.hoverDirty = false;
    const p = this.pointerPos;
    if (!p || this.drag?.moved || p.touch) return;
    const idx = this.hitTest(p.x, p.y, false);
    if (idx !== this.hoverIdx) {
      this.hoverIdx = idx;
      this.canvas.style.cursor = idx >= 0 ? "pointer" : "grab";
      this.ev.onHover(idx, p.x, p.y);
    } else if (idx >= 0) this.ev.onHover(idx, p.x, p.y);
  }

  /* ───────────────────────── цикл ───────────────────────── */

  private pulsing() {
    return this.playIdx >= 0 && this.playMode !== "paused" && !this.reduced;
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    if (!this.visible || this.lost || this.disposed) return;
    const busy = now < this.activeUntil || !!this.fly || !!this.omega || this.pointers.size > 0;
    const spinning = this.isAutoRotating(now);
    const interval = busy ? 0 : spinning || this.pulsing() ? 33 : 66;
    if (now - this.lastRender < interval - 4) return;
    const dt = this.lastRender ? Math.min(0.1, (now - this.lastRender) / 1000) : 0.016;
    this.lastRender = now;
    this.step(dt, now);
    this.project();
    if (!this.topo50Wanted && this.ppd >= GlobeEngine.TOPO50_PPD) this.ensureTopo50();
    this.updateHover();
    this.render(now / 1000);
    this.drawOverlay(now, dt);
  };

  private isAutoRotating(now: number) {
    return this.autoRotate && !this.reduced && this.level === 0 && now - this.lastInteract > 3500 && !this.fly && !this.drag;
  }

  private step(dt: number, now: number) {
    this.updateSun();
    // тема
    const k = 1 - Math.exp(-dt * 3.2);
    for (let i = 0; i < 3; i++) {
      this.tint[i] += (this.tintT[i] - this.tint[i]) * k;
      this.tint2[i] += (this.tint2T[i] - this.tint2[i]) * k;
      this.bg[i] += (this.bgT[i] - this.bg[i]) * k;
    }
    this.nightBand += (this.nightBandT - this.nightBand) * (1 - Math.exp(-dt * 2.5));
    // плавный сдвиг центра проекции
    if (this.off.x !== this.offT.x || this.off.y !== this.offT.y) {
      const ko = 1 - Math.exp(-dt * 7);
      this.off.x += (this.offT.x - this.off.x) * ko;
      this.off.y += (this.offT.y - this.off.y) * ko;
      if (Math.abs(this.offT.x - this.off.x) + Math.abs(this.offT.y - this.off.y) < 0.2) this.off = { ...this.offT };
      this.hoverDirty = true;
    }

    // перелёт
    if (this.fly) {
      const f = this.fly;
      const t = clamp((now - f.t0) / f.dur, 0, 1);
      const e = easeInOutCubic(t);
      this.q = qSlerp(f.q0, f.q1, e);
      this.dist = clamp(lerp(f.d0, f.d1, e) + f.hump * Math.sin(Math.PI * t), this.minDist, this.maxDist);
      if (t >= 1) {
        this.fly = null;
        this.scheduleDetailSoon();
      }
      this.hoverDirty = true;
    } else if (this.omega && !this.drag) {
      // инерция
      const o = this.omega;
      const ang = o.rate * dt * 1000;
      this.q = qNormalize(qMul(qAxisAngle(o.axis[0], o.axis[1], o.axis[2], ang), this.q));
      o.rate *= Math.exp(-dt / 0.42);
      this.hoverDirty = true;
      if (o.rate < 0.00002) {
        this.omega = null;
        this.scheduleDetail();
      }
    } else if (this.isAutoRotating(now)) {
      this.q = qNormalize(qMul(this.q, qAxisAngle(0, 1, 0, 2.6 * RAD1 * dt * Math.min(1, (now - this.lastInteract - 3500) / 2000))));
      this.hoverDirty = true;
    }
    if (this.drag?.moved || this.omega) this.scheduleDetailSoon();
  }

  private scheduleDetailSoon() {
    if (this.ppd >= GlobeEngine.TOPO50_PPD) this.ensureTopo50();
    if (this.ppd > 24) this.scheduleDetail();
  }

  private render(t: number) {
    const gl = this.gl;
    const W = this.canvas.width, H = this.canvas.height;
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    qToMat3(this.q, this.mat);

    const ppd = this.ppd;
    const detailOn = this.detailReady && this.detailWin ? smoothstep(24, 36, ppd) : 0;

    // глобус
    gl.disable(gl.BLEND);
    gl.useProgram(this.progGlobe);
    const g = this.ug;
    gl.uniform2f(g.uRes, W, H);
    gl.uniform2f(g.uOff, this.off.x * this.dpr, -this.off.y * this.dpr);
    gl.uniform1f(g.uDist, this.dist);
    gl.uniform1f(g.uTf, TF);
    gl.uniformMatrix3fv(g.uR, false, this.mat);
    gl.uniform3f(g.uSun, this.sunVec[0], this.sunVec[1], this.sunVec[2]);
    gl.uniform1f(g.uSunLon, this.sunLon);
    gl.uniform1i(g.uMap, 0);
    gl.uniform1i(g.uDetail, 1);
    const dw = this.detailWin;
    gl.uniform4f(g.uDetailWin, dw ? dw.lon0 * RAD1 : 0, dw ? dw.lat0 * RAD1 : 0, dw ? dw.lonSpan * RAD1 : 1, dw ? dw.latSpan * RAD1 : 1);
    gl.uniform1f(g.uDetailOn, detailOn);
    gl.uniform3fv(g.uTint, this.tint);
    gl.uniform3fv(g.uTint2, this.tint2);
    gl.uniform3fv(g.uBg, this.bg);
    gl.uniform1f(g.uTime, t);
    gl.uniform1f(g.uNight, this.nightBand);
    gl.uniform1f(g.uPpd, ppd);
    gl.uniform1f(g.uStars, this.stars);
    gl.uniform1f(g.uDpr, this.dpr);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.mapTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.detailTex);
    gl.bindVertexArray(this.vaoGlobe);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // города — один instanced-вызов
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.progDots);
    const d = this.ud;
    gl.uniform2f(d.uRes, W, H);
    gl.uniform2f(d.uOff, this.off.x * this.dpr, -this.off.y * this.dpr);
    gl.uniform1f(d.uDist, this.dist);
    gl.uniform1f(d.uTf, TF);
    gl.uniformMatrix3fv(d.uR, false, this.mat);
    gl.uniform3f(d.uSun, this.sunVec[0], this.sunVec[1], this.sunVec[2]);
    gl.uniform1f(d.uTime, t);
    gl.uniform1f(d.uA, this.levelA);
    gl.uniform1f(d.uB, this.levelB);
    gl.uniform1f(d.uScale, this.uiScale());
    gl.uniform1f(d.uDpr, this.dpr);
    gl.uniform1f(d.uGenreOn, this.genre >= 0 ? 1 : 0);
    const gc = this.genreRgb();
    gl.uniform3f(d.uGenreCol, gc[0], gc[1], gc[2]);
    gl.uniform3fv(d.uTint, this.tint);
    gl.uniform3fv(d.uTint2, this.tint2);
    gl.uniform3fv(d.uGold, this.gold);
    gl.bindVertexArray(this.vaoDots);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.hubs.length);
    gl.bindVertexArray(null);
  }

  private genreColors: Rgb[] = [];
  setGenreColors(c: Rgb[]) {
    this.genreColors = c;
  }
  private genreRgb(): Rgb {
    return this.genreColors[this.genre] ?? [1, 1, 1];
  }

  /* ───────────────────────── оверлей: подписи, прицел, пульс ───────────────────────── */

  private textWidth(c: CanvasRenderingContext2D, text: string) {
    let w = this.labelW.get(text);
    if (w === undefined) {
      w = c.measureText(text).width;
      if (this.labelW.size > 600) this.labelW.clear();
      this.labelW.set(text, w);
    }
    return w;
  }

  private drawOverlay(now: number, dt: number) {
    const c = this.octx;
    const { cssW: W, cssH: H } = this;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const hubs = this.hubs;
    const lvl = this.level;
    const tint = this.tint;
    const rects: number[] = [];

    c.font = '600 11px Inter, "SF Pro Text", system-ui, -apple-system, "Segoe UI", sans-serif';
    c.textBaseline = "middle";
    c.lineJoin = "round";

    const place = (i: number, text: string, alpha: number, strong: boolean): boolean => {
      const v = this.vis[i];
      if (v < 0.5) return false;
      const x = this.sx[i], y = this.sy[i];
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) return false;
      const tw = this.textWidth(c, text);
      const r = this.size[i] * 0.5 + 5;
      let lx = x + r;
      if (lx + tw > W - 8) lx = x - r - tw;
      const ly = y;
      const rx0 = lx - 3, rx1 = lx + tw + 3, ry0 = ly - 8, ry1 = ly + 8;
      for (let k = 0; k < rects.length; k += 4) {
        if (rx0 < rects[k + 2] && rx1 > rects[k] && ry0 < rects[k + 3] && ry1 > rects[k + 1]) return false;
      }
      rects.push(rx0, ry0, rx1, ry1);
      const a = alpha * clamp((v - 0.5) * 2.4, 0, 1);
      c.lineWidth = 3.2;
      c.strokeStyle = `rgba(3,6,12,${0.62 * a})`;
      c.strokeText(text, lx, ly);
      c.fillStyle = strong ? `rgba(255,255,255,${a})` : `rgba(226,240,246,${0.86 * a})`;
      c.fillText(text, lx, ly);
      return true;
    };

    // приоритетные: выбран / играет / под курсором
    const forced = [this.selIdx, this.playIdx, this.hoverIdx];
    const done = new Set<number>();
    for (const i of forced) {
      if (i < 0 || done.has(i)) continue;
      done.add(i);
      place(i, hubs[i].name, 1, true);
    }

    // остальные — по размеру точки, с учётом столкновений
    const maxLabels = lvl === 0 ? 9 : lvl === 1 ? 34 : 90;
    const cand: number[] = [];
    for (let i = 0; i < hubs.length; i++) {
      if (this.pick[i] && this.vis[i] > 0.6 && !done.has(i) && (lvl > 0 || this.size[i] > 8.5)) cand.push(i);
    }
    cand.sort((a, b) => this.size[b] - this.size[a]);
    let placed = 0;
    for (let k = 0; k < cand.length && placed < maxLabels; k++) {
      const i = cand[k];
      const txt = lvl >= 1 ? `${hubs[i].name} · ${this.field.weight[i]}` : hubs[i].name;
      if (place(i, txt, lvl === 0 ? 0.78 : 0.92, false)) placed++;
    }

    // пульс «под бит» вокруг играющего города
    if (this.playIdx >= 0 && this.vis[this.playIdx] > 0.4) {
      const i = this.playIdx;
      const x = this.sx[i], y = this.sy[i];
      const base = this.size[i] * 0.5 + 6;
      const t = now / 1000;
      c.globalCompositeOperation = "lighter";
      if (this.playMode === "playing") {
        const level = this.getLevel ? clamp(this.getLevel(), 0, 1) : 0.55 + 0.45 * Math.abs(Math.sin(t * 1.6 * Math.PI * 0.5));
        const amp = this.reduced ? 0 : 1;
        for (let r = 0; r < 2; r++) {
          const ph = (t * 0.8 + r * 0.5) % 1;
          const rad = base + ph * (26 + level * 22) * amp;
          c.strokeStyle = rgba(tint, (1 - ph) * (1 - ph) * 0.55 * this.vis[i] * (this.reduced ? 0.6 : 1));
          c.lineWidth = 1.6;
          c.beginPath();
          c.arc(x, y, rad, 0, TWO_PI);
          c.stroke();
        }
        const g = c.createRadialGradient(x, y, 0, x, y, base + 12);
        g.addColorStop(0, rgba(tint, 0.38 * level * this.vis[i]));
        g.addColorStop(1, rgba(tint, 0));
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, base + 12, 0, TWO_PI);
        c.fill();
      } else if (this.playMode === "buffering") {
        // «настройка приёмника»: бегущий пунктир
        c.setLineDash([4, 6]);
        c.lineDashOffset = -t * 18;
        c.strokeStyle = rgba(tint, 0.85 * this.vis[i]);
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(x, y, base + 6, 0, TWO_PI);
        c.stroke();
        c.setLineDash([]);
      }
      c.globalCompositeOperation = "source-over";
    }

    // наведение
    if (this.hoverIdx >= 0 && this.vis[this.hoverIdx] > 0.4 && this.hoverIdx !== this.selIdx) {
      const i = this.hoverIdx;
      c.strokeStyle = "rgba(255,255,255,0.85)";
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(this.sx[i], this.sy[i], this.size[i] * 0.5 + 4, 0, TWO_PI);
      c.stroke();
    }

    // «Радио-компас» — магнитный прицел на выбранном городе
    if (this.selIdx >= 0 && this.vis[this.selIdx] > 0.05) {
      this.drawCompass(c, now, dt);
    }
  }

  private drawCompass(c: CanvasRenderingContext2D, now: number, dt: number) {
    const i = this.selIdx;
    const tx = this.sx[i], ty = this.sy[i];
    const cp = this.compass;
    if (!cp.init) {
      cp.x = tx;
      cp.y = ty;
      cp.init = true;
    }
    const k = 1 - Math.exp(-dt * 16);
    cp.x += (tx - cp.x) * k;
    cp.y += (ty - cp.y) * k;
    const appear = clamp((now - this.selT0) / 520, 0, 1);
    const e = 1 - Math.pow(1 - appear, 3);
    const R = (Math.max(14, this.size[i] * 0.5 + 9) * (2.6 - 1.6 * e)) | 0;
    const a = this.vis[i] * (0.25 + 0.75 * e);
    const rot = this.reduced ? 0 : (now / 1000) * 0.55;
    const col = this.tint;
    c.save();
    c.translate(cp.x, cp.y);
    c.globalCompositeOperation = "lighter";
    c.shadowColor = rgba(col, 0.9);
    c.shadowBlur = 8;
    c.strokeStyle = `rgba(255,255,255,${0.92 * a})`;
    c.lineWidth = 1.6;
    c.lineCap = "round";
    // угловые скобки (вращаются)
    c.rotate(rot);
    const L = 7;
    for (let q = 0; q < 4; q++) {
      c.save();
      c.rotate((q * Math.PI) / 2);
      c.beginPath();
      c.moveTo(-R, -R + L);
      c.lineTo(-R, -R);
      c.lineTo(-R + L, -R);
      c.stroke();
      c.restore();
    }
    c.rotate(-rot);
    // перекрестие-риски (неподвижные)
    c.strokeStyle = rgba(col, 0.95 * a);
    c.lineWidth = 1.4;
    const gap = R + 5;
    for (let q = 0; q < 4; q++) {
      const ang = (q * Math.PI) / 2;
      c.beginPath();
      c.moveTo(Math.cos(ang) * gap, Math.sin(ang) * gap);
      c.lineTo(Math.cos(ang) * (gap + 7), Math.sin(ang) * (gap + 7));
      c.stroke();
    }
    c.shadowBlur = 0;
    c.strokeStyle = rgba(col, 0.28 * a);
    c.lineWidth = 1;
    c.beginPath();
    c.arc(0, 0, R * 0.72, 0, TWO_PI);
    c.stroke();
    c.restore();
    c.globalCompositeOperation = "source-over";
  }
}
