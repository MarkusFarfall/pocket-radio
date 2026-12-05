import { useMemo } from "react";
import { Plus, Shuffle } from "lucide-react";
import type { ViewProps } from "../views/shared";
import { Home, SavedTracks, greeting } from "../views/Home";
import {
  HomeDiscoverRow,
  HomeHeroDeck,
  HomeLibraryColumns,
  HomePickList,
  HomePresetMatrix,
  HomeStatsRail,
} from "../components/HomeHub";
import { player } from "../lib/player";
import { usePlaylists } from "../lib/playlists";
import { useSavedTracks, useSessions } from "../lib/hooks";
import { streakDays, todaySeconds } from "../lib/stats";
import { toast } from "../lib/toast";

/** Главная для компьютера («Студия»): 3D-приёмник с хронографом, канальный пульт, медиатека, подборки и активность. */
export function HomeStudio(props: ViewProps) {
  const { stations, online, cachedIds, onPlay, onMore, onAdd, go } = props;
  const sessions = useSessions();
  const tracks = useSavedTracks();
  const playlists = usePlaylists() ?? [];

  const recent = useMemo(() => stations.filter((s) => s.lastPlayedAt).sort((a, b) => b.lastPlayedAt! - a.lastPlayedAt!), [stations]);
  const favs = useMemo(() => stations.filter((s) => s.favorite).sort((a, b) => a.name.localeCompare(b.name, "ru")), [stations]);

  if (!stations.length) return <Home {...props} />;

  const last = recent[0];
  const hero = last ?? favs[0] ?? stations[0];
  const heroQueue = (last ? recent : favs.length ? favs : stations).map((s) => s.id);
  const heroEyebrow = last ? "CH 01 · ПРОДОЛЖИТЬ" : favs.length ? "CH 01 · ИЗБРАННОЕ" : "CH 01 · ГОТОВ";
  const today = todaySeconds(sessions);
  const streak = streakDays(sessions);

  const surprise = () => {
    const cur = player.getState().station?.id;
    const pool = stations.filter((s) => s.id !== cur && (online || s.kind === "lan" || cachedIds.has(s.id)));
    if (!pool.length) return toast("Нет станций, доступных прямо сейчас", "info");
    const queue = player.shuffleQueue(pool);
    onPlay(pool.find((s) => s.id === queue[0])!, queue);
  };

  return (
    <div className="home-hub-root space-y-7 pt-1.5">
      <div className="home-enter-1 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="home-sec-kicker">01 // ПРИЁМНИК · {greeting()}</div>
          <h1 className="mt-1 font-display text-4xl font-bold tracking-tight text-ink">Что послушаем?</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" onClick={onAdd} className="home-ctrl-key">
            <Plus size={15} />
            <span>Добавить поток</span>
          </button>
          <button type="button" onClick={surprise} className="home-play-cta">
            <Shuffle size={16} /> Случайная станция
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
            desktopLayout
          />

          <div className="flex h-full min-w-0 flex-col content-start gap-2 pt-1">
            <div className="home-sec-kicker px-1">Выбор для вас</div>
            <div className="grid flex-1 grid-cols-1 content-start gap-2.5">
              <HomePickList
                hero={hero}
                stations={stations}
                favs={favs}
                recent={recent}
                playlists={playlists}
                cachedIds={cachedIds}
                onPlay={onPlay}
              />
            </div>
          </div>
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

      <HomeLibraryColumns
        stations={stations}
        favs={favs}
        recent={recent}
        online={online}
        cachedIds={cachedIds}
        onPlay={onPlay}
        go={go}
      />

      <div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_minmax(320px,380px)] xl:gap-5">
        <HomeDiscoverRow go={go} />
        <HomeStatsRail
          today={today}
          streak={streak}
          stationsCount={stations.length}
          tracksCount={tracks.length}
          cachedCount={cachedIds.size}
          online={online}
          sessions={sessions}
          go={go}
        />
      </div>

      <SavedTracks />
    </div>
  );
}
