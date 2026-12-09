import { useEffect, useState } from "react";
import type { GlobeStation, Hub, PlayerStatus } from "../types";
import { countryName, flagEmoji, localTime } from "../data/time";
import { GENRES } from "../data/hubs";
import { GLASS, cx } from "./cx";

/**
 * Модалка «О станции»: подробности эфира + действия.
 * Стеклянный лист с градиентом по жанрам, живым индикатором эфира,
 * местным временем города, каталогом, сайтом и копированием ссылки.
 */

export interface StationModalProps {
  station: GlobeStation;
  hub: Hub;
  status: PlayerStatus;
  now: Date;
  isPlaying: boolean;
  isSaved: boolean;
  onToggle(): void;
  onToggleSave(): void;
  onClose(): void;
}

function TagChips({ tags }: { tags?: string }) {
  const list = (tags ?? "").split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean).slice(0, 6);
  if (!list.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {list.map((t) => (
        <span key={t} className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-white/65">
          {t}
        </span>
      ))}
    </div>
  );
}

export function StationModal({ station, hub, status, now, isPlaying, isSaved, onToggle, onToggleSave, onClose }: StationModalProps) {
  const [copied, setCopied] = useState(false);
  const lt = localTime(hub.tz, now);
  const dots = GENRES.filter((_, gi) => station.mask & (1 << gi));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const share = async () => {
    try {
      await navigator.clipboard.writeText(station.homepage || station.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* буфер недоступен */
    }
  };

  const buffering = isPlaying && status === "buffering";

  return (
    <div
      className="pointer-events-auto absolute inset-0 z-40 flex items-end justify-center bg-black/55 p-3 backdrop-blur-[6px] sm:items-center sm:p-6"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      role="dialog"
      aria-label={`О станции: ${station.name}`}
    >
      <div
        className={cx("w-full max-w-[400px] overflow-hidden rounded-[26px] shadow-[0_28px_80px_-24px_rgba(0,0,0,0.85)]", GLASS)}
        style={{ animation: "globe-card-in .3s cubic-bezier(0.22, 1, 0.36, 1) both" }}
      >
        {/* шапка с градиентом жанров станции */}
        <div className="relative px-5 pb-4 pt-5">
          <div
            className="pointer-events-none absolute inset-0 opacity-70"
            style={{
              background: `radial-gradient(120% 120% at 18% 0%, color-mix(in srgb, ${dots[0]?.css ?? "#8ab4ff"} 34%, transparent) 0%, transparent 58%), radial-gradient(110% 120% at 92% 8%, color-mix(in srgb, ${dots[1]?.css ?? dots[0]?.css ?? "#7c6bff"} 26%, transparent) 0%, transparent 52%)`,
            }}
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="absolute right-3 top-3 z-10 grid h-8 w-8 place-items-center rounded-full text-white/55 transition-colors hover:bg-white/10 hover:text-white outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>

          <div className="relative flex items-start gap-3.5">
            <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-white/[0.07] shadow-[0_10px_30px_-12px_rgba(0,0,0,0.8)]">
              {station.favicon ? (
                <img
                  src={station.favicon}
                  alt=""
                  className="h-full w-full object-cover"
                  loading="lazy"
                  onError={(e) => (e.currentTarget.style.display = "none")}
                />
              ) : null}
              {!station.favicon && (
                <span className="grid h-full w-full place-items-center text-xl font-extrabold text-white/85">
                  {station.name.trim().charAt(0).toUpperCase()}
                </span>
              )}
              {isPlaying && (
                <span className="absolute bottom-1 left-1 grid h-6 w-6 place-items-center rounded-full bg-black/55 backdrop-blur-sm">
                  {buffering ? (
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  ) : (
                    <span className="eq" aria-hidden>
                      <i />
                      <i />
                      <i />
                    </span>
                  )}
                </span>
              )}
            </div>
            <div className="min-w-0 flex-1 pt-0.5">
              <h3 className="text-[1.05rem] font-bold leading-snug text-white">{station.name}</h3>
              <p className="mt-1 truncate text-[13px] text-white/60">
                {flagEmoji(hub.cc)} {hub.name} · {countryName(hub.cc)}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-white/45 tnum">
                <span>местное {String(lt.h).padStart(2, "0")}:{String(lt.m).padStart(2, "0")}</span>
                {(station.bitrate || station.codec) && (
                  <span className="rounded-full bg-white/[0.08] px-2 py-0.5 font-semibold text-white/60">
                    {[station.codec, station.bitrate ? `${station.bitrate} kbps` : null].filter(Boolean).join(" · ") || "поток"}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 pb-5">
          <TagChips tags={station.tags} />

          {/* действия */}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={onToggle}
              className={cx(
                "flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl text-sm font-bold outline-none transition-[transform,filter] hover:brightness-110 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-50",
                isPlaying ? "border border-white/15 bg-white/[0.08] text-white" : "bg-[color:var(--tint)] text-[rgba(6,10,16,0.92)]",
              )}
            >
              {buffering ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              ) : isPlaying ? (
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden><path d="M8 5h3v14H8zM13 5h3v14h-3z" /></svg>
              ) : (
                <svg viewBox="0 0 24 24" className="ml-0.5 h-4 w-4" fill="currentColor" aria-hidden><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" /></svg>
              )}
              {buffering ? "Связываемся…" : isPlaying ? "Пауза" : "Слушать"}
            </button>

            <button
              type="button"
              onClick={onToggleSave}
              aria-pressed={isSaved}
              aria-label={isSaved ? "Убрать из каталога" : "В каталог"}
              className={cx(
                "grid h-11 w-12 shrink-0 place-items-center rounded-2xl border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70",
                isSaved ? "border-rose-400/40 bg-rose-400/10 text-rose-400" : "border-white/15 bg-white/[0.06] text-white/55 hover:text-white",
              )}
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill={isSaved ? "currentColor" : "none"} stroke="currentColor" strokeWidth={2} strokeLinejoin="round" aria-hidden>
                <path d="M12 20.5s-7.5-4.6-9.2-9.4C1.6 7.6 3.7 4.5 7 4.5c1.9 0 3.5 1 5 3 1.5-2 3.1-3 5-3 3.3 0 5.4 3.1 4.2 6.6-1.7 4.8-9.2 9.4-9.2 9.4Z" />
              </svg>
            </button>

            <button
              type="button"
              onClick={share}
              aria-label="Скопировать ссылку на поток"
              title="Скопировать ссылку"
              className="grid h-11 w-12 shrink-0 place-items-center rounded-2xl border border-white/15 bg-white/[0.06] text-white/55 transition-colors outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-white/70"
            >
              {copied ? (
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="#7dd3a8" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 12.5l5 5L20 6.5" /></svg>
              ) : (
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                  <rect x="9" y="9" width="11" height="12" rx="2.5" /><path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9" />
                </svg>
              )}
            </button>

            {station.homepage && (
              <a
                href={station.homepage}
                target="_blank"
                rel="noreferrer noopener"
                aria-label="Открыть сайт станции"
                title="Сайт станции"
                className="grid h-11 w-12 shrink-0 place-items-center rounded-2xl border border-white/15 bg-white/[0.06] text-white/55 transition-colors outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-white/70"
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M14 4h6v6" /><path d="M20 4L10.5 13.5" /><path d="M18 13.5v4A2.5 2.5 0 0 1 15.5 20h-9A2.5 2.5 0 0 1 4 17.5v-9A2.5 2.5 0 0 1 6.5 6h4" />
                </svg>
              </a>
            )}
          </div>

          {copied && <p className="mt-2 text-center text-[11px] font-semibold text-[#7dd3a8]">Ссылка скопирована</p>}
        </div>
      </div>
    </div>
  );
}
