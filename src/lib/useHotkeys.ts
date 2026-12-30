import { useEffect, useRef } from "react";
import { player } from "./player";
import { isHardwareVolumeDevice } from "./deviceVolume";
import { toggleFavoriteAny } from "./db";
import { toast } from "./toast";
import { NAV, type Tab } from "../design/nav";
import { toggleDesktopSidebar } from "../design/shell/AppShell";

export interface HotkeyActions {
  openAdd(): void;
  openHelp(): void;
  goTab(t: Tab): void;
  back(): void;
  forward(): void;
  togglePanel(): void;
}

/** Горячие клавиши приложения (список — в окне «Горячие клавиши»). */
export function useHotkeys(actions: HotkeyActions) {
  const ref = useRef(actions);
  ref.current = actions;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = ref.current;
      const t = e.target instanceof HTMLElement ? e.target : document.body; // target бывает document — guard (аудит №101)
      const typing = !!t.closest("input, textarea, select, [contenteditable=true]");
      const dialog = !!document.querySelector('[role="dialog"]:not([data-closing="true"])');
      if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        if (typing || dialog) return;
        e.preventDefault();
        if (e.key === "ArrowLeft") a.back();
        else a.forward();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === "b" || e.key === "B" || e.key === "и" || e.key === "И")) {
        if (typing || dialog) return;
        e.preventDefault();
        toggleDesktopSidebar();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (typing || dialog) return;
      const st = player.getState();
      switch (e.key) {
        case "[":
        case "х":
        case "Х":
          e.preventDefault();
          toggleDesktopSidebar();
          break;
        case " ":
          if (e.repeat || t.closest("button, a")) return;
          e.preventDefault();
          player.toggle();
          break;
        case "ArrowRight":
        case "ArrowLeft": {
          if (!st.station || t.closest('[role="slider"], [role="tab"], [role="radiogroup"]')) return;
          const d = e.key === "ArrowRight" ? 1 : -1;
          e.preventDefault();
          if (!st.isLive) player.skip(d > 0 ? 30 : -15);
          else player.step(d as 1 | -1);
          break;
        }
        case "ArrowUp":
        case "ArrowDown":
          if (isHardwareVolumeDevice() || t.closest("button")) return;
          e.preventDefault();
          player.setVolume(st.volume + (e.key === "ArrowUp" ? 0.05 : -0.05));
          break;
        case "m":
        case "M":
        case "ь":
        case "Ь":
          if (!e.repeat && !isHardwareVolumeDevice()) player.toggleMute();
          break;
        case "f":
        case "F":
        case "а":
        case "А":
          if (!e.repeat && st.station && !st.station.id.startsWith("pli:") && !st.station.id.startsWith("ambient:")) {
            void toggleFavoriteAny(st.station)
              .then((on) => toast(on ? "Добавлено в избранное" : "Убрано из избранного", "info"))
              .catch(() => undefined);
          }
          break;
        case "p":
        case "P":
        case "з":
        case "З":
          if (!e.repeat) a.togglePanel();
          break;
        case "a":
        case "A":
        case "ф":
        case "Ф":
          if (!e.repeat) a.openAdd();
          break;
        case "?":
          if (!e.repeat) a.openHelp();
          break;
        default:
          if (/^[1-7]$/.test(e.key)) a.goTab(NAV[Number(e.key) - 1].id); // 7 → Настройки (аудит №49: сайдбар обещает клавишу 7)
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
