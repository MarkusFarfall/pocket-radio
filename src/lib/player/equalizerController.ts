import { normalizeEqualizerSettings, saveEqualizerSettings, type EqualizerSettings } from "../equalizer";
import type { EqualizerAvailability } from "./types";

export interface EqualizerUpdateInput {
  previous: EqualizerSettings;
  rawNext: EqualizerSettings;
  previousBypass: boolean;
  previousAvailability: EqualizerAvailability;
  ambientActive: boolean;
  ambientAvailability: EqualizerAvailability;
  hasStation: boolean;
  isEqActive: boolean;
  isNativeActive: boolean;
  eqReadyState: number;
  eqGraphFailed: boolean;
  graphReady: boolean;
}

export interface EqualizerUpdateResult {
  next: EqualizerSettings;
  bypass: boolean;
  availability: EqualizerAvailability;
  enabling: boolean;
}

/** Рассчитывает следующее состояние эквалайзера и сохраняет настройки в локальном хранилище. */
export function computeEqualizerUpdate(input: EqualizerUpdateInput): EqualizerUpdateResult {
  const {
    previous,
    rawNext,
    previousBypass,
    previousAvailability,
    ambientActive,
    ambientAvailability,
    hasStation,
    isEqActive,
    isNativeActive,
    eqReadyState,
    eqGraphFailed,
    graphReady,
  } = input;

  const next = normalizeEqualizerSettings(rawNext);
  const enabling = !previous.enabled && next.enabled;
  const processingChanged =
    previous.enabled !== next.enabled ||
    previous.preampDb !== next.preampDb ||
    previous.autoHeadroom !== next.autoHeadroom ||
    previous.matchLevel !== next.matchLevel ||
    previous.gainsDb.some((gain, index) => gain !== next.gainsDb[index]);
  const bypass = next.enabled && !processingChanged ? previousBypass : false;

  let availability = previousAvailability;
  if (ambientActive) availability = ambientAvailability;
  else if (!hasStation) availability = "idle";
  else if (next.enabled && !graphReady) availability = "unsupported";
  else if (enabling && isNativeActive && graphReady) availability = "checking";
  else if (isEqActive && eqReadyState >= 2 && !eqGraphFailed) availability = "available";
  else if (!next.enabled && isNativeActive && availability === "checking") availability = "idle";

  saveEqualizerSettings(next);
  return { next, bypass, availability, enabling };
}
