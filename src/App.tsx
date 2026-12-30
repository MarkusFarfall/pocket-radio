import { Component, Fragment, Suspense, lazy, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Draft, PlayStatus, Playlist, PlaylistItem, Station } from "./design/types";
import { toPlayStatus } from "./design/types";
import type { PlayerActions, PlayerSnapshot, ViewProps } from "./design/contracts";
import { setStationHue, useAppearance } from "./design/theme";
import { AppShell, DropOverlay, InstallBanner, MoreSheet, OfflineBanner } from "./design/shell/AppShell";
import { preloadArtwork } from "./design/ui/Cover";
import { MiniPlayer } from "./design/player/MiniPlayer";
const GlobeOverlay = lazy(() => import("./design/globe/GlobeOverlay").then((m) => ({ default: m.GlobeOverlay })));
// Stage — тяжёлый полноэкранный плеер, на первом кадре не нужен: ленивый чанк (аудит №27)
import type { Stage as StageComponent } from "./design/player/Stage";
const StageLazy = lazy(() => import("./design/player/Stage").then((m) => ({ default: m.Stage })));
// type-only: не тянет чанк, сохраняет типы пропсов
import { Home, HomeEmpty } from "./design/views/Home";
const AuthModal = lazy(() => import("./design/modals/Auth").then((m) => ({ default: m.AuthModal })));
import { Toasts, toast } from "./design/ui/Modal";
import { isStaleChunkError, reloadOnceForStaleChunk } from "./design/ui/ErrorBoundary";
import type { SceneId } from "./lib/ambientMeta";
import { NAV } from "./design/nav";
import { initBackNav, replaceCurrentUrl, useBackNav, useOverlayStep, useTabNav } from "./lib/appHistory";
import { parseAppRoute, playlistToPath, tabToPath } from "./lib/appRoutes";
import { getAppPrefs } from "./lib/appPrefs";
import { useAuth } from "./lib/auth/AuthContext";
import {
  addMany, setFavoriteMany, db, deleteStation, deleteStationsReturn, draftToStation, removeTrack, restoreStation, restoreStations, saveStation, saveToLibrary, saveTrack, toggleFavoriteAny,
} from "./lib/db";
import {
  animateDelete,
  playlistDeleteKey,
  playlistItemDeleteKey,
  savedTrackDeleteKey,
  stationDeleteKey,
} from "./lib/deleteMotion";
import {
  copyAddressAction, installManualHint, useEvents, useInstall, useLastPlayedStation, useOfflineItems, useOnline, useSavedTracks, useSessions, useStationFolders, useStations,
} from "./lib/hooks";
import { reconcileOfflineCache } from "./lib/offline";
import { closePicker, gotoPlaylist, openPicker, usePicker } from "./lib/picker";
import { useInlinePlayer } from "./lib/inlinePlayer";
import { player, shallowEqual, usePlayerSelector, type PlayerSourceContext, type PlayerState } from "./lib/player";
import { registerMainScroller, scrollMainToTop } from "./lib/mainScroll";
import {
  addItems, checkDuePodcastFollows, createPlaylist, deletePlaylist, downloadItems, markFollowEpisodesSeen, moveItem, playableOffline, playPlaylist, removeItem, restorePlaylist, stationToItem, updatePlaylist, usePlaylists,
} from "./lib/playlists";
import { resilience, useOfflineOffer, useRecoveryOffer } from "./lib/resilience";
import { buildPersonalSeeds } from "./lib/feedSeeds";
import { hueOf, normalizeUrl, parsePlaylistShare, parseShare } from "./lib/templates";
import { useFileDrop } from "./lib/useFileDrop";
import { useHotkeys } from "./lib/useHotkeys";
import { safeStorage } from "./lib/safeStorage";
import { markSyncKey } from "./lib/syncBus";
import { stationDocKey } from "./lib/syncKeys";

/** Локальная страховка ленивой вкладки: её чанк не приехал.
 *  - сеть есть (старая вкладка после деплоя, хэши сменились) — прежнее поведение: один тихий reload;
 *  - сети нет (раздел ещё не открывался на устройстве и не попал в precache) — карточка
 *    «Раздел не загрузился» с «Повторить»: остальной интерфейс и плеер продолжают работать,
 *    вместо того чтобы перезагружать всё приложение в никуда. */
class TabBoundary extends Component<{ children: ReactNode; online: boolean }, { error: Error | null; retry: number }> {
  state = { error: null as Error | null, retry: 0 };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    if (this.props.online && isStaleChunkError(error)) reloadOnceForStaleChunk();
  }
  render() {
    if (this.state.error) {
      return (
        <div className="py-16 text-center text-sm" role="alert">
          <p className="font-semibold">Раздел не загрузился</p>
          <p className="mt-1 text-muted">
            {this.props.online
              ? "Не удалось скачать часть приложения. Нажмите «Повторить» — обычно помогает."
              : "Похоже, нет связи, а этот раздел ещё не открывался на устройстве. Он подгрузится, когда интернет вернётся."}
          </p>
          <button type="button" className="btn btn-tint btn-sm mt-4" onClick={() => this.setState({ error: null, retry: this.state.retry + 1 })}>
            Повторить
          </button>
        </div>
      );
    }
    return <Fragment key={this.state.retry}>{this.props.children}</Fragment>;
  }
}

const loadCatalog = () => import("./design/views/Catalog").then((m) => ({ default: m.Catalog }));
const loadPlaylists = () => import("./design/views/Playlists").then((m) => ({ default: m.Playlists }));
const loadTracks = () => import("./design/views/Tracks").then((m) => ({ default: m.Tracks }));
const loadDiscover = () => import("./design/views/Discover").then((m) => ({ default: m.Discover }));
const loadStats = () => import("./design/views/Stats").then((m) => ({ default: m.Stats }));
const loadSettings = () => import("./design/views/Settings").then((m) => ({ default: m.Settings }));
const loadEqualizerModal = () => import("./design/player/EqualizerModal").then((m) => ({ default: m.EqualizerModal }));
const loadShareModals = () => import("./design/modals/Share");
const loadStage = () => import("./design/player/Stage");

const Catalog = lazy(loadCatalog);
const Playlists = lazy(loadPlaylists);
const Tracks = lazy(loadTracks);
const Discover = lazy(loadDiscover);
const Stats = lazy(loadStats);
const Settings = lazy(loadSettings);
const EqualizerModal = lazy(loadEqualizerModal);
const QrShowModal = lazy(() => loadShareModals().then((m) => ({ default: m.QrShowModal })));
const QrScanModal = lazy(() => loadShareModals().then((m) => ({ default: m.QrScanModal })));
const ShortcutsModal = lazy(() => loadShareModals().then((m) => ({ default: m.ShortcutsModal })));
// Модалки Station/Account/Misc — тоже ленивые: в main они весили ~50 КБ raw.
// Рендерятся под latched-гейтами (everOpen), чтобы чанк грузился только при первом открытии.
const loadStationModals = () => import("./design/modals/Station");
const loadMiscModals = () => import("./design/modals/Misc");
const StationForm = lazy(() => loadStationModals().then((m) => ({ default: m.StationForm })));
const StationMenu = lazy(() => loadStationModals().then((m) => ({ default: m.StationMenu })));
const AccountModal = lazy(() => import("./design/modals/Account").then((m) => ({ default: m.AccountModal })));
const AddStationChooser = lazy(() => loadMiscModals().then((m) => ({ default: m.AddStationChooser })));
const OfflineOfferModal = lazy(() => loadMiscModals().then((m) => ({ default: m.OfflineOfferModal })));
const PlaylistPicker = lazy(() => loadMiscModals().then((m) => ({ default: m.PlaylistPicker })));
const RecoveryOfferModal = lazy(() => loadMiscModals().then((m) => ({ default: m.RecoveryOfferModal })));
const CommandPalette = lazy(() => import("./design/modals/CommandPalette"));

const cleanUrl = (u: string) => normalizeUrl(u).replace(/\/+$/, "").toLowerCase();
const noopSubscribe = () => () => {};
const EMPTY_STATIONS: Station[] = [];
const EMPTY_HISTORY: PlayerSnapshot["history"] = [];

function usePlayerTimeActive(active: boolean) {
  return useSyncExternalStore(active ? player.subscribeTime : noopSubscribe, player.getTime);
}

function usePlayerDelayActive(active: boolean) {
  return useSyncExternalStore(active ? player.subscribeDelay : noopSubscribe, player.getDelay);
}

const selectAppPlayer = (s: PlayerState) => ({
  station: s.station,
  status: s.status,
  meta: s.meta,
  queue: s.queue,
  isLive: s.isLive,
  fallback: s.fallback,
  sourcePlaylistId: s.sourcePlaylistId,
  sourceContext: s.sourceContext,
});

const selectControls = (s: PlayerState) => ({
  volume: s.volume,
  muted: s.muted,
  sleepAt: s.sleepAt,
  history: s.history,
  fromCache: s.fromCache,
  equalizerOn: s.equalizer.enabled && !s.equalizerBypass,
  rate: s.rate,
  crossfadeSec: s.crossfadeSec,
  timeMachineOn: s.timeMachine,
  noAutoSkip: s.noAutoSkip,
  error: s.error,
});

type PlayerControlsSnap = ReturnType<typeof selectControls>;

function usePlayerControlsActive(active: boolean): PlayerControlsSnap {
  const cacheRef = useRef<{ has: boolean; state?: PlayerState; value?: PlayerControlsSnap }>({ has: false });
  const getSnapshot = useCallback(() => {
    const state = player.getState();
    if (cacheRef.current.has && cacheRef.current.state === state) {
      return cacheRef.current.value as PlayerControlsSnap;
    }
    const next = selectControls(state);
    if (cacheRef.current.has && shallowEqual(cacheRef.current.value as PlayerControlsSnap, next)) {
      cacheRef.current.state = state;
      return cacheRef.current.value as PlayerControlsSnap;
    }
    cacheRef.current = { has: true, state, value: next };
    return next;
  }, []);
  return useSyncExternalStore(active ? player.subscribe : noopSubscribe, getSnapshot);
}

interface SharedPlayerSnap {
  station: Station | null;
  status: PlayStatus;
  meta: PlayerSnapshot["meta"];
  isLive: boolean;
  queue: Station[];
  preview: boolean;
  sourceLabel: string;
}

function useLatchedOpen(open: boolean): boolean {
  const [latched, setLatched] = useState(open);
  if (open && !latched) setLatched(true);
  return latched;
}

export default function App() {
  const auth = useAuth();
  // Движок — синглтон на всё время жизни вкладки: в dev StrictMode/HMR делают фейковый
  // unmount, и безусловный destroy() убивал фоновые интервалы статистики и watchdog
  // до перезагрузки страницы (аудит H-1). В dev после cleanup таймеры поднимаем обратно,
  // в prod destroy() остаётся — при настоящем уходе со страницы.
  useEffect(() => () => {
    if (import.meta.env.DEV) player.ensureTimers();
    else player.destroy();
  }, []);
  const [authOpen, setAuthOpen] = useState(false);
  const authModalOpen = authOpen || auth.phase === "auth" || !!auth.pendingRecovery;
  const authEverOpen = useLatchedOpen(authModalOpen);

  return (
    <>
      <AppWorkspace key={auth.scope} onOpenAuth={() => setAuthOpen(true)} />
      {authEverOpen && (
        <Suspense fallback={null}>
          <AuthModal open={authModalOpen} onClose={() => setAuthOpen(false)} onDone={() => setAuthOpen(false)} />
        </Suspense>
      )}
      <VisualAnalyserSync />
      <Toasts />
    </>
  );
}

/** Изолированная подписка на appearance.dynamicBg, чтобы AppWorkspace не перерисовывался при смене настроек вида. */
function VisualAnalyserSync() {
  const ap = useAppearance();
  useEffect(() => {
    player.setVisualAnalyserWanted(ap.dynamicBg);
  }, [ap.dynamicBg]);
  return null;
}

function AppWorkspace({ onOpenAuth }: { onOpenAuth: () => void }) {
  const auth = useAuth();
  const inst = useInstall();
  const [initialRoute] = useState(() => parseAppRoute(typeof location !== "undefined" ? location.pathname : "/"));
  const history = useTabNav(initialRoute.explicit ? initialRoute.tab : getAppPrefs().startTab);
  const nav = useBackNav();
  const { tab, go: goTab } = history;
  const setTab = useCallback((next: Parameters<typeof goTab>[0]) => {
    startTransition(() => {
      goTab(next);
    });
  }, [goTab]);

  const stationsRaw = useStations();
  const stations = useMemo(() => stationsRaw ?? [], [stationsRaw]);
  const loaded = stationsRaw !== undefined;

  const online = useOnline();
  const offlineItems = useOfflineItems();
  const cachedIds = useMemo(() => new Set(offlineItems.map((o) => o.stationId)), [offlineItems]);

  const folders = useStationFolders();
  const playlistsRaw = usePlaylists();
  const prevPlaylistsRef = useRef(new Map<string, { raw: (typeof playlistsRaw extends (infer T)[] | undefined ? T : never); items: Playlist["items"]; out: Playlist }>());
  const playlists = useMemo<Playlist[]>(() => {
    if (!playlistsRaw) return [];
    const prev = prevPlaylistsRef.current;
    const nextCache = new Map<string, { raw: (typeof playlistsRaw)[number]; items: Playlist["items"]; out: Playlist }>();
    const result = playlistsRaw.map((pl) => {
      const hit = prev.get(pl.id);
      if (hit && hit.raw === pl) {
        let changed = false;
        const items = pl.items.map((it, idx) => {
          const nextOffline = playableOffline(it, cachedIds);
          const prevItem = hit.items[idx] as (typeof it & { offline?: boolean }) | undefined;
          if (prevItem && prevItem.id === it.id && prevItem.offline === nextOffline) return prevItem;
          changed = true;
          return Object.assign({}, it, { offline: nextOffline });
        });
        const out = changed ? { ...pl, items } : hit.out;
        nextCache.set(pl.id, { raw: pl, items: out.items, out });
        return out;
      }
      const items = pl.items.map((it) => Object.assign({}, it, { offline: playableOffline(it, cachedIds) }));
      const out = { ...pl, items };
      nextCache.set(pl.id, { raw: pl, items, out });
      return out;
    });
    prevPlaylistsRef.current = nextCache;
    return result;
  }, [playlistsRaw, cachedIds]);

  const sessions = useSessions(tab === "home" || tab === "stats");
  const events = useEvents(tab === "stats");
  const savedTracks = useSavedTracks(tab === "home" || tab === "tracks");
  const lastPlayed = useLastPlayedStation(tab === "home");

  const p = usePlayerSelector(selectAppPlayer, shallowEqual);
  const stationIndex = useMemo(() => {
    const byId = new Map<string, Station>();
    const byUrl = new Map<string, Station>();
    for (const s of stations) {
      byId.set(s.id, s);
      if (s.url) {
        const key = cleanUrl(s.url);
        if (!byUrl.has(key)) byUrl.set(key, s);
      }
    }
    return { byId, byUrl };
  }, [stations]);
  const savedStation = useMemo<Station | null | undefined>(() => {
    const st = p.station;
    if (!st) return null;
    if (st.id.startsWith("ambient:") || st.id.startsWith("pli:")) return undefined;
    if (!loaded) return undefined;
    const hitById = stationIndex.byId.get(st.id);
    if (hitById) return hitById;
    return st.url ? (stationIndex.byUrl.get(cleanUrl(st.url)) ?? null) : null;
  }, [p.station, stationIndex, loaded]);
  const dropCtxRef = useRef({ tab, openPlaylistId: null as string | null, playlists });
  const handleDroppedAudioFiles = useCallback(async (files: File[]) => {
    const { addLocalFiles } = await import("./lib/localFiles");
    const { items, skipped } = await addLocalFiles(files);
    if (!items.length) return;
    const { tab: curTab, openPlaylistId: curOpenId, playlists: curPlaylists } = dropCtxRef.current;
    if (curTab === "playlists" && curOpenId && curPlaylists.some((x) => x.id === curOpenId)) {
      const added = await addItems(curOpenId, items);
      toast(`Добавлено файлов: ${added}${skipped ? ` (пропущено: ${skipped})` : ""}`, "ok");
      return;
    }
    const existing = curPlaylists.find((x) => x.name === "Свои песни" && !x.follow);
    if (existing) {
      const added = await addItems(existing.id, items);
      toast(`Добавлено в «Свои песни»: ${added}`, "ok", {
        label: "Открыть",
        run: () => {
          setOpenPlaylistId(existing.id);
          setTab("playlists");
        },
      });
    } else {
      const created = await createPlaylist("Свои песни", items, { desc: "Аудиофайлы с этого устройства" });
      toast(`Создан плейлист «Свои песни» (${items.length})`, "ok", {
        label: "Открыть",
        run: () => {
          setOpenPlaylistId(created.id);
          setTab("playlists");
        },
      });
    }
  }, [setTab]);
  const dragging = useFileDrop(handleDroppedAudioFiles);
  const pickerReq = usePicker();
  // модалка релиза играет сама — мини-остров прячется, чтобы звук не «двоился» в UI
  const inlinePlayerOpen = useInlinePlayer();
  const offlineOffer = useOfflineOffer();
  const recoveryOffer = useRecoveryOffer();

  /** Персональные семена «Микса»: жанры избранных/недавних станций → жанры Audius. */
  const feedPersonal = useMemo(() => buildPersonalSeeds(stations)?.music, [stations]);

  const [stageOpen, setStageOpen] = useState(false);
  const [globeOpen, setGlobeOpen] = useState(() => !!initialRoute.globe);
  const [globeQuery, setGlobeQuery] = useState<string | undefined>(undefined);
  const [feedSearch, setFeedSearch] = useState<{ q: string; nonce: number } | null>(null);
  /** Поиск исполнителя играющего/сохранённого трека в ленте: открывает «Найти» с запросом. */
  const openFeedSearch = useCallback((q: string) => {
    setStageOpen(false);
    setFeedSearch({ q, nonce: Date.now() });
    setTab("discover");
  }, [setTab]);
  const openGlobe = useCallback((query?: string) => {
    setGlobeQuery(query);
    setGlobeOpen(true);
  }, []);
  const closeGlobe = useCallback(() => setGlobeOpen(false), []);
  /** Глобус — overlay-шаг истории: системный «назад» закрывает его, а не отматывает вкладку под ним. */
  useOverlayStep(globeOpen, closeGlobe, { redo: () => setGlobeOpen(true) });
  const [origin, setOrigin] = useState<DOMRect | null>(null);
  const [eqOpen, setEqOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [addChoiceOpen, setAddChoiceOpen] = useState(false);
  const [editing, setEditing] = useState<Station | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [menuStation, setMenuStation] = useState<Station | null>(null);
  const [qrStation, setQrStation] = useState<Station | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const closeCmd = useCallback(() => setCmdOpen(false), []);
  useOverlayStep(cmdOpen, closeCmd);
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.code === "KeyK" || e.key.toLowerCase() === "k" || e.key.toLowerCase() === "л")) {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [accountOpen, setAccountOpen] = useState(false);
  const [previewOffline, setPreviewOffline] = useState(false);
  const [previewRecovery, setPreviewRecovery] = useState(false);
  const [openPlaylistId, setOpenPlaylistId] = useState<string | null>(() => {
    if (initialRoute.playlistId) return initialRoute.playlistId;
    const id = safeStorage.getSession("pr.openPlaylist");
    if (id) safeStorage.removeSession("pr.openPlaylist");
    return id;
  });
  dropCtxRef.current = { tab, openPlaylistId, playlists };
  const [installDismissed, setInstallDismissed] = useState(() => safeStorage.getItem("pr.installDismissed") === "1");

  const restored = useRef(false);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    initBackNav(() => toast("Нажмите «назад» ещё раз, чтобы закрыть приложение", "info"));
    player.setDialogOpenCheck(() => Boolean(document.querySelector('[role="dialog"]:not([data-closing="true"])')));
    player.setSurpriseRefill((excludeId, excludeUrl) => import("./lib/surprise").then((m) => m.surpriseFromCatalog(excludeId, excludeUrl)));

    // Прогреваем только чанк полноэкранного плеера в простое, чтобы он открывался и после ухода в офлайн.
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let cancelled = false;
    const warmStage = () => {
      if (cancelled) return;
      const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
      if (conn?.saveData || /(^|-)(slow-)?2g|3g$/i.test(conn?.effectiveType ?? "")) return;
      void loadStage();
      void loadCatalog();
      void loadPlaylists();
      void loadSettings();
    };
    let disarm: (() => void) | undefined;
    const arm = () => {
      if (w.requestIdleCallback) {
        const id = w.requestIdleCallback(warmStage, { timeout: 3000 });
        return () => {
          cancelled = true;
          w.cancelIdleCallback?.(id);
        };
      }
      const timer = window.setTimeout(warmStage, 1200);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    };
    if (document.readyState === "complete") {
      disarm = arm();
      return () => {
        cancelled = true;
        disarm?.();
      };
    }
    const onLoad = () => {
      if (!cancelled) disarm = arm();
    };
    window.addEventListener("load", onLoad, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener("load", onLoad);
      disarm?.();
    };
  }, []);

  const prefetchedTabsRef = useRef(new Set<string>());
  const prefetchTab = useCallback((id: string) => {
    if (prefetchedTabsRef.current.has(id)) return;
    prefetchedTabsRef.current.add(id);
    if (id === "catalog") void loadCatalog();
    else if (id === "playlists") void loadPlaylists();
    else if (id === "tracks") void loadTracks();
    else if (id === "discover") void loadDiscover();
    else if (id === "stats") void loadStats();
    else if (id === "settings") void loadSettings();
  }, []);

  // Аудит v2 A11Y-09: единый эффект заголовка документа (играющий трек не затирается сменой вкладки и наоборот)
  useEffect(() => {
    if (p.station && p.status === "playing") {
      document.title = p.meta?.title
        ? `▶ ${p.meta.title} · ${p.station.name} — Pocket Radio`
        : `▶ ${p.station.name} — Pocket Radio`;
      return;
    }
    const label = NAV.find((t) => t.id === tab)?.label;
    document.title = label ? `${label} — Pocket Radio` : "Pocket Radio — интернет-радио в кармане";
  }, [tab, p.station, p.status, p.meta]);

  useLayoutEffect(() => {
    registerMainScroller(mainRef.current);
    return () => registerMainScroller(null);
  }, []);

  const prevTab = useRef(tab);
  useLayoutEffect(() => {
    scrollMainToTop("instant");
    if (prevTab.current !== tab) {
      prevTab.current = tab;
      setStageOpen(false);
      setGlobeOpen(false);
      window.dispatchEvent(new Event("pr:tabchange"));
    }
  }, [tab]);

  // Динамический оттенок Tint по текущей станции + управление Web Audio спектром для динамического фона
  const currentStationName = p.station?.name ?? null;
  useEffect(() => {
    setStationHue(currentStationName ? hueOf(currentStationName) : null);
  }, [currentStationName]);

  // Тихий прогрев первых 16 значков каталога в idle-время
  useEffect(() => {
    if (!loaded || !stations.length) return;
    const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(() => preloadArtwork(stations, 16), { timeout: 2500 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(() => preloadArtwork(stations, 16), 900);
    return () => window.clearTimeout(t);
  }, [loaded, stations]);

  // Каталог → движок плеера + автозапуск при старте
  useEffect(() => {
    if (!loaded) return;
    player.setCatalog(stations);
    if (!restored.current) {
      restored.current = true;
      void player.restore().then(() => {
        const restoredStation = player.getState().station;
        if (!restoredStation) return;
        if (getAppPrefs().autoplay) {
          void player.resume();
          return;
        }
        // Аудит H-4: после перезагрузки станция восстанавливается в паузе — без подсказки
        // это неотличимо от «просто выбранной». Один тап «Продолжить» вместо поисков ▶.
        if (!restoredStation.id.startsWith("ambient:")) {
          toast(`Продолжить: «${restoredStation.name}»?`, "info", {
            label: "Слушать",
            run: () => void player.resume(),
          }, "restore-continue");
        }
      });
    }
  }, [stations, loaded]);

  // Фоновое обогащение старых станций из Radio Browser: дозаполняем logo/homepage,
  // чтобы Cover подбирал иконку «по адресу» (stationLogoFallback). Один заход за сессию,
  // с задержкой — чтобы не соревноваться со стартовой загрузкой.
  const enrichedRef = useRef(false);
  useEffect(() => {
    if (!loaded || !online || enrichedRef.current) return;
    const want = stations.filter((s) => (!s.logo || !s.homepage) && !!s.url);
    if (!want.length) return;
    enrichedRef.current = true;
    window.setTimeout(() => {
      void import("./lib/radiobrowser").then((m) => m.enrichStationMeta(want)).then((updates) => {
        const now = Date.now();
        const syncIds = new Map(want.map((s) => [s.id, s.syncId ?? s.id] as const));
        void Promise.all(
          updates.map((u) => {
            const patch: { logo?: string; homepage?: string; updatedAt: number } = { updatedAt: now };
            if (u.logo) patch.logo = u.logo;
            if (u.homepage) patch.homepage = u.homepage;
            return db.stations.update(u.id, patch).then((updated) => {
              // Логотип и сайт, найденные в мировом каталоге, — часть документа станции:
              // помечаем синк, чтобы они уехали в облако и на другие устройства.
              if (updated) markSyncKey(stationDocKey(syncIds.get(u.id) ?? u.id));
            });
          })
        );
      });
    }, 5000);
  }, [loaded, online, stations]);

  // Сверка офлайн-кэша с IndexedDB
  useEffect(() => {
    if (loaded) void reconcileOfflineCache();
  }, [auth.scope, loaded]);

  // Облачная синхронизация — модуль sync (с полным набором облачных доков) грузим лениво:
  // на старте он нужен только вошедшим пользователям.
  const syncUserId = auth.user?.id ?? null;
  useEffect(() => {
    if (!syncUserId) return;
    let stop: (() => void) | null = null;
    let dead = false;
    void import("./lib/sync").then((m) => {
      if (dead || !m.syncAvailable()) return;
      stop = m.startSync(syncUserId);
    });
    return () => {
      dead = true;
      stop?.();
    };
  }, [syncUserId, auth.scope]);

  /** «Добавить станцию» сначала предлагает поиск в мировом каталоге (концепт first-search). */
  const openAdd = useCallback(() => {
    setAddChoiceOpen(true);
  }, []);

  const openStationForm = useCallback(() => {
    setEditing(null);
    setDraft(null);
    setFormOpen(true);
  }, []);

  const openDraft = useCallback((d: Draft) => {
    setEditing(null);
    setDraft(d);
    setFormOpen(true);
  }, []);

  const openEdit = useCallback((s: Station) => {
    setEditing(s);
    setDraft(null);
    setFormOpen(true);
    setStageOpen(false);
  }, []);

  const handledStationRouteRef = useRef(false);
  useEffect(() => {
    if (!loaded || handledStationRouteRef.current || !initialRoute.stationId) return;
    handledStationRouteRef.current = true;
    const found = stations.find((x) => x.id === initialRoute.stationId || x.syncId === initialRoute.stationId);
    if (found) {
      void player.play(found, [found.id]);
      toast(`Открыта станция «${found.name}»`, "info");
    } else {
      toast("Станция из ссылки не найдена в этом каталоге", "info");
      replaceCurrentUrl(tabToPath("catalog"));
    }
  }, [loaded, initialRoute.stationId, stations]);

  // Обработка ссылок #add=..., #pl=..., #new, #feed, #globe, #continue
  const readHash = useCallback(() => {
    const h = location.hash;
    if (h.startsWith("#pl=")) {
      if (playlistsRaw === undefined) return;
      const shared = parsePlaylistShare(`${location.pathname}${h}`);
      replaceCurrentUrl(shared?.id && playlists.some((x) => x.id === shared.id) ? playlistToPath(shared.id) : location.pathname);
      if (!shared) {
        toast("Не удалось прочитать ссылку на плейлист", "error");
        return;
      }
      const existing = shared.id ? playlists.find((x) => x.id === shared.id) : undefined;
      if (existing) {
        setOpenPlaylistId(existing.id);
        setTab("playlists");
        toast(`Открыт плейлист «${existing.name}»`, "info");
        return;
      }
      const importShared = async () => {
        const created = await createPlaylist(
          shared.name,
          shared.items.map((it) => ({ ...it, addedAt: Date.now() })),
          { desc: shared.desc }
        );
        setOpenPlaylistId(created.id);
        setTab("playlists");
        replaceCurrentUrl(playlistToPath(created.id));
        toast(`Добавлен плейлист «${created.name}»`, "ok");
      };
      toast(`Плейлист «${shared.name}» (${shared.items.length} треков)`, "info", {
        label: "Добавить",
        run: () => void importShared(),
      });
      return;
    }
    if (h.startsWith("#add=")) {
      const d = parseShare(h);
      window.history.replaceState(window.history.state, "", location.pathname + location.search);
      if (d) {
        // Аудит №113: если станция по адресу уже есть в каталоге — предлагаем открыть её, а не дублировать
        const url = d.url ? cleanUrl(d.url) : "";
        const existing = url ? stations.find((x) => cleanUrl(x.url) === url) : undefined;
        if (existing) {
          toast(`Станция уже в каталоге: «${existing.name}»`, "info", {
            label: "Открыть существующую",
            run: () => void player.play(existing, [existing.id]),
          });
          return;
        }
        openDraft(d);
        toast("Станция из ссылки — проверьте данные и сохраните", "info");
      } else {
        toast("Не удалось прочитать ссылку на станцию", "error");
      }
    } else if (h === "#new") {
      window.history.replaceState(window.history.state, "", location.pathname + location.search);
      openAdd();
    } else if (h === "#feed") {
      // PWA-шорткат «Лента»: сразу в «Найти → Лента»
      window.history.replaceState(window.history.state, "", location.pathname + location.search);
      setTab("discover");
    } else if (h === "#globe") {
      // PWA-шорткат «Планета»: глобус эфира
      window.history.replaceState(window.history.state, "", location.pathname + location.search);
      openGlobe();
    } else if (h === "#continue" && player.getState().station) {
      // PWA-шорткат «Продолжить эфир»: восстановленная станция — сразу играть
      window.history.replaceState(window.history.state, "", location.pathname + location.search);
      if (player.getState().status !== "playing") void player.resume();
    }
  }, [openAdd, openDraft, stations, playlists, playlistsRaw, setTab, openGlobe]);

  useEffect(() => {
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, [readHash]);

  // Переход в «Плейлисты» из уведомлений и плеера
  useEffect(() => {
    const onGoto = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id ?? safeStorage.getSession("pr.openPlaylist");
      if (id) {
        safeStorage.removeSession("pr.openPlaylist");
        setOpenPlaylistId(id);
      }
      setStageOpen(false);
      setTab("playlists");
    };
    window.addEventListener("pr:goto", onGoto);
    return () => window.removeEventListener("pr:goto", onGoto);
  }, [setTab]);

  useHotkeys({
    openAdd,
    openHelp: () => setHelpOpen(true),
    goTab: setTab,
    back: nav.back,
    forward: nav.forward,
    togglePanel: () => {
      if (player.getState().station) setStageOpen((v) => !v);
    },
  });

  const onPlay = useCallback((s: Station, queue: string[], sourceContext?: PlayerSourceContext) => {
    const ids = queue.length ? queue : [s.id];
    const cur = player.getState();
    if (cur.station?.id === s.id && cur.status !== "error" && cur.status !== "idle") {
      if (sourceContext) player.updateSourceContext(sourceContext, ids);
      player.toggle();
    } else {
      void player.play(s, ids, sourceContext ? { sourceContext } : undefined);
    }
  }, []);

  const [surpriseBusy, setSurpriseBusy] = useState(false);

  const onSurprise = useCallback(() => {
    const playShuffledLocal = (excludeId?: string) => {
      if (!stations.length) return;
      const shuffledIds = player.shuffleQueue(stations);
      const ordered = excludeId && shuffledIds.length > 1
        ? [...shuffledIds.filter((id) => id !== excludeId), ...shuffledIds.filter((id) => id === excludeId)]
        : shuffledIds;
      const pick = stations.find((s) => s.id === ordered[0]) ?? stations[0];
      void player.play(pick, ordered, { sourceContext: { kind: "surprise", title: "Случайная из каталога" } });
      toast(`Подключаем «${pick.name}»…`, "info", undefined, "player-skip");
    };
    const curHero =
      p.station ??
      stations.filter((s) => s.lastPlayedAt).sort((a, b) => b.lastPlayedAt! - a.lastPlayedAt!)[0] ??
      stations.find((s) => s.favorite) ??
      stations[0];

    const browserOnline = typeof navigator === "undefined" || navigator.onLine !== false;
    if (online || browserOnline) {
      setSurpriseBusy(true);
      toast("Ищем случайную станцию…", "info", undefined, "player-skip");
      void import("./lib/surprise").then((m) => m.surpriseFromCatalog(curHero?.id, curHero?.url))
        .then(({ pick, queue }) => {
          void player.play(pick, queue, { sourceContext: { kind: "surprise", title: "Случайный эфир" } });
          toast(`Подключаем «${pick.name}»…`, "info", undefined, "player-skip");
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : "";
          const isStaleChunk = /dynamically imported module|importing a module script|chunkloaderror|loading chunk/i.test(msg);
          if (isStaleChunk) {
            toast(
              "Вышло обновление приложения — перезагрузите страницу",
              "error",
              { label: "Обновить", run: () => window.location.reload() },
              "player-skip"
            );
          } else if (stations.length) {
            toast(
              "Не удалось загрузить случайную станцию из мирового каталога",
              "error",
              { label: "Из моих", run: () => playShuffledLocal(curHero?.id) },
              "player-skip"
            );
          } else {
            toast("Не удалось получить случайную станцию", "error", undefined, "player-skip");
          }
        })
        .finally(() => setSurpriseBusy(false));
    } else if (stations.length) {
      toast(
        "Нет интернета — мировой каталог недоступен",
        "info",
        { label: "Из моих", run: () => playShuffledLocal(curHero?.id) },
        "player-skip"
      );
    } else {
      toast("Нет интернета — добавьте станции или включите эмбиент", "info");
    }
  }, [online, p.station, stations]);

  const onDemo = useCallback(() => {
    void import("./lib/starter").then((m) => m.installStarter()).then((added) => {
      if (added > 0) {
        toast(`Добавлено стартовых станций: ${added}`, "ok");
      } else {
        safeStorage.setItem("radio.discoverTab", "packs");
        setTab("discover");
      }
    });
  }, [setTab]);

  /** Сценарий «нашёл с главной»: разовый handoff в «Поиск станций» (E0–E1 концепта first-search). */
  const openFind = useCallback((payload?: { q?: string; tag?: string; country?: string }) => {
    if (payload && Object.keys(payload).length) safeStorage.setItem("pr.pendingSearch", JSON.stringify(payload));
    else safeStorage.removeItem("pr.pendingSearch");
    safeStorage.setItem("radio.discoverTab", "search");
    setTab("discover");
  }, [setTab]);

  const onScanned = useCallback(
    (text: string) => {
      setScanOpen(false);
      const sharedPl = parsePlaylistShare(text);
      if (sharedPl) {
        const existing = sharedPl.id ? playlists.find((x) => x.id === sharedPl.id) : undefined;
        if (existing) {
          setOpenPlaylistId(existing.id);
          setTab("playlists");
          replaceCurrentUrl(playlistToPath(existing.id));
          toast(`Открыт плейлист «${existing.name}»`, "ok");
          return;
        }
        toast(`Плейлист «${sharedPl.name}» (${sharedPl.items.length} треков)`, "info", {
          label: "Добавить",
          run: () => {
            void (async () => {
              const created = await createPlaylist(
                sharedPl.name,
                sharedPl.items.map((it) => ({ ...it, addedAt: Date.now() })),
                { desc: sharedPl.desc }
              );
              setOpenPlaylistId(created.id);
              setTab("playlists");
              replaceCurrentUrl(playlistToPath(created.id));
              toast(`Добавлен плейлист «${created.name}»`, "ok");
            })();
          },
        });
        return;
      }
      if (/\/(?:playlists|station)\//i.test(text)) {
        const route = parseAppRoute(text);
        if (route.playlistId) {
          const existing = playlists.find((x) => x.id === route.playlistId);
          if (existing) {
            setOpenPlaylistId(existing.id);
            setTab("playlists");
            replaceCurrentUrl(playlistToPath(existing.id));
            toast(`Открыт плейлист «${existing.name}»`, "ok");
            return;
          }
          toast("Плейлист из QR не найден на этом устройстве", "info");
          return;
        }
        if (route.stationId) {
          const found = stations.find((x) => x.id === route.stationId || x.syncId === route.stationId);
          if (found) {
            setTab("catalog");
            void player.play(found, [found.id]);
            toast(`Открыта станция «${found.name}»`, "ok");
            return;
          }
          toast("Станция из QR не найдена на этом устройстве", "info");
          return;
        }
      }
      const d = parseShare(text);
      if (!d) {
        toast("В QR-коде нет станции, плейлиста или адреса потока", "error");
        return;
      }
      openDraft(d);
      toast("QR прочитан — проверьте данные", "ok");
    },
    [openDraft, playlists, stations, setTab]
  );

  const handleInstall = useCallback(() => {
    if (inst.canInstall) {
      void inst.install();
    } else {
      toast(installManualHint(), "info", copyAddressAction());
    }
  }, [inst]);

  const matchedPlaylist = useMemo(() => {
    if (p.sourcePlaylistId) return playlists.find((x) => x.id === p.sourcePlaylistId) ?? null;
    if (p.station?.id.startsWith("pli:")) {
      const itemId = p.station.id.slice(4);
      return playlists.find((pl) => pl.items.some((it) => it.id === itemId)) ?? null;
    }
    return null;
  }, [p.sourcePlaylistId, p.station?.id, playlists]);

  const activeStation = useMemo<Station | null>(() => {
    if (!p.station) return null;
    const itemLogo =
      p.station.id.startsWith("pli:") && matchedPlaylist
        ? matchedPlaylist.items.find((it) => it.id === p.station!.id.slice(4))?.logo
        : undefined;
    const playlistLogo = matchedPlaylist?.cover || matchedPlaylist?.follow?.art;
    const resolvedLogo = savedStation?.logo || p.station.logo || itemLogo || playlistLogo;
    if (savedStation) {
      return {
        ...p.station,
        favorite: savedStation.favorite,
        name: savedStation.name,
        logo: resolvedLogo,
        tags: savedStation.tags,
      };
    }
    if (resolvedLogo && resolvedLogo !== p.station.logo) {
      return { ...p.station, logo: resolvedLogo };
    }
    return p.station;
  }, [p.station, savedStation, matchedPlaylist]);

  const isPreview = useMemo(() => {
    if (!p.station) return false;
    if (p.station.id.startsWith("pli:") || p.station.id.startsWith("ambient:")) return false;
    if (p.fallback) return false;
    return savedStation === null;
  }, [p.station, p.fallback, savedStation]);

  const queueStations = useMemo<Station[]>(() => {
    if (!stageOpen || !p.station) return EMPTY_STATIONS;
    const all = player.queueItems();
    if (all.length <= 1) return EMPTY_STATIONS;
    const playlistLogo = matchedPlaylist?.cover || matchedPlaylist?.follow?.art;
    const enrich = (st: Station) =>
      !st.logo && st.id.startsWith("pli:") && playlistLogo ? { ...st, logo: playlistLogo } : st;
    const idx = all.findIndex((x) => x.id === p.station?.id);
    const ordered = idx < 0 ? all : [...all.slice(idx + 1), ...all.slice(0, idx)];
    return playlistLogo ? ordered.map(enrich) : ordered;
    // p.queue triggers recomputation when the engine mutates its internal queue array
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageOpen, p.station, p.queue, matchedPlaylist]);

  const sourceLabel = useMemo(() => {
    if (p.fallback) return p.fallback.kind === "ambient" ? p.fallback.title : `Офлайн · ${p.fallback.title}`;
    if (matchedPlaylist) return `Плейлист «${matchedPlaylist.name}»`;
    if (p.sourcePlaylistId) return "Плейлист";
    if (p.sourceContext) return p.sourceContext.title;
    if (p.station?.id.startsWith("pli:")) return "Плейлист";
    if (p.station?.id.startsWith("ambient:")) return "Фоновая сцена";
    if (isPreview) return "Предпросмотр · Найти";
    return "Каталог";
  }, [p.fallback, matchedPlaylist, p.sourcePlaylistId, p.sourceContext, p.station?.id, isPreview]);

  /** Похожие станции для Stage: тот же жанр/город/страна/теги, кроме текущей и уже стоящей в очереди. */
  const similarStations = useMemo<Station[]>(() => {
    const cur = activeStation;
    if (!stageOpen || !cur) return EMPTY_STATIONS;
    const tags = new Set((cur.tags ?? []).map((t) => t.toLowerCase()).filter(Boolean));
    const genre = (cur.genre ?? "").trim().toLowerCase();
    const city = (cur.city ?? "").trim().toLowerCase();
    const country = (cur.country ?? "").trim().toLowerCase();
    const score = (s: Station): number => {
      if (s.id === cur.id) return 0;
      if (s.kind === "vod" || cur.kind === "vod") return 0;
      let n = 0;
      if (genre && (s.genre ?? "").trim().toLowerCase() === genre) n += 3;
      if (tags.size) n += (s.tags ?? []).filter((t) => tags.has(t.toLowerCase())).length;
      if (city && (s.city ?? "").trim().toLowerCase() === city) n += 2;
      if (country && (s.country ?? "").trim().toLowerCase() === country) n += 1;
      return n;
    };
    return stations
      .map((s) => ({ s, n: score(s) }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n || (b.s.lastPlayedAt ?? 0) - (a.s.lastPlayedAt ?? 0) || b.s.plays - a.s.plays)
      .slice(0, 8)
      .map((x) => x.s);
  }, [stageOpen, activeStation, stations]);

  const handleGoSource = useCallback(() => {
    setStageOpen(false);
    if (matchedPlaylist) {
      setOpenPlaylistId(matchedPlaylist.id);
      setTab("playlists");
      return;
    }
    if (p.sourcePlaylistId || p.station?.id.startsWith("pli:")) {
      setTab("playlists");
      return;
    }
    if (p.sourceContext || isPreview) {
      setTab("discover");
      return;
    }
    if (p.station?.id.startsWith("ambient:")) {
      setTab("settings");
      return;
    }
    setTab("catalog");
  }, [matchedPlaylist, p.sourcePlaylistId, p.station?.id, p.sourceContext, isPreview, setTab]);

  const playStatus: PlayStatus = toPlayStatus(p.status);

  const sharedSnap: SharedPlayerSnap = useMemo(
    () => ({
      station: activeStation,
      status: playStatus,
      meta: p.meta ?? null,
      isLive: p.isLive,
      queue: queueStations,
      preview: isPreview,
      sourceLabel,
    }),
    [activeStation, playStatus, p.meta, p.isLive, queueStations, isPreview, sourceLabel]
  );

  const globePlayer = useMemo(
    () => ({ station: activeStation, status: playStatus }),
    [activeStation, playStatus]
  );

  const actions: PlayerActions = useMemo(
    () => ({
      toggle: () => player.toggle(),
      next: () => player.step(1),
      prev: () => player.step(-1),
      seekBy: (sec: number) => player.skip(sec),
      seekTo: (sec: number) => player.seek(sec),
      setVolume: (v: number) => player.setVolume(v),
      toggleMute: () => player.toggleMute(),
      setRate: (r: number) => player.setRate(r),
      jumpToLive: () => player.jumpToLive(),
      seekBehindLive: (behindSec: number) => player.seekBehindLive(behindSec),
      setSleep: (m: number | null) => player.setSleep(m),
      toggleFavorite: () => {
        if (activeStation) void toggleFavoriteAny(activeStation);
      },
      retry: () => {
        const cur = player.getState();
        if (cur.station) {
          void player.play(cur.station, cur.queue, {
            sourcePlaylistId: cur.sourcePlaylistId,
            sourceContext: cur.sourceContext,
          });
        }
      },
      close: () => player.stop(),
    }),
    [activeStation]
  );

  // Лёгкая фоновая проверка свежих выпусков подписок на подкасты (только JSON-метаданные, без загрузки MP3 по умолчанию)
  useEffect(() => {
    if (!online) return;
    const t = window.setTimeout(() => {
      void checkDuePodcastFollows({ dataSaver: player.getState().dataSaver });
    }, 4500);
    return () => window.clearTimeout(t);
  }, [online]);

  useEffect(() => {
    if (!openPlaylistId) return;
    const pl = playlists.find((x) => x.id === openPlaylistId);
    if (pl?.follow?.unseenIds?.length) {
      void markFollowEpisodesSeen(pl.id);
    }
  }, [openPlaylistId, playlists]);

  const stationUrlSet = useMemo(() => new Set(stations.map((s) => cleanUrl(s.url))), [stations]);

  const isAddedDraft = useCallback(
    (d: Draft) => (d.url ? stationUrlSet.has(cleanUrl(d.url)) : false),
    [stationUrlSet]
  );

  const handleAddDrafts = useCallback((drafts: Draft[]) => {
    void addMany(drafts).then((added) => {
      toast(added ? `Добавлено в каталог: ${added}` : "Все выбранные станции уже в каталоге", added ? "ok" : "info");
    });
  }, []);

  const handleToggleDraft = useCallback(
    (d: Draft) => {
      const targetUrl = d.url ? cleanUrl(d.url) : "";
      const existing = stations.find((s) => (d.id && s.id === d.id) || (targetUrl && cleanUrl(s.url) === targetUrl));
      if (existing) {
        if (player.getState().station?.id === existing.id) {
          player.setEphemeral([existing]);
        }
        void deleteStation(existing.id).then(() => {
          toast(`«${existing.name}» убрана из каталога`, "info", {
            label: "Вернуть",
            run: () => void restoreStation(existing),
          });
        });
      } else {
        void addMany([d]).then((added) => {
          if (added) toast(`«${d.name ?? "Станция"}» добавлена в каталог`, "ok");
        });
      }
    },
    [stations]
  );

  const handlePreviewDraft = useCallback(
    (d: Draft, list?: Draft[], sourceTitle?: string) => {
      const url = d.url;
      const targetUrl = url ? cleanUrl(url) : "";
      const cur = player.getState();
      if (
        cur.station &&
        cur.status !== "idle" &&
        cur.status !== "error" &&
        ((d.id && cur.station.id === d.id) || (targetUrl && cleanUrl(cur.station.url) === targetUrl))
      ) {
        player.toggle();
        return;
      }
      const rawPool = list && list.length ? list : [d];
      let picked: Station | undefined;
      const pool = rawPool.map((item) => {
        const u = item.url ? cleanUrl(item.url) : "";
        const ex = stations.find((s) => (item.id && s.id === item.id) || (u && cleanUrl(s.url) === u));
        const built = ex ?? draftToStation(item);
        if (!picked && (item === d || (item.id && item.id === d.id) || (targetUrl && u === targetUrl))) {
          picked = built;
        }
        return built;
      });
      const st = picked ?? (targetUrl ? stations.find((s) => cleanUrl(s.url) === targetUrl) : undefined) ?? draftToStation(d);
      if (!pool.some((x) => x.id === st.id)) pool.unshift(st);
      player.setEphemeral(pool);
      const queue = pool.map((x) => x.id);
      const ctxKind = sourceTitle === "Случайные станции" ? "surprise" : "collection";
      onPlay(st, queue, sourceTitle ? { kind: ctxKind, title: sourceTitle } : undefined);
    },
    [stations, onPlay]
  );

  const viewProps: ViewProps = useMemo(
    () => ({
      stations,
      online,
      cachedIds,
      onPlay: (s: Station, q: string[]) => onPlay(s, q),
      onMore: setMenuStation,
      onAdd: openAdd,
      onScan: () => setScanOpen(true),
      onDemo,
      go: setTab,
      nowId: activeStation?.id ?? null,
      nowPlaying: playStatus === "playing" || playStatus === "loading",
      onFav: (s: Station) => void toggleFavoriteAny(s),
    }),
    [stations, online, cachedIds, onPlay, openAdd, onDemo, setTab, activeStation?.id, playStatus]
  );

  const openAccountOrAuth = useCallback(() => {
    if (auth.user) setAccountOpen(true);
    else onOpenAuth();
  }, [auth.user, onOpenAuth]);

  const handleDeleteStation = useCallback(
    async (s: Station) => {
      const target = stations.find((x) => x.id === s.id || (!!s.url && cleanUrl(x.url) === cleanUrl(s.url))) ?? s;
      const cur = player.getState().station;
      if (cur && (cur.id === target.id || (!!target.url && cleanUrl(cur.url) === cleanUrl(target.url)))) {
        player.stop();
      }
      await animateDelete(stationDeleteKey(target.id), async () => {
        await deleteStation(target.id);
        toast(`«${target.name}» удалена`, "info", {
          label: "Вернуть",
          run: () => void restoreStation(target),
        });
      });
    },
    [stations]
  );

  const handleClearStations = useCallback(() => {
    player.stop();
    const ids = stations.map((s) => s.id);
    if (!ids.length) return;
    void animateDelete(
      ids.map(stationDeleteKey),
      async () => {
        const removed = await deleteStationsReturn(ids);
        if (!removed.length) return;
        toast(`Каталог очищен (${removed.length})`, "info", {
          label: "Вернуть",
          run: () => void restoreStations(removed),
        });
      },
      { staggerMs: 28 }
    );
  }, [stations]);

  const handleFavMany = useCallback(async (ids: string[], fav: boolean) => {
    await setFavoriteMany(ids, fav);
    toast(fav ? `В избранное: ${ids.length}` : `Убрано из избранного: ${ids.length}`, "ok");
  }, []);

  const handlePlayPlaylistItem = useCallback((pl: Playlist, item?: PlaylistItem, shuffle?: boolean) => {
    if (!shuffle) {
      const cur = player.getState();
      if (cur.station && cur.status !== "idle" && cur.status !== "error") {
        if (item) {
          if (cur.station.id === `pli:${item.id}`) {
            player.toggle();
            return;
          }
        } else {
          const inThisPlaylist =
            cur.sourcePlaylistId === pl.id ||
            pl.items.some((it) => cur.station?.id === `pli:${it.id}`);
          if (inThisPlaylist) {
            player.toggle();
            return;
          }
        }
      }
    }
    void playPlaylist(pl, { startId: item?.id, shuffle });
  }, []);

  const handleSavePlaylist = useCallback(async (d: { id?: string; name: string; desc: string; cover?: string | null }) => {
    if (d.id) {
      await updatePlaylist(d.id, { name: d.name, desc: d.desc, cover: d.cover === null ? undefined : d.cover });
      toast("Плейлист обновлён", "ok");
    } else {
      const created = await createPlaylist(d.name, [], { desc: d.desc, cover: d.cover ?? undefined });
      setOpenPlaylistId(created.id);
      toast(`Создан плейлист «${created.name}»`, "ok");
    }
  }, []);

  const handleDeletePlaylist = useCallback(
    async (id: string) => {
      const target = playlists.find((x) => x.id === id);
      const wasOpen = openPlaylistId === id;
      if (wasOpen) setOpenPlaylistId(null);
      // Если удаление вызвано изнутри открытого плейлиста, даём сетке плейлистов 70 мс на рендер,
      // чтобы пользователь увидел моушн-распад самой карточки плейлиста.
      if (wasOpen) await new Promise<void>((r) => window.setTimeout(r, 70));
      await animateDelete(playlistDeleteKey(id), async () => {
        await deletePlaylist(id);
        if (target) {
          toast(`Плейлист «${target.name}» удалён`, "info", {
            label: "Вернуть",
            run: () => void restorePlaylist(target),
          });
        }
      });
    },
    [playlists, openPlaylistId]
  );

  const nowItemId = useMemo(() => {
    const id = activeStation?.id;
    return id && id.startsWith("pli:") ? id.slice(4) : null;
  }, [activeStation?.id]);

  const handleOpenStage = useCallback((rect: DOMRect) => {
    setOrigin(rect);
    setStageOpen(true);
  }, []);
  const handleOpenEqualizer = useCallback(() => setEqOpen(true), []);
  const handleOpenScan = useCallback(() => setScanOpen(true), []);
  const handleOpenHelp = useCallback(() => setHelpOpen(true), []);
  const handleOpenMore = useCallback(() => setMoreOpen(true), []);
  const prefetchStage = useCallback(() => {
    void loadStage();
  }, []);
  const handleAddToCatalog = useCallback((s: Station) => {
    void saveToLibrary(s).then(() => toast(`«${s.name}» добавлена в каталог`, "ok"));
  }, []);
  const handleRemoveFromCatalog = useCallback((s: Station) => {
    if (player.getState().station?.id === s.id) player.setEphemeral([s]);
    void animateDelete(stationDeleteKey(s.id), async () => {
      await deleteStation(s.id);
      toast(`«${s.name}» убрана из каталога`, "info", {
        label: "Вернуть",
        run: () => void restoreStation(s),
      });
    });
  }, []);
  const handleOpenPlaylistFromHome = useCallback((id: string) => {
    setOpenPlaylistId(id);
    setTab("playlists");
  }, [setTab]);
  const handlePlayPlaylistFromHome = useCallback((pl: Playlist) => handlePlayPlaylistItem(pl), [handlePlayPlaylistItem]);
  const savedTracksRef = useRef(savedTracks);
  savedTracksRef.current = savedTracks;
  const playlistsRef = useRef(playlists);
  playlistsRef.current = playlists;
  const handleRemoveTrackById = useCallback((id: number) => {
    const snap = savedTracksRef.current.find((t) => t.id === id);
    void animateDelete(savedTrackDeleteKey(id), async () => {
      await removeTrack(id);
      if (snap) {
        const { id: _id, ts: _ts, ...rest } = snap;
        void _id;
        void _ts;
        toast(`«${snap.title}» удалён из треков`, "info", {
          label: "Вернуть",
          run: () => void saveTrack(rest),
        });
      }
    });
  }, []);
  const handleOpenGlobeDefault = useCallback(() => openGlobe(), [openGlobe]);
  const handleSearchGlobe = useCallback((query: string) => openGlobe(query), [openGlobe]);
  const handleDeleteCatalogStations = useCallback((ids: string[]) => {
    const curId = player.getState().station?.id;
    if (curId && ids.includes(curId)) player.stop();
    void animateDelete(
      ids.map(stationDeleteKey),
      async () => {
        // UX-пакет: массовое удаление без ConfirmDialog, но с откатом — тост «Вернуть»
        const removed = await deleteStationsReturn(ids);
        toast(`Удалено станций: ${ids.length}`, "info", {
          label: "Вернуть",
          run: () => void restoreStations(removed),
        });
      },
      { staggerMs: 42 }
    );
  }, []);
  const handleFavManyCb = useCallback((ids: string[], fav: boolean) => {
    void handleFavMany(ids, fav);
  }, [handleFavMany]);
  const handleSavePlaylistCb = useCallback((d: { id?: string; name: string; desc: string; cover?: string | null }) => {
    void handleSavePlaylist(d);
  }, [handleSavePlaylist]);
  const handleDeletePlaylistCb = useCallback((id: string) => {
    void handleDeletePlaylist(id);
  }, [handleDeletePlaylist]);
  const handleRemovePlaylistItem = useCallback((plId: string, itemId: string) => {
    const pl = playlistsRef.current.find((x) => x.id === plId);
    const snap = pl?.items.find((x) => x.id === itemId);
    void animateDelete(playlistItemDeleteKey(plId, itemId), async () => {
      await removeItem(plId, itemId);
      if (snap) {
        toast(`«${snap.title}» убран из плейлиста`, "info", {
          label: "Вернуть",
          run: () => void addItems(plId, [snap]),
        });
      }
    });
  }, []);
  const handleMovePlaylistItem = useCallback((plId: string, itemId: string, dir: -1 | 1) => {
    void moveItem(plId, itemId, dir);
  }, []);
  const stationsRef = useRef(stations);
  stationsRef.current = stations;
  const handleStatsPlayStation = useCallback((s: Station) => {
    onPlay(s, stationsRef.current.map((x) => x.id));
  }, [onPlay]);
  const handleGoCatalog = useCallback(() => setTab("catalog"), [setTab]);
  const handleShowOfflinePreview = useCallback(() => setPreviewOffline(true), []);
  const handleShowRecoveryPreview = useCallback(() => setPreviewRecovery(true), []);

  const eqEverOpen = useLatchedOpen(eqOpen);
  const globeEverOpen = useLatchedOpen(globeOpen);
  const formEverOpen = useLatchedOpen(formOpen);
  const qrEverOpen = useLatchedOpen(!!qrStation);
  const scanEverOpen = useLatchedOpen(scanOpen);
  const helpEverOpen = useLatchedOpen(helpOpen);
  const accountEverOpen = useLatchedOpen(accountOpen);
  const menuEverOpen = useLatchedOpen(!!menuStation);
  const chooserEverOpen = useLatchedOpen(addChoiceOpen);
  const pickerEverOpen = useLatchedOpen(!!pickerReq);
  const offlineEverOpen = useLatchedOpen(!!offlineOffer || previewOffline);
  const recoveryEverOpen = useLatchedOpen(!!recoveryOffer || previewRecovery);

  const showInstallBanner = !installDismissed && inst.canInstall && !inst.installed;
  const fallbackAmbientTitle = p.fallback?.kind === "ambient" ? p.fallback.title.replace(/^(?:Генеративный\s+)?эмбиент\s*·\s*/i, "") : null;

  const banner = fallbackAmbientTitle ? (
    <OfflineBanner scene={fallbackAmbientTitle} onReturn={() => void resilience.returnToBroadcast()} />
  ) : showInstallBanner ? (
    <InstallBanner
      onInstall={handleInstall}
      onDismiss={() => {
        safeStorage.setItem("pr.installDismissed", "1");
        setInstallDismissed(true);
      }}
    />
  ) : undefined;

  return (
    <>
      <AppShell
        tab={tab}
        onTab={setTab}
        onPrefetchTab={prefetchTab}
        online={online}
        stationCount={stations.length}
        user={auth.user}
        onAccount={openAccountOrAuth}
        onAdd={openAdd}
        onScan={handleOpenScan}
        onHelp={handleOpenHelp}
        onSearch={() => setCmdOpen(true)}
        onMore={handleOpenMore}
        mainRef={mainRef}
        hasPlayer={!!activeStation}
        stageOpen={stageOpen && !!activeStation}
        banner={banner}
        player={
          activeStation && !inlinePlayerOpen ? (
            <MiniPlayerConnected
              sharedSnap={sharedSnap}
              a={actions}
              onEqualizer={handleOpenEqualizer}
              onOpen={handleOpenStage}
              onPrefetchOpen={prefetchStage}
            />
          ) : undefined
        }
      >
        {!loaded ? (
          <div className="py-24 text-center text-sm text-muted">Загрузка…</div>
        ) : (
          <div key={tab} className="page-enter">
            {tab === "home" &&
              (stations.length === 0 &&
              (!activeStation || activeStation.id.startsWith("ambient:")) &&
              (!lastPlayed || lastPlayed.station.id.startsWith("ambient:")) ? (
                <HomeEmpty onDemo={onDemo} onAdd={openAdd} onScan={handleOpenScan} onSurprise={onSurprise} onFind={openFind} />
              ) : (
                <Home
                  {...viewProps}
                  activeStation={activeStation}
                  activeQueue={p.queue}
                  playStatus={playStatus}
                  lastPlayed={lastPlayed}
                  surpriseBusy={surpriseBusy}
                  sessions={sessions}
                  playlists={playlists}
                  savedTracks={savedTracks}
                  onSurprise={onSurprise}
                  onAddToCatalog={handleAddToCatalog}
                  onRemoveFromCatalog={handleRemoveFromCatalog}
                  onOpenPlaylist={handleOpenPlaylistFromHome}
                  onPlayPlaylist={handlePlayPlaylistFromHome}
                  onRemoveTrack={handleRemoveTrackById}
                  onOpenGlobe={handleOpenGlobeDefault}
                />
              ))}
            {tab !== "home" && (
              <TabBoundary key={tab} online={online}>
              <Suspense fallback={<div className="py-16 text-center text-sm text-muted fade-in">Загрузка…</div>}>
                {tab === "catalog" && (
                  <Catalog
                    {...viewProps}
                    playlists={playlists}
                    folders={folders}
                    onAddDrafts={handleAddDrafts}
                    onSearchGlobe={handleSearchGlobe}
                    onDelete={handleDeleteCatalogStations}
                    onFavMany={handleFavManyCb}
                  />
                )}
                {tab === "tracks" && (
                  <Tracks
                    online={online}
                    tracks={savedTracks}
                    activeStation={activeStation}
                    playStatus={playStatus}
                    onRemoveTrack={handleRemoveTrackById}
                  />
                )}
                {tab === "playlists" && (
                  <Playlists
                    {...viewProps}
                    playlists={playlists}
                    offlineItems={offlineItems}
                    nowItemId={nowItemId}
                    initialOpenId={openPlaylistId}
                    onOpenChange={setOpenPlaylistId}
                    onPlayItem={handlePlayPlaylistItem}
                    onSave={handleSavePlaylistCb}
                    onDelete={handleDeletePlaylistCb}
                    onRemoveItem={handleRemovePlaylistItem}
                    onMoveItem={handleMovePlaylistItem}
                  />
                )}
                {tab === "discover" && (
                  <Discover
                    {...viewProps}
                    isAdded={isAddedDraft}
                    onGlobeSearch={handleSearchGlobe}
                    feedSearch={feedSearch}
                    feedPersonal={feedPersonal}
                    onAddDrafts={handleAddDrafts}
                    onToggleDraft={handleToggleDraft}
                    onPreview={handlePreviewDraft}
                    activeStation={activeStation}
                    playStatus={playStatus}
                    nowMetaTitle={p.meta?.title ? [p.meta.artist, p.meta.title].filter(Boolean).join(" — ") : null}
                  />
                )}
                {tab === "stats" && (
                  <Stats
                    sessions={sessions}
                    events={events}
                    stations={stations}
                    onPlayStation={handleStatsPlayStation}
                    onGoCatalog={handleGoCatalog}
                  />
                )}
                {tab === "settings" && (
                  <Settings
                    stations={stations}
                    playlists={playlists}
                    online={online}
                    user={auth.user}
                    onAccount={openAccountOrAuth}
                    onAuth={onOpenAuth}
                    onEqualizer={handleOpenEqualizer}
                    onShortcuts={handleOpenHelp}
                    onShowOffline={handleShowOfflinePreview}
                    onShowRecovery={handleShowRecoveryPreview}
                    onClearStations={handleClearStations}
                    onInstall={handleInstall}
                  />
                )}
              </Suspense>
              </TabBoundary>
            )}
          </div>
        )}
      </AppShell>

      <StageConnected
        open={stageOpen && !!activeStation}
        origin={origin}
        onClose={() => setStageOpen(false)}
        onGoSource={handleGoSource}
        onSearchArtist={openFeedSearch}
        similar={similarStations}
        sharedSnap={sharedSnap}
        a={actions}
        onEqualizer={handleOpenEqualizer}
        onQr={setQrStation}
        onEdit={openEdit}
        onMenu={(s) => setMenuStation(s)}
        onPlayStation={(s) => {
          const q = p.queue.includes(s.id)
            ? p.queue
            : stations.some((x) => x.id === s.id)
              ? stations.map((x) => x.id)
              : [s.id];
          onPlay(s, q);
        }}
        onSaveTrack={(tr) => {
          const title = tr?.title ?? p.meta?.title;
          const artist = tr?.artist ?? p.meta?.artist;
          if (!activeStation || !title) return;
          void saveTrack({
            title,
            artist,
            station: activeStation.name,
            stationId: activeStation.id,
            logo: tr?.logo ?? activeStation.logo,
          }).then((ok) => toast(ok ? "Трек сохранён" : "Трек уже сохранён", ok ? "ok" : "info"));
        }}
        onAddToPlaylist={(s) => openPicker({ items: [stationToItem(s)] })}
        onAddToCatalog={(s) => {
          void saveToLibrary(s).then(() => toast(`«${s.name}» добавлена в каталог`, "ok"));
        }}
      />

      {eqEverOpen && (
        <Suspense fallback={null}>
          <EqualizerModal open={eqOpen} onClose={() => setEqOpen(false)} />
        </Suspense>
      )}

      {/* ---------- Глобус эфира (открывается с мини-витрины на Главной) ---------- */}
      {globeEverOpen && (
        <Suspense fallback={null}>
          <GlobeOverlay open={globeOpen} onClose={closeGlobe} p={globePlayer} stations={stations} initialQuery={globeQuery} />
        </Suspense>
      )}

      {menuEverOpen && (
        <Suspense fallback={null}>
          <StationMenu
          station={menuStation}
          inCatalog={!!menuStation && stations.some((x) => x.id === menuStation.id || (!!menuStation.url && cleanUrl(x.url) === cleanUrl(menuStation.url)))}
          onClose={() => setMenuStation(null)}
          onPlay={(s) => {
            const inCat = stations.some((x) => x.id === s.id);
            onPlay(s, inCat ? stations.map((x) => x.id) : p.queue.includes(s.id) ? p.queue : [s.id]);
          }}
          onFav={(s) => void toggleFavoriteAny(s)}
          onEdit={openEdit}
          onQr={setQrStation}
          onAddToPlaylist={(s) => openPicker({ items: [stationToItem(s)] })}
          onQueue={p.station ? (s, next) => {
            if (player.enqueue(s, next)) toast(next ? `«${s.name}» играет следующей` : `«${s.name}» в конце очереди`, "ok");
          } : undefined}
          onAddToCatalog={(s) => {
            void saveToLibrary(s).then(() => toast(`«${s.name}» добавлена в каталог`, "ok"));
          }}
          onStop={() => {
            void resilience.leave(false);
            player.stop();
            setStageOpen(false);
          }}
          onDelete={(s) => void handleDeleteStation(s)}
        />
        </Suspense>
      )}

      {chooserEverOpen && (
        <Suspense fallback={null}>
          <AddStationChooser
          open={addChoiceOpen}
          onClose={() => setAddChoiceOpen(false)}
          onFind={() => {
            setAddChoiceOpen(false);
            openFind();
          }}
          onManual={() => {
            setAddChoiceOpen(false);
            openStationForm();
          }}
          onScan={() => {
            setAddChoiceOpen(false);
            handleOpenScan();
          }}
        />
        </Suspense>
      )}
      {formEverOpen && (
        <Suspense fallback={null}>
          <StationForm
            open={formOpen}
            editing={editing}
            draft={draft}
            stations={stations}
            onClose={() => setFormOpen(false)}
            onScan={() => {
              setFormOpen(false);
              setScanOpen(true);
            }}
            onSave={async (d, playAfter) => {
              const saved = await saveStation(d, editing ?? undefined);
              // Пользователь добавил свой поток — делаем вклад в открытый каталог (best-effort).
              if (!editing) void import("./lib/radiobrowser").then((m) => m.shareWithRadioBrowser(d));
              setFormOpen(false);
              toast(editing ? "Станция обновлена" : `«${saved.name}» добавлена`, "ok");
              if (playAfter) {
                const ids = Array.from(new Set([saved.id, ...stations.map((x) => x.id)]));
                void player.play(saved, ids);
              }
            }}
          />
        </Suspense>
      )}

      {qrEverOpen && (
        <Suspense fallback={null}>
          <QrShowModal station={qrStation} onClose={() => setQrStation(null)} />
        </Suspense>
      )}
      {scanEverOpen && (
        <Suspense fallback={null}>
          <QrScanModal open={scanOpen} onClose={() => setScanOpen(false)} onResult={onScanned} />
        </Suspense>
      )}
      {helpEverOpen && (
        <Suspense fallback={null}>
          <ShortcutsModal open={helpOpen} onClose={() => setHelpOpen(false)} />
        </Suspense>
      )}
      {cmdOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={cmdOpen}
            onClose={() => setCmdOpen(false)}
            stations={stations}
            playlists={playlists}
            onPlayStation={(s) => void player.play(s, stations.map((x) => x.id))}
            onOpenTab={(t) => {
              setTab(t);
              if (t !== "playlists") setOpenPlaylistId(null);
            }}
            onOpenPlaylist={(id) => {
              setTab("playlists");
              setOpenPlaylistId(id);
            }}
            onAddStation={() => setAddChoiceOpen(true)}
            onOpenEq={() => setEqOpen(true)}
            onOpenStage={() => setStageOpen(true)}
            hasPlayer={Boolean(p.station)}
            isPlaying={p.status === "playing"}
            onTogglePlay={actions.toggle}
            onNext={actions.next}
            onPrev={actions.prev}
            onSurprise={onSurprise}
            onOpenGlobe={handleOpenGlobeDefault}
            onScan={handleOpenScan}
            onSearchGlobal={openFeedSearch}
          />
        </Suspense>
      )}

      <MoreSheet
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        tab={tab}
        onTab={setTab}
        user={auth.user}
        onAccount={openAccountOrAuth}
        canInstall={inst.canInstall && !inst.installed}
        onInstall={handleInstall}
        onSearch={() => setCmdOpen(true)}
        onEqualizer={handleOpenEqualizer}
        onScan={handleOpenScan}
      />

      {accountEverOpen && (
        <Suspense fallback={null}>
          <AccountModal
            open={accountOpen}
            onClose={() => setAccountOpen(false)}
            user={auth.user}
            onChange={(u) => auth.updateUser(u)}
            onSignOut={() => {
              void auth.signOut().then(() => {
                setAccountOpen(false);
                toast("Вы вышли из аккаунта", "info");
              });
            }}
          />
        </Suspense>
      )}

      {pickerEverOpen && (
        <Suspense fallback={null}>
          <PlaylistPicker
          open={!!pickerReq}
          onClose={closePicker}
          title={pickerReq ? `Выбрано записей: ${pickerReq.items.length}` : undefined}
          suggest={pickerReq?.suggest}
          willDownload={pickerReq?.downloadAfterAdd}
          playlists={playlists}
          onPick={(plId) => {
            if (!pickerReq) return;
            const reqSnap = pickerReq;
            const target = playlists.find((x) => x.id === plId);
            void addItems(plId, reqSnap.items, { cover: reqSnap.cover }).then((added) => {
              if (reqSnap.downloadAfterAdd) void downloadItems(plId, reqSnap.items, target?.name ?? "Плейлист");
              toast(added ? `В «${target?.name ?? "плейлист"}» добавлено: ${added}` : "Все записи уже в плейлисте", "ok", {
                label: "Открыть",
                run: () => gotoPlaylist(plId),
              });
            });
          }}
          onCreate={(name) => {
            if (!pickerReq) return;
            const reqSnap = pickerReq;
            void createPlaylist(name, reqSnap.items, { follow: reqSnap.follow, cover: reqSnap.cover }).then((created) => {
              if (reqSnap.downloadAfterAdd) void downloadItems(created.id, reqSnap.items, created.name);
              toast(`Создан плейлист «${created.name}»`, "ok", {
                label: "Открыть",
                run: () => gotoPlaylist(created.id),
              });
            });
          }}
        />
        </Suspense>
      )}

      {offlineEverOpen && (
        <Suspense fallback={null}>
          <OfflineOfferModal
          open={!!offlineOffer || previewOffline}
          onClose={() => {
            setPreviewOffline(false);
            if (offlineOffer) resilience.dismissOffer();
          }}
          playlists={offlineOffer ? offlineOffer.playlists.map((o) => o.playlist) : playlists}
          cachedIds={cachedIds}
          onPlaylist={(plId) => {
            setPreviewOffline(false);
            const found = (offlineOffer ? offlineOffer.playlists.map((o) => o.playlist) : playlists).find((x) => x.id === plId);
            if (!found) return;
            if (offlineOffer) void resilience.choosePlaylist(found);
            else void playPlaylist(found);
          }}
          onAmbient={(scene: SceneId) => {
            setPreviewOffline(false);
            if (offlineOffer) {
              void resilience.chooseAmbient(scene);
            } else {
              void resilience.startManual(scene);
            }
          }}
        />
        </Suspense>
      )}

      {recoveryEverOpen && (
        <Suspense fallback={null}>
          <RecoveryOfferModal
          open={!!recoveryOffer || previewRecovery}
          onClose={() => {
            setPreviewRecovery(false);
            if (recoveryOffer) resilience.continueOffline();
          }}
          station={recoveryOffer?.original ?? activeStation ?? null}
          onLive={() => {
            setPreviewRecovery(false);
            void resilience.returnToBroadcast();
          }}
          onStay={() => {
            setPreviewRecovery(false);
            if (recoveryOffer) resilience.continueOffline();
          }}
        />
        </Suspense>
      )}

      <DropOverlay show={dragging} />
    </>
  );
}

function MiniPlayerConnected({
  sharedSnap,
  a,
  onOpen,
  onEqualizer,
  onPrefetchOpen,
}: {
  sharedSnap: SharedPlayerSnap;
  a: PlayerActions;
  onOpen: (origin: DOMRect) => void;
  onEqualizer?: () => void;
  onPrefetchOpen?: () => void;
}) {
  const ctrl = usePlayerSelector(selectControls, shallowEqual);
  const pt = usePlayerTimeActive(!sharedSnap.isLive);
  const delay = usePlayerDelayActive(sharedSnap.isLive);
  const snap: PlayerSnapshot = useMemo(
    () => ({
      ...sharedSnap,
      volume: ctrl.volume,
      muted: ctrl.muted,
      sleepAt: ctrl.sleepAt,
      history: EMPTY_HISTORY,
      fromCache: ctrl.fromCache,
      equalizerOn: ctrl.equalizerOn,
      rate: ctrl.rate,
      crossfadeSec: ctrl.crossfadeSec,
      timeMachineOn: ctrl.timeMachineOn,
      noAutoSkip: ctrl.noAutoSkip,
      error: ctrl.error ?? null,
      delay,
      position: sharedSnap.isLive ? 0 : pt.position,
      duration: sharedSnap.isLive ? 0 : pt.duration,
    }),
    [sharedSnap, ctrl, delay, pt.position, pt.duration]
  );
  return <MiniPlayer p={snap} a={a} onOpen={onOpen} onEqualizer={onEqualizer} onPrefetchOpen={onPrefetchOpen} />;
}

function StageConnected({
  sharedSnap,
  ...rest
}: Omit<React.ComponentProps<typeof StageComponent>, "p"> & {
  sharedSnap: SharedPlayerSnap;
}) {
  const everOpen = useLatchedOpen(rest.open);
  const ctrl = usePlayerControlsActive(rest.open);
  const pt = usePlayerTimeActive(rest.open);
  const delay = usePlayerDelayActive(rest.open);
  const snap: PlayerSnapshot = useMemo(
    () => ({
      ...sharedSnap,
      volume: ctrl.volume,
      muted: ctrl.muted,
      sleepAt: ctrl.sleepAt,
      history: ctrl.history,
      fromCache: ctrl.fromCache,
      equalizerOn: ctrl.equalizerOn,
      rate: ctrl.rate,
      crossfadeSec: ctrl.crossfadeSec,
      timeMachineOn: ctrl.timeMachineOn,
      noAutoSkip: ctrl.noAutoSkip,
      error: ctrl.error ?? null,
      delay,
      position: pt.position,
      duration: pt.duration,
    }),
    [sharedSnap, ctrl, delay, pt.position, pt.duration]
  );
  return everOpen ? (
    <Suspense fallback={null}>
      <StageLazy {...rest} p={snap} />
    </Suspense>
  ) : null;
}

