import { useSyncExternalStore } from "react";

/**
 * Централизованный координатор моушн-удаления карточек и строк.
 * Позволяет проиграть многофазную анимацию распада/схлопывания ДО фактического
 * удаления записи из IndexedDB / Cache API, чтобы элементы не исчезали мгновенно.
 */

interface ExitingEntry {
  delayMs: number;
}

const exiting = new Map<string, ExitingEntry>();
const subs = new Set<() => void>();

function emit() {
  subs.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export const stationDeleteKey = (id: string) => `station:${id}`;
export const playlistDeleteKey = (id: string) => `playlist:${id}`;
export const playlistItemDeleteKey = (plId: string, itemId: string) => `pl-item:${plId}:${itemId}`;
export const savedTrackDeleteKey = (id: number | string) => `track:${id}`;
export const offlineTrackDeleteKey = (stationId: string) => `offline:${stationId}`;

export function isMotionReduced(): boolean {
  if (typeof document === "undefined") return true;
  const attr = document.documentElement.dataset.motion;
  if (attr === "off") return true;
  if (attr === "on") return false;
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Подписка конкретного элемента на своё состояние удаления.
 * Возвращает примитивное число (`-1` = не удаляется, `>= 0` = задержка старта в мс),
 * благодаря чему `useSyncExternalStore` перерисовывает ТОЛЬКО удаляемые элементы,
 * не трогая сотни соседних карточек в каталоге или плейлисте.
 */
export function useDeleteMotion(key: string): { deleting: boolean; delayMs: number } {
  const delayMs = useSyncExternalStore(
    subscribe,
    () => exiting.get(key)?.delayMs ?? -1,
    () => -1
  );
  return { deleting: delayMs >= 0, delayMs: Math.max(0, delayMs) };
}

export interface AnimateDeleteOptions {
  /** Каскадная задержка между элементами при групповом удалении (мс) */
  staggerMs?: number;
  /** Длительность основной фазы анимации (мс) */
  durationMs?: number;
}

/**
 * Запускает моушн-анимацию удаления для одного или нескольких ключей,
 * дожидается её завершения и затем вызывает `commit()`.
 */
export async function animateDelete(
  keys: string | string[],
  commit: () => void | Promise<void>,
  opts: AnimateDeleteOptions = {}
): Promise<void> {
  const list = (Array.isArray(keys) ? keys : [keys]).filter(Boolean);
  if (!list.length || isMotionReduced()) {
    await commit();
    return;
  }

  // Защита от повторного клика по уже удаляемому элементу
  const fresh = list.filter((k) => !exiting.has(k));
  if (!fresh.length) return;

  const stagger = opts.staggerMs ?? 42;
  const duration = opts.durationMs ?? 500;
  let maxDelay = 0;

  fresh.forEach((k, idx) => {
    const delayMs = Math.min(240, idx * stagger);
    if (delayMs > maxDelay) maxDelay = delayMs;
    exiting.set(k, { delayMs });
  });
  emit();

  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, duration + maxDelay);
  });

  try {
    await commit();
  } finally {
    // Даём один кадр на фиксацию React-дерева после удаления из Dexie, затем чистим реестр
    requestAnimationFrame(() => {
      let changed = false;
      for (const k of fresh) {
        if (exiting.delete(k)) changed = true;
      }
      if (changed) emit();
    });
  }
}
