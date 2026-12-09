import { useEffect, useId, useMemo, useState } from "react";
import type { RefObject } from "react";
import type { Hub } from "../types";
import type { HubIndex } from "../data/hubs";
import { countryName, flagEmoji, plural } from "../data/time";
import { GLASS, cx } from "./cx";

interface Props {
  index: HubIndex | null;
  onSelect(hub: Hub): void;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Начальный запрос (например, из поиска станций хоста). */
  initialQuery?: string;
}

/** Поиск города с автодополнением. ARIA combobox: ↑/↓ — выбор, Enter — перелёт, Esc — очистка. */
export function SearchBox({ index, onSelect, inputRef, initialQuery }: Props) {
  const [q, setQ] = useState(initialQuery ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const results = useMemo(() => (index && q.trim() ? index.search(q, 7) : []), [index, q]);

  useEffect(() => setActive(0), [q]);

  const choose = (h: Hub) => {
    onSelect(h);
    setQ("");
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div className="relative w-full">
      <div className={cx("flex items-center gap-2 rounded-2xl px-3.5 py-2.5 transition-colors focus-within:border-[color:var(--tint)]", GLASS)}>
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-white/55" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          ref={inputRef}
          value={q}
          disabled={!index}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(a + 1, results.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter" && results[active]) {
              e.preventDefault();
              choose(results[active]);
            } else if (e.key === "Escape") {
              e.stopPropagation();
              if (q) setQ("");
              else inputRef.current?.blur();
            }
          }}
          role="combobox"
          aria-expanded={open && results.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={results[active] ? `${listId}-${results[active].id}` : undefined}
          aria-label="Поиск города"
          placeholder={index ? "Город или страна — Токио, Рейкьявик, Кения…" : "Загружаем города мира…"}
          className="w-full min-w-0 bg-transparent text-sm text-white outline-none placeholder:text-white/40"
          autoComplete="off"
          spellCheck={false}
        />
        <kbd className="hidden rounded-md border border-white/15 px-1.5 py-0.5 text-[10px] font-medium text-white/45 sm:block">/</kbd>
      </div>

      {open && results.length > 0 && (
        <ul id={listId} role="listbox" className={cx("absolute left-0 right-0 top-full z-30 mt-2 max-h-80 overflow-auto rounded-2xl p-1.5", GLASS)}>
          {results.map((h, i) => (
            <li
              key={h.id}
              id={`${listId}-${h.id}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(h);
              }}
              onMouseEnter={() => setActive(i)}
              className={cx("flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm", i === active ? "bg-white/10" : "")}
            >
              <span className="text-lg leading-none" aria-hidden>
                {flagEmoji(h.cc)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-white">{h.name}</span>
                <span className="block truncate text-xs text-white/50">{countryName(h.cc)}</span>
              </span>
              <span className="shrink-0 text-xs tabular-nums text-white/45">
                {h.count} {plural(h.count, "станция", "станции", "станций")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
