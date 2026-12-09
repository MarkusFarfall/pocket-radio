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

/**
 * Панель города: «городской ресивер».
 * Шапка-афиша с градиентом жанров города, крупный приём «Слушать город»,
 * перелистывание параллели, лента эфиров — мини-карточки с иконкой станции.
 */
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
  const currentSaved = current ? p.isSaved(current.id) : false;
  const currentBuffering = playingHere && p.status === "buffering";
  const currentPlaying = playingHere && p.status === "playing";

  // Градиент шапки — по жанрам, которые реально есть в городе
  const washes = useMemo(() => {
    const present = GENRES.filter((_, gi) => hub.genres[gi] > 0);
    const a = present[0]?.css ?? "#8ab4ff";
    const b = present[1]?.css ?? present[0]?.css ?? "#7c6bff";
    return { a, b };
  }, [hub.genres]);

  return (
    <section
      aria-label={`Город ${hub.name}`}
      className={cx("pointer-events-auto flex min-h-0 flex-col overflow-hidden rounded-[26px]", GLASS, p.className)}
      style={{ animation: "globe-card-in .32s cubic-bezier(0.22, 1, 0.36, 1) both" }}
    >
      {/* ───────── афиша города ───────── */}
      <header className="relative shrink-0 px-5 pb-4 pt-5 max-md:px-4 max-md:pb-3 max-md:pt-4">
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-36 opacity-75"
          style={{
            background: `radial-gradient(130% 115% at 12% 0%, color-mix(in srgb, ${washes.a} 30%, transparent) 0%, transparent 60%), radial-gradient(115% 120% at 95% 4%, color-mix(in srgb, ${washes.b} 22%, transparent) 0%, transparent 55%)`,
          }}
        />
        <div className="h-px w-full bg-gradient-to-r from-transparent via-white/15 to-transparent max-md:hidden" />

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

        <div className="relative flex items-center gap-3.5 pr-8">
          <div
            className="grid h-[54px] w-[54px] shrink-0 place-items-center rounded-2xl border border-white/15 bg-white/[0.07] text-[30px] shadow-[0_10px_28px_-12px_rgba(0,0,0,0.85)] max-md:h-12 max-md:w-12 max-md:text-[25px]"
            aria-hidden
          >
            {flagEmoji(hub.cc)}
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-[1.35rem] font-bold leading-tight tracking-tight text-white max-md:text-xl">{hub.name}</h2>
            <p className="mt-0.5 truncate text-[13px] text-white/60">
              {countryName(hub.cc)}
              {hub.nameRu && hub.nameEn !== hub.nameRu ? ` · ${hub.nameEn}` : ""}
            </p>
          </div>
        </div>

        <div className="relative mt-3.5 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 font-medium text-white/80">
            <span aria-hidden>{KIND_ICON[part.kind]}</span>
            <span>{part.label}</span>
            <span className="font-bold tabular-nums text-white">· {lt.text}</span>
          </span>
          <span className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 font-medium tabular-nums text-white/65">
            {total} {plural(total, "станция", "станции", "станций")}
            {p.genre >= 0 && <span className="text-white/45"> · {GENRES[p.genre].short}</span>}
          </span>
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-white/45 outline-none transition-colors hover:text-white focus-visible:ring-2 focus-visible:ring-white/70"
            title="Перелистнуть город по той же параллели"
          >
            <button type="button" onClick={() => p.onLatitude(-1)} aria-label="Предыдущий город на этой широте" className="rounded-full px-1 text-sm hover:text-white outline-none focus-visible:ring-2 focus-visible:ring-white/70">
              ◀
            </button>
            <span className="tabular-nums">{Math.abs(hub.lat).toFixed(0)}°</span>
            <button type="button" onClick={() => p.onLatitude(1)} aria-label="Следующий город на этой широте" className="rounded-full px-1 text-sm hover:text-white outline-none focus-visible:ring-2 focus-visible:ring-white/70">
              ▶
            </button>
          </span>
        </div>
      </header>

      {/* ───────── главный приём: волна города ───────── */}
      <div className="relative shrink-0 px-4 pb-3 max-md:px-3">
        <button
          type="button"
          onClick={p.onRandom}
          className="group flex h-12 w-full items-center justify-center gap-2.5 rounded-2xl bg-[color:var(--tint)] text-[14px] font-bold text-[rgba(6,10,16,0.92)] shadow-[0_10px_30px_-12px_var(--tint)] outline-none transition-[transform,filter] hover:brightness-110 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="3" y="3" width="18" height="18" rx="4.5" />
            <circle cx="8.2" cy="8.2" r="1.35" fill="currentColor" stroke="none" />
            <circle cx="15.8" cy="8.2" r="1.35" fill="currentColor" stroke="none" />
            <circle cx="8.2" cy="15.8" r="1.35" fill="currentColor" stroke="none" />
            <circle cx="15.8" cy="15.8" r="1.35" fill="currentColor" stroke="none" />
            <circle cx="12" cy="12" r="1.35" fill="currentColor" stroke="none" />
          </svg>
          Слушать город — случайный эфир
        </button>
      </div>

      {/* ───────── «сейчас в этом городе» ───────── */}
      {current && (
        <div className="relative mx-3 mb-2 flex shrink-0 items-center gap-2.5 rounded-2xl border border-white/10 bg-[color-mix(in_srgb,var(--tint)_14%,rgba(8,12,20,0.4))] px-3 py-2.5 max-md:mx-2">
          <button
            type="button"
            onClick={() => current && p.onPlay(current)}
            aria-label={currentPlaying ? `Пауза: ${current.name}` : `Слушать: ${current.name}`}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[color:var(--tint)] bg-[color-mix(in_srgb,var(--tint)_30%,transparent)] text-white outline-none transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-white/70"
          >
            {currentBuffering ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            ) : currentPlaying ? (
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden>
                <path d="M8 5h3v14H8zM13 5h3v14h-3z" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="ml-0.5 h-4 w-4" fill="currentColor" aria-hidden>
                <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
              </svg>
            )}
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--tint)]">В эфире города</p>
            <p className="truncate text-[13px] font-semibold text-white">{current.name}</p>
          </div>
          {p.onRecognize && (
            <button
              type="button"
              onClick={p.onRecognize}
              aria-label="Распознать трек"
              title="Распознать трек"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/55 transition-colors outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/70"
            >
              <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                <path d="M12 3v18M7.5 7v10M16.5 7v10M3 10.5v3M21 10.5v3" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={() => current && p.onToggleSave(current)}
            aria-pressed={currentSaved}
            aria-label={currentSaved ? `Убрать из каталога: ${current.name}` : `В каталог: ${current.name}`}
            className={cx(
              "grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70",
              currentSaved ? "text-rose-400" : "text-white/45 hover:text-white",
            )}
          >
            <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill={currentSaved ? "currentColor" : "none"} stroke="currentColor" strokeWidth={2} strokeLinejoin="round" aria-hidden>
              <path d="M12 20.5s-7.5-4.6-9.2-9.4C1.6 7.6 3.7 4.5 7 4.5c1.9 0 3.5 1 5 3 1.5-2 3.1-3 5-3 3.3 0 5.4 3.1 4.2 6.6-1.7 4.8-9.2 9.4-9.2 9.4Z" />
            </svg>
          </button>
        </div>
      )}

      {/* ───────── лента эфиров города ───────── */}
      <p className="relative shrink-0 px-5 pb-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-white/35 max-md:px-4">
        Эфиры города
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2 [scrollbar-width:thin]">
        <ul className="space-y-1" aria-label="Станции города">
          {list.map((s, i) => {
            const isCur = s.id === p.nowPlayingId;
            const saved = p.isSaved(s.id);
            const gdots = GENRES.filter((_, gi) => s.mask & (1 << gi));
            return (
              <li key={s.id + i}>
                <div
                  className={cx(
                    "group relative flex items-center gap-3 rounded-2xl border p-2 transition-colors",
                    isCur
                      ? "border-[color-mix(in_srgb,var(--tint)_45%,transparent)] bg-[color-mix(in_srgb,var(--tint)_14%,transparent)]"
                      : "border-transparent hover:border-white/10 hover:bg-white/[0.05]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => p.onPlay(s)}
                    aria-label={isCur && p.status === "playing" ? `Пауза: ${s.name}` : `Слушать: ${s.name}`}
                    className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-white/12 bg-white/[0.06] outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                  >
                    {s.favicon ? (
                      <img
                        src={s.favicon}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                        onError={(e) => (e.currentTarget.style.display = "none")}
                      />
                    ) : null}
                    {!s.favicon && (
                      <span className="grid h-full w-full place-items-center text-base font-extrabold text-white/80" aria-hidden>
                        {s.name.trim().charAt(0).toUpperCase()}
                      </span>
                    )}
                    <span
                      className={cx(
                        "absolute inset-0 grid place-items-center bg-black/55 text-white transition-opacity",
                        isCur ? "opacity-100" : "opacity-0 group-hover:opacity-100",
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
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => p.onStationInfo?.(s)}
                    aria-label={`Подробнее: ${s.name}`}
                    className="min-w-0 flex-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70 rounded-xl"
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[13.5px] font-semibold text-white">{s.name}</span>
                      {i === 0 && !p.loading && (
                        <span className="shrink-0 rounded-full bg-emerald-400/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-emerald-300/90">
                          топ
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-white/45">
                      {gdots.slice(0, 3).map((g) => (
                        <span key={g.key} className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: g.css }} title={g.label} />
                      ))}
                      <span className="truncate">{[s.codec, s.bitrate ? `${s.bitrate} kbps` : null].filter(Boolean).join(" · ") || "живой поток"}</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => p.onToggleSave(s)}
                    aria-pressed={saved}
                    aria-label={saved ? `Убрать из каталога: ${s.name}` : `В каталог: ${s.name}`}
                    className={cx(
                      "grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70",
                      saved ? "text-rose-400" : "text-white/30 hover:bg-white/10 hover:text-white",
                    )}
                  >
                    <svg viewBox="0 0 24 24" className="h-[17px] w-[17px]" fill={saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth={2} strokeLinejoin="round" aria-hidden>
                      <path d="M12 20.5s-7.5-4.6-9.2-9.4C1.6 7.6 3.7 4.5 7 4.5c1.9 0 3.5 1 5 3 1.5-2 3.1-3 5-3 3.3 0 5.4 3.1 4.2 6.6-1.7 4.8-9.2 9.4-9.2 9.4Z" />
                    </svg>
                  </button>
                </div>
              </li>
            );
          })}
          {p.loading &&
            [0, 1, 2].map((k) => (
              <li key={"sk" + k} className="flex items-center gap-3 rounded-2xl px-2 py-2" aria-hidden>
                <div className="h-11 w-11 animate-pulse rounded-xl bg-white/10" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-2/3 animate-pulse rounded bg-white/10" />
                  <div className="h-2.5 w-1/3 animate-pulse rounded bg-white/5" />
                </div>
              </li>
            ))}
        </ul>
        {!p.loading && list.length === 0 && (
          <p className="px-4 py-7 text-center text-[13px] leading-relaxed text-white/50">
            Живых HTTPS-потоков в этом городе пока нет.
            <br />
            Попробуйте соседнюю точку по параллели ◀ ▶
          </p>
        )}
        {p.offline && <p className="px-4 py-2 text-[11px] text-amber-200/70">Нет связи с Radio Browser — показан предсобранный список.</p>}
      </div>
    </section>
  );
}
