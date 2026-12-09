import { useEffect, useMemo, useRef, useState } from "react";
import { Globe2, Play } from "lucide-react";
import { loadHubs, type HubIndex } from "../../features/globe/data/hubs";
import type { Hub } from "../../features/globe/types";

/**
 * «Радио планета» — мини-витрина Глобуса эфира на Главной.
 * Лёгкая SVG-планета (без WebGL): два полушария перекрестно проявляются,
 * города пульсируют, тикер показывает местное время и станции.
 * Тап открывает настоящий WebGL-глобус (ленивый чанк).
 */

const R = 52;
const CX = 96;
const CY = 64;

interface Dot {
  x: number;
  y: number;
  size: number;
  i: number;
}

function project(hubs: Hub[], centerLon: number): Dot[] {
  const out: Dot[] = [];
  for (const h of hubs) {
    const lat = (h.lat * Math.PI) / 180;
    const dLon = ((h.lon - centerLon) * Math.PI) / 180;
    const cosN = Math.cos(lat) * Math.cos(dLon);
    if (cosN <= 0.08) continue; // обратная сторона сферы
    const depth = 0.45 + 0.55 * cosN;
    out.push({
      x: CX + R * Math.cos(lat) * Math.sin(dLon),
      y: CY - R * Math.sin(lat),
      size: Math.min(3.4, 1.1 + Math.sqrt(h.count) * 0.28) * depth,
      i: out.length,
    });
  }
  return out;
}

const fmtTime = (tz: string): string => {
  try {
    return new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(new Date());
  } catch {
    return "";
  }
};

export function PlanetCard({ onOpen }: { onOpen: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const [index, setIndex] = useState<HubIndex | null>(null);
  const [tick, setTick] = useState(0);

  // Слепок городов подтягивается лениво, только когда карточка видна (он же греет кэш глобуса)
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => setInView(entries.some((e) => e.isIntersecting)),
      { rootMargin: "200px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!inView || index) return;
    let alive = true;
    void loadHubs().then((i) => {
      if (alive) setIndex(i);
    });
    return () => {
      alive = false;
    };
  }, [inView, index]);

  const top = useMemo(() => {
    if (!index) return [] as Hub[];
    return [...index.hubs].sort((a, b) => b.count - a.count).slice(0, 14);
  }, [index]);

  const dotsA = useMemo(() => (index ? project(index.hubs.filter((h) => h.count >= 6).slice(0, 140), 25) : []), [index]);
  const dotsB = useMemo(() => (index ? project(index.hubs.filter((h) => h.count >= 6).slice(0, 140), 145) : []), [index]);

  useEffect(() => {
    if (!top.length || !inView) return;
    const iv = window.setInterval(() => setTick((t) => t + 1), 4200);
    return () => window.clearInterval(iv);
  }, [top.length, inView]);

  const city = top.length ? top[tick % top.length] : null;
  const stats = useMemo(() => {
    if (!index) return null;
    const stations = index.hubs.reduce((acc, h) => acc + h.count, 0);
    const countries = new Set(index.hubs.map((h) => h.cc)).size;
    return { stations, countries, cities: index.hubs.length };
  }, [index]);

  return (
    <section ref={ref} className="mb-7">
      <div className="mb-2.5 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">Вся планета · прямой эфир</p>
          <h2 className="text-[1.35rem] font-extrabold leading-tight tracking-tight">Радио планета</h2>
        </div>
        <button type="button" className="pill-link shrink-0" onClick={onOpen}>
          Открыть глобус →
        </button>
      </div>

      <button
        type="button"
        onClick={onOpen}
        aria-label="Открыть глобус эфира — вращайте планету и слушайте станции всего мира"
        className="group relative block w-full overflow-hidden rounded-[28px] border border-line text-left shadow-[0_20px_60px_-30px_rgb(0_0_0/0.7)] transition-transform duration-500 active:scale-[0.985]"
        style={{
          background: "radial-gradient(120% 130% at 72% 30%, color-mix(in oklab, var(--tint) 16%, #05070d) 0%, #04060c 62%, #020308 100%)",
          transitionTimingFunction: "var(--spring)",
        }}
      >
        {/* звёздный фон */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{
            backgroundImage:
              "radial-gradient(1px 1px at 12% 30%, rgba(255,255,255,.55) 50%, transparent 51%), radial-gradient(1px 1px at 30% 70%, rgba(255,255,255,.4) 50%, transparent 51%), radial-gradient(1.5px 1.5px at 55% 22%, rgba(255,255,255,.5) 50%, transparent 51%), radial-gradient(1px 1px at 74% 58%, rgba(255,255,255,.35) 50%, transparent 51%), radial-gradient(1px 1px at 88% 34%, rgba(255,255,255,.5) 50%, transparent 51%), radial-gradient(1.5px 1.5px at 44% 84%, rgba(255,255,255,.3) 50%, transparent 51%)",
          }}
        />

        <div className="relative flex items-center gap-3 px-4 py-4 sm:gap-5 sm:px-6 sm:py-5">
          {/* мини-планета */}
          <svg viewBox="0 0 192 128" className="h-28 w-44 shrink-0 sm:h-32 sm:w-52" aria-hidden>
            <defs>
              <radialGradient id="pc-ocean" cx="38%" cy="30%" r="80%">
                <stop offset="0%" stopColor="color-mix(in oklab, var(--tint) 38%, #0b1e33)" />
                <stop offset="55%" stopColor="color-mix(in oklab, var(--tint) 14%, #071527)" />
                <stop offset="100%" stopColor="#020a14" />
              </radialGradient>
              <radialGradient id="pc-rim" cx="50%" cy="50%" r="50%">
                <stop offset="82%" stopColor="transparent" />
                <stop offset="97%" stopColor="color-mix(in oklab, var(--tint) 45%, transparent)" />
                <stop offset="100%" stopColor="transparent" />
              </radialGradient>
              <clipPath id="pc-clip">
                <circle cx={CX} cy={CY} r={R} />
              </clipPath>
            </defs>

            <circle cx={CX} cy={CY} r={R} fill="url(#pc-ocean)" />
            <g clipPath="url(#pc-clip)" className="pc-hemi-a">
              {/* меридианы и параллели */}
              <g stroke="color-mix(in oklab, var(--tint) 30%, transparent)" strokeWidth="0.7" fill="none">
                <ellipse cx={CX} cy={CY} rx={R * 0.33} ry={R} />
                <ellipse cx={CX} cy={CY} rx={R * 0.72} ry={R} />
                <ellipse cx={CX} cy={CY} rx={R} ry={R} />
                <line x1={CX - R} y1={CY} x2={CX + R} y2={CY} />
                <line x1={CX - R * 0.72} y1={CY - R * 0.55} x2={CX + R * 0.72} y2={CY - R * 0.55} />
                <line x1={CX - R * 0.72} y1={CY + R * 0.55} x2={CX + R * 0.72} y2={CY + R * 0.55} />
              </g>
              {dotsA.map((d) => (
                <circle
                  key={`a${d.i}`}
                  cx={d.x}
                  cy={d.y}
                  r={d.size}
                  fill="color-mix(in oklab, var(--tint) 88%, white)"
                  className="pc-dot"
                  style={{ animationDelay: `${(d.i % 9) * 0.55}s`, opacity: 0.5 + (d.i % 5) * 0.1 }}
                />
              ))}
            </g>
            <g clipPath="url(#pc-clip)" className="pc-hemi-b" opacity={0}>
              <g stroke="color-mix(in oklab, var(--tint) 30%, transparent)" strokeWidth="0.7" fill="none">
                <ellipse cx={CX} cy={CY} rx={R * 0.33} ry={R} />
                <ellipse cx={CX} cy={CY} rx={R * 0.72} ry={R} />
                <ellipse cx={CX} cy={CY} rx={R} ry={R} />
                <line x1={CX - R} y1={CY} x2={CX + R} y2={CY} />
                <line x1={CX - R * 0.72} y1={CY - R * 0.55} x2={CX + R * 0.72} y2={CY - R * 0.55} />
                <line x1={CX - R * 0.72} y1={CY + R * 0.55} x2={CX + R * 0.72} y2={CY + R * 0.55} />
              </g>
              {dotsB.map((d) => (
                <circle
                  key={`b${d.i}`}
                  cx={d.x}
                  cy={d.y}
                  r={d.size}
                  fill="color-mix(in oklab, var(--tint) 88%, white)"
                  className="pc-dot"
                  style={{ animationDelay: `${(d.i % 9) * 0.55}s`, opacity: 0.5 + (d.i % 5) * 0.1 }}
                />
              ))}
            </g>
            <circle cx={CX} cy={CY} r={R} fill="url(#pc-rim)" />
            {/* орбита спутника-эфира */}
            <g className="pc-orbit">
              <ellipse cx={CX} cy={CY} rx={R + 14} ry={(R + 14) * 0.42} fill="none" stroke="color-mix(in oklab, var(--tint) 22%, transparent)" strokeWidth="0.8" strokeDasharray="2 5" transform="rotate(-16 96 64)" />
              <circle r="2.6" fill="var(--tint)">
                <animateMotion dur="9s" repeatCount="indefinite" path="M 96,12 a 66,27.7 0 1,0 0.1,0 z" rotate="auto" />
              </circle>
            </g>
          </svg>

          {/* подписи */}
          <div className="min-w-0 flex-1">
            <p className="text-[0.95rem] font-bold leading-snug text-white sm:text-base">
              Крутите планету — слушайте мир
            </p>
            <p className="mt-1 line-clamp-2 text-xs leading-snug text-white/55">
              {stats
                ? `${stats.cities.toLocaleString("ru-RU")} городов · ${stats.countries} стран · ${stats.stations.toLocaleString("ru-RU")} живых станций`
                : "Тысячи живых станций со всех континентов — от Рейкьявика до Веллингтона"}
            </p>

            <div className="mt-2.5 flex min-h-[2.6rem] items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.06] px-3 py-1.5 backdrop-blur-sm">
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
                    <span className="text-white/45"> · {city.count} ст.</span>
                  </>
                ) : (
                  "Ищем города на планете…"
                )}
              </span>
            </div>

            <span className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-[color:var(--tint)] px-3.5 py-1.5 text-xs font-bold text-[color:var(--tint-ink)] transition group-hover:brightness-110">
              <Play size={12} className="fill-current" />
              Смотреть планету
            </span>
          </div>

          <Globe2 className="absolute right-3 top-3 h-4 w-4 text-white/25" aria-hidden />
        </div>

        <style>{`
          .pc-dot { animation: pc-pulse 2.6s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
          @keyframes pc-pulse { 0%,100% { opacity: .45; } 50% { opacity: 1; } }
          .pc-hemi-a { animation: pc-fade 16s ease-in-out infinite; }
          .pc-hemi-b { animation: pc-fade-b 16s ease-in-out infinite; }
          @keyframes pc-fade { 0%,42% { opacity: 1; } 50%,92% { opacity: 0; } 100% { opacity: 1; } }
          @keyframes pc-fade-b { 0%,42% { opacity: 0; } 50%,92% { opacity: 1; } 100% { opacity: 0; } }
        `}</style>
      </button>
    </section>
  );
}
