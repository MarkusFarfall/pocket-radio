import { useEffect, useRef, useState } from "react";
import { ChevronDown, RotateCcw, Loader2, Shuffle, SlidersHorizontal, ThumbsUp, WifiOff, X } from "lucide-react";
import { cn } from "../../../utils/cn";
import type { Draft } from "../../types";
import { catalogViaLabel, lastCatalogVia, loadCountries, loadLanguages, onCatalogVia, searchStationsPage, type CountryInfo, type Found, type LangInfo, type Order } from "../../../lib/radiobrowser";
import { gardenSearch, somaChannels } from "../../../lib/sources";
import { toast } from "../../ui/Modal";
import { Chip, EmptyState, SearchInput, Segmented, Select } from "../../ui/primitives";
import type { CatalogVia } from "../../../lib/radiobrowser";
import { safeStorage } from "../../../lib/safeStorage";
import type { DiscoverProps } from "./types";
import { DraftRow, normDraftUrl } from "./DraftRow";

/* ---------------------------- Поиск станций ---------------------------- */
const QUICK_TAGS: [string, string][] = [
  ["jazz", "Джаз"],
  ["house", "Хаус"],
  ["80s", "Ретро"],
  ["pop", "Поп"],
  ["lofi", "Lo-Fi"],
  ["classic rock", "Классик-рок"],
  ["ambient", "Эмбиент"],
  ["synthwave", "Синтвейв"],
  ["classical", "Классика"],
];

/** Сценарий «нашёл с главной» (E0–E1): разовый handoff из HomeEmpty — pr.pendingSearch. */
function readPendingSearch(): { q?: string; tag?: string; country?: string } | null {
  try {
    const raw = safeStorage.getItem("pr.pendingSearch");
    if (!raw) return null;
    const v = JSON.parse(raw) as { q?: string; tag?: string; country?: string };
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

export function WebSearch(p: DiscoverProps) {
  const [src, setSrc] = useState<"rb" | "rg" | "soma">("rb");
  const [via, setVia] = useState<CatalogVia | null>(lastCatalogVia());
  useEffect(() => onCatalogVia(setVia), []);
  /** E5: авто-фолбэк — Radio Browser упал, показываем Radio Garden с честной пометкой. */
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [pending] = useState(readPendingSearch);
  useEffect(() => {
    safeStorage.removeItem("pr.pendingSearch");
  }, []);
  const [q, setQ] = useState(pending?.q ?? "");
  const [filters, setFilters] = useState(false);
  const [tag, setTag] = useState<string | null>(pending?.tag ?? null);
  const [country, setCountry] = useState(pending?.country ?? "all");
  const [lang, setLang] = useState("all");
  const [codec, setCodec] = useState("all");
  const [bitrate, setBitrate] = useState("0");
  const [order, setOrder] = useState<Order>("clickcount");
  const [countries, setCountries] = useState<CountryInfo[]>([]);
  const [langs, setLangs] = useState<LangInfo[]>([]);
  const [res, setRes] = useState<Found[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  /** Дозагрузка следующей порции Radio Browser (`offset` belongs to the upstream query). */
  const [more, setMore] = useState<{ busy: boolean; hasMore: boolean; offset: number }>({ busy: false, hasMore: false, offset: 0 });
  /** Сколько фильтров включено — бейдж на кнопке «Фильтры». */
  const activeFilters = (country !== "all" ? 1 : 0) + (lang !== "all" ? 1 : 0) + (codec !== "all" ? 1 : 0) + (bitrate !== "0" ? 1 : 0);
  const resetFilters = () => {
    setCountry("all");
    setLang("all");
    setCodec("all");
    setBitrate("0");
  };
  /** E6: первая станция из поиска — одноразовая подсказка закрепления в каталоге. */
  const previewFromSearch = (d: Draft, list?: Draft[], title?: string) => {
    if (!p.isAdded(d) && !safeStorage.getItem("radio.findPinHint")) {
      try {
        safeStorage.setItem("radio.findPinHint", "1");
      } catch {
        /* ignore */
      }
      toast(`Добавить «${d.name ?? "станцию"}» в каталог?`, "info", { label: "Добавить", run: () => p.onToggleDraft(d) });
    }
    p.onPreview(d, list, title);
  };
  const searchProps: DiscoverProps = { ...p, onPreview: previewFromSearch };

  const [recent, setRecent] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(safeStorage.getItem("radio.recentSearches") ?? "[]") as unknown;
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string").slice(0, 5) : [];
    } catch {
      return [];
    }
  });
  const rememberRecent = (value: string) => {
    setRecent((prev) => {
      const next = [value, ...prev.filter((x) => x !== value)].slice(0, 5);
      try {
        safeStorage.setItem("radio.recentSearches", JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  useEffect(() => {
    if (!p.online) return;
    void loadCountries().then(setCountries).catch(() => undefined);
    void loadLanguages().then(setLangs).catch(() => undefined);
  }, [p.online]);

  useEffect(() => {
    if (!p.online) return;
    const ctl = new AbortController();
    const delay = q.trim() ? 320 : 40;
    setLoading(true);
    setErr(null);
    setMore({ busy: false, hasMore: false, offset: 0 });
    const timer = window.setTimeout(async () => {
      try {
        if (src === "soma") {
          const all = await somaChannels();
          if (ctl.signal.aborted) return;
          const needle = (q.trim() || tag || "").toLowerCase();
          setRes(
            needle
              ? all.filter((c) => `${c.name} ${c.genre} ${c.note} ${(c.tags ?? []).join(" ")}`.toLowerCase().includes(needle))
              : all
          );
        } else if (src === "rg") {
          // Radio Garden — тяжёлый fuzzy-поиск: не бьём прокси без запроса от 2 символов или тега
          const term = q.trim() || tag || "";
          if (term.length < 2) {
            setRes([]);
            setLoading(false);
            return;
          }
          const items = await gardenSearch(term, ctl.signal);
          if (!ctl.signal.aborted) setRes(items);
        } else {
          const page = await searchStationsPage({
            name: q.trim() || undefined,
            tag: tag || undefined,
            country: country === "all" ? undefined : country,
            language: lang === "all" ? undefined : lang,
            codec: codec === "all" ? undefined : codec,
            bitrateMin: Number(bitrate) || undefined,
            order,
            limit: 40,
            signal: ctl.signal,
          });
          if (!ctl.signal.aborted) {
            setRes(page.items);
            setMore({ busy: false, hasMore: page.hasMore, offset: page.nextOffset });
            const rawQuery = q.trim();
            if (page.items.length > 0 && rawQuery) rememberRecent(rawQuery);
          }
        }
      } catch (e) {
        if (!ctl.signal.aborted && (e as Error).name !== "AbortError") {
          const msg = (e as Error).message || "Не удалось выполнить поиск";
          // Обрыв сети браузер отдаёт как "Failed to fetch" — показываем честный локализованный текст (аудит №57)
          const normalized = /failed to fetch|networkerror|load failed/i.test(msg) ? "Каталог Radio Browser недоступен — проверьте подключение" : msg;
          // Весь RB-каскад (прокси → резервный хост → зеркала → кэш) не ответил: L5 — запасной эфир.
          if (src === "rb" && /Каталог Radio Browser недоступен|проверьте подключение/i.test(normalized)) {
            setFallbackNotice("Radio Browser недоступен — показан Radio Garden (запасной каталог)");
            setSrc("rg");
          } else {
            setErr(normalized);
            setRes([]);
          }
        }
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, delay);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [p.online, src, q, tag, country, lang, codec, bitrate, order, nonce]);

  const loadMoreCtlRef = useRef<AbortController | null>(null);
  useEffect(() => {
    loadMoreCtlRef.current?.abort();
    loadMoreCtlRef.current = null;
    return () => {
      loadMoreCtlRef.current?.abort();
      loadMoreCtlRef.current = null;
    };
  }, [p.online, src, q, tag, country, lang, codec, bitrate, order, nonce]);

  if (!p.online) return <EmptyState icon={WifiOff} title="Поиск недоступен без сети" text="Готовые паки, шаблоны и ваш каталог работают офлайн." />;

  const loadMore = async () => {
    if (src !== "rb" || more.busy || !more.hasMore) return;
    loadMoreCtlRef.current?.abort();
    const ctl = new AbortController();
    loadMoreCtlRef.current = ctl;
    setMore((m) => ({ ...m, busy: true }));
    try {
      const page = await searchStationsPage({
        name: q.trim() || undefined,
        tag: tag || undefined,
        country: country === "all" ? undefined : country,
        language: lang === "all" ? undefined : lang,
        codec: codec === "all" ? undefined : codec,
        bitrateMin: Number(bitrate) || undefined,
        order,
        limit: 40,
        offset: more.offset,
        signal: ctl.signal,
      });
      if (ctl.signal.aborted) return;
      setRes((prev) => {
        const seen = new Set(prev.map((x) => normDraftUrl(x.url)));
        return [...prev, ...page.items.filter((x) => !seen.has(normDraftUrl(x.url)))];
      });
      setMore({ busy: false, hasMore: page.hasMore, offset: page.nextOffset });
    } catch {
      if (ctl.signal.aborted) return;
      setMore((m) => ({ ...m, busy: false }));
      toast("Не удалось догрузить ещё станции", "error");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2.5">
        <Segmented
          className="w-full sm:w-auto"
          value={src}
          onChange={(next) => {
            setFallbackNotice(null);
            setSrc(next);
          }}
          ariaLabel="Источник каталога"
          options={[
            { id: "rb", label: "Radio Browser" },
            { id: "rg", label: "Radio Garden" },
            { id: "soma", label: "SomaFM" },
          ]}
        />
        <div className="flex min-w-[14rem] flex-1 gap-2">
          <SearchInput className="min-w-0 flex-1" value={q} onChange={setQ} placeholder="Название, жанр, город…" />
          {res.length > 1 && (
            <button
              type="button"
              className="btn btn-ghost shrink-0 !px-3"
              title="Случайная станция из списка"
              aria-label="Случайная станция из списка"
              onClick={() => {
                const shuffled = [...res];
                for (let i = shuffled.length - 1; i > 0; i--) {
                  const j = Math.floor(Math.random() * (i + 1));
                  [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
                }
                const curUrl = normDraftUrl(p.activeStation?.url);
                const pick = shuffled.find((x) => normDraftUrl(x.url) !== curUrl) ?? shuffled[0];
                searchProps.onPreview(pick, shuffled, "Случайные станции");
              }}
            >
              <Shuffle size={16} />
            </button>
          )}
          {src === "rb" && (
            <button type="button" aria-label="Фильтры" aria-expanded={filters} className={cn("btn btn-ghost shrink-0 !px-3.5", (filters || activeFilters > 0) && "!border-accent bg-tint-soft")} onClick={() => setFilters(!filters)}>
              <SlidersHorizontal size={16} /> <span className="hidden sm:inline">Фильтры</span>
              {activeFilters > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-tint px-1 text-[0.7rem] font-bold text-tint-ink">{activeFilters}</span>}
            </button>
          )}
        </div>
      </div>

      {src === "rb" && (
        <div
          className="grid transition-[grid-template-rows,opacity] duration-500"
          style={{ gridTemplateRows: filters ? "1fr" : "0fr", opacity: filters ? 1 : 0, transitionTimingFunction: "var(--ease)" }}
        >
          <div className="overflow-hidden">
            <div className="card grid gap-3 p-3.5 sm:grid-cols-2 lg:grid-cols-4">
              <Select label="Страна" value={country} onChange={setCountry}>
                <option value="all">Все страны</option>
                {countries.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} ({c.count})
                  </option>
                ))}
              </Select>
              <Select label="Язык" value={lang} onChange={setLang}>
                <option value="all">Любой язык</option>
                {langs.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </Select>
              <Select label="Формат" value={codec} onChange={setCodec}>
                <option value="all">Любой формат</option>
                <option value="MP3">MP3</option>
                <option value="AAC">AAC</option>
                <option value="OGG">OGG</option>
                <option value="FLAC">FLAC</option>
              </Select>
              <Select label="Минимальный битрейт" value={bitrate} onChange={setBitrate}>
                <option value="0">Любой битрейт</option>
                <option value="64">от 64 кбит/с</option>
                <option value="128">от 128 кбит/с</option>
                <option value="192">от 192 кбит/с</option>
              </Select>
              <Select label="Сортировка" value={order} onChange={(v) => setOrder(v as Order)} className="sm:col-span-2">
                <option value="clickcount">Популярные</option>
                <option value="clicktrend">В тренде</option>
                <option value="votes">По голосам</option>
                <option value="changetimestamp">Недавно обновлены</option>
                <option value="random">Случайные</option>
              </Select>
            </div>
          </div>
        </div>
      )}

      {fallbackNotice && (
        <div role="status" className="flex items-center gap-2 rounded-2xl border border-line bg-surface-2 px-3 py-2 text-xs">
          <WifiOff size={14} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1 text-muted">{fallbackNotice}</span>
          <button type="button" className="btn btn-ghost btn-sm shrink-0" aria-label="Скрыть уведомление" onClick={() => setFallbackNotice(null)}>
            <X size={14} />
          </button>
        </div>
      )}

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar lg:mx-0 lg:px-0">
        <Chip active={!tag} onClick={() => setTag(null)}>Все</Chip>
        {QUICK_TAGS.map(([id, label]) => (
          <Chip key={id} tint active={tag === id} onClick={() => setTag(tag === id ? null : id)}>
            {label}
          </Chip>
        ))}
      </div>

      {recent.length > 0 && !q.trim() && (
        <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 no-scrollbar lg:mx-0 lg:px-0">
          <span className="eyebrow shrink-0">Недавние</span>
          {recent.map((r) => (
            <Chip key={r} onClick={() => setQ(r)}>
              {r}
            </Chip>
          ))}
        </div>
      )}

      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1">
        <span className="eyebrow">
          {q.trim() ? `Результаты: «${q.trim()}»` : tag ? `Подборка: ${tag}` : "Популярные в мировом каталоге"}
          {!loading && !err && res.length > 0 && <span className="ml-2 font-semibold normal-case tracking-normal text-ink/70">· {res.length}</span>}
        </span>
        {/* Нормальный прокси не кричит о себе: статус появляется только на запасных слоях или при задержке */}
        {src === "rb" && via && (via.via !== "прокси" || via.ms > 2500) && (
          <span className="text-[0.7rem] text-muted">Каталог: {catalogViaLabel(via)}</span>
        )}
        {src === "rb" && activeFilters > 0 && (
          <span className="inline-flex items-center gap-2 text-[0.75rem] font-semibold text-muted">
            Активных фильтров: {activeFilters}
            <button type="button" className="pill-link !h-6 !px-2 !text-[0.72rem]" onClick={resetFilters}>
              <X size={11} /> Сбросить
            </button>
          </span>
        )}
      </div>

      <div className="card p-1.5">
        {loading ? (
          Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 px-2.5 py-2">
              <i className="skeleton h-12 w-12 rounded-2xl" />
              <div className="flex-1 space-y-2">
                <i className="skeleton block h-3.5 w-1/2 rounded" />
                <i className="skeleton block h-3 w-1/3 rounded" />
              </div>
            </div>
          ))
        ) : err ? (
          <div className="p-8 text-center text-sm text-bad" role="alert">
            {err}
            <div className="mt-3">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNonce((n) => n + 1)}>
                <RotateCcw size={14} /> Повторить
              </button>
            </div>
          </div>
        ) : res.length ? (
          res.map((r, i) => (
            <DraftRow
              key={r.id || r.url}
              d={r}
              p={searchProps}
              list={res}
              sourceTitle={
                src === "soma"
                  ? "SomaFM"
                  : src === "rg"
                    ? "Radio Garden"
                    : order === "random"
                      ? "Случайные станции"
                      : "Radio Browser"
              }
              i={i}
              extra={
                <span className="hidden shrink-0 items-center gap-2 text-xs text-muted md:flex">
                  {r.codec && <span className="tag">{r.codec}</span>}
                  {r.votes > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <ThumbsUp size={12} /> {r.votes.toLocaleString("ru")}
                    </span>
                  )}
                </span>
              }
            />
          ))
        ) : (
          <div className="p-8 text-center text-sm text-muted">
            <span>Ничего не нашлось. Попробуйте другой запрос или источник.</span>
            {(q.trim() || tag || activeFilters > 0) && src === "rb" && (
              <div className="mt-3">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => { setQ(""); setTag(null); resetFilters(); }}
                >
                  <X size={14} /> Сбросить запрос
                </button>
              </div>
            )}
          </div>
        )}
        {!loading && !err && res.length > 0 && src === "rb" && more.hasMore && order !== "random" && (
          <div className="border-t border-line/60 p-3 text-center">
            <button type="button" className="btn btn-soft btn-sm" disabled={more.busy} onClick={() => void loadMore()}>
              {more.busy ? <Loader2 size={14} className="animate-spin" /> : <ChevronDown size={14} />}
              Показать ещё
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
