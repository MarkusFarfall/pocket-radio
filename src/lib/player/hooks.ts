import { useCallback, useRef, useSyncExternalStore } from "react";
import type { PlayerDelay, PlayerState, TimeState } from "./types";

export interface PlayerStoreHandle {
  subscribe: (fn: () => void) => () => void;
  getState: () => PlayerState;
  subscribeTime: (fn: () => void) => () => void;
  getTime: () => TimeState;
  subscribeDelay: (fn: () => void) => () => void;
  getDelay: () => PlayerDelay | null;
}

/** Быстрое поверхностное сравнение без лишнего выделения массива Object.keys(b). */
export function shallowEqual<T extends Record<string, unknown>>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  let countA = 0;
  for (const k in a) {
    if (!Object.prototype.hasOwnProperty.call(a, k)) continue;
    countA++;
    if (!Object.prototype.hasOwnProperty.call(b, k) || !Object.is(a[k], b[k])) return false;
  }
  let countB = 0;
  for (const k in b) {
    if (Object.prototype.hasOwnProperty.call(b, k)) countB++;
  }
  return countA === countB;
}

/** Создаёт React-хуки подписок на состояние, позицию и буфер «Машины времени» без циклического импорта. */
export function createPlayerHooks(store: PlayerStoreHandle) {
  function usePlayerSelector<T>(
    selector: (state: PlayerState) => T,
    isEqual: (a: T, b: T) => boolean = Object.is
  ): T {
    const selectorRef = useRef(selector);
    const isEqualRef = useRef(isEqual);
    selectorRef.current = selector;
    isEqualRef.current = isEqual;
    const cacheRef = useRef<{ has: boolean; state?: PlayerState; value?: T }>({ has: false });
    const getSnapshot = useCallback(() => {
      const state = store.getState();
      if (cacheRef.current.has && cacheRef.current.state === state) {
        return cacheRef.current.value as T;
      }
      const next = selectorRef.current(state);
      if (cacheRef.current.has && isEqualRef.current(cacheRef.current.value as T, next)) {
        cacheRef.current.state = state;
        return cacheRef.current.value as T;
      }
      cacheRef.current = { has: true, state, value: next };
      return next;
    }, []);
    return useSyncExternalStore(store.subscribe, getSnapshot);
  }

  function usePlayer(): PlayerState {
    return useSyncExternalStore(store.subscribe, store.getState);
  }

  function usePlayerTime(): TimeState {
    return useSyncExternalStore(store.subscribeTime, store.getTime);
  }

  /** Буфер «Машины времени» — отдельная подписка, чтобы тик ~1 раз/с не ре-рендерил весь App. */
  function usePlayerDelay(): PlayerDelay | null {
    return useSyncExternalStore(store.subscribeDelay, store.getDelay);
  }

  return { usePlayerSelector, usePlayer, usePlayerTime, usePlayerDelay };
}
