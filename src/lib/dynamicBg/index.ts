import type { DynamicBgSceneId } from "../../design/theme";
import type { DynamicSceneEngine } from "./types";

export * from "./types";
export { AudioReactiveSampler } from "./audioSampler";

/**
 * Единый реестр сцен динамического фона: каждая сцена подгружается отдельным чанком
 * только при фактическом выборе.
 */
export async function createSceneEngine(
  sceneId: DynamicBgSceneId,
  canvas: HTMLCanvasElement,
  variant: "shell" | "stage" | "preview"
): Promise<DynamicSceneEngine> {
  switch (sceneId) {
    case "mesh": {
      const { createMeshEngine } = await import("./meshEngine");
      return createMeshEngine(canvas);
    }
    case "pulsar": {
      const { createPulsarEngine } = await import("./pulsarEngine");
      return createPulsarEngine(canvas, variant);
    }
    case "terrain": {
      const { createTerrainEngine } = await import("./terrainEngine");
      return createTerrainEngine(canvas, variant);
    }
    case "vinyl": {
      const { createVinylEngine } = await import("./vinylEngine");
      return createVinylEngine(canvas);
    }
    case "aurora":
    default: {
      const { createAuroraEngine } = await import("./auroraEngine");
      return createAuroraEngine(canvas);
    }
  }
}
