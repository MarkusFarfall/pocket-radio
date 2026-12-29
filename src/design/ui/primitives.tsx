import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { ChevronDown, Search, UserRound, X, type LucideIcon } from "lucide-react";
import { cn } from "../../utils/cn";
import { getStockAvatar, type StockAvatar } from "../../lib/avatars";
import type { AuthUser } from "../types";
import { LottiePulse } from "./LottiePulse";

/* Константы-классы с теми же именами, что и в старом проекте: код со старыми btnPrimary/btnGhost/inputCls
   автоматически получает новый вид. */
export const inputCls = "input";
export const btnPrimary = "btn btn-tint";
export const btnGhost = "btn btn-ghost";

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (f) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => undefined;
      const m = window.matchMedia(query);
      if (typeof m.addEventListener === "function") {
        m.addEventListener("change", f);
        return () => m.removeEventListener("change", f);
      }
      m.addListener?.(f);
      return () => m.removeListener?.(f);
    },
    () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false),
    () => false
  );
}
/** Десктоп = ширина ≥ 1024 px (breakpoint `lg`). */
export const useIsDesktop = () => useMedia("(min-width: 1024px)");

/* --------------------------------- Бренд --------------------------------- */
export function Logo({ size = 36, className }: { size?: number; className?: string }) {
  return (
    <img
      src="/logo-160.jpg"
      srcSet="/logo-96.jpg 96w, /logo-160.jpg 160w"
      sizes={`${size}px`}
      alt="Pocket Radio"
      width={size}
      height={size}
      draggable={false}
      style={{ width: size, height: size }}
      className={cn("shrink-0 rounded-[22%] object-cover shadow-sm", className)}
    />
  );
}

export function StockAvatarTile({
  avatar,
  size,
  className,
}: {
  avatar: StockAvatar;
  size?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      style={size ? { width: size, height: size } : undefined}
      className={cn(
        "relative flex shrink-0 select-none items-center justify-center overflow-hidden bg-white ring-1 ring-black/10 dark:bg-[#141511] dark:ring-white/14",
        className
      )}
    >
      <img src={avatar.lightSrc} alt="" className="h-full w-full object-contain p-[8%] dark:hidden" draggable={false} />
      <img src={avatar.darkSrc} alt="" className="hidden h-full w-full object-contain p-[8%] dark:block" draggable={false} />
    </span>
  );
}

export function Avatar({ user, size = 40, className }: { user: AuthUser | null; size?: number; className?: string }) {
  if (user) {
    const stock = getStockAvatar(user.avatar, user.login);
    return <StockAvatarTile avatar={stock} size={size} className={cn("rounded-full", className)} />;
  }
  return (
    <span className={cn("art grid shrink-0 place-items-center", className)} style={{ width: size, height: size, ["--h" as string]: 90, ["--rr" as string]: "50%" }}>
      <UserRound style={{ width: "52%", height: "52%" }} strokeWidth={1.8} />
    </span>
  );
}

/* ------------------------------ Мелкие элементы ------------------------------ */
export function Eq({ active, className }: { active: boolean; className?: string }) {
  return (
    <span className={cn("eqbars", !active && "is-paused", className)} aria-hidden>
      <i /><i /><i /><i />
    </span>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <SwitchPrimitive.Root
      checked={checked}
      onCheckedChange={(v) => !disabled && onChange(v)}
      disabled={disabled}
      aria-label={`${label}: ${checked ? "включено" : "выключено"}`}
      className={cn("switch", disabled && "pointer-events-none opacity-45")}
    >
      <SwitchPrimitive.Thumb className="switch-knob" />
    </SwitchPrimitive.Root>
  );
}

export function Chip({ active, onClick, children, className, tint }: { active?: boolean; onClick?: () => void; children: ReactNode; className?: string; tint?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className={cn("chip", tint && "chip-tint", active && "is-on", className)}>
      {children}
    </button>
  );
}

export function Tag({ children, tone, className }: { children: ReactNode; tone?: "tint" | "ok" | "bad"; className?: string }) {
  return <span className={cn("tag", tone && `tag-${tone}`, className)}>{children}</span>;
}

/** Сегментный переключатель с «ползущей» подложкой. */
export function Segmented<T extends string>({
  value, options, onChange, className, ariaLabel,
}: {
  value: T;
  options: { id: T; label: ReactNode; icon?: LucideIcon; title?: string }[];
  onChange: (v: T) => void;
  className?: string;
  ariaLabel?: string;
}) {
  const i = Math.max(0, options.findIndex((o) => o.id === value));
  // Аудит v2 A11Y-08: roving tabindex + стрелки/Home/End, как у радиогруппы
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent) => {
    const last = options.length - 1;
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = i >= last ? 0 : i + 1;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = i <= 0 ? last : i - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    if (next === null) return;
    e.preventDefault();
    onChange(options[next].id);
    btnRefs.current[next]?.focus();
  };
  return (
    <div className={cn("seg", className)} role="group" aria-label={ariaLabel} onKeyDown={onKey} style={{ ["--n" as string]: options.length, ["--i" as string]: i }}>
      <span className="seg-thumb" aria-hidden />
      {options.map((o, idx) => (
        <button
          key={o.id}
          type="button"
          ref={(el) => {
            btnRefs.current[idx] = el;
          }}
          tabIndex={idx === i ? 0 : -1}
          aria-pressed={o.id === value}
          aria-label={o.title}
          title={o.title}
          onClick={() => onChange(o.id)}
          className="seg-btn"
        >
          {o.icon && <o.icon size={15} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  // Аудит v2 A11Y-16: видимый текст метки связан с полем — оборачиваем в <label>
  return (
    <label className={cn("block", className)}>
      <span className="eyebrow mb-1.5 block">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs leading-relaxed text-muted">{hint}</span>}
    </label>
  );
}

export function Select({ value, onChange, children, className, label }: { value: string; onChange: (v: string) => void; children: ReactNode; className?: string; label?: string }) {
  return (
    <span className={cn("relative block", className)}>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="input">
        {children}
      </select>
      <ChevronDown size={16} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-muted" />
    </span>
  );
}

export function SearchInput({ value, onChange, placeholder, className, label, onEnter }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; label?: string; onEnter?: () => void }) {
  return (
    <div className={cn("relative", className)}>
      <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
      <input data-search className="input has-icon pr-10" value={value} placeholder={placeholder} aria-label={label ?? placeholder} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onEnter?.()} />
      {value && (
        <button type="button" onClick={() => onChange("")} aria-label="Очистить" className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink" style={{ animation: "pop-in .25s var(--spring) both" }}>
          <X size={15} />
        </button>
      )}
    </div>
  );
}

export function Slider({ value, min = 0, max = 100, step = 1, onChange, label, className, stage }: { value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void; label: string; className?: string; stage?: boolean }) {
  return (
    <input
      type="range" className={cn("range", stage && "[--rc:var(--st-fg)] [--rb:var(--st-bg)]", className)} min={min} max={max} step={step} value={value} aria-label={label}
      style={{ ["--p" as string]: `${((value - min) / (max - min)) * 100}%` }} onChange={(e) => onChange(Number(e.target.value))}
    />
  );
}

/* ------------------------------ Заголовки страниц ------------------------------ */
export function PageHeader({ eyebrow, title, subtitle, actions }: { eyebrow?: ReactNode; title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  // аудит v2 F-15: eyebrow, дублирующий заголовок («Аккаунт» под «Аккаунт»), не рисуем
  const dupEyebrow = typeof eyebrow === "string" && typeof title === "string" && eyebrow.trim().toLowerCase() === title.trim().toLowerCase();
  return (
    <header className="rise flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pb-1">
      <div className="min-w-0">
        {eyebrow && !dupEyebrow && <div className="eyebrow mb-2">{eyebrow}</div>}
        <h1 className="font-display text-[1.7rem] font-bold leading-[1.05] tracking-[-0.03em] md:text-[2.4rem]">{title}</h1>
        {subtitle && <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted md:text-[0.95rem]">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function SectionTitle({ children, action, eyebrow }: { children: ReactNode; action?: ReactNode; eyebrow?: ReactNode }) {
  return (
    // аудит v2 F-04: на узких экранах заголовок и действия в колонку, кнопки — без переноса
    <div className="mb-3.5 flex flex-col items-start gap-2 sm:flex-row sm:items-end sm:justify-between sm:gap-3">
      <div className="min-w-0">
        {eyebrow && <div className="eyebrow mb-1">{eyebrow}</div>}
        <h2 className="font-display text-[1.1rem] font-bold tracking-[-0.02em] md:text-[1.25rem]">{children}</h2>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 [&_button]:whitespace-nowrap">{action}</div>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, text, children, className }: { icon: ComponentType<{ size?: number; strokeWidth?: number }>; title: string; text?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center rounded-[var(--r-card)] border border-dashed border-line px-6 py-12 text-center", className)}>
      <div className="relative grid h-16 w-16 place-items-center rounded-[22px] bg-tint text-tint-ink">
        <LottiePulse size={88} className="absolute -inset-3" />
        <Icon size={28} strokeWidth={1.7} />
      </div>
      <p className="mt-5 font-display text-lg font-bold tracking-tight">{title}</p>
      {text && <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-muted">{text}</p>}
      {children && <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

/** Группа настроек: подпись + карточка со строками. */
export function SettingGroup({ title, hint, children, className }: { title?: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={className} data-setting={title}>
      {title && <div className="eyebrow mb-2 px-1">{title}</div>}
      <div className="card divide-y divide-line overflow-hidden">{children}</div>
      {hint && <p className="mt-2 px-1 text-xs leading-relaxed text-muted">{hint}</p>}
    </section>
  );
}
export function SettingRow({
  title,
  desc,
  children,
  icon: Icon,
  stack,
  stackMobile,
  id,
}: {
  title: string;
  desc?: ReactNode;
  children?: ReactNode;
  icon?: LucideIcon;
  stack?: boolean;
  stackMobile?: boolean;
  id?: string;
}) {
  return (
    <div
      data-setting={title}
      id={id}
      className={cn(
        "flex min-w-0 px-4 py-3.5 transition-colors",
        stack
          ? "flex-col items-stretch gap-3"
          : stackMobile
            ? "flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            : "items-center justify-between gap-3.5 sm:gap-4"
      )}
    >
      <div className={cn("flex min-w-0 flex-1 gap-3.5", desc ? "items-start" : "items-center")}>
        {Icon && (
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-muted">
            <Icon size={19} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="break-words text-[0.94rem] font-semibold leading-snug">{title}</div>
          {desc && <div className="mt-0.5 break-words text-[0.8rem] leading-relaxed text-muted">{desc}</div>}
        </div>
      </div>
      {children && (
        <div className={cn("max-w-full", stack ? "w-full" : stackMobile ? "w-full sm:w-auto sm:shrink-0" : "shrink-0")}>
          {children}
        </div>
      )}
    </div>
  );
}

/* ------------------------------ Анимации/хуки ------------------------------ */
export function Marquee({ children, className }: { children: ReactNode; className?: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const [d, setD] = useState(0);
  useEffect(() => {
    const o = outer.current, i = inner.current;
    if (!o || !i) return;
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const diff = i.scrollWidth - o.clientWidth;
        const next = diff > 3 ? diff + 8 : 0;
        setD((prev) => (prev === next ? prev : next));
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(o);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [children]);
  return (
    <div ref={outer} className={cn("overflow-hidden", className)}>
      <span ref={inner} className={cn("marquee-inner", d > 0 && "run")} style={{ ["--mq" as string]: `-${d}px` }}>{children}</span>
    </div>
  );
}

export function useCountUp(target: number, ms = 550): number {
  const [v, setV] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const roundedTarget = Math.round(target);
    if (
      roundedTarget === Math.round(from.current) ||
      (typeof document !== "undefined" && document.documentElement.dataset.motion === "off") ||
      (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
    ) {
      from.current = target;
      setV(target);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let lastShown = Math.round(a);
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const e = k === 1 ? 1 : 1 - Math.pow(2, -10 * k);
      const cur = a + (target - a) * e;
      from.current = cur;
      const shown = Math.round(cur);
      if (k === 1 || shown !== lastShown) {
        lastShown = shown;
        setV(k === 1 ? target : shown);
      }
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

export function Disclosure({ title, children }: { title: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="card overflow-hidden">
      <button className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-semibold" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="flex-1">{title}</span>
        <ChevronDown size={18} className={cn("text-muted transition-transform duration-500", open && "rotate-180")} style={{ transitionTimingFunction: "var(--spring)" }} />
      </button>
      <div className="grid transition-[grid-template-rows] duration-500" style={{ gridTemplateRows: open ? "1fr" : "0fr", transitionTimingFunction: "var(--ease)" }}>
        <div className="overflow-hidden"><div className="px-4 pb-4 text-sm leading-relaxed text-muted">{children}</div></div>
      </div>
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}
