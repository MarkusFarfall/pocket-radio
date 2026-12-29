import { lazy, memo, Suspense, useEffect, useState } from "react";
import { cn } from "../../utils/cn";
import type { FeedContentFilter } from "../../lib/infiniteFeed";
import { InfiniteFeed } from "./InfiniteFeedView";
import { PageHeader } from "../ui/primitives";
import { safeStorage } from "../../lib/safeStorage";
import { TABS, readInitialDiscoverTab, type DiscoverProps, type Sub } from "./discover/types";
export type { DiscoverProps };

const loadPacks = () => import("./discover/PacksTab").then((m) => ({ default: m.Packs }));
const loadWebSearch = () => import("./discover/WebSearchTab").then((m) => ({ default: m.WebSearch }));
const loadPodcasts = () => import("./discover/PodcastsTab").then((m) => ({ default: m.Podcasts }));
const loadCollections = () => import("./discover/CollectionsTab").then((m) => ({ default: m.Collections }));
const loadM3U = () => import("./discover/M3UTab").then((m) => ({ default: m.M3U }));

const Packs = lazy(loadPacks);
const WebSearch = lazy(loadWebSearch);
const Podcasts = lazy(loadPodcasts);
const Collections = lazy(loadCollections);
const M3U = lazy(loadM3U);

function prefetchSub(id: Sub) {
  if (id === "packs") void loadPacks();
  else if (id === "search") void loadWebSearch();
  else if (id === "podcasts") void loadPodcasts();
  else if (id === "collections") void loadCollections();
  else if (id === "playlists") void loadM3U();
}

export const Discover = memo(function Discover(p: DiscoverProps) {
  const [sub, setSub] = useState<Sub>(readInitialDiscoverTab);
  const [feedPreset, setFeedPreset] = useState<FeedContentFilter>("all");

  useEffect(() => {
    safeStorage.removeItem("radio.discoverTab");
  }, []);

  useEffect(() => {
    if (p.feedSearch?.nonce) setSub("feed");
  }, [p.feedSearch?.nonce]);

  const jumpToFeed = (preset: FeedContentFilter) => {
    setFeedPreset(preset);
    setSub("feed");
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Откройте новое"
        title="Найти"
        subtitle="Бесконечная лента подкастов и офлайн-музыки, мировые радиостанции, паки и каталоги."
      />

      {/* Мобильная сетка разделов — симметричная сетка 2×3 без скрытой прокрутки */}
      <div className="grid grid-cols-2 gap-2 md:hidden" role="tablist" aria-label="Разделы обзора">
        {TABS.map(([id, label, hint, I], idx) => {
          const active = sub === id;
          const wide = idx === TABS.length - 1 && TABS.length % 2 === 1;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onPointerEnter={() => prefetchSub(id)}
              onFocus={() => prefetchSub(id)}
              onClick={() => {
                if (id === "feed") setFeedPreset("all");
                setSub(id);
              }}
              className={cn(
                "flex items-center gap-2 rounded-2xl border p-2.5 text-left transition active:scale-[0.97]",
                wide && "col-span-2",
                active
                  ? "border-transparent bg-tint text-tint-ink shadow-[0_8px_20px_-10px_color-mix(in_oklab,var(--tint)_80%,transparent)]"
                  : "border-line bg-surface text-ink hover:bg-surface-2"
              )}
            >
              <span
                className={cn(
                  "grid h-8 w-8 shrink-0 place-items-center rounded-xl transition-colors",
                  active ? "bg-black/10 text-tint-ink" : "bg-tint-soft text-accent"
                )}
              >
                <I size={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.8rem] font-bold leading-tight">{label}</span>
                <span className={cn("mt-0.5 block truncate text-[0.68rem] leading-tight", active ? "opacity-75" : "text-muted")}>
                  {hint}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Планшет / десктоп: парящая полупрозрачная капсула без прямоугольной подложки */}
      <div className="sticky top-2 z-30 hidden overflow-x-auto py-1 no-scrollbar md:block" data-discover-tabs>
        <div
          className="seg seg-dock min-w-max"
          style={{ ["--n" as string]: TABS.length, ["--i" as string]: TABS.findIndex((t) => t[0] === sub) }}
          role="tablist"
          aria-label="Разделы обзора"
        >
          <span className="seg-thumb" />
          {TABS.map(([id, label, , I]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={sub === id}
              className="seg-btn !px-2.5 md:!text-[0.78rem] lg:!px-4.5 lg:!text-[0.85rem] xl:!px-3 xl:!text-[0.8rem]"
              onPointerEnter={() => prefetchSub(id)}
              onFocus={() => prefetchSub(id)}
              onClick={() => {
                if (id === "feed") setFeedPreset("all");
                setSub(id);
              }}
            >
              <I size={16} /> {label}
            </button>
          ))}
        </div>
      </div>
      <div key={sub} className="page-enter">
        {sub === "feed" && (
          <InfiniteFeed
            online={p.online}
            cachedIds={p.cachedIds}
            activeStation={p.activeStation}
            playStatus={p.playStatus}
            initialContent={feedPreset}
            onGlobeSearch={p.onGlobeSearch}
            initialFeedQuery={p.feedSearch?.q}
            feedQueryNonce={p.feedSearch?.nonce}
            personalSeeds={p.feedPersonal}
          />
        )}
        {sub !== "feed" && (
          <Suspense
            fallback={
              <div className="card flex items-center justify-center gap-2.5 py-14 text-sm text-muted">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
                Загрузка раздела…
              </div>
            }
          >
            {sub === "packs" && <Packs {...p} />}
            {sub === "search" && <WebSearch {...p} />}
            {sub === "podcasts" && <Podcasts {...p} onOpenFeed={() => jumpToFeed("podcasts")} />}
            {sub === "collections" && <Collections {...p} onOpenFeed={() => jumpToFeed("music")} />}
            {sub === "playlists" && <M3U {...p} />}
          </Suspense>
        )}
      </div>
    </div>
  );
});
