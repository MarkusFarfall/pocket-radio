import { memo, useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  Award,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Download,
  Flame,
  Layers,
  Play,
  Radio,
  RotateCcw,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Trophy,
  Wifi,
  X,
} from "lucide-react";
import { cn } from "../../utils/cn";
import type { PlayEvent, Session, Station } from "../types";
import { addCalendarDays, dayStart, secondsInRange, streakDays } from "../../lib/stats";
import {
  HEAT_LEVELS,
  WEEKDAYS,
  WEEKDAYS_SHORT,
  buildComparisons,
  buildHeatmap,
  buildPersona,
  partShares,
  sumsFromWeeklyMatrix,
  weeklyMatrix,
  type Heatmap,
  type PartShare,
} from "../../lib/statsInsights";
import { Cover } from "../ui/Cover";
import { Chip, EmptyState, PageHeader, SearchInput, Segmented, useCountUp } from "../ui/primitives";
import { KIND_LABEL, fmtBytes, fmtDuration, plural } from "../util";

type Period = "7" | "30" | "90" | "365" | "all";
type Metric = "time" | "sessions" | "stations" | "offline" | "traffic";
type ChartMode = "bars" | "cumulative" | "split";
type Granularity = "auto" | "day" | "week" | "month";
type Cat = "genre" | "mood" | "kind" | "city";
type SessionFilter = "all" | "bucket" | "offline" | "long";

const DAY_MS = 86_400_000;

const PERIODS: { id: Period; label: string; days: number | null }[] = [
  { id: "7", label: "7 дн", days: 7 },
  { id: "30", label: "30 дн", days: 30 },
  { id: "90", label: "90 дн", days: 90 },
  { id: "365", label: "Год", days: 365 },
  { id: "all", label: "Всё", days: null },
];

const METRICS: { id: Metric; label: string; short: string }[] = [
  { id: "time", label: "Время", short: "Время" },
  { id: "sessions", label: "Сессии", short: "Сессии" },
  { id: "stations", label: "Станции", short: "Волны" },
  { id: "offline", label: "Офлайн", short: "Офлайн" },
  { id: "traffic", label: "Трафик", short: "Трафик" },
];

interface BucketPoint {
  index: number;
  start: number;
  end: number;
  label: string;
  shortLabel: string;
  seconds: number;
  onlineSeconds: number;
  offlineSeconds: number;
  sessionsCount: number;
  stationsCount: number;
  trafficBytes: number;
  prevSeconds: number;
  prevSessionsCount: number;
  prevStationsCount: number;
  prevOfflineSeconds: number;
  prevTrafficBytes: number;
  topStations: { id: string; name: string; logo?: string; sec: number }[];
}

function metricValue(b: BucketPoint, metric: Metric, previous = false): number {
  if (previous) {
    if (metric === "sessions") return b.prevSessionsCount;
    if (metric === "stations") return b.prevStationsCount;
    if (metric === "offline") return b.prevOfflineSeconds;
    if (metric === "traffic") return b.prevTrafficBytes;
    return b.prevSeconds;
  }
  if (metric === "sessions") return b.sessionsCount;
  if (metric === "stations") return b.stationsCount;
  if (metric === "offline") return b.offlineSeconds;
  if (metric === "traffic") return b.trafficBytes;
  return b.seconds;
}

function formatMetric(val: number, metric: Metric, short = false): string {
  if (metric === "sessions") {
    const n = Math.round(val);
    return short ? `${n}` : `${n} ${plural(n, "сессия", "сессии", "сессий")}`;
  }
  if (metric === "stations") {
    const n = Math.round(val);
    return short ? `${n}` : `${n} ${plural(n, "станция", "станции", "станций")}`;
  }
  if (metric === "traffic") return fmtBytes(Math.max(0, val));
  return fmtDuration(Math.max(0, val), true);
}

function pctDelta(cur: number, prev: number): number | null {
  if (prev <= 0) return cur > 0 ? null : 0;
  return Math.round(((cur - prev) / prev) * 100);
}

const Card = ({
  title,
  hint,
  right,
  children,
  className,
  i = 0,
}: {
  title: string;
  hint?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  i?: number;
}) => (
  <section className={cn("card rise min-w-0 overflow-hidden p-4 md:p-5", className)} style={{ ["--i" as string]: i }}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h3 className="font-display text-[1.04rem] font-bold tracking-tight">{title}</h3>
        {hint && <p className="mt-0.5 text-xs leading-relaxed text-muted">{hint}</p>}
      </div>
      {right}
    </div>
    <div className="mt-4 min-w-0">{children}</div>
  </section>
);

function Kpi({
  label,
  value,
  sub,
  i,
  className,
}: {
  label: string;
  value: number | string;
  sub?: string;
  i: number;
  className?: string;
}) {
  const n = typeof value === "number" ? value : 0;
  const v = useCountUp(n, 850);
  return (
    <div className={cn("card rise min-w-0 overflow-hidden p-3.5 sm:p-4", className)} style={{ ["--i" as string]: i }}>
      <div className="eyebrow truncate">{label}</div>
      <div className="mt-2 truncate font-display text-xl font-bold leading-none tracking-tight tnum sm:text-2xl">
        {typeof value === "number" ? Math.round(v) : value}
      </div>
      {sub && <div className="mt-1.5 truncate text-[0.7rem] font-medium text-muted">{sub}</div>}
    </div>
  );
}

const DayPulseCard = memo(function DayPulseCard({
  hourly,
  parts,
  maxHourSec,
}: {
  hourly: number[];
  parts: PartShare[];
  maxHourSec: number;
}) {
  const [selectedHour, setSelectedHour] = useState<number | null>(null);
  return (
    <Card
      title="Пульс суток (0:00 – 23:00)"
      hint={
        selectedHour != null
          ? `${String(selectedHour).padStart(2, "0")}:00–${String((selectedHour + 1) % 24).padStart(2, "0")}:00 · ${fmtDuration(hourly[selectedHour] ?? 0, true)}`
          : "Распределение времени по частям дня и каждому часу суток"
      }
      i={4}
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {parts.map((pt) => (
          <div key={pt.id} className="rounded-2xl bg-surface-2 p-2.5">
            <div className="flex items-center justify-between text-[0.68rem] font-semibold text-muted">
              <span>{pt.label}</span>
              <span className="tnum">{pt.hours}</span>
            </div>
            <div className="mt-1 font-display text-base font-bold tnum">{Math.round(pt.share)}%</div>
            <div className="mt-0.5 text-[0.68rem] text-muted tnum">{fmtDuration(pt.seconds, true)}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 flex h-24 items-end gap-1" onMouseLeave={() => setSelectedHour(null)}>
        {hourly.map((sec, h) => {
          const pct = (sec / maxHourSec) * 100;
          const active = selectedHour === h;
          return (
            <button
              key={h}
              type="button"
              onMouseEnter={() => setSelectedHour(h)}
              onClick={() => setSelectedHour(selectedHour === h ? null : h)}
              aria-label={`${h}:00 — ${fmtDuration(sec, true)}`}
              className="group flex h-full flex-1 flex-col justify-end"
            >
              <span
                className={cn(
                  "w-full rounded-t-[4px] transition-all",
                  sec > 0 ? "bg-tint-strong" : "bg-surface-2",
                  active ? "opacity-100 ring-2 ring-ink/30" : "opacity-80 group-hover:opacity-100"
                )}
                style={{ height: `${sec > 0 ? Math.max(8, pct) : 5}%` }}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-1.5 flex justify-between text-[0.65rem] font-semibold text-muted tnum">
        <span>00:00</span>
        <span>06:00</span>
        <span>12:00</span>
        <span>18:00</span>
        <span>23:00</span>
      </div>
    </Card>
  );
});

const YearHeatmapCard = memo(function YearHeatmapCard({ heatmap }: { heatmap: Heatmap }) {
  const [selectedHeatCell, setSelectedHeatCell] = useState<{ day: number; seconds: number } | null>(null);
  return (
    <Card
      title="Карта активности за год"
      hint={
        selectedHeatCell
          ? `${new Date(selectedHeatCell.day).toLocaleDateString("ru", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
            })} — ${selectedHeatCell.seconds > 0 ? fmtDuration(selectedHeatCell.seconds, true) : "без прослушиваний"}`
          : `53 недели · ${heatmap.activeDays} ${plural(heatmap.activeDays, "активный день", "активных дня", "активных дней")} (от 5 минут) · пик ${fmtDuration(heatmap.maxSeconds, true)}`
      }
      i={5}
      right={
        <div className="flex items-center gap-1.5 text-[0.68rem] font-semibold text-muted">
          <span>Меньше</span>
          {[0, 1, 2, 3, 4].map((lvl) => (
            <i
              key={lvl}
              className="h-3 w-3 rounded-[3px]"
              style={{
                background:
                  lvl === 0
                    ? "var(--surface-2)"
                    : `color-mix(in oklab, var(--tint-strong) ${lvl * 25}%, var(--surface-2))`,
              }}
            />
          ))}
          <span>Больше</span>
        </div>
      }
    >
      <div className="-mx-1 overflow-x-auto px-1 pb-1 no-scrollbar" onMouseLeave={() => setSelectedHeatCell(null)}>
        <div className="min-w-[44rem]">
          <div className="relative mb-1.5 h-4 text-[0.65rem] font-semibold text-muted">
            {heatmap.months.map((m) => (
              <span
                key={`${m.index}-${m.label}`}
                className="absolute capitalize"
                style={{ left: `${(m.index / heatmap.columns.length) * 100}%` }}
              >
                {m.label}
              </span>
            ))}
          </div>

          <div className="grid grid-flow-col grid-rows-7 gap-[3px]">
            {heatmap.columns.flatMap((col) =>
              col.map((cell) => {
                if (cell.level === null) {
                  return <i key={cell.day} className="aspect-square rounded-[4px] opacity-0" />;
                }
                const active = selectedHeatCell?.day === cell.day;
                return (
                  <button
                    key={cell.day}
                    type="button"
                    onMouseEnter={() => setSelectedHeatCell({ day: cell.day, seconds: cell.seconds })}
                    onClick={() =>
                      setSelectedHeatCell(
                        selectedHeatCell?.day === cell.day ? null : { day: cell.day, seconds: cell.seconds }
                      )
                    }
                    aria-label={`${new Date(cell.day).toLocaleDateString("ru")} — ${fmtDuration(cell.seconds, true)}`}
                    className={cn(
                      "aspect-square rounded-[4px] transition-transform",
                      active && "scale-125 ring-1 ring-ink"
                    )}
                    style={{
                      background:
                        cell.level === 0
                          ? "var(--surface-2)"
                          : `color-mix(in oklab, var(--tint-strong) ${cell.level * 25}%, var(--surface-2))`,
                    }}
                  />
                );
              })
            )}
          </div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-[0.68rem] text-muted">
        {HEAT_LEVELS.map((hl) => (
          <span key={hl.level} className="inline-flex items-center gap-1">
            <i
              className="h-2.5 w-2.5 rounded-[3px]"
              style={{ background: `color-mix(in oklab, var(--tint-strong) ${hl.level * 25}%, var(--surface-2))` }}
            />
            {hl.label}
          </span>
        ))}
      </div>
    </Card>
  );
});

const WeekMatrixCard = memo(function WeekMatrixCard({
  matrix,
  matrixMax,
}: {
  matrix: number[][];
  matrixMax: number;
}) {
  const [selectedMatrixCell, setSelectedMatrixCell] = useState<{ d: number; h: number } | null>(null);
  return (
    <Card
      title="Тепловая матрица недели"
      hint={
        selectedMatrixCell
          ? `${WEEKDAYS[selectedMatrixCell.d]}, ${String(selectedMatrixCell.h).padStart(2, "0")}:00 — ${fmtDuration(
              matrix[selectedMatrixCell.d][selectedMatrixCell.h],
              true
            )}`
          : "Наведите на клетку, чтобы увидеть активность в конкретный день и час"
      }
      i={6}
    >
      <div
        className="grid min-w-0 grid-cols-[1.5rem_1fr] gap-x-1.5 gap-y-[3px] sm:gap-x-2"
        aria-label="Когда вы слушаете: день недели и час"
        onMouseLeave={() => setSelectedMatrixCell(null)}
      >
        {matrix.map((row, d) => (
          <div key={d} className="contents">
            <span className="self-center text-[0.64rem] font-bold text-muted">{WEEKDAYS_SHORT[d]}</span>
            <div className="grid min-w-0 gap-[2px] sm:gap-[3px]" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
              {row.map((v: number, h: number) => {
                const isSel = selectedMatrixCell?.d === d && selectedMatrixCell?.h === h;
                return (
                  <button
                    key={h}
                    type="button"
                    onMouseEnter={() => setSelectedMatrixCell({ d, h })}
                    onClick={() => setSelectedMatrixCell(isSel ? null : { d, h })}
                    aria-label={`${WEEKDAYS[d]} ${h}:00 · ${fmtDuration(v, true)}`}
                    className={cn("aspect-square rounded-[2px] sm:rounded-[3px]", isSel && "ring-1 ring-ink")}
                    style={{
                      background: v
                        ? `color-mix(in oklab, var(--tint-strong) ${18 + (v / matrixMax) * 82}%, var(--surface-2))`
                        : "var(--surface-2)",
                    }}
                  />
                );
              })}
            </div>
          </div>
        ))}
        <span />
        <div className="mt-1 flex justify-between text-[0.62rem] font-semibold text-muted tnum">
          <span>0</span>
          <span>6</span>
          <span>12</span>
          <span>18</span>
          <span>23</span>
        </div>
      </div>
    </Card>
  );
});

export interface StatsProps {
  sessions: Session[];
  events: PlayEvent[];
  stations?: Station[];
  onPlayStation?: (s: Station) => void;
  onGoCatalog?: () => void;
}

export const Stats = memo(function Stats({ sessions, events, stations = [], onPlayStation, onGoCatalog }: StatsProps) {
  const [period, setPeriod] = useState<Period>("30");
  const [windowOffset, setWindowOffset] = useState(0); // 0 = текущий период, 1 = шаг назад и т.д.
  const [metric, setMetric] = useState<Metric>("time");
  const [chartMode, setChartMode] = useState<ChartMode>("bars");
  const [granularity, setGranularity] = useState<Granularity>("auto");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState<number | null>(null);

  const [cat, setCat] = useState<Cat>("genre");
  const [selectedCatKey, setSelectedCatKey] = useState<string | null>(null);

  const [sessionFilter, setSessionFilter] = useState<SessionFilter>("all");
  const [sessionQuery, setSessionQuery] = useState("");
  const [sessionLimit, setSessionLimit] = useState(10);

  const stationById = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);

  const handlePeriodChange = (next: Period) => {
    setPeriod(next);
    setGranularity("auto");
    setWindowOffset(0);
    setPinnedIdx(null);
    setHoverIdx(null);
    if (sessionFilter === "bucket") setSessionFilter("all");
  };

  // Границы выбранного интервала времени
  const { rangeStart, rangeEnd, spanDays, prevStart, prevEnd } = useMemo(() => {
    const today0 = dayStart(Date.now());
    const pSpec = PERIODS.find((p) => p.id === period)!;
    if (pSpec.days === null) {
      const earliest = sessions.length
        ? dayStart(sessions.reduce((min, s) => Math.min(min, s.startedAt), Date.now()))
        : addCalendarDays(today0, -29);
      const end = addCalendarDays(today0, 1);
      const totalDays = Math.max(7, Math.round((end - earliest) / DAY_MS));
      return {
        rangeStart: earliest,
        rangeEnd: end,
        spanDays: totalDays,
        prevStart: earliest - totalDays * DAY_MS,
        prevEnd: earliest,
      };
    }
    const days = pSpec.days;
    const end = addCalendarDays(today0, 1 - windowOffset * days);
    const start = addCalendarDays(end, -days);
    const pEnd = start;
    const pStart = addCalendarDays(pEnd, -days);
    return {
      rangeStart: start,
      rangeEnd: end,
      spanDays: days,
      prevStart: pStart,
      prevEnd: pEnd,
    };
  }, [period, windowOffset, sessions]);

  // Сессии с точным пропорциональным пересечением границ интервала
  const curSessions = useMemo(
    () =>
      sessions
        .map((s) => ({ s, sec: secondsInRange(s, rangeStart, rangeEnd) }))
        .filter((x) => x.sec > 0),
    [sessions, rangeStart, rangeEnd]
  );

  const prevSessions = useMemo(
    () =>
      sessions
        .map((s) => ({ s, sec: secondsInRange(s, prevStart, prevEnd) }))
        .filter((x) => x.sec > 0),
    [sessions, prevStart, prevEnd]
  );

  const totalSec = useMemo(() => curSessions.reduce((a, x) => a + x.sec, 0), [curSessions]);
  const prevTotalSec = useMemo(() => prevSessions.reduce((a, x) => a + x.sec, 0), [prevSessions]);
  const deltaPct = period === "all" ? null : pctDelta(totalSec, prevTotalSec);

  const offlineSec = useMemo(
    () => curSessions.filter((x) => x.s.offline).reduce((a, x) => a + x.sec, 0),
    [curSessions]
  );
  const trafficBytes = useMemo(
    () => curSessions.filter((x) => !x.s.offline).reduce((a, x) => a + (x.s.bitrate ?? 128) * 125 * x.sec, 0),
    [curSessions]
  );
  const activeDaysCount = useMemo(() => {
    const days = new Set<number>();
    for (const { s } of curSessions) {
      const from = Math.max(s.startedAt, rangeStart);
      const to = Math.min(Math.max(s.startedAt, s.endedAt), rangeEnd - 1);
      for (let d = dayStart(from); d <= dayStart(to); d = addCalendarDays(d, 1)) {
        days.add(d);
      }
    }
    return days.size;
  }, [curSessions, rangeStart, rangeEnd]);

  const uniqueStationsCount = useMemo(() => new Set(curSessions.map((x) => x.s.stationId)).size, [curSessions]);
  const currentStreak = useMemo(() => streakDays(sessions), [sessions]);

  // Определяем шаг разбиения графика динамики
  const resolvedStepDays = useMemo(() => {
    if (granularity === "day") return spanDays > 120 ? 3 : 1;
    if (granularity === "week") return 7;
    if (granularity === "month") return 30;
    if (spanDays <= 35) return 1;
    if (spanDays <= 120) return 3;
    if (spanDays <= 400) return 7;
    return 14;
  }, [granularity, spanDays]);

  // Построение интерактивных интервалов (столбиков) динамики
  const buckets: BucketPoint[] = useMemo(() => {
    const step = resolvedStepDays;
    const count = Math.max(1, Math.ceil(spanDays / step));
    const result: BucketPoint[] = [];

    for (let i = 0; i < count; i++) {
      const bStart = addCalendarDays(rangeStart, i * step);
      const bEnd = Math.min(rangeEnd, addCalendarDays(bStart, step));
      const pStart = addCalendarDays(prevStart, i * step);
      const pEnd = Math.min(prevEnd, addCalendarDays(pStart, step));

      let seconds = 0;
      let onlineSeconds = 0;
      let offlineSeconds = 0;
      let sessionsCount = 0;
      let traffic = 0;
      const stationSet = new Set<string>();
      const stationTotals = new Map<string, { id: string; name: string; logo?: string; sec: number }>();

      for (const { s } of curSessions) {
        const sec = secondsInRange(s, bStart, bEnd);
        if (sec <= 0) continue;
        seconds += sec;
        if (s.offline) offlineSeconds += sec;
        else {
          onlineSeconds += sec;
          traffic += (s.bitrate ?? 128) * 125 * sec;
        }
        sessionsCount += 1;
        stationSet.add(s.stationId);
        const curSt = stationTotals.get(s.stationId);
        if (curSt) curSt.sec += sec;
        else {
          stationTotals.set(s.stationId, {
            id: s.stationId,
            name: s.stationName || "Станция",
            logo: s.stationLogo,
            sec,
          });
        }
      }

      let prevSec = 0;
      let prevOff = 0;
      let prevSess = 0;
      let prevTraf = 0;
      const prevStSet = new Set<string>();
      if (period !== "all") {
        for (const { s } of prevSessions) {
          const sec = secondsInRange(s, pStart, pEnd);
          if (sec <= 0) continue;
          prevSec += sec;
          if (s.offline) prevOff += sec;
          else prevTraf += (s.bitrate ?? 128) * 125 * sec;
          prevSess += 1;
          prevStSet.add(s.stationId);
        }
      }

      const d0 = new Date(bStart);
      const dLast = new Date(Math.max(bStart, bEnd - 1));
      const shortLabel =
        step === 1
          ? spanDays <= 7
            ? `${WEEKDAYS_SHORT[(d0.getDay() + 6) % 7]} ${d0.getDate()}`
            : d0.toLocaleDateString("ru", { day: "numeric", month: "short" }).replace(".", "")
          : `${d0.getDate()} ${d0.toLocaleDateString("ru", { month: "short" }).replace(".", "")}`;

      const label =
        step === 1
          ? d0.toLocaleDateString("ru", { weekday: "short", day: "numeric", month: "long" })
          : `${d0.toLocaleDateString("ru", { day: "numeric", month: "short" }).replace(".", "")} — ${dLast
              .toLocaleDateString("ru", { day: "numeric", month: "short" })
              .replace(".", "")}`;

      result.push({
        index: i,
        start: bStart,
        end: bEnd,
        label,
        shortLabel,
        seconds,
        onlineSeconds,
        offlineSeconds,
        sessionsCount,
        stationsCount: stationSet.size,
        trafficBytes: traffic,
        prevSeconds: prevSec,
        prevSessionsCount: prevSess,
        prevStationsCount: prevStSet.size,
        prevOfflineSeconds: prevOff,
        prevTrafficBytes: prevTraf,
        topStations: [...stationTotals.values()].sort((a, b) => b.sec - a.sec).slice(0, 3),
      });
    }
    return result;
  }, [resolvedStepDays, spanDays, rangeStart, rangeEnd, prevStart, prevEnd, curSessions, prevSessions, period]);

  const activeBucketIdx = hoverIdx ?? pinnedIdx;
  const activeBucket = activeBucketIdx != null ? buckets[activeBucketIdx] ?? null : null;

  // Серии значений для выбранной метрики и режима графика
  const chartData = useMemo(() => {
    const curVals = buckets.map((b) => metricValue(b, metric, false));
    const prevVals = buckets.map((b) => metricValue(b, metric, true));

    // Скользящее среднее (окно 3..5 точек)
    const win = curVals.length >= 14 ? 5 : 3;
    const movingAvg = curVals.map((_, idx) => {
      const from = Math.max(0, idx - Math.floor(win / 2));
      const to = Math.min(curVals.length, from + win);
      const slice = curVals.slice(from, to);
      return slice.reduce((a, v) => a + v, 0) / Math.max(1, slice.length);
    });

    // Накопительные суммы
    const cumCur: number[] = [];
    const cumPrev: number[] = [];
    let accC = 0;
    let accP = 0;
    for (let i = 0; i < curVals.length; i++) {
      accC += curVals[i];
      accP += prevVals[i];
      cumCur.push(accC);
      cumPrev.push(accP);
    }

    const avgVal = curVals.reduce((a, v) => a + v, 0) / Math.max(1, curVals.length);
    const peakIdx = curVals.reduce((best, v, i) => (v > (curVals[best] ?? -1) ? i : best), 0);

    const maxBar = Math.max(...curVals, ...(period === "all" ? [0] : prevVals), 1);
    const maxCum = Math.max(...cumCur, ...(period === "all" ? [0] : cumPrev), 1);
    const maxSplit = Math.max(...buckets.map((b) => b.seconds), 1);

    return { curVals, prevVals, movingAvg, cumCur, cumPrev, avgVal, peakIdx, maxBar, maxCum, maxSplit };
  }, [buckets, metric, period]);

  // Почасовая и недельная аналитика за один проход через weeklyMatrix
  const rawPeriodSessions = useMemo(() => curSessions.map((x) => x.s), [curSessions]);
  const matrix = useMemo(() => weeklyMatrix(rawPeriodSessions, rangeStart, rangeEnd), [rawPeriodSessions, rangeStart, rangeEnd]);
  const { hourly, weekdaySec } = useMemo(() => sumsFromWeeklyMatrix(matrix), [matrix]);
  const parts = useMemo(() => partShares(hourly), [hourly]);

  const maxHourSec = Math.max(...hourly, 1);
  const maxWeekdaySec = Math.max(...weekdaySec, 1);
  const matrixMax = Math.max(...matrix.flat(), 1);

  const weekdayTotal = weekdaySec.slice(0, 5).reduce((a, v) => a + v, 0);
  const weekendTotal = weekdaySec.slice(5).reduce((a, v) => a + v, 0);

  // Категории с динамикой к прошлому периоду
  const categoryStats = useMemo(() => {
    const curMap = new Map<string, { sec: number; count: number }>();
    const prevMap = new Map<string, number>();

    const keyOf = (s: Session) =>
      (cat === "genre" ? s.genre : cat === "mood" ? s.mood : cat === "kind" ? KIND_LABEL[s.kind] : s.city)?.trim() || "Без метки";

    for (const { s, sec } of curSessions) {
      const k = keyOf(s);
      const prev = curMap.get(k);
      if (prev) {
        prev.sec += sec;
        prev.count += 1;
      } else {
        curMap.set(k, { sec, count: 1 });
      }
    }
    for (const { s, sec } of prevSessions) {
      const k = keyOf(s);
      prevMap.set(k, (prevMap.get(k) ?? 0) + sec);
    }

    return [...curMap.entries()]
      .map(([name, info]) => ({
        name,
        sec: info.sec,
        count: info.count,
        prevSec: prevMap.get(name) ?? 0,
        delta: period === "all" ? null : pctDelta(info.sec, prevMap.get(name) ?? 0),
      }))
      .sort((a, b) => b.sec - a.sec)
      .slice(0, 6);
  }, [curSessions, prevSessions, cat, period]);

  // Любимые станции с трендом к предыдущему периоду
  const topStations = useMemo(() => {
    const curMap = new Map<string, { s: Session; sec: number; count: number }>();
    const prevMap = new Map<string, number>();

    for (const { s, sec } of curSessions) {
      const ex = curMap.get(s.stationId);
      if (ex) {
        ex.sec += sec;
        ex.count += 1;
        if (s.endedAt > ex.s.endedAt) ex.s = s;
      } else {
        curMap.set(s.stationId, { s, sec, count: 1 });
      }
    }
    for (const { s, sec } of prevSessions) {
      prevMap.set(s.stationId, (prevMap.get(s.stationId) ?? 0) + sec);
    }

    return [...curMap.values()]
      .map((item) => {
        const pSec = prevMap.get(item.s.stationId) ?? 0;
        return {
          ...item,
          prevSec: pSec,
          isNew: period !== "all" && prevSessions.length > 0 && pSec === 0,
          delta: period === "all" ? null : pctDelta(item.sec, pSec),
        };
      })
      .sort((a, b) => b.sec - a.sec)
      .slice(0, 7);
  }, [curSessions, prevSessions, period]);

  // Профиль слушателя (Persona)
  const persona = useMemo(() => {
    const genres = new Set(curSessions.map((x) => x.s.genre).filter(Boolean)).size;
    const topShare = totalSec > 0 && topStations[0] ? (topStations[0].sec / totalSec) * 100 : 0;
    const offShare = totalSec > 0 ? (offlineSec / totalSec) * 100 : 0;
    return buildPersona({
      totalSeconds: totalSec,
      hourly,
      genreCount: genres,
      topStationShare: topShare,
      offlineShare: offShare,
      averageSessionSeconds: totalSec / Math.max(1, curSessions.length),
      activeDays: activeDaysCount,
    });
  }, [totalSec, hourly, curSessions, topStations, offlineSec, activeDaysCount]);

  // Годовая тепловая карта (53 недели)
  const heatmap = useMemo(() => buildHeatmap(sessions, Date.now(), 53), [sessions]);

  // Личные рекорды и сравнения
  const longestSession = useMemo(
    () => curSessions.reduce<Session | null>((best, x) => (!best || x.s.seconds > best.seconds ? x.s : best), null),
    [curSessions]
  );
  const bestBucket = useMemo(
    () => buckets.reduce<BucketPoint | null>((best, b) => (!best || b.seconds > best.seconds ? b : best), null),
    [buckets]
  );
  const peakHour = useMemo(() => {
    const mx = Math.max(...hourly);
    return mx > 0 ? hourly.indexOf(mx) : null;
  }, [hourly]);
  const favWeekday = useMemo(() => {
    const mx = Math.max(...weekdaySec);
    return mx > 0 ? weekdaySec.indexOf(mx) : null;
  }, [weekdaySec]);
  const comparisons = useMemo(() => buildComparisons(totalSec), [totalSec]);

  // Реальная стабильность за выбранный интервал (без захардкоженных процентов!)
  const periodEvents = useMemo(
    () => events.filter((e) => e.ts >= rangeStart && e.ts < rangeEnd),
    [events, rangeStart, rangeEnd]
  );
  const errCount = periodEvents.filter((e) => e.type === "error").length;
  const bufCount = periodEvents.filter((e) => e.type === "buffer").length;
  const totalRuns = Math.max(curSessions.length, errCount);
  const cleanRate =
    totalRuns > 0 ? Math.max(0, Math.min(100, Math.round(((totalRuns - Math.min(totalRuns, errCount)) / totalRuns) * 100))) : 100;

  // Журнал сессий — строго от новых к старым + фильтры
  const sortedSessions = useMemo(() => {
    const pinB = pinnedIdx != null ? buckets[pinnedIdx] ?? null : null;
    const needle = sessionQuery.trim().toLowerCase();
    return [...curSessions]
      .sort((a, b) => b.s.startedAt - a.s.startedAt)
      .filter(({ s }) => {
        if (sessionFilter === "bucket" && pinB) {
          if (secondsInRange(s, pinB.start, pinB.end) <= 0) return false;
        }
        if (sessionFilter === "offline" && !s.offline) return false;
        if (sessionFilter === "long" && s.seconds < 15 * 60) return false;
        if (!needle) return true;
        return `${s.stationName} ${s.genre} ${s.city ?? ""}`.toLowerCase().includes(needle);
      });
  }, [curSessions, sessionFilter, pinnedIdx, buckets, sessionQuery]);

  const heroHours = useCountUp(totalSec / 3600, 1100);
  const heroMinutes = useCountUp(totalSec / 60, 1100);
  const showInHours = totalSec >= 3600;

  const donutColors = [0, 1, 2, 3, 4, 5].map((i) => `oklch(${0.78 - i * 0.06} 0.16 calc(var(--tint-h) + ${i * 52}))`);
  const catTotal = categoryStats.reduce((a, c) => a + c.sec, 0) || 1;
  let donutAcc = 0;

  const rangeTitle = useMemo(() => {
    const dStart = new Date(rangeStart);
    const dEnd = new Date(Math.max(rangeStart, rangeEnd - 1));
    const sameYear = dStart.getFullYear() === dEnd.getFullYear();
    const fmtStart = dStart.toLocaleDateString("ru", {
      day: "numeric",
      month: "short",
      ...(sameYear ? {} : { year: "numeric" }),
    });
    const fmtEnd = dEnd.toLocaleDateString("ru", { day: "numeric", month: "short", year: "numeric" });
    // аудит v2 F-11: год двузначным — период «Всё» не переносится на узких экранах
    const short = (v: string) => v.replace(".", "").replace(/(\d{1,2}\s\S+)\s(\d{4})/, (_m, d, y) => `${d}.${String(y).slice(2)}`);
    return `${short(fmtStart)} — ${short(fmtEnd.replace(" г.", ""))}`;
  }, [rangeStart, rangeEnd]);

  // Построение координат SVG для графика динамики
  const W = 720;
  const H = 180;
  const nPts = Math.max(1, buckets.length);
  const slotW = W / nPts;
  const xCenter = (i: number) => i * slotW + slotW / 2;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Ваш звуковой портрет и динамика"
        title="Статистика"
        subtitle={sessions.length > 0 ? rangeTitle : undefined}
        actions={
          <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
            {period !== "all" && sessions.length > 0 && (
              <div className="inline-flex items-center rounded-full border border-line bg-surface p-0.5">
                <button
                  type="button"
                  className="grid h-10 w-10 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink"
                  aria-label="Предыдущий период"
                  title="Шаг назад во времени"
                  onClick={() => {
                    setWindowOffset((o) => o + 1);
                    setPinnedIdx(null);
                  }}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  disabled={windowOffset === 0}
                  onClick={() => {
                    setWindowOffset(0);
                    setPinnedIdx(null);
                  }}
                  className={cn(
                    "min-h-10 px-2.5 py-2 text-xs font-semibold transition",
                    windowOffset === 0 ? "text-muted" : "text-ink hover:underline"
                  )}
                  title="Вернуться к текущему периоду"
                >
                  {windowOffset === 0 ? "Сейчас" : `−${windowOffset} пер.`}
                </button>
                <button
                  type="button"
                  disabled={windowOffset === 0}
                  className="grid h-10 w-10 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink disabled:opacity-35"
                  aria-label="Следующий период"
                  title="Шаг вперёд во времени"
                  onClick={() => {
                    setWindowOffset((o) => Math.max(0, o - 1));
                    setPinnedIdx(null);
                  }}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}

            <Segmented
              className="w-full sm:w-auto"
              ariaLabel="Период статистики"
              value={period}
              onChange={handlePeriodChange}
              options={PERIODS.map((p) => ({ id: p.id, label: p.label }))}
            />
          </div>
        }
      />

      {sessions.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="Пока тихо"
          text="Включите любую радиостанцию, выпуск подкаста или трек — здесь появится интерактивная динамика, суточный ритм, тепловая карта года и рекорды."
        >
          {onGoCatalog && (
            <button type="button" className="btn btn-tint" onClick={onGoCatalog}>
              <Compass size={17} /> Открыть каталог
            </button>
          )}
        </EmptyState>
      ) : curSessions.length === 0 ? (
        <EmptyState
          icon={Calendar}
          title="За выбранный интервал записей нет"
          text={`В интервале «${rangeTitle}» прослушиваний не было, но в общей истории сохранено ${sessions.length} ${plural(sessions.length, "сессия", "сессии", "сессий")}.`}
        >
          <button type="button" className="btn btn-tint" onClick={() => handlePeriodChange("all")}>
            Показать за всё время
          </button>
          {period !== "all" && (
            <button type="button" className="btn btn-ghost" onClick={() => setWindowOffset((o) => o + 1)}>
              <ChevronLeft size={16} /> Предыдущий период
            </button>
          )}
          {windowOffset > 0 && (
            <button type="button" className="btn btn-ghost" onClick={() => setWindowOffset(0)}>
              <RotateCcw size={16} /> К сегодня
            </button>
          )}
        </EmptyState>
      ) : (
        <>
          {/* ГЕРОЙ + ПРОФИЛЬ СЛУШАТЕЛЯ */}
          <section className="hero rise relative overflow-hidden rounded-[32px] p-5 sm:p-6 md:p-8" style={{ ["--i" as string]: 1 }}>
            <div className="rings-bg pointer-events-none absolute inset-0" />
            <div className="relative grid gap-6 lg:grid-cols-[1.25fr_1fr] lg:items-end">
              <div className="min-w-0">
                <div className="eyebrow !text-current opacity-65">Время звучания · {rangeTitle}</div>
                <div data-testid="stats-total-time" className="mt-2 font-display text-[3.3rem] font-extrabold leading-none tracking-[-0.05em] tnum sm:text-[4.2rem] md:text-[6rem]">
                  {showInHours ? heroHours.toFixed(1).replace(".", ",") : Math.max(1, Math.round(heroMinutes))}
                  <span className="ml-2 text-xl font-bold tracking-tight opacity-70 md:text-3xl">
                    {showInHours ? "ч" : "мин"}
                  </span>
                </div>

                <div className="mt-3.5 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-current/12 px-3 py-1.5 text-xs font-semibold sm:text-sm">
                    {period === "all" ? (
                      <>
                        <Layers size={15} /> Вся история ({activeDaysCount} {plural(activeDaysCount, "активный день", "активных дня", "активных дней")})
                      </>
                    ) : deltaPct == null ? (
                      <>
                        <Sparkles size={15} /> Новый период без базы сравнения
                      </>
                    ) : (
                      <>
                        {deltaPct >= 0 ? <TrendingUp size={15} className="shrink-0" /> : <TrendingDown size={15} className="shrink-0" />}
                        <span>
                          {deltaPct >= 0 ? "+" : ""}
                          {deltaPct}% к прошлому периоду ({fmtDuration(prevTotalSec, true)})
                        </span>
                      </>
                    )}
                  </span>

                  {currentStreak > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-current/12 px-3 py-1.5 text-xs font-semibold sm:text-sm">
                      <Flame size={15} className="shrink-0" />
                      Серия: {currentStreak} {plural(currentStreak, "день", "дня", "дней")}
                    </span>
                  )}
                </div>
              </div>

              {/* Карточка архетипа слушателя */}
              <div className="rounded-3xl bg-current/[0.09] p-4 backdrop-blur-sm sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="eyebrow !text-current opacity-65">Архетип слушателя</div>
                    <div data-testid="stats-persona-title" className="mt-1 font-display text-xl font-bold tracking-tight sm:text-2xl">{persona.title}</div>
                    <p data-testid="stats-persona-tagline" className="mt-1 text-xs leading-relaxed opacity-80 sm:text-sm">{persona.tagline}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {topStations.slice(0, 3).map((t, i) => (
                      <Cover
                        key={t.s.stationId}
                        s={{ name: t.s.stationName ?? "", logo: t.s.stationLogo }}
                        size={44}
                        radius={28}
                        className={cn("ring-2 ring-[var(--hero-bg)]", i === 2 && "max-sm:hidden")}
                      />
                    ))}
                  </div>
                </div>
                {persona.traits.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {persona.traits.map((tr) => (
                      <span key={tr} className="rounded-full bg-current/12 px-2.5 py-0.5 text-[0.7rem] font-bold uppercase tracking-wider">
                        {tr}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* KPI СВОДКА */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-6">
            <Kpi label="Активные дни" value={activeDaysCount} sub={`из ${spanDays} дн. периода`} i={2} />
            <Kpi label="Сессии" value={curSessions.length} sub={`средн. ${fmtDuration(totalSec / Math.max(1, curSessions.length), true)}`} i={3} />
            <Kpi label="Волны и шоу" value={uniqueStationsCount} sub="уникальных источников" i={4} />
            <Kpi
              label="Среднее в день"
              value={fmtDuration(totalSec / Math.max(1, activeDaysCount), true)}
              sub="в активные дни"
              i={5}
            />
            <Kpi
              label="Без интернета"
              value={fmtDuration(offlineSec, true)}
              sub={`${totalSec > 0 ? Math.round((offlineSec / totalSec) * 100) : 0}% всего времени`}
              i={6}
            />
            <Kpi label="Трафик эфира" value={fmtBytes(trafficBytes)} sub="оценка по битрейту" i={7} />
          </div>

          {/* БЫСТРАЯ НАВИГАЦИЯ ПО РАЗДЕЛАМ */}
          <nav aria-label="Разделы статистики" className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["#stats-dynamics", "Динамика"],
                ["#stats-rhythm", "Ритм"],
                ["#stats-stations", "Станции и жанры"],
                ["#stats-heatmap", "Карта года"],
                ["#stats-history", "История"],
              ] as const
            ).map(([href, label]) => (
              <a
                key={href}
                href={href}
                className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-muted transition hover:border-tint/40 hover:text-ink"
              >
                {label}
              </a>
            ))}
          </nav>

          {/* ИНТЕРАКТИВНЫЙ ЦЕНТР ДИНАМИКИ */}
          <div id="stats-dynamics" className="scroll-mt-4">
          <Card
            title="Динамика прослушивания"
            hint="Переключайте показатель и режим графика; наведите или нажмите на столбец, чтобы изучить конкретный день"
            i={3}
            right={
              <div className="flex flex-wrap items-center gap-1.5">
                <Segmented
                  ariaLabel="Режим графика динамики"
                  value={chartMode}
                  onChange={setChartMode}
                  options={[
                    { id: "bars", label: "По шагам" },
                    { id: "cumulative", label: "Накопление" },
                    { id: "split", label: "Сеть / кэш" },
                  ]}
                />
                {spanDays >= 28 && (
                  <Segmented
                    ariaLabel="Шаг группировки"
                    value={granularity}
                    onChange={(g) => {
                      setGranularity(g);
                      setPinnedIdx(null);
                    }}
                    options={[
                      { id: "auto", label: "Авто" },
                      { id: "day", label: "Дни" },
                      { id: "week", label: "Недели" },
                      ...(spanDays >= 120 ? [{ id: "month" as const, label: "Месяцы" }] : []),
                    ]}
                  />
                )}
              </div>
            }
          >
            {/* Переключатель метрики (для режимов Интервалы и Накопительно) */}
            {chartMode !== "split" && (
              <div className="mb-3.5 flex flex-wrap items-center gap-1.5">
                {METRICS.map((m) => (
                  <Chip key={m.id} tint={metric === m.id} active={metric === m.id} onClick={() => setMetric(m.id)}>
                    {m.label}
                  </Chip>
                ))}
              </div>
            )}

            {/* Живой инспектор выбранного интервала / дня */}
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface-2 px-3.5 py-2.5">
              {activeBucket ? (
                <>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-accent">
                        {pinnedIdx === activeBucket.index ? "Закреплено · " : ""}
                        {activeBucket.label}
                      </span>
                      {period !== "all" && (() => {
                        const curV = metricValue(activeBucket, chartMode === "split" ? "time" : metric, false);
                        const prevV = metricValue(activeBucket, chartMode === "split" ? "time" : metric, true);
                        const d = pctDelta(curV, prevV);
                        return d != null ? (
                          <span className={cn("rounded-full px-2 py-0.5 text-[0.68rem] font-bold tnum", d >= 0 ? "bg-ok/15 text-ok" : "bg-surface text-muted")}>
                            {d >= 0 ? "+" : ""}
                            {d}% к прошлому
                          </span>
                        ) : null;
                      })()}
                    </div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="font-display text-xl font-bold tracking-tight tnum">
                        {chartMode === "cumulative"
                          ? formatMetric(chartData.cumCur[activeBucket.index] ?? 0, metric)
                          : chartMode === "split"
                            ? fmtDuration(activeBucket.seconds, true)
                            : formatMetric(metricValue(activeBucket, metric), metric)}
                      </span>
                      <span className="text-xs text-muted tnum">
                        {chartMode === "split"
                          ? `онлайн ${fmtDuration(activeBucket.onlineSeconds, true)} · офлайн ${fmtDuration(activeBucket.offlineSeconds, true)}`
                          : `${activeBucket.sessionsCount} ${plural(activeBucket.sessionsCount, "сессия", "сессии", "сессий")} · ${activeBucket.stationsCount} ${plural(activeBucket.stationsCount, "волна", "волны", "волн")}`}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {activeBucket.topStations.length > 0 && (
                      <div className="hidden items-center gap-1.5 sm:flex">
                        <div className="flex -space-x-2">
                          {activeBucket.topStations.map((st) => (
                            <Cover key={st.id} s={{ name: st.name, logo: st.logo }} size={28} radius={24} className="ring-2 ring-surface-2" />
                          ))}
                        </div>
                        <span className="max-w-[9rem] truncate text-xs font-medium text-muted">
                          {activeBucket.topStations[0].name}
                        </span>
                      </div>
                    )}
                    {pinnedIdx != null && (
                      <button
                        type="button"
                        onClick={() => {
                          setPinnedIdx(null);
                          if (sessionFilter === "bucket") setSessionFilter("all");
                        }}
                        className="inline-flex items-center gap-1 rounded-full bg-surface px-2.5 py-1 text-xs font-semibold text-muted transition hover:text-ink"
                      >
                        <X size={13} /> Сбросить
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex w-full flex-wrap items-center justify-between gap-2 text-xs text-muted">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span>
                      Пик:{" "}
                      <b className="text-ink tnum">
                        {buckets[chartData.peakIdx]
                          ? `${formatMetric(chartData.curVals[chartData.peakIdx] ?? 0, chartMode === "split" ? "time" : metric, false)} (${buckets[chartData.peakIdx].shortLabel})`
                          : "—"}
                      </b>
                    </span>
                    <span>
                      Среднее за шаг:{" "}
                      <b className="text-ink tnum">
                        {formatMetric(chartData.avgVal, chartMode === "split" ? "time" : metric, false)}
                      </b>
                    </span>
                  </div>
                  <span className="hidden sm:inline">Нажмите на любой столбец для разбора интервала</span>
                </div>
              )}
            </div>

            {/* SVG-полотно интерактивного графика */}
            <div className="relative h-52 select-none" onMouseLeave={() => setHoverIdx(null)}>
              <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-full w-full overflow-visible">
                {/* Горизонтальные направляющие сетки */}
                {[0.25, 0.5, 0.75].map((lvl) => (
                  <line
                    key={lvl}
                    x1={0}
                    x2={W}
                    y1={H * lvl}
                    y2={H * lvl}
                    stroke="var(--line)"
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                    opacity="0.55"
                  />
                ))}

                {chartMode === "bars" && (
                  <>
                    {/* Линия среднего уровня */}
                    {chartData.avgVal > 0 && (
                      <line
                        x1={0}
                        x2={W}
                        y1={H - (chartData.avgVal / chartData.maxBar) * (H - 12)}
                        y2={H - (chartData.avgVal / chartData.maxBar) * (H - 12)}
                        stroke="var(--tint-strong)"
                        strokeWidth="1"
                        strokeDasharray="4 4"
                        vectorEffect="non-scaling-stroke"
                        opacity="0.45"
                      />
                    )}

                    {/* Столбики текущего периода */}
                    {chartData.curVals.map((v, i) => {
                      const barW = Math.max(2.5, slotW * 0.68);
                      const h = v > 0 ? Math.max(3, (v / chartData.maxBar) * (H - 12)) : 1.5;
                      const isSelected = activeBucketIdx === i;
                      const dimmed = activeBucketIdx != null && !isSelected;
                      return (
                        <rect
                          key={i}
                          x={xCenter(i) - barW / 2}
                          y={H - h}
                          width={barW}
                          height={h}
                          rx={Math.min(4, barW / 2)}
                          fill={v > 0 ? "var(--tint-strong)" : "var(--surface-2)"}
                          opacity={dimmed ? 0.32 : isSelected ? 1 : 0.85}
                        />
                      );
                    })}

                    {/* Скользящее среднее */}
                    {buckets.length >= 4 && (
                      <polyline
                        fill="none"
                        stroke="var(--accent-ink, var(--ink))"
                        strokeWidth="2"
                        vectorEffect="non-scaling-stroke"
                        opacity="0.72"
                        points={chartData.movingAvg
                          .map((v, i) => `${xCenter(i)},${H - (v / chartData.maxBar) * (H - 12)}`)
                          .join(" ")}
                      />
                    )}

                    {/* Пунктир прошлого периода */}
                    {period !== "all" && chartData.prevVals.some((v) => v > 0) && (
                      <polyline
                        fill="none"
                        stroke="var(--ink)"
                        strokeWidth="1.5"
                        strokeDasharray="3 3"
                        vectorEffect="non-scaling-stroke"
                        opacity="0.45"
                        points={chartData.prevVals
                          .map((v, i) => `${xCenter(i)},${H - (v / chartData.maxBar) * (H - 12)}`)
                          .join(" ")}
                      />
                    )}
                  </>
                )}

                {chartMode === "cumulative" && (
                  <>
                    {/* Заливка накопительной кривой */}
                    <polygon
                      fill="var(--tint-strong)"
                      opacity="0.22"
                      points={[
                        `${xCenter(0)},${H}`,
                        ...chartData.cumCur.map((v, i) => `${xCenter(i)},${H - (v / chartData.maxCum) * (H - 12)}`),
                        `${xCenter(nPts - 1)},${H}`,
                      ].join(" ")}
                    />
                    <polyline
                      fill="none"
                      stroke="var(--tint-strong)"
                      strokeWidth="2.6"
                      vectorEffect="non-scaling-stroke"
                      points={chartData.cumCur
                        .map((v, i) => `${xCenter(i)},${H - (v / chartData.maxCum) * (H - 12)}`)
                        .join(" ")}
                    />
                    {period !== "all" && chartData.cumPrev.some((v) => v > 0) && (
                      <polyline
                        fill="none"
                        stroke="var(--ink)"
                        strokeWidth="1.6"
                        strokeDasharray="4 4"
                        vectorEffect="non-scaling-stroke"
                        opacity="0.5"
                        points={chartData.cumPrev
                          .map((v, i) => `${xCenter(i)},${H - (v / chartData.maxCum) * (H - 12)}`)
                          .join(" ")}
                      />
                    )}
                    {activeBucketIdx != null && chartData.cumCur[activeBucketIdx] != null && (
                      <circle
                        cx={xCenter(activeBucketIdx)}
                        cy={H - (chartData.cumCur[activeBucketIdx] / chartData.maxCum) * (H - 12)}
                        r={5}
                        fill="var(--tint-strong)"
                        stroke="var(--surface)"
                        strokeWidth="2"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                  </>
                )}

                {chartMode === "split" &&
                  buckets.map((b, i) => {
                    const barW = Math.max(2.5, slotW * 0.68);
                    const onH = (b.onlineSeconds / chartData.maxSplit) * (H - 12);
                    const offH = (b.offlineSeconds / chartData.maxSplit) * (H - 12);
                    const isSelected = activeBucketIdx === i;
                    const dimmed = activeBucketIdx != null && !isSelected;
                    return (
                      <g key={i} opacity={dimmed ? 0.32 : 1}>
                        {onH > 0 && (
                          <rect
                            x={xCenter(i) - barW / 2}
                            y={H - onH}
                            width={barW}
                            height={Math.max(2, onH)}
                            rx={Math.min(3, barW / 2)}
                            fill="var(--tint-strong)"
                          />
                        )}
                        {offH > 0 && (
                          <rect
                            x={xCenter(i) - barW / 2}
                            y={H - onH - offH}
                            width={barW}
                            height={Math.max(2, offH)}
                            rx={Math.min(3, barW / 2)}
                            fill="var(--ok)"
                          />
                        )}
                      </g>
                    );
                  })}

                {/* Вертикальный курсор при выборе */}
                {activeBucketIdx != null && (
                  <line
                    x1={xCenter(activeBucketIdx)}
                    x2={xCenter(activeBucketIdx)}
                    y1={0}
                    y2={H}
                    stroke="var(--ink)"
                    strokeWidth="1"
                    strokeDasharray="2 2"
                    vectorEffect="non-scaling-stroke"
                    opacity="0.35"
                  />
                )}

                {/* Полноразмерные интерактивные зоны клика и наведения */}
                {buckets.map((b, i) => (
                  <rect
                    key={`hit-${b.start}`}
                    x={i * slotW}
                    y={0}
                    width={slotW}
                    height={H}
                    fill="transparent"
                    className="cursor-pointer"
                    onMouseEnter={() => setHoverIdx(i)}
                    onClick={() => {
                      const next = pinnedIdx === i ? null : i;
                      setPinnedIdx(next);
                      if (next != null) setSessionFilter("bucket");
                      else if (sessionFilter === "bucket") setSessionFilter("all");
                    }}
                  >
                    <title>{`${b.label}: ${formatMetric(metricValue(b, chartMode === "split" ? "time" : metric), chartMode === "split" ? "time" : metric)}`}</title>
                  </rect>
                ))}
              </svg>
            </div>

            {/* Подписи оси X и легенда */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-[0.7rem] font-semibold text-muted">
              <span className="tnum">{buckets[0]?.shortLabel}</span>

              <div className="flex flex-wrap items-center gap-3">
                {chartMode === "split" ? (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <i className="h-2.5 w-3 rounded-sm bg-tint-strong" /> Онлайн-эфир
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <i className="h-2.5 w-3 rounded-sm bg-ok" /> Офлайн-память
                    </span>
                  </>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <i className="h-2.5 w-3 rounded-sm bg-tint-strong" /> Текущий период
                    </span>
                    {chartMode === "bars" && buckets.length >= 4 && (
                      <span className="inline-flex items-center gap-1.5">
                        <i className="h-0.5 w-3.5 bg-ink/75" /> Тренд
                      </span>
                    )}
                    {period !== "all" && (
                      <span className="inline-flex items-center gap-1.5">
                        <i className="h-0 w-3.5 border-t-2 border-dashed border-ink/55" /> Прошлый период
                      </span>
                    )}
                  </>
                )}
              </div>

              <span className="tnum">{buckets[buckets.length - 1]?.shortLabel}</span>
            </div>
          </Card>
          </div>

          {/* СУТОЧНЫЙ ПРОФИЛЬ И ДНИ НЕДЕЛИ */}
          <div id="stats-rhythm" className="grid scroll-mt-4 gap-4 lg:grid-cols-2">
            <DayPulseCard hourly={hourly} parts={parts} maxHourSec={maxHourSec} />

            <Card
              title="Баланс недели"
              hint={`Будни: ${fmtDuration(weekdayTotal, true)} · Выходные: ${fmtDuration(weekendTotal, true)}`}
              i={5}
            >
              <div className="space-y-2.5">
                {WEEKDAYS.map((dayName, idx) => {
                  const sec = weekdaySec[idx] ?? 0;
                  const share = totalSec > 0 ? Math.round((sec / totalSec) * 100) : 0;
                  const isBest = favWeekday === idx && sec > 0;
                  return (
                    <div key={dayName} className="flex items-center gap-3">
                      <span className={cn("w-24 shrink-0 truncate text-xs font-semibold", isBest ? "text-ink font-bold" : "text-muted")}>
                        {dayName}
                      </span>
                      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                        <i
                          className={cn("block h-full rounded-full transition-[width]", idx >= 5 ? "bg-accent" : "bg-tint-strong")}
                          style={{ width: `${sec > 0 ? Math.max(3, (sec / maxWeekdaySec) * 100) : 0}%` }}
                        />
                      </div>
                      <span className="w-20 shrink-0 text-right text-xs font-semibold tnum">
                        {fmtDuration(sec, true)} <span className="text-muted">({share}%)</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </Card>
          </div>

          {/* ЧТО ЗВУЧАЛО + ЛЮБИМЫЕ СТАНЦИИ С ДИНАМИКОЙ */}
          <div id="stats-stations" className="grid scroll-mt-4 gap-4 lg:grid-cols-2">
            <Card title="Что звучало" hint="Нажмите на категорию, чтобы увидеть точное время и динамику" i={4}>
              <Segmented
                ariaLabel="Разбивка прослушивания"
                className="mb-4 w-full"
                value={cat}
                onChange={(next) => {
                  setCat(next);
                  setSelectedCatKey(null);
                }}
                options={[
                  { id: "genre", label: "Жанры" },
                  {
                    id: "mood",
                    label: (
                      <>
                        <span className="sm:hidden">Настрой</span>
                        <span className="hidden sm:inline">Настроение</span>
                      </>
                    ),
                  },
                  { id: "kind", label: "Тип" },
                  { id: "city", label: "Места" },
                ]}
              />

              <div className="flex flex-col items-center gap-4 sm:flex-row sm:gap-5">
                <svg
                  viewBox="0 0 120 120"
                  className="h-28 w-28 shrink-0 -rotate-90 sm:h-32 sm:w-32 md:h-36 md:w-36"
                  aria-label="Доли прослушивания по категориям"
                >
                  <circle cx="60" cy="60" r="44" fill="none" stroke="var(--surface-2)" strokeWidth="16" />
                  {categoryStats.map((item, i) => {
                    const len = (item.sec / catTotal) * 276.46;
                    const off = (donutAcc / catTotal) * 276.46;
                    donutAcc += item.sec;
                    const selected = selectedCatKey === item.name;
                    const dimmed = selectedCatKey != null && !selected;
                    return (
                      <circle
                        key={cat + item.name}
                        cx="60"
                        cy="60"
                        r="44"
                        fill="none"
                        stroke={donutColors[i]}
                        strokeWidth={selected ? "19" : "16"}
                        opacity={dimmed ? 0.35 : 1}
                        strokeDasharray={`${Math.max(0, len - 1.5)} 276.46`}
                        strokeDashoffset={-off}
                        className="cursor-pointer transition-all"
                        onClick={() => setSelectedCatKey(selected ? null : item.name)}
                      />
                    );
                  })}
                </svg>

                <ul className="w-full min-w-0 flex-1 space-y-1.5">
                  {categoryStats.map((item, i) => {
                    const selected = selectedCatKey === item.name;
                    return (
                      <li key={item.name}>
                        <button
                          type="button"
                          onClick={() => setSelectedCatKey(selected ? null : item.name)}
                          className={cn(
                            "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-sm transition",
                            selected ? "bg-tint-soft font-semibold" : "hover:bg-surface-2"
                          )}
                        >
                          <i className="h-3 w-3 shrink-0 rounded-[4px]" style={{ background: donutColors[i] }} />
                          <span className="min-w-0 flex-1 truncate">{item.name}</span>
                          {item.delta != null && item.delta !== 0 && (
                            <span
                              className={cn(
                                "hidden text-[0.68rem] font-bold tnum sm:inline",
                                item.delta > 0 ? "text-ok" : "text-muted"
                              )}
                            >
                              {item.delta > 0 ? `+${item.delta}%` : `${item.delta}%`}
                            </span>
                          )}
                          <span className="text-xs text-muted tnum">{fmtDuration(item.sec, true)}</span>
                          <span className="w-9 text-right text-xs font-bold tnum">
                            {Math.round((item.sec / catTotal) * 100)}%
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </Card>

            <Card title="Любимые станции и тренд" hint="Сравнение времени каждой волны с предыдущим периодом" i={5}>
              <ol className="space-y-3">
                {topStations.map((t, i) => {
                  const catalogStation = stationById.get(t.s.stationId);
                  return (
                    <li key={t.s.stationId} className="flex items-center gap-3">
                      <span className="w-4 text-center text-sm font-bold text-muted tnum">{i + 1}</span>
                      <Cover s={{ name: t.s.stationName ?? "", logo: t.s.stationLogo }} size={42} radius={26} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span className="truncate font-semibold">{t.s.stationName}</span>
                          <div className="flex shrink-0 items-center gap-1.5 text-xs tnum">
                            {t.isNew ? (
                              <span className="rounded-full bg-tint px-1.5 py-0.5 text-[0.64rem] font-bold text-tint-ink">
                                НОВАЯ
                              </span>
                            ) : t.delta != null && t.delta !== 0 ? (
                              <span className={cn("font-bold", t.delta > 0 ? "text-ok" : "text-muted")}>
                                {t.delta > 0 ? `↑+${t.delta}%` : `↓${t.delta}%`}
                              </span>
                            ) : null}
                            <span className="font-semibold text-muted">{fmtDuration(t.sec, true)}</span>
                          </div>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                          <i
                            className="block h-full origin-left rounded-full bg-tint-strong"
                            style={{ width: `${(t.sec / topStations[0].sec) * 100}%` }}
                          />
                        </div>
                      </div>
                      {catalogStation && onPlayStation && (
                        <button
                          type="button"
                          onClick={() => onPlayStation(catalogStation)}
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-surface-2 text-ink transition hover:bg-tint hover:text-tint-ink"
                          aria-label={`Включить «${catalogStation.name}»`}
                          title={`Включить «${catalogStation.name}»`}
                        >
                          <Play size={13} fill="currentColor" strokeWidth={0} />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ol>
            </Card>
          </div>

          {/* ИНТЕРАКТИВНАЯ КАРТА ГОДА (53 НЕДЕЛИ) */}
          <div id="stats-heatmap" className="scroll-mt-4">
            <YearHeatmapCard heatmap={heatmap} />
          </div>

          {/* ТЕПЛОВАЯ МАТРИЦА НЕДЕЛИ 7x24 + РЕКОРДЫ */}
          <div className="grid gap-4 lg:grid-cols-2">
            <WeekMatrixCard matrix={matrix} matrixMax={matrixMax} />

            <Card title="Личные рекорды" hint="Максимумы за выбранный период" i={7}>
              <dl className="grid grid-cols-2 gap-2.5 sm:gap-3 [&>div]:flex [&>div]:flex-col">
                {(
                  [
                    [
                      Clock,
                      "Самая долгая сессия",
                      longestSession ? fmtDuration(longestSession.seconds, true) : "—",
                      longestSession?.stationName ?? "нет данных",
                    ],
                    [
                      Trophy,
                      resolvedStepDays === 1 ? "Лучший день" : "Лучший интервал",
                      bestBucket && bestBucket.seconds > 0 ? fmtDuration(bestBucket.seconds, true) : "—",
                      bestBucket?.shortLabel ?? "нет данных",
                    ],
                    [
                      Radio,
                      "Пиковый час",
                      peakHour != null ? `${String(peakHour).padStart(2, "0")}:00` : "—",
                      favWeekday != null ? WEEKDAYS[favWeekday] : "по сумме часов",
                    ],
                    [
                      Award,
                      "Текущая серия",
                      `${currentStreak} ${plural(currentStreak, "день", "дня", "дней")}`,
                      offlineSec > 0 ? `офлайн ${fmtDuration(offlineSec, true)}` : "подряд от 5 мин/день",
                    ],
                  ] as const
                ).map(([I, label, val, detail]) => (
                  <div key={label} className="min-w-0 rounded-2xl bg-surface-2 p-3 sm:p-3.5">
                    <I size={18} className="order-1 text-accent" />
                    {/* Аудит v2 A11Y-14: в <dl> термин (dt) идёт перед описанием (dd); визуально значение сверху */}
                    <dt className="order-3 mt-0.5 truncate text-xs font-semibold">{label}</dt>
                    <dd className="order-2 mt-2 truncate font-display text-lg font-bold tracking-tight tnum sm:text-xl">{val}</dd>
                    <p className="order-4 mt-0.5 truncate text-[0.68rem] text-muted">{detail}</p>
                  </div>
                ))}
              </dl>
            </Card>
          </div>

          {/* ЭКВИВАЛЕНТЫ + РЕАЛЬНАЯ СТАБИЛЬНОСТЬ ПОТОКА */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="В понятных величинах" hint="Чему равно ваше суммарное время за период" i={7}>
              <ul className="grid grid-cols-2 gap-2.5 text-sm">
                {comparisons.map((c) => (
                  <li key={c.id} className="rounded-2xl bg-surface-2 p-3.5">
                    <div className="font-display text-xl font-bold tracking-tight tnum">{c.value}</div>
                    <div className="mt-0.5 text-xs font-semibold">{c.label}</div>
                    <div className="mt-0.5 text-[0.68rem] leading-snug text-muted">{c.hint}</div>
                  </li>
                ))}
              </ul>
            </Card>

            <Card title="Стабильность потока" hint="Реальные события воспроизведения, зафиксированные за выбранный период" i={8}>
              <div className="grid grid-cols-3 gap-2 text-center sm:gap-3">
                <div className="min-w-0 rounded-2xl bg-surface-2 p-2.5 sm:p-3">
                  <div className={cn("truncate font-display text-xl font-bold tnum sm:text-2xl", errCount ? "text-bad" : "text-ok")}>
                    {errCount}
                  </div>
                  <div className="mt-0.5 truncate text-[0.68rem] text-muted sm:text-xs">Ошибки потока</div>
                </div>
                <div className="min-w-0 rounded-2xl bg-surface-2 p-2.5 sm:p-3">
                  <div className={cn("truncate font-display text-xl font-bold tnum sm:text-2xl", bufCount > 6 ? "text-warn" : "text-ok")}>
                    {bufCount}
                  </div>
                  <div className="mt-0.5 truncate text-[0.68rem] text-muted sm:text-xs">Паузы буфера</div>
                </div>
                <div className="min-w-0 rounded-2xl bg-surface-2 p-2.5 sm:p-3">
                  <div className={cn("truncate font-display text-xl font-bold tnum sm:text-2xl", cleanRate >= 90 ? "text-ok" : "text-warn")}>
                    {cleanRate}%
                  </div>
                  <div className="mt-0.5 truncate text-[0.68rem] text-muted sm:text-xs">Чистых сессий</div>
                </div>
              </div>
              <p className="mt-3 text-xs text-muted">
                {errCount + bufCount === 0
                  ? "За выбранный период сбоев и провалов буфера не зафиксировано — эфир шёл стабильно."
                  : `Зафиксировано ${errCount} ${plural(errCount, "ошибка", "ошибки", "ошибок")} и ${bufCount} ${plural(
                      bufCount,
                      "задержка",
                      "задержки",
                      "задержек"
                    )} буферизации.`}
              </p>
            </Card>
          </div>

          {/* ЖУРНАЛ СЕССИЙ (ОТ НОВЫХ К СТАРЫМ, С ПОИСКОМ И ФИЛЬТРАМИ) */}
          <div id="stats-history" className="scroll-mt-4">
          <Card
            title="История сессий"
            hint={`От новых к старым · всего ${curSessions.length} за период`}
            i={8}
          >
            <div className="mb-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SearchInput
                  value={sessionQuery}
                  onChange={(q) => {
                    setSessionQuery(q);
                    setSessionLimit(10);
                  }}
                  placeholder="Найти сессию по станции, жанру или городу…"
                  className="min-w-full flex-1 sm:max-w-sm"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <Chip active={sessionFilter === "all"} onClick={() => { setSessionFilter("all"); setSessionLimit(10); }}>
                    Все <span className="opacity-60">{curSessions.length}</span>
                  </Chip>
                  {pinnedIdx != null && buckets[pinnedIdx] && (
                    <Chip tint active={sessionFilter === "bucket"} onClick={() => { setSessionFilter("bucket"); setSessionLimit(10); }}>
                      {buckets[pinnedIdx].shortLabel}
                    </Chip>
                  )}
                  <Chip active={sessionFilter === "long"} onClick={() => { setSessionFilter("long"); setSessionLimit(10); }}>
                    15+ мин
                  </Chip>
                  <Chip active={sessionFilter === "offline"} onClick={() => { setSessionFilter("offline"); setSessionLimit(10); }}>
                    <Wifi size={12} /> Офлайн
                  </Chip>
                </div>
              </div>
            </div>

            {sortedSessions.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line p-6 text-center text-sm text-muted">
                По выбранному фильтру сессий не найдено.
              </div>
            ) : (
              <>
                <ul className="divide-y divide-line/60">
                  {sortedSessions.slice(0, sessionLimit).map(({ s }, i) => {
                    const catalogStation = stationById.get(s.stationId);
                    return (
                      <li key={`${s.stationId}-${s.startedAt}-${i}`} className="flex items-center gap-3 py-2.5">
                        <Cover s={{ name: s.stationName ?? "", logo: s.stationLogo }} size={42} radius={26} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-semibold">{s.stationName}</div>
                          <div className="truncate text-xs text-muted">
                            {new Date(s.startedAt).toLocaleString("ru", {
                              day: "numeric",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                            {s.genre ? ` · ${s.genre}` : ""}
                            {s.city ? ` · ${s.city}` : ""}
                          </div>
                        </div>
                        {s.offline && (
                          <span className="tag tag-ok">
                            <Download size={11} /> офлайн
                          </span>
                        )}
                        <span className="shrink-0 text-sm font-semibold tnum">{fmtDuration(s.seconds, true)}</span>
                        {catalogStation && onPlayStation && (
                          <button
                            type="button"
                            onClick={() => onPlayStation(catalogStation)}
                            className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-surface-2 text-ink transition hover:bg-tint hover:text-tint-ink"
                            aria-label={`Включить «${catalogStation.name}»`}
                            title={`Включить «${catalogStation.name}»`}
                          >
                            <Play size={13} fill="currentColor" strokeWidth={0} />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>

                {sortedSessions.length > sessionLimit && (
                  <div className="mt-3 text-center">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setSessionLimit((l) => l + 15)}
                    >
                      Показать ещё ({sortedSessions.length - sessionLimit})
                    </button>
                  </div>
                )}
              </>
            )}
          </Card>
          </div>
        </>
      )}
    </div>
  );
});
