import { AudioLines, ChartColumn, Compass, House, LayoutGrid, ListMusic, Settings, type LucideIcon } from "lucide-react";

export type Tab = "home" | "catalog" | "tracks" | "playlists" | "discover" | "stats" | "settings";

/** Совпадает с `src/lib/nav.ts` старого проекта (те же id/label/icon). */
export const NAV: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: "home", label: "Главная", icon: House },
  { id: "catalog", label: "Каталог", icon: LayoutGrid },
  { id: "tracks", label: "Треки", icon: AudioLines },
  { id: "playlists", label: "Плейлисты", icon: ListMusic },
  { id: "discover", label: "Слушать", icon: Compass },
  { id: "stats", label: "Статистика", icon: ChartColumn },
  { id: "settings", label: "Настройки", icon: Settings },
];

/** На телефоне в нижней панели 4 раздела + «Ещё» (статистика и настройки уезжают туда). */
export const MOBILE_PRIMARY: Tab[] = ["home", "catalog", "tracks", "playlists", "discover"];
