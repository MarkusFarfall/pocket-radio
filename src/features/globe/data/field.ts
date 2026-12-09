import type { Hub } from "../types";
import { isNightHour, localHourCached } from "./time";

export interface FieldFilter {
  /** -1 — все жанры, иначе индекс жанра. */
  genre: number;
  /** «Ночные города прямо сейчас» (23:00–04:00 по местному). */
  night: boolean;
  now: Date;
  saved: ReadonlySet<number>;
  week: ReadonlySet<number>;
  showMine: boolean;
}

/** Радиусы кластеров, градусы дуги: планетарный и региональный уровни. */
const R0 = 5.5;
const R1 = 1.3;
export const INSTANCE_FLOATS = 8;

/**
 * Поле хабов: веса (с учётом фильтров) + двухуровневая жадная кластеризация,
 * превращающая города в «созвездия». Пересчитывается только при смене фильтров / раз в минуту.
 */
export class HubField {
  readonly n: number;
  weight: Float32Array;
  /** Лидер кластера уровня 0 / 1 (индекс хаба) или -1 для хаба с нулевым весом. */
  lead0: Int32Array;
  lead1: Int32Array;
  sum0: Float32Array;
  sum1: Float32Array;
  members0: Int32Array;
  members1: Int32Array;
  flag: Uint8Array;
  visibleHubs = 0;
  visibleStations = 0;
  readonly instances: Float32Array;
  private phase: Float32Array;

  constructor(private hubs: Hub[]) {
    this.n = hubs.length;
    this.weight = new Float32Array(this.n);
    this.lead0 = new Int32Array(this.n).fill(-1);
    this.lead1 = new Int32Array(this.n).fill(-1);
    this.sum0 = new Float32Array(this.n);
    this.sum1 = new Float32Array(this.n);
    this.members0 = new Int32Array(this.n);
    this.members1 = new Int32Array(this.n);
    this.flag = new Uint8Array(this.n);
    this.instances = new Float32Array(this.n * INSTANCE_FLOATS);
    this.phase = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) this.phase[i] = (i * 0.6180339887) % 1;
  }

  update(f: FieldFilter) {
    const { hubs, n, weight } = this;
    let vh = 0, vs = 0;
    for (let i = 0; i < n; i++) {
      const h = hubs[i];
      let w = f.genre >= 0 ? h.genres[f.genre] : h.count;
      if (w > 0 && f.night && !isNightHour(localHourCached(h.tz, f.now))) w = 0;
      weight[i] = w;
      if (w > 0) {
        vh++;
        vs += w;
      }
      this.flag[i] = f.showMine ? (f.saved.has(h.id) ? 1 : f.week.has(h.id) ? 2 : 0) : 0;
    }
    this.visibleHubs = vh;
    this.visibleStations = vs;

    const order: number[] = [];
    for (let i = 0; i < n; i++) if (weight[i] > 0) order.push(i);
    order.sort((a, b) => weight[b] - weight[a]);

    this.cluster(order, R0, this.lead0, this.sum0, this.members0);
    this.cluster(order, R1, this.lead1, this.sum1, this.members1);
    this.fillInstances();
  }

  private cluster(order: number[], radiusDeg: number, lead: Int32Array, sum: Float32Array, members: Int32Array) {
    const { hubs, weight } = this;
    lead.fill(-1);
    sum.fill(0);
    members.fill(0);
    const cosR = Math.cos((radiusDeg * Math.PI) / 180);
    const leaders: number[] = [];
    for (const i of order) {
      const h = hubs[i];
      let best = -1;
      let bd = cosR;
      for (let k = 0; k < leaders.length; k++) {
        const l = hubs[leaders[k]];
        const d = h.x * l.x + h.y * l.y + h.z * l.z;
        if (d >= bd) {
          bd = d;
          best = leaders[k];
        }
      }
      if (best < 0) {
        leaders.push(i);
        best = i;
      }
      lead[i] = best;
      sum[best] += weight[i];
      members[best]++;
    }
  }

  private fillInstances() {
    const { hubs, n, instances: a } = this;
    for (let i = 0; i < n; i++) {
      const h = hubs[i];
      const o = i * INSTANCE_FLOATS;
      a[o] = h.x;
      a[o + 1] = h.y;
      a[o + 2] = h.z;
      a[o + 3] = this.weight[i];
      a[o + 4] = this.lead0[i] === i ? this.sum0[i] : 0;
      a[o + 5] = this.lead1[i] === i ? this.sum1[i] : 0;
      a[o + 6] = this.flag[i];
      a[o + 7] = this.phase[i];
    }
  }
}
