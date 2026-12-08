import type { DynamicBgSceneId } from "../../design/theme";
import { createAuroraEngine } from "./auroraEngine";
import { createPulsarEngine, PULSAR_SHAPE_NAMES } from "./pulsarEngine";
import type { DynamicSceneEngine } from "./types";

export * from "./types";
export { AudioReactiveSampler } from "./audioSampler";
export { PULSAR_SHAPE_NAMES };

/**
 * Единый реестр сцен динамического фона: чтобы добавить 3-ю, 4-ю и следующие сцены,
 * достаточно зарегистрировать фабрику движка по её идентификатору здесь.
 */
export function createSceneEngine(
  sceneId: DynamicBgSceneId,
  canvas: HTMLCanvasElement,
  variant: "shell" | "stage" | "preview"
): DynamicSceneEngine {
  switch (sceneId) {
    case "pulsar":
      return createPulsarEngine(canvas, variant);
    case "aurora":
    default:
      return createAuroraEngine(canvas);
  }
}
