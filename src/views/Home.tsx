import { useMemo, useState } from "react";
import {
  BookmarkCheck,
  Clock,
  Copy,
  Download,
  Flame,
  Plus,
  Search,
  Shuffle,
  Trash2,
} from "lucide-react";
import type { ViewProps } from "./shared";
import { Cover, SectionTitle } from "../components/ui";
import {
  HomeActivityBoard,
  HomeEmptyState,
  HomeLibraryColumns,
  HomePicksRow,
} from "../components/HomeHub";
import { usePlaylists } from "../lib/playlists";
import { fmtDuration } from "../lib/templates";
import { player } from "../lib/player";
import { removeTrack, trackLabel } from "../lib/db";
import { useSavedTracks, useSessions } from "../lib/hooks";
import { streakDays, todaySeconds } from "../lib/stats";
import { surpriseFromCatalog } from "../lib/surprise";
import { toast } from "../lib/toast";

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return "Доброй ночи";
  if (h < 12) return "Доброе утро";
  if (h < 18) return "Добрый день";
  return "Добрый вечер";
}

function SavedTracks() {
  const tracks = useSavedTracks();
  const [all, setAll] = useState(false);
  if (!tracks.length) return null;
  const list = all ? tracks : tracks.slice(0, 5);
  return (
    <section>
      <SectionTitle
        action={
          <button
            type="button"
            onClick={() => navigator.clipboard.writeText(tracks.map(trackLabel).join("\n")).then(() => toast("Список треков скопирован", "ok"))}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent"
          >
            <Copy size={14} /> Скопировать всё
          </button>
        }
      >
        <span className="inline-flex items-center gap-2">
          <BookmarkCheck size={20} className="text-accent" /> Сохранённые треки
        </span>
      </SectionTitle>
      <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        {list.map((t) => (
          <div key={t.id} className="flex items-center gap-3 px-4 py-3 transition hover:bg-surface-2/60">
            <Cover s={{ name: t.title, logo: t.logo, kind: "vod", genre: "Музыка", icon: "g:music" }} size={46} className="rounded-lg" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-semibold text-ink">{t.title}</div>
              <div className="truncate text-xs text-muted">
                {t.artist ? `${t.artist} · ` : ""}
                {t.station}
              </div>
            </div>
            <a
              className="rounded-lg p-2 text-muted transition hover:bg-surface-2 hover:text-accent"
              href={`https://www.youtube.com/results?search_query=${encodeURIComponent(trackLabel(t))}`}
              target="_blank"
              rel="noreferrer"
              aria-label="Найти на YouTube"
              title="Найти на YouTube"
            >
              <Search size={16} />
            </a>
            <button
              type="button"
              onClick={() => navigator.clipboard.writeText(trackLabel(t)).then(() => toast("Скопировано", "ok"))}
              className="rounded-lg p-2 text-muted transition hover:bg-surface-2 hover:text-ink"
              aria-label="Копировать"
            >
              <Copy size={16} />
            </button>
            <button
              type="button"
              onClick={() => removeTrack(t.id!)}
              className="rounded-lg p-2 text-muted transition hover:bg-bad/10 hover:text-bad"
              aria-label="Удалить"
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </div>
      {tracks.length > 5 && (
        <button type="button" onClick={() => setAll(!all)} className="mt-2.5 text-sm font-semibold text-accent">
          {all ? "Свернуть" : `Показать все (${tracks.length})`}
        </button>
      )}
    </section>
  );
}

export function Home({ stations, online, cachedIds, onPlay, onAdd, onScan, onDemo, go }: ViewProps) {
  const sessions = useSessions();
  const playlists = usePlaylists() ?? [];
  const [surprising, setSurprising] = useState(false);
  const recent = useMemo(() => stations.filter((s) => s.lastPlayedAt).sort((a, b) => b.lastPlayedAt! - a.lastPlayedAt!), [stations]);
  const favs = useMemo(() => stations.filter((s) => s.favorite).sort((a, b) => a.name.localeCompare(b.name, "ru")), [stations]);

  if (!stations.length) {
    return <HomeEmptyState onAdd={onAdd} onScan={onScan} onDemo={onDemo} />;
  }

  const last = recent[0];
  const hero = last ?? favs[0] ?? stations[0];
  const heroQueue = (last ? recent : favs.length ? favs : stations).map((s) => s.id);
  const heroEyebrow = last ? "CH 01 · ПРОДОЛЖИТЬ" : favs.length ? "CH 01 · ИЗБРАННОЕ" : "CH 01 · ГОТОВ";
  const today = todaySeconds(sessions);
  const streak = streakDays(sessions);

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
    <div className="home-hub-root space-y-7">
      <div className="home-enter-1 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="home-sec-kicker">01 // ПРИЁМНИК · {greeting()}</span>
            {today > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 font-mono text-[10.5px] font-bold text-ink">
                <Clock size={11} className="text-accent" /> {fmtDuration(today, true)}
              </span>
            )}
            {streak >= 2 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 font-mono text-[10.5px] font-bold text-ink">
                <Flame size={11} className="text-accent" /> {streak} дн.
              </span>
            )}
          </div>
          <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-ink md:text-4xl">Что послушаем?</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onAdd} className="home-ctrl-key !min-h-9 !py-1.5">
            <Plus size={15} />
            <span>Поток</span>
          </button>
          <button type="button" onClick={surprise} disabled={surprising} className="home-play-cta !min-h-9 !px-4 !py-1.5">
            <Shuffle size={15} className={surprising ? "animate-spin" : undefined} /> {surprising ? "Ищем…" : "Случайная станция"}
          </button>
        </div>
      </div>

      <HomePicksRow
        hero={hero}
        heroQueue={heroQueue}
        eyebrow={heroEyebrow}
        stations={stations}
        favs={favs}
        recent={recent}
        playlists={playlists}
        online={online}
        cachedIds={cachedIds}
        onPlay={onPlay}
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

      <HomeActivityBoard sessions={sessions} go={go} />

      <SavedTracks />

      {cachedIds.size > 0 && (
        <p className="flex items-center gap-2 text-xs text-muted">
          <Download size={14} className="text-ok" /> Офлайн доступно записей: {cachedIds.size}
        </p>
      )}
    </div>
  );
}

// блоки главной используются и компоновкой «Студия» для компьютера
export { SavedTracks, greeting, ago };

function ago(ts: number) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return "только что";
  if (m < 60) return `${m} мин назад`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ч назад`;
  const d = Math.round(h / 24);
  return d === 1 ? "вчера" : `${d} дн назад`;
}
