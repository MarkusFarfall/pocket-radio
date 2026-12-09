import { useSyncExternalStore } from "react";
import { globeLibrary, type GlobeLibState } from "../../lib/globeLibrary";

/** Снапшот связки глобус↔каталог (сохранённые URL + маркеры городов). */
export function useGlobeLibrary(): GlobeLibState {
  return useSyncExternalStore(globeLibrary.subscribe, globeLibrary.getSnapshot, globeLibrary.getSnapshot);
}
