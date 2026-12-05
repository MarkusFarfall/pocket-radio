import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Shuffle } from "lucide-react";
import {
  AVATAR_CATEGORIES,
  STOCK_AVATARS,
  getStockAvatar,
  randomAvatarId,
  type AvatarCategoryId,
  type StockAvatar,
} from "../lib/avatars";
import { cn } from "../utils/cn";

/**
 * Отрисовка прозрачного PNG-аватара строго на белом фоне в светлой теме
 * и на чёрном фоне в тёмной теме (или принудительно тёмном для 3D-портала).
 */
export function StockAvatarTile({
  avatar,
  forceDark = false,
  className,
}: {
  avatar: StockAvatar;
  forceDark?: boolean;
  className?: string;
}) {
  if (forceDark) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "relative flex shrink-0 select-none items-center justify-center overflow-hidden bg-[#111216] ring-1 ring-white/14",
          className
        )}
      >
        <img src={avatar.darkSrc} alt="" className="h-full w-full object-contain p-[7%]" draggable={false} />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex shrink-0 select-none items-center justify-center overflow-hidden bg-white ring-1 ring-black/12 dark:bg-[#111216] dark:ring-white/14",
        className
      )}
    >
      <img src={avatar.lightSrc} alt="" className="h-full w-full object-contain p-[7%] dark:hidden" draggable={false} />
      <img src={avatar.darkSrc} alt="" className="hidden h-full w-full object-contain p-[7%] dark:block" draggable={false} />
    </span>
  );
}

/**
 * Выпадающий селектор стоковых минималистичных PNG-аватаров с категориями и кнопкой рандома.
 */
export function AvatarDropdownPicker({
  value,
  onChange,
  onPulse,
}: {
  value: string;
  onChange: (nextId: string) => void;
  onPulse?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | AvatarCategoryId>("all");
  const rootRef = useRef<HTMLDivElement>(null);

  const current = getStockAvatar(value);
  const currentCat = AVATAR_CATEGORIES.find((c) => c.id === current.category)?.label ?? "";

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const visibleCategories =
    filter === "all" ? AVATAR_CATEGORIES : AVATAR_CATEGORIES.filter((c) => c.id === filter);

  return (
    <div ref={rootRef} className="relative z-30">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={`Выбрать аватар (сейчас: ${current.label})`}
          onClick={() => {
            onPulse?.();
            setOpen((prev) => !prev);
          }}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border px-2.5 py-1.5 text-left transition",
            "border-ink/12 bg-white/90 text-ink shadow-2xs hover:border-ink/28 dark:border-white/12 dark:bg-white/[0.05] dark:text-white dark:hover:border-white/25",
            open && "border-accent ring-2 ring-accent/20 dark:border-accent"
          )}
        >
          <StockAvatarTile avatar={current} className="h-8 w-8 rounded-lg" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-bold leading-tight">{current.label}</span>
            <span className="block truncate text-[10.5px] text-muted">{currentCat}</span>
          </span>
          <ChevronDown
            size={15}
            className={cn("shrink-0 text-muted transition-transform duration-200", open && "rotate-180 text-accent")}
          />
        </button>

        <button
          type="button"
          onClick={() => {
            onPulse?.();
            onChange(randomAvatarId(current.id));
          }}
          title="Случайный аватар"
          aria-label="Случайный аватар"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-ink/12 bg-white/90 text-ink shadow-2xs transition hover:border-accent/50 hover:text-accent active:scale-95 dark:border-white/12 dark:bg-white/[0.05] dark:text-white"
        >
          <Shuffle size={15} />
        </button>
      </div>

      {open && (
        <div
          role="listbox"
          aria-label="Набор минималистичных аватаров"
          className="anim-pop absolute -left-2 -right-2 top-full z-50 mt-2 overflow-hidden rounded-2xl border border-ink/14 bg-surface p-3 shadow-2xl dark:border-white/14 dark:bg-[#181920]"
        >
          {/* Фильтр по категориям */}
          <div className="mb-2.5 flex flex-wrap gap-1">
            {(
              [
                ["all", "Все (15)"],
                ...AVATAR_CATEGORIES.map((c) => [c.id, c.label] as const),
              ] as const
            ).map(([id, label]) => {
              const active = filter === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilter(id)}
                  className={cn(
                    "rounded-lg px-2.5 py-1 text-[11px] font-semibold transition",
                    active
                      ? "bg-accent text-white shadow-xs"
                      : "bg-surface-2 text-muted hover:text-ink"
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* Сетка иконок по категориям */}
          <div className="max-h-60 space-y-3 overflow-y-auto pr-0.5">
            {visibleCategories.map((cat) => {
              const items = STOCK_AVATARS.filter((a) => a.category === cat.id);
              return (
                <div key={cat.id}>
                  {filter === "all" && (
                    <div className="mb-1.5 font-mono text-[10px] font-semibold tracking-[0.12em] text-muted uppercase">
                      {cat.label}
                    </div>
                  )}
                  <div className="grid grid-cols-5 gap-1.5">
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
                          onClick={() => {
                            onPulse?.();
                            onChange(av.id);
                            setOpen(false);
                          }}
                          className={cn(
                            "group relative flex flex-col items-center gap-1 rounded-xl border p-1.5 transition hover:border-accent/55",
                            selected
                              ? "border-accent bg-accent/8 ring-1 ring-accent/40"
                              : "border-ink/10 bg-surface-2/55 hover:bg-surface-2 dark:border-white/10"
                          )}
                        >
                          <StockAvatarTile avatar={av} className="h-10 w-10 rounded-xl transition group-hover:scale-105" />
                          <span className="w-full truncate text-center text-[10px] font-medium text-ink/85">
                            {av.label}
                          </span>
                          {selected && (
                            <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-white shadow">
                              <Check size={10} strokeWidth={3} />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
