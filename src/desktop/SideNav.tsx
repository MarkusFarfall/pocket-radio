import { useMemo, useState, type ReactNode } from "react";
import { ArrowRight, Heart, PanelLeftClose, PanelLeftOpen, Plus, User } from "lucide-react";
import { usePlayer } from "../lib/player";
import { Cover } from "../components/ui";
import type { Station } from "../lib/types";
import type { Tab } from "../views/shared";
import { NAV } from "../lib/nav";
import { Logo } from "../components/Logo";
import { AccountCard } from "../components/AccountUI";
import { AccountMenu } from "../components/AccountMenu";
import { cn } from "../utils/cn";

/**
 * Варианты левого сайдбара «Студии» (выбор дизайна).
 * ВРЕМЕННО: вариант переключается через ?sbv=N в адресе или localStorage «pr.sidebar».
 * После выбора пользователем остальные варианты удаляются, остаётся один.
 */
export type SideNavVariant = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27;

const VARIANTS: SideNavVariant[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27];

export function pickSidebarVariant(): SideNavVariant {
  const fromUrl = Number(new URLSearchParams(window.location.search).get("sbv"));
  const fromStore = Number(localStorage.getItem("pr.sidebar"));
  for (const v of [fromUrl, fromStore]) {
    if (VARIANTS.includes(v as SideNavVariant)) return v as SideNavVariant;
  }
  return 21;
}

interface SideNavProps {
  variant: SideNavVariant;
  tab: Tab;
  onTab: (t: Tab) => void;
  stations: Station[];
  online: boolean;
  onAdd: () => void;
  openAccount: () => void;
  /** Библиотека «Избранное / Недавние» (гостит из Studio; рельсовые варианты её скрывают). */
  library?: ReactNode;
  /** Проиграть станцию (для горизонтальных вариантов с чипами станций). */
  onPlay?: (s: Station, queue: string[]) => void;
}

function NetDot({ online }: { online: boolean }) {
  return (
    <span className={cn("sb-net", online ? "sb-net--ok" : "sb-net--bad")}>
      <i />
      {online ? "СЕТЬ · ОК" : "СЕТЬ · НЕТ"}
    </span>
  );
}

/* ------------------------------- V1 · Приборный отсек ------------------------------- */
function SideNavInstrument({ tab, onTab, online, onAdd, openAccount, library }: SideNavProps) {
  return (
    <aside className="sb sb-v1 flex w-[17rem] shrink-0 flex-col gap-3 xl:w-72">
      <section className="sb-panel p-3">
        <div className="flex items-center gap-2.5 px-1.5 pb-1 pt-1">
          <Logo size={32} />
          <div className="min-w-0 flex-1 font-display text-[17px] font-bold tracking-tight">Pocket Radio</div>
          <NetDot online={online} />
        </div>

        <div className="sb-kicker mt-3 px-1">Навигация · {String(NAV.length).padStart(2, "0")}</div>
        <nav className="sb-list mt-1" aria-label="Разделы">
          {NAV.map((n, i) => {
            const on = tab === n.id;
            return (
              <button
                key={n.id}
                onClick={() => onTab(n.id)}
                aria-current={on ? "page" : undefined}
                className={cn("sb-item", on && "sb-item--on")}
              >
                <span className="sb-idx">{String(i + 1).padStart(2, "0")}</span>
                <n.icon size={17} />
                <span className="sb-label">{n.label}</span>
                {on && <ArrowRight size={13} className="sb-go" />}
              </button>
            );
          })}
        </nav>

        <button onClick={onAdd} className="sb-add">
          <Plus size={15} /> Добавить поток
        </button>
      </section>

      <div className="sb-kicker px-2">Библиотека</div>
      {library}

      <AccountCard onOpenAccount={openAccount} onSettings={() => onTab("settings")} />
    </aside>
  );
}

/* ----------------------------- V2 · Журнальный указатель ----------------------------- */
function SideNavIndex({ tab, onTab, stations, online, onAdd, openAccount }: SideNavProps) {
  const favs = useMemo(() => stations.filter((s) => s.favorite).slice(0, 4), [stations]);
  const recent = useMemo(
    () => stations.filter((s) => s.lastPlayedAt).sort((a, b) => b.lastPlayedAt! - a.lastPlayedAt!).slice(0, 4),
    [stations]
  );

  return (
    <aside className="sb sb-v2 flex w-[17rem] shrink-0 flex-col border-r border-line px-6 pb-5 pt-6 xl:w-72">
      <div className="font-display text-[21px] font-bold leading-none tracking-tight">Pocket Radio</div>
      <div className="sb-kicker mt-1.5">Разделы · {String(NAV.length).padStart(2, "0")}</div>

      <nav className="mt-2" aria-label="Разделы">
        {NAV.map((n, i) => {
          const on = tab === n.id;
          return (
            <button
              key={n.id}
              onClick={() => onTab(n.id)}
              aria-current={on ? "page" : undefined}
              className={cn("sb-v2-row", on && "sb-v2-row--on")}
            >
              <span className="sb-v2-num">{String(i + 1).padStart(2, "0")}</span>
              <span className="sb-v2-label">{n.label}</span>
              <ArrowRight size={14} className="sb-v2-arrow" />
            </button>
          );
        })}
      </nav>

      <button onClick={onAdd} className="sb-v2-add">
        <Plus size={14} /> Добавить поток
      </button>

      <div className="sb-kicker mt-5">Библиотека</div>
      <div className="mt-2 space-y-3">
        {[
          ["Избранное", favs] as const,
          ["Недавние", recent] as const,
        ].map(([label, list]) => (
          <div key={label}>
            <div className="flex items-baseline justify-between">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">{label}</span>
              <span className="sb-v2-count">{String(list.length).padStart(2, "0")}</span>
            </div>
            <div className="mt-1">
              {list.map((s) => (
                <div key={s.id} className="sb-v2-station">
                  <span className="truncate">{s.name}</span>
                  <i />
                </div>
              ))}
              {!list.length && <div className="sb-v2-station sb-v2-station--empty">пока пусто</div>}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-auto border-t border-line pt-3">
        <NetDot online={online} />
        <button onClick={openAccount} className="sb-v2-account">
          Аккаунт и настройки <ArrowRight size={13} />
        </button>
      </div>
    </aside>
  );
}

/* ------------------------------ V3 · Иконочный рельс ------------------------------ */
function SideNavRail({ tab, onTab, onAdd, openAccount }: Omit<SideNavProps, "online" | "stations"> & { online?: boolean; stations?: Station[] }) {
  return (
    <aside className="sb sb-v3 flex w-[5.5rem] shrink-0 flex-col items-center py-4">
      <Logo size={40} />
      <nav className="mt-5 flex flex-col items-center gap-1.5" aria-label="Разделы">
        {NAV.map((n) => {
          const on = tab === n.id;
          return (
            <button
              key={n.id}
              onClick={() => onTab(n.id)}
              aria-label={n.label}
              aria-current={on ? "page" : undefined}
              className={cn("sb-rail-btn group", on && "sb-rail-btn--on")}
            >
              <n.icon size={21} />
              <span className="sb-rail-tip">{n.label}</span>
            </button>
          );
        })}
      </nav>
      <button onClick={onAdd} className="sb-rail-add" aria-label="Добавить станцию" title="Добавить станцию">
        <Plus size={20} />
      </button>
      <div className="mt-auto">
        <AccountMenu placement="side" onOpenAccount={openAccount} onSettings={() => onTab("settings")} />
      </div>
    </aside>
  );
}

/* ----------------------------- V4 · Сегментный пульт ----------------------------- */
function SideNavSegmented({ tab, onTab, online, onAdd, openAccount, library }: SideNavProps) {
  const idx = Math.max(0, NAV.findIndex((n) => n.id === tab));
  return (
    <aside className="sb sb-v4 flex w-[17rem] shrink-0 flex-col gap-3 xl:w-72">
      <section className="sb-panel p-3">
        <div className="flex items-center gap-2.5 px-1.5 pb-3 pt-1">
          <Logo size={32} />
          <div className="min-w-0 flex-1 font-display text-[17px] font-bold tracking-tight">Pocket Radio</div>
          <NetDot online={online} />
        </div>

        <nav className="sb-seg" aria-label="Разделы">
          <span className="sb-seg-thumb" style={{ transform: `translate3d(0, ${idx * 2.75}rem, 0)` }} aria-hidden="true" />
          {NAV.map((n, i) => {
            const on = tab === n.id;
            return (
              <button
                key={n.id}
                onClick={() => onTab(n.id)}
                aria-current={on ? "page" : undefined}
                className={cn("sb-seg-item", on && "sb-seg-item--on")}
              >
                <n.icon size={18} className={on ? "text-accent" : ""} />
                <span className="sb-label">{n.label}</span>
                <span className="sb-seg-num">{i + 1}</span>
              </button>
            );
          })}
        </nav>

        <button onClick={onAdd} className="sb-add">
          <Plus size={15} /> Добавить поток
        </button>
      </section>

      {library}
      <AccountCard onOpenAccount={openAccount} onSettings={() => onTab("settings")} />
    </aside>
  );
}

/* -------------------------- V5 · Гибрид со сворачиванием -------------------------- */
function SideNavCollapsible(props: SideNavProps) {
  const { tab, onTab, onAdd, openAccount, library } = props;
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("pr.sidebarCollapsed") === "1");

  const toggle = () => {
    setCollapsed((c) => {
      localStorage.setItem("pr.sidebarCollapsed", c ? "0" : "1");
      return !c;
    });
  };

  if (collapsed) {
    return (
      <aside className="sb sb-v5 sb-v5--min flex w-[4.75rem] shrink-0 flex-col items-center py-4">
        <button onClick={toggle} className="sb-rail-btn sb-v5-toggle" aria-label="Развернуть панель" title="Развернуть панель">
          <PanelLeftOpen size={19} />
          <span className="sb-rail-tip">Развернуть</span>
        </button>
        <Logo size={38} />
        <nav className="mt-4 flex flex-col items-center gap-1.5" aria-label="Разделы">
          {NAV.map((n) => {
            const on = tab === n.id;
            return (
              <button
                key={n.id}
                onClick={() => onTab(n.id)}
                aria-label={n.label}
                aria-current={on ? "page" : undefined}
                className={cn("sb-rail-btn group", on && "sb-rail-btn--on")}
              >
                <n.icon size={20} />
                <span className="sb-rail-tip">{n.label}</span>
              </button>
            );
          })}
        </nav>
        <button onClick={onAdd} className="sb-rail-add" aria-label="Добавить станцию" title="Добавить станцию">
          <Plus size={19} />
        </button>
        <div className="mt-auto">
          <AccountMenu placement="side" onOpenAccount={openAccount} onSettings={() => onTab("settings")} />
        </div>
      </aside>
    );
  }

  return (
    <aside className="sb sb-v5 flex w-[17rem] shrink-0 flex-col gap-3 xl:w-72">
      <section className="sb-panel p-3">
        <div className="flex items-center gap-2.5 px-1.5 pb-1 pt-1">
          <Logo size={32} />
          <div className="min-w-0 flex-1 font-display text-[17px] font-bold tracking-tight">Pocket Radio</div>
          <button
            onClick={toggle}
            className="sb-collapse"
            aria-label="Свернуть панель"
            title="Свернуть панель"
          >
            <PanelLeftClose size={16} />
          </button>
        </div>

        <div className="sb-kicker mt-3 px-1">Навигация · {String(NAV.length).padStart(2, "0")}</div>
        <nav className="sb-list mt-1" aria-label="Разделы">
          {NAV.map((n, i) => {
            const on = tab === n.id;
            return (
              <button
                key={n.id}
                onClick={() => onTab(n.id)}
                aria-current={on ? "page" : undefined}
                className={cn("sb-item", on && "sb-item--on")}
              >
                <span className="sb-idx">{String(i + 1).padStart(2, "0")}</span>
                <n.icon size={17} />
                <span className="sb-label">{n.label}</span>
                {on && <ArrowRight size={13} className="sb-go" />}
              </button>
            );
          })}
        </nav>

        <button onClick={onAdd} className="sb-add">
          <Plus size={15} /> Добавить поток
        </button>
      </section>

      <div className="sb-kicker flex items-center gap-1.5 px-2">
        <Heart size={11} className="text-accent" /> Библиотека
      </div>
      {library}

      <AccountCard onOpenAccount={openAccount} onSettings={() => onTab("settings")} />
    </aside>
  );
}

/* ---------------------------- V6 · Кассетная полка ---------------------------- */
function SideNavShelf({ tab, onTab, online, onAdd, openAccount, library }: SideNavProps) {
  return (
    <aside className="sb sb-v6 flex w-[17rem] shrink-0 flex-col gap-3 xl:w-72">
      <div className="flex items-center gap-2.5 px-1 pt-1">
        <Logo size={32} />
        <div className="min-w-0 flex-1 font-display text-[17px] font-bold tracking-tight">Pocket Radio</div>
        <NetDot online={online} />
      </div>

      <nav className="sb-v6-shelf" aria-label="Разделы">
        {NAV.map((n, i) => {
          const on = tab === n.id;
          return (
            <button
              key={n.id}
              onClick={() => onTab(n.id)}
              aria-current={on ? "page" : undefined}
              className={cn("sb-v6-card", on && "sb-v6-card--on")}
              style={{ marginLeft: `${(i % 3) * 10}px` }}
            >
              <span className="sb-v6-hub" aria-hidden="true">
                <i />
              </span>
              <n.icon size={17} />
              <span className="sb-v6-name">{n.label}</span>
              <span className="sb-v6-no">{String(i + 1).padStart(2, "0")}</span>
            </button>
          );
        })}
      </nav>

      <button onClick={onAdd} className="sb-add">
        <Plus size={15} /> Добавить поток
      </button>

      <div className="sb-kicker flex items-center gap-1.5 px-1">
        <Heart size={11} className="text-accent" /> Библиотека
      </div>
      {library}

      <AccountCard onOpenAccount={openAccount} onSettings={() => onTab("settings")} />
    </aside>
  );
}

/* ------------------------------ V7 · Терминал ------------------------------ */
function SideNavTerminal({ tab, onTab, stations, online, onAdd, openAccount }: SideNavProps) {
  return (
    <aside className="sb sb-v7 flex w-[17rem] shrink-0 flex-col p-4 xl:w-72">
      <div className="sb-v7-head">
        <span>PR-OS · МЕНЮ</span>
        <span className="home-cursor-blink" aria-hidden="true" />
      </div>

      <nav className="mt-3 flex flex-col" aria-label="Разделы">
        {NAV.map((n, i) => {
          const on = tab === n.id;
          return (
            <button
              key={n.id}
              onClick={() => onTab(n.id)}
              aria-current={on ? "page" : undefined}
              className={cn("sb-v7-row", on && "sb-v7-row--on")}
            >
              <span className="sb-v7-prompt">{on ? ">" : "·"}</span>
              <span className="sb-v7-idx">{String(i + 1).padStart(2, "0")}</span>
              <span className="sb-v7-name">{n.label}</span>
              {on && <span className="sb-v7-cursor" aria-hidden="true" />}
            </button>
          );
        })}
      </nav>

      <button onClick={onAdd} className="sb-v7-row sb-v7-add mt-2">
        <span className="sb-v7-prompt">+</span>
        <span className="sb-v7-idx">--</span>
        <span className="sb-v7-name">Добавить поток</span>
      </button>

      <div className="sb-v7-foot">
        <span>NET:{online ? "OK" : "--"}</span>
        <span>{String(stations.length).padStart(2, "0")} STATIONS</span>
      </div>

      <button onClick={openAccount} className="sb-v7-row sb-v7-account">
        <span className="sb-v7-prompt">·</span>
        <span className="sb-v7-idx">--</span>
        <span className="sb-v7-name">Аккаунт</span>
      </button>
    </aside>
  );
}

/* ------------------------------ V8 · Ступени ------------------------------ */
function SideNavStairs({ tab, onTab, online, onAdd, openAccount, library }: SideNavProps) {
  return (
    <aside className="sb sb-v8 flex w-[17rem] shrink-0 flex-col gap-3 xl:w-72">
      <section className="sb-panel p-4">
        <div className="flex items-center gap-2.5 px-1 pb-1 pt-1">
          <Logo size={32} />
          <div className="min-w-0 flex-1 font-display text-[17px] font-bold tracking-tight">Pocket Radio</div>
        </div>

        <nav className="sb-v8-stairs mt-2" aria-label="Разделы">
          {NAV.map((n, i) => {
            const on = tab === n.id;
            return (
              <button
                key={n.id}
                onClick={() => onTab(n.id)}
                aria-current={on ? "page" : undefined}
                className={cn("sb-v8-step", on && "sb-v8-step--on")}
                style={{ marginLeft: `${i * 1.4}rem` }}
              >
                <span className="sb-v8-dot" aria-hidden="true" />
                <n.icon size={16} />
                <span className="sb-v8-name">{n.label}</span>
              </button>
            );
          })}
        </nav>

        <button onClick={onAdd} className="sb-add">
          <Plus size={15} /> Добавить поток
        </button>
      </section>

      <div className="flex items-center justify-between px-1">
        <span className="sb-kicker">Библиотека</span>
        <NetDot online={online} />
      </div>
      {library}

      <AccountCard onOpenAccount={openAccount} onSettings={() => onTab("settings")} />
    </aside>
  );
}

/* ---------------------------- V9 · Кнопочная матрица ---------------------------- */
function SideNavMatrix({ tab, onTab, online, onAdd, openAccount, library }: SideNavProps) {
  return (
    <aside className="sb sb-v9 flex w-[17rem] shrink-0 flex-col gap-3 xl:w-72">
      <section className="sb-panel p-3">
        <div className="flex items-center gap-2.5 px-1.5 pb-2 pt-1">
          <Logo size={32} />
          <div className="min-w-0 flex-1 font-display text-[17px] font-bold tracking-tight">Pocket Radio</div>
          <NetDot online={online} />
        </div>

        <nav className="sb-v9-grid" aria-label="Разделы">
          {NAV.map((n, i) => {
            const on = tab === n.id;
            return (
              <button
                key={n.id}
                onClick={() => onTab(n.id)}
                aria-current={on ? "page" : undefined}
                className={cn("sb-v9-key", on && "sb-v9-key--on")}
              >
                <n.icon size={20} />
                <span className="sb-v9-name">{n.label}</span>
                <span className="sb-v9-no">{i + 1}</span>
              </button>
            );
          })}
        </nav>

        <button onClick={onAdd} className="sb-v9-key sb-v9-key--wide mt-2.5">
          <Plus size={18} />
          <span className="sb-v9-name">Добавить поток</span>
        </button>
      </section>

      <div className="sb-kicker px-1">Библиотека</div>
      {library}

      <AccountCard onOpenAccount={openAccount} onSettings={() => onTab("settings")} />
    </aside>
  );
}

/* ---------------------------- V10 · Эфир-центр ---------------------------- */
function SideNavNowFirst({ tab, onTab, stations, online, onAdd, openAccount }: SideNavProps) {
  const p = usePlayer();
  const playing = p.status === "playing" || p.status === "buffering" || p.status === "loading";
  const favs = useMemo(() => stations.filter((s) => s.favorite).slice(0, 3), [stations]);

  return (
    <aside className="sb sb-v10 flex w-[17rem] shrink-0 flex-col p-3 xl:w-72">
      <div className="flex items-center gap-2.5 px-1 pb-3 pt-1">
        <Logo size={32} />
        <div className="min-w-0 flex-1 font-display text-[17px] font-bold tracking-tight">Pocket Radio</div>
        <NetDot online={online} />
      </div>

      {/* Большой блок «Сейчас» в верхней части */}
      <section className="sb-v10-now p-3">
        {p.station ? (
          <>
            <div className="flex items-center gap-3">
              <Cover s={p.station} size={46} className="rounded-[0.7rem] shadow-xs" spin={playing} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-bold leading-tight text-ink">{p.station.name}</div>
                <div className="mt-0.5 font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] text-muted">
                  {playing ? "В ЭФИРЕ" : "ПАУЗА"}
                </div>
              </div>
              <span className={cn("sb-v10-bars", !playing && "sb-v10-bars--idle")} aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </div>
          </>
        ) : (
          <div className="sb-v10-idle">Тишина · выберите поток</div>
        )}
      </section>

      <nav className="mt-3 space-y-0.5" aria-label="Разделы">
        {NAV.map((n) => {
          const on = tab === n.id;
          return (
            <button
              key={n.id}
              onClick={() => onTab(n.id)}
              aria-current={on ? "page" : undefined}
              className={cn("sb-v10-row", on && "sb-v10-row--on")}
            >
              <span className="sb-v10-dot" aria-hidden="true" />
              <n.icon size={16} />
              <span className="sb-v10-name">{n.label}</span>
            </button>
          );
        })}
      </nav>

      <button onClick={onAdd} className="sb-add mt-3">
        <Plus size={15} /> Добавить поток
      </button>

      {!!favs.length && (
        <div className="mt-4">
          <div className="sb-kicker px-1">Избранное</div>
          {favs.map((s) => (
            <div key={s.id} className="sb-v10-mini">
              <Cover s={s} size={26} className="rounded-md" />
              <span className="truncate text-xs font-semibold text-muted">{s.name}</span>
            </div>
          ))}
        </div>
      )}

      <div className="mt-auto">
        <AccountCard onOpenAccount={openAccount} onSettings={() => onTab("settings")} />
      </div>
    </aside>
  );
}

/* Быстрый список станций: избранное, иначе — первые из каталога. */
function quickStations(stations: Station[]): Station[] {
  const favs = stations.filter((s) => s.favorite);
  return (favs.length ? favs : stations).slice(0, 12);
}

/* ------------------------- V11 · Верхняя лента ------------------------- */
function SideNavRibbon({ tab, onTab, stations, online, onAdd, openAccount, onPlay }: SideNavProps) {
  const [mode, setMode] = useState<"fav" | "recent">("fav");
  const favs = useMemo(() => stations.filter((s) => s.favorite), [stations]);
  const recent = useMemo(() => stations.filter((s) => s.lastPlayedAt).sort((a, b) => b.lastPlayedAt! - a.lastPlayedAt!), [stations]);
  const chosen = mode === "fav" ? favs : recent;
  const list = (chosen.length ? chosen : stations).slice(0, 12);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v11 flex w-full shrink-0 flex-col gap-2.5">
      <div className="sb-v11-bar">
        <Logo size={30} />
        <nav className="sb-v11-tabs" aria-label="Разделы">
          {NAV.map((n) => {
            const on = tab === n.id;
            return (
              <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v11-tab", on && "sb-v11-tab--on")}>
                <n.icon size={15} />
                <span>{n.label}</span>
                {on && <span className="sb-v11-lamp" aria-hidden="true" />}
              </button>
            );
          })}
        </nav>
        <button onClick={onAdd} className="sb-v11-add">
          <Plus size={15} /> Добавить поток
        </button>
        <span className={cn("sb-v11-net", !online && "sb-v11-net--off")}>{online ? "СЕТЬ · OK" : "СЕТЬ · --"}</span>
        <button onClick={openAccount} className="sb-v11-me" aria-label="Аккаунт" title="Аккаунт">
          <User size={17} />
        </button>
      </div>

      <div className="sb-v11-strip">
        <span className="sb-v11-strip-label">{chosen.length ? (mode === "fav" ? "Избранное" : "Недавние") : "Быстрый доступ"}</span>
        <div className="sb-v11-switch" role="group" aria-label="Режим списка">
          <button onClick={() => setMode("fav")} aria-pressed={mode === "fav"} className={cn(mode === "fav" && "on")}>Избр.</button>
          <button onClick={() => setMode("recent")} aria-pressed={mode === "recent"} className={cn(mode === "recent" && "on")}>Нед.</button>
        </div>
        <div className="sb-v11-chips">
          {list.map((s) => (
            <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v11-chip">
              <Cover s={s} size={24} className="rounded-full" />
              <span className="sb-v11-chip-name">{s.name}</span>
            </button>
          ))}
          {!list.length && <span className="sb-v11-empty">Пусто — сердечко у станции добавит её сюда</span>}
        </div>
      </div>
    </aside>
  );
}

/* ------------------------- V12 · Плавающий док ------------------------- */
function SideNavDock({ tab, onTab, stations, online, onAdd, openAccount, onPlay }: SideNavProps) {
  const p = usePlayer();
  const playing = p.status === "playing" || p.status === "buffering" || p.status === "loading";
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v12 flex shrink-0 flex-col items-center justify-center gap-3 self-center">
      <nav className="sb-v12-capsule" aria-label="Разделы">
        {NAV.map((n) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v12-btn", on && "sb-v12-btn--on")}>
              <n.icon size={18} />
              <span className="sb-v12-tip">{n.label}</span>
            </button>
          );
        })}
        <span className="sb-v12-sep" aria-hidden="true" />
        <button onClick={onAdd} className="sb-v12-btn sb-v12-btn--accent" aria-label="Добавить поток">
          <Plus size={18} />
          <span className="sb-v12-tip">Добавить поток</span>
        </button>
        <button onClick={openAccount} className="sb-v12-btn" aria-label="Аккаунт">
          <User size={18} />
          <span className="sb-v12-tip">Аккаунт</span>
        </button>
        {!online && <span className="sb-v12-offline" aria-label="Нет сети" />}
      </nav>

      <nav className="sb-v12-capsule sb-v12-stations" aria-label="Быстрый доступ">
        {list.map((s) => (
          <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v12-st">
            <Cover s={s} size={34} className="rounded-full" spin={playing && p.station?.id === s.id} />
            <span className="sb-v12-tip">{s.name}</span>
          </button>
        ))}
      </nav>
    </aside>
  );
}

/* ------------------------- V13 · Цветной модульный ------------------------- */
const TONES = ["a", "b", "c", "d", "e", "f"] as const;

function SideNavMosaic({ tab, onTab, stations, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v13 flex w-[16.5rem] shrink-0 flex-col gap-3 p-1 xl:w-72">
      <div className="flex items-center gap-2.5 px-2 pt-1">
        <Logo size={32} />
        <div className="min-w-0 flex-1 font-display text-[17px] font-bold tracking-tight">Pocket Radio</div>
      </div>

      <nav className="sb-v13-grid" aria-label="Разделы">
        {NAV.map((n, i) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} data-tone={TONES[i % TONES.length]} className={cn("sb-v13-tile", on && "sb-v13-tile--on")}>
              <n.icon size={21} />
              <span className="sb-v13-name">{n.label}</span>
              <span className="sb-v13-no">{String(i + 1).padStart(2, "0")}</span>
            </button>
          );
        })}
        <button onClick={onAdd} data-tone="a" className="sb-v13-tile sb-v13-tile--add col-span-2">
          <Plus size={19} />
          <span className="sb-v13-name">Добавить поток</span>
        </button>
      </nav>

      <div className="sb-v13-lib">
        <span className="sb-v13-lib-label">Быстрый доступ</span>
        <div className="sb-v13-chips">
          {list.map((s, i) => (
            <button key={s.id} onClick={() => onPlay?.(s, ids)} data-tone={TONES[i % TONES.length]} className="sb-v13-chip">
              <i aria-hidden="true" />
              <span className="min-w-0 truncate">{s.name}</span>
            </button>
          ))}
          {!list.length && <span className="sb-v13-empty">Пока пусто</span>}
        </div>
      </div>

      <button onClick={openAccount} className="sb-v13-sign">
        <span className="sb-v13-sign-name">Гость</span>
        <span className="sb-v13-sign-cta">Войти →</span>
      </button>
    </aside>
  );
}

/* ------------------------- V14 · Нижний пульт ------------------------- */
function SideNavConsole({ tab, onTab, stations, online, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v14 flex w-full shrink-0 flex-col gap-2">
      <div className="sb-v14-strip">
        <span className="sb-v14-strip-label">Быстрый доступ</span>
        <div className="sb-v14-chips">
          {list.map((s) => (
            <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v14-chip">
              <Cover s={s} size={22} className="rounded-md" />
              <span className="sb-v14-chip-name">{s.name}</span>
            </button>
          ))}
          {!list.length && <span className="sb-v14-empty">Пусто — избранное появится здесь</span>}
        </div>
      </div>

      <div className="sb-v14-bar">
        <nav className="sb-v14-segments" aria-label="Разделы">
          {NAV.map((n) => {
            const on = tab === n.id;
            return (
              <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v14-seg", on && "sb-v14-seg--on")}>
                <n.icon size={15} />
                <span>{n.label}</span>
              </button>
            );
          })}
        </nav>
        <span className="sb-v14-sep" aria-hidden="true" />
        <button onClick={onAdd} className="sb-v14-seg sb-v14-seg--add">
          <Plus size={15} />
          <span>Добавить поток</span>
        </button>
        <span className="sb-v14-net">{online ? "СЕТЬ OK" : "СЕТЬ --"} · {String(stations.length).padStart(2, "0")} ВОЛН</span>
        <button onClick={openAccount} className="sb-v14-me" aria-label="Аккаунт">
          <User size={16} />
          <span>Аккаунт</span>
        </button>
      </div>
    </aside>
  );
}

/* ------------------------- V15 · Корешки справа ------------------------- */
function SideNavSpinesRight({ tab, onTab, stations, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v15 flex w-[16rem] shrink-0 flex-col gap-2.5 py-1 xl:w-[17.5rem]">
      <div className="sb-v15-head">
        <span className="sb-v15-head-name">Pocket Radio</span>
        <span className="sb-v15-head-sub">разделы</span>
      </div>

      <nav className="sb-v15-tabs" aria-label="Разделы">
        {NAV.map((n, i) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v15-tab", on && "sb-v15-tab--on")} style={{ width: i % 2 ? "88%" : "100%" }}>
              <n.icon size={16} />
              <span className="sb-v15-name">{n.label}</span>
              <span className="sb-v15-notch" aria-hidden="true" />
            </button>
          );
        })}
        <button onClick={onAdd} className="sb-v15-tab sb-v15-tab--add" style={{ width: "70%" }}>
          <Plus size={16} />
          <span className="sb-v15-name">Добавить</span>
        </button>
      </nav>

      <div className="sb-v15-files mt-1">
        <span className="sb-v15-files-label">картотека</span>
        {list.slice(0, 6).map((s, i) => (
          <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v15-file" style={{ marginRight: `${(i % 3) * 8}px` }}>
            <span className="sb-v15-punch" aria-hidden="true" />
            <Cover s={s} size={26} className="rounded-md" />
            <span className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-ink">{s.name}</span>
          </button>
        ))}
        {!list.length && <p className="sb-v15-empty">Картотека пуста</p>}
      </div>

      <button onClick={openAccount} className="sb-v15-sign mt-auto">
        <span className="sb-v15-punch" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-left">
          <span className="block text-[13px] font-bold text-ink">Гость</span>
          <span className="block text-[11px] text-muted">войти в аккаунт</span>
        </span>
        <ArrowRight size={15} className="shrink-0 text-accent" />
      </button>
    </aside>
  );
}

/* --------------------- V16 · Корешки слева (потомок V15) --------------------- */
function SideNavSpines({ tab, onTab, stations, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v16 flex w-[16.5rem] shrink-0 flex-col gap-2.5 py-1 xl:w-[17.5rem]">
      <div className="sb-v16-head">
        <span className="sb-v16-head-name">Pocket Radio</span>
        <span className="sb-v16-head-sub">разделы · {String(NAV.length).padStart(2, "0")}</span>
      </div>

      <nav className="sb-v16-tabs" aria-label="Разделы">
        {NAV.map((n, i) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v16-tab", on && "sb-v16-tab--on")} style={{ width: i % 2 ? "88%" : "100%" }}>
              <n.icon size={16} />
              <span className="sb-v16-name">{n.label}</span>
              <span className="sb-v16-no">{String(i + 1).padStart(2, "0")}</span>
            </button>
          );
        })}
        <button onClick={onAdd} className="sb-v16-tab sb-v16-tab--add" style={{ width: "72%" }}>
          <Plus size={16} />
          <span className="sb-v16-name">Добавить</span>
        </button>
      </nav>

      <div className="sb-v16-files mt-1">
        <span className="sb-v16-files-label">картотека</span>
        {list.slice(0, 6).map((s, i) => (
          <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v16-file" style={{ marginLeft: `${(i % 3) * 8}px` }}>
            <span className="sb-v16-punch" aria-hidden="true" />
            <Cover s={s} size={26} className="rounded-md" />
            <span className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-ink">{s.name}</span>
          </button>
        ))}
        {!list.length && <p className="sb-v16-empty">Картотека пуста</p>}
      </div>

      <button onClick={openAccount} className="sb-v16-sign mt-auto">
        <span className="sb-v16-punch" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-left">
          <span className="block text-[13px] font-bold text-ink">Гость</span>
          <span className="block text-[11px] text-muted">войти в аккаунт</span>
        </span>
        <ArrowRight size={15} className="shrink-0 text-accent" />
      </button>
    </aside>
  );
}

/* --------------------- V17 · Цветные закладки (книжный индекс) --------------------- */
function SideNavBookmarks({ tab, onTab, stations, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v17 flex w-[15.5rem] shrink-0 flex-col gap-3 py-1 xl:w-64">
      <div className="flex items-center gap-2.5 px-3 pt-1">
        <Logo size={30} />
        <div className="min-w-0 flex-1 font-display text-[16px] font-bold tracking-tight">Pocket Radio</div>
      </div>

      <nav className="sb-v17-tabs" aria-label="Разделы">
        {NAV.map((n, i) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} data-tone={TONES[i % TONES.length]} className={cn("sb-v17-tab", on && "sb-v17-tab--on")}>
              <span className="sb-v17-ribbon" aria-hidden="true" />
              <n.icon size={16} />
              <span className="sb-v17-name">{n.label}</span>
            </button>
          );
        })}
        <button onClick={onAdd} data-tone="a" className="sb-v17-tab sb-v17-tab--add">
          <span className="sb-v17-ribbon" aria-hidden="true" />
          <Plus size={16} />
          <span className="sb-v17-name">Добавить поток</span>
        </button>
      </nav>

      <div className="sb-v17-marks mt-1">
        <span className="sb-v17-marks-label">закладки · станции</span>
        {list.slice(0, 7).map((s, i) => (
          <button key={s.id} onClick={() => onPlay?.(s, ids)} data-tone={TONES[i % TONES.length]} className="sb-v17-mark">
            <span className="sb-v17-ribbon" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-ink">{s.name}</span>
          </button>
        ))}
        {!list.length && <p className="sb-v17-empty">Пока нет закладок</p>}
      </div>

      <button onClick={openAccount} className="sb-v17-user mt-auto">
        <span className="min-w-0 flex-1 truncate text-left text-[13px] font-bold text-ink">Гость</span>
        <span className="sb-v17-user-cta">войти →</span>
      </button>
    </aside>
  );
}

/* --------------------- V18 · Папки-регистраторы --------------------- */
function SideNavFolders({ tab, onTab, stations, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v18 flex w-[16.5rem] shrink-0 flex-col gap-2 py-1 xl:w-72">
      <div className="sb-v18-head">
        <span className="sb-v18-head-name">Pocket Radio</span>
        <span className="sb-v18-head-sub">архив разделов</span>
      </div>

      <nav className="sb-v18-drawer" aria-label="Разделы">
        {NAV.map((n, i) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v18-folder", on && "sb-v18-folder--open")}>
              <span className="sb-v18-tabstrip">
                <n.icon size={14} />
                <span className="min-w-0 flex-1 truncate text-left">{n.label}</span>
              </span>
              <span className="sb-v18-front">
                <span className="sb-v18-front-line" aria-hidden="true" />
                <span className="sb-v18-front-no">{String(i + 1).padStart(2, "0")}</span>
                <span className="sb-v18-front-meta">{i === 0 ? `${stations.length} волн` : "раздел"}</span>
              </span>
            </button>
          );
        })}
      </nav>

      <button onClick={onAdd} className="sb-v18-newfolder">
        <Plus size={15} /> Новая папка · добавить поток
      </button>

      <div className="sb-v18-docs mt-1">
        <span className="sb-v18-docs-label">вложения · станции</span>
        {list.slice(0, 5).map((s) => (
          <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v18-doc">
            <Cover s={s} size={24} className="rounded-sm" />
            <span className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-ink">{s.name}</span>
          </button>
        ))}
        {!list.length && <p className="sb-v18-empty">Вложений нет</p>}
      </div>

      <button onClick={openAccount} className="sb-v18-label mt-auto">
        <span className="min-w-0 flex-1 truncate text-left text-[13px] font-bold text-ink">Гость</span>
        <span className="sb-v18-label-cta">войти</span>
      </button>
    </aside>
  );
}

/* --------------------- V19 · Скоросшиватель (кольца) --------------------- */
function SideNavRingBinder({ tab, onTab, stations, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v19 flex w-[16.5rem] shrink-0 flex-col gap-1 py-1 pr-2 xl:w-72">
      <div className="sb-v19-head">
        <span className="sb-v19-head-name">Pocket Radio</span>
        <span className="sb-v19-head-sub">скоросшиватель</span>
      </div>

      <nav className="sb-v19-rings" aria-label="Разделы">
        {NAV.map((n) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v19-row", on && "sb-v19-row--on")}>
              <span className="sb-v19-holes" aria-hidden="true"><i /><i /></span>
              <n.icon size={16} />
              <span className="sb-v19-name">{n.label}</span>
            </button>
          );
        })}
        <button onClick={onAdd} className="sb-v19-row sb-v19-row--add">
          <span className="sb-v19-holes" aria-hidden="true"><i /><i /></span>
          <Plus size={16} />
          <span className="sb-v19-name">Добавить поток</span>
        </button>
      </nav>

      <div className="sb-v19-rings mt-2">
        <span className="sb-v19-section-label">вложенные листы · станции</span>
        {list.slice(0, 6).map((s) => (
          <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v19-row sb-v19-row--file">
            <span className="sb-v19-holes" aria-hidden="true"><i /><i /></span>
            <Cover s={s} size={24} className="rounded-md" />
            <span className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-ink">{s.name}</span>
          </button>
        ))}
        {!list.length && <p className="sb-v19-empty">Листов нет</p>}
      </div>

      <button onClick={openAccount} className="sb-v19-row sb-v19-row--sign mt-auto">
        <span className="sb-v19-holes" aria-hidden="true"><i /><i /></span>
        <span className="min-w-0 flex-1 truncate text-left">
          <span className="block text-[13px] font-bold text-ink">Гость</span>
          <span className="block text-[11px] text-muted">войти в аккаунт</span>
        </span>
        <ArrowRight size={15} className="shrink-0 text-accent" />
      </button>
    </aside>
  );
}

/* --------------------- V20 · Блокнот со спиралью --------------------- */
function SideNavNotebook({ tab, onTab, stations, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v20 flex w-[16.5rem] shrink-0 py-3 pr-1 xl:w-72">
      <div className="sb-v20-spiral" aria-hidden="true">
        {Array.from({ length: 14 }).map((_, i) => (
          <i key={i} />
        ))}
      </div>

      <div className="sb-v20-page flex min-h-0 w-full flex-1 flex-col pl-3 pr-3">
        <div className="sb-v20-head">
          <span className="sb-v20-head-name">Pocket Radio</span>
          <span className="sb-v20-head-sub">записная книга</span>
        </div>

        <nav className="mt-2 flex flex-col gap-0.5" aria-label="Разделы">
          {NAV.map((n) => {
            const on = tab === n.id;
            return (
              <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v20-row", on && "sb-v20-row--on")}>
                <n.icon size={15} />
                <span className="sb-v20-name">{n.label}</span>
                {on && <span className="sb-v20-tag" aria-hidden="true" />}
              </button>
            );
          })}
        </nav>

        <button onClick={onAdd} className="sb-v20-row sb-v20-row--add mt-1.5">
          <Plus size={15} />
          <span className="sb-v20-name">Добавить поток</span>
        </button>

        <div className="sb-v20-tear mt-4">
          <span className="sb-v20-tear-label">отрывные листы · станции</span>
          {list.slice(0, 5).map((s) => (
            <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v20-strip">
              <Cover s={s} size={22} className="rounded-md" />
              <span className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-ink">{s.name}</span>
            </button>
          ))}
          {!list.length && <p className="sb-v20-empty">Листы пусты</p>}
        </div>

        <button onClick={openAccount} className="sb-v20-sign mt-auto">
          <span className="min-w-0 flex-1 truncate text-left">
            <span className="block text-[13px] font-bold text-ink">Гость</span>
            <span className="block text-[11px] text-muted">войти в аккаунт</span>
          </span>
          <ArrowRight size={15} className="shrink-0 text-accent" />
        </button>
      </div>
    </aside>
  );
}

/* --------------------- V21 · Штабель (жёсткие линии) --------------------- */
function SideNavStack({ tab, onTab, stations, online, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v21 flex w-[16rem] shrink-0 flex-col xl:w-72">
      <div className="sb-v21-head">
        <span className="sb-v21-head-name">Pocket Radio</span>
        <span className="sb-v21-head-sub">{online ? "СЕТЬ · OK" : "СЕТЬ · --"}</span>
      </div>

      <nav className="sb-v21-rows" aria-label="Разделы">
        {NAV.map((n, i) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v21-row", on && "sb-v21-row--on")}>
              <span className="sb-v21-bar" aria-hidden="true" />
              <n.icon size={16} />
              <span className="sb-v21-name">{n.label}</span>
              <span className="sb-v21-idx">{String(i + 1).padStart(2, "0")}</span>
            </button>
          );
        })}
        <button onClick={onAdd} className="sb-v21-row sb-v21-row--add">
          <span className="sb-v21-bar" aria-hidden="true" />
          <Plus size={16} />
          <span className="sb-v21-name">Добавить поток</span>
          <span className="sb-v21-idx">+</span>
        </button>
      </nav>

      <div className="sb-v21-lib">
        <span className="sb-v21-lib-label">Библиотека</span>
        {list.slice(0, 6).map((s) => (
          <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v21-st">
            <Cover s={s} size={30} className="rounded-none" />
            <span className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-ink">{s.name}</span>
          </button>
        ))}
        {!list.length && <p className="sb-v21-empty">Пусто</p>}
      </div>

      <button onClick={openAccount} className="sb-v21-sign">
        <span className="min-w-0 flex-1 truncate text-left text-[13px] font-bold text-ink">Гость</span>
        <ArrowRight size={14} className="shrink-0 text-accent" />
      </button>
    </aside>
  );
}

/* --------------------- V22 · Чертёж (рамка с реперными крестами) --------------------- */
function SideNavBlueprint({ tab, onTab, stations, online, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v22 flex w-[16.5rem] shrink-0 flex-col p-4 xl:w-72">
      <div className="sb-v22-frame flex min-h-0 flex-1 flex-col">
        <span className="sb-v22-cross sb-v22-cross--tl" aria-hidden="true" />
        <span className="sb-v22-cross sb-v22-cross--tr" aria-hidden="true" />
        <span className="sb-v22-cross sb-v22-cross--bl" aria-hidden="true" />
        <span className="sb-v22-cross sb-v22-cross--br" aria-hidden="true" />

        <div className="sb-v22-head">
          <span className="sb-v22-head-name">Pocket Radio</span>
          <span className="sb-v22-head-sub">ЛИСТ 01 · ПРИЁМНИК</span>
        </div>

        <nav className="mt-2 flex flex-col" aria-label="Разделы">
          {NAV.map((n, i) => {
            const on = tab === n.id;
            return (
              <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v22-row", on && "sb-v22-row--on")}>
                <span className="sb-v22-idx">[{String(i + 1).padStart(2, "0")}]</span>
                <n.icon size={15} />
                <span className="sb-v22-name">{n.label}</span>
                {on && <span className="sb-v22-flag" aria-hidden="true" />}
              </button>
            );
          })}
          <button onClick={onAdd} className="sb-v22-row sb-v22-row--add">
            <span className="sb-v22-idx">[++]</span>
            <Plus size={15} />
            <span className="sb-v22-name">Добавить поток</span>
          </button>
        </nav>

        <div className="sb-v22-nodes mt-3">
          <span className="sb-v22-nodes-label">УЗЛЫ · {String(stations.length).padStart(2, "0")}</span>
          {list.slice(0, 6).map((s, i) => (
            <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v22-node">
              <span className="sb-v22-idx">{String(i + 1).padStart(2, "0")}</span>
              <span className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-ink">{s.name}</span>
              <span className="sb-v22-tick" aria-hidden="true" />
            </button>
          ))}
        </div>

        <div className="sb-v22-foot">
          <span>{online ? "NET/OK" : "NET/--"}</span>
          <button onClick={openAccount} className="sb-v22-account">АККАУНТ →</button>
        </div>
      </div>
    </aside>
  );
}

/* --------------------- V23 · Индекс-цифры (крупные номера) --------------------- */
function SideNavNumerals({ tab, onTab, stations, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v23 flex w-[16.5rem] shrink-0 flex-col py-2 xl:w-72">
      <div className="sb-v23-head">
        <span className="sb-v23-head-name">Pocket Radio</span>
      </div>

      <nav className="mt-1 flex flex-col" aria-label="Разделы">
        {NAV.map((n, i) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v23-row", on && "sb-v23-row--on")}>
              <span className="sb-v23-num" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
              <span className="sb-v23-body">
                <n.icon size={15} />
                <span className="sb-v23-name">{n.label}</span>
              </span>
            </button>
          );
        })}
        <button onClick={onAdd} className="sb-v23-row sb-v23-row--add">
          <span className="sb-v23-num" aria-hidden="true">+</span>
          <span className="sb-v23-body">
            <span className="sb-v23-name">Добавить поток</span>
          </span>
        </button>
      </nav>

      <div className="sb-v23-index mt-3">
        <span className="sb-v23-index-label">Указатель</span>
        {list.slice(0, 7).map((s, i) => (
          <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v23-entry">
            <span className="sb-v23-entry-no">{String(i + 1).padStart(2, "0")}.</span>
            <span className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-ink">{s.name}</span>
          </button>
        ))}
      </div>

      <button onClick={openAccount} className="sb-v23-sign">
        Гость <span className="sb-v23-sign-cta">войти →</span>
      </button>
    </aside>
  );
}

/* --------------------- V24 · Заливка (брутализм) --------------------- */
function SideNavFill({ tab, onTab, stations, online, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v24 flex w-[16rem] shrink-0 flex-col xl:w-72">
      <div className="sb-v24-head">
        <Logo size={30} />
        <span className="sb-v24-head-name">Pocket Radio</span>
        <span className={cn("sb-v24-lamp", !online && "sb-v24-lamp--off")} aria-hidden="true" />
      </div>

      <nav className="sb-v24-rows" aria-label="Разделы">
        {NAV.map((n) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v24-row", on && "sb-v24-row--on")}>
              <n.icon size={16} />
              <span className="sb-v24-name">{n.label}</span>
            </button>
          );
        })}
        <button onClick={onAdd} className="sb-v24-row sb-v24-row--add">
          <Plus size={16} />
          <span className="sb-v24-name">Добавить поток</span>
        </button>
      </nav>

      <div className="sb-v24-lib">
        <span className="sb-v24-lib-label">Библиотека</span>
        <div className="sb-v24-grid">
          {list.slice(0, 8).map((s) => (
            <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v24-cell" title={s.name}>
              <Cover s={s} size={44} className="rounded-none" />
            </button>
          ))}
        </div>
      </div>

      <button onClick={openAccount} className="sb-v24-sign">
        <span className="min-w-0 flex-1 truncate text-left text-[13px] font-bold">Гость</span>
        <span className="sb-v24-sign-cta">ВОЙТИ</span>
      </button>
    </aside>
  );
}

/* --------------------- V25 · Вертикали (повёрнутые подписи) --------------------- */
function SideNavVertical({ tab, onTab, stations, online, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);
  const p = usePlayer();
  const playing = p.status === "playing" || p.status === "buffering" || p.status === "loading";

  return (
    <aside className="sb sb-v25 flex w-[4rem] shrink-0 flex-col items-center py-3">
      <span className="sb-v25-lamp" data-on={online} aria-hidden="true" />

      <nav className="mt-3 flex flex-col items-center gap-1.5" aria-label="Разделы">
        {NAV.map((n) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v25-tab", on && "sb-v25-tab--on")} title={n.label}>
              <n.icon size={15} />
              <span className="sb-v25-vlabel">{n.label}</span>
            </button>
          );
        })}
        <button onClick={onAdd} className="sb-v25-tab sb-v25-tab--add" title="Добавить поток">
          <Plus size={15} />
        </button>
      </nav>

      <div className="sb-v25-stations mt-3">
        {list.slice(0, 8).map((s) => (
          <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v25-st" title={s.name}>
            <Cover s={s} size={34} className="rounded-none" spin={playing && p.station?.id === s.id} />
          </button>
        ))}
      </div>

      <button onClick={openAccount} className="sb-v25-account mt-auto" title="Аккаунт" aria-label="Аккаунт">
        <User size={16} />
      </button>
    </aside>
  );
}

/* --------------------- V26 · Ступени без скруглений (жёсткие тени) --------------------- */
function SideNavStepsSharp({ tab, onTab, stations, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v26 flex w-[16.5rem] shrink-0 flex-col gap-3 py-2 xl:w-72">
      <div className="sb-v26-head">
        <span className="sb-v26-head-name">Pocket Radio</span>
        <span className="sb-v26-head-sub">разделы</span>
      </div>

      <nav className="sb-v26-steps" aria-label="Разделы">
        {NAV.map((n, i) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v26-step", on && "sb-v26-step--on")} style={{ marginLeft: `${i * 0.9}rem` }}>
              <n.icon size={16} />
              <span className="sb-v26-name">{n.label}</span>
            </button>
          );
        })}
        <button onClick={onAdd} className="sb-v26-step sb-v26-step--add" style={{ marginLeft: `${NAV.length * 0.9}rem` }}>
          <Plus size={16} />
          <span className="sb-v26-name">Добавить</span>
        </button>
      </nav>

      <div className="sb-v26-cards mt-1">
        <span className="sb-v26-cards-label">картотека</span>
        {list.slice(0, 6).map((s, i) => (
          <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v26-card" style={{ marginLeft: `${(i % 3) * 0.6}rem` }}>
            <Cover s={s} size={26} className="rounded-none" />
            <span className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-ink">{s.name}</span>
          </button>
        ))}
      </div>

      <button onClick={openAccount} className="sb-v26-sign mt-auto">
        <span className="min-w-0 flex-1 truncate text-left">
          <span className="block text-[13px] font-bold text-ink">Гость</span>
          <span className="block text-[11px] text-muted">войти в аккаунт</span>
        </span>
        <ArrowRight size={15} className="shrink-0 text-accent" />
      </button>
    </aside>
  );
}

/* --------------------- V27 · Архивный реестр (заголовки + лидеры) --------------------- */
function SideNavRegister({ tab, onTab, stations, online, onAdd, openAccount, onPlay }: SideNavProps) {
  const list = quickStations(stations);
  const ids = list.map((s) => s.id);

  return (
    <aside className="sb sb-v27 flex w-[16.5rem] shrink-0 flex-col py-2 xl:w-72">
      <div className="sb-v27-head">
        <span className="sb-v27-head-name">Pocket Radio</span>
        <span className="sb-v27-head-sub">{online ? "РЕЕСТР · ОНЛАЙН" : "РЕЕСТР · ОФЛАЙН"}</span>
      </div>

      <span className="sb-v27-section">Разделы</span>
      <nav className="sb-v27-rows" aria-label="Разделы">
        {NAV.map((n, i) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} className={cn("sb-v27-row", on && "sb-v27-row--on")}>
              <span className={cn("sb-v27-check", on && "sb-v27-check--on")} aria-hidden="true" />
              <span className="sb-v27-name">{n.label}</span>
              <span className="sb-v27-leader" aria-hidden="true" />
              <span className="sb-v27-idx">{String(i + 1).padStart(2, "0")}</span>
            </button>
          );
        })}
        <button onClick={onAdd} className="sb-v27-row sb-v27-row--add">
          <span className="sb-v27-check" aria-hidden="true" />
          <span className="sb-v27-name">Добавить поток</span>
          <span className="sb-v27-leader" aria-hidden="true" />
          <span className="sb-v27-idx">+</span>
        </button>
      </nav>

      <span className="sb-v27-section">Картотека</span>
      <div className="sb-v27-rows">
        {list.slice(0, 6).map((s, i) => (
          <button key={s.id} onClick={() => onPlay?.(s, ids)} className="sb-v27-row sb-v27-row--file">
            <Cover s={s} size={22} className="rounded-none" />
            <span className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-ink">{s.name}</span>
            <span className="sb-v27-leader" aria-hidden="true" />
            <span className="sb-v27-idx">{String(i + 1).padStart(2, "0")}</span>
          </button>
        ))}
        {!list.length && <p className="sb-v27-empty">Пусто</p>}
      </div>

      <span className="sb-v27-section mt-auto">Аккаунт</span>
      <button onClick={openAccount} className="sb-v27-row sb-v27-row--sign">
        <span className="sb-v27-check" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-left text-[13px] font-bold text-ink">Гость</span>
        <span className="sb-v27-leader" aria-hidden="true" />
        <span className="sb-v27-idx">войти →</span>
      </button>
    </aside>
  );
}

export function SideNav(props: SideNavProps) {
  switch (props.variant) {
    case 21:
      return <SideNavStack {...props} />;
    case 22:
      return <SideNavBlueprint {...props} />;
    case 23:
      return <SideNavNumerals {...props} />;
    case 24:
      return <SideNavFill {...props} />;
    case 25:
      return <SideNavVertical {...props} />;
    case 26:
      return <SideNavStepsSharp {...props} />;
    case 27:
      return <SideNavRegister {...props} />;
    case 16:
      return <SideNavSpines {...props} />;
    case 17:
      return <SideNavBookmarks {...props} />;
    case 18:
      return <SideNavFolders {...props} />;
    case 19:
      return <SideNavRingBinder {...props} />;
    case 20:
      return <SideNavNotebook {...props} />;
    case 11:
      return <SideNavRibbon {...props} />;
    case 12:
      return <SideNavDock {...props} />;
    case 13:
      return <SideNavMosaic {...props} />;
    case 14:
      return <SideNavConsole {...props} />;
    case 15:
      return <SideNavSpinesRight {...props} />;
    case 6:
      return <SideNavShelf {...props} />;
    case 7:
      return <SideNavTerminal {...props} />;
    case 8:
      return <SideNavStairs {...props} />;
    case 9:
      return <SideNavMatrix {...props} />;
    case 10:
      return <SideNavNowFirst {...props} />;
    case 2:
      return <SideNavIndex {...props} />;
    case 3:
      return <SideNavRail {...props} />;
    case 4:
      return <SideNavSegmented {...props} />;
    case 5:
      return <SideNavCollapsible {...props} />;
    default:
      return <SideNavInstrument {...props} />;
  }
}
