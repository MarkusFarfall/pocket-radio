import { useMemo } from "react";
import type { GlobeStation, Hub, PlayerStatus } from "../types";
import { GENRES } from "../data/hubs";
import { countryName, dayPart, flagEmoji, localTime, plural } from "../data/time";
import { GLASS, cx } from "./cx";

interface Props {
  hub: Hub;
  now: Date;
  stations: GlobeStation[];
  loading: boolean;
  offline: boolean;
  genre: number;
  nowPlayingId: string | null;
  nowPlayingHubId?: number;
  status: PlayerStatus;
  isSaved(id: string): boolean;
  onPlay(s: GlobeStation): void;
  onToggleSave(s: GlobeStation): void;
  /** Открыть модалку «О станции». */
  onStationInfo?(s: GlobeStation): void;
  onRandom(): void;
  onLatitude(dir: 1 | -1): void;
  onRecognize?(): void;
  onClose(): void;
  className?: string;
}

const KIND_ICON = { night: "🌙", dawn: "🌅", day: "☀️", evening: "🌆" } as const;

export function CityCard(p: Props) {
  const { hub } = p;
  const lt = localTime(hub.tz, p.now);
  const part = dayPart(lt.h);

  const list = useMemo(() => {
    if (p.genre < 0) return p.stations;
    const bit = 1 << p.genre;
    return [...p.stations].sort((a, b) => ((b.mask & bit) ? 1 : 0) - ((a.mask & bit) ? 1 : 0));
  }, [p.stations, p.genre]);

  const total = p.genre >= 0 ? hub.genres[p.genre] : Math.max(hub.count, p.stations.length);
  const playingHere = p.nowPlayingHubId === hub.id && p.nowPlayingId != null;
  const current = playingHere ? p.stations.find((s) => s.id === p.nowPlayingId) : undefined;

  return (
    <section aria-label={`Город ${hub.name}`} className={cx("pointer-events-auto flex min-h-0 flex-col overflow-hidden rounded-3xl", GLASS, p.className)} style={{ animation: "globe-card-in .32s cubic-bezier(0.22, 1, 0.36, 1) both" }}>
      {/* шапка */}
      <header className="relative px-5 pb-3 pt-4 max-md:px-4 max-md:pb-2 max-md:pt-3">
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-28 opacity-60"
          style={{ background: "radial-gradient(120% 100% at 0% 0%, color-mix(in srgb, var(--tint) 30%, transparent), transparent 70%)" }}
        />
        <button
          type="button"
          onClick={p.onClose}
          aria-label="Закрыть карточку"
          className="absolute right-3 top-3 z-10 grid h-8 w-8 place-items-center rounded-full text-white/55 transition-colors hover:bg-white/10 hover:text-white outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
        <div className="relative flex items-start gap-3 pr-8">
          <div className="text-[34px] leading-none max-md:text-[26px]" aria-hidden>
            {flagEmoji(hub.cc)}
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-xl font-semibold leading-tight tracking-tight text-white max-md:text-lg">{hub.name}</h2>
            <p className="mt-0.5 truncate text-[13px] text-white/60">
              {countryName(hub.cc)}
              {hub.nameRu && hub.nameEn !== hub.nameRu ? ` · ${hub.nameEn}` : ""}
            </p>
          </div>
        </div>
        <div className="relative mt-3 flex flex-wrap items-center gap-2 text-xs max-md:mt-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-white/85">
            <span aria-hidden>{KIND_ICON[part.kind]}</span>
            <span>{part.label}</span>
            <span className="font-semibold tabular-nums text-white">· {lt.text}</span>
          </span>
          <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 tabular-nums text-white/70">
            {total} {plural(total, "станция", "станции", "станций")}
            {p.genre >= 0 && <span className="text-white/45"> · {GENRES[p.genre].short}</span>}
          </span>
        </div>
      </header>

      {/* быстрые действия */}
      <div className="grid grid-cols-[1fr_auto] gap-2 px-4 pb-3 max-md:pb-2">
        <button
          type="button"
          onClick={p.onRandom}
          className="inline-flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/[0.06] px-3 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/[0.12] outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <span aria-hidden>🎲</span> <span className="max-md:hidden">Случайная волна города</span><span className="md:hidden">Случайная волна</span>
        </button>
        <div className="flex overflow-hidden rounded-2xl border border-white/10 bg-white/[0.06]" role="group" aria-label="Следующий город на этой широте">
          <button
            type="button"
            onClick={() => p.onLatitude(-1)}
            aria-label="Следующий город на этой широте — на запад"
            title="Запад по параллели"
            className="px-3 text-white/75 transition-colors hover:bg-white/10 hover:text-white outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"
          >
            ◀
          </button>
          <span className="w-px bg-white/10" />
          <button
            type="button"
            onClick={() => p.onLatitude(1)}
            aria-label="Следующий город на этой широте — на восток"
            title="Восток по параллели"
            className="px-3 text-white/75 transition-colors hover:bg-white/10 hover:text-white outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"
          >
            ▶
          </button>
        </div>
      </div>
      <p className="-mt-1 px-5 pb-2 text-[11px] text-white/40 max-md:hidden">◀ ▶ — следующий город на этой широте ({Math.abs(hub.lat).toFixed(1)}°{hub.lat >= 0 ? " с.ш." : " ю.ш."})</p>

      {/* список станций */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2 [scrollbar-width:thin]">
        <ul className="space-y-0.5" aria-label="Станции города">
          {list.map((s, i) => {
            const isCur = s.id === p.nowPlayingId;
            const saved = p.isSaved(s.id);
            const gdots = GENRES.filter((_, gi) => s.mask & (1 << gi));
            return (
              <li key={s.id + i}>
                <div className={cx("group flex items-center gap-3 rounded-2xl px-2.5 py-2 transition-colors", isCur ? "bg-[color-mix(in_srgb,var(--tint)_16%,transparent)]" : "hover:bg-white/[0.06]")}>
                  <button
                    type="button"
                    onClick={() => p.onPlay(s)}
                    aria-label={isCur && p.status === "playing" ? `Пауза: ${s.name}` : `Слушать: ${s.name}`}
                    className={cx(
                      "grid h-10 w-10 shrink-0 place-items-center rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70",
                      isCur ? "border-[color:var(--tint)] bg-[color-mix(in_srgb,var(--tint)_30%,transparent)] text-white" : "border-white/15 bg-white/5 text-white/80 group-hover:border-white/30",
                    )}
                  >
                    {isCur && p.status === "buffering" ? (
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                    ) : isCur && p.status === "playing" ? (
                      <span className="eq" aria-hidden>
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : (
                      <svg viewBox="0 0 24 24" className="ml-0.5 h-4 w-4" fill="currentColor" aria-hidden>
                        <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
                      </svg>
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-white">{s.name}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-white/45">
                      {gdots.slice(0, 3).map((g) => (
                        <span key={g.key} className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: g.css }} title={g.label} />
                      ))}
                      <span className="truncate">
                        {[s.codec, s.bitrate ? `${s.bitrate} kbps` : null, i === 0 && !p.loading ? "лучший сигнал" : null].filter(Boolean).join(" · ") || "поток"}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => p.onStationInfo?.(s)}
                    aria-label={`Подробнее: ${s.name}`}
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/35 transition-colors outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-white/70"
                  >
                    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="currentColor" aria-hidden>
                      <circle cx="12" cy="5.2" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="12" cy="18.8" r="1.6" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => p.onToggleSave(s)}
                    aria-pressed={saved}
                    aria-label={saved ? `Убрать из каталога: ${s.name}` : `В каталог: ${s.name}`}
                    className={cx("grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70", saved ? "text-rose-400" : "text-white/35 hover:text-white")}
                  >
                    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill={saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth={2} strokeLinejoin="round" aria-hidden>
                      <path d="M12 20.5s-7.5-4.6-9.2-9.4C1.6 7.6 3.7 4.5 7 4.5c1.9 0 3.5 1 5 3 1.5-2 3.1-3 5-3 3.3 0 5.4 3.1 4.2 6.6-1.7 4.8-9.2 9.4-9.2 9.4Z" />
                    </svg>
                  </button>
                </div>
              </li>
            );
          })}
          {p.loading &&
            [0, 1].map((k) => (
              <li key={"sk" + k} className="flex items-center gap-3 px-2.5 py-2" aria-hidden>
                <div className="h-10 w-10 animate-pulse rounded-full bg-white/10" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-2/3 animate-pulse rounded bg-white/10" />
                  <div className="h-2.5 w-1/3 animate-pulse rounded bg-white/5" />
                </div>
              </li>
            ))}
        </ul>
        {!p.loading && list.length === 0 && <p className="px-4 py-6 text-center text-sm text-white/50">Живых HTTPS-потоков в этом городе пока нет.</p>}
        {p.offline && <p className="px-4 py-2 text-[11px] text-amber-200/70">Нет связи с Radio Browser — показан предсобранный список.</p>}
      </div>

      {/* футер */}
      <footer className="flex items-center gap-2 border-t border-white/10 px-4 py-3 max-md:py-2">
        <button
          type="button"
          disabled={!current}
          onClick={() => current && p.onToggleSave(current)}
          aria-pressed={current ? p.isSaved(current.id) : false}
          className={cx(
            "inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border px-2.5 py-2.5 text-[13px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-not-allowed disabled:opacity-40",
            current && p.isSaved(current.id) ? "border-rose-400/40 bg-rose-400/10 text-rose-200" : "border-white/10 bg-white/[0.06] text-white hover:bg-white/[0.12]",
          )}
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill={current && p.isSaved(current.id) ? "currentColor" : "none"} stroke="currentColor" strokeWidth={2} strokeLinejoin="round" aria-hidden>
            <path d="M12 20.5s-7.5-4.6-9.2-9.4C1.6 7.6 3.7 4.5 7 4.5c1.9 0 3.5 1 5 3 1.5-2 3.1-3 5-3 3.3 0 5.4 3.1 4.2 6.6-1.7 4.8-9.2 9.4-9.2 9.4Z" />
          </svg>
          {current && p.isSaved(current.id) ? "В каталоге" : "В каталог"}
        </button>
        <button
          type="button"
          onClick={p.onRecognize}
          disabled={!p.onRecognize || !current}
          className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border border-white/10 bg-white/[0.06] px-2.5 py-2.5 text-[13px] font-medium text-white transition-colors hover:bg-white/[0.12] outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
            <path d="M12 3v18M7.5 7v10M16.5 7v10M3 10.5v3M21 10.5v3" />
          </svg>
          Распознать трек
        </button>
      </footer>
    </section>
  );
}
