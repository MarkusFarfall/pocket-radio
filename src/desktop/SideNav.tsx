import { useMemo, useState, type ReactNode } from "react";
import { ArrowRight, Heart, PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";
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
export type SideNavVariant = 1 | 2 | 3 | 4 | 5;

const VARIANTS: SideNavVariant[] = [1, 2, 3, 4, 5];

export function pickSidebarVariant(): SideNavVariant {
  const fromUrl = Number(new URLSearchParams(window.location.search).get("sbv"));
  const fromStore = Number(localStorage.getItem("pr.sidebar"));
  for (const v of [fromUrl, fromStore]) {
    if (VARIANTS.includes(v as SideNavVariant)) return v as SideNavVariant;
  }
  return 1;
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

export function SideNav(props: SideNavProps) {
  switch (props.variant) {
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
