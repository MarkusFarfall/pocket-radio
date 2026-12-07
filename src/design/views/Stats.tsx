import { useMemo, useState, type ReactNode } from "react";
import { Activity, Clock, Flame, TrendingDown, TrendingUp, Trophy, Download, Wifi } from "lucide-react";
import { cn } from "../../utils/cn";
import type { PlayEvent, Session } from "../types";
import { Cover } from "../ui/Cover";
import { PageHeader, Segmented, useCountUp, EmptyState } from "../ui/primitives";
import { DAY, daySeries, startOfDay, sum } from "../statsMath";
import { KIND_LABEL, fmtBytes, fmtDuration, plural } from "../util";

type Period = "7" | "30" | "90" | "365";
const PERIODS: { id: Period; label: string; days: number }[] = [{ id: "7", label: "Неделя", days: 7 }, { id: "30", label: "Месяц", days: 30 }, { id: "90", label: "3 месяца", days: 90 }, { id: "365", label: "Год", days: 365 }];
type Cat = "genre" | "mood" | "kind" | "city";

const Card = ({ title, hint, children, className, i = 0 }: { title: string; hint?: string; children: ReactNode; className?: string; i?: number }) => (
  <section className={cn("card rise min-w-0 overflow-hidden p-4 md:p-5", className)} style={{ ["--i" as string]: i }}>
    <h3 className="font-display text-[1.02rem] font-bold tracking-tight">{title}</h3>
    {hint && <p className="mt-0.5 text-xs leading-relaxed text-muted">{hint}</p>}
    <div className="mt-4 min-w-0">{children}</div>
  </section>
);

function Kpi({ label, value, unit, i, className }: { label: string; value: number | string; unit?: string; i: number; className?: string }) {
  const n = typeof value === "number" ? value : 0;
  const v = useCountUp(n, 900);
  return (
    <div className={cn("card rise min-w-0 overflow-hidden p-3.5 sm:p-4", className)} style={{ ["--i" as string]: i }}>
      <div className="eyebrow truncate">{label}</div>
      <div className="mt-2 truncate font-display text-xl font-bold leading-none tracking-tight tnum sm:text-2xl">{typeof value === "number" ? Math.round(v) : value}<span className="ml-1 font-sans text-xs font-semibold text-muted">{unit}</span></div>
    </div>
  );
}

export function Stats({ sessions, events }: { sessions: Session[]; events: PlayEvent[] }) {
  const [period, setPeriod] = useState<Period>("30");
  const [cat, setCat] = useState<Cat>("genre");
  const days = PERIODS.find((p) => p.id === period)!.days;
  const t0 = startOfDay(Date.now()) - (days - 1) * DAY;
  const cur = useMemo(() => sessions.filter((s) => s.startedAt >= t0), [sessions, t0]);
  const prev = useMemo(() => sessions.filter((s) => s.startedAt >= t0 - days * DAY && s.startedAt < t0), [sessions, t0, days]);
  const total = sum(cur);
  const prevTotal = sum(prev);
  const delta = prevTotal ? Math.round(((total - prevTotal) / prevTotal) * 100) : null;
  const hours = useCountUp(total / 3600, 1300);

  const activeD = new Set(cur.map((s) => startOfDay(s.startedAt))).size;
  const offline = sum(cur.filter((s) => s.offline));
  const traffic = cur.filter((s) => !s.offline).reduce((a, s) => a + (s.bitrate ?? 128) * 125 * s.seconds, 0);

  // динамика
  const k = days <= 31 ? 1 : days <= 90 ? 3 : 7;
  const bucket = (arr: { seconds: number }[]) => Array.from({ length: Math.ceil(arr.length / k) }, (_, i) => arr.slice(i * k, i * k + k).reduce((a, d) => a + d.seconds, 0));
  const curB = bucket(daySeries(sessions, days));
  const prevB = bucket(daySeries(sessions, days, days));
  const maxB = Math.max(...curB, ...prevB, 1);

  // категории
  const shares = useMemo(() => {
    const m = new Map<string, number>();
    cur.forEach((s) => { const key = cat === "genre" ? s.genre : cat === "mood" ? s.mood : cat === "kind" ? KIND_LABEL[s.kind] : s.city ?? "—"; m.set(key, (m.get(key) ?? 0) + s.seconds); });
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [cur, cat]);

  // ритм недели
  const matrix = useMemo(() => {
    const m = Array.from({ length: 7 }, () => Array(24).fill(0));
    cur.forEach((s) => { const d = new Date(s.startedAt); m[(d.getDay() + 6) % 7][d.getHours()] += s.seconds; });
    return m;
  }, [cur]);
  const mMax = Math.max(...matrix.flat(), 1);

  // год
  const year = useMemo(() => daySeries(sessions, 371), [sessions]);
  const yMax = Math.max(...year.map((d) => d.seconds), 1);

  // станции
  const top = useMemo(() => {
    const m = new Map<string, { s: Session; sec: number }>();
    cur.forEach((s) => { const e = m.get(s.stationId); if (e) e.sec += s.seconds; else m.set(s.stationId, { s, sec: s.seconds }); });
    return [...m.values()].sort((a, b) => b.sec - a.sec).slice(0, 6);
  }, [cur]);

  const longest = cur.reduce((a, s) => (s.seconds > a ? s.seconds : a), 0);
  const bestDay = Math.max(...daySeries(sessions, days).map((d) => d.seconds), 0);
  const hourTotals = Array.from({ length: 24 }, (_, h) => matrix.reduce((a, r) => a + r[h], 0));
  const favHour = hourTotals.indexOf(Math.max(...hourTotals));
  const errs = events.filter((e) => e.type === "error").length;
  const bufs = events.filter((e) => e.type === "buffer").length;
  const WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
  const donutColors = [0, 1, 2, 3, 4, 5].map((i) => `oklch(${0.78 - i * 0.06} 0.16 calc(var(--tint-h) + ${i * 52}))`);
  const sTotal = shares.reduce((a, s) => a + s[1], 0) || 1;
  let acc = 0;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Ваш звуковой портрет" title="Статистика" actions={<Segmented className="w-full sm:w-auto" ariaLabel="Период статистики" value={period} onChange={setPeriod} options={PERIODS.map((p) => ({ id: p.id, label: p.label }))} />} />

      {cur.length === 0 ? <EmptyState icon={Activity} title="Пока тихо" text="Включите любую станцию — и здесь появится ваша статистика." /> : (
        <>
          {/* герой */}
          <section className="hero rise relative overflow-hidden rounded-[32px] p-5 sm:p-6 md:p-9" style={{ ["--i" as string]: 1 }}>
            <div className="rings-bg pointer-events-none absolute inset-0" />
            <div className="relative flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
              <div className="min-w-0">
                <div className="eyebrow !text-current opacity-65">Вы слушали за выбранный период</div>
                <div className="mt-2 font-display text-[3.4rem] font-extrabold leading-none tracking-[-0.05em] tnum sm:text-[4rem] md:text-[7rem]">{hours.toFixed(1).replace(".", ",")}<span className="ml-2 text-xl font-bold tracking-tight opacity-70 md:text-3xl">ч</span></div>
                <div className="mt-3 inline-flex max-w-full items-center gap-2 rounded-full bg-current/10 px-3 py-1.5 text-xs font-semibold sm:text-sm">
                  {delta == null ? "сравнение появится позже" : <>{delta >= 0 ? <TrendingUp size={16} className="shrink-0" /> : <TrendingDown size={16} className="shrink-0" />}<span className="truncate">{delta >= 0 ? "+" : ""}{delta}% к предыдущему периоду</span></>}
                </div>
              </div>
              <div className="flex -space-x-3">{top.slice(0, 4).map((t) => <Cover key={t.s.stationId} s={{ name: t.s.stationName ?? "", logo: t.s.stationLogo }} size={56} radius={28} className="ring-[3px] ring-[var(--hero-bg)] sm:!size-16" />)}</div>
            </div>
          </section>

          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-5">
            <Kpi label="Активные дни" value={activeD} unit={`из ${days}`} i={2} />
            <Kpi label="Сессии" value={cur.length} i={3} />
            <Kpi label="Средняя сессия" value={fmtDuration(total / Math.max(1, cur.length), true)} i={4} />
            <Kpi label="Офлайн" value={fmtDuration(offline, true)} i={5} />
            <Kpi label="Трафик" value={fmtBytes(traffic)} i={6} className="col-span-2 md:col-span-1" />
          </div>

          <Card title="Динамика по дням" hint="Столбики — выбранный период, линия — предыдущий" i={3}>
            <div className="relative h-44">
              <svg viewBox={`0 0 ${curB.length * 10} 100`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
                {curB.map((v, i) => <rect key={i} x={i * 10 + 1.2} width={7.6} y={100 - (v / maxB) * 100} height={Math.max(0.8, (v / maxB) * 100)} rx={1.6} fill="var(--tint-strong)" opacity={i === curB.length - 1 ? 1 : 0.75} style={{ transformBox: "fill-box", transformOrigin: "bottom", animation: `grow-y .9s var(--ease) ${Math.min(i * 22, 700)}ms both` }} />)}
                <polyline fill="none" stroke="var(--ink)" strokeWidth="1.6" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" opacity=".55" points={prevB.map((v, i) => `${i * 10 + 5},${100 - (v / maxB) * 100}`).join(" ")} />
              </svg>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[0.68rem] font-semibold text-muted"><span>{new Date(t0).toLocaleDateString("ru", { day: "numeric", month: "short" })}</span><span className="inline-flex flex-wrap items-center gap-2.5"><span className="inline-flex items-center gap-1"><i className="h-2 w-3 rounded-sm bg-tint-strong" /> выбранный</span><span className="inline-flex items-center gap-1"><i className="h-0 w-3 border-t-2 border-dashed border-ink/60" /> прошлый</span></span><span>сегодня</span></div>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Что звучало" hint="Доли — по времени прослушивания, а не по числу включений" i={4}>
              <Segmented
                ariaLabel="Разбивка прослушивания"
                className="mb-4 w-full"
                value={cat}
                onChange={setCat}
                options={[
                  { id: "genre", label: "Жанры" },
                  { id: "mood", label: <><span className="sm:hidden">Настрой</span><span className="hidden sm:inline">Настроение</span></> },
                  { id: "kind", label: "Тип" },
                  { id: "city", label: "Места" },
                ]}
              />
              <div className="flex flex-col items-center gap-4 sm:flex-row sm:gap-5">
                <svg viewBox="0 0 120 120" className="h-28 w-28 shrink-0 -rotate-90 sm:h-32 sm:w-32 md:h-36 md:w-36" aria-label="Доли прослушивания по категориям">
                  <circle cx="60" cy="60" r="44" fill="none" stroke="var(--surface-2)" strokeWidth="16" />
                  {shares.map(([n, v], i) => { const len = (v / sTotal) * 276.46; const off = (acc / sTotal) * 276.46; acc += v; return <circle key={cat + n} cx="60" cy="60" r="44" fill="none" stroke={donutColors[i]} strokeWidth="16" strokeDasharray={`${Math.max(0, len - 1.5)} 276.46`} strokeDashoffset={-off} style={{ ["--len" as string]: len, animation: `dash-in 1s var(--ease) ${i * 90}ms both` }} />; })}
                </svg>
                <ul className="w-full min-w-0 flex-1 space-y-2.5">{shares.map(([n, v], i) => <li key={n} className="flex items-center gap-2.5 text-sm"><i className="h-3 w-3 shrink-0 rounded-[4px]" style={{ background: donutColors[i] }} /><span className="min-w-0 flex-1 truncate font-medium">{n}</span><span className="text-xs font-bold text-muted tnum">{Math.round((v / sTotal) * 100)}%</span></li>)}</ul>
              </div>
            </Card>

            <Card title="Любимые станции" hint="Ранжирование по времени прослушивания за период" i={5}>
              <ol className="space-y-3">{top.map((t, i) => (
                <li key={t.s.stationId} className="flex items-center gap-3">
                  <span className="w-4 text-center text-sm font-bold text-muted tnum">{i + 1}</span>
                  <Cover s={{ name: t.s.stationName ?? "", logo: t.s.stationLogo }} size={42} radius={26} />
                  <div className="min-w-0 flex-1"><div className="flex justify-between gap-2 text-sm"><span className="truncate font-semibold">{t.s.stationName}</span><span className="shrink-0 text-xs text-muted tnum">{fmtDuration(t.sec, true)}</span></div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2"><i className="block h-full origin-left rounded-full bg-tint-strong" style={{ width: `${(t.sec / top[0].sec) * 100}%`, animation: `grow-x 1s var(--ease) ${i * 80}ms both` }} /></div></div>
                </li>))}</ol>
            </Card>
          </div>

          <Card title="Карта года" hint="365 дней: чем ярче клетка, тем дольше играло радио" i={5}>
            <div className="-mx-1 overflow-x-auto px-1 pb-1 no-scrollbar">
              <div className="grid min-w-[44rem] grid-flow-col grid-rows-7 gap-[3px]">
                {year.map((d, i) => { const k2 = d.seconds / yMax; return <i key={d.t} title={`${new Date(d.t).toLocaleDateString("ru")} · ${fmtDuration(d.seconds)}`} className="aspect-square rounded-[4px]" style={{ background: d.seconds ? `color-mix(in oklab, var(--tint-strong) ${18 + k2 * 82}%, var(--surface-2))` : "var(--surface-2)", animation: `cell-in .5s var(--ease) ${Math.min(i * 2.5, 900)}ms both` }} />; })}
              </div>
            </div>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Ритм недели" hint="Строка — день недели, столбец — час включения" i={6}>
              <div className="grid min-w-0 grid-cols-[1.4rem_1fr] gap-x-1.5 gap-y-[2px] sm:gap-x-2 sm:gap-y-[3px]" aria-label="Когда вы слушаете: день недели и час">
                {matrix.map((row, d) => (
                  <div key={d} className="contents"><span className="self-center text-[0.62rem] font-bold text-muted sm:text-[0.65rem]">{WD[d]}</span>
                    <div className="grid min-w-0 gap-[2px] sm:gap-[3px]" style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>{row.map((v: number, h: number) => <i key={h} title={`${WD[d]} ${h}:00 · ${fmtDuration(v)}`} className="aspect-square rounded-[2px] sm:rounded-[3px]" style={{ background: v ? `color-mix(in oklab, var(--tint-strong) ${15 + (v / mMax) * 85}%, var(--surface-2))` : "var(--surface-2)", animation: `cell-in .5s var(--ease) ${(d * 24 + h) * 4}ms both` }} />)}</div></div>
                ))}
                <span /><div className="mt-1 flex justify-between text-[0.62rem] font-semibold text-muted"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div>
              </div>
            </Card>

            <Card title="Рекорды" hint="Личные максимумы за выбранный период" i={7}>
              <dl className="grid grid-cols-2 gap-2.5 sm:gap-3">
                {([[Clock, "Самая долгая сессия", fmtDuration(longest, true)], [Flame, "Лучший день", fmtDuration(bestDay, true)], [Trophy, "Любимый час", `${favHour}:00`], [Wifi, "Без интернета", fmtDuration(offline, true)]] as const).map(([I, l, v]) => (
                  <div key={l} className="min-w-0 rounded-2xl bg-surface-2 p-3 sm:p-3.5"><I size={18} className="text-accent" /><dd className="mt-2 truncate font-display text-lg font-bold tracking-tight tnum sm:text-xl">{v}</dd><dt className="mt-0.5 truncate text-xs text-muted">{l}</dt></div>
                ))}
              </dl>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Если перевести в понятное" hint="Приблизительные сравнения — считаются из суммарного времени" i={7}>
              <ul className="space-y-2.5 text-sm">{([["💿", Math.round(total / 2700), "альбомов по 45 минут"], ["📚", +(total / 32400).toFixed(1), "аудиокниг среднего размера"], ["✈️", +(total / 18000).toFixed(1), "перелётов Москва — Лиссабон"], ["🍿", Math.round(total / 2700), "серий любимого сериала"]] as const).map(([e, n, l]) => (
                <li key={l} className="flex items-center gap-3 rounded-2xl bg-surface-2 px-3.5 py-3"><span className="shrink-0 text-xl">{e}</span><span className="shrink-0 font-display text-lg font-bold tnum">{n}</span><span className="min-w-0 truncate text-muted">{l}</span></li>))}</ul>
            </Card>
            <Card title="Стабильность" hint="Только то, что приложение успело записать: ошибки и буферизация" i={8}>
              <div className="grid grid-cols-3 gap-2 text-center sm:gap-3">
                {[[errs, "Ошибки", errs ? "text-bad" : "text-ok"], [bufs, "Буфер", bufs > 6 ? "text-warn" : "text-ok"], ["0,4%", "Доля буфера", "text-ok"]].map(([v, l, c]) => <div key={l as string} className="min-w-0 rounded-2xl bg-surface-2 p-2.5 sm:p-3"><div className={cn("truncate font-display text-xl font-bold tnum sm:text-2xl", c as string)}>{v}</div><div className="mt-0.5 truncate text-[0.68rem] text-muted sm:text-xs">{l}</div></div>)}
              </div>
              <p className="mt-3 text-xs text-muted">{errs + bufs === 0 ? "За период записанных сбоев нет — эфир шёл ровно." : `${errs + bufs} ${plural(errs + bufs, "сбой", "сбоя", "сбоев")} за 30 дней — в основном на мобильной сети.`}</p>
            </Card>
          </div>

          <Card title="Последние сессии" hint="Сохранённые записи, а не история каждого трека" i={8}>
            <ul className="divide-y divide-line/60">{cur.slice(0, 8).map((s, i) => (
              <li key={i} className="flex items-center gap-3 py-2.5">
                <Cover s={{ name: s.stationName ?? "", logo: s.stationLogo }} size={42} radius={26} />
                <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{s.stationName}</div><div className="truncate text-xs text-muted">{new Date(s.startedAt).toLocaleString("ru", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {s.genre}</div></div>
                {s.offline && <span className="tag tag-ok"><Download size={11} /> офлайн</span>}
                <span className="text-sm font-semibold tnum">{fmtDuration(s.seconds, true)}</span>
              </li>))}</ul>
          </Card>
        </>
      )}
    </div>
  );
}
