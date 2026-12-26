import { useMemo, useState } from "react";
import { ChevronDown, ListPlus, Play, Search as SearchIcon } from "lucide-react";
import { cn } from "../../../utils/cn";
import type { Draft } from "../../types";
import { PACKS, type Pack } from "../../../lib/packs";
import { Cover } from "../../ui/Cover";
import { toast } from "../../ui/Modal";
import { Chip, EmptyState, SearchInput, Segmented } from "../../ui/primitives";
import { hueOf, plural } from "../../util";
import type { DiscoverProps } from "./types";
import { DraftRow, draftStation } from "./DraftRow";

/* ------------------------------- Паки ------------------------------- */
const CURATOR_PACK_IDS = new Set(["somafm", "curators"]);

function packKind(pk: Pack): "genres" | "countries" | "curators" {
  if (pk.group === "Страны") return "countries";
  if (CURATOR_PACK_IDS.has(pk.id)) return "curators";
  return "genres";
}

function packTopGenres(pk: Pack, max = 3): string[] {
  const counts = new Map<string, number>();
  for (const s of pk.stations) {
    if (s.genre) counts.set(s.genre, (counts.get(s.genre) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([g]) => g);
}

export function Packs(p: DiscoverProps) {
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"all" | "genres" | "countries" | "curators">("all");
  const [selectedGenre, setSelectedGenre] = useState<string | null>(null);
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const genreStats = useMemo(() => {
    const seenByGenre = new Map<string, Map<string, Draft>>();
    for (const pk of PACKS) {
      for (const s of pk.stations) {
        const g = s.genre?.trim();
        if (!g) continue;
        const key = (s.url ?? s.name ?? "").trim().toLowerCase();
        if (!key) continue;
        let bucket = seenByGenre.get(g);
        if (!bucket) {
          bucket = new Map();
          seenByGenre.set(g, bucket);
        }
        if (!bucket.has(key)) bucket.set(key, s);
      }
    }
    return [...seenByGenre.entries()]
      .map(([genre, map]) => ({ genre, stations: [...map.values()], count: map.size }))
      .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre, "ru"));
  }, []);

  const countryPacks = useMemo(() => PACKS.filter((pk) => pk.group === "Страны"), []);

  const activeGenreEntry = useMemo(
    () => (mode === "genres" && selectedGenre ? genreStats.find((g) => g.genre === selectedGenre) ?? null : null),
    [mode, selectedGenre, genreStats]
  );

  const filteredGenreStations = useMemo(() => {
    if (!activeGenreEntry) return [];
    const needle = q.trim().toLowerCase();
    if (!needle) return activeGenreEntry.stations;
    return activeGenreEntry.stations.filter((s) =>
      `${s.name ?? ""} ${s.city ?? ""} ${s.mood ?? ""} ${(s.tags ?? []).join(" ")} ${s.note ?? ""}`.toLowerCase().includes(needle)
    );
  }, [activeGenreEntry, q]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return PACKS.filter((pk) => {
      const kind = packKind(pk);
      if (mode === "genres") {
        if (kind !== "genres") return false;
        if (selectedGenre && !pk.stations.some((s) => s.genre === selectedGenre)) return false;
      } else if (mode === "countries") {
        if (kind !== "countries") return false;
        if (selectedCountry && pk.id !== selectedCountry) return false;
      } else if (mode === "curators") {
        if (kind !== "curators") return false;
      }
      if (!needle) return true;
      return `${pk.title} ${pk.desc} ${pk.stations.map((s) => `${s.name ?? ""} ${s.genre ?? ""} ${s.city ?? ""}`).join(" ")}`
        .toLowerCase()
        .includes(needle);
    });
  }, [mode, selectedGenre, selectedCountry, q]);

  const handleModeChange = (next: "all" | "genres" | "countries" | "curators") => {
    setMode(next);
    if (next !== "genres") setSelectedGenre(null);
    if (next !== "countries") setSelectedCountry(null);
  };

  const addDraftList = (drafts: Draft[], emptyMsg = "Все станции этого набора уже в каталоге") => {
    const n = drafts.filter((s) => !p.isAdded(s));
    if (!n.length) {
      toast(emptyMsg, "info");
      return;
    }
    p.onAddDrafts(n);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <SearchInput className="min-w-[14rem] flex-1" value={q} onChange={setQ} placeholder="Найти пак, жанр, страну или станцию" />
        <Segmented
          className="w-full sm:w-auto"
          value={mode}
          onChange={handleModeChange}
          ariaLabel="Тип паков"
          options={[
            { id: "all", label: "Все паки" },
            { id: "genres", label: "По жанрам" },
            { id: "countries", label: "По странам" },
            { id: "curators", label: "Сети" },
          ]}
        />
      </div>

      {mode === "genres" && (
        <div className="card rise space-y-3 p-3.5 md:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="eyebrow">Жанровый навигатор</div>
              <p className="mt-0.5 text-xs text-muted">
                Выберите жанр, чтобы собрать все подходящие станции из всех паков сразу или отфильтровать тематические подборки.
              </p>
            </div>
            {selectedGenre && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedGenre(null)}>
                Сбросить жанр
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Chip active={!selectedGenre} onClick={() => setSelectedGenre(null)}>
              Все жанровые паки <span className="opacity-60">{PACKS.filter((pk) => packKind(pk) === "genres").length}</span>
            </Chip>
            {genreStats.map((g) => (
              <Chip
                key={g.genre}
                tint
                active={selectedGenre === g.genre}
                onClick={() => setSelectedGenre(selectedGenre === g.genre ? null : g.genre)}
              >
                {g.genre} <span className="opacity-60">{g.count}</span>
              </Chip>
            ))}
          </div>
        </div>
      )}

      {mode === "countries" && (
        <div className="card rise space-y-2.5 p-3.5 md:p-4">
          <div className="eyebrow">Выбор страны</div>
          <div className="flex flex-wrap gap-2">
            <Chip active={!selectedCountry} onClick={() => setSelectedCountry(null)}>
              Все страны <span className="opacity-60">{countryPacks.length}</span>
            </Chip>
            {countryPacks.map((cp) => (
              <Chip
                key={cp.id}
                tint
                active={selectedCountry === cp.id}
                onClick={() => {
                  const next = selectedCountry === cp.id ? null : cp.id;
                  setSelectedCountry(next);
                  if (next) setOpen(next);
                }}
              >
                {cp.title} <span className="opacity-60">{cp.stations.length}</span>
              </Chip>
            ))}
          </div>
        </div>
      )}

      {activeGenreEntry && (
        <section
          className="hero-soft rise overflow-hidden rounded-[var(--r-card)]"
          style={{ ["--h" as string]: hueOf(activeGenreEntry.genre) }}
        >
          <div className="rings-bg p-4 md:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="eyebrow !text-current opacity-65">
                  Сводная волна жанра · {filteredGenreStations.length} {plural(filteredGenreStations.length, "станция", "станции", "станций")}
                </div>
                <h3 className="mt-1 font-display text-2xl font-bold leading-tight tracking-tight">{activeGenreEntry.genre}</h3>
                <p className="mt-1 text-sm opacity-75">
                  Все станции жанра «{activeGenreEntry.genre}», собранные из жанровых, страновых и кураторских паков.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {filteredGenreStations.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm bg-[oklch(0.2_0.05_var(--h))] text-[oklch(0.97_0.03_var(--h))] dark:bg-[oklch(0.96_0.04_var(--h))] dark:text-[oklch(0.22_0.05_var(--h))]"
                    onClick={() => p.onPreview(filteredGenreStations[0], filteredGenreStations, `Жанр: ${activeGenreEntry.genre}`)}
                  >
                    <Play size={14} fill="currentColor" strokeWidth={0} /> Слушать жанр
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm bg-current/12"
                  onClick={() => addDraftList(filteredGenreStations, "Все станции этого жанра уже в каталоге")}
                >
                  <ListPlus size={15} /> В каталог ({filteredGenreStations.filter((s) => !p.isAdded(s)).length})
                </button>
              </div>
            </div>
          </div>
          {filteredGenreStations.length > 0 ? (
            <div className="m-2 rounded-2xl bg-surface p-1.5 text-ink md:m-3 md:grid md:grid-cols-2">
              {filteredGenreStations.map((s, k) => (
                <DraftRow
                  key={(s.url || s.name || "") + k}
                  d={s}
                  p={p}
                  list={filteredGenreStations}
                  sourceTitle={`Жанр: ${activeGenreEntry.genre}`}
                  i={Math.min(k, 5)}
                />
              ))}
            </div>
          ) : (
            <div className="m-3 rounded-2xl bg-surface p-4 text-center text-sm text-muted">
              По запросу «{q}» в жанре «{activeGenreEntry.genre}» станций не нашлось.
            </div>
          )}
        </section>
      )}

      {list.length > 0 && (
        <div className="flex items-center justify-between px-0.5 text-xs font-semibold text-muted">
          <span>
            {mode === "genres"
              ? selectedGenre
                ? `Тематические паки с жанром «${selectedGenre}»: ${list.length}`
                : `Жанровые паки: ${list.length}`
              : mode === "countries"
                ? `Страновые подборки: ${list.length}`
                : mode === "curators"
                  ? `Независимые радиосети и кураторы: ${list.length}`
                  : `Все паки: ${list.length}`}
          </span>
          {(q || selectedGenre || selectedCountry || mode !== "all") && (
            <button
              type="button"
              className="pill-link"
              onClick={() => {
                setQ("");
                setMode("all");
                setSelectedGenre(null);
                setSelectedCountry(null);
              }}
            >
              Показать все паки
            </button>
          )}
        </div>
      )}

      <div className="grid gap-3.5 md:grid-cols-2 lg:grid-cols-3">
        {list.map((pk, i) => {
          const isOpen = open === pk.id || (mode === "countries" && selectedCountry === pk.id);
          const have = pk.stations.filter((s) => p.isAdded(s)).length;
          const kind = packKind(pk);
          const topGenres = packTopGenres(pk, 3);
          return (
            <section
              key={pk.id}
              className={cn("hero-soft rise overflow-hidden rounded-[var(--r-card)]", isOpen && "md:col-span-2 lg:col-span-3")}
              style={{ ["--h" as string]: pk.hue, ["--i" as string]: Math.min(i, 9) }}
            >
              <div className="rings-bg p-4 md:p-5">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="eyebrow !text-current opacity-60">
                      {kind === "countries" ? "Страна" : kind === "curators" ? "Кураторская сеть" : "Жанровый пак"} · {pk.stations.length}{" "}
                      {plural(pk.stations.length, "станция", "станции", "станций")}
                    </div>
                    <h3 className="mt-1 font-display text-xl font-bold leading-tight tracking-tight">{pk.title}</h3>
                    <p className="mt-1.5 text-sm leading-snug opacity-75">{pk.desc}</p>
                    {topGenres.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {topGenres.map((g) => (
                          <button
                            key={g}
                            type="button"
                            onClick={() => {
                              setMode("genres");
                              setSelectedGenre(g);
                            }}
                            className="rounded-full bg-current/10 px-2.5 py-0.5 text-[0.7rem] font-semibold transition hover:bg-current/20"
                            title={`Открыть все станции жанра «${g}»`}
                          >
                            {g}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex -space-x-2.5">
                    {pk.stations.slice(0, 3).map((s, idx) => (
                      <Cover key={(s.url || s.name || "") + idx} s={draftStation(s)} size={40} radius={30} className="ring-[3px] ring-[var(--hero-bg)]" />
                    ))}
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn btn-sm bg-[oklch(0.2_0.05_var(--h))] text-[oklch(0.97_0.03_var(--h))] dark:bg-[oklch(0.96_0.04_var(--h))] dark:text-[oklch(0.22_0.05_var(--h))]"
                    onClick={() => addDraftList(pk.stations)}
                  >
                    <ListPlus size={15} /> {have === pk.stations.length ? "Всё в каталоге" : `Добавить все (${pk.stations.length - have})`}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm bg-current/10"
                    onClick={() => p.onPreview(pk.stations[0], pk.stations, pk.title)}
                  >
                    <Play size={14} fill="currentColor" strokeWidth={0} /> Слушать
                  </button>
                  <button type="button" className="btn btn-sm bg-current/10" onClick={() => setOpen(isOpen ? null : pk.id)} aria-expanded={isOpen}>
                    Состав <ChevronDown size={15} className={cn("transition-transform duration-500", isOpen && "rotate-180")} />
                  </button>
                </div>
              </div>
              <div className="grid transition-[grid-template-rows] duration-500" style={{ gridTemplateRows: isOpen ? "1fr" : "0fr", transitionTimingFunction: "var(--ease)" }}>
                <div className="overflow-hidden">
                  <div className="m-2 rounded-2xl bg-surface p-1.5 text-ink md:m-3 md:grid md:grid-cols-2">
                    {pk.stations.map((s, k) => (
                      <DraftRow key={(s.url || s.name || "") + k} d={s} p={p} list={pk.stations} sourceTitle={pk.title} i={k} />
                    ))}
                  </div>
                </div>
              </div>
            </section>
          );
        })}
      </div>
      {list.length === 0 && !activeGenreEntry && <EmptyState icon={SearchIcon} title="Ничего не найдено" text="Попробуйте другой жанр, страну или название станции." />}
    </div>
  );
}
