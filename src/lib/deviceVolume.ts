import { useSyncExternalStore } from "react";

/**
 * На смартфонах и планшетах (iOS / iPadOS / Android) громкостью должен управлять
 * исключительно аппаратный регулятор самого устройства: программная громкость в плеере
 * держится строго на 100% (1.0) без ослабления, а ползунок громкости в интерфейсе скрыт.
 *
 * На компьютерах и ноутбуках (даже в узком/компактном окне браузера или на ноутбуке
 * с сенсорным экраном и тачпадом/мышью) программный регулятор громкости всегда доступен.
 */
export function isHardwareVolumeDevice(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;

  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (uaData?.mobile === true) return true;

  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPad|iPod|Mobile|Windows Phone|Silk/i.test(ua)) return true;

  // iPadOS в режиме настольного Safari маскируется под Macintosh, но имеет мультитач.
  if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) return true;

  // Устройства без точного указателя (мыши/трекпада), управляемые только пальцем.
  if (typeof window.matchMedia === "function") {
    const coarseNoHover = window.matchMedia("(pointer: coarse) and (hover: none)").matches;
    const anyFine = window.matchMedia("(any-pointer: fine)").matches;
    if (coarseNoHover && !anyFine) return true;
  }

  return false;
}

export function onHardwareVolumeModeChange(cb: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const mql1 = window.matchMedia("(pointer: coarse) and (hover: none)");
  const mql2 = window.matchMedia("(any-pointer: fine)");
  const notify = () => cb();
  mql1.addEventListener?.("change", notify);
  mql2.addEventListener?.("change", notify);
  return () => {
    mql1.removeEventListener?.("change", notify);
    mql2.removeEventListener?.("change", notify);
  };
}

export function useHardwareVolumeOnly(): boolean {
  return useSyncExternalStore(onHardwareVolumeModeChange, isHardwareVolumeDevice, () => false);
}
