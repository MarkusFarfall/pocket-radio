import type { DynamicBgSceneId } from "../../design/theme";
import { createAuroraEngine } from "./auroraEngine";
import { createPulsarEngine, PULSAR_SHAPE_NAMES } from "./pulsarEngine";
import { createTerrainEngine, TERRAIN_CAMERA_NAMES } from "./terrainEngine";
import { createVinylEngine } from "./vinylEngine";
import type { DynamicSceneEngine } from "./types";

export * from "./types";
export { AudioReactiveSampler } from "./audioSampler";
export { PULSAR_SHAPE_NAMES, TERRAIN_CAMERA_NAMES };

/**
 * Единый реестр сцен динамического фона: каждая сцена — автономный WebGL-движок
 * с общей аудио-калибровкой, плавной палитрой и 4 уровнями автооптимизации качества.
 */
export function createSceneEngine(
  sceneId: DynamicBgSceneId,
  canvas: HTMLCanvasElement,
  variant: "shell" | "stage" | "preview"
): DynamicSceneEngine {
  switch (sceneId) {
    case "pulsar":
      return createPulsarEngine(canvas, variant);
    case "terrain":
      return createTerrainEngine(canvas, variant);
    case "vinyl":
      return createVinylEngine(canvas);
    case "aurora":
    default:
      return createAuroraEngine(canvas);
  }
}
