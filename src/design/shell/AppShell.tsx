import { lazy, Suspense, useMemo, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import {
  ChevronRight,
  CloudOff,
  Ellipsis,
  Keyboard,
  MonitorDown,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  QrCode,
  Search,
  SlidersHorizontal,
  Sun,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { cn } from "../../utils/cn";
import type { AuthUser } from "../types";
import { MOBILE_PRIMARY, NAV, type Tab } from "../nav";
import { Avatar, Logo } from "../ui/primitives";
import { Modal } from "../ui/Modal";
import { MotionRoot, PageTransition } from "../ui/MotionPrimitives";
// Фон — WebGL-сцены (~100 КБ): первый кадр не ждёт их (аудит №27)
const DynamicBackground = lazy(() => import("../ui/DynamicBackground").then((m) => ({ default: m.DynamicBackground })));
import { setAppearance, useAppearance, useResolvedTheme } from "../theme";
import { useCompactPlayer } from "../player/MiniPlayer";
import { safeStorage } from "../../lib/safeStorage";

/* ---------------- Состояние скрытия боковой панели (ПК) ---------------- */
const SIDEBAR_STORAGE_KEY = "pr.sidebarCollapsed";

function readInitialSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return safeStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

let sidebarCollapsedState = readInitialSidebarCollapsed();
const sidebarSubs = new Set<() => void>();

export function setDesktopSidebarCollapsed(next: boolean): void {
  if (sidebarCollapsedState === next) return;
  sidebarCollapsedState = next;
  try {
    safeStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
  } catch {
    /* ignore */
  }
  sidebarSubs.forEach((fn) => fn());
}

export function toggleDesktopSidebar(): void {
  setDesktopSidebarCollapsed(!sidebarCollapsedState);
}

export function useDesktopSidebarCollapsed(): boolean {
  return useSyncExternalStore(
    (fn) => {
      sidebarSubs.add(fn);
      return () => {
        sidebarSubs.delete(fn);
      };
    },
    () => sidebarCollapsedState,
    () => false
  );
}

export interface ShellProps {
  tab: Tab;
  onTab: (t: Tab) => void;
  onPrefetchTab?: (t: Tab) => void;
  online: boolean;
  /** в демо — переключает «офлайн»; в реальном приложении можно убрать */
  onOnlineClick?: () => void;
  stationCount: number;
  user: AuthUser | null;
  onAccount: () => void;
  onAdd: () => void;
  onScan: () => void;
  onHelp: () => void;
  onSearch?: () => void;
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
    <button
      onClick={onClick}
      title={online ? "Есть соединение" : "Нет соединения"}
      className={cn(
        "inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-bold transition active:scale-95",
        online ? "bg-ok/12 text-ok" : "bg-warn/15 text-warn"
      )}
    >
      {online ? <Wifi size={14} /> : <WifiOff size={14} />}
      <span className="hidden min-[480px]:inline">{online ? "Онлайн" : "Офлайн"}</span>
    </button>
  );
}

function ThemeButton({ className }: { className?: string }) {
  const ap = useAppearance();
  const dark = useResolvedTheme() === "dark";
  return (
    <button
      className={cn("btn btn-ghost btn-icon btn-sm", className)}
      aria-label="Сменить тему"
      title="Светлая / тёмная тема"
      onClick={() => setAppearance({ mode: dark ? "light" : "dark" })}
      data-mode={ap.mode}
    >
      <span className="swap">
        <Sun size={17} className={dark ? "off" : ""} />
        <Moon size={17} className={dark ? "" : "off"} />
      </span>
    </button>
  );
}

/** Каркас приложения: боковая панель (ПК), верхняя панель, нижняя навигация (телефон), слот плеера. */
export function AppShell(p: ShellProps) {
  const ap = useAppearance();
  const shellDynActive = ap.dynamicBg && ap.dynamicBgScope === "everywhere";
  const sidebarCollapsed = useDesktopSidebarCollapsed();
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
          <Suspense fallback={null}>
            <DynamicBackground variant="shell" paused={!!p.stageOpen} className="fixed inset-0 z-0" />
          </Suspense>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-[1] transition-colors duration-700"
            style={{ background: "var(--bg)", opacity: "var(--dyn-veil, 0.42)" }}
          />
        </>
      )}
      {/* Аудит v2 A11Y-19: skip-link мимо навигации — первый фокус-останов */}
      <a href="#main-content" className="skip-link">Перейти к содержимому</a>
      <div id="app-shell" className={cn("relative z-10 flex h-dvh overflow-hidden text-ink", shellDynActive ? "bg-transparent" : "bg-bg")}>
        {/* ---------- боковая панель (ПК) с плавной моушн-шторкой ---------- */}
        <aside
          data-sidebar={sidebarCollapsed ? "collapsed" : "expanded"}
          aria-hidden={sidebarCollapsed || undefined}
          inert={sidebarCollapsed || undefined}
          className={cn(
            "hidden shrink-0 overflow-hidden lg:flex",
            "transition-[width,border-color,background-color,box-shadow] duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
            sidebarCollapsed
              ? "pointer-events-none w-0 select-none border-r-0 border-transparent bg-transparent"
              : cn("w-[17.5rem] border-r", shellDynActive ? "sidebar-air" : "border-line")
          )}
        >
          {/* Фиксированная внутренняя сцена 17.5rem: текст и карточки не сжимаются и не переносятся во время анимации ширины */}
          <div
            className={cn(
              "flex h-full w-[17.5rem] min-w-[17.5rem] flex-col p-5",
              "transition-[transform,opacity] duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[transform,opacity]",
              sidebarCollapsed ? "-translate-x-8 scale-[0.97] opacity-0" : "translate-x-0 scale-100 opacity-100"
            )}
          >
            <div className="flex items-center justify-between gap-2 px-1.5 pt-1">
              <div className="flex items-center gap-3">
                <Logo size={40} />
                <div className="font-display text-[1.02rem] font-bold leading-[1.05] tracking-[-0.03em]">
                  Pocket
                  <br />
                  Radio
                </div>
              </div>
              <button
                type="button"
                onClick={toggleDesktopSidebar}
                aria-label="Скрыть боковую панель"
                title="Скрыть боковую панель ( [ или Ctrl+B )"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-surface-2 hover:text-ink active:scale-90"
              >
                <PanelLeftClose size={17} />
              </button>
            </div>

            <nav
              className="relative mt-9 flex flex-col gap-[0.35rem]"
              aria-label={sidebarCollapsed ? undefined : "Разделы"}
            >
              <span className="nav-ind" style={{ ["--i" as string]: idx }} aria-hidden />
              {NAV.map((n, i) => (
                <button
                  key={n.id}
                  className="nav-item transition-[color,transform] duration-300"
                  style={{
                    transitionDelay: sidebarCollapsed ? "0ms" : `${i * 18}ms`,
                    transform: sidebarCollapsed ? "translateX(-10px)" : "translateX(0)",
                  }}
                  aria-current={p.tab === n.id ? "page" : undefined}
                  onPointerEnter={() => p.onPrefetchTab?.(n.id)}
                  onFocus={() => p.onPrefetchTab?.(n.id)}
                  onClick={() => p.onTab(n.id)}
                >
                  <n.icon size={19} strokeWidth={p.tab === n.id ? 2 : 1.7} className={p.tab === n.id ? "text-accent" : undefined} />
                  {n.label}
                  <kbd className="ml-auto text-[0.65rem] font-bold opacity-70">{i + 1}</kbd>
                </button>
              ))}
            </nav>

            <div className="mt-auto space-y-2.5 border-t border-line/70 pt-3.5">
              <div className="flex items-center justify-between px-1.5 text-xs">
                <span className="font-medium text-muted">В каталоге</span>
                <span className="rounded-full bg-tint-soft px-2 py-0.5 text-[0.7rem] font-bold text-accent tnum">
                  {p.stationCount}
                </span>
              </div>
              <button
                onClick={p.onAccount}
                className="flex w-full items-center gap-3 rounded-2xl border border-[var(--air-card-border)] bg-[var(--air-card)] p-2.5 text-left shadow-[var(--air-spec)] transition hover:border-[var(--air-card-border-hover)] hover:bg-[var(--air-card-hover)] active:scale-[0.98]"
              >
                <Avatar user={p.user} size={38} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold">{p.user?.displayName ?? "Гость"}</span>
                  <span className="block truncate text-xs text-muted">{p.user ? `@${p.user.login}` : "Войти и синхронизировать"}</span>
                </span>
                <ChevronRight size={16} className="text-muted" />
              </button>
            </div>
          </div>
        </aside>

        {/* Левая грань быстрого возврата сайдбара (появляется при наведении на край экрана в скрытом режиме) */}
        {sidebarCollapsed && (
          <button
            type="button"
            onClick={toggleDesktopSidebar}
            aria-label="Развернуть боковую панель"
            title="Показать боковую панель ( [ )"
            className="group/edge absolute inset-y-20 left-0 z-30 hidden w-3 items-center justify-start focus-visible:outline-none lg:flex"
          >
            <span
              className="h-20 w-1 rounded-r-full bg-tint/75 opacity-0 shadow-[0_0_16px_var(--tint)] transition-[opacity,transform] duration-200 group-hover/edge:scale-y-125 group-hover/edge:opacity-100 group-focus-visible/edge:scale-y-125 group-focus-visible/edge:opacity-100 group-focus-visible/edge:ring-2 group-focus-visible/edge:ring-accent"
              style={{ transitionTimingFunction: "var(--spring)" }}
            />
          </button>
        )}

        <div className="relative flex min-w-0 flex-1 flex-col">
          {/* ---------- верхняя панель ---------- */}
          <header
            className={cn(
              "z-30 flex h-16 shrink-0 items-center gap-2 border-b border-line/70 px-4 pt-[env(safe-area-inset-top)] lg:h-[4.5rem] lg:border-transparent lg:px-10 lg:pt-0 box-content",
              shellDynActive ? "bg-surface lg:bg-transparent" : "bg-bg/85 backdrop-blur-xl"
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5 lg:hidden">
              <Logo size={34} />
              <div key={current.id} className="ash-h1 truncate font-display text-[1.05rem] font-bold tracking-[-0.03em]" style={{ animation: "rise .45s var(--ease) both" }}>
                {current.label}
              </div>
            </div>

            {/* На ПК при скрытом сайдбаре плавно выплывает компактная стеклянная капсула с логотипом, кнопкой раскрытия и разделами */}
            <div
              aria-hidden={!sidebarCollapsed || undefined}
              inert={!sidebarCollapsed || undefined}
              className={cn(
                "hidden items-center overflow-hidden lg:flex",
                "transition-[max-width,opacity,transform] duration-[500ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                sidebarCollapsed
                  ? "max-w-[38rem] translate-x-0 scale-100 opacity-100"
                  : "pointer-events-none max-w-0 -translate-x-5 scale-95 opacity-0"
              )}
            >
              <div className="seg-dock flex items-center gap-1 rounded-full border p-1 pl-1.5 pr-1.5">
                <button
                  type="button"
                  onClick={toggleDesktopSidebar}
                  aria-label="Показать боковую панель"
                  title="Показать боковую панель ( [ или Ctrl+B )"
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink active:scale-90"
                >
                  <PanelLeftOpen size={17} />
                </button>
                <Logo size={28} className="mx-0.5 shrink-0" />
                <span className="mx-0.5 h-4 w-px shrink-0 bg-line/80" aria-hidden />
                <nav
                  className="flex items-center gap-0.5"
                  aria-label={sidebarCollapsed ? "Разделы" : undefined}
                >
                  {NAV.map((n, i) => {
                    const active = p.tab === n.id;
                    return (
                      <button
                        key={n.id}
                        type="button"
                        aria-current={active ? "page" : undefined}
                        aria-label={n.label}
                        title={`${n.label} (${i + 1})`}
                        onPointerEnter={() => p.onPrefetchTab?.(n.id)}
                        onFocus={() => p.onPrefetchTab?.(n.id)}
                        onClick={() => p.onTab(n.id)}
                        className={cn(
                          "inline-flex h-8 items-center gap-1.5 rounded-full text-xs font-semibold transition-[background-color,color,transform,padding] duration-300 active:scale-95",
                          active
                            ? "bg-tint px-3 text-tint-ink shadow-xs"
                            : "px-2 text-muted hover:bg-surface-2/80 hover:text-ink"
                        )}
                        style={{ transitionTimingFunction: "var(--spring)" }}
                      >
                        <n.icon size={15} strokeWidth={active ? 2.25 : 1.9} />
                        {active && <span className="whitespace-nowrap">{n.label}</span>}
                      </button>
                    );
                  })}
                </nav>
              </div>
            </div>

            <div className="hidden flex-1 lg:block" />
            <OnlinePill online={p.online} onClick={p.onOnlineClick} />
            {p.onSearch && (
              <>
                <button
                  type="button"
                  onClick={p.onSearch}
                  aria-label="Быстрый поиск и команды"
                  title="Быстрый поиск (Ctrl+K)"
                  className="hidden h-9 items-center gap-2 rounded-full border border-[var(--air-card-border)] bg-[var(--air-card)] px-3 text-xs font-semibold text-muted shadow-[var(--air-spec)] transition hover:bg-surface-2 hover:text-ink active:scale-95 sm:inline-flex"
                >
                  <Search size={14} />
                  <span>Поиск</span>
                  <kbd className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted">⌘K</kbd>
                </button>
                <button
                  type="button"
                  onClick={p.onSearch}
                  aria-label="Быстрый поиск"
                  className="grid h-9 w-9 place-items-center rounded-full border border-[var(--air-card-border)] bg-[var(--air-card)] text-muted transition hover:bg-surface-2 hover:text-ink active:scale-95 sm:hidden"
                >
                  <Search size={16} />
                </button>
              </>
            )}
            <div className="hidden items-center gap-0.5 rounded-full border border-[var(--air-card-border)] bg-[var(--air-card)] p-0.5 shadow-[var(--air-spec)] sm:inline-flex">
              <button type="button" className="grid h-8 w-8 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink active:scale-95" aria-label="Сканировать QR" title="Сканировать QR" onClick={p.onScan}>
                <QrCode size={16} />
              </button>
              <button type="button" className="hidden h-8 w-8 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink active:scale-95 lg:grid" aria-label="Горячие клавиши" title="Горячие клавиши (?)" onClick={p.onHelp}>
                <Keyboard size={16} />
              </button>
              <ThemeButton className="!h-8 !w-8 !rounded-full !border-0 !bg-transparent hover:!bg-surface-2" />
            </div>
            <button type="button" className="btn btn-tint btn-sm btn-pill hidden sm:inline-flex" onClick={p.onAdd}>
              <Plus size={16} strokeWidth={2.5} /> Станция
            </button>
            <button type="button" className="btn btn-tint btn-icon btn-sm btn-pill sm:hidden" aria-label="Добавить станцию" onClick={p.onAdd}>
              <Plus size={18} strokeWidth={2.4} />
            </button>
            <button
              type="button"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-95 lg:hidden"
              aria-label="Аккаунт"
              onClick={p.onAccount}
            >
              <Avatar user={p.user} size={36} />
            </button>
          </header>

          {p.banner}

          <main id="main-content" tabIndex={-1} ref={p.mainRef} data-tab-panel={p.tab} className="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-smooth focus:outline-none">
            <div
              className={cn(
                "mx-auto w-full px-4 pt-4 transition-[max-width] duration-200 ease-[var(--ease-out)] lg:px-10 lg:pt-3",
                sidebarCollapsed ? "max-w-[1320px]" : "max-w-[1180px]",
                pad,
                p.hasPlayer
                  ? "[--dock:calc(9.8rem+env(safe-area-inset-bottom))] lg:[--dock:7.5rem]"
                  : "[--dock:calc(5.5rem+env(safe-area-inset-bottom))] lg:[--dock:1.5rem]"
              )}
            >
              <MotionRoot>
                <PageTransition pageKey={p.tab}>{p.children}</PageTransition>
              </MotionRoot>
            </div>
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
          <nav
            className="absolute inset-x-0 bottom-0 z-50 flex border-t border-line bg-surface/92 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
            aria-label="Разделы"
          >
            {MOBILE_PRIMARY.map((id) => {
              const n = NAV.find((x) => x.id === id)!;
              return (
                <button
                  key={id}
                  className="bn-item"
                  aria-current={p.tab === id ? "page" : undefined}
                  onPointerEnter={() => p.onPrefetchTab?.(id)}
                  onFocus={() => p.onPrefetchTab?.(id)}
                  onClick={() => p.onTab(id)}
                >
                  <span className="bn-ico">
                    <span className="bn-pill" />
                    <n.icon size={22} strokeWidth={2} />
                  </span>
                  {n.label}
                </button>
              );
            })}
            <button className="bn-item" aria-current={p.tab === "stats" || p.tab === "settings" ? "page" : undefined} onClick={p.onMore}>
              <span className="bn-ico">
                <span className="bn-pill" />
                <Ellipsis size={22} strokeWidth={2} />
              </span>
              Ещё
            </button>
          </nav>
        </div>
      </div>
    </>
  );
}

/* ------------------------ «Ещё» — шторка на телефоне ------------------------ */
export function MoreSheet({
  open,
  onClose,
  tab,
  onTab,
  user,
  onAccount,
  canInstall,
  onInstall,
  onSearch,
  onEqualizer,
  onScan,
}: {
  open: boolean;
  onClose: () => void;
  tab: Tab;
  onTab: (t: Tab) => void;
  user: AuthUser | null;
  onAccount: () => void;
  canInstall: boolean;
  onInstall: () => void;
  onSearch?: () => void;
  onEqualizer?: () => void;
  onScan?: () => void;
}) {
  const dark = useResolvedTheme() === "dark";
  const items = useMemo(() => NAV.filter((n) => n.id === "stats" || n.id === "settings"), []);
  const row = "flex w-full items-center gap-3.5 rounded-2xl px-3 py-3 text-left transition active:scale-[0.98] hover:bg-surface-2";
  const tile = "flex items-center gap-2.5 rounded-2xl border border-[var(--air-card-border)] bg-surface-2/65 px-3.5 py-3 text-left text-xs font-bold transition hover:bg-surface-2 active:scale-[0.97]";
  return (
    <Modal open={open} onClose={onClose} size="sm" title="Ещё">
      <div className="space-y-2 p-3 pb-6">
        <div className="grid grid-cols-2 gap-2 px-1 pb-1">
          <button
            type="button"
            className={tile}
            onClick={() => setAppearance({ mode: dark ? "light" : "dark" })}
          >
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-tint-soft text-accent">
              {dark ? <Sun size={16} /> : <Moon size={16} />}
            </span>
            <span className="min-w-0 truncate">{dark ? "Светлая тема" : "Тёмная тема"}</span>
          </button>
          {onEqualizer && (
            <button
              type="button"
              className={tile}
              onClick={() => {
                onClose();
                onEqualizer();
              }}
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-tint-soft text-accent">
                <SlidersHorizontal size={16} />
              </span>
              <span className="min-w-0 truncate">Эквалайзер</span>
            </button>
          )}
          {onScan && (
            <button
              type="button"
              className={tile}
              onClick={() => {
                onClose();
                onScan();
              }}
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-tint-soft text-accent">
                <QrCode size={16} />
              </span>
              <span className="min-w-0 truncate">Сканер QR</span>
            </button>
          )}
          {onSearch && (
            <button
              type="button"
              className={tile}
              onClick={() => {
                onClose();
                onSearch();
              }}
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-tint-soft text-accent">
                <Search size={16} />
              </span>
              <span className="min-w-0 truncate">Быстрый поиск</span>
            </button>
          )}
        </div>

        <div className="space-y-1">
        {items.map((n, i) => (
          <button
            type="button"
            key={n.id}
            className={cn(row, tab === n.id && "bg-tint-soft")}
            style={{ animation: `rise .5s var(--ease) ${i * 60}ms both` }}
            onClick={() => {
              onClose();
              onTab(n.id);
            }}
          >
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-surface-2">
              <n.icon size={21} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{n.label}</span>
              <span className="block text-xs text-muted">
                {n.id === "stats" ? "Время, сессии и качество потоков" : "Аккаунт, оформление, плеер и данные"}
              </span>
            </span>
            <ChevronRight size={18} className="text-muted" />
          </button>
        ))}
        {canInstall && (
          <button
            type="button"
            className={row}
            style={{ animation: `rise .5s var(--ease) 120ms both` }}
            onClick={() => {
              onClose();
              onInstall();
            }}
          >
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-surface-2">
              <MonitorDown size={21} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">Установить приложение</span>
              <span className="block text-xs text-muted">Откроется как отдельное приложение</span>
            </span>
            <ChevronRight size={18} className="text-muted" />
          </button>
        )}
        <button
          type="button"
          className={row}
          style={{ animation: `rise .5s var(--ease) 180ms both` }}
          onClick={() => {
            onClose();
            onAccount();
          }}
        >
          <Avatar user={user} size={44} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{user?.displayName ?? "Войти в аккаунт"}</span>
            <span className="block truncate text-xs text-muted">{user ? `@${user.login}` : "Профиль и синхронизация"}</span>
          </span>
          <ChevronRight size={18} className="text-muted" />
        </button>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------- Баннеры ------------------------------- */
export function InstallBanner({ onInstall, onDismiss }: { onInstall: () => void; onDismiss: () => void }) {
  return (
    <div className="island relative z-20 mx-4 my-3 flex items-center gap-3 !rounded-2xl p-2.5 pl-3.5 lg:mx-10" style={{ animation: "rise .6s var(--ease) .4s both" }}>
      <Logo size={34} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-bold">Установить Pocket Radio</div>
        <div className="hidden truncate text-xs opacity-65 sm:block">Работает офлайн, запускается с домашнего экрана, не мешает вкладкам</div>
      </div>
      <button type="button" className="btn btn-tint btn-sm shrink-0" onClick={onInstall}>
        Установить
      </button>
      <button
        type="button"
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full opacity-60 hover:bg-current/12 hover:opacity-100"
        aria-label="Закрыть"
        onClick={onDismiss}
      >
        <X size={17} />
      </button>
    </div>
  );
}

export function OfflineBanner({ scene, onReturn }: { scene: string; onReturn: () => void }) {
  return (
    <div className="relative z-20 mx-4 mt-3 flex items-center gap-3 rounded-2xl bg-warn/15 p-2.5 pl-3.5 text-warn lg:mx-10" style={{ animation: "rise .5s var(--ease) both" }}>
      <CloudOff size={19} className="shrink-0" />
      <div className="min-w-0 flex-1 text-sm font-semibold">
        <span className="text-ink">Нет интернета.</span> <span className="opacity-90">Играет «{scene}» — вернёмся в эфир, когда связь появится.</span>
      </div>
      <button type="button" className="btn btn-sm shrink-0 bg-warn text-[#1a1304]" onClick={onReturn}>
        Попробовать эфир
      </button>
    </div>
  );
}

export function DropOverlay({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[90] grid place-items-center bg-black/60 p-6 backdrop-blur-sm" style={{ animation: "fade-in .2s both" }}>
      <div
        className="flex flex-col items-center gap-3 rounded-[2rem] border-2 border-dashed border-white/70 bg-white/10 px-10 py-12 text-center text-white"
        style={{ animation: "pop-in .4s var(--spring) both" }}
      >
        <div className="grid h-16 w-16 place-items-center rounded-2xl bg-tint text-tint-ink">
          <Plus size={32} />
        </div>
        <div className="font-display text-2xl font-bold tracking-tight">Отпустите файл для импорта</div>
        <div className="text-sm text-white/75">Аудиофайлы (MP3, FLAC, WAV, M4A, OGG) или плейлисты M3U, PLS, JSON</div>
      </div>
    </div>
  );
}
