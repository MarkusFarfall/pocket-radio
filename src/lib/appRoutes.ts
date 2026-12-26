import type { Tab } from "../design/nav";

export interface AppRoute {
  tab: Tab;
  playlistId?: string | null;
  stationId?: string | null;
  globe?: boolean;
  /** true — URL явно задавал раздел (а не корень "/"). */
  explicit: boolean;
}

const TAB_TO_PATH: Record<Tab, string> = {
  home: "/",
  catalog: "/catalog",
  tracks: "/tracks",
  playlists: "/playlists",
  discover: "/discover",
  stats: "/stats",
  settings: "/settings",
};

const PATH_TO_TAB = new Map<string, Tab>([
  ["/", "home"],
  ["/home", "home"],
  ["/catalog", "catalog"],
  ["/tracks", "tracks"],
  ["/playlists", "playlists"],
  ["/discover", "discover"],
  ["/stats", "stats"],
  ["/settings", "settings"],
]);

/** Чистый путь URL для раздела приложения. */
export function tabToPath(tab: Tab): string {
  return TAB_TO_PATH[tab];
}

/** Путь URL для конкретного плейлиста. */
export function playlistToPath(id: string): string {
  return `/playlists/${encodeURIComponent(id)}`;
}

/** Путь URL для конкретной станции. */
export function stationToPath(id: string): string {
  return `/station/${encodeURIComponent(id)}`;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Разбирает pathname (или полный URL) в маршрут приложения. */
export function parseAppRoute(input: string): AppRoute {
  let pathname = input;
  if (/^https?:\/\//i.test(input)) {
    try {
      pathname = new URL(input).pathname;
    } catch {
      return { tab: "home", explicit: false };
    }
  }
  const clean = pathname.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  const exact = PATH_TO_TAB.get(clean);
  if (exact) {
    return { tab: exact, explicit: clean !== "/" };
  }
  const plMatch = clean.match(/^\/playlists\/([^/]+)$/);
  if (plMatch) {
    return { tab: "playlists", playlistId: safeDecode(plMatch[1]), explicit: true };
  }
  const stMatch = clean.match(/^\/station\/([^/]+)$/);
  if (stMatch) {
    return { tab: "catalog", stationId: safeDecode(stMatch[1]), explicit: true };
  }
  if (clean === "/globe") {
    return { tab: "home", globe: true, explicit: true };
  }
  return { tab: "home", explicit: false };
}

/** Полный URL приложения для указанного пути с учётом origin. */
export function absoluteAppUrl(path: string, hash = ""): string {
  const origin = typeof location !== "undefined" ? location.origin : "";
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${origin}${normalized}${hash}`;
}
