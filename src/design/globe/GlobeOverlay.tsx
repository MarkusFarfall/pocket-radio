import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import type { PlayStatus } from "../contracts";
import type { Station } from "../../lib/types";
import { deleteStation, saveStation } from "../../lib/db";
import { player } from "../../lib/player";
import { globeLibrary, savedHubsOf, weekHubsOf } from "../../lib/globeLibrary";
import type { GlobeHostAdapter, GlobeStation, PlayerStatus } from "../../features/globe/types";
import { useGlobeLibrary } from "./useGlobeLibrary";
import { toast } from "../ui/Modal";

// Тяжёлая часть (WebGL-движок, слепок городов ~660 КБ, карта) живёт в ленивом чанке.
const WorldGlobeView = lazy(() => import("../../features/globe/WorldGlobeView"));

const cleanUrl = (u: string) => u.replace(/\/+$/, "").toLowerCase();
const httpsUp = (u: string) => u.trim().replace(/^http:\/\//i, "https://");

const primaryGenre = (tags?: string): string => {
  const first = (tags ?? "").split(",")[0]?.trim();
  if (!first) return "";
  return first.charAt(0).toUpperCase() + first.slice(1);
};

const parseTags = (tags?: string): string[] =>
  (tags ?? "").split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean).slice(0, 6);

const mapStatus = (s: PlayStatus): PlayerStatus =>
  s === "loading" ? "buffering" : s === "playing" || s === "paused" || s === "error" ? s : "idle";

function GlobeSkeleton() {
  return (
    <div className="grid h-full w-full place-items-center">
      <div className="flex flex-col items-center gap-3 text-white/50">
        <div className="h-16 w-16 animate-spin rounded-full border-2 border-transparent border-t-[color:var(--tint)]" style={{ animationDuration: "1.4s" }} />
        <p className="text-xs font-medium">Поднимаем планету…</p>
      </div>
    </div>
  );
}

export function GlobeOverlay({
  open,
  onClose,
  p,
  stations,
  initialQuery,
}: {
  open: boolean;
  onClose: () => void;
  /** Нужны только играющая станция и статус (кроссфейд делает плеер хоста). */
  p: { station?: Station | null; status: PlayStatus };
  stations: Station[];
  /** Запрос из поиска станций — предзаполняет поиск города на глобусе. */
  initialQuery?: string;
}) {
  const [fs, setFs] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const lib = useGlobeLibrary();
  const lastGlobe = useRef<{ station: GlobeStation; hubId: number; city: string } | null>(null);

  // Esc закрывает оверлей (внутренний Esc вида закрывает карточку города).
  // Аудит №14/32: сам глобус — тоже role="dialog", поэтому его НАДО исключить из проверки,
  // иначе Esc никогда не срабатывает. Блокируют только чужие диалоги (порталы за пределами глобуса).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const globe = document.querySelector('[aria-label="Глобус эфира"]');
      const others = [...document.querySelectorAll('[role="dialog"]')].filter((d) => d !== globe && !(globe && globe.contains(d)));
      if (!others.length) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      setFs(false);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    }
  }, [open]);

  const toggleFs = () => {
    setFs((v) => {
      const next = !v;
      if (next) boxRef.current?.requestFullscreen?.().catch(() => undefined);
      else if (document.fullscreenElement) void document.exitFullscreen();
      return next;
    });
  };

  const host = useMemo<GlobeHostAdapter>(() => {
    const findSaved = (url: string) => stations.find((x) => cleanUrl(x.url) === cleanUrl(url));
    const draftOf = (s: GlobeStation, city: string) => ({
      name: s.name,
      url: s.url,
      kind: "http" as const,
      genre: primaryGenre(s.tags),
      city,
      tags: parseTags(s.tags),
      bitrate: s.bitrate,
      // иконка и сайт станции — по ним Cover подбирает логотип «по адресу»
      logo: s.favicon ? httpsUp(s.favicon) : undefined,
      homepage: s.homepage ? httpsUp(s.homepage) : undefined,
    });
    const ephemeralOf = (s: GlobeStation, city: string): Station => ({
      id: `globest:${cleanUrl(s.url)}`,
      name: s.name,
      url: s.url,
      kind: "http",
      genre: primaryGenre(s.tags),
      mood: "",
      city,
      tags: parseTags(s.tags),
      icon: "",
      logo: s.favicon ? httpsUp(s.favicon) : undefined,
      homepage: s.homepage ? httpsUp(s.homepage) : undefined,
      note: "",
      bitrate: s.bitrate ?? 0,
      favorite: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      plays: 0,
      totalSeconds: 0,
    });
    const activeUrl = p.station ? cleanUrl(p.station.url) : null;
    const np = lastGlobe.current && activeUrl && cleanUrl(lastGlobe.current.station.url) === activeUrl
      ? { station: lastGlobe.current.station, hubId: lastGlobe.current.hubId, city: lastGlobe.current.city }
      : null;
    return {
      play: (s, origin) => {
        void (async () => {
          // Играем сразу, без автодобавления в каталог: эфемерная станция живёт в плеере,
          // в каталоге появится только по явному «+» (toggleSave) в карточке города.
          const existing = findSaved(s.url);
          const st = existing ?? ephemeralOf(s, origin.city);
          lastGlobe.current = { station: s, hubId: origin.hubId, city: origin.city };
          globeLibrary.logListen(origin.hubId);
          if (!existing) player.setEphemeral([st]);
          await player.play(st, [st.id]);
        })();
      },
      togglePlay: () => player.toggle(),
      nowPlaying: np,
      status: mapStatus(p.status),
      isSaved: (id) => !!findSaved(id),
      toggleSave: (s, origin) => {
        // аудит №103: действие из глобуса подтверждаем тостом
        const ex = findSaved(s.url);
        if (ex) void deleteStation(ex.id).then(() => { globeLibrary.markUnsaved(cleanUrl(s.url)); toast(`«${s.name}» убрана из каталога`, "info"); });
        else void saveStation(draftOf(s, origin.city)).then(() => { globeLibrary.markSaved(cleanUrl(s.url), origin.hubId); toast(`«${s.name}» добавлена в каталог`, "ok"); });
      },
      savedHubIds: savedHubsOf(lib),
      weekHubIds: weekHubsOf(lib),
    };
    // lastGlobe — реф; stations/lib — снапшоты состояния оверлея
  }, [p.station?.id, p.status, stations, lib]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[85] flex flex-col"
      style={{
        ["--bg-0" as string]: "oklch(0.14 0.02 var(--tint-h, 260))",
        ["--tint-2" as string]: "color-mix(in oklab, var(--tint) 55%, #8b9dff)",
        background: "radial-gradient(120% 90% at 50% 40%, color-mix(in oklab, var(--tint) 10%, var(--bg-0)) 0%, var(--bg-0) 74%)",
      }}
      role="dialog"
      aria-label="Глобус эфира"
    >
      <div ref={boxRef} className={fs ? "fixed inset-0 z-50" : "relative min-h-0 flex-1"}>
        <Suspense fallback={<GlobeSkeleton />}>
          <WorldGlobeView key={initialQuery ?? ""} host={host} fullscreen={fs} onToggleFullscreen={toggleFs} initialQuery={initialQuery} />
        </Suspense>

        {/* Кнопка выхода поверх интерфейса глобуса */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть глобус"
          title="Закрыть глобус (Esc)"
          className="absolute right-3 top-3 z-[60] grid h-10 w-10 place-items-center rounded-full border border-white/15 bg-black/45 text-white/90 backdrop-blur-md transition hover:bg-black/65 active:scale-90 md:right-5 md:top-5"
        >
          <X size={18} />
        </button>
      </div>
    </div>
  );
}
