import { type CSSProperties, type ReactNode, type Ref, type UIEventHandler } from "react";
import { ChevronLeft, ChevronRight, Keyboard, PanelRight, Wifi, WifiOff } from "lucide-react";
import type { Station } from "../lib/types";
import type { Tab } from "../views/shared";
import { usePlayer } from "../lib/player";
import { setDesktopPrefs, useDesktopPrefs, useMedia } from "../lib/desktop";
import { cn } from "../utils/cn";
import { DockPlayer } from "../components/PlayerUI";
import { NowPanel } from "./NowPanel";
import { SideNav } from "./SideNav";

interface Props {
  tab: Tab;
  onTab: (t: Tab) => void;
  back: () => void;
  forward: () => void;
  canBack: boolean;
  canForward: boolean;
  stations: Station[];
  online: boolean;
  onPlay: (s: Station, queue: string[]) => void;
  onAdd: () => void;
  openHelp: () => void;
  openAccount: () => void;
  openPlayer: () => void;
  onEdit: (s: Station) => void;
  onQr: (s: Station) => void;
  mainRef?: Ref<HTMLElement>;
  onScroll?: UIEventHandler<HTMLElement>;
  style?: CSSProperties;
  children: ReactNode;
}

/**
 * Компоновка «Студия» для компьютера: слева — разделы и библиотека, в центре — страница,
 * справа — «Сейчас играет», внизу — док-плеер.
 */
export function Studio({ tab, onTab, back, forward, canBack, canForward, stations, online, onPlay, onAdd, openHelp, openAccount, openPlayer, onEdit, onQr, mainRef, onScroll, style, children }: Props) {
  const dp = useDesktopPrefs();
  const wide = useMedia("(min-width: 1280px)");
  const p = usePlayer();
  const showPanel = dp.panel && wide && !!p.station;

  const round = "h-9 w-9 rounded-full text-ink transition enabled:hover:bg-surface-2 disabled:opacity-30";

  return (
    <div id="app-shell" className="studio-shell flex h-dvh flex-col overflow-hidden text-ink" style={style}>
      <div className="studio-deck flex min-h-0 flex-1 gap-3 p-3 pb-0">
        {/* Левая колонка: выбираемый вариант сайдбара */}
        <SideNav
          tab={tab}
          onTab={onTab}
          stations={stations}
          online={online}
          onAdd={onAdd}
          openAccount={openAccount}
          onPlay={onPlay}
        />

        {/* Центр */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-bg">
          <header className="flex h-16 shrink-0 items-center gap-3 px-6">
            <div className="flex items-center gap-1">
              <button onClick={back} disabled={!canBack} className={round} aria-label="Назад" title="Назад (Alt + ←)">
                <ChevronLeft size={21} className="mx-auto" />
              </button>
              <button onClick={forward} disabled={!canForward} className={round} aria-label="Вперёд" title="Вперёд (Alt + →)">
                <ChevronRight size={21} className="mx-auto" />
              </button>
            </div>
            <div className="ml-auto flex items-center gap-2">
              <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold", online ? "bg-ok/15 text-ok" : "bg-amber-500/15 text-amber-600 dark:text-amber-400")}>
                {online ? <Wifi size={13} /> : <WifiOff size={13} />}
                {online ? "Онлайн" : "Офлайн"}
              </span>
              <button onClick={openHelp} className="rounded-full p-2 text-muted transition hover:bg-surface-2 hover:text-ink" aria-label="Горячие клавиши" title="Горячие клавиши (?)">
                <Keyboard size={19} />
              </button>
              {wide && (
                <button
                  onClick={() => p.station && setDesktopPrefs({ panel: !dp.panel })}
                  disabled={!p.station}
                  aria-pressed={!!p.station && dp.panel}
                  className={cn("rounded-full p-2 transition hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-35", dp.panel && p.station ? "text-accent" : "text-muted hover:text-ink")}
                  aria-label="Панель «Сейчас играет»"
                  title={p.station ? "Панель «Сейчас играет» (P)" : "Панель появится после выбора станции"}
                >
                  <PanelRight size={19} />
                </button>
              )}
            </div>
          </header>
          <main ref={mainRef} onScroll={onScroll} className="studio-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-10 md:px-8">
            <div className="mx-auto max-w-[1360px] pt-1">{children}</div>
          </main>
        </div>

        {/* Правая панель */}
        {showPanel && <NowPanel stations={stations} onEdit={onEdit} onQr={onQr} />}
      </div>

      {/* Док-плеер: показывается только когда выбрана станция */}
      {p.station && (
        <div className="p-3">
          <div className="overflow-hidden rounded-2xl border border-line [&>div]:border-t-0">
            <DockPlayer onOpen={openPlayer} />
          </div>
        </div>
      )}
    </div>
  );
}
