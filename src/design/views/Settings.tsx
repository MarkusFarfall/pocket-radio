import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { cn } from "../../utils/cn";
import { scrollMainToTop } from "../../lib/mainScroll";
import { useOverlayStep } from "../../lib/appHistory";
import { PageHeader } from "../ui/primitives";
import { INDEX, SECTIONS, revealAdvanced, type Section, type SettingsProps } from "./settings/shared";
import { Profile } from "./settings/ProfileSection";
import { Appearance } from "./settings/AppearanceSection";
import { Playback } from "./settings/PlaybackSection";
import { Offline } from "./settings/OfflineSection";
import { Data } from "./settings/DataSection";
import { Device } from "./settings/DeviceSection";
export type { SettingsProps };

export const Settings = memo(function Settings(p: SettingsProps) {
  const [section, setSection] = useState<Section>(p.initialSection ?? "appearance");
  const [mobileOpen, setMobileOpen] = useState(false);
  const closeMobile = useCallback(() => setMobileOpen(false), []);
  useOverlayStep(mobileOpen, closeMobile);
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
      scrollMainToTop("smooth");
    }
  }, [section]);
  const renderSection = (): ReactNode => {
    switch (section) {
      case "profile": return <Profile {...p} />;
      case "appearance": return <Appearance />;
      case "playback": return <Playback onEqualizer={p.onEqualizer} />;
      case "offline": return <Offline {...p} />;
      case "data": return <Data {...p} />;
      case "device": return <Device {...p} />;
    }
  };

  return (
    <div className="space-y-5">
      <div className={cn(mobileOpen && "max-lg:hidden")}>
        <PageHeader eyebrow="Приложение" title="Настройки" />
      </div>
      <div className={cn("relative", mobileOpen && "max-lg:hidden")}>
        <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
        <input className="input has-icon pr-10" placeholder="Найти настройку…" aria-label="Поиск по настройкам" value={q} onChange={(e) => setQ(e.target.value)} />
        {q && (
          <button type="button" className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-surface-2" aria-label="Очистить поиск" onClick={() => setQ("")}>
            <X size={15} />
          </button>
        )}
        {q.trim() && (
          <div className="absolute inset-x-0 top-[calc(100%+0.4rem)] z-30 overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl" style={{ animation: "pop-in .3s var(--spring) both", transformOrigin: "top" }} aria-label="Результаты поиска">
            {hits.length ? (
              hits.slice(0, 7).map(([s, t]) => {
                const sec = SECTIONS.find((x) => x.id === s)!;
                return (
                  <button type="button" key={t} onClick={() => go(s, t)} className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm transition hover:bg-surface-2">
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

      <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-8 xl:grid-cols-[17rem_minmax(0,48rem)] xl:justify-center">
        <nav aria-label="Разделы настроек" className={cn("space-y-1.5 lg:sticky lg:top-3 lg:self-start", mobileOpen && "max-lg:hidden")}>
          {SECTIONS.map((s, i) => (
            <button
              type="button"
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
            {renderSection()}
          </div>
        </div>
      </div>
    </div>
  );
});
