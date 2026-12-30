import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Direction, GenreKey, GlobeHostAdapter, GlobeStation, Hub, PlayOrigin } from "./types";
import { GlobeEngine } from "./engine/globeEngine";
import { GENRES, loadHubs, type HubIndex } from "./data/hubs";
import { fetchCityStations } from "./data/stationsApi";
import { countryName, dayPart, flagEmoji, localTime, plural, type DayKind } from "./data/time";
import { useThemeTokens } from "./useThemeTokens";
import { SearchBox } from "./ui/SearchBox";
import { StationModal } from "./ui/StationModal";
import { ExpeditionBar, GenreChips, HelpPanel, Hud } from "./ui/Controls";
import { CityCard } from "./ui/CityCard";
import { GLASS, cx } from "./ui/cx";

export interface SceneHint {
  /** Время суток выбранного (или играющего) города — для сцен DynamicBG. */
  kind: DayKind | null;
  genre: GenreKey | null;
  city: string | null;
}

export interface WorldGlobeViewProps {
  host: GlobeHostAdapter;
  fullscreen?: boolean;
  onToggleFullscreen?(): void;
  /** Закрыть глобус: кнопка в ряду управления (Esc обрабатывает хост-оверлей). */
  onClose?: () => void;
  onSceneHint?(hint: SceneHint): void;
  className?: string;
  /** Начальный запрос поиска города (например, переданный из поиска станций хоста). */
  initialQuery?: string;
}

interface CityData {
  hubIdx: number;
  stations: GlobeStation[];
  loading: boolean;
  offline: boolean;
}

interface SelectOpts {
  play?: boolean;
  fly?: boolean;
  /** Минимальная детализация по прибытию; null — не менять масштаб. */
  ppd?: number | null;
}

const originOf = (h: Hub): PlayOrigin => ({ hubId: h.id, city: h.name, country: countryName(h.cc), countryCode: h.cc });
const FIVE_MIN = 60_000;

export default function WorldGlobeView({ host, fullscreen, onToggleFullscreen, onSceneHint, className, initialQuery, onClose }: WorldGlobeViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const engineRef = useRef<GlobeEngine | null>(null);
  const ctlRef = useRef<AbortController | null>(null);

  const [index, setIndex] = useState<HubIndex | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [glError, setGlError] = useState<string | null>(null);
  /** Пересоздание движка после сбоя (кнопка «Попробовать снова»). */
  const [glNonce, setGlNonce] = useState(0);
  const [engineReady, setEngineReady] = useState(false);

  const [selectedIdx, setSelectedIdx] = useState(-1);
  const [city, setCity] = useState<CityData | null>(null);
  const [infoStation, setInfoStation] = useState<{ s: GlobeStation; hub: Hub } | null>(null);
  const [genre, setGenre] = useState(-1);
  const [night, setNight] = useState(false);
  const [mine, setMine] = useState(false);
  const [autopilot, setAutopilot] = useState(false);
  const [apLeft, setApLeft] = useState(0);
  const [apNonce, setApNonce] = useState(0);
  const [hoverTune, setHoverTune] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);
  const [level, setLevel] = useState<0 | 1 | 2>(0);
  const [compass, setCompass] = useState(0);
  const [hoverIdx, setHoverIdx] = useState(-1);
  const [now, setNow] = useState(() => new Date());
  const [counts, setCounts] = useState({ hubs: 0, stations: 0 });
  const [toast, setToast] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [announce, setAnnounce] = useState("");

  const [wide, setWide] = useState(() => typeof matchMedia !== "undefined" && matchMedia("(min-width: 768px)").matches);
  const canHover = useMemo(() => typeof matchMedia !== "undefined" && matchMedia("(hover: hover) and (pointer: fine)").matches, []);
  const reducedMotion = useMemo(() => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches, []);

  // «живой» снимок состояния для долгоживущих колбэков движка
  const S = useRef({ host, index, selectedIdx, genre, city, night });
  S.current = { host, index, selectedIdx, genre, city, night };
  const recent = useRef<number[]>([]);
  const prevNight = useRef(false);
  const tried = useRef<Set<string>>(new Set());
  const toastTimer = useRef(0);

  const say = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  /* ───────── данные ───────── */
  useEffect(() => {
    let alive = true;
    loadHubs()
      .then((i) => alive && setIndex(i))
      .catch(() => alive && setLoadError(true));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 20_000);
    return () => clearInterval(t);
  }, []);
  const minute = Math.floor(now.getTime() / FIVE_MIN);

  /* ───────── действия ───────── */
  const playStation = useCallback((st: GlobeStation, hub: Hub) => {
    tried.current.add(st.id);
    S.current.host.play({ ...st, hubId: hub.id }, originOf(hub));
  }, []);

  const pickBest = (list: GlobeStation[], g: number) => {
    if (g >= 0) {
      const bit = 1 << g;
      return list.find((s) => s.mask & bit);
    }
    return list[0];
  };

  const loadCity = useCallback(
    (hub: Hub, play: boolean) => {
      ctlRef.current?.abort();
      const ctl = new AbortController();
      ctlRef.current = ctl;
      tried.current = new Set();
      const g = S.current.genre;
      setCity({ hubIdx: hub.idx, stations: hub.stations, loading: true, offline: false });
      let started = false;
      if (play) {
        const st = pickBest(hub.stations, g);
        if (st) {
          playStation(st, hub);
          started = true;
        }
      }
      fetchCityStations(hub, ctl.signal)
        .then((full) => {
          if (ctl.signal.aborted) return;
          setCity({ hubIdx: hub.idx, stations: full, loading: false, offline: false });
          if (play && !started) {
            const st = pickBest(full, g) ?? full[0];
            if (st) playStation(st, hub);
          }
        })
        .catch(() => {
          if (ctl.signal.aborted) return;
          setCity({ hubIdx: hub.idx, stations: hub.stations, loading: false, offline: true });
          if (play && !started && hub.stations[0]) playStation(hub.stations[0], hub);
        });
    },
    [playStation],
  );

  const selectHub = useCallback(
    (idx: number, o: SelectOpts = {}) => {
      const hub = S.current.index?.hubs[idx];
      if (!hub) return;
      const eng = engineRef.current;
      recent.current = [hub.id, ...recent.current].slice(0, 14);
      setSelectedIdx(idx);
      eng?.setSelected(idx);
      if (o.fly !== false) eng?.flyToHub(idx, o.ppd === null ? {} : { ppd: o.ppd ?? 15 });
      const lt = localTime(hub.tz, new Date());
      setAnnounce(`${hub.name}, ${countryName(hub.cc)}. ${dayPart(lt.h).label}, ${lt.text}. ${hub.count} станций.`);
      loadCity(hub, !!o.play);
    },
    [loadCity],
  );

  const closeCity = useCallback(() => {
    ctlRef.current?.abort();
    setSelectedIdx(-1);
    setCity(null);
    engineRef.current?.setSelected(-1);
  }, []);

  const selectedHub = index && selectedIdx >= 0 ? index.hubs[selectedIdx] : null;

  const randomWave = useCallback(() => {
    const s = S.current;
    const hub = s.index && s.selectedIdx >= 0 ? s.index.hubs[s.selectedIdx] : null;
    if (!hub || !s.city) return;
    const curId = s.host.nowPlaying?.station.id;
    const pool = s.city.stations.filter((x) => x.id !== curId).slice(0, 30);
    const bit = s.genre >= 0 ? 1 << s.genre : 0;
    const filtered = bit ? pool.filter((x) => x.mask & bit) : pool;
    const list = filtered.length ? filtered : pool;
    if (!list.length) return say("В этом городе пока только одна волна");
    // случайно, но с уклоном в «живые» станции
    const w = list.map((x) => Math.exp(x.score / 3));
    let r = Math.random() * w.reduce((a, b) => a + b, 0);
    let pick = list[0];
    for (let i = 0; i < list.length; i++) {
      r -= w[i];
      if (r <= 0) {
        pick = list[i];
        break;
      }
    }
    playStation(pick, hub);
  }, [playStation, say]);

  const nextOnLatitude = useCallback(
    (dir: 1 | -1) => {
      const s = S.current;
      const eng = engineRef.current;
      if (!s.index) return;
      const cur = s.selectedIdx >= 0 ? s.index.hubs[s.selectedIdx] : null;
      if (!cur) return;
      const w = eng?.field.weight;
      let best = -1;
      let bd = 361;
      for (const h of s.index.hubs) {
        if (h.idx === cur.idx || (w && w[h.idx] <= 0)) continue;
        if (Math.abs(h.lat - cur.lat) > 7) continue;
        const d = (((h.lon - cur.lon) * dir) % 360 + 360) % 360;
        if (d > 0.4 && d < bd) {
          bd = d;
          best = h.idx;
        }
      }
      if (best >= 0) selectHub(best, { play: true, ppd: null });
    },
    [selectHub],
  );

  const pickNextCity = useCallback((): number => {
    const s = S.current;
    const eng = engineRef.current;
    if (!s.index || !eng) return -1;
    const hubs = s.index.hubs;
    const w = eng.field.weight;
    const cur = s.selectedIdx >= 0 ? hubs[s.selectedIdx] : null;
    const cands: { i: number; w: number }[] = [];
    for (const h of hubs) {
      if (w[h.idx] <= 0 || recent.current.includes(h.id)) continue;
      if (cur && h.x * cur.x + h.y * cur.y + h.z * cur.z > Math.cos((22 * Math.PI) / 180)) continue;
      cands.push({ i: h.idx, w: Math.pow(w[h.idx], 0.6) });
    }
    if (!cands.length) return -1;
    let r = Math.random() * cands.reduce((a, b) => a + b.w, 0);
    for (const c of cands) {
      r -= c.w;
      if (r <= 0) return c.i;
    }
    return cands[0].i;
  }, []);

  const nextCity = useCallback(() => {
    const i = pickNextCity();
    if (i >= 0) selectHub(i, { play: true, ppd: 12 });
  }, [pickNextCity, selectHub]);

  const tuneSelected = useCallback(() => {
    const s = S.current;
    const hub = s.index && s.selectedIdx >= 0 ? s.index.hubs[s.selectedIdx] : null;
    if (!hub) return;
    if (s.host.nowPlaying?.hubId === hub.id) {
      if (s.host.status === "paused" || s.host.status === "idle" || s.host.status === "error") s.host.togglePlay();
      return;
    }
    const list = s.city?.hubIdx === hub.idx ? s.city.stations : hub.stations;
    const st = pickBest(list, s.genre) ?? list[0];
    if (st) playStation(st, hub);
    else loadCity(hub, true);
  }, [loadCity, playStation]);

  /* ───────── движок ───────── */
  useEffect(() => {
    if (!index || !canvasRef.current || !overlayRef.current) return;
    let eng: GlobeEngine;
    try {
      eng = new GlobeEngine({
        canvas: canvasRef.current,
        overlay: overlayRef.current,
        hubs: index.hubs,
        reducedMotion,
        stars: 0.35,
        getLevel: () => S.current.host.getLevel?.() ?? 0.5,
        events: {
          onHover: (idx, x, y) => {
            setHoverIdx((p) => (p === idx ? p : idx));
            const el = tipRef.current;
            if (el && idx >= 0) {
              const w = el.offsetWidth || 220;
              const stage = stageRef.current?.clientWidth ?? 800;
              const left = x + 16 + w > stage - 8 ? x - 16 - w : x + 16;
              el.style.transform = `translate(${Math.max(8, left)}px, ${Math.max(8, y + 14)}px)`;
            }
          },
          onPick: (idx) => selectHub(idx, { play: true }),
          onLevel: (l) => setLevel(l),
          onCompass: (a) => setCompass(a),
          onInteract: () => undefined,
        },
      });
    } catch (e) {
      setGlError(e instanceof Error ? e.message : "WebGL2 недоступен");
      return;
    }
    eng.setGenreColors(GENRES.map((g) => g.rgb));
    engineRef.current = eng;
    // стартуем над регионом пользователя (по часовому поясу браузера)
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const home = index.hubs.find((h) => h.tz === tz);
      if (home) eng.flyTo(home.lat, home.lon, { duration: 0.01 });
    } catch {
      /* ignore */
    }
    setEngineReady(true);
    return () => {
      setEngineReady(false);
      engineRef.current = null;
      eng.destroy();
    };
  }, [index, reducedMotion, selectHub, glNonce]);

  useThemeTokens(rootRef, (t) => engineRef.current?.setTheme(t.tint, t.tint2, t.bg), engineReady);

  // фильтры → поле хабов (жанр, ночь, «мои точки»)
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng || !engineReady) return;
    eng.setFilter({ genre, night, now: new Date(), saved: host.savedHubIds, week: host.weekHubIds, showMine: mine });
    eng.setNightBand(night);
    setCounts({ hubs: eng.field.visibleHubs, stations: eng.field.visibleStations });
    // «Ночные города»: разворачиваем планету к самому большому региону, где сейчас ночь
    if (night && !prevNight.current && S.current.selectedIdx < 0) eng.flyToLargestCluster();
    prevNight.current = night;
  }, [engineReady, genre, night, mine, host.savedHubIds, host.weekHubIds, minute]);

  useEffect(() => {
    engineRef.current?.setStars(fullscreen ? 1 : 0.35);
  }, [fullscreen, engineReady]);

  useEffect(() => {
    engineRef.current?.setAutoRotate(autoRotate && selectedIdx < 0 && !autopilot);
  }, [autoRotate, selectedIdx, autopilot, engineReady]);

  // что сейчас играет → пульс на глобусе
  const playingHub = index && host.nowPlaying?.hubId != null ? index.byId.get(host.nowPlaying.hubId) : undefined;
  useEffect(() => {
    const mode = host.status === "playing" ? "playing" : host.status === "buffering" ? "buffering" : "paused";
    engineRef.current?.setPlaying(playingHub ? playingHub.idx : -1, mode);
  }, [playingHub, host.status, engineReady]);

  // автопилот («Кругосветка»): новый город каждые 3–5 минут
  useEffect(() => {
    if (!autopilot) return;
    let deadline = 0;
    let timer = 0;
    const arm = () => {
      const ms = (180 + Math.random() * 120) * 1000;
      deadline = Date.now() + ms;
      timer = window.setTimeout(() => {
        nextCity();
        arm();
      }, ms);
    };
    nextCity();
    arm();
    const tick = window.setInterval(() => setApLeft(Math.max(0, Math.round((deadline - Date.now()) / 1000))), 1000);
    setApLeft(300);
    return () => {
      clearTimeout(timer);
      clearInterval(tick);
    };
  }, [autopilot, apNonce, nextCity]);

  // скользящая настройка: эфир следует за курсором
  useEffect(() => {
    if (!hoverTune || hoverIdx < 0 || !index) return;
    if (host.nowPlaying?.hubId === index.hubs[hoverIdx].id) return;
    const t = setTimeout(() => selectHub(hoverIdx, { play: true, fly: false }), 450);
    return () => clearTimeout(t);
  }, [hoverTune, hoverIdx, index, host.nowPlaying?.hubId, selectHub]);

  // если поток молчит — автоматически пробуем следующую станцию города
  useEffect(() => {
    if (host.status !== "error" || !host.nowPlaying || !city || !index) return;
    const hub = index.hubs[city.hubIdx];
    if (host.nowPlaying.hubId !== hub.id) return;
    const next = city.stations.find((s) => !tried.current.has(s.id));
    if (next) {
      say(`Поток молчит — переключаем на «${next.name}»`);
      playStation(next, hub);
    } else say("Все потоки города сейчас недоступны");
  }, [host.status, host.nowPlaying, city, index, playStation, say]);

  // подсказка сцены для DynamicBG
  const sceneHub = selectedHub ?? playingHub ?? null;
  useEffect(() => {
    if (!onSceneHint) return;
    onSceneHint({
      kind: sceneHub ? dayPart(localTime(sceneHub.tz, new Date()).h).kind : null,
      genre: genre >= 0 ? GENRES[genre].key : null,
      city: sceneHub?.name ?? null,
    });
  }, [sceneHub, genre, minute, onSceneHint]);

  /* ───────── клавиатура ───────── */
  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select")) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onButton = !!t.closest("button, a, [role=option]");
    const eng = engineRef.current;
    const arrows: Record<string, Direction> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
    if (arrows[e.key]) {
      if (!eng) return;
      e.preventDefault();
      const to = eng.neighbor(S.current.selectedIdx, arrows[e.key]);
      if (to >= 0) selectHub(to, { play: false, ppd: null });
      return;
    }
    switch (e.key) {
      case "Enter":
        if (onButton) return;
        e.preventDefault();
        if (S.current.selectedIdx < 0 && eng) {
          const i = eng.nearestVisibleToCenter();
          if (i >= 0) selectHub(i, { play: true });
        } else tuneSelected();
        break;
      case " ":
        if (onButton) return;
        e.preventDefault();
        S.current.host.togglePlay();
        break;
      case "+":
      case "=":
        eng?.zoomBy(1.6);
        break;
      case "-":
      case "_":
        eng?.zoomBy(1 / 1.6);
        break;
      case "r":
      case "R":
        randomWave();
        break;
      case "n":
      case "N":
        nextCity();
        break;
      case "f":
      case "F":
        onToggleFullscreen?.();
        break;
      case "/":
        e.preventDefault();
        searchRef.current?.focus();
        break;
      case "?":
        setHelp((v) => !v);
        break;
      case "Escape":
        if (help) setHelp(false);
        else if (S.current.selectedIdx >= 0) closeCity();
        else if (fullscreen) onToggleFullscreen?.();
        break;
    }
  };

  /* ───────── производные значения для UI ───────── */
  const hoverHub = index && hoverIdx >= 0 ? index.hubs[hoverIdx] : null;
  const hoverInfo = useMemo(() => {
    if (!hoverHub) return null;
    const lt = localTime(hoverHub.tz, now);
    const f = engineRef.current?.field;
    const more = f && level === 0 ? Math.max(0, f.members0[hoverHub.idx] - 1) : 0;
    const weight = f ? f.weight[hoverHub.idx] : hoverHub.count;
    return { lt, part: dayPart(lt.h), more, weight };
  }, [hoverHub, now, level]);

  const playingId = host.nowPlaying?.station.id ?? null;
  const cityHub = index && city ? index.hubs[city.hubIdx] : null;
  const showCard = !!cityHub && !!city;
  const savedCount = host.savedHubIds.size;

  const zoomToLevel = (l: 0 | 1 | 2) => engineRef.current?.zoomToLevel(l);

  // планета уходит из-под карточки: влево на десктопе, вверх — над нижним листом на телефоне
  useEffect(() => {
    const mq = matchMedia("(min-width: 768px)");
    const f = () => setWide(mq.matches);
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    // карточка города — центральная модалка, глобус не сдвигаем
    eng.setViewOffset(0, 0);
  }, [showCard, wide, engineReady, fullscreen]);

  return (
    <div ref={rootRef} className={cx("relative isolate h-full w-full select-none overflow-hidden", className)} onKeyDown={onKeyDown}>
      <div
        ref={stageRef}
        tabIndex={0}
        role="application"
        aria-label="Глобус эфира. Стрелки — перелёт к ближайшему городу, Enter — включить эфир, Пробел — пауза, плюс и минус — масштаб, вопросительный знак — справка."
        onPointerDown={() => stageRef.current?.focus({ preventScroll: true })}
        className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/30"
      >
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full cursor-grab touch-none active:cursor-grabbing" />
        <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />

        {/* подсказка при наведении */}
        <div ref={tipRef} className={cx("pointer-events-none absolute left-0 top-0 z-20 w-max max-w-[260px] rounded-2xl px-3.5 py-2.5 transition-opacity duration-100", GLASS, hoverHub && hoverInfo ? "opacity-100" : "opacity-0")} aria-hidden>
          {hoverHub && hoverInfo && (
            <>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <span className="text-base">{flagEmoji(hoverHub.cc)}</span>
                <span className="truncate">{hoverHub.name}</span>
              </div>
              <div className="mt-0.5 text-xs text-white/60">
                {hoverInfo.lt.text} {hoverInfo.part.short} · {countryName(hoverHub.cc)}
              </div>
              <div className="mt-1 text-xs tabular-nums text-[color:var(--tint)]">
                {hoverInfo.weight} {plural(hoverInfo.weight, "станция", "станции", "станций")}
                {hoverInfo.more > 0 && <span className="text-white/45"> · ещё {hoverInfo.more} {plural(hoverInfo.more, "город", "города", "городов")} рядом</span>}
              </div>
            </>
          )}
        </div>
      </div>

      {glError && (
        <div className="absolute inset-0 z-0 grid place-items-center p-6 text-center">
          <div className={cx("max-w-sm rounded-3xl p-6", GLASS)}>
            <div className="mb-2 text-3xl">🛰</div>
            <p className="text-sm font-medium text-white">3D-глобус не запустился</p>
            <p className="mt-1 text-xs text-white/60">{glError}</p>
            <p className="mt-1 text-xs text-white/55">Поиск города и карточки станций работают и без него — введите название сверху.</p>
            <button
              type="button"
              onClick={() => {
                setGlError(null);
                setGlNonce((n) => n + 1);
              }}
              className="mt-4 rounded-full border border-white/25 bg-white/10 px-4 py-2 text-xs font-bold text-white backdrop-blur-md transition hover:bg-white/20 active:scale-95"
            >
              Попробовать снова
            </button>
          </div>
        </div>
      )}
      {loadError && <div className="absolute inset-0 grid place-items-center text-sm text-white/60">Не удалось загрузить индекс городов</div>}
      {!index && !loadError && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="flex items-center gap-3 text-sm text-white/60">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-[color:var(--tint)]" />
            Настраиваем приёмник…
          </div>
        </div>
      )}

      {/* ───────── интерфейс поверх карты ───────── */}
      <div className="pointer-events-none absolute inset-0 z-10 p-3 sm:p-4">
        <div className="flex items-start gap-2">
          <div className="pointer-events-auto flex w-full min-w-0 flex-1 max-w-[560px] flex-col gap-2 sm:max-w-[min(560px,calc(100%-13rem))] md:max-w-[min(540px,calc(100%-26rem))]">
            <SearchBox index={index} inputRef={searchRef} initialQuery={initialQuery} onSelect={(h) => selectHub(h.idx, { play: true, ppd: 20 })} />
            <GenreChips genre={genre} onChange={setGenre} />
            <ExpeditionBar
              night={night}
              mine={mine}
              autopilot={autopilot}
              autopilotLeft={apLeft}
              hoverTune={hoverTune}
              canHover={canHover}
              onNight={() => setNight((v) => !v)}
              onMine={() => {
                setMine((v) => !v);
                if (!mine && savedCount === 0 && host.weekHubIds.size === 0) say("Сохраните станцию сердечком — и город загорится золотом");
              }}
              onAutopilot={() => setAutopilot((v) => !v)}
              onNext={() => setApNonce((n) => n + 1)}
              onHoverTune={() => setHoverTune((v) => !v)}
            />
          </div>
          <div className="pointer-events-auto ml-auto flex shrink-0 gap-2">
            {playingHub && (
              <IconBtn
                label={`К играющему городу: ${playingHub.name}`}
                active={selectedIdx === playingHub.idx}
                onClick={() => selectHub(playingHub.idx, { play: false, ppd: 18 })}
              >
                <circle cx="12" cy="12" r="3" />
                <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
                <circle cx="12" cy="12" r="7" />
              </IconBtn>
            )}
            <IconBtn className="max-sm:hidden" label={autoRotate ? "Остановить вращение" : "Включить вращение"} active={autoRotate} onClick={() => setAutoRotate((v) => !v)}>
              <path d="M21 12a9 9 0 1 1-3-6.7M21 4v5h-5" />
            </IconBtn>
            <IconBtn className="max-sm:hidden" label="Справка по управлению (?)" onClick={() => setHelp(true)}>
              <path d="M9.5 9a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1.9-1.1 1.8M12 17h.01" />
              <circle cx="12" cy="12" r="9.5" />
            </IconBtn>
            {onToggleFullscreen && (
              <IconBtn label={fullscreen ? "Свернуть (F)" : "На весь экран (F)"} onClick={onToggleFullscreen}>
                {fullscreen ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
              </IconBtn>
            )}
            {onClose && (
              <IconBtn label="Закрыть глобус (Esc)" onClick={onClose}>
                <path d="M18 6 6 18M6 6l12 12" />
              </IconBtn>
            )}
          </div>
        </div>
      </div>

      {/* низ-лево: статистика + HUD */}
      <div className={cx("pointer-events-none absolute left-3 z-10 flex flex-col gap-2 sm:left-4", "bottom-3 sm:bottom-4")}>
        <p className="pointer-events-auto w-fit rounded-full bg-black/25 px-3 py-1 text-[11px] tabular-nums text-white/55 backdrop-blur-md" aria-live="off">
          {counts.hubs.toLocaleString("ru-RU")} {plural(counts.hubs, "город", "города", "городов")} · {counts.stations.toLocaleString("ru-RU")} {plural(counts.stations, "станция", "станции", "станций")}
          {night && " · сейчас ночь"}
          {genre >= 0 && ` · ${GENRES[genre].short}`}
        </p>
        <Hud className="pointer-events-auto" level={level} compass={compass} onZoom={(f) => engineRef.current?.zoomBy(f)} onLevel={zoomToLevel} onNorth={() => engineRef.current?.resetNorth()} />
      </div>

      {/* карточка города: центральная модалка в стиле сайта */}
      {showCard && cityHub && city && (
        <div
          className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-black/50 p-3 backdrop-blur-[6px] sm:p-4"
          onClick={(e) => e.target === e.currentTarget && closeCity()}
        >
          <CityCard
            className="max-h-[min(88dvh,780px)] w-full max-w-[460px]"
            hub={cityHub}
            now={now}
            stations={city.stations}
            loading={city.loading}
            offline={city.offline}
            genre={genre}
            nowPlayingId={playingId}
            nowPlayingHubId={host.nowPlaying?.hubId}
            status={host.status}
            isSaved={host.isSaved}
            onPlay={(s) => {
              const norm = (x?: string | null) => (x ?? "").replace(/^globest:/, "").replace(/\/+$/, "");
              if (norm(s.id) === norm(playingId)) host.togglePlay();
              else playStation(s, cityHub);
            }}
            onToggleSave={(s) => host.toggleSave(s, originOf(cityHub))}
            onStationInfo={(s) => setInfoStation({ s, hub: cityHub })}
            onRandom={randomWave}
            onLatitude={nextOnLatitude}
            onRecognize={host.onRecognize}
            onClose={closeCity}
          />
        </div>
      )}

      {/* модалка «О станции» */}
      {infoStation && (
        <StationModal
          station={infoStation.s}
          hub={infoStation.hub}
          status={host.status}
          now={now}
          isPlaying={
            infoStation.s.id.replace(/^globest:/, "").replace(/\/+$/, "") === (playingId ?? "").replace(/^globest:/, "").replace(/\/+$/, "") &&
            (host.status === "playing" || host.status === "buffering")
          }
          isSaved={host.isSaved(infoStation.s.id)}
          onToggle={() => {
            const norm = (x?: string | null) => (x ?? "").replace(/^globest:/, "").replace(/\/+$/, "");
            if (norm(infoStation.s.id) === norm(playingId)) host.togglePlay();
            else playStation(infoStation.s, infoStation.hub);
            setInfoStation(null);
          }}
          onToggleSave={() => host.toggleSave(infoStation.s, originOf(infoStation.hub))}
          onClose={() => setInfoStation(null)}
        />
      )}

      {/* «сейчас в эфире» — в полноэкранном режиме, где нет плеера хоста */}
      {fullscreen && host.nowPlaying && (
        <button
          type="button"
          onClick={() => host.togglePlay()}
          className={cx("absolute bottom-16 left-1/2 z-10 flex max-w-[min(420px,calc(100%-2rem))] -translate-x-1/2 items-center gap-3 rounded-full py-2 pl-2 pr-5 text-left outline-none focus-visible:ring-2 focus-visible:ring-white/70 lg:bottom-4", GLASS, showCard && "max-md:hidden")}
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--tint)_30%,transparent)] text-white">
            {host.status === "buffering" ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            ) : host.status === "playing" ? (
              <span className="eqbars" aria-hidden>
                <i />
                <i />
                <i />
              </span>
            ) : (
              <svg viewBox="0 0 24 24" className="ml-0.5 h-4 w-4" fill="currentColor" aria-hidden>
                <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
              </svg>
            )}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-white">{host.nowPlaying.station.name}</span>
            <span className="block truncate text-xs text-white/55">
              {host.status === "buffering" ? "Ловим эфир…" : host.nowPlaying.city ?? ""}
            </span>
          </span>
        </button>
      )}

      {toast && (
        <div role="status" className={cx("pointer-events-none absolute left-1/2 top-[9.75rem] z-30 max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-full px-4 py-2 text-xs text-white md:top-4", GLASS)}>
          {toast}
        </div>
      )}

      {help && <HelpPanel onClose={() => setHelp(false)} />}
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>
    </div>
  );
}

function IconBtn({ label, onClick, active, children, className }: { label: string; onClick(): void; active?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={cx(
        "grid h-10 w-10 place-items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70",
        GLASS,
        className,
        active ? "text-[color:var(--tint)]" : "text-white/75 hover:text-white",
      )}
    >
      <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  );
}
