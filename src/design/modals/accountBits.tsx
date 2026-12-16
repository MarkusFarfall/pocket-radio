import { useState } from "react";
import { Check, Eye, EyeOff, Shuffle } from "lucide-react";
import { cn } from "../../utils/cn";
import { Field, StockAvatarTile } from "../ui/primitives";
import { AVATAR_CATEGORIES, STOCK_AVATARS, getStockAvatar, randomAvatarId, type AvatarCategoryId } from "../../lib/avatars";
export function Pass({ label, value, onChange, placeholder, hint }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; hint?: string }) {
  const [show, setShow] = useState(false);
  return (
    <Field label={label} hint={hint}>
      <div className="relative">
        <input className="input pr-11" type={show ? "text" : "password"} placeholder={placeholder ?? "••••••••"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
        <button type="button" aria-pressed={show} className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-muted hover:bg-surface-2" onClick={() => setShow(!show)} aria-label={show ? "Скрыть пароль" : "Показать пароль"}>
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
    </Field>
  );
}

export const strength = (p: string) => Math.min(4, (p.length >= 8 ? 1 : 0) + (/[A-ZА-Я]/.test(p) ? 1 : 0) + (/\d/.test(p) ? 1 : 0) + (/[^\w]/.test(p) || p.length >= 14 ? 1 : 0));

export function AvatarGridPicker({
  value,
  onChange,
  compact = false,
}: {
  value: string;
  onChange: (id: string) => void;
  compact?: boolean;
}) {
  const [filter, setFilter] = useState<"all" | AvatarCategoryId>("all");
  const current = getStockAvatar(value);
  const items = filter === "all" ? STOCK_AVATARS : STOCK_AVATARS.filter((a) => a.category === filter);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["all", `Все (${STOCK_AVATARS.length})`],
              ...AVATAR_CATEGORIES.map((c) => [c.id, c.label] as const),
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              aria-pressed={filter === id}
              className={cn("chip !h-8 !px-3 !text-xs", filter === id && "is-on")}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-label="Случайный аватар"
          title="Случайный аватар"
          onClick={() => onChange(randomAvatarId(current.id))}
        >
          <Shuffle size={14} /> Случайный
        </button>
      </div>

      <div
        className={cn("grid gap-2", compact ? "grid-cols-5" : "grid-cols-3 sm:grid-cols-5")}
        role="listbox"
        aria-label="Набор пользовательских аватаров"
      >
        {items.map((av) => {
          const selected = av.id === current.id;
          return (
            <button
              key={av.id}
              type="button"
              role="option"
              aria-selected={selected}
              aria-label={`Аватар: ${av.label}`}
              title={av.label}
              onClick={() => onChange(av.id)}
              className={cn(
                "group relative flex flex-col items-center gap-1.5 rounded-2xl border p-2 transition active:scale-95",
                selected
                  ? "border-accent bg-tint-soft ring-1 ring-accent/40"
                  : "border-line bg-surface hover:bg-surface-2"
              )}
            >
              <StockAvatarTile
                avatar={av}
                className={cn("rounded-xl transition group-hover:scale-105", compact ? "h-10 w-10" : "h-12 w-12")}
              />
              <span className="w-full truncate text-center text-[11px] font-semibold leading-tight text-ink/90">
                {av.label}
              </span>
              {selected && (
                <span className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-tint text-tint-ink shadow">
                  <Check size={10} strokeWidth={3} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
