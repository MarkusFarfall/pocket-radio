import { useEffect, useMemo, useState } from "react";
import type { GlobeStation, Hub, PlayerStatus } from "../types";
import { GENRES } from "../data/hubs";
import { countryName, dayPart, flagEmoji, localTime, plural } from "../data/time";
import { StationArt } from "./StationArt";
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

/** id станции может прийти из снапшота (raw URL) или из эфемерной записи (`globest:`+URL) — сравниваем адреса. */
const normId = (id: string) =>
  id
    .replace(/^globest:/i, "")
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
    .toLowerCase();

/** «В каталог»: плюс, когда станции там ещё нет; галочка — когда уже сохранена. */
function CatalogIcon({ saved, className }: { saved: boolean; className: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={saved ? 2.4 : 2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {saved ? <path d="M4 12.5l5 5L20 6.5" /> : <path d="M12 5v14M5 12h14" />}
    </svg>
  );
}

/**
 * Модалка города — центральный «городской ресивер» в стиле сайта.
 * Афиша города, тон-кнопка «Слушать город», плашка «В эфире города»,
 * лента эфиров с обложками (StationArt ищет картинку по адресу станции).
 */
export function CityCard(p: Props) {
  const { hub } = p;
  const lt = localTime(hub.tz, p.now);
  const part = dayPart(lt.h);
  const [cityQ, setCityQ] = useState("");
  useEffect(() => {
    setCityQ("");
  }, [hub.id]);

  const list = useMemo(() => {
    if (p.genre < 0) return p.stations;
    const bit = 1 << p.genre;
    return [...p.stations].sort((a, b) => ((b.mask & bit) ? 1 : 0) - ((a.mask & bit) ? 1 : 0));
  }, [p.stations, p.genre]);

  const shownList = useMemo(() => {
    const q = cityQ.trim().toLowerCase();
    if (!q) return list;
    return list.filter((s) => s.name.toLowerCase().includes(q) || (s.codec ?? "").toLowerCase().includes(q));
  }, [list, cityQ]);

  const total = p.genre >= 0 ? hub.genres[p.genre] : Math.max(hub.count, p.stations.length);
  const playingNorm = p.nowPlayingId ? normId(p.nowPlayingId) : null;
  const playingHere = p.nowPlayingHubId === hub.id && playingNorm != null;
  const current = playingHere ? p.stations.find((s) => normId(s.id) === playingNorm) : undefined;
  const currentSaved = current ? p.isSaved(current.id) : false;
  const currentBuffering = playingHere && p.status === "buffering";
  const currentPlaying = playingHere && p.status === "playing";

  // Градиент афиши — по жанрам, которые реально есть в городе
  const washes = useMemo(() => {
    const present = GENRES.filter((_, gi) => hub.genres[gi] > 0);
    const a = present[0]?.css ?? "#8ab4ff";
    const b = present[1]?.css ?? present[0]?.css ?? "#7c6bff";
    return { a, b };
  }, [hub.genres]);

  return (
    <section
      aria-label={`Город ${hub.name}`}
      className={cx(
        "pointer-events-auto flex min-h-0 flex-col overflow-hidden rounded-[26px] shadow-[0_28px_80px_-24px_rgba(0,0,0,0.85)]",
        GLASS,
        p.className,
      )}
      style={{ animation: "globe-card-in .3s cubic-bezier(0.22, 1, 0.36, 1) both" }}
    >
      {/* ───────── афиша города ───────── */}
      <header className="relative shrink-0 px-5 pb-3 pt-4">
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-32 opacity-70"
          style={{
            background: `radial-gradient(130% 115% at 12% 0%, color-mix(in srgb, ${washes.a} 30%, transparent) 0%, transparent 60%), radial-gradient(115% 120% at 95% 4%, color-mix(in srgb, ${washes.b} 22%, transparent) 0%, transparent 55%)`,
          }}
        />
        <button
          type="button"
          onClick={p.onClose}
          aria-label="Закрыть карточку города"
          className="absolute right-3 top-3 z-10 grid h-8 w-8 place-items-center rounded-full text-white/55 transition-colors hover:bg-white/10 hover:text-white outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>

        <div className="relative flex items-center gap-3.5 pr-9">
          <div
            className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-2xl border border-white/15 bg-white/[0.07] text-[28px] shadow-[0_10px_28px_-12px_rgba(0,0,0,0.85)]"
            aria-hidden
          >
            {flagEmoji(hub.cc)}
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-[1.3rem] font-bold leading-tight tracking-tight text-white">{hub.name}</h2>
            <p className="mt-0.5 truncate text-[13px] text-white/60">
              {countryName(hub.cc)}
              {hub.nameRu && hub.nameEn !== hub.nameRu ? ` · ${hub.nameEn}` : ""}
            </p>
          </div>
        </div>

        <div className="relative mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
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
            className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-white/45 outline-none transition-colors hover:text-white"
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
      <div className="shrink-0 px-4 pb-2.5">
        <button
          type="button"
          onClick={p.onRandom}
          className="flex h-12 w-full items-center justify-center gap-2.5 rounded-2xl bg-[color:var(--tint)] text-[14px] font-bold text-[rgba(6,10,16,0.92)] shadow-[0_10px_30px_-12px_var(--tint)] outline-none transition-[transform,filter] hover:brightness-110 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-white/70"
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
        <div className="mx-3 mb-2 flex shrink-0 items-center gap-2.5 rounded-2xl border border-white/10 bg-[color-mix(in_srgb,var(--tint)_14%,rgba(8,12,20,0.4))] px-3 py-2.5">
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
            <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--tint)]">
              В эфире города
              {currentPlaying && (
                <span className="eqbars !h-2.5" aria-hidden>
                  <i />
                  <i />
                  <i />
                </span>
              )}
            </p>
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
            title={currentSaved ? "Убрать из каталога" : "В каталог"}
            className={cx(
              "grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70",
              currentSaved ? "text-[color:var(--tint)]" : "text-white/45 hover:text-white",
            )}
          >
            <CatalogIcon saved={currentSaved} className="h-[18px] w-[18px]" />
          </button>
        </div>
      )}

      {/* ───────── лента эфиров города ───────── */}
      <div className="shrink-0 px-5 pb-1.5 pt-0.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/35">
            Эфиры города
          </p>
          {list.length > 10 && (
            <input
              type="search"
              value={cityQ}
              onChange={(e) => setCityQ(e.target.value)}
              placeholder="Фильтр станций…"
              aria-label="Найти станцию в городе"
              className="w-36 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[11px] text-white placeholder:text-white/35 outline-none focus:border-white/30"
            />
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2 [scrollbar-width:thin]">
        <ul className="space-y-1" aria-label="Станции города">
          {shownList.map((s, i) => {
            const isCur = playingNorm != null && normId(s.id) === playingNorm;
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
                    <StationArt station={s} letterClass="text-base" />
                    <span
                      className={cx(
                        "absolute inset-0 grid place-items-center bg-black/55 text-white transition-opacity",
                        isCur ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                      )}
                    >
                      {isCur && p.status === "buffering" ? (
                        <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                      ) : isCur && p.status === "playing" ? (
                        <span className="eqbars" aria-hidden>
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
                    onClick={() => p.onPlay(s)}
                    aria-label={isCur && p.status === "playing" ? `Пауза: ${s.name}` : `Слушать: ${s.name}`}
                    className="min-w-0 flex-1 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"
                  >
                    <span className="flex items-center gap-1.5">
                      <span className={cx("truncate text-[13.5px] font-semibold", isCur ? "text-white" : "text-white/90")}>{s.name}</span>
                      {isCur && p.status === "playing" && (
                        <span className="eqbars !h-3 shrink-0 text-[color:var(--tint)]" aria-hidden>
                          <i />
                          <i />
                          <i />
                        </span>
                      )}
                      {i === 0 && !cityQ && !p.loading && !isCur && (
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

                  {p.onStationInfo && (
                    <button
                      type="button"
                      onClick={() => p.onStationInfo?.(s)}
                      aria-label={`Подробнее: ${s.name}`}
                      title="О станции"
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/35 transition-colors hover:bg-white/10 hover:text-white outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                    >
                      <svg viewBox="0 0 24 24" className="h-[15px] w-[15px]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <circle cx="12" cy="12" r="9.5" />
                        <path d="M12 16v-4M12 8h.01" />
                      </svg>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => p.onToggleSave(s)}
                    aria-pressed={saved}
                    aria-label={saved ? `Убрать из каталога: ${s.name}` : `В каталог: ${s.name}`}
                    title={saved ? "Убрать из каталога" : "В каталог"}
                    className={cx(
                      "grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70",
                      saved ? "text-[color:var(--tint)]" : "text-white/30 hover:bg-white/10 hover:text-white",
                    )}
                  >
                    <CatalogIcon saved={saved} className="h-[17px] w-[17px]" />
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
        {!p.loading && list.length > 0 && shownList.length === 0 && (
          <p className="px-4 py-6 text-center text-[13px] text-white/50">
            По запросу «{cityQ}» станций не найдено.
          </p>
        )}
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
