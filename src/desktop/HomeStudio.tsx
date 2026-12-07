import { useMemo, useState } from "react";
import { Plus, Shuffle } from "lucide-react";
import type { ViewProps } from "../views/shared";
import { Home, SavedTracks, greeting } from "../views/Home";
import {
  HomeActivityBoard,
  HomeHeroDeck,
  HomeLibraryColumns,
  HomePickList,
} from "../components/HomeHub";
import { player } from "../lib/player";
import { usePlaylists } from "../lib/playlists";
import { useSessions } from "../lib/hooks";
import { surpriseFromCatalog } from "../lib/surprise";
import { toast } from "../lib/toast";

/** Главная для компьютера («Студия»): 3D-приёмник с хронографом, канальный пульт, медиатека, подборки и активность. */
export function HomeStudio(props: ViewProps) {
  const { stations, online, cachedIds, onPlay, onAdd, go } = props;
  const sessions = useSessions();
  const playlists = usePlaylists() ?? [];
  const [surprising, setSurprising] = useState(false);

  const recent = useMemo(() => stations.filter((s) => s.lastPlayedAt).sort((a, b) => b.lastPlayedAt! - a.lastPlayedAt!), [stations]);
  const favs = useMemo(() => stations.filter((s) => s.favorite).sort((a, b) => a.name.localeCompare(b.name, "ru")), [stations]);

  if (!stations.length) return <Home {...props} />;

  const last = recent[0];
  const hero = last ?? favs[0] ?? stations[0];
  const heroQueue = (last ? recent : favs.length ? favs : stations).map((s) => s.id);
  const heroEyebrow = last ? "CH 01 · ПРОДОЛЖИТЬ" : favs.length ? "CH 01 · ИЗБРАННОЕ" : "CH 01 · ГОТОВ";

  const surprise = () => {
    if (surprising) return;
    const cur = player.getState().station?.id;
    const localPool = stations.filter((s) => s.id !== cur && (online || s.kind === "lan" || cachedIds.has(s.id)));
    if (!online && !localPool.length) return toast("Нет станций, доступных прямо сейчас", "info");
    setSurprising(true);
    void (async () => {
      try {
        // случайно со всего каталога Radio Browser; мёртвые станции плеер перешагивает сам
        const { pick, queue } = await surpriseFromCatalog(cur);
        toast(`Случайная: «${pick.name}»`, "ok");
        onPlay(pick, queue);
      } catch {
        // каталог недоступен или офлайн — случайная из своей библиотеки
        if (!localPool.length) return toast("Каталог недоступен, в библиотеке пусто", "error");
        const queue = player.shuffleQueue(localPool);
        onPlay(localPool.find((s) => s.id === queue[0])!, queue);
      } finally {
        setSurprising(false);
      }
    })();
  };

  return (
    <div className="home-hub-root home-glass space-y-7 pt-1.5">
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
          <button type="button" onClick={surprise} disabled={surprising} className="home-play-cta">
            <Shuffle size={16} className={surprising ? "animate-spin" : undefined} /> {surprising ? "Ищем…" : "Случайная станция"}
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

      <HomeLibraryColumns
        stations={stations}
        favs={favs}
        recent={recent}
        online={online}
        cachedIds={cachedIds}
        onPlay={onPlay}
        go={go}
      />

      <HomeActivityBoard sessions={sessions} go={go} />

      <SavedTracks />
    </div>
  );
}
