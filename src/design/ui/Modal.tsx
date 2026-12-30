import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Toaster } from "sonner";
import { cn } from "../../utils/cn";
import { useOverlayStep } from "../../lib/appHistory";
import { useResolvedTheme } from "../theme";
import { INTERACTIVE_SELECTOR, useOverlayFocus, useOverlayLock } from "./overlayKernel";
import { dismissToast, toast, useToasts, type ToastAction, type ToastItem } from "../../lib/toast";

export { dismissToast, toast, useToasts, type ToastAction, type ToastItem };



/* --------------------------------- Modal ---------------------------------
   Десктоп — окно по центру. Телефон — шторка снизу (mobile="sheet") с жестом «потяни вниз»
   или отдельная полноэкранная страница (mobile="page").
   Привязка к системной кнопке «назад» (pushStep/dropStep) и смене вкладки. */
export function Modal({
  open,
  onClose,
  title,
  eyebrow,
  children,
  footer,
  size = "md",
  mobile = "sheet",
  bodyClassName,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  eyebrow?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl" | "full";
  mobile?: "sheet" | "page";
  bodyClassName?: string;
}) {
  const [present, setPresent] = useState(open);
  const [closing, setClosing] = useState(false);
  const [dy, setDy] = useState(0);
  const drag = useRef<{ startY: number; pointerId: number; captured: boolean } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Доступность диалога (аудит №30/10): доступное имя + ловушка фокуса + изоляция фона — ядро
  const titleId = useId();
  useOverlayLock(present);
  useOverlayFocus(panelRef, present);

  if (open && !present) setPresent(true);
  if (open && closing) setClosing(false);

  useEffect(() => {
    let t = 0;
    if (open) {
      setPresent(true);
      setClosing(false);
      setDy(0);
    } else if (present) {
      setClosing(true);
      t = window.setTimeout(() => setPresent(false), 200);
    }
    return () => clearTimeout(t);
  }, [open, present]);

  useOverlayStep(open, () => closeRef.current(), { closeOnTab: true });

  useEffect(() => {
    if (!present) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const dialogs = document.querySelectorAll('[role="dialog"]:not([data-closing="true"])');
      const topDialog = dialogs[dialogs.length - 1];
      if (!topDialog || topDialog === panelRef.current) {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [present]);

  if (!present) return null;

  const sizes = { sm: "md:max-w-md", md: "md:max-w-xl", lg: "md:max-w-3xl", xl: "md:max-w-5xl", full: "md:max-w-6xl md:h-[88dvh]" } as const;

  const onDown = (e: React.PointerEvent<HTMLElement>) => {
    if (window.innerWidth >= 768 || mobile === "page") return;
    if ((e.target as HTMLElement | null)?.closest(INTERACTIVE_SELECTOR)) return;
    drag.current = { startY: e.clientY, pointerId: e.pointerId, captured: false };
  };

  const onMove = (e: React.PointerEvent<HTMLElement>) => {
    const cur = drag.current;
    if (!cur || cur.pointerId !== e.pointerId) return;
    const delta = e.clientY - cur.startY;
    if (!cur.captured) {
      if (delta <= 8) return;
      cur.captured = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
    setDy(Math.max(0, delta));
  };

  const onUp = (e: React.PointerEvent<HTMLElement>) => {
    const cur = drag.current;
    if (!cur || cur.pointerId !== e.pointerId) return;
    drag.current = null;
    if (cur.captured) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      if (dy > 110) onClose();
      else setDy(0);
    } else {
      setDy(0);
    }
  };

  return createPortal(
    <div className={cn("fixed inset-0 z-[80] flex items-end justify-center md:items-center md:p-6", (!open || closing) && "pointer-events-none")} role="presentation">
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-[3px]"
        style={{ animation: `${closing ? "fade-in .28s ease reverse both" : "fade-in .3s ease both"}`, opacity: dy ? Math.max(0.2, 1 - dy / 400) : undefined }}
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        data-closing={closing || !open ? "true" : "false"}
        style={dy ? { animation: "none", transform: `translateY(${dy}px)`, transition: "none" } : { transition: drag.current?.captured ? "none" : "transform .35s var(--ease)" }}
        className={cn(
          "modal-panel relative flex w-full flex-col overflow-hidden border border-line bg-surface text-ink shadow-[0_30px_80px_-20px_rgb(0_0_0/0.55)]",
          mobile === "page" ? "h-dvh rounded-none md:h-auto md:max-h-[90dvh] md:rounded-[28px]" : "max-h-[92dvh] rounded-t-[28px] md:max-h-[90dvh] md:rounded-[28px]",
          sizes[size]
        )}
      >
        {(title || mobile === "sheet") && (
          <div className="shrink-0 select-none" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
            {mobile === "sheet" && <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-line md:hidden" />}
            {title && (
              <div className={cn("flex items-center gap-3 px-5 pb-3 md:px-6 md:pt-5", mobile === "page" ? "pt-[calc(env(safe-area-inset-top)+0.875rem)]" : "pt-3.5")}>
                <div className="min-w-0 flex-1">
                  {eyebrow && <div className="eyebrow mb-0.5">{eyebrow}</div>}
                  <h2 id={titleId} className="truncate font-display text-[1.05rem] font-bold tracking-tight md:text-lg">{title}</h2>
                </div>
                <button type="button" onClick={onClose} aria-label="Закрыть" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[var(--air-card-border)] bg-surface-2/65 text-muted transition hover:rotate-90 hover:bg-surface-2 hover:text-ink">
                  <X size={18} />
                </button>
              </div>
            )}
          </div>
        )}
        <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain pb-1", bodyClassName)}>{children}</div>
        {footer && <div className="shrink-0 border-t border-[var(--air-card-border)] bg-transparent px-5 pt-3.5 pb-[calc(env(safe-area-inset-bottom)+0.875rem)] md:px-6">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

/* ---------------------------- Подтверждение ---------------------------- */
export function ConfirmDialog({
  open, onClose, title, text, confirm = "Удалить", danger = true, onConfirm,
}: { open: boolean; onClose: () => void; title: string; text: ReactNode; confirm?: string; danger?: boolean; onConfirm: () => void }) {
  return (
    <Modal open={open} onClose={onClose} size="sm" title={title}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Отмена</button>
          <button type="button" className={cn("btn", danger ? "btn-danger-solid" : "btn-tint")} onClick={() => { onConfirm(); onClose(); }}>{confirm}</button>
        </div>
      }>
      <p className="px-5 py-2 pb-5 text-[15px] leading-relaxed text-muted md:px-6">{text}</p>
    </Modal>
  );
}

/* --------------------------------- Toast --------------------------------- */
export function Toasts() {
  const dark = useResolvedTheme() === "dark";
  if (typeof document === "undefined") return null;
  return createPortal(
    <Toaster
      theme={dark ? "dark" : "light"}
      position="bottom-right"
      visibleToasts={3}
      closeButton
      offset="6.5rem"
      mobileOffset={{ bottom: "calc(9.25rem + env(safe-area-inset-bottom))", left: "0.75rem", right: "0.75rem" }}
      toastOptions={{
        classNames: {
          toast:
            "island !rounded-2xl !border !border-[var(--air-card-border)] !bg-surface/95 !text-ink !shadow-[0_18px_48px_-12px_rgb(0_0_0/0.45)] !backdrop-blur-xl",
          title: "!text-sm !font-medium !leading-snug !text-ink",
          description: "!text-xs !text-muted",
          actionButton:
            "!rounded-lg !bg-accent/15 !px-2.5 !py-1.5 !text-xs !font-bold !text-accent hover:!bg-accent/25",
          cancelButton: "!rounded-lg !bg-surface-2 !text-muted",
          closeButton: "!border-[var(--air-card-border)] !bg-surface-2 !text-muted hover:!text-ink",
          success: "!border-ok/30",
          error: "!border-bad/35",
        },
      }}
    />,
    document.body
  );
}
