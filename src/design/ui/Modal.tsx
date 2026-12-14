import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Info, TriangleAlert, X } from "lucide-react";
import { cn } from "../../utils/cn";
import { dropStep, pushStep } from "../../lib/appHistory";
import { dismissToast, toast, useToasts, type ToastAction, type ToastItem } from "../../lib/toast";

export { dismissToast, toast, useToasts, type ToastAction, type ToastItem };

const INTERACTIVE_SELECTOR = "button, a, input, select, textarea, [role='button'], [role='slider']";

// Живой счётчик открытых модалок для root.inert / body.overflow (см. эффект ниже).
let inertCount = 0;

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
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Доступность диалога (аудит №30/10): доступное имя + ловушка фокуса + изоляция фона
  const titleId = useId();
  const prevFocusRef = useRef<HTMLElement | null>(null);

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
      t = window.setTimeout(() => setPresent(false), 280);
    }
    return () => clearTimeout(t);
  }, [open, present]);

  useEffect(() => {
    if (!open) return;
    const stepId = pushStep(() => closeRef.current());
    const onTabChange = () => closeRef.current();
    window.addEventListener("pr:tabchange", onTabChange);
    return () => {
      dropStep(stepId);
      window.removeEventListener("pr:tabchange", onTabChange);
    };
  }, [open]);

  useEffect(() => {
    if (!present) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        const dialogs = document.querySelectorAll('[role="dialog"]:not([data-closing="true"])');
        const topDialog = dialogs[dialogs.length - 1];
        if (!topDialog || topDialog === panelRef.current) closeRef.current();
        return;
      }
      // Tab циклится внутри окна (аудит №10): за пределы диалога фокус не выходит
      if (e.key !== "Tab" || !panelRef.current) return;
      const nodes = [...panelRef.current.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR)].filter((el) => !el.hasAttribute("disabled") && el.tabIndex >= 0);
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !panelRef.current.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !panelRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    // Фон инертен, пока открыт ХОТЯ БЫ ОДИН диалог (аудит №30): модалки пересекаются
    // (280мс анимация закрытия + новая поверх), поэтому не «восстанавливаем» захваченное
    // значение — оно может быть устаревшим (фикс фриза «никакая кнопка не жмётся»),
    // а считаем открытые: inert снимается только при закрытии последней.
    const shell = document.getElementById("root");
    inertCount += 1;
    if (shell) shell.inert = true;
    return () => {
      window.removeEventListener("keydown", onKey);
      inertCount = Math.max(0, inertCount - 1);
      if (shell && inertCount === 0) {
        shell.inert = false;
        document.body.style.overflow = "";
      }
    };
  }, [present]);

  // Фокус при открытии — в окно; при закрытии — обратно к инициатору (аудит №10/46)
  useEffect(() => {
    if (!present) return;
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const target = [...panel.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR)].find((el) => !el.hasAttribute("disabled") && el.tabIndex >= 0);
      (target ?? panel).focus();
    }, 60);
    return () => {
      clearTimeout(t);
      const prev = prevFocusRef.current;
      if (prev && prev.isConnected) prev.focus();
    };
  }, [present]);

  const panelRef = useRef<HTMLDivElement>(null);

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
        style={dy ? { transform: `translateY(${dy}px)`, transition: "none" } : { transition: drag.current?.captured ? "none" : "transform .35s var(--ease)" }}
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
                <button type="button" onClick={onClose} aria-label="Закрыть" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-2 text-muted transition hover:rotate-90 hover:text-ink">
                  <X size={18} />
                </button>
              </div>
            )}
          </div>
        )}
        <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain pb-1", bodyClassName)}>{children}</div>
        {footer && <div className="shrink-0 border-t border-line bg-surface px-5 pt-3.5 pb-[calc(env(safe-area-inset-bottom)+0.875rem)] md:px-6">{footer}</div>}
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
  const list = useToasts();
  return createPortal(
    <div
      // Живой регион: скринридер объявляет уведомления (аудит №12/110); ошибки — через role=alert внутри
      role="status"
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed inset-x-0 top-0 z-[120] flex flex-col items-center gap-2 px-4 pt-[calc(env(safe-area-inset-top)+3.75rem)] lg:inset-x-auto lg:bottom-28 lg:right-6 lg:top-auto lg:items-end lg:p-0"
    >
      {list.map((t) => {
        const I = t.kind === "ok" ? CheckCircle2 : t.kind === "error" ? TriangleAlert : Info;
        return (
          <div key={t.id} role={t.kind === "error" ? "alert" : undefined} className="island pointer-events-auto flex max-w-[min(26rem,calc(100vw-2rem))] items-center gap-3 !rounded-2xl py-2.5 pl-3.5 pr-2.5 text-sm font-medium" style={{ animation: "toast-in .5s var(--spring) both" }}>
            <I size={18} className={cn("shrink-0", t.kind === "error" ? "text-bad" : "text-accent")} />
            <span className="min-w-0 flex-1 leading-snug">{t.msg}</span>
            {t.action && (
              <button type="button" aria-label={`${t.action.label}: ${t.msg}`} className="shrink-0 rounded-lg bg-current/10 px-2.5 py-1.5 text-xs font-bold text-accent transition hover:bg-current/18" onClick={() => { t.action!.run(); dismissToast(t.id); }}>
                {t.action.label}
              </button>
            )}
            <button type="button" className="grid h-7 w-7 shrink-0 place-items-center rounded-full opacity-60 hover:bg-current/12 hover:opacity-100" onClick={() => dismissToast(t.id)} aria-label="Закрыть"><X size={14} /></button>
          </div>
        );
      })}
    </div>,
    document.body
  );
}
