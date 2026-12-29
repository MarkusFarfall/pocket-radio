import { isMotionReduced } from "../../lib/deleteMotion";
import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { cn } from "../../utils/cn";
import { fmtClock, noise } from "../util";

/** Иконка play ⇄ pause с перекрёстным морфингом (оба элемента всегда в DOM). */
export function PlayPause({ playing, size = 22, className }: { playing: boolean; size?: number; className?: string }) {
  return (
    <span className={cn("swap", className)}>
      <Pause size={size} fill="currentColor" strokeWidth={0} className={playing ? "" : "off"} />
      <Play size={size} fill="currentColor" strokeWidth={0} className={cn("translate-x-[6%]", playing ? "off" : "")} />
    </span>
  );
}

export function LiveBadge({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full bg-current/10 px-2 py-[3px] text-[0.62rem] font-extrabold uppercase tracking-[0.12em]", className)}>
      <i className="live-dot" /> Эфир
    </span>
  );
}

export function useNow(active: boolean, step = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), step);
    return () => clearInterval(t);
  }, [active, step]);
  return now;
}

const reduced = () => isMotionReduced(); // аудит v2 A11Y-17

/**
 * Лента эфира — вместо полосы прогресса для прямого эфира (где перематывать нечего).
 * Живая волна, пока играет; спокойная линия на паузе; «дыхание» при подключении.
 */
export function Ribbon({ active, loading, height = 56, className, thin }: { active: boolean; loading?: boolean; height?: number; className?: string; thin?: boolean }) {
  const a = useRef<SVGPathElement>(null);
  const b = useRef<SVGPathElement>(null);
  const st = useRef({ amp: 0, t: Math.random() * 10 });
  useEffect(() => {
    const W = 600, H = height, N = 90;
    let raf = 0, last = performance.now();
    const draw = (phase: number, k: number, amp: number) => {
      let d = "";
      for (let i = 0; i <= N; i++) {
        const x = (i / N) * W;
        const edge = Math.min(1, Math.sin((i / N) * Math.PI) * 2.2);
        const y = H / 2 + amp * (H * 0.36) * edge * (Math.sin(x * 0.021 + phase * 2) * 0.55 + Math.sin(x * 0.047 - phase * 1.35 * k) * 0.3 + Math.sin(x * 0.0105 + phase * 0.7) * 0.4);
        d += (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
      }
      return d;
    };
    const paint = () => {
      const s = st.current;
      a.current?.setAttribute("d", draw(s.t, 1, s.amp));
      b.current?.setAttribute("d", draw(s.t + 1.7, 0.8, s.amp * 0.7));
    };
    // P2: на паузе волна затухает до плоской линии — дальше rAF-цикл не крутим (экономия батареи).
    const still = () => !active && !loading && st.current.amp < 0.01;
    function schedule() {
      if (raf || document.hidden || reduced()) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
    function frame(now: number) {
      raf = 0;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const s = st.current;
      const target = loading ? 0.25 + 0.2 * Math.sin(now / 260) : active ? 1 : 0.0;
      s.amp += (target - s.amp) * Math.min(1, dt * 4);
      s.t += dt * (active ? 1.5 : loading ? 2.2 : 0.2);
      paint();
      if (!still()) schedule();
    }
    // Скрытая вкладка: кадры не нужны, возобновляем цикл при возврате.
    const onVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else schedule();
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (reduced()) {
      st.current.amp = active ? 0.8 : 0;
      paint();
    } else schedule();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      cancelAnimationFrame(raf);
    };
  }, [active, loading, height]);
  return (
    <svg viewBox={`0 0 600 ${height}`} preserveAspectRatio="none" className={cn("block w-full overflow-visible", className)} style={{ height }} aria-hidden>
      <path ref={b} fill="none" stroke="currentColor" strokeOpacity=".3" strokeWidth={thin ? 1.2 : 1.6} vectorEffect="non-scaling-stroke" strokeLinecap="round" />
      <path ref={a} fill="none" stroke="currentColor" strokeWidth={thin ? 2 : 3.2} vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Форма волны для записей/подкастов: перематывается кликом и перетаскиванием. */
export function Waveform({ seed, position, duration, onSeek, bars = 72 }: { seed: string; position: number; duration: number; onSeek: (sec: number) => void; bars?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef(false);
  const [hover, setHover] = useState<number | null>(null);
  /** Позиция предпросмотра во время перетаскивания: аудио мотаем только на отпускании. */
  const [scrub, setScrub] = useState<number | null>(null);
  const frac = duration ? Math.min(1, position / duration) : 0;
  const preview = scrub ?? frac;
  const fracOf = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  const commit = (f: number) => {
    if (duration) onSeek(Math.round(f * duration));
  };
  return (
    <div>
      <div
        ref={ref} role="slider" tabIndex={0} aria-label="Перемотка выпусков и подкастов (←/→, Home/End)" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(position)}
        className="flex h-11 cursor-pointer touch-none items-center gap-[3px] sm:h-14"
        onPointerDown={(e) => { drag.current = true; e.currentTarget.setPointerCapture(e.pointerId); setScrub(fracOf(e)); }}
        onPointerMove={(e) => { if (drag.current) setScrub(fracOf(e)); const r = ref.current!.getBoundingClientRect(); setHover((e.clientX - r.left) / r.width); }}
        onPointerUp={(e) => { if (drag.current) commit(fracOf(e)); drag.current = false; setScrub(null); }}
        onPointerCancel={() => { drag.current = false; setScrub(null); }}
        onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") { e.preventDefault(); commit(Math.min(1, frac + 0.05)); }
          else if (e.key === "ArrowLeft") { e.preventDefault(); commit(Math.max(0, frac - 0.05)); }
          else if (e.key === "Home") { e.preventDefault(); commit(0); }
          // Аудит v2 m19: End не в самый конец — VOD-поток добирает хвост, отступаем 0.25 с
          else if (e.key === "End") { e.preventDefault(); if (duration > 0) onSeek(Math.max(0, duration - 0.25)); }
        }}
      >
        {Array.from({ length: bars }, (_, i) => {
          const h = 16 + 84 * (0.35 * noise(seed, i) + 0.65 * Math.abs(Math.sin(i * 0.37 + noise(seed, 999) * 6)) * noise(seed, i + 500));
          const on = i / bars < preview;
          const near = (hover != null && Math.abs(hover - i / bars) < 0.04) || (scrub != null && Math.abs(scrub - i / bars) < 0.02);
          return <i key={i} className="flex-1 rounded-full bg-current transition-[opacity,transform] duration-300" style={{ height: `${h}%`, opacity: on ? 1 : 0.26, transform: near ? "scaleY(1.18)" : undefined }} />;
        })}
      </div>
      <div className="mt-2 flex justify-between text-xs font-semibold opacity-70 tnum">
        <span>{fmtClock(scrub != null ? scrub * duration : position)}</span>
        <span>−{fmtClock(Math.max(0, duration - (scrub != null ? scrub * duration : position)))}</span>
      </div>
    </div>
  );
}
