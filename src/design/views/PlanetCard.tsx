import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";

/**
 * «Радио планета» — витрина Глобуса эфира на Главной.
 * Фон — реальный скрин WebGL-глобуса (public/globe-hero.jpg), поверх — градиент,
 * живой тикер городов с местным временем и счётчики из слепка.
 * Слепок парсится в Web Worker — не блокирует интерфейс при заходе.
 * Тап открывает настоящий 3D-глобус (ленивый чанк).
 */

interface CityRow {
  name: string;
  tz: string;
  count: number;
}

const fmtTime = (tz: string): string => {
  try {
    return new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(new Date());
  } catch {
    return "";
  }
};

export function PlanetCard({ onOpen }: { onOpen: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(false);
  const [stats, setStats] = useState<{ cities: number; countries: number; stations: number } | null>(null);
  const [top, setTop] = useState<CityRow[]>([]);
  const [tick, setTick] = useState(0);

  // Карточка в зоне видимости → просим воркер разобрать слепок (вне main-потока)
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => setInView(entries.some((e) => e.isIntersecting)), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!inView) return;
    // Три цифры и топ городов приходят из компактного файла (892 Б), собранного на билде:
    // слепок городов (1.5 МБ) больше не качается ради подписи на витрине (аудит №28/128).
    let live = true;
    void fetch("/data/hubs-stats.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { cities: number; countries: number; stations: number; top14?: Array<{ name: string; tz: string; count: number }> } | null) => {
        if (!live || !d) return;
        setStats({ cities: d.cities, countries: d.countries, stations: d.stations });
        setTop(d.top14 ?? []);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [inView]);

  useEffect(() => {
    if (!top.length || !inView) return;
    const iv = window.setInterval(() => setTick((t) => t + 1), 4200);
    return () => window.clearInterval(iv);
  }, [top.length, inView]);

  const city = top.length ? top[tick % top.length] : null;

  return (
    <section ref={ref} className="mb-7">
      <div className="mb-2.5 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">Вся планета · прямой эфир</p>
          <h2 className="text-[1.35rem] font-extrabold leading-tight tracking-tight max-[420px]:text-[1.15rem]">Радио планета</h2>
        </div>
        <button type="button" className="pill-link shrink-0" onClick={onOpen}>
          Открыть глобус →
        </button>
      </div>

      <button
        type="button"
        onClick={onOpen}
        aria-label="Открыть глобус эфира — вращайте планету и слушайте станции всего мира"
        className="group relative block min-h-[232px] w-full overflow-hidden rounded-[28px] border border-line text-left shadow-[0_24px_70px_-32px_rgb(0_0_0/0.8)] transition-transform duration-500 active:scale-[0.985] sm:min-h-[264px] sm:h-[264px]"
        style={{ transitionTimingFunction: "var(--spring)", background: "radial-gradient(120% 90% at 30% 20%, #16324f 0%, #0a1a2e 52%, #050b14 100%)" }}
      >
        {/* реальный скрин WebGL-глобуса; фон-градиент не даёт пустой серой плашки на медленной сети */}
        <img
          src="/globe-hero.jpg"
          alt=""
          width={1024}
          height={640}
          fetchPriority="high"
          decoding="async"
          className="absolute inset-0 h-full w-full scale-[1.02] object-cover transition-transform duration-[1.6s] group-hover:scale-[1.06]"
          style={{ objectPosition: "58% 42%" }}
        />
        {/* кинематографичный градиент: снизу плотный, сверху лёгкая виньетка */}
        <span aria-hidden className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(2,4,10,0.88) 0%, rgba(2,4,10,0.42) 34%, rgba(2,4,10,0.06) 62%, rgba(2,4,10,0.22) 100%)" }} />

        {/* верхняя плашка-жанры (как в глобусе) — завлекалка */}
        <span aria-hidden className="absolute left-3 top-3 hidden gap-1.5 sm:flex">
          {[
            { t: "Весь мир", c: "var(--tint)" },
            { t: "Джаз", c: "#ffb847" },
            { t: "Электро", c: "#59f2ff" },
            { t: "Рок", c: "#ff5c6b" },
          ].map((g) => (
            <span key={g.t} className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-black/45 px-2.5 py-1 text-[11px] font-semibold text-white/80 backdrop-blur-md">
              <span className="h-2 w-2 rounded-full" style={{ background: g.c }} />
              {g.t}
            </span>
          ))}
        </span>

        {/* контент снизу */}
        <span className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-4 sm:p-5">
          <span className="block min-w-0">
            <span className="block text-[1.05rem] font-extrabold leading-tight text-white sm:text-[1.3rem]">
              Крутите планету — слушайте мир
            </span>
            <span className="mt-1 block text-xs text-white/60 sm:text-[13px]">
              {stats
                ? `${stats.cities.toLocaleString("ru-RU")} городов · ${stats.countries} стран · ${stats.stations.toLocaleString("ru-RU")} живых станций`
                : "Тысячи живых станций со всех континентов"}
            </span>

            <span className="mt-2.5 flex min-h-[2.35rem] max-w-[300px] items-center gap-2 rounded-2xl border border-white/10 bg-black/40 px-3 py-1.5 backdrop-blur-md sm:max-w-none">
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[color:var(--tint)] opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[color:var(--tint)]" />
              </span>
              <span className="min-w-0 truncate text-xs text-white/80">
                {city ? (
                  <>
                    <b className="font-semibold text-white">{city.name}</b>
                    <span className="text-white/45"> · </span>
                    <span className="tnum">{fmtTime(city.tz)}</span>
                    <span className="hidden text-white/45 sm:inline"> · {city.count} ст.</span>
                  </>
                ) : (
                  "Ищем города на планете…"
                )}
              </span>
            </span>
          </span>

          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[color:var(--tint)] px-4 py-2.5 text-[13px] font-bold text-[color:var(--tint-ink)] shadow-[0_8px_28px_-8px_var(--tint)] transition group-hover:brightness-110">
            <Play size={13} className="fill-current" />
            Смотреть планету
          </span>
        </span>
      </button>
    </section>
  );
}
