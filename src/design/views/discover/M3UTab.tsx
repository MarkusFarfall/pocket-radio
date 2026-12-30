import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Link2, ListPlus, Loader2, Pause, Play, Plus, Shuffle, WifiOff } from "lucide-react";
import { cn } from "../../../utils/cn";
import type { Draft } from "../../types";
import { importUrl } from "../../../lib/importer";
import { player } from "../../../lib/player";
import { fetchPlaylist, loadPlaylistIndex, type PlaylistInfo } from "../../../lib/sources";
import { Cover } from "../../ui/Cover";
import { Modal, toast } from "../../ui/Modal";
import { EmptyState, Eq, SearchInput, Segmented } from "../../ui/primitives";
import { plural } from "../../util";
import type { DiscoverProps } from "./types";
import { DraftRow, normDraftUrl } from "./DraftRow";

/* ------------------------------ Каталоги M3U ------------------------------ */
export function M3U(p: DiscoverProps) {
  const [type, setType] = useState<"all" | "top" | "country" | "genre">("all");
  const [q, setQ] = useState("");
  const [innerQ, setInnerQ] = useState("");
  const [url, setUrl] = useState("");
  const [catalogs, setCatalogs] = useState<PlaylistInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [importingUrl, setImportingUrl] = useState(false);
  const [opened, setOpened] = useState<{ info: PlaylistInfo; items: Draft[] } | null>(null);
  /** Сколько каталогов показываем сразу; «Показать ещё» добавляет по 60. */
  const [limit, setLimit] = useState(60);
  useEffect(() => {
    setLimit(60);
  }, [type, q]);

  useEffect(() => {
    if (!p.online) return;
    const ctl = new AbortController();
    setLoading(true);
    loadPlaylistIndex(ctl.signal)
      .then((list) => {
        if (!ctl.signal.aborted) setCatalogs(list);
      })
      .catch(() => {
        if (!ctl.signal.aborted) setCatalogs([]);
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    return () => ctl.abort();
  }, [p.online]);

  const openSeqRef = useRef(0);

  if (!p.online) return <EmptyState icon={WifiOff} title="Плейлисты недоступны без сети" text="Импортированные ранее станции остаются в каталоге." />;

  const matching = catalogs.filter(
    (c) => (type === "all" || c.type === type) && (!q || c.name.toLowerCase().includes(q.toLowerCase()))
  );
  const filtered = matching.slice(0, limit);

  const openCatalog = async (c: PlaylistInfo) => {
    const seq = ++openSeqRef.current;
    setBusyId(c.id);
    try {
      const items = await fetchPlaylist(c.url);
      if (seq !== openSeqRef.current) return;
      setInnerQ("");
      setOpened({ info: c, items });
    } catch (e) {
      if (seq !== openSeqRef.current) return;
      toast((e as Error).message || "Не удалось загрузить M3U-список", "error");
    } finally {
      if (seq === openSeqRef.current) setBusyId(null);
    }
  };

  const handleImportUrl = async () => {
    if (!url.trim() || importingUrl) return;
    setImportingUrl(true);
    try {
      const ok = await importUrl(url.trim());
      if (ok) setUrl("");
    } finally {
      setImportingUrl(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2.5">
        <Segmented
          className="w-full sm:w-auto"
          value={type}
          onChange={setType}
          ariaLabel="Тип плейлистов"
          options={[
            { id: "all", label: "Все" },
            { id: "top", label: "Популярные" },
            { id: "genre", label: "Жанры" },
            { id: "country", label: "Страны" },
          ]}
        />
        <SearchInput className="min-w-[14rem] flex-1" value={q} onChange={setQ} placeholder="Найти каталог" />
      </div>

      {!loading && matching.length > 0 && (
        <div className="px-1 text-xs font-semibold text-muted" role="status">
          Показано <span className="text-ink">{filtered.length}</span> из {matching.length}
          {q.trim() ? ` · поиск «${q.trim()}»` : ""}
        </div>
      )}

      <div className="card divide-y divide-line/60 p-1.5">
        {loading ? (
          Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 px-2.5 py-2.5">
              <i className="skeleton h-12 w-12 rounded-2xl" />
              <div className="flex-1 space-y-2">
                <i className="skeleton block h-3.5 w-1/3 rounded" />
                <i className="skeleton block h-3 w-1/4 rounded" />
              </div>
            </div>
          ))
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted">Каталоги не найдены.</div>
        ) : (
          filtered.map((c, i) => (
            <div key={`${c.type}-${c.id}`} className="row-hover flex items-center gap-3 rounded-2xl px-2.5 py-2.5 rise" style={{ ["--i" as string]: Math.min(i, 10) }}>
              <Cover s={{ name: c.name, icon: "g:radio" }} size={48} radius={26} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[0.93rem] font-semibold">{c.name}</div>
                <div className="truncate text-xs text-muted">
                  {c.count} {plural(c.count, "станция", "станции", "станций")}
                </div>
              </div>
              <span className="tag hidden sm:inline-flex">{c.type === "country" ? "Страна" : c.type === "genre" ? "Жанр" : "Топ"}</span>
              <button className="btn btn-ghost btn-sm" disabled={busyId === c.id} onClick={() => void openCatalog(c)}>
                {busyId === c.id ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />} Открыть
              </button>
            </div>
          ))
        )}
      </div>

      {!loading && matching.length > limit && (
        <div className="flex justify-center">
          <button type="button" className="btn btn-soft btn-sm" onClick={() => setLimit((n) => n + 60)}>
            <ChevronDown size={14} /> Показать ещё {Math.min(60, matching.length - limit)}
          </button>
        </div>
      )}

      <div className="card p-4 md:p-5">
        <div className="flex items-center gap-2 font-display text-lg font-bold tracking-tight">
          <Link2 size={19} /> Свой плейлист по ссылке
        </div>
        <p className="mt-1 text-sm text-muted">Любой M3U, M3U8 или PLS в интернете. Сервер должен разрешать запросы с других сайтов (CORS).</p>
        <div className="mt-3 flex gap-2">
          <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://raw.githubusercontent.com/…/list.m3u" onKeyDown={(e) => e.key === "Enter" && void handleImportUrl()} />
          <button className="btn btn-tint shrink-0" disabled={!url.trim() || importingUrl} onClick={() => void handleImportUrl()}>
            {importingUrl ? <Loader2 size={16} className="animate-spin" /> : "Импорт"}
          </button>
        </div>
      </div>

      <Modal
        open={!!opened}
        onClose={() => setOpened(null)}
        size="lg"
        mobile="page"
        eyebrow="Каталог M3U"
        title={opened?.info.name}
        footer={
          opened && (
            <div className="space-y-2.5">
              {/* Компактная живая панель плеера прямо внутри окна M3U, чтобы на телефоне сразу видеть статус эфира */}
              {p.activeStation && !p.activeStation.id.startsWith("ambient:") && (
                <div className="flex items-center gap-2.5 rounded-2xl border border-line bg-surface-2/85 p-2">
                  <Cover s={p.activeStation} size={38} radius={24} playing={p.playStatus === "playing"} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-bold">{p.activeStation.name}</span>
                      {p.playStatus === "playing" && <Eq active className="!h-2.5 shrink-0 text-accent" />}
                    </div>
                    <div className={cn("truncate text-[0.7rem]", p.playStatus === "error" ? "text-bad" : p.playStatus === "loading" ? "text-accent" : p.playStatus === "playing" ? "text-ok" : "text-muted")}>
                      {p.playStatus === "loading"
                        ? "Подключаемся…"
                        : p.playStatus === "playing"
                          ? p.nowMetaTitle
                            ? `В эфире · ${p.nowMetaTitle}`
                            : "В эфире"
                          : p.playStatus === "error"
                            ? "Поток не ответил"
                            : "На паузе"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      p.playStatus === "error" && p.activeStation
                        ? void player.play(p.activeStation, [p.activeStation.id])
                        : player.toggle()
                    }
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-tint text-tint-ink transition active:scale-90"
                    aria-label={p.playStatus === "playing" ? "Пауза" : "Слушать"}
                  >
                    {p.playStatus === "loading" ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : p.playStatus === "playing" ? (
                      <Pause size={15} fill="currentColor" strokeWidth={0} />
                    ) : (
                      <Play size={15} fill="currentColor" strokeWidth={0} className="ml-0.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => p.onToggleDraft(p.activeStation!)}
                    className={cn("btn btn-sm shrink-0 !h-9 !px-2.5", p.isAdded(p.activeStation) ? "btn-soft !border-ok/30" : "btn-ghost")}
                    title={p.isAdded(p.activeStation) ? "Убрать из каталога" : "Добавить в каталог"}
                  >
                    {p.isAdded(p.activeStation) ? <Check size={14} className="text-ok" /> : <Plus size={14} />}
                    <span className="text-xs">{p.isAdded(p.activeStation) ? "В каталоге" : "В каталог"}</span>
                  </button>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-xs text-muted">{opened.items.length} потоков · нажмите на станцию</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {opened.items.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm shrink-0 !px-2.5"
                      title="Случайная станция из этого списка"
                      aria-label="Случайная станция"
                      onClick={() => {
                        const shuffled = [...opened.items];
                        for (let i = shuffled.length - 1; i > 0; i--) {
                          const j = Math.floor(Math.random() * (i + 1));
                          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
                        }
                        const batch = shuffled.slice(0, 80);
                        const curUrl = normDraftUrl(p.activeStation?.url);
                        const pick = batch.find((x) => normDraftUrl(x.url) !== curUrl) ?? batch[0];
                        p.onPreview(pick, batch, "Случайные станции");
                      }}
                    >
                      <Shuffle size={15} /> <span className="hidden sm:inline">Случайно</span>
                    </button>
                  )}
                  <button
                    className="btn btn-tint btn-sm shrink-0"
                    onClick={() => {
                      const fresh = opened.items.filter((x) => !p.isAdded(x));
                      if (fresh.length) p.onAddDrafts(fresh);
                      else toast("Все станции уже в каталоге", "info");
                    }}
                  >
                    <ListPlus size={15} /> Добавить все
                    {opened.items.some((x) => p.isAdded(x)) && (
                      <span className="opacity-70">· новых {opened.items.filter((x) => !p.isAdded(x)).length}</span>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )
        }
      >
        {opened && (() => {
          const needle = innerQ.trim().toLowerCase();
          const filteredItems = needle
            ? opened.items.filter((x) => `${x.name ?? ""} ${x.genre ?? ""} ${x.city ?? ""}`.toLowerCase().includes(needle))
            : opened.items;
          const shown = filteredItems.slice(0, 200);
          return (
            <div className="px-3 pb-4">
              {opened.items.length > 8 && (
                <div className="sticky top-0 z-10 rounded-b-xl bg-surface/92 pb-2.5 pt-1 backdrop-blur-md">
                  <SearchInput value={innerQ} onChange={setInnerQ} placeholder="Найти станцию в этом списке…" />
                </div>
              )}
              {shown.length === 0 ? (
                <div className="py-10 text-center text-sm text-muted">В этом списке ничего не нашлось.</div>
              ) : (
                <div className="divide-y divide-line/60">
                  {shown.map((d, idx) => (
                    <DraftRow key={(d.url || "") + idx} d={d} p={p} list={shown} sourceTitle={opened.info.name} i={idx} />
                  ))}
                </div>
              )}
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
