import { useEffect, useState } from "react";
import { ArrowLeft, Check, Download, RotateCcw, ListPlus, Mic2, Pause, Play, Plus, Sparkles, WifiOff } from "lucide-react";
import { useOverlayStep } from "../../../lib/appHistory";
import { gotoPlaylist, openPicker } from "../../../lib/picker";
import { createPlaylist, deletePlaylist, listPlaylists } from "../../../lib/playlists";
import { episodeToItem, playEpisodes, searchEpisodes, showEpisodes, type Episode } from "../../../lib/podcasts";
import { searchPodcasts, type Show } from "../../../lib/sources";
import { Cover } from "../../ui/Cover";
import { Modal, toast } from "../../ui/Modal";
import { Chip, EmptyState, Eq, Field, SearchInput, Segmented, Select } from "../../ui/primitives";
import { fmtClock, hueOf } from "../../util";
import type { DiscoverProps } from "./types";

/* -------------------------------- Подкасты -------------------------------- */
const PODCAST_TOPICS = ["технологии", "наука", "история", "книги", "психология", "кино", "английский"];

export function Podcasts(p: DiscoverProps & { onOpenFeed?: () => void }) {
  const [q, setQ] = useState("");
  const [topic, setTopic] = useState("технологии");
  const [what, setWhat] = useState<"shows" | "episodes">("shows");
  const [country, setCountry] = useState("ru");
  const [shows, setShows] = useState<Show[]>([]);
  const [foundEps, setFoundEps] = useState<Episode[]>([]);
  const [loading, setLoading] = useState(true);

  const [show, setShow] = useState<Show | null>(null);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [loadingShow, setLoadingShow] = useState(false);
  // Аудит №57: 429 и другие сбои Apple — честная плашка с причиной и «Повторить»
  const [podErr, setPodErr] = useState<string | null>(null);
  const [podNonce, setPodNonce] = useState(0);
  const [subModal, setSubModal] = useState(false);
  const [subCount, setSubCount] = useState("10");
  const [eq, setEq] = useState("");
  // Аудит №20: подписка не создаёт дубликат плейлиста, у подписки есть «Отписаться»
  const [subscribedId, setSubscribedId] = useState<string | null>(null);
  useOverlayStep(!!show, () => setShow(null));

  useEffect(() => {
    if (!p.online) return;
    const ctl = new AbortController();
    const term = q.trim() || topic || "подкаст";
    setLoading(true);
    setPodErr(null);
    const t = window.setTimeout(async () => {
      try {
        if (what === "shows") {
          const r = await searchPodcasts(term, country, ctl.signal);
          if (!ctl.signal.aborted) setShows(r);
        } else {
          const r = await searchEpisodes(term, country, ctl.signal);
          if (!ctl.signal.aborted) setFoundEps(r);
        }
      } catch (e) {
        if (!ctl.signal.aborted) {
          setShows([]);
          setFoundEps([]);
          setPodErr(e instanceof Error ? e.message : "Поиск подкастов не ответил");
        }
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, q.trim() ? 320 : 40);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [p.online, q, topic, what, country, podNonce]);

  useEffect(() => {
    if (!show) {
      setSubscribedId(null);
      return;
    }
    let cancelled = false;
    // Аудит №20: если плейлист подписки уже есть — не предлагаем создавать второй
    void listPlaylists().then((lists) => {
      if (cancelled) return;
      const existing = lists.find((l) => l.follow?.showId === show.id);
      setSubscribedId(existing?.id ?? null);
    }).catch(() => undefined);
    if (!p.online) return () => { cancelled = true; };
    const ctl = new AbortController();
    setLoadingShow(true);
    setEpisodes([]);
    setEq("");
    showEpisodes(show, country, ctl.signal, 80)
      .then((eps) => {
        if (!ctl.signal.aborted) setEpisodes(eps);
      })
      .catch(() => {
        if (!ctl.signal.aborted) toast("Не удалось загрузить список серий", "error");
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoadingShow(false);
      });
    return () => {
      cancelled = true;
      ctl.abort();
    };
  }, [show, country, p.online]);

  if (!p.online) {
    return (
      <EmptyState
        icon={WifiOff}
        title="Поиск подкастов недоступен без сети"
        text="Скачанные серии и ваши плейлисты работают офлайн — они в разделе «Плейлисты»."
      />
    );
  }

  const subscribeShow = async () => {
    if (!show) return;
    const existing = (await listPlaylists()).find((l) => l.follow?.showId === show.id);
    if (existing) {
      // Аудит №20: подписка уже есть — дубликат не создаём
      setSubModal(false);
      setSubscribedId(existing.id);
      toast(`Вы уже подписаны на «${show.name}»`, "info", { label: "Открыть", run: () => gotoPlaylist(existing.id) });
      return;
    }
    const take = subCount === "all" ? episodes : episodes.slice(0, Number(subCount) || 10);
    const created = await createPlaylist(show.name, take.map(episodeToItem), {
      desc: show.artist,
      cover: show.art,
      follow: {
        showId: show.id,
        country,
        name: show.name,
        artist: show.artist,
        art: show.art,
        genre: show.genre,
        checkedAt: Date.now(),
      },
    });
    setSubscribedId(created.id);
    setSubModal(false);
    toast(`Подписка «${show.name}» создана`, "ok", {
      label: "Открыть",
      run: () => gotoPlaylist(created.id),
    });
  };

  /** Аудит №20: отписка = удаление плейлиста подписки. */
  const unsubscribeShow = async () => {
    if (!subscribedId || !show) return;
    await deletePlaylist(subscribedId);
    setSubscribedId(null);
    toast(`Подписка «${show.name}» отменена`, "info");
  };

  if (show) {
    const filteredEps = episodes.filter(
      (e) => !eq || e.name.toLowerCase().includes(eq.toLowerCase()) || e.description.toLowerCase().includes(eq.toLowerCase())
    );
    return (
      <div className="space-y-5">
        <button type="button" onClick={() => setShow(null)} className="btn-back">
          <ArrowLeft size={17} /> К подкастам
        </button>
        <section className="hero-soft flex flex-col gap-5 rounded-[28px] p-5 sm:flex-row sm:items-center" style={{ ["--h" as string]: hueOf(show.name) }}>
          <Cover s={{ name: show.name, logo: show.art }} size={132} radius={24} className="!size-28 shadow-xl sm:!size-36" />
          <div className="min-w-0 flex-1">
            <div className="eyebrow !text-current opacity-60">{show.genre || "Подкаст"}</div>
            <h2 className="mt-1 font-display text-2xl font-bold leading-tight tracking-tight md:text-4xl">{show.name}</h2>
            <p className="mt-1 text-sm opacity-75">
              {show.artist}
              {show.episodes ? ` · ${show.episodes} серий` : ""}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {subscribedId ? (
                <>
                  <button className="btn btn-tint btn-pill" onClick={() => gotoPlaylist(subscribedId)}>
                    <Check size={16} /> Вы подписаны
                  </button>
                  <button className="btn btn-ghost btn-pill" onClick={() => void unsubscribeShow()}>
                    Отписаться
                  </button>
                </>
              ) : (
                <button className="btn btn-tint btn-pill" disabled={loadingShow} onClick={() => setSubModal(true)}>
                  <Plus size={16} /> Подписаться
                </button>
              )}
              {episodes.length > 0 && (
                <button className="btn btn-ghost btn-pill bg-current/10" onClick={() => void playEpisodes(episodes, 0)}>
                  <Play size={15} fill="currentColor" strokeWidth={0} /> Слушать свежий
                </button>
              )}
            </div>
          </div>
        </section>
        <SearchInput value={eq} onChange={setEq} placeholder="Найти серию по названию или описанию" className="max-w-md" />
        <div className="card divide-y divide-line/60 p-1.5">
          {loadingShow ? (
            Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-2.5 py-3">
                <i className="skeleton h-11 w-11 rounded-full" />
                <div className="flex-1 space-y-2">
                  <i className="skeleton block h-3.5 w-2/3 rounded" />
                  <i className="skeleton block h-3 w-1/2 rounded" />
                </div>
              </div>
            ))
          ) : filteredEps.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted">Серии не найдены.</div>
          ) : (
            filteredEps.map((e, i) => {
              const isCur = p.nowId === e.id;
              const isPlaying = isCur && !!p.nowPlaying;
              return (
                <div
                  key={e.id}
                  className={`row-hover flex items-center gap-3 rounded-2xl px-2.5 py-2.5 rise ${isCur ? "bg-tint-soft" : ""}`}
                  style={{ ["--i" as string]: Math.min(i, 12) }}
                >
                  <button
                    type="button"
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-tint text-tint-ink transition active:scale-90"
                    aria-label={isPlaying ? `Пауза: ${e.name}` : `Слушать ${e.name}`}
                    onClick={() => void playEpisodes(filteredEps, i)}
                  >
                    {isPlaying ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className={`flex items-center gap-1.5 truncate text-[0.93rem] font-semibold ${isCur ? "text-tint" : ""}`}>
                      <span className="truncate">{e.name}</span>
                      {isPlaying && <Eq active />}
                    </div>
                    <div className="line-clamp-1 text-xs text-muted">{e.description || e.showName}</div>
                  </div>
                  <span className="hidden shrink-0 text-xs text-muted sm:block tnum">
                    {[e.date ? new Date(e.date).toLocaleDateString("ru", { day: "numeric", month: "short" }) : "", e.seconds ? fmtClock(e.seconds) : ""].filter(Boolean).join(" · ")}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    aria-label="Скачать офлайн"
                    title="Скачать офлайн"
                    onClick={() => openPicker({ items: [episodeToItem(e)], suggest: show.name, cover: show.art, downloadAfterAdd: true })}
                  >
                    <Download size={16} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    aria-label="Добавить в плейлист"
                    title="Добавить в плейлист"
                    onClick={() => openPicker({ items: [episodeToItem(e)], suggest: show.name, cover: show.art })}
                  >
                    <ListPlus size={16} />
                  </button>
                </div>
              );
            })
          )}
        </div>
        <Modal
          open={subModal}
          onClose={() => setSubModal(false)}
          size="sm"
          title="Подписаться на подкаст"
          footer={
            <div className="flex justify-end gap-2">
              <button className="btn btn-ghost" onClick={() => setSubModal(false)}>Отмена</button>
              <button className="btn btn-tint" onClick={() => void subscribeShow()}>Подписаться</button>
            </div>
          }
        >
          <div className="space-y-4 px-5 pb-5 md:px-6">
            <p className="text-sm leading-relaxed text-muted">Создадим плейлист «{show.name}» — новые серии можно обновлять в один клик и скачивать офлайн.</p>
            <Field label="Сколько серий взять сразу">
              <Segmented
                className="w-full"
                value={subCount}
                onChange={setSubCount}
                options={[
                  { id: "5", label: "5" },
                  { id: "10", label: "10" },
                  { id: "25", label: "25" },
                  { id: "all", label: "Все" },
                ]}
              />
            </Field>
          </div>
        </Modal>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 text-sm">
        <p className="text-muted">
          Каталог <b className="text-ink">Apple Podcasts</b>. Откройте шоу, чтобы послушать выпуски подряд, или оформите подписку.
        </p>
        {p.onOpenFeed && (
          <button type="button" onClick={p.onOpenFeed} className="pill-link shrink-0">
            <Sparkles size={13} /> Бесконечная лента →
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2.5">
        <SearchInput className="min-w-[14rem] flex-1" value={q} onChange={setQ} placeholder="Тема, название подкаста или серии" />
        <Segmented
          value={what}
          onChange={setWhat}
          ariaLabel="Что искать"
          options={[
            { id: "shows", label: "Подкасты" },
            { id: "episodes", label: "Серии" },
          ]}
        />
        <Select label="Страна магазина" value={country} onChange={setCountry} className="w-40">
          <option value="ru">Россия</option>
          <option value="us">США</option>
          <option value="gb">Великобритания</option>
          <option value="de">Германия</option>
          <option value="kz">Казахстан</option>
          <option value="fi">Финляндия</option>
        </Select>
      </div>

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar lg:mx-0 lg:px-0">
        {PODCAST_TOPICS.map((t) => (
          <Chip key={t} tint active={!q && topic === t} onClick={() => { setQ(""); setTopic(t); }}>
            {t[0].toUpperCase() + t.slice(1)}
          </Chip>
        ))}
      </div>

      {loading ? (
        <div className="grid grid-cols-2 gap-x-3.5 gap-y-4 sm:grid-cols-3 sm:gap-y-6 lg:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="space-y-2.5">
              <i className="skeleton block aspect-square w-full rounded-[24%]" />
              <i className="skeleton block h-3.5 w-3/4 rounded" />
              <i className="skeleton block h-3 w-1/2 rounded" />
            </div>
          ))}
        </div>
      ) : podErr && !loading ? (
        <div className="card flex flex-wrap items-center gap-3 p-3.5 text-sm" role="alert">
          <WifiOff size={18} className="shrink-0 text-bad" />
          <div className="min-w-0 flex-1">
            <b>Поиск не удался.</b> <span className="text-muted">{podErr}</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm shrink-0" onClick={() => setPodNonce((n) => n + 1)}>
            <RotateCcw size={14} /> Повторить
          </button>
        </div>
      ) : what === "shows" ? (
        shows.length === 0 ? (
          <EmptyState icon={Mic2} title="Подкасты не найдены" text="Попробуйте другое название или смените страну магазина." />
        ) : (
          <div className="grid grid-cols-2 gap-x-3.5 gap-y-4 sm:grid-cols-3 sm:gap-y-6 lg:grid-cols-5">
            {shows.map((s, i) => (
              <button key={s.id} onClick={() => setShow(s)} className="group rise text-left" style={{ ["--i" as string]: Math.min(i, 12) }}>
                <Cover s={{ name: s.name, logo: s.art }} size="fill" className="transition-transform duration-500 group-hover:scale-[1.03]" />
                <div className="mt-2.5 truncate text-[0.95rem] font-semibold">{s.name}</div>
                <div className="truncate text-xs text-muted">{[s.artist, s.genre].filter(Boolean).join(" · ")}</div>
              </button>
            ))}
          </div>
        )
      ) : foundEps.length === 0 ? (
        <EmptyState icon={Mic2} title="Серии не найдены" text="Попробуйте другой поисковый запрос." />
      ) : (
        <div className="card divide-y divide-line/60 p-1.5">
          {foundEps.map((e, i) => (
            <div key={e.id} className="row-hover flex items-center gap-3 rounded-2xl px-2.5 py-2.5 rise" style={{ ["--i" as string]: Math.min(i, 12) }}>
              <button className="relative shrink-0" onClick={() => void playEpisodes(foundEps, i)} aria-label={`Слушать ${e.name}`}>
                <Cover s={{ name: e.showName || e.name, logo: e.logo }} size={48} radius={24} />
                <span className="absolute inset-0 grid place-items-center rounded-[24%] bg-black/45 text-white opacity-0 transition hover:opacity-100">
                  <Play size={16} fill="currentColor" strokeWidth={0} />
                </span>
              </button>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[0.93rem] font-semibold">{e.name}</div>
                <div className="truncate text-xs text-muted">{[e.showName, e.seconds ? fmtClock(e.seconds) : ""].filter(Boolean).join(" · ")}</div>
              </div>
              <button
                className="btn btn-ghost btn-icon btn-sm"
                title="В плейлист"
                aria-label="Добавить в плейлист"
                onClick={() => openPicker({ items: [episodeToItem(e)], suggest: e.showName || "Подкасты", cover: e.logo })}
              >
                <ListPlus size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
