import { useMemo } from "react";
import { Plus, Shuffle } from "lucide-react";
import type { Station } from "../lib/types";
import type { ViewProps } from "../views/shared";
import { Home, MOOD_ICON, PackStrip, SavedTracks, ago, greeting } from "../views/Home";
import { btnPrimary } from "../components/ui";
import {
  HomeHeroDeck,
  HomeLibraryDeck,
  HomeMoodStrip,
  HomePresetMatrix,
  HomeTelemetryConsole,
} from "../components/HomeHub";
import { player } from "../lib/player";
import { useSavedTracks, useSessions } from "../lib/hooks";
import { streakDays, todaySeconds } from "../lib/stats";
import { toast } from "../lib/toast";

/** Главная для компьютера («Студия»): 3D-дека эфира с пультом в 1 клик, телеметрия дня, матрица станций и единая радиотека. */
export function HomeStudio(props: ViewProps) {
  const { stations, online, cachedIds, onPlay, onMore, onAdd, go } = props;
  const sessions = useSessions();
  const tracks = useSavedTracks();

  const recent = useMemo(() => stations.filter((s) => s.lastPlayedAt).sort((a, b) => b.lastPlayedAt! - a.lastPlayedAt!), [stations]);
  const favs = useMemo(() => stations.filter((s) => s.favorite).sort((a, b) => a.name.localeCompare(b.name, "ru")), [stations]);
  const top = useMemo(() => stations.filter((s) => s.totalSeconds >= 10).sort((a, b) => b.totalSeconds - a.totalSeconds).slice(0, 8), [stations]);
  const moods = useMemo(() => {
    const m = new Map<string, Station[]>();
    stations.forEach((s) => s.mood && m.set(s.mood, [...(m.get(s.mood) ?? []), s]));
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [stations]);

  if (!stations.length) return <Home {...props} />;

  const last = recent[0];
  const hero = last ?? favs[0] ?? stations[0];
  const heroQueue = (last ? recent : favs.length ? favs : stations).map((s) => s.id);
  const heroEyebrow = last ? "Продолжить слушать" : favs.length ? "Из избранного" : "Попробуйте";
  const today = todaySeconds(sessions);
  const streak = streakDays(sessions);

  const surprise = () => {
    const cur = player.getState().station?.id;
    const pool = stations.filter((s) => s.id !== cur && (online || s.kind === "lan" || cachedIds.has(s.id)));
    if (!pool.length) return toast("Нет станций, доступных прямо сейчас", "info");
    const queue = player.shuffleQueue(pool);
    onPlay(pool.find((s) => s.id === queue[0])!, queue);
  };

  const playMood = (list: Station[]) => {
    const queue = player.shuffleQueue(list);
    onPlay(list.find((s) => s.id === queue[0])!, queue);
  };

  return (
    <div className="home-hub-root space-y-7 pt-2">
      <div className="home-enter-1 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-muted">{greeting()}</p>
          <h1 className="font-display text-4xl font-bold tracking-tight text-ink">Что послушаем?</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onAdd} className="home-ctrl-pill !py-2.5">
            <Plus size={15} />
            <span>Добавить поток</span>
          </button>
          <button type="button" onClick={surprise} className={btnPrimary}>
            <Shuffle size={17} /> Случайная станция
          </button>
        </div>
      </div>

      <div className="home-feature-container home-enter-1">
        <section className="home-feature-grid gap-4" data-home-feature>
          <HomeHeroDeck
            hero={hero}
            heroQueue={heroQueue}
            eyebrow={heroEyebrow}
            stations={stations}
            online={online}
            cachedIds={cachedIds}
            onPlay={onPlay}
            go={go}
            desktopLayout
          />

          <HomeTelemetryConsole
            today={today}
            streak={streak}
            stationsCount={stations.length}
            tracksCount={tracks.length}
            cachedCount={cachedIds.size}
            online={online}
            go={go}
            onAdd={onAdd}
          />
        </section>
      </div>

      <HomePresetMatrix
        stations={stations}
        favs={favs}
        recent={recent}
        online={online}
        cachedIds={cachedIds}
        onPlay={onPlay}
        onMore={onMore}
        go={go}
      />

      <HomeMoodStrip moods={moods} moodIcons={MOOD_ICON} onPlayMood={playMood} />

      <HomeLibraryDeck
        favs={favs}
        recent={recent}
        top={top}
        online={online}
        cachedIds={cachedIds}
        agoFn={ago}
        onPlay={onPlay}
        onMore={onMore}
        go={go}
      />

      <SavedTracks />

      <PackStrip go={go} />
    </div>
  );
}
