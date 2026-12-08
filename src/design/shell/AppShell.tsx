import { useMemo, type ReactNode, type RefObject } from "react";
import { ChevronRight, CloudOff, Ellipsis, Keyboard, Moon, MonitorDown, Plus, QrCode, Sun, Wifi, WifiOff, X } from "lucide-react";
import { cn } from "../../utils/cn";
import type { AuthUser } from "../types";
import { MOBILE_PRIMARY, NAV, type Tab } from "../nav";
import { Avatar, Logo } from "../ui/primitives";
import { Modal } from "../ui/Modal";
import { DynamicBackground } from "../ui/DynamicBackground";
import { setAppearance, useAppearance, useResolvedTheme } from "../theme";
import { useCompactPlayer } from "../player/MiniPlayer";

export interface ShellProps {
  tab: Tab;
  onTab: (t: Tab) => void;
  online: boolean;
  /** в демо — переключает «офлайн»; в реальном приложении можно убрать */
  onOnlineClick?: () => void;
  stationCount: number;
  user: AuthUser | null;
  onAccount: () => void;
  onAdd: () => void;
  onScan: () => void;
  onHelp: () => void;
  onMore: () => void;
  /** слот плеера (MiniPlayer) — парит над контентом */
  player?: ReactNode;
  hasPlayer: boolean;
  /** открыт ли полноэкранный плеер Stage — тогда фоновый холст оболочки засыпает для экономии GPU */
  stageOpen?: boolean;
  /** полоса над контентом: баннер установки, режим «без интернета» */
  banner?: ReactNode;
  mainRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}

export function OnlinePill({ online, onClick }: { online: boolean; onClick?: () => void }) {
  return (
    <button onClick={onClick} title={online ? "Есть соединение" : "Нет соединения"} className={cn("inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-bold transition active:scale-95", online ? "bg-ok/12 text-ok" : "bg-warn/15 text-warn")}>
      {online ? <Wifi size={14} /> : <WifiOff size={14} />}
      <span className="hidden min-[480px]:inline">{online ? "Онлайн" : "Офлайн"}</span>
    </button>
  );
}

function ThemeButton({ className }: { className?: string }) {
  const ap = useAppearance();
  const dark = useResolvedTheme() === "dark";
  return (
    <button className={cn("btn btn-ghost btn-icon btn-sm", className)} aria-label="Сменить тему" title="Светлая / тёмная тема" onClick={() => setAppearance({ mode: dark ? "light" : "dark" })} data-mode={ap.mode}>
      <span className="swap"><Sun size={17} className={dark ? "off" : ""} /><Moon size={17} className={dark ? "" : "off"} /></span>
    </button>
  );
}

/** Каркас приложения: боковая панель (ПК), верхняя панель, нижняя навигация (телефон), слот плеера. */
export function AppShell(p: ShellProps) {
  const ap = useAppearance();
  const shellDynActive = ap.dynamicBg && ap.dynamicBgScope === "everywhere";
  const idx = Math.max(0, NAV.findIndex((n) => n.id === p.tab));
  const current = NAV[idx];
  const compactPlayer = useCompactPlayer();
  const pad = p.hasPlayer
    ? compactPlayer
      ? "pb-[calc(8.2rem+env(safe-area-inset-bottom))] lg:pb-24"
      : "pb-[calc(11rem+env(safe-area-inset-bottom))] lg:pb-40"
    : "pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-16";

  return (
    <>
      {shellDynActive && (
        <>
          <DynamicBackground variant="shell" paused={!!p.stageOpen} className="fixed inset-0 z-0" />
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-[1] transition-colors duration-700"
            style={{ background: "var(--bg)", opacity: "var(--dyn-veil, 0.42)" }}
          />
        </>
      )}
      <div id="app-shell" className={cn("relative z-10 flex h-dvh overflow-hidden text-ink", shellDynActive ? "bg-transparent" : "bg-bg")}>
        {/* ---------- боковая панель (ПК) ---------- */}
        <aside className={cn("hidden w-[17.5rem] shrink-0 flex-col border-r border-line p-5 lg:flex", shellDynActive && "bg-surface/65 backdrop-blur-2xl")}>
        <div className="flex items-center gap-3 px-1.5 pt-1">
          <Logo size={40} />
          <div className="font-display text-[1.02rem] font-bold leading-[1.05] tracking-[-0.03em]">Pocket<br />Radio</div>
        </div>
        <nav className="relative mt-9 flex flex-col gap-[0.35rem]" aria-label="Разделы">
          <span className="nav-ind" style={{ ["--i" as string]: idx }} aria-hidden />
          {NAV.map((n, i) => (
            <button key={n.id} className="nav-item" aria-current={p.tab === n.id ? "page" : undefined} onClick={() => p.onTab(n.id)}>
              <n.icon size={19} strokeWidth={p.tab === n.id ? 2.2 : 1.9} />
              {n.label}
              <kbd className="ml-auto text-[0.65rem] font-bold opacity-35">{i + 1}</kbd>
            </button>
          ))}
        </nav>
        <div className="mt-auto space-y-3">
          <div className="rounded-2xl bg-tint-soft px-4 py-3 text-xs leading-relaxed text-accent">
            <b className="font-bold">В каталоге: {p.stationCount}</b><br />
            <span className="opacity-80">Цвет интерфейса подстраивается под играющую станцию</span>
          </div>
          <button onClick={p.onAccount} className="flex w-full items-center gap-3 rounded-2xl border border-line bg-surface p-2.5 text-left transition hover:border-ink/30 active:scale-[0.98]">
            <Avatar user={p.user} size={40} />
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{p.user?.displayName ?? "Гость"}</span><span className="block truncate text-xs text-muted">{p.user ? `@${p.user.login}` : "Войти и синхронизировать"}</span></span>
            <ChevronRight size={17} className="text-muted" />
          </button>
        </div>
      </aside>

      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* ---------- верхняя панель ---------- */}
        <header className={cn("z-30 flex h-16 shrink-0 items-center gap-2 border-b border-line/70 px-4 pt-[env(safe-area-inset-top)] backdrop-blur-xl lg:h-[4.5rem] lg:border-transparent lg:px-10 lg:pt-0 box-content", shellDynActive ? "bg-surface/55 lg:bg-transparent" : "bg-bg/85")}>
          <div className="flex min-w-0 flex-1 items-center gap-2.5 lg:hidden">
            <Logo size={34} />
            <div key={current.id} className="truncate font-display text-[1.05rem] font-bold tracking-[-0.03em]" style={{ animation: "rise .45s var(--ease) both" }}>{current.label}</div>
          </div>
          <div className="hidden flex-1 lg:block" />
          <OnlinePill online={p.online} onClick={p.onOnlineClick} />
          <button className="btn btn-ghost btn-icon btn-sm hidden sm:inline-flex" aria-label="Сканировать QR" title="Сканировать QR" onClick={p.onScan}><QrCode size={17} /></button>
          <button className="btn btn-ghost btn-icon btn-sm hidden lg:inline-flex" aria-label="Горячие клавиши" title="Горячие клавиши (?)" onClick={p.onHelp}><Keyboard size={17} /></button>
          <ThemeButton className="hidden sm:inline-flex" />
          <button className="btn btn-tint btn-sm hidden sm:inline-flex" onClick={p.onAdd}><Plus size={17} strokeWidth={2.4} /> Станция</button>
          <button className="btn btn-tint btn-icon btn-sm sm:hidden" aria-label="Добавить станцию" onClick={p.onAdd}><Plus size={18} strokeWidth={2.4} /></button>
          <button type="button" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-95 lg:hidden" aria-label="Аккаунт" onClick={p.onAccount}><Avatar user={p.user} size={36} /></button>
        </header>

        {p.banner}

        <main ref={p.mainRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-smooth">
          <div className={cn("mx-auto w-full max-w-[1180px] px-4 pt-4 lg:px-10 lg:pt-3", pad, p.hasPlayer ? "[--dock:calc(9.8rem+env(safe-area-inset-bottom))] lg:[--dock:7.5rem]" : "[--dock:calc(5.5rem+env(safe-area-inset-bottom))] lg:[--dock:1.5rem]")}>{p.children}</div>
        </main>

        {/* ---------- остров плеера ---------- */}
        {p.player && (
          <div
            className={cn(
              "pointer-events-none absolute inset-x-0 bottom-[calc(4.6rem+env(safe-area-inset-bottom)+0.5rem)] z-40 flex px-3 lg:bottom-6 lg:px-10",
              compactPlayer ? "justify-end" : "justify-center"
            )}
          >
            <div className={cn("pointer-events-auto", compactPlayer ? "w-auto" : "w-full max-w-[860px]")}>{p.player}</div>
          </div>
        )}

        {/* ---------- нижняя навигация (телефон) ---------- */}
        <nav className="absolute inset-x-0 bottom-0 z-50 flex border-t border-line bg-surface/92 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden" aria-label="Разделы">
          {MOBILE_PRIMARY.map((id) => {
            const n = NAV.find((x) => x.id === id)!;
            return (
              <button key={id} className="bn-item" aria-current={p.tab === id ? "page" : undefined} onClick={() => p.onTab(id)}>
                <span className="bn-ico"><span className="bn-pill" /><n.icon size={22} strokeWidth={2} /></span>
                {n.label}
              </button>
            );
          })}
          <button className="bn-item" aria-current={p.tab === "stats" || p.tab === "settings" ? "page" : undefined} onClick={p.onMore}>
            <span className="bn-ico"><span className="bn-pill" /><Ellipsis size={22} strokeWidth={2} /></span>
            Ещё
          </button>
        </nav>
      </div>
    </div>
    </>
  );
}

/* ------------------------ «Ещё» — шторка на телефоне ------------------------ */
export function MoreSheet({ open, onClose, tab, onTab, user, onAccount, canInstall, onInstall }: { open: boolean; onClose: () => void; tab: Tab; onTab: (t: Tab) => void; user: AuthUser | null; onAccount: () => void; canInstall: boolean; onInstall: () => void }) {
  const items = useMemo(() => NAV.filter((n) => n.id === "stats" || n.id === "settings"), []);
  const row = "flex w-full items-center gap-3.5 rounded-2xl px-3 py-3 text-left transition active:scale-[0.98] hover:bg-surface-2";
  return (
    <Modal open={open} onClose={onClose} size="sm" title="Ещё">
      <div className="space-y-1 p-3 pb-6">
        {items.map((n, i) => (
          <button key={n.id} className={cn(row, tab === n.id && "bg-tint-soft")} style={{ animation: `rise .5s var(--ease) ${i * 60}ms both` }} onClick={() => { onClose(); onTab(n.id); }}>
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-surface-2"><n.icon size={21} /></span>
            <span className="min-w-0 flex-1"><span className="block font-semibold">{n.label}</span><span className="block text-xs text-muted">{n.id === "stats" ? "Время, сессии и качество потоков" : "Аккаунт, оформление, плеер и данные"}</span></span>
            <ChevronRight size={18} className="text-muted" />
          </button>
        ))}
        {canInstall && (
          <button className={row} style={{ animation: "rise .5s var(--ease) 120ms both" }} onClick={() => { onClose(); onInstall(); }}>
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-surface-2"><MonitorDown size={21} /></span>
            <span className="min-w-0 flex-1"><span className="block font-semibold">Установить приложение</span><span className="block text-xs text-muted">Откроется как отдельное приложение</span></span>
            <ChevronRight size={18} className="text-muted" />
          </button>
        )}
        <button className={row} style={{ animation: "rise .5s var(--ease) 180ms both" }} onClick={() => { onClose(); onAccount(); }}>
          <Avatar user={user} size={44} />
          <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{user?.displayName ?? "Войти в аккаунт"}</span><span className="block truncate text-xs text-muted">{user ? `@${user.login}` : "Профиль и синхронизация"}</span></span>
          <ChevronRight size={18} className="text-muted" />
        </button>
      </div>
    </Modal>
  );
}

/* ------------------------------- Баннеры ------------------------------- */
export function InstallBanner({ onInstall, onDismiss }: { onInstall: () => void; onDismiss: () => void }) {
  return (
    <div className="island relative z-20 mx-4 my-3 flex items-center gap-3 !rounded-2xl p-2.5 pl-3.5 lg:mx-10" style={{ animation: "rise .6s var(--ease) .4s both" }}>
      <Logo size={34} />
      <div className="min-w-0 flex-1"><div className="truncate text-sm font-bold">Установить Pocket Radio</div><div className="hidden truncate text-xs opacity-65 sm:block">Работает офлайн, запускается с домашнего экрана, не мешает вкладкам</div></div>
      <button type="button" className="btn btn-tint btn-sm shrink-0" onClick={onInstall}>Установить</button>
      <button type="button" className="grid h-9 w-9 shrink-0 place-items-center rounded-full opacity-60 hover:bg-current/12 hover:opacity-100" aria-label="Закрыть" onClick={onDismiss}><X size={17} /></button>
    </div>
  );
}

export function OfflineBanner({ scene, onReturn }: { scene: string; onReturn: () => void }) {
  return (
    <div className="relative z-20 mx-4 mt-3 flex items-center gap-3 rounded-2xl bg-warn/15 p-2.5 pl-3.5 text-warn lg:mx-10" style={{ animation: "rise .5s var(--ease) both" }}>
      <CloudOff size={19} className="shrink-0" />
      <div className="min-w-0 flex-1 text-sm font-semibold"><span className="text-ink">Нет интернета.</span> <span className="opacity-90">Играет «{scene}» — вернёмся в эфир, когда связь появится.</span></div>
      <button className="btn btn-sm shrink-0 bg-warn text-white" onClick={onReturn}>Попробовать эфир</button>
    </div>
  );
}

export function DropOverlay({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[90] grid place-items-center bg-black/60 p-6 backdrop-blur-sm" style={{ animation: "fade-in .2s both" }}>
      <div className="flex flex-col items-center gap-3 rounded-[2rem] border-2 border-dashed border-white/70 bg-white/10 px-10 py-12 text-center text-white" style={{ animation: "pop-in .4s var(--spring) both" }}>
        <div className="grid h-16 w-16 place-items-center rounded-2xl bg-tint text-tint-ink"><Plus size={32} /></div>
        <div className="font-display text-2xl font-bold tracking-tight">Отпустите файл для импорта</div>
        <div className="text-sm text-white/75">M3U, M3U8, PLS или JSON-резервная копия</div>
      </div>
    </div>
  );
}
