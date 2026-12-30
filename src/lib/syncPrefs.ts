import { DEFAULT_APPEARANCE, getAppearance, normalizeAppearance, setAppearance, type Appearance } from "../design/theme";
import { SCENES, type SceneId } from "./ambientMeta";
import { DEFAULT_APP_PREFS, getAppPrefs, setAppPrefs, type AppPrefs } from "./appPrefs";
import { defaultEqualizerSettings, normalizeEqualizerSettings, type EqualizerSettings } from "./equalizer";
import { player } from "./player";
import { getResilienceSettings, setResilience, type RecoveryMode, type ResilienceSettings } from "./resilience";
import { withoutSyncSignal } from "./syncBus";
import type { Tab } from "../design/nav";
import { safeStorage } from "./safeStorage";

/**
 * Единая точка чтения и применения настроек оформления и поведения (Tint).
 *
 * Синхронизирует между профилями на устройстве и облаком четыре документа:
 *  - appearance (тема, акцент, радиусы, шрифт, движение)
 *  - app        (wake, autoplay, startTab, dataSaver)
 *  - resilience (эмбиент-сцена, громкость эмбиента, возврат в эфир)
 *  - equalizer  (10-полосный эквалайзер и пользовательские пресеты)
 */

export type PrefDocName = "appearance" | "app" | "resilience" | "equalizer";

export interface AppSyncData extends AppPrefs {
  dataSaver: boolean;
  noAutoSkip: boolean;
  crossfadeSec: number;
  timeMachine: boolean;
}

export interface ProfilePrefsSnapshot {
  version: 2;
  appearance: Appearance;
  app: AppSyncData;
  resilience: ResilienceSettings;
  equalizer: EqualizerSettings;
}

const PROFILE_KEY_PREFIX = "pr.profilePrefs.v2";
const ACTIVE_SCOPE_KEY = "pr.profilePrefs.active";
const TABS: Tab[] = ["home", "catalog", "playlists", "discover", "stats", "tracks", "settings"];
const RECOVERY_MODES: RecoveryMode[] = ["return", "stay", "ask"];

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function normalizeAppData(value: unknown, fallback: AppSyncData): AppSyncData {
  if (!isRecord(value)) return fallback;
  const rawCrossfade = typeof value.crossfadeSec === "number" && Number.isFinite(value.crossfadeSec) ? value.crossfadeSec : fallback.crossfadeSec;
  return {
    wake: bool(value.wake, fallback.wake),
    autoplay: bool(value.autoplay, fallback.autoplay),
    startTab: TABS.includes(value.startTab as Tab) ? (value.startTab as Tab) : fallback.startTab,
    dataSaver: bool(value.dataSaver, fallback.dataSaver),
    noAutoSkip: bool(value.noAutoSkip, fallback.noAutoSkip),
    crossfadeSec: Math.round(clamp(rawCrossfade, 0, 8) * 2) / 2,
    timeMachine: bool(value.timeMachine, fallback.timeMachine),
  };
}

function normalizeResilience(value: unknown, fallback: ResilienceSettings): ResilienceSettings {
  if (!isRecord(value)) return fallback;
  const sceneIds = new Set(SCENES.map((scene) => scene.id));
  return {
    scene: value.scene === "auto" || sceneIds.has(value.scene as SceneId) ? (value.scene as ResilienceSettings["scene"]) : fallback.scene,
    volume: typeof value.volume === "number" && Number.isFinite(value.volume) ? clamp(value.volume, 0, 1) : fallback.volume,
    recovery: RECOVERY_MODES.includes(value.recovery as RecoveryMode) ? (value.recovery as RecoveryMode) : fallback.recovery,
  };
}

export function defaultProfilePrefs(): ProfilePrefsSnapshot {
  return {
    version: 2,
    appearance: { ...DEFAULT_APPEARANCE },
    app: { ...DEFAULT_APP_PREFS, dataSaver: false, noAutoSkip: false, crossfadeSec: 0, timeMachine: true },
    resilience: { scene: "auto", volume: 0.6, recovery: "return" },
    equalizer: defaultEqualizerSettings(),
  };
}

export function captureProfilePrefs(): ProfilePrefsSnapshot {
  const playerState = player.getState();
  return {
    version: 2,
    appearance: { ...getAppearance() },
    app: {
      ...getAppPrefs(),
      dataSaver: playerState.dataSaver,
      noAutoSkip: playerState.noAutoSkip,
      crossfadeSec: playerState.crossfadeSec,
      timeMachine: playerState.timeMachine,
    },
    resilience: getResilienceSettings(),
    equalizer: normalizeEqualizerSettings(playerState.equalizer),
  };
}

function parseSnapshot(raw: string | null): ProfilePrefsSnapshot | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const base = defaultProfilePrefs();
    return {
      version: 2,
      appearance: normalizeAppearance(parsed.appearance),
      app: normalizeAppData(parsed.app, base.app),
      resilience: normalizeResilience(parsed.resilience, base.resilience),
      equalizer: normalizeEqualizerSettings(parsed.equalizer),
    };
  } catch {
    return null;
  }
}

const profileStorageKey = (scope: string) => `${PROFILE_KEY_PREFIX}:${scope}`;

function readActiveScope(): string | null {
  try {
    return safeStorage.getItem(ACTIVE_SCOPE_KEY);
  } catch {
    return null;
  }
}

function writeActiveScope(scope: string) {
  try {
    safeStorage.setItem(ACTIVE_SCOPE_KEY, scope);
  } catch {
    /* приватный режим */
  }
}

export function saveProfilePrefs(scope = readActiveScope() ?? "guest", snapshot = captureProfilePrefs()) {
  try {
    safeStorage.setItem(profileStorageKey(scope), JSON.stringify(snapshot));
  } catch {
    /* приватный режим */
  }
}

export function removeProfilePrefs(scope: string) {
  try {
    safeStorage.removeItem(profileStorageKey(scope));
  } catch {
    /* ignore */
  }
}

export function applyProfilePrefs(snapshot: ProfilePrefsSnapshot) {
  withoutSyncSignal(() => {
    setAppearance(snapshot.appearance, { sync: false });
    setAppPrefs({ wake: snapshot.app.wake, autoplay: snapshot.app.autoplay, startTab: snapshot.app.startTab });
    player.setDataSaver(snapshot.app.dataSaver);
    player.setNoAutoSkip(snapshot.app.noAutoSkip);
    player.setCrossfade(snapshot.app.crossfadeSec);
    player.setTimeMachine(snapshot.app.timeMachine, false);
    setResilience(snapshot.resilience);
    player.updateEqualizer(snapshot.equalizer);
  });
}

/**
 * Переключает локальные настройки на профиль пользователя или гостя.
 */
export function activateProfilePrefs(scope: string, opts: { inheritCurrent?: boolean; removeScope?: string } = {}) {
  const prev = readActiveScope();
  const current = captureProfilePrefs();
  if (prev && prev !== opts.removeScope) saveProfilePrefs(prev, current);
  if (opts.removeScope) removeProfilePrefs(opts.removeScope);

  let stored: ProfilePrefsSnapshot | null = null;
  try {
    stored = parseSnapshot(safeStorage.getItem(profileStorageKey(scope)));
  } catch {
    stored = null;
  }
  const next = stored ?? (opts.inheritCurrent || prev === null ? current : defaultProfilePrefs());
  writeActiveScope(scope);
  applyProfilePrefs(next);
  saveProfilePrefs(scope, next);
}

/* --------------------- облачные документы --------------------- */

export function buildPrefDocs(): Array<{ name: PrefDocName; data: unknown }> {
  const s = captureProfilePrefs();
  return [
    { name: "appearance", data: s.appearance },
    { name: "app", data: s.app },
    { name: "resilience", data: s.resilience },
    { name: "equalizer", data: s.equalizer },
  ];
}

export function buildPrefDoc(name: string): unknown | undefined {
  const s = captureProfilePrefs();
  switch (name as PrefDocName) {
    case "appearance":
      return s.appearance;
    case "app":
      return s.app;
    case "resilience":
      return s.resilience;
    case "equalizer":
      return s.equalizer;
    default:
      return undefined;
  }
}

export function applyPrefDoc(name: string, data: unknown): boolean {
  if (!isRecord(data)) return false;
  let applied = false;
  withoutSyncSignal(() => {
    switch (name as PrefDocName) {
      case "appearance": {
        setAppearance(normalizeAppearance(data), { sync: false });
        applied = true;
        break;
      }
      case "app": {
        const cur = captureProfilePrefs().app;
        const next = normalizeAppData(data, cur);
        setAppPrefs({ wake: next.wake, autoplay: next.autoplay, startTab: next.startTab });
        player.setDataSaver(next.dataSaver);
        player.setNoAutoSkip(next.noAutoSkip);
        player.setCrossfade(next.crossfadeSec);
        player.setTimeMachine(next.timeMachine, false);
        applied = true;
        break;
      }
      case "resilience":
        setResilience(normalizeResilience(data, getResilienceSettings()));
        applied = true;
        break;
      case "equalizer":
        player.updateEqualizer(normalizeEqualizerSettings(data));
        applied = true;
        break;
      default:
        applied = false;
    }
  });
  if (applied) saveProfilePrefs();
  return applied;
}
