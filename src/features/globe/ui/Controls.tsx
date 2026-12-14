import type { ReactNode } from "react";
import { GENRES } from "../data/hubs";
import { GLASS, cx } from "./cx";

/* ───────── Пояс жанров: одна горизонтальная лента стеклянных пилюль ───────── */

export function GenreChips({ genre, onChange }: { genre: number; onChange(g: number): void }) {
  return (
    <div
      role="group"
      aria-label="Музыкальный пояс"
      className="no-scrollbar -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]"
    >
      <Chip active={genre === -1} onClick={() => onChange(-1)}>
        Весь мир
      </Chip>
      {GENRES.map((g, i) => (
        <Chip key={g.key} active={genre === i} onClick={() => onChange(genre === i ? -1 : i)} dot={g.css}>
          {g.short}
        </Chip>
      ))}
      <span className="w-1 shrink-0" aria-hidden />
    </div>
  );
}

export function Chip({
  active,
  onClick,
  children,
  dot,
  title,
  pressed,
  className,
}: {
  active: boolean;
  onClick(): void;
  children: ReactNode;
  dot?: string;
  title?: string;
  pressed?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={pressed ?? active}
      style={
        active && dot
          ? {
              borderColor: `color-mix(in srgb, ${dot} 55%, transparent)`,
              background: `color-mix(in srgb, ${dot} 16%, rgba(8,12,20,0.55))`,
              boxShadow: `0 0 16px -4px ${dot}`,
            }
          : undefined
      }
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1.5 text-[11px] font-semibold backdrop-blur-xl transition-all duration-200 outline-none focus-visible:ring-2 focus-visible:ring-white/70 active:scale-[0.97] sm:gap-2 sm:px-3.5 sm:py-2 sm:text-xs",
        active
          ? "border-[color:var(--tint)] bg-[color-mix(in_srgb,var(--tint)_18%,rgba(8,12,20,0.55))] text-white shadow-[0_0_18px_-6px_var(--tint)]"
          : "border-white/10 bg-[rgba(8,12,20,0.42)] text-white/65 hover:border-white/25 hover:bg-[rgba(8,12,20,0.6)] hover:text-white",
        className,
      )}
    >
      {dot && (
        <span
          aria-hidden
          className="h-2 w-2 shrink-0 rounded-full transition-shadow"
          style={{ background: dot, boxShadow: active ? `0 0 8px ${dot}` : `0 0 6px -1px ${dot}66` }}
        />
      )}
      {children}
    </button>
  );
}

/* ───────── Экспедиции ───────── */

interface ExpeditionProps {
  night: boolean;
  mine: boolean;
  autopilot: boolean;
  autopilotLeft: number;
  hoverTune: boolean;
  canHover: boolean;
  onNight(): void;
  onMine(): void;
  onAutopilot(): void;
  onNext(): void;
  onHoverTune(): void;
}

const fmtLeft = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s % 60)).padStart(2, "0")}`;

export function ExpeditionBar(p: ExpeditionProps) {
  return (
    <div
      role="group"
      aria-label="Экспедиции"
      className="no-scrollbar -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]"
    >
      <Chip active={p.night} onClick={p.onNight} title="Города, где сейчас 23:00–04:00: лучшие ночные эфиры">
        Ночные города
      </Chip>
      <Chip active={p.mine} onClick={p.onMine} dot="#ffc857" title="Подсветить города из вашего каталога и недели прослушивания">
        Мои точки
      </Chip>
      <div className="flex shrink-0 items-center">
        <Chip active={p.autopilot} onClick={p.onAutopilot} className={p.autopilot ? "rounded-r-none border-r-0" : ""} title="Каждые 3–5 минут — новый город мира">
          Кругосветка
          {p.autopilot && <span className="tabular-nums opacity-80">· {fmtLeft(p.autopilotLeft)}</span>}
        </Chip>
        {p.autopilot && (
          <button
            type="button"
            onClick={p.onNext}
            aria-label="Следующий город"
            title="Следующий город (N)"
            className="inline-flex h-[34px] items-center rounded-r-full border border-l-0 border-[color:var(--tint)] bg-[color-mix(in_srgb,var(--tint)_18%,rgba(8,12,20,0.55))] px-3 text-xs font-semibold text-white backdrop-blur-xl transition-colors hover:bg-[color-mix(in_srgb,var(--tint)_32%,rgba(8,12,20,0.55))] outline-none focus-visible:ring-2 focus-visible:ring-white/70 active:scale-[0.97]"
          >
            →
          </button>
        )}
      </div>
      {p.canHover && (
        <Chip active={p.hoverTune} onClick={p.onHoverTune} title="Эфир следует за курсором, как ручка настройки приёмника">
          Скользящая настройка
        </Chip>
      )}
      <span className="w-1 shrink-0" aria-hidden />
    </div>
  );
}

/* ───────── HUD: зум, компас, уровни ───────── */

interface HudProps {
  level: 0 | 1 | 2;
  compass: number;
  fullscreen?: boolean;
  onZoom(f: number): void;
  onLevel(l: 0 | 1 | 2): void;
  onNorth(): void;
  className?: string;
}

const LEVELS: { id: 0 | 1 | 2; label: string }[] = [
  { id: 0, label: "Планета" },
  { id: 1, label: "Регион" },
  { id: 2, label: "Город" },
];

export function Hud({ level, compass, onZoom, onLevel, onNorth, className }: HudProps) {
  const btn =
    "grid h-10 w-10 place-items-center text-white/80 transition-colors hover:bg-white/10 hover:text-white outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70";
  return (
    <div className={cx("flex items-end gap-2", className)}>
      <div className={cx("flex flex-col overflow-hidden rounded-2xl", GLASS)}>
        <button type="button" className={btn} onClick={() => onZoom(1.7)} aria-label="Приблизить" title="Приблизить (+)">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <div className="h-px bg-white/10" />
        <button type="button" className={btn} onClick={() => onZoom(1 / 1.7)} aria-label="Отдалить" title="Отдалить (−)">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
            <path d="M5 12h14" />
          </svg>
        </button>
      </div>

      <button type="button" onClick={onNorth} aria-label="Повернуть севером вверх" title="Север — вверх" className={cx("grid h-10 w-10 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/70", GLASS)}>
        <svg viewBox="0 0 24 24" className="h-6 w-6 transition-transform duration-150" style={{ transform: `rotate(${(-compass * 180) / Math.PI}deg)` }} aria-hidden>
          <path d="M12 3 15.2 12H8.8L12 3Z" fill="var(--tint)" />
          <path d="M12 21 8.8 12h6.4L12 21Z" fill="rgba(255,255,255,0.35)" />
        </svg>
      </button>

      <div role="group" aria-label="Масштаб" className={cx("flex items-center gap-0.5 rounded-full p-1", GLASS)}>
        {LEVELS.map((l) => (
          <button
            key={l.id}
            type="button"
            onClick={() => onLevel(l.id)}
            aria-pressed={level === l.id}
            className={cx(
              "rounded-full px-2.5 py-1.5 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70",
              level === l.id ? "bg-[color-mix(in_srgb,var(--tint)_28%,transparent)] text-white" : "text-white/55 hover:text-white",
            )}
          >
            {l.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ───────── Справка по клавиатуре ───────── */

const KEYS: [string, string][] = [
  ["← ↑ → ↓", "перелёт к ближайшему городу в этом направлении"],
  ["Enter", "включить эфир выбранного города"],
  ["Пробел", "пауза / продолжить"],
  ["+  /  −", "приблизить / отдалить"],
  ["R", "случайная волна города"],
  ["N", "следующий город (кругосветка)"],
  ["/", "поиск города"],
  ["F", "полноэкранный режим"],
  ["Esc", "закрыть карточку / справку"],
];

export function HelpPanel({ onClose }: { onClose(): void }) {
  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-black/40 p-4 backdrop-blur-sm" onClick={onClose} role="dialog" aria-modal="true" aria-label="Управление глобусом">
      <div className={cx("w-full max-w-md rounded-3xl p-5", GLASS)} onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Управление глобусом</h2>
          <button type="button" onClick={onClose} className="rounded-full px-2 py-1 text-white/60 hover:text-white outline-none focus-visible:ring-2 focus-visible:ring-white/70" aria-label="Закрыть">
            ✕
          </button>
        </div>
        <p className="mb-3 text-xs leading-relaxed text-white/55">Тяните шар, чтобы вращать; колесо или щипок — масштаб; двойной клик — приблизить к точке. Наведите курсор на огонёк, чтобы увидеть город.</p>
        <dl className="space-y-1.5">
          {KEYS.map(([k, d]) => (
            <div key={k} className="flex items-start gap-3 text-sm">
              <dt className="w-20 shrink-0">
                <kbd className="rounded-md border border-white/20 bg-white/5 px-1.5 py-0.5 text-[11px] font-medium text-white/85">{k}</kbd>
              </dt>
              <dd className="text-white/65">{d}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
