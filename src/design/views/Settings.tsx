import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity, Check, ChevronLeft, ChevronRight, Cloud, CloudOff, Copy, Database, Download, FileUp, HardDrive, Headphones, Keyboard, Link2, Loader2, Monitor, MonitorDown, Moon, Palette, Pause, Play, RefreshCw, RotateCcw, Search, ShieldCheck, Smartphone, Sparkles, Stethoscope, Sun, Trash2, UserRound, X, type LucideIcon,
} from "lucide-react";
import { ChevronDown } from "lucide-react";
import { cn } from "../../utils/cn";
import type { AuthUser, Playlist, Station } from "../types";
import type { Tab } from "../nav";
import { SCENES, type SceneId } from "../../lib/ambient";
import { setAppPrefs, useAppPrefs, wakeSupported } from "../../lib/appPrefs";
import { useAuth } from "../../lib/auth/AuthContext";
import { clearHistory, copyGuestIntoCurrent, deleteStation, exportJSON, guestSummary } from "../../lib/db";
import { checkStations } from "../../lib/health";
import { copyAddressAction, installManualHint, useInstall, useOfflineItems } from "../../lib/hooks";
import { importFile, importText, importUrl } from "../../lib/importer";
import { download, exportM3U } from "../../lib/m3u";
import { cacheSupported, removeVod, storageEstimate } from "../../lib/offline";
import { offlineLibrary } from "../../lib/offlineLibrary";
import { player, usePlayer } from "../../lib/player";
import { getAuddToken, setAuddToken } from "../../lib/trackRecognizer";
import { resilience, setResilience, useResilience, type RecoveryMode } from "../../lib/resilience";
import { pullFromCloud, pushToCloud, setAutoSync, syncAvailable, syncNow, useSyncState } from "../../lib/sync";
import {
  ACCENT_PRESETS,
  DEFAULT_APPEARANCE,
  DYNAMIC_BG_PALETTES,
  DYNAMIC_BG_SCENES,
  type DynamicBgQuality,
  type DynamicBgScope,
  type PulsarShapeMode,
  setAppearance,
  useAppearance,
  useDynamicPalette,
} from "../theme";
import { Cover } from "../ui/Cover";
import { DynamicBackground, useDynamicBgStatus } from "../ui/DynamicBackground";
import { ConfirmDialog, toast } from "../ui/Modal";
import { Avatar, Chip, Eq, Field, Segmented, Select, SettingGroup, SettingRow, Slider, Toggle } from "../ui/primitives";
import { fmtBytes } from "../util";

type Section = "profile" | "appearance" | "playback" | "offline" | "data" | "device";
const SECTIONS: { id: Section; label: string; hint: string; icon: LucideIcon; hue: number }[] = [
  { id: "profile", label: "Аккаунт", hint: "Профиль и облако", icon: UserRound, hue: 215 },
  { id: "appearance", label: "Оформление", hint: "Цвета и стиль интерфейса", icon: Palette, hue: 330 },
  { id: "playback", label: "Плеер", hint: "Звук, экран, запуск", icon: Headphones, hue: 150 },
  { id: "offline", label: "Без интернета", hint: "Эмбиент и офлайн", icon: CloudOff, hue: 195 },
  { id: "data", label: "Данные", hint: "Копии, импорт, проверка", icon: Database, hue: 28 },
  { id: "device", label: "Устройство", hint: "Установка, диагностика", icon: Smartphone, hue: 270 },
];

const SCENE_HUES: Record<SceneId, number> = {
  drift: 205,
  lofi: 38,
  lounge: 295,
  pulse: 335,
  piano: 85,
  rain: 225,
  waves: 175,
};

const INDEX: [Section, string, string][] = [
  ["profile", "Аккаунт", "профиль имя логин войти выйти гость аватар пароль"],
  ["profile", "Полная синхронизация", "облако устройства плейлисты история"],
  ["appearance", "Светлая или тёмная", "тема режим ночной тёмная светлая"],
  ["appearance", "Динамический фон", "живой фон шейдер аврора пульсар частицы космос визуализация полный экран качество энергосбережение энергия эко батарея оптимизация заморозка вкладка фон"],
  ["appearance", "Частота кадров фона", "30 60 фпс fps плавность"],
  ["appearance", "Палитра динамического фона", "переход цветов палитра киберпанк винил аврора стекло синхронизация темы"],
  ["appearance", "Цвет интерфейса", "палитра акцент оттенок цвет"],
  ["appearance", "Скругления", "форма углы радиус"],
  ["appearance", "Размер интерфейса", "масштаб крупный мелкий текст"],
  ["appearance", "Движение обложки", "анимация кольца кольца дрейф тишина сияние без движения"],
  ["appearance", "Окрашивать по станции", "подсветка цвет станции"],
  ["appearance", "Меньше анимаций", "движение батарея эффекты"],
  ["playback", "Экономия трафика", "мобильный интернет качество hls"],
  ["playback", "Не гасить экран", "экран сон wake lock"],
  ["playback", "Автозапуск последней станции", "автоплей старт"],
  ["playback", "Таймер сна", "сон уснуть остановить"],
  ["playback", "Эквалайзер", "бас высокие частоты полосы пресеты"],
  ["playback", "Машина времени прямого эфира", "перемотка эфира буфер отмотка назад"],
  ["playback", "Стартовый раздел", "главная каталог начальный"],
  ["offline", "Когда интернет вернётся", "связь вернулась возврат в эфир спросить остаться офлайн"],
  ["offline", "Сцены эмбиента", "дождь пианино джаз lo-fi прибой"],
  ["data", "Скачать резервную копию", "экспорт json m3u бэкап"],
  ["data", "Импорт", "m3u pls json файл ссылка текст"],
  ["data", "Проверка доступности", "здоровье станций мёртвые"],
  ["data", "Очистка", "статистика сессии сброс стереть каталог"],
  ["device", "На домашний экран", "установка приложение pwa иконка"],
  ["device", "Занято места", "хранилище размер память"],
  ["device", "Диагностика", "проверка поддержка браузер hls форматы"],
  ["device", "Сбросить оформление", "по умолчанию вернуть тему стиль"],
];

const SYNC_DOCS_SQL = `create table if not exists public.sync_docs (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null,
  data jsonb,
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.sync_docs enable row level security;
create policy "sync_docs_all_own" on public.sync_docs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);`;

export interface SettingsProps {
  stations: Station[];
  playlists?: Playlist[];
  online: boolean;
  user: AuthUser | null;
  onAccount: () => void;
  onAuth: () => void;
  onEqualizer: () => void;
  onShortcuts?: () => void;
  onShowOffline?: () => void;
  onShowRecovery?: () => void;
  onClearStations: () => void;
  onInstall?: () => void;
  initialSection?: Section;
}

export function Settings(p: SettingsProps) {
  const [section, setSection] = useState<Section>(p.initialSection ?? "appearance");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [q, setQ] = useState("");

  useEffect(() => {
    if (p.initialSection) {
      setSection(p.initialSection);
      setMobileOpen(true);
    }
  }, [p.initialSection]);

  const hits = useMemo(() => (q.trim() ? INDEX.filter(([, t, k]) => `${t} ${k}`.toLowerCase().includes(q.trim().toLowerCase())) : []), [q]);
  const go = (s: Section, title?: string) => {
    setSection(s);
    setMobileOpen(true);
    setQ("");
    if (!title) return;
    // Строка может оказаться в свёрнутом блоке «Тонкая настройка» — тогда в DOM её ещё нет.
    // Раскрываем блоки секции и пробуем ещё раз, прежде чем сдаться.
    const attempt = (tries: number) => {
      const matches = [...document.querySelectorAll(`[data-setting="${CSS.escape(title)}"]`)];
      // Если название совпадает у группы и у строки (например, «Динамический фон») — целимся в строку.
      const el = matches.find((m) => m.tagName !== "SECTION") ?? matches[0];
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        el.classList.remove("flash");
        void (el as HTMLElement).offsetWidth; // перезапуск анимации при повторном клике
        el.classList.add("flash");
        setTimeout(() => el.classList.remove("flash"), 1800);
        return;
      }
      if (tries <= 0) return;
      revealAdvanced();
      setTimeout(() => attempt(tries - 1), 150);
    };
    setTimeout(() => attempt(2), 350);
  };
  const cur = SECTIONS.find((s) => s.id === section)!;
  // Аудит №121: на телефоне смена секции прокручивает страницу к заголовку — секция видна сразу
  useEffect(() => {
    if (window.matchMedia("(max-width: 1023px)").matches) {
      document.querySelector("main")?.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [section]);
  const content: Record<Section, ReactNode> = {
    profile: <Profile {...p} />,
    appearance: <Appearance />,
    playback: <Playback onEqualizer={p.onEqualizer} />,
    offline: <Offline {...p} />,
    data: <Data {...p} />,
    device: <Device {...p} />,
  };

  return (
    <div className="space-y-5">
      <header className={cn("rise flex items-end justify-between gap-4", mobileOpen && "max-lg:hidden")}>
        <div>
          <div className="eyebrow mb-2">Приложение</div>
          <h1 className="font-display text-[1.7rem] font-bold leading-[1.05] tracking-[-0.03em] md:text-[2.4rem]">Настройки</h1>
        </div>
      </header>
      <div className={cn("relative", mobileOpen && "max-lg:hidden")}>
        <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
        <input className="input has-icon pr-10" placeholder="Найти настройку…" aria-label="Поиск по настройкам" value={q} onChange={(e) => setQ(e.target.value)} />
        {q && (
          <button className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-surface-2" aria-label="Очистить поиск" onClick={() => setQ("")}>
            <X size={15} />
          </button>
        )}
        {q.trim() && (
          <div className="absolute inset-x-0 top-[calc(100%+0.4rem)] z-30 overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl" style={{ animation: "pop-in .3s var(--spring) both", transformOrigin: "top" }} aria-label="Результаты поиска">
            {hits.length ? (
              hits.slice(0, 7).map(([s, t]) => {
                const sec = SECTIONS.find((x) => x.id === s)!;
                return (
                  <button key={t} onClick={() => go(s, t)} className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm transition hover:bg-surface-2">
                    <sec.icon size={17} className="text-muted" />
                    <span className="flex-1 font-semibold">{t}</span>
                    <span className="text-xs text-muted">{sec.label}</span>
                  </button>
                );
              })
            ) : (
              <p className="p-4 text-sm text-muted">Ничего не нашлось. Попробуйте другое слово: «тема», «экран», «офлайн».</p>
            )}
          </div>
        )}
      </div>

      <div className="grid gap-6 md:grid-cols-[15rem_minmax(0,1fr)] md:gap-8 xl:grid-cols-[17rem_minmax(0,48rem)] xl:justify-center">
        <nav aria-label="Разделы настроек" className={cn("space-y-1.5 lg:sticky lg:top-3 lg:self-start", mobileOpen && "max-lg:hidden")}>
          {SECTIONS.map((s, i) => (
            <button
              key={s.id}
              onClick={() => {
                setSection(s.id);
                setMobileOpen(true);
              }}
              aria-current={section === s.id ? "page" : undefined}
              className={cn(
                "rise flex w-full items-center gap-3.5 rounded-2xl border p-3 text-left transition active:scale-[0.98]",
                section === s.id
              ? "border-ink bg-surface lg:shadow-[4px_4px_0_var(--ink)] dark:border-tint-strong dark:shadow-none dark:lg:ring-1 dark:lg:ring-inset dark:lg:ring-[color-mix(in_oklab,var(--tint)_55%,transparent)]"
              : "border-transparent hover:bg-surface-2 max-lg:border-line max-lg:bg-surface"
              )}
              style={{ ["--i" as string]: i }}
            >
              <span className="art grid h-11 w-11 place-items-center !rounded-xl" style={{ ["--h" as string]: s.hue }}>
                <s.icon size={20} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[0.95rem] font-bold">{s.label}</span>
                <span className="block truncate text-xs text-muted">{s.hint}</span>
              </span>
              <ChevronRight size={17} className="text-muted lg:hidden" />
            </button>
          ))}
        </nav>
        <div className={cn("min-w-0", !mobileOpen && "max-lg:hidden")}>
          <button type="button" className="btn-back mb-4 lg:hidden" onClick={() => setMobileOpen(false)}>
            <ChevronLeft size={17} /> Настройки
          </button>
          <h2 className="mb-5 flex items-center gap-3 font-display text-2xl font-bold tracking-tight">
            <span className="art grid h-10 w-10 place-items-center !rounded-xl" style={{ ["--h" as string]: cur.hue }}>
              <cur.icon size={19} />
            </span>
            {cur.label}
          </h2>
          <div key={section} className="page-enter space-y-6">
            {content[section]}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ Аккаунт ------------------------------ */
function Profile({ user, online, onAccount, onAuth }: SettingsProps) {
  const auth = useAuth();
  const sync = useSyncState();
  const cloudCapable = syncAvailable();
  const [busy, setBusy] = useState(false);
  const [guestInfo, setGuestInfo] = useState<{ stations: number; tracks: number }>({ stations: 0, tracks: 0 });

  useEffect(() => {
    if (!user) return;
    void guestSummary().then(setGuestInfo).catch(() => undefined);
  }, [user]);

  const handleSyncNow = async () => {
    setBusy(true);
    try {
      await syncNow();
      toast("Синхронизация завершена", "ok");
    } catch (e) {
      toast((e as Error).message || "Не удалось синхронизировать", "error");
    } finally {
      setBusy(false);
    }
  };

  const handlePush = async () => {
    setBusy(true);
    try {
      await pushToCloud();
      toast("Снимок профиля отправлен в облако", "ok");
    } catch (e) {
      toast((e as Error).message || "Не удалось отправить копию", "error");
    } finally {
      setBusy(false);
    }
  };

  const handlePull = async () => {
    setBusy(true);
    try {
      const res = await pullFromCloud();
      toast(res ? `Загружено из облака (станций: +${res.added})` : "В облаке пока нет снимка", res ? "ok" : "info");
    } catch (e) {
      toast((e as Error).message || "Не удалось загрузить копию", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleCopyGuest = async () => {
    const added = await copyGuestIntoCurrent();
    setGuestInfo({ stations: 0, tracks: 0 });
    toast(added ? `Перенесено гостевых станций: ${added}` : "Все гостевые станции уже в профиле", "ok");
  };

  const syncDesc = !cloudCapable
    ? "Облако не настроено (VITE_SUPABASE_URL) — аккаунты работают локально на устройстве"
    : !user
      ? "Войдите в облачный профиль, чтобы синхронизировать станции, плейлисты и оформление"
      : sync.phase === "syncing"
        ? "Идёт обмен данными с облаком…"
        : sync.phase === "error" && sync.error
          ? sync.error
          : sync.lastSyncAt
            ? `Последняя синхронизация: ${new Date(sync.lastSyncAt).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })}`
            : "Станции, плейлисты с обложками, прогресс, статистика и оформление";

  return (
    <>
      <SettingGroup title="Аккаунт">
        <div className="flex items-center gap-4 p-4">
          <Avatar user={user} size={64} />
          <div className="min-w-0 flex-1">
            <div className="font-display text-lg font-bold tracking-tight">{user?.displayName ?? "Гостевой режим"}</div>
            <div className="text-sm text-muted">
              {user ? `@${user.login}` : "Данные хранятся без аккаунта. Войдите или создайте профиль, чтобы разделить каталоги или синхронизировать устройства."}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 p-4 pt-2">
          {user ? (
            <>
              <button className="btn btn-tint btn-sm" onClick={onAccount}>Профиль</button>
              {guestInfo.stations > 0 && (
                <button className="btn btn-ghost btn-sm" onClick={() => void handleCopyGuest()}>
                  Перенести гостевые ({guestInfo.stations})
                </button>
              )}
              <button
                className="btn btn-danger btn-sm"
                onClick={() => {
                  void auth.signOut().then(() => toast("Вы вышли из аккаунта", "info"));
                }}
              >
                Выйти
              </button>
            </>
          ) : (
            <button className="btn btn-tint" onClick={onAuth}>Войти или создать профиль</button>
          )}
        </div>
      </SettingGroup>

      <SettingGroup title="Облако" hint="Облако не обязательно: без аккаунта всё работает локально, а перенос всегда доступен через JSON-копию.">
        <SettingRow icon={Cloud} title="Полная синхронизация" desc={syncDesc}>
          <Toggle
            checked={sync.auto && !!user && cloudCapable}
            disabled={!cloudCapable}
            onChange={(v) => (user ? setAutoSync(v) : onAuth())}
            label="Автоматическая синхронизация"
          />
        </SettingRow>
        {cloudCapable && user && (
          <SettingRow title="Обмен вручную" desc="Мгновенная синхронизация документов или резервный снимок" stack>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-tint btn-sm" disabled={!online || busy || sync.phase === "syncing"} onClick={() => void handleSyncNow()}>
                {busy || sync.phase === "syncing" ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Синхронизировать
              </button>
              <button className="btn btn-ghost btn-sm" disabled={!online || busy} onClick={() => void handlePush()}>В облако</button>
              <button className="btn btn-ghost btn-sm" disabled={!online || busy} onClick={() => void handlePull()}>Из облака</button>
            </div>
          </SettingRow>
        )}
        <SettingRow icon={Download} title="Скачанная музыка" desc="Скачанные аудиофайлы остаются на своём устройстве: в облако уходят названия, обложки и списки треков.">
          <span className="tag tag-ok">Метаданные</span>
        </SettingRow>
        {(sync.phase === "setup" || sync.readiness?.docs === false) && (
          <SettingRow icon={Database} title="Подготовить сервер" desc="Один раз выполните SQL (supabase/schema.sql) в панели Supabase" stack>
            <pre className="relative overflow-x-auto rounded-xl border border-line bg-surface-2 p-3.5 font-mono text-xs leading-relaxed text-ink" aria-label="SQL для синхронизации">
              {SYNC_DOCS_SQL}
              <button
                className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-lg bg-surface hover:bg-tint-soft"
                aria-label="Копировать"
                onClick={() =>
                  navigator.clipboard
                    .writeText(SYNC_DOCS_SQL)
                    .then(() => toast("SQL скопирован", "ok"))
                    .catch(() => toast("Не удалось скопировать", "error"))
                }
              >
                <Copy size={14} />
              </button>
            </pre>
          </SettingRow>
        )}
      </SettingGroup>
    </>
  );
}

/* ----------------------------- Оформление ----------------------------- */
/** Свёрнутые блоки «Тонкая настройка» текущей секции: поиск настроек раскрывает их, чтобы доскроллить до строки. */
const advancedRevealers = new Set<() => void>();
function revealAdvanced() {
  advancedRevealers.forEach((f) => f());
}

/** Нишевые регуляторы, спрятанные за «Тонкая настройка»: основные — сразу на виду. */
function Advanced({ children, label = "Тонкая настройка" }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const reveal = () => setOpen(true);
    advancedRevealers.add(reveal);
    return () => {
      advancedRevealers.delete(reveal);
    };
  }, []);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="mt-0.5 flex items-center gap-1.5 rounded-lg px-1 py-1.5 text-[13px] font-semibold text-muted transition hover:text-ink"
      >
        <ChevronDown size={15} className={cn("transition-transform duration-200", open && "rotate-180")} />
        {label}
      </button>
      {open && children}
    </div>
  );
}

function Appearance() {
  const ap = useAppearance();
  const activeDynPal = useDynamicPalette();
  const dynStatus = useDynamicBgStatus();

  const statusBadgeText =
    dynStatus.state === "frozen"
      ? "Заморожен в фоне · 0% GPU"
      : dynStatus.state === "eco-bg"
        ? `Эко-фон · ${dynStatus.fps} FPS`
        : ap.dynamicBgQuality === "auto"
          ? `Авто: ${dynStatus.tierLabel} · ${dynStatus.fps} FPS`
          : `${dynStatus.tierLabel} · ${dynStatus.fps} FPS`;

  return (
    <>
      <SettingGroup title="Динамический фон">
        <SettingRow
          icon={Sparkles}
          title="Динамический фон"
          desc="Аудио-реактивный WebGL-холст с плавным перетеканием цветов под музыку, касания и тему интерфейса — на фоне приложения и в полноэкранном плеере."
        >
          <Toggle
            checked={ap.dynamicBg}
            onChange={(v) => setAppearance({ dynamicBg: v })}
            label="Динамический фон"
          />
        </SettingRow>

        <SettingRow
          title="Сцена визуализации"
          desc={
            ap.dynamicBg
              ? "Превью живые: наведите на карточку, чтобы посмотреть сцену в движении. Нажмите, чтобы выбрать."
              : "Фон сейчас выключен, поэтому превью статичны. Нажмите на сцену — динамический фон включится с ней."
          }
          stack
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {DYNAMIC_BG_SCENES.map((sc, idx) => {
              const selected = ap.dynamicBgScene === sc.id;
              return (
                <button
                  type="button"
                  key={sc.id}
                  onClick={() => setAppearance({ dynamicBg: true, dynamicBgScene: sc.id })}
                  aria-pressed={ap.dynamicBg && selected}
                  className={cn(
                    "group relative flex flex-col overflow-hidden rounded-2xl border p-2.5 text-left transition active:scale-[0.985]",
                    ap.dynamicBg && selected
                      ? "border-ink bg-tint-soft shadow-[0_12px_28px_-14px_rgb(0_0_0/0.28)]"
                      : "border-line bg-surface/70 hover:border-ink/40 hover:bg-surface-2/70"
                  )}
                >
                  <div className="relative aspect-[16/9] w-full overflow-hidden rounded-xl border border-black/10 dark:border-white/10">
                    <DynamicBackground
                      variant="preview"
                      scene={sc.id}
                      palette={activeDynPal}
                      pulsarShape={ap.dynamicBgPulsarShape}
                      demoPulse
                      className="absolute inset-0"
                    />
                    <div className="pointer-events-none absolute inset-x-2.5 top-2.5 flex items-center justify-between gap-2">
                      <span className="rounded-full bg-black/55 px-2 py-0.5 text-[0.65rem] font-bold tracking-wide text-white backdrop-blur-md">
                        0{idx + 1} · {sc.badge}
                      </span>
                      {ap.dynamicBg && selected && (
                        <span className="grid h-6 w-6 place-items-center rounded-full bg-tint text-tint-ink shadow">
                          <Check size={13} strokeWidth={3} />
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between gap-2 px-0.5">
                    <span className="font-display text-sm font-bold tracking-tight">{sc.name}</span>
                    {!ap.dynamicBg && selected && (
                      <span className="text-[0.68rem] font-semibold text-muted">Нажмите, чтобы включить</span>
                    )}
                  </div>
                  <p className="mt-1 px-0.5 text-xs leading-relaxed text-muted">{sc.desc}</p>
                </button>
              );
            })}
          </div>
        </SettingRow>

        {ap.dynamicBgScene === "pulsar" && (
          <SettingRow
            title="Форма 3D-облака «Пульсар»"
            desc="В режиме «Авто» частицы плавно перетекают между сферой, спиральной галактикой и торическим узлом (также работает двойной клик в полном плеере)"
            stack
          >
            <Segmented
              className="w-full sm:w-auto"
              value={ap.dynamicBgPulsarShape}
              onChange={(v) => setAppearance({ dynamicBgPulsarShape: v as PulsarShapeMode })}
              options={[
                { id: "auto", label: "Автоморфинг" },
                { id: "sphere", label: "Сфера" },
                { id: "galaxy", label: "Галактика" },
                { id: "torus", label: "Тор-узел" },
              ]}
            />
          </SettingRow>
        )}

        <Advanced>
        <SettingRow
          title="Палитра динамического фона"
          desc="Плавный кроссфейд оттенков шейдера и элементов интерфейса. «По станции» автоматически перекрашивает фон при переключении радиостанций и смене светлой/тёмной темы."
          stack
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <button
              type="button"
              onClick={() => setAppearance({ dynamicBgPalette: "station" })}
              aria-pressed={ap.dynamicBgPalette === "station"}
              className={cn(
                "flex items-center gap-2.5 rounded-xl border p-2 text-left transition active:scale-95",
                ap.dynamicBgPalette === "station" ? "border-ink bg-tint-soft" : "border-line hover:bg-surface-2"
              )}
            >
              <span
                className="h-7 w-7 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/15"
                style={{
                  background:
                    "conic-gradient(from 0deg, oklch(.78 .17 0), oklch(.78 .17 90), oklch(.78 .17 180), oklch(.78 .17 270), oklch(.78 .17 360))",
                }}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-bold">По станции</span>
                <span className="block truncate text-[0.65rem] text-muted">Авто · со сменой темы</span>
              </span>
            </button>

            {DYNAMIC_BG_PALETTES.map((pal) => {
              const active = ap.dynamicBgPalette === pal.id;
              return (
                <button
                  type="button"
                  key={pal.id}
                  onClick={() => setAppearance({ dynamicBgPalette: pal.id })}
                  aria-pressed={active}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl border p-2 text-left transition active:scale-95",
                    active ? "border-ink bg-tint-soft" : "border-line hover:bg-surface-2"
                  )}
                >
                  <span
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-full ring-1 ring-black/10 dark:ring-white/15"
                    style={{
                      background: `linear-gradient(135deg, ${pal.bg} 22%, ${pal.primary} 60%, ${pal.secondary})`,
                    }}
                  >
                    {active && <Check size={13} strokeWidth={3} className={pal.isLight ? "text-slate-900" : "text-white"} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold">{pal.name}</span>
                    <span className="block truncate text-[0.65rem] text-muted">
                      {pal.isLight ? "Светлая" : "Тёмная"} · {pal.hint}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </SettingRow>

        <SettingRow
          title="Синхронизация с темой интерфейса"
          desc="При выборе палитры плавно переключать светлый/тёмный режим, стеклянные карточки и акцентный цвет кнопок"
        >
          <Toggle
            checked={ap.dynamicBgSyncTheme}
            onChange={(v) => setAppearance({ dynamicBgSyncTheme: v })}
            label="Синхронизация с темой интерфейса"
          />
        </SettingRow>

        <SettingRow
          title="Частота кадров фона"
          desc="«Авто» выбирает 30 или 60 FPS в зависимости от нагрузки."
          stackMobile
        >
          <Segmented
            ariaLabel="Частота кадров фона"
            value={String(ap.dynamicBgFps)}
            onChange={(v) => setAppearance({ dynamicBgFps: v === "60" ? 60 : v === "30" ? 30 : "auto" })}
            options={[
              { id: "auto", label: "Авто" },
              { id: "30", label: "30 FPS" },
              { id: "60", label: "60 FPS" },
            ]}
          />
        </SettingRow>

        {ap.dynamicBg && (
          <>
            <SettingRow
              title="Качество и энергосбережение"
              desc="В режиме «Авто» фон подстраивает детализацию под выбранную частоту кадров. В скрытой вкладке отрисовка останавливается."
              stack
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <Segmented
                  className="w-full sm:w-auto"
                  value={ap.dynamicBgQuality}
                  onChange={(v) => setAppearance({ dynamicBgQuality: v as DynamicBgQuality })}
                  options={[
                    { id: "auto", label: "Авто (по FPS)" },
                    { id: "high", label: "Высокое" },
                    { id: "medium", label: "Среднее" },
                    { id: "low", label: "Эко" },
                  ]}
                />
                <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 py-1 text-xs font-semibold text-muted tnum">
                  <Activity size={13} className="text-accent" />
                  {statusBadgeText}
                </span>
              </div>
            </SettingRow>

            <SettingRow
              title="Где показывать"
              desc="В полноэкранном плеере также доступны кнопки «Режим погружения» (H) и «Во весь экран» (F)"
              stack
            >
              <Segmented
                className="w-full sm:w-auto"
                value={ap.dynamicBgScope}
                onChange={(v) => setAppearance({ dynamicBgScope: v as DynamicBgScope })}
                options={[
                  { id: "everywhere", label: "Везде: фон и плеер" },
                  { id: "stage", label: "Только в полном плеере" },
                ]}
              />
            </SettingRow>

        <SettingRow
          title="Размытость стекла"
          desc="Насколько сильно живой фон просвечивает сквозь карточки, панели и модальные окна. Меньше размытие — выше скорость на слабых устройствах."
          stack
        >
              <div className="flex items-center gap-3">
                <span className="text-xs text-muted">Резко</span>
                <Slider
                  label="Размытость стекла интерфейса"
                  value={ap.dynamicBgBlur}
                  min={0}
                  max={100}
                  onChange={(v) => setAppearance({ dynamicBgBlur: v })}
                />
                <span className="w-10 shrink-0 text-right text-xs font-bold tnum">
                  {ap.dynamicBgBlur}%
                </span>
              </div>
            </SettingRow>
          </>
        )}
        </Advanced>
      </SettingGroup>

      <SettingGroup title="Режим">
        <SettingRow title="Светлая или тёмная" desc="«Системная» следует настройкам устройства" stack>
          <Segmented
            className="w-full sm:w-auto"
            value={ap.mode}
            onChange={(mode) => setAppearance({ mode })}
            options={[
              { id: "light", label: "Светлая", icon: Sun },
              { id: "dark", label: "Тёмная", icon: Moon },
              { id: "system", label: "Системная", icon: Monitor },
            ]}
          />
        </SettingRow>
        <SettingRow title="Цвет интерфейса" desc="По умолчанию интерфейс перекрашивается под играющую станцию. Можно зафиксировать свой оттенок." stack>
          <div className="flex flex-wrap items-center gap-2.5">
            <button onClick={() => setAppearance({ accentHue: null })} className={cn("chip", ap.accentHue === null && "is-on")}>
              <span className="h-4 w-4 rounded-full" style={{ background: "conic-gradient(from 0deg, oklch(.8 .16 0), oklch(.8 .16 90), oklch(.8 .16 180), oklch(.8 .16 270), oklch(.8 .16 360))" }} /> По станции
            </button>
            {ACCENT_PRESETS.map((a) => (
              <button
                key={a.hue}
                onClick={() => setAppearance({ accentHue: a.hue })}
                aria-label={a.name}
                title={a.name}
                aria-pressed={ap.accentHue === a.hue}
                className={cn("grid h-9 w-9 place-items-center rounded-full ring-2 ring-offset-2 ring-offset-surface transition-all duration-300 hover:scale-110 active:scale-90", ap.accentHue === a.hue ? "ring-ink" : "ring-transparent")}
                style={{ background: `oklch(0.84 0.17 ${a.hue})`, transitionTimingFunction: "var(--spring)" }}
              >
                {ap.accentHue === a.hue && <Check size={16} strokeWidth={3} style={{ color: `oklch(0.2 0.05 ${a.hue})` }} />}
              </button>
            ))}
          </div>
        </SettingRow>
        <SettingRow title="Окрашивать по станции" desc="Плавная смена цвета при переключении станций">
          <Toggle checked={ap.tintByStation} onChange={(v) => setAppearance({ tintByStation: v })} label="Окрашивать по станции" />
        </SettingRow>
      </SettingGroup>
      <Advanced>
      <SettingGroup title="Форма и размер">
        <SettingRow title="Скругления" desc="Карточки, кнопки и обложки" stack>
          <Segmented
            className="w-full sm:w-auto"
            value={String(ap.radius)}
            onChange={(v) => setAppearance({ radius: Number(v) as 0.5 | 1 | 1.5 })}
            options={[
              { id: "0.5", label: "Острые" },
              { id: "1", label: "Мягкие" },
              { id: "1.5", label: "Круглые" },
            ]}
          />
        </SettingRow>
        <SettingRow title="Размер интерфейса" desc="Масштаб всего текста и отступов" stack>
          <Segmented
            className="w-full sm:w-auto"
            value={String(ap.fontSize)}
            onChange={(v) => setAppearance({ fontSize: Number(v) as 15 | 16 | 17 })}
            options={[
              { id: "15", label: "Компактный" },
              { id: "16", label: "Стандарт" },
              { id: "17", label: "Крупный" },
            ]}
          />
        </SettingRow>
        <SettingRow title="Меньше анимаций" desc="Экономит батарею и убирает движение">
          <Toggle checked={ap.reduceMotion} onChange={(v) => setAppearance({ reduceMotion: v, reduceMotionTouched: true })} label="Меньше анимаций" />
        </SettingRow>
      </SettingGroup>
      </Advanced>
      <SettingGroup title="Плеер">
        <SettingRow title="Движение обложки" desc="Что происходит вокруг обложки, пока играет музыка" stack>
          <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
            {(
              [
                ["rings", "Кольца", "Расходящиеся волны"],
                ["drift", "Дрейф", "Плавающий цвет"],
                ["still", "Тишина", "Без движения"],
              ] as const
            ).map(([id, l, d]) => (
              <button
                key={id}
                onClick={() => setAppearance({ artMotion: id })}
                aria-pressed={ap.artMotion === id}
                className={cn("min-w-0 rounded-2xl border p-2 text-left transition active:scale-95 sm:p-2.5", ap.artMotion === id ? "border-ink bg-tint-soft" : "border-line hover:bg-surface-2")}
              >
                <div className="relative">
                  <div data-art={id} className="art aspect-[4/3] w-full !rounded-xl" data-playing="true" style={{ ["--h" as string]: "var(--tint-h)" }}>
                    {id === "rings" && [0, 1, 2].map((i) => <span key={i} className="art-ring !block" style={{ ["--i" as string]: i }} />)}
                    {id === "drift" && (
                      <>
                        <span className="art-blob a !block" />
                        <span className="art-blob b !block" />
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-2 truncate text-xs font-bold sm:text-sm">{l}</div>
                <div className="line-clamp-2 text-[0.68rem] leading-tight text-muted sm:text-xs">{d}</div>
              </button>
            ))}
          </div>
        </SettingRow>
      </SettingGroup>
    </>
  );
}

/* -------------------------------- Плеер -------------------------------- */
function Playback({ onEqualizer }: { onEqualizer: () => void }) {
  const pl = usePlayer();
  const prefs = useAppPrefs();
  const [auddKey, setAuddKey] = useState(() => getAuddToken());

  return (
    <>
      <SettingGroup title="Воспроизведение">
        <SettingRow
          title="Плавный кроссфейд станций"
          desc={
            pl.crossfadeSec > 0
              ? `При переключении новая станция мягко вступает поверх предыдущей за ${pl.crossfadeSec} с без резкого обрыва`
              : "Выключен — станции переключаются мгновенно без наложения"
          }
          stack
        >
          <Segmented
            className="w-full sm:w-auto"
            value={String(pl.crossfadeSec)}
            onChange={(v) => player.setCrossfade(Number(v))}
            options={[
              { id: "0", label: "Выкл" },
              { id: "1.5", label: "1.5 с" },
              { id: "2.5", label: "2.5 с" },
              { id: "4", label: "4 с" },
              { id: "6", label: "6 с" },
            ]}
          />
        </SettingRow>

        <SettingRow
          title="Машина времени прямого эфира"
          desc="Кольцевой буфер до 90 секунд: отматывайте живой эфир на −15/−30 с и мгновенно распознавайте песню. Выключите, если нужен минимальный расход трафика и простое подключение к потоку"
        >
          <Toggle
            checked={pl.timeMachine}
            onChange={(v) => player.setTimeMachine(v)}
            label="Машина времени прямого эфира"
          />
        </SettingRow>

        <SettingRow
          title="Скорость выпусков и подкастов"
          desc={`Ускорение и замедление речи с сохранением естественного тембра голоса (сейчас: ${pl.rate}×)`}
          stack
        >
          <Segmented
            className="w-full sm:w-auto"
            value={String(pl.rate)}
            onChange={(v) => player.setRate(Number(v))}
            options={[
              { id: "0.75", label: "0.75×" },
              { id: "1", label: "1×" },
              { id: "1.25", label: "1.25×" },
              { id: "1.5", label: "1.5×" },
              { id: "1.75", label: "1.75×" },
              { id: "2", label: "2×" },
            ]}
          />
        </SettingRow>

        <SettingRow title="Экономия трафика" desc="HLS — самое низкое качество, меньший буфер, без опроса метаданных и буфера перемотки">
          <Toggle checked={pl.dataSaver} onChange={(v) => player.setDataSaver(v)} label="Экономия трафика" />
        </SettingRow>
        <Advanced>
        <SettingRow title="Не переключать автоматически" desc="При сбое трека или подборки показывать ошибку с кнопкой «Повторить», а не молча листать список">
          <Toggle checked={pl.noAutoSkip} onChange={(v) => player.setNoAutoSkip(v)} label="Не переключать автоматически" />
        </SettingRow>
        <SettingRow title="Не гасить экран" desc={wakeSupported ? "Пока играет эфир, экран не засыпает: удобно для настольного режима" : "Браузер не поддерживает Screen Wake Lock"}>
          <Toggle checked={prefs.wake} disabled={!wakeSupported} onChange={(wake) => setAppPrefs({ wake })} label="Не гасить экран" />
        </SettingRow>
        </Advanced>
        <SettingRow title="Автозапуск последней станции" desc="Браузеры часто запрещают автозапуск звука — тогда станция будет ждать нажатия">
          <Toggle checked={prefs.autoplay} onChange={(autoplay) => setAppPrefs({ autoplay })} label="Автозапуск последней станции" />
        </SettingRow>
        <SettingRow title="Таймер сна" desc="Включается в полноэкранном плеере; звук плавно затихает последние 20 секунд." />
      </SettingGroup>
      <SettingGroup title="Звук и распознавание">
        <SettingRow icon={Activity} title="Эквалайзер" desc="10 полос, профили, предусиление и режим сравнения A/B" stackMobile>
          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <button className="btn btn-ghost btn-sm" onClick={onEqualizer} aria-label="Настроить эквалайзер">Настроить</button>
            <Toggle checked={pl.equalizer.enabled} onChange={(enabled) => player.updateEqualizer({ ...pl.equalizer, enabled })} label="Включить эквалайзер" />
          </div>
        </SettingRow>
        <SettingRow
          title="Резервный ключ AudD (необязательно)"
          desc="Встроенное распознавание треков Shazam работает сразу и бесплатно без ключей. При желании можно указать API-токен audd.io как дополнительный резервный движок."
          stack
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              value={auddKey}
              onChange={(e) => setAuddKey(e.target.value)}
              placeholder="Токен audd.io (необязательно)"
              className="field flex-1 text-sm"
            />
            <button
              type="button"
              className="btn btn-ghost btn-sm shrink-0"
              onClick={() => {
                setAuddToken(auddKey);
                toast(auddKey.trim() ? "Ключ AudD сохранён" : "Ключ AudD очищен", "ok");
              }}
            >
              Сохранить
            </button>
          </div>
        </SettingRow>
      </SettingGroup>
      <SettingGroup title="Приложение">
        <SettingRow title="Стартовый раздел" desc="Открывать при запуске" stackMobile>
          <Select label="Стартовый раздел" value={prefs.startTab} onChange={(v) => setAppPrefs({ startTab: v as Tab })} className="w-full sm:w-44">
            <option value="home">Главная</option>
            <option value="catalog">Каталог</option>
            <option value="playlists">Плейлисты</option>
            <option value="discover">Слушать</option>
            <option value="stats">Статистика</option>
            <option value="tracks">Треки</option>
            <option value="settings">Настройки</option>
          </Select>
        </SettingRow>
      </SettingGroup>
    </>
  );
}

/* ---------------------------- Без интернета ---------------------------- */
function Offline({ onShowOffline, onShowRecovery }: SettingsProps) {
  const res = useResilience();
  const pl = usePlayer();
  const activeAmbientScene = pl.fallback?.kind === "ambient" ? (pl.fallback.scene as SceneId | undefined) : undefined;
  const volPct = Math.round(res.volume * 100);

  const recoveryOptions: [RecoveryMode, string, string][] = [
    ["ask", "Спросить", "Покажем окно выбора"],
    ["return", "В эфир", "Сразу вернёмся к станции"],
    ["stay", "Остаться", "Доиграем офлайн до конца"],
  ];

  const handleSceneClick = (id: SceneId) => {
    setResilience({ scene: id });
    if (activeAmbientScene === id && pl.status === "playing") {
      player.stop();
    } else {
      void resilience.startManual(id);
    }
  };

  return (
    <>
      <SettingGroup title="Что произойдёт при обрыве">
        <SettingRow
          title="При потере связи"
          desc="Если есть скачанные плейлисты — приложение предложит их, а если нет — мягко запустит генеративный эмбиент без интернета."
        />
        <SettingRow title="Когда интернет вернётся" desc="Что делать, когда связь снова появилась" stack>
          <div className="grid gap-2 sm:grid-cols-3">
            {recoveryOptions.map(([id, t, d]) => (
              <button
                key={id}
                onClick={() => setResilience({ recovery: id })}
                aria-pressed={res.recovery === id}
                className={cn("rounded-2xl border p-3 text-left transition active:scale-[0.97]", res.recovery === id ? "border-ink bg-tint-soft" : "border-line hover:bg-surface-2")}
              >
                <div className="flex items-center justify-between text-sm font-bold">
                  {t}
                  {res.recovery === id && <Check size={16} />}
                </div>
                <div className="mt-1 text-xs leading-snug text-muted">{d}</div>
              </button>
            ))}
          </div>
        </SettingRow>
        {(onShowOffline || onShowRecovery) && (
          <SettingRow title="Посмотреть окна" desc="Предпросмотр уведомлений о потере и возвращении связи" stackMobile>
            <div className="flex flex-wrap gap-2">
              {onShowOffline && <button className="btn btn-ghost btn-sm" onClick={onShowOffline}>Пропал</button>}
              {onShowRecovery && <button className="btn btn-ghost btn-sm" onClick={onShowRecovery}>Вернулся</button>}
            </div>
          </SettingRow>
        )}
      </SettingGroup>

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="eyebrow" data-setting="Сцены эмбиента">Сцены эмбиента (нажмите, чтобы послушать)</div>
          <button
            className={cn("chip !h-7 !text-xs", res.scene === "auto" && "is-on")}
            onClick={() => setResilience({ scene: "auto" })}
          >
            Авто по жанру станции
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
          {SCENES.map((s, i) => {
            const playingThis = activeAmbientScene === s.id && pl.status === "playing";
            const selected = res.scene === s.id;
            return (
              <button
                key={s.id}
                onClick={() => handleSceneClick(s.id)}
                aria-pressed={selected || playingThis}
                className={cn(
                  "hero-soft rise relative overflow-hidden rounded-3xl p-3.5 text-left transition active:scale-95",
                  (selected || playingThis) && "ring-2 ring-ink ring-offset-2 ring-offset-bg"
                )}
                style={{ ["--h" as string]: SCENE_HUES[s.id] ?? 195, ["--i" as string]: i }}
              >
                <div className="rings-bg absolute inset-0 opacity-70" />
                <div className="relative">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-current/10">
                    {playingThis ? <Eq active className="!h-3.5" /> : selected ? <Pause size={14} className="opacity-70" /> : <Play size={14} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
                  </span>
                  <div className="mt-5 text-sm font-bold">{s.title}</div>
                  <div className="mt-0.5 line-clamp-2 text-xs leading-snug opacity-70">{s.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <SettingGroup>
        <SettingRow title="Громкость эмбиента" desc={`${volPct}%`} stack>
          <Slider label="Громкость эмбиента" value={volPct} onChange={(v) => setResilience({ volume: v / 100 })} />
        </SettingRow>
      </SettingGroup>
    </>
  );
}

/* -------------------------------- Данные -------------------------------- */
function Data({ stations, playlists = [], online, onClearStations }: SettingsProps) {
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [checking, setChecking] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<null | "history" | "all">(null);
  const [withStats, setWithStats] = useState(true);
  const [busyImport, setBusyImport] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const offlineRows = useOfflineItems();
  const offlineTracks = useMemo(() => offlineLibrary(stations, playlists, offlineRows), [stations, playlists, offlineRows]);
  const totalOfflineBytes = useMemo(() => offlineRows.reduce((a, r) => a + r.size, 0), [offlineRows]);

  const checkAll = async () => {
    if (!stations.length || checking != null) return;
    setChecking(0);
    try {
      const { done, bad } = await checkStations(stations, (prog) => setChecking(Math.round((prog.done / Math.max(1, prog.total)) * 100)));
      const ok = done - bad;
      toast(`Проверено: ${ok} отвечают${bad ? `, ${bad} нет` : ""}`, bad ? "info" : "ok");
    } catch {
      toast("Не удалось завершить проверку", "error");
    } finally {
      setChecking(null);
    }
  };

  const handleExportJson = async () => {
    try {
      const json = await exportJSON(withStats);
      download(`pocket-radio-backup-${new Date().toISOString().slice(0, 10)}.json`, json, "application/json");
      toast("Резервная копия сохранена", "ok");
    } catch {
      toast("Не удалось сформировать копию", "error");
    }
  };

  const handleExportM3U = () => {
    if (!stations.length) {
      toast("В каталоге пока нет станций", "info");
      return;
    }
    download("pocket-radio.m3u", exportM3U(stations), "audio/x-mpegurl");
    toast("M3U сохранён", "ok");
  };

  const handleUrlImport = async () => {
    if (!url.trim() || busyImport) return;
    setBusyImport(true);
    try {
      await importUrl(url.trim());
      setUrl("");
    } finally {
      setBusyImport(false);
    }
  };

  const handleTextImport = async () => {
    if (!text.trim() || busyImport) return;
    setBusyImport(true);
    try {
      await importText(text, "текст");
      setText("");
    } finally {
      setBusyImport(false);
    }
  };

  const bad = stations.filter((s) => s.health && !s.health.ok);

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept=".json,.m3u,.m3u8,.pls"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importFile(f);
          e.currentTarget.value = "";
        }}
      />

      <SettingGroup title="Резервная копия и экспорт">
        <SettingRow icon={Download} title="Скачать резервную копию" desc="JSON — каталог, плейлисты и прогресс; скачанное аудио в копию не входит" stackMobile>
          <div className="flex gap-2">
            <button className="btn btn-tint btn-sm" onClick={() => void handleExportJson()}>JSON</button>
            <button className="btn btn-ghost btn-sm" onClick={handleExportM3U}>M3U</button>
          </div>
        </SettingRow>
        <SettingRow title="Экспорт со статистикой" desc="Добавить историю прослушивания в JSON">
          <Toggle checked={withStats} onChange={setWithStats} label="Экспорт со статистикой" />
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Импорт">
        <SettingRow icon={FileUp} title="Из файла" desc="Файлы .json, .m3u, .m3u8, .pls. Дубликаты по адресу пропускаются.">
          <button className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()}>Выбрать</button>
        </SettingRow>
        <SettingRow icon={Link2} title="По ссылке" desc="Адрес M3U/PLS/JSON-плейлиста в интернете (нужен CORS на сервере)." stack>
          <div className="flex gap-2">
            <input className="input" aria-label="Импортировать по ссылке" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void handleUrlImport()} />
            <button className="btn btn-tint shrink-0" disabled={!url.trim() || busyImport} onClick={() => void handleUrlImport()}>Импорт</button>
          </div>
        </SettingRow>
        <SettingRow title="Из текста" desc="Вставьте содержимое M3U, PLS или JSON." stack>
          <div className="space-y-2">
            <textarea className="input font-mono text-xs" placeholder="#EXTM3U…" value={text} onChange={(e) => setText(e.target.value)} />
            <button className="btn btn-tint btn-sm" disabled={!text.trim() || busyImport} onClick={() => void handleTextImport()}>Импортировать</button>
          </div>
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Здоровье станций">
        <SettingRow icon={Stethoscope} title="Проверка доступности" desc={`${stations.length} станций · не отвечают: ${bad.length}`}>
          <button className="btn btn-ghost btn-sm relative overflow-hidden" disabled={!online || !stations.length || checking != null} onClick={() => void checkAll()}>
            {checking != null && <i className="absolute inset-y-0 left-0 bg-tint/60 transition-[width]" style={{ width: `${checking}%` }} />}
            <span className="relative">{checking != null ? `${checking}%` : "Проверить все"}</span>
          </button>
        </SettingRow>
        {bad.map((s) => (
          <div key={s.id} className="flex items-center gap-3 px-4 py-3">
            <Cover s={s} size={40} radius={26} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{s.name}</div>
              <div className="text-xs text-bad">{s.health?.msg || "Не отвечает"}</div>
            </div>
            <button
              className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-bad/10 hover:text-bad"
              aria-label="Удалить станцию"
              onClick={() => void deleteStation(s.id).then(() => toast(`«${s.name}» удалена`, "info"))}
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </SettingGroup>

      <SettingGroup title="Офлайн-аудио">
        <SettingRow icon={HardDrive} title="Доступно офлайн" desc={`${offlineRows.length} записей · ${fmtBytes(totalOfflineBytes)}`}>
          <span />
        </SettingRow>
        {offlineTracks.slice(0, 12).map((row) => (
          <div key={row.station.id} className="flex items-center gap-3 px-4 py-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-ok/12 text-ok">
              <Download size={17} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{row.station.name}</div>
              <div className="text-xs text-muted">
                {fmtBytes(row.size)}
                {row.album ? ` · ${row.album}` : ""}
              </div>
            </div>
            <button
              className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-bad/10 hover:text-bad"
              aria-label="Удалить из кэша"
              onClick={() => void removeVod(row.station).then(() => toast("Удалено из офлайн-кэша", "info"))}
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </SettingGroup>

      <SettingGroup title="Очистка">
        <SettingRow title="Очистить историю" desc="Удалит сессии, ошибки и счётчики прослушивания. Станции останутся.">
          <button className="btn btn-danger btn-sm" onClick={() => setConfirm("history")}>Очистить</button>
        </SettingRow>
        <SettingRow title="Удалить все станции" desc="Каталог, избранное и загрузки станций">
          <button className="btn btn-danger btn-sm" aria-label="Удалить все станции" onClick={() => setConfirm("all")}>
            <Trash2 size={15} /> Удалить
          </button>
        </SettingRow>
      </SettingGroup>

      <ConfirmDialog
        open={confirm === "history"}
        onClose={() => setConfirm(null)}
        title="Очистить историю?"
        text="Статистика прослушивания будет сброшена. Станции и плейлисты останутся."
        confirm="Очистить"
        onConfirm={() => void clearHistory().then(() => toast("История очищена", "info"))}
      />
      <ConfirmDialog
        open={confirm === "all"}
        onClose={() => setConfirm(null)}
        title="Удалить все станции?"
        text="Каталог станет пустым — вернуться к стартовому набору можно в «Каталоге» через «Быстрый старт»."
        onConfirm={() => {
          onClearStations();
          toast("Каталог очищен", "info");
        }}
      />
    </>
  );
}

/* ------------------------------- Устройство ------------------------------- */
function Device({ onShortcuts }: SettingsProps) {
  const inst = useInstall();
  const [persist, setPersist] = useState(false);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [hlsJsOk, setHlsJsOk] = useState<boolean>(typeof MediaSource !== "undefined");

  useEffect(() => {
    void storageEstimate().then(setStorage);
    if (navigator.storage?.persisted) {
      void navigator.storage.persisted().then(setPersist).catch(() => undefined);
    }
    void import("hls.js/light").then((m) => setHlsJsOk(m.default.isSupported())).catch(() => undefined);
  }, []);

  const togglePersist = async (want: boolean) => {
    if (!want || !navigator.storage?.persist) return;
    try {
      const granted = await navigator.storage.persist();
      setPersist(granted);
      toast(granted ? "Браузер защитил данные от автоочистки" : "Браузер оставил управление памятью за собой", granted ? "ok" : "info");
    } catch {
      toast("Не удалось запросить защиту хранилища", "error");
    }
  };

  const handleInstall = () => {
    if (inst.canInstall) {
      void inst.install();
    } else if (inst.installed) {
      toast("Приложение уже установлено", "ok");
    } else {
      toast(installManualHint(), "info", copyAddressAction());
    }
  };

  const pct = storage && storage.quota > 0 ? Math.min(100, Math.max(2, Math.round((storage.usage / storage.quota) * 100))) : 0;

  const w = typeof window !== "undefined" ? (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }) : {};
  const hasWebAudio = !!(w.AudioContext || w.webkitAudioContext);
  const probeAudio = typeof Audio !== "undefined" ? new Audio() : null;
  const nativeHls = !!probeAudio?.canPlayType("application/vnd.apple.mpegurl");
  const hasHls = nativeHls || hlsJsOk;
  const hasSw = typeof navigator !== "undefined" && "serviceWorker" in navigator;
  const hasIdb = typeof indexedDB !== "undefined";
  const hasMediaSession = typeof navigator !== "undefined" && "mediaSession" in navigator;

  const checks: [string, boolean, string][] = [
    ["Web Audio", hasWebAudio, hasWebAudio ? "10-полосный эквалайзер и эмбиент доступны" : "Недоступно в этом браузере"],
    ["HLS", hasHls, nativeHls ? "Нативная поддержка браузера" : hasHls ? "Через движок hls.js" : "Потоки .m3u8 не поддерживаются"],
    ["Service Worker & Cache", hasSw && cacheSupported(), hasSw ? "Офлайн-оболочка и аудиокэш активны" : "Офлайн-режим ограничен"],
    ["IndexedDB", hasIdb, "Каталог, плейлисты и статистика сохраняются"],
    ["Media Session", hasMediaSession, "Кнопки управления на экране блокировки и в наушниках"],
    ["Wake Lock", wakeSupported, wakeSupported ? "Удержание экрана активно" : "Экран может гаснуть по системному таймеру"],
  ];

  return (
    <>
      <SettingGroup title="Установка">
        <SettingRow
          icon={MonitorDown}
          title="На домашний экран"
          desc={inst.installed ? "Уже работает как отдельное приложение" : "Откроется как отдельное приложение, без панели браузера"}
        >
          <button className="btn btn-tint btn-sm" disabled={inst.installed} onClick={handleInstall}>
            {inst.installed ? "Установлено" : "Установить"}
          </button>
        </SettingRow>
        {onShortcuts && (
          <SettingRow icon={Keyboard} title="Горячие клавиши" desc="Пробел, стрелки, M, F, 1–6 и другие сочетания для компьютера">
            <button className="btn btn-ghost btn-sm" onClick={onShortcuts}>Открыть</button>
          </SettingRow>
        )}
      </SettingGroup>

      <SettingGroup title="Хранилище">
        <SettingRow icon={HardDrive} title="Занято места" desc="Каталог, избранное, офлайн-аудио и статистика хранятся на этом устройстве" stack>
          <div>
            <div className="h-2.5 overflow-hidden rounded-full bg-surface-2">
              <i className="block h-full rounded-full bg-tint-strong transition-[width] duration-[1200ms]" style={{ width: `${pct}%`, transitionTimingFunction: "var(--ease)" }} />
            </div>
            <div className="mt-2 flex justify-between text-xs text-muted">
              <span>{storage ? fmtBytes(storage.usage) : "—"}</span>
              <span>{storage && storage.quota ? `из ${fmtBytes(storage.quota)} доступно браузеру` : "квота определяется браузером"}</span>
            </div>
          </div>
        </SettingRow>
        <SettingRow icon={ShieldCheck} title="Защита данных от очистки" desc="Просит браузер не удалять кэш и базу при нехватке места">
          <Toggle checked={persist} disabled={persist} onChange={(v) => void togglePersist(v)} label="Защита данных" />
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Диагностика" hint="Если что-то не работает, начните отсюда: список показывает реальные возможности вашего браузера.">
        {checks.map(([n, ok, d]) => (
          <div key={n} className="flex items-center gap-3 px-4 py-3">
            <span className={cn("grid h-8 w-8 place-items-center rounded-full", ok ? "bg-ok/15 text-ok" : "bg-warn/15 text-warn")}>
              {ok ? <Check size={16} /> : <X size={16} />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">{n}</div>
              <div className="text-xs text-muted">{d}</div>
            </div>
          </div>
        ))}
      </SettingGroup>

      <SettingGroup title="О приложении">
        <SettingRow title="Pocket Radio" desc="Дизайн «Tint» · потоки, подкасты, архивы и офлайн-плеер" />
        <SettingRow icon={RotateCcw} title="Сбросить оформление" desc="Вернёт стандартные тему, стиль и цвета. Станции и аккаунт не затрагиваются.">
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setAppearance({ ...DEFAULT_APPEARANCE });
              toast("Оформление сброшено", "ok");
            }}
          >
            Сбросить
          </button>
        </SettingRow>
      </SettingGroup>
      <div className="hidden">
        <Chip>·</Chip>
        <Field label="·"><span /></Field>
      </div>
    </>
  );
}
