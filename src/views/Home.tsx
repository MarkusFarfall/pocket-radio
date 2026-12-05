import { useMemo, useState } from "react";
import {
  BookmarkCheck,
  Brain,
  Clock,
  Cloud,
  Copy,
  Disc3,
  Download,
  Flame,
  Leaf,
  Moon,
  PartyPopper,
  Plus,
  Search,
  Shuffle,
  Sunrise,
  Trash2,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { Station } from "../lib/types";
import type { ViewProps } from "./shared";
import { Cover, SectionTitle, btnPrimary } from "../components/ui";
import { Photo } from "../components/Photo";
import { Rail } from "../components/Rail";
import {
  HomeEmptyState,
  HomeHeroDeck,
  HomeLibraryDeck,
  HomeMoodStrip,
  HomePresetMatrix,
} from "../components/HomeHub";
import { PACKS } from "../lib/packs";
import { fmtDuration } from "../lib/templates";
import { player } from "../lib/player";
import { removeTrack, trackLabel } from "../lib/db";
import { useSavedTracks, useSessions } from "../lib/hooks";
import { streakDays, todaySeconds } from "../lib/stats";
import { toast } from "../lib/toast";
import { cn } from "../utils/cn";

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return "Доброй ночи";
  if (h < 12) return "Доброе утро";
  if (h < 18) return "Добрый день";
  return "Добрый вечер";
}

const MOOD_ICON: Record<string, LucideIcon> = {
  Бодрое: Sunrise,
  Спокойное: Leaf,
  Фокус: Brain,
  Ночное: Moon,
  Энергия: Zap,
  Ностальгия: Disc3,
  Грусть: Cloud,
  Весёлое: PartyPopper,
};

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

function PackStrip({ go, bleed = false }: { go: ViewProps["go"]; bleed?: boolean }) {
  const open = (id: string) => {
    localStorage.setItem("radio.discoverTab", "packs");
    localStorage.setItem("radio.openPack", id);
    go("discover");
  };
  return (
    <section>
      <SectionTitle
        action={
          <button type="button" onClick={() => go("discover")} className="text-sm font-semibold text-accent">
            Все подборки →
          </button>
        }
      >
        Кураторские подборки
      </SectionTitle>
      <Rail className={cn("gap-3 pb-1.5", bleed && "-mx-4 px-4 md:-mx-8 md:px-8 lg:-mx-10 lg:px-10")}>
        {PACKS.slice(0, 10).map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => open(p.id)}
            className="home-pack-card group aspect-[4/3] w-44 shrink-0 text-left sm:w-52 xl:w-56"
          >
            <Photo pack={p} w={420} h={320} className="absolute inset-0 transition duration-500 group-hover:scale-105" />
            <span className="absolute left-2.5 top-2.5 rounded-full bg-white/90 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-neutral-900 shadow-xs">
              {p.stations.length} ст.
            </span>
            <span className="absolute inset-x-0 bottom-0 p-3 font-display text-[15px] font-semibold leading-tight text-white drop-shadow">
              {p.title}
            </span>
          </button>
        ))}
      </Rail>
    </section>
  );
}

export function Home({ stations, online, cachedIds, onPlay, onMore, onAdd, onScan, onDemo, go }: ViewProps) {
  const sessions = useSessions();
  const recent = useMemo(() => stations.filter((s) => s.lastPlayedAt).sort((a, b) => b.lastPlayedAt! - a.lastPlayedAt!), [stations]);
  const favs = useMemo(() => stations.filter((s) => s.favorite).sort((a, b) => a.name.localeCompare(b.name, "ru")), [stations]);
  const top = useMemo(() => stations.filter((s) => s.totalSeconds >= 10).sort((a, b) => b.totalSeconds - a.totalSeconds).slice(0, 8), [stations]);
  const moods = useMemo(() => {
    const m = new Map<string, Station[]>();
    stations.forEach((s) => s.mood && m.set(s.mood, [...(m.get(s.mood) ?? []), s]));
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [stations]);

  if (!stations.length) {
    return <HomeEmptyState onAdd={onAdd} onScan={onScan} onDemo={onDemo} />;
  }

  const last = recent[0];
  const hero = last ?? favs[0] ?? stations[0];
  const heroQueue = (last ? recent : favs.length ? favs : stations).map((s) => s.id);
  const heroEyebrow = last ? "Продолжить эфир" : favs.length ? "Избранная волна" : "Готово к запуску";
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
    <div className="home-hub-root space-y-7">
      <div className="home-enter-1 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted">
            <span>{greeting()}</span>
            {today > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 font-semibold text-ink">
                <Clock size={12} className="text-accent" /> {fmtDuration(today, true)}
              </span>
            )}
            {streak >= 2 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 font-semibold text-ink">
                <Flame size={12} className="text-accent" /> {streak} дн.
              </span>
            )}
          </div>
          <h1 className="mt-0.5 font-display text-3xl font-bold tracking-tight text-ink md:text-4xl">Что послушаем?</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onAdd} className="home-ctrl-pill !py-2">
            <Plus size={15} />
            <span>Поток</span>
          </button>
          <button type="button" onClick={surprise} className={btnPrimary + " !py-2"}>
            <Shuffle size={16} /> Случайная станция
          </button>
        </div>
      </div>

      <div className="home-enter-1">
        <HomeHeroDeck
          hero={hero}
          heroQueue={heroQueue}
          eyebrow={heroEyebrow}
          stations={stations}
          online={online}
          cachedIds={cachedIds}
          onPlay={onPlay}
          go={go}
        />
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

      <HomeMoodStrip moods={moods} moodIcons={MOOD_ICON} onPlayMood={playMood} bleed />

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

      <PackStrip go={go} bleed />

      {cachedIds.size > 0 && (
        <p className="flex items-center gap-2 text-xs text-muted">
          <Download size={14} className="text-ok" /> Офлайн доступно записей: {cachedIds.size}
        </p>
      )}
    </div>
  );
}

// блоки главной используются и компоновкой «Студия» для компьютера
export { SavedTracks, PackStrip, MOOD_ICON, greeting, ago };

function ago(ts: number) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return "только что";
  if (m < 60) return `${m} мин назад`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ч назад`;
  const d = Math.round(h / 24);
  return d === 1 ? "вчера" : `${d} дн назад`;
}
