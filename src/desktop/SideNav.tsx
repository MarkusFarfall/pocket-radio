import { Plus } from "lucide-react";
import type { Station } from "../lib/types";
import type { Tab } from "../views/shared";
import { NAV } from "../lib/nav";
import { Logo } from "../components/Logo";
import { Cover } from "../components/ui";
import { cn } from "../utils/cn";

interface SideNavProps {
  tab: Tab;
  onTab: (t: Tab) => void;
  stations: Station[];
  online: boolean;
  onAdd: () => void;
  openAccount: () => void;
  onPlay: (s: Station, queue: string[]) => void;
}

/**
 * Сайдбар «Студии»: вариант «Заливка» — жёсткие линии, без скруглений,
 * активная строка залита чернильным, библиотека — сетка квадратных обложек.
 */
export function SideNav({ tab, onTab, stations, online, onAdd, openAccount, onPlay }: SideNavProps) {
  const favs = stations.filter((s) => s.favorite);
  const list = (favs.length ? favs : stations).slice(0, 8);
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
          {list.map((s) => (
            <button key={s.id} onClick={() => onPlay(s, ids)} className="sb-v24-cell" title={s.name}>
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
