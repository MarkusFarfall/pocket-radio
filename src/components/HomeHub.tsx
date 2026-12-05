import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import {
  BookmarkCheck,
  BookmarkPlus,
  ChartColumn,
  Clock,
  Compass,
  Download,
  EllipsisVertical,
  Flame,
  Heart,
  House,
  LayoutGrid,
  Loader2,
  MoonStar,
  Music,
  Pause,
  Play,
  Plus,
  QrCode,
  Radio,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import type { Station } from "../lib/types";
import type { ViewProps } from "../views/shared";
import { Cover, Equalizer, SectionTitle, btnGhost, btnPrimary } from "./ui";
import { KindBadge } from "./kind";
import { Rail } from "./Rail";
import { player, usePlayer } from "../lib/player";
import { equalizerPresetName, selectEqualizerPreset } from "../lib/equalizer";
import { saveTrack, toggleFavorite } from "../lib/db";
import { installStarter } from "../lib/starter";
import { fmtClock, fmtDuration, hueOf, isLanUrl } from "../lib/templates";
import { toast } from "../lib/toast";
import { cn } from "../utils/cn";

const QUICK_SLEEP_STEPS: (number | null)[] = [null, 15, 30, 60];
const QUICK_EQ_ROTATION: { id: string | null; short: string; label: string }[] = [
  { id: null, short: "Выкл", label: "Эквалайзер выключен" },
  { id: "bass", short: "Бас", label: "Больше баса" },
  { id: "voice", short: "Голос", label: "Голос и подкасты" },
  { id: "electronic", short: "Электро", label: "Электроника" },
  { id: "jazz", short: "Джаз", label: "Джаз и тепло" },
  { id: "flat", short: "Ровный", label: "Ровный профиль" },
];

function isReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return (
    document.documentElement.dataset.motion === "reduced" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Живой осциллограф эфира — реагирует на воспроизведение, буферизацию и ожидание. */
export function HomeSignalScope({
  active,
  loading,
  className,
}: {
  active: boolean;
  loading?: boolean;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef({ active, loading: !!loading });
  stateRef.current = { active, loading: !!loading };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let phase = 0;
    let energy = stateRef.current.active ? 0.9 : 0.22;

    const drawFrame = (staticOnly: boolean) => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(120, Math.floor(rect.width));
      const h = Math.max(28, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const cs = getComputedStyle(document.documentElement);
      const accent = cs.getPropertyValue("--accent").trim() || "#e24a2b";
      const dark = document.documentElement.classList.contains("dark");
      const gridStroke = dark ? "rgba(255,255,255,0.08)" : "rgba(28,25,20,0.09)";

      // Центр-линия и тактовые риски шкалы
      const mid = h / 2;
      ctx.strokeStyle = gridStroke;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, mid);
      ctx.lineTo(w, mid);
      for (let x = 16; x < w - 8; x += 28) {
        ctx.moveTo(x, mid - 4);
        ctx.lineTo(x, mid + 4);
      }
      ctx.stroke();

      const target = stateRef.current.loading ? 0.56 : stateRef.current.active ? 1 : 0.2;
      energy += (target - energy) * (staticOnly ? 1 : 0.08);
      if (!staticOnly) {
        phase += stateRef.current.loading ? 0.09 : stateRef.current.active ? 0.075 : 0.02;
      }

      // Вторичная гармоника (глубина)
      ctx.strokeStyle = dark ? "rgba(255,255,255,0.18)" : "rgba(28,25,20,0.18)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 3) {
        const u = x / w;
        const env = Math.sin(u * Math.PI);
        const y =
          mid +
          Math.sin(u * 13 - phase * 0.8) * (h * 0.24 * energy * env) +
          Math.cos(u * 23 + phase * 1.15) * (h * 0.1 * energy * env);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Основная несущая волна в акцентном цвете
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.85;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 2.5) {
        const u = x / w;
        const env = Math.pow(Math.sin(u * Math.PI), 0.85);
        const mod = stateRef.current.loading
          ? Math.sin(u * 10 - phase * 1.8) * 0.65
          : Math.sin(u * 17 - phase * 1.35) * 0.62 + Math.sin(u * 31 + phase * 2.05) * 0.38;
        const y = mid + mod * (h * 0.36 * energy * env);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      if (!staticOnly) {
        raf = window.requestAnimationFrame(() => drawFrame(false));
      }
    };

    if (isReducedMotion()) {
      drawFrame(true);
      return;
    }

    raf = window.requestAnimationFrame(() => drawFrame(false));
    return () => window.cancelAnimationFrame(raf);
  }, [active, loading]);

  return <canvas ref={canvasRef} aria-hidden="true" className={cn("block h-8 w-full", className)} />;
}

/** Главная 3D-дека эфира с 1-клик пультом (Таймер сна, EQ, Следующая, Лайк, Трек). */
export function HomeHeroDeck({
  hero,
  heroQueue,
  eyebrow,
  stations,
  online,
  cachedIds,
  onPlay,
  go,
  desktopLayout = false,
}: {
  hero: Station;
  heroQueue: string[];
  eyebrow: string;
  stations: Station[];
  online: boolean;
  cachedIds: Set<string>;
  onPlay: ViewProps["onPlay"];
  go: ViewProps["go"];
  desktopLayout?: boolean;
}) {
  const p = usePlayer();
  const deckRef = useRef<HTMLDivElement>(null);
  const [nowTs, setNowTs] = useState(() => Date.now());

  const isCurrent = p.station?.id === hero.id;
  const heroActive = isCurrent && (p.status === "playing" || p.status === "buffering" || p.status === "loading");
  const heroLoading = isCurrent && (p.status === "loading" || p.status === "buffering");
  const hue = hueOf(hero.name);
  const liveTrackTitle = isCurrent && p.meta?.title ? p.meta.title : null;
  const liveTrackArtist = isCurrent && p.meta?.artist ? p.meta.artist : undefined;

  useEffect(() => {
    if (!p.sleepAt) return;
    setNowTs(Date.now());
    const id = window.setInterval(() => setNowTs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [p.sleepAt]);

  const sleepMinutesLeft = p.sleepAt ? Math.max(1, Math.ceil((p.sleepAt - nowTs) / 60_000)) : null;

  const eqShortLabel = useMemo(() => {
    if (!p.equalizer.enabled) return null;
    const hit = QUICK_EQ_ROTATION.find((item) => item.id === p.equalizer.presetId);
    return hit ? hit.short : equalizerPresetName(p.equalizer);
  }, [p.equalizer]);

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch" || isReducedMotion()) return;
    const el = deckRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const nx = (e.clientX - r.left) / r.width;
    const ny = (e.clientY - r.top) / r.height;
    const ry = (nx - 0.5) * 5.2;
    const rx = (0.5 - ny) * 4.4;
    el.style.setProperty("--hero-rx", `${rx.toFixed(2)}deg`);
    el.style.setProperty("--hero-ry", `${ry.toFixed(2)}deg`);
    el.style.setProperty("--hero-mx", `${(nx * 100).toFixed(1)}%`);
    el.style.setProperty("--hero-my", `${(ny * 100).toFixed(1)}%`);
  };

  const resetTilt = () => {
    const el = deckRef.current;
    if (!el) return;
    el.style.setProperty("--hero-rx", "0deg");
    el.style.setProperty("--hero-ry", "0deg");
    el.style.setProperty("--hero-mx", "28%");
    el.style.setProperty("--hero-my", "22%");
  };

  const handleNextWave = () => {
    if (p.station && p.queue.length > 1) {
      player.step(1);
      return;
    }
    const curId = p.station?.id ?? hero.id;
    const pool = stations.filter((s) => s.id !== curId && (online || s.kind === "lan" || cachedIds.has(s.id)));
    if (!pool.length) {
      onPlay(hero, heroQueue);
      return;
    }
    const queue = player.shuffleQueue(pool);
    const next = pool.find((s) => s.id === queue[0]);
    if (next) onPlay(next, queue);
  };

  const cycleSleepTimer = () => {
    const currentStep = sleepMinutesLeft
      ? QUICK_SLEEP_STEPS.find((m) => m !== null && Math.abs(m - sleepMinutesLeft) <= 5) ?? 60
      : null;
    const idx = QUICK_SLEEP_STEPS.indexOf(currentStep);
    const next = QUICK_SLEEP_STEPS[(idx + 1) % QUICK_SLEEP_STEPS.length];
    player.setSleep(next);
    toast(next ? `Таймер сна: ${next} мин` : "Таймер сна выключен", "info");
  };

  const cycleEqualizer = () => {
    const curKey = p.equalizer.enabled ? p.equalizer.presetId : null;
    const idx = QUICK_EQ_ROTATION.findIndex((item) => item.id === curKey);
    const next = QUICK_EQ_ROTATION[(idx + 1) % QUICK_EQ_ROTATION.length];
    if (!next.id) {
      player.updateEqualizer({ ...p.equalizer, enabled: false });
      toast("Эквалайзер выключен", "info");
    } else {
      const updated = selectEqualizerPreset(p.equalizer, next.id);
      player.updateEqualizer({ ...updated, enabled: true });
      toast(`Эквалайзер: ${next.label}`, "ok");
    }
  };

  const handleSaveLiveTrack = async () => {
    if (!liveTrackTitle) return;
    const added = await saveTrack({
      title: liveTrackTitle,
      artist: liveTrackArtist,
      station: hero.name,
      stationId: hero.id,
      logo: hero.logo,
    });
    toast(added ? "Трек сохранён на главную" : "Трек уже в сохранённых", added ? "ok" : "info");
  };

  return (
    <div className={cn("home-hero-perspective", desktopLayout && "h-full")}>
      <div
        ref={deckRef}
        data-home-hero={desktopLayout ? "" : undefined}
        onPointerMove={handlePointerMove}
        onPointerLeave={resetTilt}
        style={{ "--hero-hue": hue } as CSSProperties}
        className={cn(
          "home-hero-deck p-5 sm:p-6",
          desktopLayout && "flex h-full flex-col justify-center",
          heroActive && "home-hero-deck--active"
        )}
      >
        <div className="home-hero-aura" aria-hidden="true" />
        <div className="home-hero-gridmark" aria-hidden="true" />

        <div
          className={cn(
            "relative flex gap-4 sm:gap-5",
            desktopLayout ? "flex-row items-center" : "flex-col min-[460px]:flex-row min-[460px]:items-center"
          )}
        >
          <div className="flex items-center justify-between gap-3 min-[460px]:block">
            <div className="home-cover-plinth">
              <div className={cn("home-cover-ring", heroActive && "home-cover-ring--active")} />
              <Cover
                s={hero}
                size={desktopLayout ? 132 : 104}
                className="rounded-2xl shadow-sm"
                spin={heroActive}
              />
            </div>

            {/* На узких телефонах даём мгновенную кнопку Play прямо рядом с обложкой */}
            {!desktopLayout && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted min-[460px]:hidden">
                <span className={cn("home-live-dot", heroActive && "home-live-dot--active")} />
                {heroActive ? "В эфире" : "Готов"}
              </span>
            )}
          </div>

          <div data-home-hero-copy={desktopLayout ? "" : undefined} className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                <span className={cn("home-live-dot", heroActive && "home-live-dot--active")} />
                {heroActive ? "В эфире сейчас" : eyebrow}
              </span>
              {cachedIds.has(hero.id) && (
                <span className="inline-flex items-center gap-1 rounded-md bg-ok/15 px-1.5 py-0.5 text-[11px] font-semibold text-ok">
                  <Download size={11} /> офлайн
                </span>
              )}
            </div>

            <h2 className="mt-1.5 truncate font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              {hero.name}
            </h2>

            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted sm:text-[13px]">
              <KindBadge kind={hero.kind} />
              <span className="truncate">
                {[hero.genre, hero.city].filter(Boolean).join(" · ") || "Прямой поток"}
              </span>
              {hero.kind === "vod" && hero.resumePos ? (
                <span className="font-mono text-[11px] text-ink/80">· с {fmtClock(hero.resumePos)}</span>
              ) : hero.totalSeconds > 60 ? (
                <span className="font-mono text-[11px] text-ink/75">· в эфире {fmtDuration(hero.totalSeconds, true)}</span>
              ) : null}
            </div>

            {/* Осциллограф сигнала + живой трек из эфира в 1 клик */}
            <div className="home-scope-well">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1 truncate text-xs font-medium text-ink/85">
                  {liveTrackTitle ? (
                    <span>
                      <span className="mr-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-accent">ICY</span>
                      {liveTrackArtist ? `${liveTrackArtist} — ${liveTrackTitle}` : liveTrackTitle}
                    </span>
                  ) : hero.note ? (
                    <span className="text-muted">{hero.note}</span>
                  ) : (
                    <span className="font-mono text-[11px] text-muted">
                      {heroLoading ? "БУФЕРИЗАЦИЯ ПОТОКА…" : heroActive ? "СТАБИЛЬНЫЙ ПОТОК · LIVE AUDIO" : "НАЖМИТЕ «СЛУШАТЬ» ДЛЯ ЗАПУСКА ЭФИРА"}
                    </span>
                  )}
                </div>
                {liveTrackTitle && (
                  <button
                    type="button"
                    onClick={handleSaveLiveTrack}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md bg-accent/12 px-2 py-0.5 text-[11px] font-semibold text-accent transition hover:bg-accent/20"
                    title="Сохранить текущий трек"
                  >
                    <BookmarkPlus size={12} /> В треки
                  </button>
                )}
              </div>
              <HomeSignalScope active={heroActive} loading={heroLoading} className="mt-1" />
            </div>

            {/* 1-клик аппаратный пульт управления */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onPlay(hero, heroQueue)}
                className="home-play-cta"
              >
                {heroLoading ? (
                  <Loader2 size={17} className="animate-spin" />
                ) : heroActive ? (
                  <Pause size={17} className="fill-current" />
                ) : (
                  <Play size={17} className="ml-0.5 fill-current" />
                )}
                {heroActive ? "Пауза" : "Слушать"}
              </button>

              <button
                type="button"
                onClick={handleNextWave}
                className="home-ctrl-pill"
                title="Переключить на следующую станцию"
              >
                <SkipForward size={15} />
                <span>Следующая</span>
              </button>

              <button
                type="button"
                onClick={() => void toggleFavorite(hero)}
                className={cn("home-ctrl-pill", hero.favorite && "home-ctrl-pill--active")}
                aria-label={hero.favorite ? "Убрать из избранного" : "В избранное"}
                title={hero.favorite ? "Убрать из избранного" : "Добавить в избранное"}
              >
                <Heart size={15} className={hero.favorite ? "fill-current" : ""} />
              </button>

              <button
                type="button"
                onClick={cycleSleepTimer}
                className={cn("home-ctrl-pill", sleepMinutesLeft !== null && "home-ctrl-pill--active")}
                title="Быстрый таймер сна (15 / 30 / 60 мин)"
              >
                <MoonStar size={14} />
                <span>{sleepMinutesLeft !== null ? `Сон · ${sleepMinutesLeft} м` : "Сон"}</span>
              </button>

              <button
                type="button"
                onClick={cycleEqualizer}
                className={cn("home-ctrl-pill", eqShortLabel !== null && "home-ctrl-pill--active")}
                title="Быстрый выбор профиля эквалайзера"
              >
                <SlidersHorizontal size={14} />
                <span>{eqShortLabel ? `EQ · ${eqShortLabel}` : "EQ"}</span>
              </button>

              <button
                type="button"
                onClick={() => go("catalog")}
                className="home-ctrl-pill"
              >
                <LayoutGrid size={15} />
                <span>Весь каталог</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Правая аппаратная консоль сводки за день (для десктопной «Студии»). */
export function HomeTelemetryConsole({
  today,
  streak,
  stationsCount,
  tracksCount,
  cachedCount,
  online,
  go,
  onAdd,
}: {
  today: number;
  streak: number;
  stationsCount: number;
  tracksCount: number;
  cachedCount: number;
  online: boolean;
  go: ViewProps["go"];
  onAdd: () => void;
}) {
  const dailyGoalPct = Math.min(100, Math.round((today / 3600) * 100));

  return (
    <div className="home-telemetry-console">
      <div>
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
              {online ? "СВОДКА ПРИЁМНИКА" : "АВТОНОМНЫЙ РЕЖИМ"}
            </div>
            <h3 className="font-display text-lg font-bold tracking-tight text-ink">Сегодня</h3>
          </div>
          <span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 font-mono text-[11px] font-medium text-muted">
            {new Date().toLocaleDateString("ru", { day: "numeric", month: "short" })}
          </span>
        </div>

        <div className="mt-3.5 grid grid-cols-2 gap-2.5">
          <div className="home-metric-well">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <Clock size={12} className="text-accent" /> Эфир
            </div>
            <div className="mt-1 font-display text-xl font-bold tracking-tight text-ink">
              {today > 0 ? fmtDuration(today, true) : "0 м"}
            </div>
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-line">
              <div
                className="h-full rounded-full bg-accent transition-all duration-500"
                style={{ width: `${Math.max(today > 0 ? 8 : 0, dailyGoalPct)}%` }}
              />
            </div>
          </div>

          <div className="home-metric-well">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <Flame size={12} className="text-accent" /> Серия
            </div>
            <div className="mt-1 font-display text-xl font-bold tracking-tight text-ink">{streak} дн.</div>
            <div className="mt-1 text-[11px] text-muted">
              {streak >= 2 ? "ритм держится" : "первый день"}
            </div>
          </div>

          <div className="home-metric-well">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <LayoutGrid size={12} /> Станций
            </div>
            <div className="mt-1 font-display text-xl font-bold tracking-tight text-ink">{stationsCount}</div>
            <div className="mt-1 text-[11px] text-muted">
              {cachedCount > 0 ? `${cachedCount} офлайн` : "в медиатеке"}
            </div>
          </div>

          <div className="home-metric-well">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <BookmarkCheck size={12} /> Треков
            </div>
            <div className="mt-1 font-display text-xl font-bold tracking-tight text-ink">{tracksCount}</div>
            <div className="mt-1 text-[11px] text-muted">сохранено</div>
          </div>
        </div>
      </div>

      <div className="mt-3.5 flex items-center gap-2">
        <button
          type="button"
          onClick={() => go("stats")}
          className="home-ctrl-pill flex-1 !py-2 text-xs"
        >
          <ChartColumn size={14} className="text-accent" />
          <span>Вся статистика</span>
        </button>
        <button
          type="button"
          onClick={onAdd}
          className="home-ctrl-pill !px-3 !py-2 text-xs"
          title="Добавить свою станцию или поток"
        >
          <Plus size={14} />
          <span>Поток</span>
        </button>
      </div>
    </div>
  );
}

/** Тактильная карточка быстрого запуска станции в 1 клик (Play + Лайк + Меню). */
function PresetPad({
  station,
  queue,
  online,
  cached,
  onPlay,
  onMore,
}: {
  station: Station;
  queue: string[];
  online: boolean;
  cached: boolean;
  onPlay: ViewProps["onPlay"];
  onMore: ViewProps["onMore"];
}) {
  const p = usePlayer();
  const ref = useRef<HTMLDivElement>(null);
  const current = p.station?.id === station.id;
  const active = current && (p.status === "playing" || p.status === "buffering" || p.status === "loading");
  const loading = current && (p.status === "loading" || p.status === "buffering");
  const offlineBlocked = !online && !(station.kind === "lan" || isLanUrl(station.url) || cached);

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch" || isReducedMotion()) return;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const nx = (e.clientX - r.left) / r.width;
    const ny = (e.clientY - r.top) / r.height;
    el.style.setProperty("--pad-ry", `${((nx - 0.5) * 6).toFixed(2)}deg`);
    el.style.setProperty("--pad-rx", `${((0.5 - ny) * 5).toFixed(2)}deg`);
  };

  const onLeave = () => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty("--pad-rx", "0deg");
    el.style.setProperty("--pad-ry", "0deg");
  };

  return (
    <div
      ref={ref}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      className={cn("home-pad-card group", current && "home-pad-card--current")}
    >
      <button
        type="button"
        onClick={() => onPlay(station, queue)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
        aria-label={`Играть ${station.name}`}
      >
        <div className="relative shrink-0">
          <Cover
            s={station}
            size={52}
            className={cn("rounded-xl", offlineBlocked && "opacity-50 grayscale")}
            spin={active}
          />
          <span
            className={cn(
              "pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl transition",
              active
                ? "bg-black/35 text-white opacity-100"
                : "bg-black/40 text-white opacity-0 group-hover:opacity-100"
            )}
          >
            {loading ? (
              <Loader2 size={17} className="animate-spin" />
            ) : active ? (
              <Equalizer active={p.status === "playing"} className="h-3.5 text-white" />
            ) : (
              <Play size={17} className="ml-0.5 fill-current" />
            )}
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[14px] font-semibold leading-snug text-ink">{station.name}</span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted">
            <span className="truncate">{[station.genre, station.city].filter(Boolean).join(" · ") || "Поток"}</span>
            {offlineBlocked ? (
              <WifiOff size={11} className="shrink-0 text-muted" />
            ) : cached ? (
              <Download size={11} className="shrink-0 text-ok" />
            ) : null}
          </div>
        </div>
      </button>

      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={() => void toggleFavorite(station)}
          className={cn(
            "rounded-lg p-1.5 transition",
            station.favorite
              ? "text-accent"
              : "text-muted hover:bg-surface-2 hover:text-ink"
          )}
          aria-label={station.favorite ? "Убрать из избранного" : "В избранное"}
        >
          <Heart size={15} className={station.favorite ? "fill-current" : ""} />
        </button>
        <button
          type="button"
          onClick={() => onMore(station)}
          className="rounded-lg p-1.5 text-muted transition hover:bg-surface-2 hover:text-ink"
          aria-label={`Действия со станцией ${station.name}`}
        >
          <EllipsisVertical size={15} />
        </button>
      </div>
    </div>
  );
}

/** Сетка быстрого запуска на 8 станций прямо под эфирной декой. */
export function HomePresetMatrix({
  stations,
  favs,
  recent,
  online,
  cachedIds,
  onPlay,
  onMore,
  go,
}: {
  stations: Station[];
  favs: Station[];
  recent: Station[];
  online: boolean;
  cachedIds: Set<string>;
  onPlay: ViewProps["onPlay"];
  onMore: ViewProps["onMore"];
  go: ViewProps["go"];
}) {
  const [filter, setFilter] = useState<"smart" | "favs" | "recent">("smart");

  const smartList = useMemo(() => {
    const map = new Map<string, Station>();
    for (const s of favs) if (map.size < 8) map.set(s.id, s);
    for (const s of recent) if (map.size < 8 && !map.has(s.id)) map.set(s.id, s);
    for (const s of stations) if (map.size < 8 && !map.has(s.id)) map.set(s.id, s);
    return [...map.values()];
  }, [favs, recent, stations]);

  const activeList =
    filter === "favs" && favs.length
      ? favs.slice(0, 8)
      : filter === "recent" && recent.length
        ? recent.slice(0, 8)
        : smartList;

  const queue = activeList.map((s) => s.id);

  return (
    <section className="home-enter-2">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display text-xl font-bold tracking-tight text-ink">Быстрый пульт</h2>
          <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setFilter("smart")}
              className={cn(
                "rounded-md px-2.5 py-1 font-semibold transition",
                filter === "smart" ? "bg-accent text-accent-ink" : "text-muted hover:text-ink"
              )}
            >
              Все под рукой
            </button>
            {favs.length > 0 && (
              <button
                type="button"
                onClick={() => setFilter("favs")}
                className={cn(
                  "rounded-md px-2.5 py-1 font-semibold transition",
                  filter === "favs" ? "bg-accent text-accent-ink" : "text-muted hover:text-ink"
                )}
              >
                Избранное · {favs.length}
              </button>
            )}
            {recent.length > 0 && (
              <button
                type="button"
                onClick={() => setFilter("recent")}
                className={cn(
                  "rounded-md px-2.5 py-1 font-semibold transition",
                  filter === "recent" ? "bg-accent text-accent-ink" : "text-muted hover:text-ink"
                )}
              >
                Недавние
              </button>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => go("catalog")}
          className="text-sm font-semibold text-accent transition hover:opacity-80"
        >
          Все станции →
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 2xl:grid-cols-4">
        {activeList.map((s) => (
          <PresetPad
            key={s.id}
            station={s}
            queue={queue}
            online={online}
            cached={cachedIds.has(s.id)}
            onPlay={onPlay}
            onMore={onMore}
          />
        ))}
      </div>
    </section>
  );
}

/** Тактильные клавиши «Под настроение». */
export function HomeMoodStrip({
  moods,
  moodIcons,
  onPlayMood,
  bleed = false,
}: {
  moods: [string, Station[]][];
  moodIcons: Record<string, LucideIcon>;
  onPlayMood: (list: Station[]) => void;
  bleed?: boolean;
}) {
  if (!moods.length) return null;
  return (
    <section className="home-enter-3">
      <SectionTitle>Под настроение</SectionTitle>
      <Rail className={cn("gap-2.5 pb-1.5", bleed && "-mx-4 px-4 md:-mx-8 md:px-8 lg:-mx-10 lg:px-10")}>
        {moods.map(([mood, list]) => {
          const Icon = moodIcons[mood] ?? Music;
          return (
            <button
              key={mood}
              type="button"
              onClick={() => onPlayMood(list)}
              className="home-mood-key group text-left"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-2 text-ink transition group-hover:bg-accent group-hover:text-accent-ink">
                <Icon size={18} />
              </span>
              <span>
                <span className="block font-display text-sm font-semibold leading-tight text-ink">{mood}</span>
                <span className="font-mono text-[11px] text-muted">{list.length} ст. · микс</span>
              </span>
            </button>
          );
        })}
      </Rail>
    </section>
  );
}

/** Строка внутри объединённой секции библиотеки с быстрыми действиями. */
function HubStationRow({
  station,
  queue,
  online,
  cached,
  rank,
  metaRight,
  onPlay,
  onMore,
}: {
  station: Station;
  queue: string[];
  online: boolean;
  cached: boolean;
  rank?: number;
  metaRight?: string;
  onPlay: ViewProps["onPlay"];
  onMore: ViewProps["onMore"];
}) {
  const p = usePlayer();
  const current = p.station?.id === station.id;
  const active = current && (p.status === "playing" || p.status === "buffering" || p.status === "loading");
  const off = !online && !(station.kind === "lan" || isLanUrl(station.url) || cached);

  return (
    <div
      className={cn(
        "group flex items-center gap-2 rounded-xl px-2.5 py-2 transition hover:bg-surface-2",
        current && "bg-accent/10"
      )}
    >
      <button
        type="button"
        onClick={() => onPlay(station, queue)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        {rank !== undefined && (
          <span className="w-5 shrink-0 text-center font-mono text-xs font-bold text-muted">
            {String(rank).padStart(2, "0")}
          </span>
        )}
        <Cover s={station} size={42} className={cn("rounded-lg", off && "opacity-50 grayscale")} spin={active} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold text-ink">{station.name}</div>
          <div className="truncate text-xs text-muted">
            {[station.genre, station.city].filter(Boolean).join(" · ") || "Без категории"}
          </div>
        </div>
        {current && <Equalizer active={active} className="shrink-0 text-accent" />}
        {metaRight && <span className="hidden shrink-0 font-mono text-xs text-muted sm:inline">{metaRight}</span>}
      </button>

      <button
        type="button"
        onClick={() => void toggleFavorite(station)}
        className={cn(
          "shrink-0 rounded-lg p-1.5 transition",
          station.favorite ? "text-accent" : "text-muted hover:text-ink"
        )}
        aria-label={station.favorite ? "Убрать из избранного" : "В избранное"}
      >
        <Heart size={15} className={station.favorite ? "fill-current" : ""} />
      </button>
      <button
        type="button"
        onClick={() => onMore(station)}
        className="shrink-0 rounded-lg p-1.5 text-muted transition hover:text-ink"
        aria-label={`Действия со станцией ${station.name}`}
      >
        <EllipsisVertical size={15} />
      </button>
    </div>
  );
}

/** Объединённый 3-вкладочный модуль вместо длинной простыни (Избранное / Недавние / Топ). */
export function HomeLibraryDeck({
  favs,
  recent,
  top,
  online,
  cachedIds,
  agoFn,
  onPlay,
  onMore,
  go,
}: {
  favs: Station[];
  recent: Station[];
  top: Station[];
  online: boolean;
  cachedIds: Set<string>;
  agoFn: (ts: number) => string;
  onPlay: ViewProps["onPlay"];
  onMore: ViewProps["onMore"];
  go: ViewProps["go"];
}) {
  const [manualTab, setManualTab] = useState<"favs" | "recent" | "top" | null>(null);
  const autoTab: "favs" | "recent" | "top" = favs.length ? "favs" : recent.length ? "recent" : "top";
  const tab = manualTab ?? autoTab;

  const tabIndex = tab === "favs" ? 0 : tab === "recent" ? 1 : 2;

  return (
    <section className="home-enter-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-ink">Ваша радиотека</h2>
          <p className="text-xs text-muted">Избранные волны, история эфира и личный рейтинг в одном окне</p>
        </div>
        <button
          type="button"
          onClick={() => go(tab === "top" ? "stats" : "catalog")}
          className="text-sm font-semibold text-accent transition hover:opacity-80"
        >
          {tab === "top" ? "Подробная статистика →" : "Открыть каталог →"}
        </button>
      </div>

      <div className="home-library-shell p-3 sm:p-4">
        <div className="home-seg-track" role="tablist" aria-label="Разделы радиотеки">
          <div
            className="home-seg-thumb"
            style={{ transform: `translate3d(${tabIndex * 100}%, 0, 0)` }}
          />
          {(
            [
              ["favs", "Избранное", favs.length],
              ["recent", "Недавние", recent.length],
              ["top", "Топ станций", top.length],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setManualTab(id)}
              className={cn(
                "relative z-10 flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition sm:text-[13px]",
                tab === id ? "text-ink" : "text-muted hover:text-ink"
              )}
            >
              <span className="truncate">{label}</span>
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.2 font-mono text-[10px]",
                  tab === id ? "bg-accent/14 text-accent" : "bg-surface/70 text-muted"
                )}
              >
                {count}
              </span>
            </button>
          ))}
        </div>

        <div key={tab} className="home-tab-panel mt-3">
          {tab === "favs" &&
            (favs.length ? (
              <div className="grid gap-1 lg:grid-cols-2">
                {favs.slice(0, 8).map((s) => (
                  <HubStationRow
                    key={s.id}
                    station={s}
                    queue={favs.map((x) => x.id)}
                    online={online}
                    cached={cachedIds.has(s.id)}
                    metaRight={s.totalSeconds > 60 ? fmtDuration(s.totalSeconds, true) : undefined}
                    onPlay={onPlay}
                    onMore={onMore}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
                Нажмите на сердечко у любой станции на пульте или в плеере — она закрепится здесь для мгновенного запуска.
              </div>
            ))}

          {tab === "recent" &&
            (recent.length ? (
              <div className="grid gap-1 lg:grid-cols-2">
                {recent.slice(0, 8).map((s) => (
                  <HubStationRow
                    key={s.id}
                    station={s}
                    queue={recent.map((x) => x.id)}
                    online={online}
                    cached={cachedIds.has(s.id)}
                    metaRight={s.lastPlayedAt ? agoFn(s.lastPlayedAt) : undefined}
                    onPlay={onPlay}
                    onMore={onMore}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
                Включите любую волну — здесь появится живая хронология ваших эфиров.
              </div>
            ))}

          {tab === "top" &&
            (top.length ? (
              <div className="grid gap-1 lg:grid-cols-2">
                {top.slice(0, 8).map((s, i) => (
                  <HubStationRow
                    key={s.id}
                    station={s}
                    rank={i + 1}
                    queue={top.map((x) => x.id)}
                    online={online}
                    cached={cachedIds.has(s.id)}
                    metaRight={fmtDuration(s.totalSeconds, true)}
                    onPlay={onPlay}
                    onMore={onMore}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
                Послушайте несколько станций — приёмник автоматически соберёт ваш топ по времени в эфире.
              </div>
            ))}
        </div>
      </div>
    </section>
  );
}

/** Первое включение без станций — скульптурный 3D-приёмник вместо тёмного баннера. */
export function HomeEmptyState({
  onAdd,
  onScan,
  onDemo,
}: {
  onAdd: () => void;
  onScan: () => void;
  onDemo: () => void;
}) {
  return (
    <div className="mx-auto max-w-3xl py-3 md:py-10">
      <div className="home-empty-chassis p-6 sm:p-8 md:p-10">
        <div className="home-hero-gridmark" aria-hidden="true" />

        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2.5 rounded-full border border-line bg-surface px-3.5 py-1.5 shadow-2xs">
            <span className="home-live-dot home-live-dot--active" />
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-ink">
              POCKET RADIO · ГОТОВ К ПРИЁМУ
            </span>
          </div>
          <span className="font-mono text-xs font-semibold text-muted">FM / HLS / LAN / OFFLINE</span>
        </div>

        <div className="relative mt-6 flex flex-col gap-5 sm:flex-row sm:items-center">
          <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl border border-line bg-surface shadow-md">
            <Radio size={34} className="text-accent" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-3xl font-bold leading-tight tracking-tight text-ink md:text-4xl">
              Ваше радио — только ваши потоки
            </h1>
            <p className="mt-2.5 max-w-xl text-[15px] leading-relaxed text-muted">
              «Быстрый старт» развернёт проверенную коллекцию станций разных жанров за секунду. Добавляйте собственные потоки, скачивайте выпуски офлайн и переключайте волны в один клик.
            </p>
          </div>
        </div>

        <div className="home-scope-well mt-6">
          <div className="mb-1 flex items-center justify-between font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
            <span>Шкала эфира · Ожидание первой станции</span>
            <span className="text-accent">101.8 MHz</span>
          </div>
          <HomeSignalScope active={true} />
        </div>

        <div className="mt-6 flex flex-wrap gap-2.5">
          <button
            type="button"
            className={btnPrimary}
            onClick={async () => {
              const n = await installStarter();
              toast(
                n ? `Готово: добавлено ${n} станций. Нажмите на любую, чтобы послушать` : "Стартовый набор уже установлен",
                n ? "ok" : "info"
              );
            }}
          >
            <Sparkles size={18} /> Быстрый старт
          </button>
          <button type="button" className={btnGhost} onClick={onDemo}>
            <Compass size={16} /> Выбрать подборки
          </button>
          <button type="button" className={btnGhost} onClick={onAdd}>
            <Plus size={16} /> Добавить свою
          </button>
          <button type="button" className={btnGhost} onClick={onScan}>
            <QrCode size={16} /> Сканировать QR
          </button>
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {(
          [
            [House, "Музыка без интернета", "Скачанные плейлисты и свои треки работают автономно"],
            [ChartColumn, "Точная телеметрия", "Часы эфира, серии дней, топ станций и диагностика"],
            [MoonStar, "Пульт в 1 клик", "Таймер сна, 10-полосный эквалайзер и мгновенные пресеты"],
          ] as [LucideIcon, string, string][]
        ).map(([Icon, title, desc]) => (
          <div key={title} className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/12 text-accent">
              <Icon size={18} />
            </div>
            <div className="mt-3 font-display font-semibold text-ink">{title}</div>
            <div className="mt-1 text-xs leading-relaxed text-muted">{desc}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
