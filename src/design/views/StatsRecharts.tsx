import { useMemo } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/shadcn";
import { fmtDuration } from "../util";

export interface RechartsBucket {
  label: string;
  shortLabel: string;
  seconds: number;
  sessionsCount: number;
}

export interface RechartsSlice {
  name: string;
  value: number;
}

const DONUT_COLORS = [
  "var(--accent)",
  "#38bdf8",
  "#a78bfa",
  "#34d399",
  "#fbbf24",
  "#f472b6",
];

export function StatsRecharts({
  buckets,
  slices,
}: {
  buckets: RechartsBucket[];
  slices: RechartsSlice[];
}) {
  const series = useMemo(() => {
    let acc = 0;
    return buckets.map((b) => {
      const mins = Math.round(b.seconds / 60);
      acc += mins;
      return {
        name: b.shortLabel || b.label,
        full: b.label,
        minutes: mins,
        cumulative: acc,
        sessions: b.sessionsCount,
        seconds: b.seconds,
      };
    });
  }, [buckets]);

  const donutData = useMemo(
    () =>
      slices
        .filter((s) => s.value > 0)
        .slice(0, 6)
        .map((s) => ({ name: s.name, value: Math.max(1, Math.round(s.value / 60)), seconds: s.value })),
    [slices]
  );

  if (series.length === 0) return null;

  return (
    <section className="card rise min-w-0 overflow-hidden p-4 md:p-5">
      <Tabs defaultValue="bar">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-[1.04rem] font-bold tracking-tight">Интерактивные графики</h3>
            <p className="mt-0.5 text-xs text-muted">Динамика прослушивания, накопление и распределение</p>
          </div>
          <TabsList>
            <TabsTrigger value="bar">Столбцы</TabsTrigger>
            <TabsTrigger value="line">Линия</TabsTrigger>
            {donutData.length > 0 && <TabsTrigger value="donut">Доли</TabsTrigger>}
          </TabsList>
        </div>

        <TabsContent value="bar" className="h-[220px] w-full pt-2">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={series} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
              <XAxis
                dataKey="name"
                tick={{ fill: "var(--muted)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: "var(--muted)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                unit="м"
              />
              <Tooltip
                cursor={{ fill: "rgba(255,255,255,0.05)" }}
                contentStyle={{
                  background: "var(--surface)",
                  border: "1px solid var(--air-card-border)",
                  borderRadius: 14,
                  fontSize: 12,
                  color: "var(--ink)",
                }}
                formatter={(val) => [`${Number(val ?? 0)} мин`, "Время"]}
              />
              <Bar dataKey="minutes" fill="var(--accent)" radius={[6, 6, 0, 0]} maxBarSize={32} />
            </BarChart>
          </ResponsiveContainer>
        </TabsContent>

        <TabsContent value="line" className="h-[220px] w-full pt-2">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={series} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
              <defs>
                <linearGradient id="prAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--accent)" stopOpacity={0.45} />
                  <stop offset="95%" stopColor="var(--accent)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <XAxis
                dataKey="name"
                tick={{ fill: "var(--muted)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: "var(--muted)", fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                unit="м"
              />
              <Tooltip
                contentStyle={{
                  background: "var(--surface)",
                  border: "1px solid var(--air-card-border)",
                  borderRadius: 14,
                  fontSize: 12,
                  color: "var(--ink)",
                }}
                formatter={(val) => [`${Number(val ?? 0)} мин`, "Накоплено"]}
              />
              <Area
                type="monotone"
                dataKey="cumulative"
                stroke="var(--accent)"
                strokeWidth={2.5}
                fill="url(#prAreaGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </TabsContent>

        {donutData.length > 0 && (
          <TabsContent value="donut" className="pt-2">
            <div className="grid items-center gap-4 sm:grid-cols-[200px_1fr]">
              <div className="h-[190px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={donutData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={3}
                      stroke="none"
                    >
                      {donutData.map((entry, idx) => (
                        <Cell key={entry.name} fill={DONUT_COLORS[idx % DONUT_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        background: "var(--surface)",
                        border: "1px solid var(--air-card-border)",
                        borderRadius: 14,
                        fontSize: 12,
                        color: "var(--ink)",
                      }}
                      formatter={(val) => [`${Number(val ?? 0)} мин`, "Прослушано"]}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-2">
                {donutData.map((d, idx) => (
                  <div key={d.name} className="flex items-center gap-2.5 text-sm">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ background: DONUT_COLORS[idx % DONUT_COLORS.length] }}
                    />
                    <span className="min-w-0 flex-1 truncate font-medium">{d.name}</span>
                    <span className="shrink-0 text-xs font-semibold text-muted tnum">
                      {fmtDuration(d.seconds, true)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </TabsContent>
        )}
      </Tabs>
    </section>
  );
}
