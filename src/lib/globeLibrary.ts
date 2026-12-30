/**
 * Связка «Глобуса эфира» с каталогом: какие станции глобуса сохранены (по URL),
 * из каких городов сохраняли станции (золотые маркеры) и какие города слушали
 * на этой неделе (мягкие маркеры). Хранится в localStorage — данных немного.
 */

import { safeStorage } from "./safeStorage";

const KEY = "pr.globe.lib.v1";
const WEEK_MS = 7 * 24 * 3600 * 1000;

interface GlobeLibState {
  /** stationUrl (нормализованный) → geonameId города */
  saved: Record<string, number>;
  /** geonameId → timestamp последнего прослушивания */
  week: Record<string, number>;
}

export type { GlobeLibState };

const empty: GlobeLibState = { saved: {}, week: {} };
let state: GlobeLibState = load();
const listeners = new Set<() => void>();

function load(): GlobeLibState {
  try {
    const raw = safeStorage.getItem(KEY);
    if (!raw) return { ...empty };
    const parsed = JSON.parse(raw) as Partial<GlobeLibState>;
    const now = Date.now();
    const week: Record<string, number> = {};
    for (const [id, ts] of Object.entries(parsed.week ?? {})) {
      if (typeof ts === "number" && now - ts < WEEK_MS) week[id] = ts;
    }
    return { saved: isRecord(parsed.saved) ? { ...parsed.saved } : {}, week };
  } catch {
    return { ...empty };
  }
}

const isRecord = (v: unknown): v is Record<string, number> =>
  !!v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((x) => typeof x === "number");

function persist() {
  try {
    safeStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* приватный режим */
  }
  listeners.forEach((f) => f());
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

export const globeLibrary = {
  subscribe,
  getSnapshot: () => state,
  /** Город станции сохранён в каталог. */
  markSaved(url: string, hubId: number) {
    state = { ...state, saved: { ...state.saved, [url]: hubId } };
    persist();
  },
  /** Станция удалена из каталога. */
  markUnsaved(url: string) {
    if (!(url in state.saved)) return;
    const saved = { ...state.saved };
    delete saved[url];
    state = { ...state, saved };
    persist();
  },
  /** Прослушивание города — для «недели». */
  logListen(hubId: number) {
    state = { ...state, week: { ...state.week, [String(hubId)]: Date.now() } };
    persist();
  },
};

const toSet = (rec: Record<string, number>): ReadonlySet<number> => new Set(Object.values(rec));

/** Города, из которых сохранены станции. */
export const savedHubsOf = (s: GlobeLibState): ReadonlySet<number> =>
  toSet(
    Object.fromEntries(
      Object.entries(s.saved).filter(([, v]) => Number.isFinite(v)).map(([k, v]) => [k, v])
    )
  );

/** Города, которые слушали на этой неделе. */
export const weekHubsOf = (s: GlobeLibState): ReadonlySet<number> => {
  const now = Date.now();
  const out = new Set<number>();
  for (const [id, ts] of Object.entries(s.week)) {
    const hubId = Number(id);
    if (Number.isFinite(hubId) && typeof ts === "number" && now - ts < WEEK_MS) out.add(hubId);
  }
  return out;
};
