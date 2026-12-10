import { useSyncExternalStore } from "react";

/**
 * «Встроенный плеер» открыт (модалка релиза во «Треках»): пока он активен,
 * мини-остров прячется — звук живёт прямо в модалке, без дублирующего плеера.
 */
let active = false;
const subs = new Set<() => void>();

export function setInlinePlayer(value: boolean) {
  if (value === active) return;
  active = value;
  subs.forEach((fn) => fn());
}

export function useInlinePlayer(): boolean {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },
    () => active
  );
}
