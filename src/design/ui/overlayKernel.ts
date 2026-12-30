import { useEffect, useRef, type RefObject } from "react";

/**
 * Единое ядро жизненного цикла оверлея — то, что обязано вести себя одинаково
 * у всех слоёв приложения (Modal, Stage, глобус, шторки):
 *
 *  - useOverlayLock: фон (#root) инертен и скролл заблокирован, пока открыт ХОТЯ БЫ
 *    ОДИН оверлей. Модальный счётчик вместо захвата-восстановления: оверлеи пересекаются
 *    (анимация закрытия + новый поверх), поэтому «восстанавливать» старое значение нельзя —
 *    так был починен вечный фриз «никакая кнопка не жмётся» (коммит 8890b64).
 *  - useOverlayFocus: при открытии фокус уходит в окно, Tab циклится внутри,
 *    при закрытии возвращается к инициатору.
 *
 * Машины появления/закрытия (таймер Modal, WAAPI-морф Stage) — доменные,
 * в ядро не входят: у каждого оверлея своя анимация.
 */

let lockCount = 0;

/** Блокировка фона на время жизни оверлея: root.inert + body.overflow. */
export function useOverlayLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const shell = document.getElementById("root");
    lockCount += 1;
    if (shell) shell.inert = true;
    document.body.style.overflow = "hidden";
    return () => {
      lockCount = Math.max(0, lockCount - 1);
      if (lockCount === 0) {
        if (shell) shell.inert = false;
        document.body.style.overflow = "";
      }
    };
  }, [active]);
}

export const INTERACTIVE_SELECTOR = "button, a, input, select, textarea, [role='button'], [role='slider']";

/** Фокус оверлея: вход в окно, Tab-цикл внутри, возврат к инициатору при закрытии. */
export function useOverlayFocus(panelRef: RefObject<HTMLElement | null>, active: boolean, opts?: { trap?: boolean; restore?: boolean }): void {
  const trap = opts?.trap ?? true;
  const restore = opts?.restore ?? true;
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!active) return;
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    // Фокус на самом диалоге сохраняет Tab-навигацию и не открывает клавиатуру.
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    return () => {
      if (restore) {
        const prev = prevFocusRef.current;
        if (prev && prev.isConnected) prev.focus();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    if (!active || !trap) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !panelRef.current) return;
      // Если поверх этого диалога открыт другой (например, EqualizerModal поверх Stage или CommandPalette),
      // не перехватываем Tab — им управляет верхний слой.
      const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].filter((d) => d.isConnected);
      if (dialogs.length && dialogs[dialogs.length - 1] !== panelRef.current && !panelRef.current.contains(dialogs[dialogs.length - 1])) {
        return;
      }
      const nodes = [...panelRef.current.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR)].filter((el) => !el.hasAttribute("disabled") && el.tabIndex >= 0);
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const current = document.activeElement;
      if (e.shiftKey) {
        if (current === panelRef.current || current === first || !panelRef.current.contains(current)) {
          e.preventDefault();
          last.focus();
        }
      } else if (current === last || !panelRef.current.contains(current)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, trap]);
}
