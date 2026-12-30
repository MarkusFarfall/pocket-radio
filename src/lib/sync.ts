import { useSyncExternalStore } from "react";
import { activeDbName, db, type SyncMeta } from "./db";
import { exportJSON, importJSON, type ImportJSONResult } from "./backup";
import { currentUserId, getAccessToken, supabaseConfig } from "./auth/supabase";
import { provider } from "./auth";
import { CloudError, probeDocs, restJson, type CloudReadiness } from "./cloud";
import { applyDocs, buildAllDocs, buildDoc, metaForDoc, type SyncDoc } from "./syncDocs";
import { docKind, hashDoc } from "./syncKeys";
import { consumePendingSyncKeys, markSyncAll, onSyncSignal } from "./syncBus";
import { connectivity } from "./connectivity";
import { safeStorage } from "./safeStorage";

/**
 * Полная синхронизация аккаунта.
 *
 * Каждая сущность — отдельный документ в `sync_docs`: станция, плейлист (вместе с
 * пользовательской обложкой), прогресс, сохранённый трек, сессия, событие и настройка
 * оформления. Скачанные аудиофайлы не переносятся: они остаются на своём устройстве,
 * облако хранит только метаданные плейлистов.
 *
 * Почему не одним снимком, как раньше: у REST Supabase ограничение на размер запроса,
 * а снимок со статистикой и обложками легко перерастает его. Документы также позволяют
 * передавать удаления и обмениваться только изменениями.
 *
 * Старые функции pushToCloud/pullFromCloud оставлены как ручная резервная копия в
 * таблице user_data: они нужны для совместимости и как запасной путь.
 */

/* ---------------------------------- состояние ---------------------------------- */

export type SyncPhase = "off" | "idle" | "syncing" | "ready" | "error" | "setup";

export interface SyncState {
  active: boolean;
  userId: string | null;
  auto: boolean;
  phase: SyncPhase;
  error: string | null;
  lastSyncAt: number | null;
  readiness: CloudReadiness | null;
  pushed: number;
  pulled: number;
  pending: number;
}

const AUTO_KEY = "pr.sync.auto";
const PULL_KEY = "pr.sync.pull";
const CURSOR_KEY = "pr.sync.cursor";
const AT_KEY = "pr.sync.at";
const LEGACY_KEY = "pr.sync.legacy";
const PAGE = 500;
const PUSH_BYTES = 480_000;
const PUSH_CONCURRENCY = 3;
/** Как часто фоновая сверка тянет изменения, пока окно открыто (мс). */
const PULL_EVERY_MS = 4_000;
/** Минимальная пауза перед сверкой при возврате фокуса окна (мс). */
const FOCUS_PULL_MS = 1_500;
/** Короткий дебаунс локальных правок перед отправкой в облако (мс). */
const SIGNAL_DEBOUNCE_MS = 450;
/** Перекрытие курсора при pull (мс): защищает от пропуска параллельных транзакций PostgreSQL. */
const CURSOR_OVERLAP_MS = 5_000;

interface PullCursor {
  stamp: string;
  key: string;
}

const initialPref = (key: string) => {
  try {
    return safeStorage.getItem(key) !== "0";
  } catch {
    return true;
  }
};

let state: SyncState = {
  active: false,
  userId: null,
  auto: initialPref(AUTO_KEY),
  phase: "off",
  error: null,
  lastSyncAt: null,
  readiness: null,
  pushed: 0,
  pulled: 0,
  pending: 0,
};

const subscribers = new Set<() => void>();
function emit(patch: Partial<SyncState> = {}) {
  state = { ...state, ...patch };
  subscribers.forEach((notify) => notify());
}

export function useSyncState(): SyncState {
  return useSyncExternalStore(
    (notify) => {
      subscribers.add(notify);
      return () => subscribers.delete(notify);
    },
    () => state
  );
}

export const getSyncState = () => state;

function prefOn(key: string) {
  try {
    return safeStorage.getItem(key) !== "0";
  } catch {
    return true;
  }
}

function prefSet(key: string, value: boolean) {
  try {
    safeStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* приватный режим */
  }
}

export const syncAvailable = () => provider.id === "supabase";

export function setAutoSync(value: boolean) {
  prefSet(AUTO_KEY, value);
  emit({ auto: value });
  if (value) void queueCycle("manual");
}

const readCursor = (userId: string): PullCursor | null => {
  try {
    const raw = safeStorage.getItem(`${CURSOR_KEY}:${userId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PullCursor>;
      if (typeof parsed?.stamp === "string" && parsed.stamp) {
        return { stamp: parsed.stamp, key: typeof parsed.key === "string" ? parsed.key : "" };
      }
    }
    const legacy = safeStorage.getItem(`${PULL_KEY}:${userId}`);
    return legacy ? { stamp: legacy, key: "" } : null;
  } catch {
    return null;
  }
};

const saveCursor = (userId: string, cursor: PullCursor) => {
  try {
    safeStorage.setItem(`${CURSOR_KEY}:${userId}`, JSON.stringify(cursor));
    safeStorage.setItem(`${PULL_KEY}:${userId}`, cursor.stamp);
  } catch {
    /* необязательный чекпоинт */
  }
};

const readAt = (userId: string) => {
  try {
    const value = Number(safeStorage.getItem(`${AT_KEY}:${userId}`));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
};

const saveAt = (userId: string, value: number) => {
  try {
    safeStorage.setItem(`${AT_KEY}:${userId}`, String(value));
  } catch {
    /* ignore */
  }
};

const legacyDone = (userId: string) => {
  try {
    return safeStorage.getItem(`${LEGACY_KEY}:${userId}`) === "1";
  } catch {
    return false;
  }
};

const markLegacyDone = (userId: string) => {
  try {
    safeStorage.setItem(`${LEGACY_KEY}:${userId}`, "1");
  } catch {
    /* ignore */
  }
};

/* ---------------------------------- движок ---------------------------------- */

interface Engine {
  userId: string;
  dbName: string;
  stopped: boolean;
  pending: Set<string>;
  cursor: PullCursor | null;
  lastPullCheck: number;
  lastFull: number;
  consecutiveErrors: number;
  timers: number[];
  unsubscribe: () => void;
  cleanups: (() => void)[];
}

let engine: Engine | null = null;
let chain: Promise<void> = Promise.resolve();
let cycleQueued = false;
let deferredTimer: number | null = null;
let lastCycleAt = 0;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isEngineAlive(current: Engine): boolean {
  return !current.stopped && engine === current && activeDbName() === current.dbName && currentUserId() === current.userId;
}

export function startSync(userId: string, force = false): () => void {
  if (!force && !syncAvailable()) return () => undefined;
  const dbName = activeDbName();
  if (engine && engine.userId === userId && engine.dbName === dbName && !engine.stopped) return () => stopSync();
  stopSync();
  const buffered = consumePendingSyncKeys();
  const created: Engine = {
    userId,
    dbName,
    stopped: false,
    pending: new Set(buffered),
    cursor: readCursor(userId),
    lastPullCheck: 0,
    lastFull: 0,
    consecutiveErrors: 0,
    timers: [],
    unsubscribe: () => undefined,
    cleanups: [],
  };
  engine = created;
  emit({
    active: true,
    userId,
    auto: prefOn(AUTO_KEY),
    phase: "idle",
    error: null,
    lastSyncAt: readAt(userId),
    pushed: 0,
    pulled: 0,
    pending: created.pending.size,
  });

  created.unsubscribe = onSyncSignal((keys) => {
    if (created.stopped || engine !== created) return;
    keys.forEach((key) => created.pending.add(key));
    emit({ pending: created.pending.size });
    // В фоновой вкладке плеер каждые 30 с сохраняет статистику — не будим облачный pull+push в фоне,
    // чтобы не конкурировать с аудиопотоком; накопленное уйдёт при pagehide или возврате на вкладку.
    if (document.visibilityState === "visible") void queueCycle("signal");
  });

  const timer = window.setInterval(() => {
    if (!engine || engine.stopped) return;
    if (document.visibilityState !== "visible") return;
    const now = Date.now();
    if (engine.pending.size && prefOn(AUTO_KEY)) void queueCycle("pending");
    else if (now - engine.lastPullCheck > PULL_EVERY_MS && prefOn(AUTO_KEY)) void queueCycle("timer");
  }, 3000);
  created.timers.push(timer);

  const onVisible = () => {
    if (!engine || engine.stopped) return;
    if (document.visibilityState === "visible") {
      void queueCycle("timer");
    } else if (engine.pending.size && prefOn(AUTO_KEY)) {
      // На мобиле при сворачивании PWA/переключении приложения немедленно досылаем накопленные правки.
      void queueCycle("flush");
    }
  };
  // Возврат к окну без смены вкладки (два окна рядом: Vercel и CF) — сразу сверяемся.
  const onFocus = () => {
    if (!engine || engine.stopped) return;
    if (Date.now() - engine.lastPullCheck > FOCUS_PULL_MS) void queueCycle("timer");
  };
  const onPageHide = () => {
    if (!engine || engine.stopped) return;
    if (engine.pending.size && prefOn(AUTO_KEY)) void queueCycle("flush");
  };
  const onPageShow = (event: PageTransitionEvent) => {
    if (!engine || engine.stopped) return;
    if (event.persisted) void queueCycle("timer");
  };
  const onOnline = () => void queueCycle("manual");
  const unsubRoute = connectivity.onRouteChange(() => {
    if (!engine || engine.stopped) return;
    if (prefOn(AUTO_KEY)) void queueCycle("timer");
  });
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onFocus);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("online", onOnline);
  created.cleanups.push(() => document.removeEventListener("visibilitychange", onVisible));
  created.cleanups.push(() => window.removeEventListener("focus", onFocus));
  created.cleanups.push(() => window.removeEventListener("pagehide", onPageHide));
  created.cleanups.push(() => window.removeEventListener("pageshow", onPageShow));
  created.cleanups.push(() => window.removeEventListener("online", onOnline));
  created.cleanups.push(unsubRoute);

  void queueCycle("start");
  return () => stopSync();
}

export function stopSync() {
  if (!engine) return;
  engine.stopped = true;
  engine.timers.forEach((timer) => window.clearInterval(timer));
  engine.cleanups.forEach((cleanup) => cleanup());
  engine.unsubscribe();
  engine = null;
  // Старая цепочка могла остаться «занятой»: иначе первый цикл нового входа не запустится.
  chain = Promise.resolve();
  cycleQueued = false;
  lastCycleAt = 0;
  if (deferredTimer !== null) {
    window.clearTimeout(deferredTimer);
    deferredTimer = null;
  }
  emit({ active: false, userId: null, phase: "off", pending: 0 });
}

function queueCycle(reason: CycleReason): Promise<void> {
  const owner = engine;
  if (!owner || owner.stopped) return Promise.resolve();
  if (cycleQueued && reason !== "manual" && reason !== "flush") return chain;
  const minGap = reason === "signal" ? SIGNAL_DEBOUNCE_MS : 1000;
  if (reason !== "manual" && reason !== "start" && reason !== "flush" && deferredTimer === null && Date.now() - lastCycleAt < minGap) {
    deferredTimer = window.setTimeout(() => {
      deferredTimer = null;
      void queueCycle(reason);
    }, minGap);
    return chain;
  }
  if (deferredTimer !== null) {
    window.clearTimeout(deferredTimer);
    deferredTimer = null;
  }
  lastCycleAt = Date.now();
  cycleQueued = true;
  chain = chain
    .then(() => runCycle(reason))
    .catch(() => undefined)
    .finally(() => {
      if (engine !== owner) return;
      cycleQueued = false;
      // Если во время цикла пришли новые локальные правки на видимой вкладке — планируем быстрый допуш.
      if (
        !owner.stopped &&
        owner.pending.size &&
        prefOn(AUTO_KEY) &&
        deferredTimer === null &&
        connectivity.isOnline() &&
        (typeof document === "undefined" || document.visibilityState === "visible")
      ) {
        const delay = owner.consecutiveErrors
          ? Math.min(60_000, SIGNAL_DEBOUNCE_MS * 2 ** Math.min(7, owner.consecutiveErrors))
          : SIGNAL_DEBOUNCE_MS;
        deferredTimer = window.setTimeout(() => {
          deferredTimer = null;
          void queueCycle("pending");
        }, delay);
      }
    });
  return chain;
}

type CycleReason = "start" | "signal" | "pending" | "timer" | "manual" | "flush";

async function runCycle(reason: CycleReason) {
  const current = engine;
  if (!current || current.stopped) return;
  if (!currentUserId() || currentUserId() !== current.userId) {
    stopSync();
    return;
  }
  if (activeDbName() !== current.dbName) {
    // Пользователь переключил профиль — двигатель перезапустит App.
    stopSync();
    return;
  }
  const manual = reason === "manual";
  const isStart = reason === "start";
  const isFlush = reason === "flush";
  const auto = prefOn(AUTO_KEY);
  if (!auto && !manual && !isStart) return;
  if (state.readiness?.docs === false && !manual) return;

  if (reason !== "timer" && !isFlush) emit({ phase: "syncing", error: null });
  try {
    // При уходе в фон / закрытии вкладки (flush) не тратим время на pull — сразу досылаем pending с keepalive.
    const pullDue = !isFlush && (manual || isStart || reason === "timer" || Date.now() - current.lastPullCheck > PULL_EVERY_MS);
    const hadCursorBefore = !!current.cursor;
    const pulled = pullDue ? await pullDocs(current, manual || isStart) : 0;
    if (!isEngineAlive(current)) return;
    if (pullDue && !state.readiness?.docs) emit({ readiness: { docs: true } });

    // Однократный перенос из user_data делаем только если sync_docs реально пуст.
    if (!isFlush && isEngineAlive(current) && !legacyDone(current.userId)) {
      if (hadCursorBefore || current.cursor) markLegacyDone(current.userId);
      else await migrateLegacy(current);
    }

    // При повторном открытии вкладки (cursor уже есть) не гоняем тяжёлый fullScan:
    // хватает инкрементального pull + пуша только по pending.
    const fullScan =
      !isFlush &&
      (manual ||
        !hadCursorBefore ||
        current.pending.has("*") ||
        (current.lastFull > 0 && Date.now() - current.lastFull > 10 * 60_000));
    if (isEngineAlive(current) && (fullScan || current.pending.size)) {
      await pushDocs(current, fullScan, isFlush);
      if (fullScan) current.lastFull = Date.now();
    }
    if (isEngineAlive(current)) {
      current.consecutiveErrors = 0;
      const at = Date.now();
      saveAt(current.userId, at);
      emit({ phase: "ready", lastSyncAt: at, pushed: 0, pending: current.pending.size, pulled });
    }
  } catch (error) {
    if (!isEngineAlive(current)) return;
    current.consecutiveErrors = Math.min(10, current.consecutiveErrors + 1);
    if (error instanceof CloudError && error.code === "table") {
      emit({
        phase: "setup",
        readiness: { docs: false },
        error: "В проекте Supabase ещё нет таблицы sync_docs. Один раз выполните supabase/schema.sql в SQL Editor.",
      });
      return;
    }
    if (error instanceof CloudError && error.code === "network") {
      emit({ phase: "idle", error: error.message });
      return;
    }
    const message = error instanceof Error ? error.message : "Синхронизация не удалась";
    if (error instanceof CloudError && error.code === "auth") {
      emit({ phase: "error", error: message });
      stopSync();
      return;
    }
    emit({ phase: "error", error: message });
  }
}

/** Однократный перенос старого облачного снимка из user_data. */
async function migrateLegacy(current: Engine) {
  if (legacyDone(current.userId)) return;
  try {
    const rows = await restJson<Array<{ data?: unknown }>>("/user_data?select=data&limit=1");
    if (!isEngineAlive(current)) return;
    const data = rows?.[0]?.data;
    if (data && typeof data === "object") {
      await importJSON(JSON.stringify(data), { updateExisting: true });
      markSyncAll();
    }
    markLegacyDone(current.userId);
  } catch (error) {
    if (error instanceof CloudError && error.code === "table") return;
    // user_data может отсутствовать в новом проекте — это не ошибка полной синхронизации.
  }
}

/* ----------------------------------- pull ----------------------------------- */

const pgQuote = (value: string) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

function cursorIsNewer(next: PullCursor, prev: PullCursor | null): boolean {
  if (!prev) return true;
  if (next.stamp !== prev.stamp) return next.stamp > prev.stamp;
  return next.key > prev.key;
}

function lookbackStamp(stamp: string): string | null {
  const ms = Date.parse(stamp);
  if (!Number.isFinite(ms) || ms <= CURSOR_OVERLAP_MS) return null;
  return new Date(ms - CURSOR_OVERLAP_MS).toISOString();
}

async function pullDocs(current: Engine, initial: boolean): Promise<number> {
  current.lastPullCheck = Date.now();
  const initialPull = initial && !current.cursor;
  let applied = 0;
  let offset = 0;
  let pages = 0;
  // Начинаем первую страницу с небольшим откатом (5 с), чтобы не пропустить параллельные транзакции
  // PostgreSQL (now() = время старта транзакции, а не коммита). Дубли идемпотентно отсечёт meta.hash.
  const overlap = current.cursor?.stamp ? lookbackStamp(current.cursor.stamp) : null;
  let cursor: PullCursor | null = overlap ? { stamp: overlap, key: "" } : current.cursor ? { ...current.cursor } : null;

  while (isEngineAlive(current) && pages < 40) {
    pages++;
    let filter = "";
    let pageOffset = offset;
    if (cursor?.stamp) {
      if (cursor.key) {
        const orExpr = `(updated_at.gt.${pgQuote(cursor.stamp)},and(updated_at.eq.${pgQuote(cursor.stamp)},key.gt.${pgQuote(cursor.key)}))`;
        filter = `&or=${encodeURIComponent(orExpr)}`;
        pageOffset = 0;
      } else {
        filter = `&updated_at=gte.${encodeURIComponent(cursor.stamp)}`;
      }
    }
    const path = `/sync_docs?select=key,data,deleted,updated_at&order=updated_at.asc,key.asc&limit=${PAGE}&offset=${pageOffset}${filter}`;
    const rows = await restJson<SyncDoc[]>(path);
    if (!isEngineAlive(current)) return applied;
    if (!Array.isArray(rows) || !rows.length) break;

    const prepared = await selectDocsToApply(rows, initialPull, current.pending);
    if (!isEngineAlive(current)) return applied;
    if (prepared.docs.length) {
      const outcome = await applyDocs(prepared.docs);
      if (!isEngineAlive(current)) return applied;
      applied += outcome.keys.length;
      await saveAppliedMeta(outcome.keys, prepared.docs, prepared.at);
      emit({ pulled: state.pulled + outcome.keys.length });
    }
    // Пропущенные документы тоже подтверждаем в журнале, чтобы не сверять их повторно.
    if (prepared.skipped.length && isEngineAlive(current)) await rememberRemote(prepared.skipped, prepared.at);

    const last = rows[rows.length - 1];
    if (last?.updated_at) {
      const nextCursor: PullCursor = { stamp: last.updated_at, key: last.key ?? "" };
      const unchanged = cursor !== null && cursor.stamp === nextCursor.stamp && cursor.key === nextCursor.key;
      cursor = nextCursor;
      if (cursorIsNewer(nextCursor, current.cursor)) {
        current.cursor = nextCursor;
        saveCursor(current.userId, nextCursor);
      }
      if (unchanged) break;
    } else {
      offset += rows.length;
    }
    if (rows.length < PAGE) break;
    await sleep(0);
  }

  return applied;
}

interface PreparedDocs {
  docs: SyncDoc[];
  skipped: SyncDoc[];
  at: number;
}

interface LocalSnapshotEntry {
  hash: string;
  deleted: boolean;
  updatedAt: number;
}

function recordUpdatedAt(data: unknown): number {
  return data && typeof data === "object" && typeof (data as { updatedAt?: unknown }).updatedAt === "number"
    ? (data as { updatedAt: number }).updatedAt
    : 0;
}

/**
 * Оставляет только те документы, которые действительно нужно применить.
 * Локально изменённый документ (его отпечаток не совпадает с журналом или он в очереди pending)
 * не затирается облаком — он уйдёт наверх следующим шагом.
 */
async function selectDocsToApply(rows: SyncDoc[], initialPull: boolean, dirtyKeys: ReadonlySet<string>): Promise<PreparedDocs> {
  const keys = rows.map((row) => row.key);
  const metas = await db.syncMeta.bulkGet(keys);
  const docs: SyncDoc[] = [];
  const skipped: SyncDoc[] = [];
  let local: Map<string, LocalSnapshotEntry> | null = null;
  const singleLocal = new Map<string, LocalSnapshotEntry | null>();
  const useSingleLookup = rows.length <= 15;
  let at = 0;

  const getLocalEntry = async (key: string): Promise<LocalSnapshotEntry | undefined> => {
    if (useSingleLookup) {
      if (!singleLocal.has(key)) {
        const item = await buildDoc(key);
        singleLocal.set(
          key,
          item
            ? {
                hash: item.deleted ? "" : hashDoc(item.data),
                deleted: !!item.deleted,
                updatedAt: recordUpdatedAt(item.data),
              }
            : null
        );
      }
      return singleLocal.get(key) ?? undefined;
    }
    if (!local) {
      const all = await buildAllDocs();
      local = new Map(
        [...all.values()].map((item) => [
          item.key,
          {
            hash: item.deleted ? "" : hashDoc(item.data),
            deleted: !!item.deleted,
            updatedAt: recordUpdatedAt(item.data),
          },
        ])
      );
    }
    return local.get(key);
  };

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const kind = docKind(row.key);
    if (!kind) continue;
    const meta = metas[index];
    const remoteHash = row.deleted ? "" : hashDoc(row.data);
    const stamp = row.updated_at ? Date.parse(row.updated_at) : 0;
    if (Number.isFinite(stamp)) at = Math.max(at, stamp);

    if (meta && meta.hash === remoteHash && (meta.deleted === 1) === !!row.deleted) {
      // Уже совпадает с журналом — ничего не пишем повторно.
      continue;
    }
    // Явное неотправленное локальное изменение этого ключа важнее входящей копии.
    // НЕ кладём в skipped (rememberRemote), чтобы не затирать syncMeta облачным хэшем!
    if (dirtyKeys.has(row.key)) {
      continue;
    }
    if (row.deleted && !meta && !initialPull) {
      // Надгробие для незнакомого ключа: проверим, есть ли что удалять локально.
      const existing = await getLocalEntry(row.key);
      if (!existing) {
        skipped.push(row);
        continue;
      }
    }
    if (meta && meta.deleted === 1) {
      // Если запись была удалена ранее, но уже пересоздана локально — не стираем её старым облаком.
      const current = await getLocalEntry(row.key);
      if (current && !current.deleted) {
        continue;
      }
      if (row.deleted) {
        continue;
      }
      docs.push(row);
      continue;
    }
    if (!meta) {
      // Первое подключение устройства: облако применяется как есть, но не удаляет
      // несуществующие записи и не затирает более свежие локальные станции/плейлисты.
      if (row.deleted) {
        const existing = await getLocalEntry(row.key);
        if (!existing) {
          skipped.push(row);
          continue;
        }
      } else if (kind === "station" || kind === "playlist") {
        const current = await getLocalEntry(row.key);
        const remoteUpdatedAt = recordUpdatedAt(row.data);
        if (current && !current.deleted && current.updatedAt > 0 && remoteUpdatedAt > 0 && current.updatedAt > remoteUpdatedAt) {
          continue;
        }
      }
      docs.push(row);
      continue;
    }
    const current = await getLocalEntry(row.key);
    if ((!current && !row.deleted) || (current && current.hash !== meta.hash)) {
      // Есть неотправленное локальное удаление или изменение — оно важнее облачной копии.
      continue;
    }
    docs.push(row);
  }

  return { docs, skipped, at: at || Date.now() };
}

async function saveAppliedMeta(keys: string[], applied: SyncDoc[], at: number) {
  const incoming = new Map(applied.map((doc) => [doc.key, doc]));
  const metas: SyncMeta[] = [];
  for (const key of new Set(keys)) {
    const doc = incoming.get(key);
    if (doc) metas.push(metaForDoc(doc, at));
  }
  // После применения локальная запись могла нормализоваться — тогда полная сверка
  // досчитает отпечаток и при необходимости отправит её ещё раз.
  if (metas.length) await db.syncMeta.bulkPut(metas);
}

async function rememberRemote(rows: SyncDoc[], at: number) {
  const metas = rows.map((row) => metaForDoc(row, at));
  if (metas.length) await db.syncMeta.bulkPut(metas);
}

/* ----------------------------------- push ----------------------------------- */

async function pushDocs(current: Engine, full: boolean, keepalive = false): Promise<void> {
  const pending = [...current.pending];
  current.pending.clear();
  emit({ pending: 0 });
  try {
    const needFull = full || pending.includes("*") || pending.length === 0;
    let local: Map<string, { data: unknown | null; deleted?: boolean }> | null = null;
    const metaMap = new Map<string, SyncMeta>();

    const docs: SyncDoc[] = [];
    const keysToCheck = new Set<string>(pending.filter((key) => key !== "*"));

    if (needFull) {
      const [allDocs, allMetas] = await Promise.all([buildAllDocs(), db.syncMeta.toArray()]);
      local = new Map([...allDocs.values()].map((doc) => [doc.key, { data: doc.data, deleted: doc.deleted }]));
      for (const meta of allMetas) {
        metaMap.set(meta.key, meta);
        if (!local.has(meta.key) && meta.deleted !== 1) keysToCheck.add(meta.key);
      }
      for (const key of local.keys()) keysToCheck.add(key);
    } else if (keysToCheck.size) {
      const keyArr = [...keysToCheck];
      const fetched = await db.syncMeta.bulkGet(keyArr);
      for (let i = 0; i < keyArr.length; i++) {
        const m = fetched[i];
        if (m) metaMap.set(m.key, m);
      }
    }

    for (const key of keysToCheck) {
      const built = needFull
        ? local!.has(key)
          ? { key, ...local!.get(key)! }
          : null
        : await buildDoc(key);
      if (!built) {
        // Запись исчезла — это удаление (если уже помечена удалённой в meta, пропускаем).
        const existingMeta = metaMap.get(key);
        if (existingMeta?.deleted === 1) continue;
        docs.push({ key, data: null, deleted: true });
        continue;
      }
      const meta = metaMap.get(built.key) ?? (built.key !== key ? await db.syncMeta.get(built.key) : undefined);
      const hash = built.data === null && built.deleted ? "" : hashDoc(built.data);
      if (meta && meta.hash === hash && (meta.deleted === 1) === !!built.deleted) continue;
      docs.push({ key: built.key, data: built.data, deleted: built.deleted });
    }

    if (!docs.length) return;
    await pushChunks(current, docs, keepalive);
  } catch (error) {
    // Не теряем очередь: при следующем цикле эти ключи уйдут повторно.
    if (full && pending.length === 0) current.pending.add("*");
    pending.forEach((key) => current.pending.add(key));
    emit({ pending: current.pending.size });
    throw error;
  }
}

async function pushChunks(current: Engine, docs: SyncDoc[], keepalive = false) {
  const chunks: SyncDoc[][] = [];
  let size = 2;
  let bucket: SyncDoc[] = [];
  const limit = keepalive ? 50_000 : PUSH_BYTES;
  for (const doc of docs) {
    const docSize = JSON.stringify(doc).length + 80;
    if (bucket.length && size + docSize > limit) {
      chunks.push(bucket);
      bucket = [];
      size = 2;
    }
    bucket.push(doc);
    size += docSize;
  }
  if (bucket.length) chunks.push(bucket);

  for (let i = 0; i < chunks.length; i += PUSH_CONCURRENCY) {
    if (!isEngineAlive(current)) return;
    await Promise.all(chunks.slice(i, i + PUSH_CONCURRENCY).map((chunk) => pushChunk(current, chunk, keepalive)));
  }
}

async function pushChunk(current: Engine, docs: SyncDoc[], keepalive = false): Promise<void> {
  if (!docs.length || !isEngineAlive(current)) return;
  const body = docs.map((doc) => ({
    user_id: current.userId,
    key: doc.key,
    data: doc.deleted ? null : doc.data,
    deleted: !!doc.deleted,
  }));
  try {
    const written = await restJson<Array<{ key: string; updated_at?: string }>>(
      "/sync_docs?on_conflict=user_id,key&select=key,updated_at",
      { method: "POST", body, headers: { Prefer: "resolution=merge-duplicates,return=representation" }, keepalive }
    );
    if (!isEngineAlive(current)) return;
    const stamps = new Map((written ?? []).map((row) => [row.key, row.updated_at ? Date.parse(row.updated_at) : Date.now()]));
    const metas: SyncMeta[] = docs.map((doc) => ({
      key: doc.key,
      hash: doc.deleted ? "" : hashDoc(doc.data),
      deleted: doc.deleted ? 1 : 0,
      at: stamps.get(doc.key) ?? Date.now(),
    }));
    await db.syncMeta.bulkPut(metas);
    emit({ pushed: state.pushed + docs.length });
  } catch (error) {
    if (error instanceof CloudError && error.code === "table") {
      emit({ phase: "setup", readiness: { docs: false } });
      return;
    }
    throw error;
  }
}

/** Ручной запуск полной синхронизации из настроек. */
export async function syncNow(): Promise<void> {
  if (!engine) {
    const userId = currentUserId();
    if (!userId || !syncAvailable()) throw new Error("Войдите в облачный аккаунт");
    startSync(userId);
  }
  await queueCycle("manual");
}

export async function checkCloudReadiness(): Promise<CloudReadiness> {
  if (!currentUserId()) throw new Error("Войдите в облачный аккаунт");
  const docs = await probeDocs().catch((error) => {
    if (error instanceof CloudError) return false;
    throw error;
  });
  emit({ readiness: { docs } });
  return { docs };
}

/* ------------------------- старая резервная копия (user_data) ------------------------- */

/**
 * Обмен вручную сохраняет один снимок профиля в public.user_data.
 * Загрузка сливает добавленные/обновлённые записи, сессии и события.
 * Оставлено как резервный путь и для совместимости с прежними версиями.
 */
const LAST_KEY = "pr.lastSync";
const REST_TIMEOUT = 15000;

export const lastSyncAt = (userId: string | null): number | null => {
  if (!userId) return null;
  try {
    const value = Number(safeStorage.getItem(`${LAST_KEY}:${userId}`));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
};

function saveSyncAt(userId: string, ts: number) {
  try {
    safeStorage.setItem(`${LAST_KEY}:${userId}`, String(ts));
  } catch {
    // Облачный обмен уже выполнен; без локального checkpoint следующая отправка потребует загрузки.
  }
}

interface CloudSnapshot {
  data: unknown;
  updated_at: string;
}

class CloudResponseError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function rest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getAccessToken();
  if (!token) throw new Error("Сессия истекла. Войдите снова");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), REST_TIMEOUT);
  try {
    const res = await fetch(`${supabaseConfig.url}/rest/v1${path}`, {
      ...init,
      signal: ctl.signal,
      headers: { apikey: supabaseConfig.key, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
    if (!res.ok) {
      const text = await res.text();
      throw new CloudResponseError(res.status === 404 ? "Таблица user_data не найдена — выполните supabase/schema.sql" : text || `Ошибка облака (${res.status})`, res.status);
    }
    const text = await res.text();
    try {
      return (text ? JSON.parse(text) : null) as T;
    } catch {
      throw new CloudResponseError("Облако вернуло некорректные данные", res.status);
    }
  } catch (e) {
    if (e instanceof CloudResponseError) throw e;
    if ((e as Error)?.name === "AbortError") throw new Error("Облачный запрос превысил лимит времени. Попробуйте ещё раз");
    throw new Error("Нет соединения с облаком");
  } finally {
    clearTimeout(timer);
    ctl.abort();
  }
}

async function getCloudSnapshot(): Promise<CloudSnapshot | null> {
  const rows = await rest<CloudSnapshot[]>("/user_data?select=data,updated_at&limit=1");
  return rows?.[0] ?? null;
}

export async function pushToCloud(): Promise<void> {
  const userId = currentUserId();
  if (!userId) throw new Error("Войдите в облачный аккаунт");
  const remote = await getCloudSnapshot();
  const previousSync = lastSyncAt(userId);
  if (remote) {
    const remoteAt = Date.parse(remote.updated_at);
    if (!previousSync) throw new Error("В облаке уже есть копия. Сначала загрузите её на устройство, чтобы не потерять данные");
    if (!Number.isFinite(remoteAt) || remoteAt > previousSync) {
      throw new Error("В облаке появилась более новая копия. Сначала нажмите «Из облака», объедините данные и повторите отправку");
    }
  }

  const data = JSON.parse(await exportJSON(true));
  const updatedAtMs = Math.max(Date.now(), (previousSync ?? 0) + 1, (remote ? Date.parse(remote.updated_at) : 0) + 1);
  const updatedAt = new Date(updatedAtMs).toISOString();
  const body = JSON.stringify({ user_id: userId, data, updated_at: updatedAt });
  const path = remote
    ? `/user_data?user_id=eq.${encodeURIComponent(userId)}&updated_at=eq.${encodeURIComponent(remote.updated_at)}`
    : "/user_data";
  let written: unknown;
  try {
    // Compare-and-swap prevents a second device's upload from being overwritten between our read and write.
    written = await rest<unknown[]>(path, {
      method: remote ? "PATCH" : "POST",
      headers: { Prefer: "return=representation" },
      body,
    });
  } catch (error) {
    if (error instanceof CloudResponseError && error.status === 409) {
      throw new Error("Облачная копия изменилась во время отправки. Сначала загрузите её на устройство и повторите попытку");
    }
    throw error;
  }
  if (!Array.isArray(written) || written.length !== 1) {
    throw new Error("Облачная копия изменилась во время отправки. Сначала загрузите её на устройство и повторите попытку");
  }
  saveSyncAt(userId, Date.parse(updatedAt));
}

export async function pullFromCloud(): Promise<ImportJSONResult | null> {
  const userId = currentUserId();
  if (!userId) throw new Error("Войдите в облачный аккаунт");
  const snapshot = await getCloudSnapshot();
  if (!snapshot) return null;
  const result = await importJSON(JSON.stringify(snapshot.data), { updateExisting: true });
  markSyncAll();
  const remoteAt = Date.parse(snapshot.updated_at);
  saveSyncAt(userId, Number.isFinite(remoteAt) ? remoteAt : Date.now());
  return result;
}
