import { useSyncExternalStore } from "react";

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastItem {
  id: number;
  msg: string;
  kind: "info" | "ok" | "error";
  action?: ToastAction;
  key?: string;
}

let items: ToastItem[] = [];
let n = 0;
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function dismissToast(id: number) {
  const tm = timers.get(id);
  if (tm) {
    clearTimeout(tm);
    timers.delete(id);
  }
  const next = items.filter((t) => t.id !== id);
  if (next.length === items.length) return;
  items = next;
  emit();
}

/** Всплывающее уведомление. С action показывается дольше и содержит кнопку («Отменить», «Вернуть»). */
export function toast(msg: string, kind: ToastItem["kind"] = "info", action?: ToastAction, key?: string) {
  if (key) {
    for (const prev of items) {
      if (prev.key === key) {
        const tm = timers.get(prev.id);
        if (tm) {
          clearTimeout(tm);
          timers.delete(prev.id);
        }
      }
    }
    items = items.filter((t) => t.key !== key);
  }
  const id = ++n;
  items = [...items, { id, msg, kind, action, key }].slice(-3);
  emit();
  timers.set(
    id,
    setTimeout(() => dismissToast(id), action ? 7000 : 4200)
  );
}

export function useToasts(): ToastItem[] {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => items
  );
}
