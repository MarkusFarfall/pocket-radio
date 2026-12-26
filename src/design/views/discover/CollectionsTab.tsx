import { useEffect, useRef, useState } from "react";
import { Check, RotateCcw, Disc3, Download, ExternalLink, Info, ListPlus, Loader2, Play, Shuffle, Sparkles, WifiOff } from "lucide-react";
import { cn } from "../../../utils/cn";
import { useVirtualWindow } from "../../ui/virtualWindow";
import type { PlaylistItem } from "../../types";
import { ARCHIVE_GENRES, COLLECTIONS, albumTracks, ensureAlbumMeta, searchAlbums, searchTextAlbums, type Album, type AlbumContents, type Collection } from "../../../lib/archive";
import { audiusCanDownload, searchAudiusTracks } from "../../../lib/audius";
import { searchCommonsTracks } from "../../../lib/commons";
import type { DiscoveredMusicTrack } from "../../../lib/discoveredMusic";
import { searchOpenverseTracks } from "../../../lib/openverse";
import { openPicker } from "../../../lib/picker";
import { player } from "../../../lib/player";
import { itemToStation } from "../../../lib/playlistModel";
import { ArchiveIssuePanel } from "../../ui/ArchiveIssuePanel";
import { Cover } from "../../ui/Cover";
import { Modal, toast } from "../../ui/Modal";
import { Chip, Disclosure, EmptyState, SearchInput, Segmented, Select } from "../../ui/primitives";
import { fmtClock, plural } from "../../util";
import type { DiscoverProps } from "./types";

/* ----------------------------- Музыка офлайн ----------------------------- */
function playTrackItems(items: PlaylistItem[], startIdx: number, title: string, shuffle = false) {
  if (!items.length) return;
  const ordered = [...items];
  let startItem = items[startIdx] ?? items[0];
  if (shuffle && ordered.length > 1) {
    for (let i = ordered.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
    }
    startItem = ordered[0];
  }
  const stations = ordered.map((it) => itemToStation(it));
  const start = stations.find((s) => s.id === `pli:${startItem.id}` || s.id === startItem.id) ?? stations[0];
  player.pin(stations);
  void player.play(start, stations.map((s) => s.id), { sourceContext: { kind: "album", title } });
}

/** Аудит №61: у релизов без обложки подтягиваем настоящую обложку через ensureAlbumMeta. */
function fillAlbumCovers(albums: Album[], signal: AbortSignal, onPatch: (patch: Map<string, string>) => void) {
  const missing = albums.filter((a) => !a.cover).slice(0, 12);
  if (!missing.length) return;
  Promise.all(
    missing.map(async (a) => {
      try {
        const m = await ensureAlbumMeta(a.id);
        return m.cover ? { id: a.id, cover: m.cover } : null;
      } catch {
        return null;
      }
    }),
  ).then((ups) => {
    if (signal.aborted) return;
    const patch = new Map(ups.filter((u): u is { id: string; cover: string } => !!u).map((u) => [u.id, u.cover] as const));
    if (!patch.size) return;
    onPatch(patch);
  });
}


export function Collections(p: DiscoverProps & { onOpenFeed?: () => void }) {
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"artist" | "track" | "all">("artist");
  const [src, setSrc] = useState<"all" | "ia" | "audius" | "openverse" | "commons">("all");
  const [col, setCol] = useState<Collection>(COLLECTIONS[0]);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [tracksRes, setTracksRes] = useState<DiscoveredMusicTrack[]>([]);
  const [loading, setLoading] = useState(true);
  // Аудит №19/106: «Источники не отвечают» + «Повторить»; №57: честная ошибка Apple 429
  const [srcErr, setSrcErr] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);


  const [openAlbum, setOpenAlbum] = useState<Album | null>(null);
  const [albumData, setAlbumData] = useState<AlbumContents | null>(null);
  const albumListRef = useRef<HTMLUListElement>(null);
  // релизы на сотни дорожек: окно видимых строк вместо монтирования всего списка
  const albumVirtual = useVirtualWindow(albumListRef, albumData?.tracks.length ?? 0, 54, (albumData?.tracks.length ?? 0) > 60);
  const [loadingAlbum, setLoadingAlbum] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());

  const showDirectTracks = mode === "track" || src === "audius" || src === "openverse" || src === "commons";

  useEffect(() => {
    if (!p.online) return;
    const ctl = new AbortController();
    setLoading(true);
    setSrcErr(null);
    const delay = q.trim() ? 360 : 40;
    const t = window.setTimeout(async () => {
      try {
        if (showDirectTracks) {
          const term = q.trim() || col.title;
          const scope = mode === "artist" ? "artist" : "all";
          const jobs: Promise<DiscoveredMusicTrack[]>[] = [];
          let failed = 0, total = 0, lastErr: unknown = null;
          const job = (p: Promise<DiscoveredMusicTrack[]>) => {
            total++;
            return p.catch((e: unknown) => { failed++; lastErr = e; return [] as DiscoveredMusicTrack[]; });
          };
          if (src === "all" || src === "audius") jobs.push(job(searchAudiusTracks({ text: term, page: 1, signal: ctl.signal }).then((r) => r.tracks)));
          if (src === "all" || src === "openverse") jobs.push(job(searchOpenverseTracks({ text: term, scope, page: 1, signal: ctl.signal }).then((r) => r.tracks)));
          if (src === "all" || src === "commons") jobs.push(job(searchCommonsTracks({ text: term, scope, page: 1, signal: ctl.signal }).then((r) => r.tracks)));
          const merged = (await Promise.all(jobs)).flat();
          if (!ctl.signal.aborted) {
            // Аудит №19/106: все выбранные источники не ответили — явное состояние с «Повторить»
            setSrcErr(failed === total && total > 0 ? (lastErr instanceof Error ? lastErr.message : null) : null);
            setTracksRes(merged);
          }
        } else if (q.trim()) {
          const matchedGenre = ARCHIVE_GENRES.find((g) => g.label.toLowerCase() === q.trim().toLowerCase());
          const page = matchedGenre
            ? await searchAlbums(matchedGenre.query, 1, ctl.signal)
            : await searchTextAlbums(q.trim(), mode === "artist" ? "artist" : "all", 1, ctl.signal);
          if (!ctl.signal.aborted) setAlbums(page.albums);
          fillAlbumCovers(page.albums, ctl.signal, (patch) => setAlbums((prev) => prev.map((a) => (patch.has(a.id) ? { ...a, cover: patch.get(a.id)! } : a))));
        } else {
          const page = await searchAlbums(col.query, 1, ctl.signal);
          if (!ctl.signal.aborted) setAlbums(page.albums);
          fillAlbumCovers(page.albums, ctl.signal, (patch) => setAlbums((prev) => prev.map((a) => (patch.has(a.id) ? { ...a, cover: patch.get(a.id)! } : a))));
        }
      } catch (e) {
        if (!ctl.signal.aborted) {
          setAlbums([]);
          setTracksRes([]);
          setSrcErr(e instanceof Error ? e.message : "Источники не отвечают");
        }
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, delay);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [p.online, q, mode, src, col, showDirectTracks, retryNonce]);

  useEffect(() => {
    if (!openAlbum) {
      setAlbumData(null);
      return;
    }
    const ctl = new AbortController();
    setLoadingAlbum(true);
    setAlbumData(null);
    setPicked(new Set());
    setSelecting(false);
    albumTracks(openAlbum.id, ctl.signal, openAlbum)
      .then((res) => {
        if (!ctl.signal.aborted) setAlbumData(res);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) toast((e as Error).message || "Не удалось загрузить релиз", "error");
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoadingAlbum(false);
      });
    return () => ctl.abort();
  }, [openAlbum]);

  if (!p.online) {
    return (
      <EmptyState
        icon={WifiOff}
        title="Каталог музыки недоступен без сети"
        text="Уже скачанные песни и свои файлы лежат в разделе «Плейлисты» и играют без интернета."
      />
    );
  }

  const chosenAlbumTracks = albumData
    ? selecting && picked.size > 0
      ? albumData.tracks.filter((_, idx) => picked.has(idx))
      : albumData.tracks
    : [];

  return (
    <div className="space-y-5">
      <div className="card flex flex-col items-start gap-3 p-3.5 text-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 gap-3">
          <Info size={19} className="mt-0.5 shrink-0 text-accent" />
          <p className="leading-relaxed text-muted">
            <b className="text-ink">О каталоге.</b> Здесь — открытые источники: Internet Archive, Audius, Openverse и Wikimedia Commons. Онлайн слушается прямо из сети; офлайн играют только те треки, которые вы явно скачали в плеер или добавили в офлайн-плейлист — поиск сам ничего не сохраняет.
          </p>
        </div>
        {p.onOpenFeed && (
          <button type="button" onClick={p.onOpenFeed} className="pill-link shrink-0">
            <Sparkles size={13} /> Бесконечная лента →
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-2.5">
        <Segmented
          className="w-full sm:w-auto"
          value={mode}
          onChange={setMode}
          ariaLabel="Тип поиска"
          options={[
            { id: "artist", label: "Исполнитель" },
            { id: "track", label: "Трек" },
            { id: "all", label: "Везде" },
          ]}
        />
        <SearchInput className="min-w-[14rem] flex-1" value={q} onChange={setQ} placeholder="Исполнитель, альбом или жанр" label="Запрос для поиска офлайн-музыки" />
        <Select label="Источник музыки" value={src} onChange={(v) => setSrc(v as typeof src)} className="w-48">
          <option value="all">Все источники</option>
          <option value="ia">Internet Archive</option>
          <option value="audius">Audius</option>
          <option value="openverse">Openverse</option>
          <option value="commons">Wikimedia Commons</option>
        </Select>
      </div>

      <div>
        <div className="eyebrow mb-2">Коллекции и жанры</div>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar lg:mx-0 lg:flex-wrap lg:px-0">
          {COLLECTIONS.slice(0, 12).map((c) => (
            <Chip
              key={c.id}
              tint
              active={!q && !showDirectTracks && col.id === c.id}
              onClick={() => {
                setQ("");
                setMode("artist");
                setSrc("ia");
                setCol(c);
              }}
            >
              {c.title}
            </Chip>
          ))}
        </div>
      </div>

      {srcErr && !loading && (
        <div className="card flex flex-wrap items-center gap-3 p-3.5 text-sm" role="alert">
          <WifiOff size={18} className="shrink-0 text-bad" />
          <div className="min-w-0 flex-1">
            <b>Источники не отвечают.</b> <span className="text-muted">{srcErr || "Поиск не дал результата — сеть или каталог временно недоступны."}</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm shrink-0" onClick={() => setRetryNonce((n) => n + 1)}>
            <RotateCcw size={14} /> Повторить
          </button>
        </div>
      )}
      {showDirectTracks ? (
        <div className="card divide-y divide-line/60 p-1.5">
          {loading ? (
            Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-2.5 py-2.5">
                <i className="skeleton h-12 w-12 rounded-2xl" />
                <div className="flex-1 space-y-2">
                  <i className="skeleton block h-3.5 w-1/2 rounded" />
                  <i className="skeleton block h-3 w-1/3 rounded" />
                </div>
              </div>
            ))
          ) : tracksRes.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted">Треки не найдены. Попробуйте другой запрос или источник.</div>
          ) : (
            tracksRes.map((t, i) => {
              const canDl = t.provider !== "audius" || audiusCanDownload(t);
              return (
                <div key={t.id} className="row-hover group flex items-center gap-3 rounded-2xl px-2.5 py-2 rise" style={{ ["--i" as string]: Math.min(i, 12) }}>
                  <button className="relative shrink-0" onClick={() => playTrackItems(tracksRes, i, "Открытая музыка")} aria-label={`Слушать ${t.title}`}>
                    <Cover s={{ name: t.title, logo: t.logo, icon: "g:music2" }} size={48} radius={24} />
                    <span className="absolute inset-0 grid place-items-center rounded-[24%] bg-black/45 text-white opacity-0 transition group-hover:opacity-100">
                      <Play size={16} fill="currentColor" strokeWidth={0} />
                    </span>
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[0.93rem] font-semibold">{t.title}</div>
                    <div className="truncate text-xs text-muted">
                      {[t.creator, t.providerName, t.licenseName].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  {t.duration ? <span className="hidden text-xs text-muted sm:inline tnum">{fmtClock(t.duration)}</span> : null}
                  {canDl && (
                    <button
                      className="btn btn-ghost btn-icon btn-sm"
                      title="Скачать в плейлист"
                      aria-label="Скачать в плейлист"
                      onClick={() => openPicker({ items: [t], suggest: t.creator || "Музыка офлайн", cover: t.logo, downloadAfterAdd: true })}
                    >
                      <Download size={15} />
                    </button>
                  )}
                  <button
                    className="btn btn-ghost btn-icon btn-sm"
                    title="В плейлист"
                    aria-label="В плейлист"
                    onClick={() => openPicker({ items: [t], suggest: t.creator || "Музыка", cover: t.logo })}
                  >
                    <ListPlus size={16} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div>
          <div className="eyebrow mb-3">{q.trim() ? `Результаты: «${q.trim()}»` : col.title}</div>
          {loading ? (
            <div className="grid grid-cols-2 gap-x-3.5 gap-y-4 sm:grid-cols-3 sm:gap-y-6 lg:grid-cols-4">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="space-y-2.5">
                  <i className="skeleton block aspect-square w-full rounded-[24%]" />
                  <i className="skeleton block h-3.5 w-3/4 rounded" />
                  <i className="skeleton block h-3 w-1/2 rounded" />
                </div>
              ))}
            </div>
          ) : albums.length === 0 ? (
            <EmptyState icon={Disc3} title="Релизы не найдены" text="Попробуйте переключить режим на «Трек» или выбрать другую коллекцию." />
          ) : (
            <div className="grid grid-cols-2 gap-x-3.5 gap-y-4 sm:grid-cols-3 sm:gap-y-6 lg:grid-cols-4">
              {albums.map((c, i) => (
                <button key={c.id} onClick={() => setOpenAlbum(c)} className="group rise text-left" style={{ ["--i" as string]: Math.min(i, 12) }}>
                  <Cover
                    s={{ name: c.title, logo: c.cover, icon: "g:disc" }}
                    size="fill"
                    className="transition-transform duration-500 group-hover:scale-[1.03]"
                  />
                  <div className="mt-2.5 truncate text-[0.95rem] font-semibold">{c.title}</div>
                  <div className="truncate text-xs text-muted">{[c.creator || "Сборник", c.year].filter(Boolean).join(" · ")}</div>
                  <div className="mt-1.5 flex gap-1.5">
                    <span className="tag">{c.trackCount && c.trackCount > 1 ? `${c.trackCount} тр.` : "Альбом"}</span>
                    <span className="tag tag-ok">Archive.org</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <Disclosure title="Почему здесь не вся дискография?">
        Мы показываем только то, что опубликовано в открытых каталогах и разрешено слушать онлайн. Коммерческие релизы, которых нет в открытом доступе, можно добавить в «Плейлисты» со своего устройства.
      </Disclosure>

      <Modal open={!!openAlbum} onClose={() => setOpenAlbum(null)} size="lg" mobile="page" title="Релиз" eyebrow="Internet Archive">
        {openAlbum && (
          <div className="space-y-5 px-5 pb-6 md:px-6">
            <div className="flex items-center gap-4">
              <Cover
                s={{ name: albumData?.title || openAlbum.title, logo: albumData?.cover || openAlbum.cover, icon: "g:disc" }}
                size={112}
                radius={22}
                className="shadow-lg"
              />
              <div className="min-w-0">
                <h3 className="font-display text-xl font-bold leading-tight tracking-tight md:text-2xl">{albumData?.title || openAlbum.title}</h3>
                <p className="text-sm text-muted">
                  {[
                    albumData?.creator || openAlbum.creator,
                    openAlbum.year,
                    albumData ? `${albumData.tracks.length} ${plural(albumData.tracks.length, "трек", "трека", "треков")}` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
            </div>

            {loadingAlbum ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted">
                <Loader2 size={18} className="animate-spin" /> Читаем список дорожек…
              </div>
            ) : albumData?.issue ? (
              <ArchiveIssuePanel
                albumId={openAlbum.id}
                albumTitle={albumData.title || openAlbum.title}
                albumCreator={albumData.creator || openAlbum.creator}
                issue={albumData.issue}
                onOpenAlternative={(alt) => {
                  setSelecting(false);
                  setPicked(new Set());
                  setOpenAlbum(alt);
                }}
                onPlayAlternative={(alt) => {
                  playTrackItems(alt.tracks, 0, alt.album.title);
                  setOpenAlbum(null);
                }}
              />
            ) : albumData && albumData.tracks.length > 0 ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <button
                    className="btn btn-tint btn-pill"
                    onClick={() => {
                      playTrackItems(chosenAlbumTracks, 0, albumData.title);
                      setOpenAlbum(null);
                    }}
                  >
                    <Play size={16} fill="currentColor" strokeWidth={0} /> Слушать
                  </button>
                  <button
                    className="btn btn-ghost btn-pill"
                    onClick={() => openPicker({ items: chosenAlbumTracks, suggest: albumData.title, cover: albumData.cover })}
                  >
                    <ListPlus size={16} /> {selecting && picked.size > 0 ? `В плейлист (${picked.size})` : "Добавить альбом"}
                  </button>
                  <button
                    className="btn btn-ghost btn-pill"
                    onClick={() => openPicker({ items: chosenAlbumTracks, suggest: albumData.title, cover: albumData.cover, downloadAfterAdd: true })}
                  >
                    <Download size={16} /> Скачать офлайн
                  </button>
                  <button
                    className="btn btn-ghost btn-pill"
                    onClick={() => {
                      playTrackItems(chosenAlbumTracks, 0, albumData.title, true);
                      setOpenAlbum(null);
                    }}
                  >
                    <Shuffle size={16} /> Перемешать
                  </button>
                  <button className={cn("btn btn-pill", selecting ? "btn-tint" : "btn-ghost")} onClick={() => { setSelecting(!selecting); setPicked(new Set()); }}>
                    <Check size={16} /> Выбрать треки
                  </button>
                  {selecting && albumData && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-pill"
                      onClick={() =>
                        setPicked((prev) => (prev.size === albumData.tracks.length ? new Set() : new Set(albumData.tracks.map((_, i) => i))))
                      }
                    >
                      {picked.size === albumData.tracks.length ? "Снять выбор" : "Выбрать все"}
                    </button>
                  )}
                </div>

                <ul ref={albumListRef} className="card divide-y divide-line/60 p-1.5">
                  {albumVirtual.padTop > 0 && <li aria-hidden data-pad="1" style={{ height: albumVirtual.padTop }} />}
                  {albumData.tracks.slice(albumVirtual.start, albumVirtual.end).map((tr, j) => {
                    const i = j + albumVirtual.start;
                    return (
                    <li key={tr.id}>
                      <button
                        aria-label={`Включить «${tr.title}»`}
                        className="row-hover flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left"
                        onClick={() => {
                          if (selecting) {
                            setPicked((s) => {
                              const n = new Set(s);
                              if (n.has(i)) n.delete(i); else n.add(i);
                              return n;
                            });
                          } else {
                            playTrackItems(albumData.tracks, i, albumData.title);
                          }
                        }}
                      >
                        {selecting ? (
                          <span className={cn("grid h-6 w-6 place-items-center rounded-full border-2 transition-all", picked.has(i) ? "border-tint bg-tint text-tint-ink" : "border-line text-transparent")}>
                            <Check size={13} strokeWidth={3} />
                          </span>
                        ) : (
                          <span className="w-6 text-center text-sm text-muted tnum">{i + 1}</span>
                        )}
                        <span className="min-w-0 flex-1 truncate text-[0.93rem] font-semibold">{tr.title}</span>
                        {tr.duration ? <span className="text-xs text-muted tnum">{fmtClock(tr.duration)}</span> : null}
                      </button>
                    </li>
                    );
                  })}
                  {albumVirtual.padBottom > 0 && <li aria-hidden data-pad="1" style={{ height: albumVirtual.padBottom }} />}
                </ul>

                {albumData.source === "cd-image" && (
                  <p className="rounded-2xl bg-surface-2 p-3.5 text-xs leading-relaxed text-muted">
                    Этот релиз хранится как аудио CD-образ. Читаем только дорожки, отмеченные в .cue, — без скачивания всего диска.
                  </p>
                )}
                {albumData.notice && (
                  <p className="rounded-2xl bg-surface-2 p-3.5 text-xs leading-relaxed text-muted">
                    {albumData.notice}
                  </p>
                )}
              </>
            ) : null}

            <div className="card flex items-center justify-between gap-3 px-4 py-3">
              <div>
                <div className="text-sm font-semibold">Internet Archive</div>
                <div className="text-xs text-muted">Страница оригинала и лицензия</div>
              </div>
              <a
                className="btn btn-ghost btn-sm"
                href={`https://archive.org/details/${encodeURIComponent(openAlbum.id)}`}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={14} /> Открыть
              </a>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
