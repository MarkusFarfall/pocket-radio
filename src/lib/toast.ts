import { createElement } from "react";
import { toast as sonnerToast } from "sonner";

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

let seq = 0;

export function dismissToast(id?: number | string) {
  sonnerToast.dismiss(id);
}

/** Всплывающее уведомление на базе Sonner. С action показывается дольше и содержит кнопку («Отменить», «Вернуть»). */
export function toast(msg: string, kind: ToastItem["kind"] = "info", action?: ToastAction, key?: string) {
  const toastId = key ?? `pr-toast-${++seq}`;
  const opts = {
    id: toastId,
    duration: action ? 7000 : 4200,
    action: action
      ? createElement(
          "button",
          {
            type: "button",
            "aria-label": `${action.label}: ${msg}`,
            className:
              "ml-auto shrink-0 rounded-lg bg-accent/15 px-2.5 py-1.5 text-xs font-bold text-accent transition hover:bg-accent/25",
            onClick: () => {
              action.run();
              sonnerToast.dismiss(toastId);
            },
          },
          action.label
        )
      : undefined,
  };
  if (kind === "ok") {
    sonnerToast.success(msg, opts);
  } else if (kind === "error") {
    sonnerToast.error(msg, opts);
  } else {
    sonnerToast(msg, opts);
  }
}

/** Оставлено для обратной совместимости: Sonner управляет очередью сам. */
export function useToasts(): ToastItem[] {
  return [];
}
