import { useState } from "react";
import { ChevronLeft, ChevronRight, MonitorDown, Plus, UserRound } from "lucide-react";
import type { Station } from "../lib/types";
import type { Tab } from "../views/shared";
import { NAV } from "../lib/nav";
import { Logo } from "../components/Logo";
import { Cover } from "../components/ui";
import { useAuth } from "../lib/auth/AuthContext";
import { copyAddressAction, installManualHint, useInstall } from "../lib/hooks";
import { toast } from "../lib/toast";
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
 * Сайдбар «Студии»: разделы с иконками, библиотека — компактные строки
 * «мини-обложка + название» (не иконочная сетка и не голый текст).
 * Активный раздел — мягкая акцентная подливка в обеих темах.
 * Сворачивается в иконочный рельс с плавным растворением контента. Состояние — localStorage.
 */
export function SideNav({ tab, onTab, stations, online, onAdd, openAccount, onPlay }: SideNavProps) {
  const auth = useAuth();
  const inst = useInstall();
  const [mini, setMini] = useState(() => localStorage.getItem("pr.sbCollapsed") === "1");
  const fold = () =>
    setMini((v) => {
      localStorage.setItem("pr.sbCollapsed", v ? "0" : "1");
      return !v;
    });

  /** Установить приложение: системное окно браузера или подсказка, где включается вручную. */
  const askInstall = () => {
    if (inst.canInstall) void inst.install();
    else toast(installManualHint(), "info", copyAddressAction());
  };

  const favs = stations.filter((s) => s.favorite);
  const list = (favs.length ? favs : stations).slice(0, 10);
  const ids = list.map((s) => s.id);

  return (
    <aside className={cn("sb sb-v24 flex shrink-0 flex-col", mini ? "sb-v24--mini w-[3.6rem]" : "w-[13.5rem] xl:w-[15.5rem]")}>
      <div className="sb-v24-head">
        <Logo size={26} />
        {!mini && <span className="sb-v24-head-name">Pocket Radio</span>}
        {!mini && <span className={cn("sb-v24-lamp", !online && "sb-v24-lamp--off")} aria-hidden="true" />}
        <button
          onClick={fold}
          className="sb-v24-fold"
          aria-label={mini ? "Развернуть меню" : "Свернуть меню"}
          title={mini ? "Развернуть меню" : "Свернуть меню"}
        >
          {mini ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
      </div>

      <nav className="sb-v24-rows" aria-label="Разделы">
        {NAV.map((n) => {
          const on = tab === n.id;
          return (
            <button key={n.id} onClick={() => onTab(n.id)} aria-current={on ? "page" : undefined} title={mini ? n.label : undefined} className={cn("sb-v24-row", on && "sb-v24-row--on")}>
              <n.icon size={16} />
              <span className="sb-v24-name">{n.label}</span>
            </button>
          );
        })}
        <button onClick={onAdd} title={mini ? "Добавить поток" : undefined} className="sb-v24-row sb-v24-row--add">
          <Plus size={16} />
          <span className="sb-v24-name">Добавить поток</span>
        </button>
      </nav>

      <div className="sb-v24-lib" aria-hidden={mini}>
        <span className="sb-v24-lib-label">Библиотека</span>
        <div className="sb-v24-stations">
          {list.map((s) => (
            <button key={s.id} onClick={() => onPlay(s, ids)} className="sb-v24-station" title={s.name} tabIndex={mini ? -1 : 0}>
              <Cover s={s} size={32} className="rounded-lg" />
              <span className="sb-v24-station-name">{s.name}</span>
            </button>
          ))}
        </div>
      </div>

      {!inst.installed && (
        <button
          onClick={askInstall}
          className="sb-v24-install"
          title={mini ? "Установить приложение" : undefined}
          aria-label="Установить приложение"
        >
          <MonitorDown size={16} />
          <span className="sb-v24-install-name">Установить приложение</span>
        </button>
      )}

      <button
        onClick={openAccount}
        className="sb-v24-sign"
        aria-label={auth.user ? `Аккаунт: ${auth.user.displayName}` : "Аккаунт: Гость"}
        title={mini ? (auth.user ? `Аккаунт: ${auth.user.displayName}` : "Аккаунт: Гость") : undefined}
      >
        {mini && <UserRound size={16} />}
        {!mini && <span className="min-w-0 flex-1 truncate text-left text-[13px] font-bold">{auth.user ? auth.user.displayName : "Гость"}</span>}
        {!mini && <span className="sb-v24-sign-cta">{auth.user ? "АККАУНТ" : "ВОЙТИ"}</span>}
      </button>
    </aside>
  );
}
