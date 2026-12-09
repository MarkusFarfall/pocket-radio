import { lazy } from "react";

/**
 * Публичная точка входа модуля «Глобус эфира».
 * Тяжёлое (WebGL-движок, геометрия, индекс городов) живёт в ленивом чанке:
 *
 *   <Suspense fallback={<GlobeSkeleton />}>
 *     <WorldGlobeView host={adapter} />
 *   </Suspense>
 */
export const WorldGlobeView = lazy(() => import("./WorldGlobeView"));

export type { SceneHint, WorldGlobeViewProps } from "./WorldGlobeView";
export type { GlobeHostAdapter, GlobeStation, Hub, NowPlaying, PlayerStatus, PlayOrigin, GenreKey } from "./types";
export { GENRES } from "./data/hubs";
export { searchStationsByName } from "./data/stationsApi";
