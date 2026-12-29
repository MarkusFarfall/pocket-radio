import { Disc3, FileText, Globe2, Mic2, Package, Sparkles } from "lucide-react";
import type { ViewProps } from "../../contracts";
import type { Draft, PlayStatus, Station } from "../../types";
import { safeStorage } from "../../../lib/safeStorage";

export type Sub = "feed" | "packs" | "search" | "podcasts" | "collections" | "playlists";
export const TABS: [Sub, string, string, typeof Package][] = [
  ["feed", "Лента", "Подкасты и музыка", Sparkles],
  ["packs", "Паки", "Готовые подборки", Package],
  ["search", "Поиск станций", "Мировой каталог", Globe2],
  ["podcasts", "Подкасты", "Шоу и выпуски", Mic2],
  ["collections", "Каталог музыки", "Скачать в плеер", Disc3],
  ["playlists", "Каталоги M3U", "Списки потоков со всего мира", FileText],
];

/** StrictMode дважды вызывает инициализаторы: читаем ключ, но НЕ съедаем его — очистка в effect. */
export function readInitialDiscoverTab(): Sub {
  try {
    const requested = safeStorage.getItem("radio.discoverTab") as Sub | null;
    if (requested && TABS.some((t) => t[0] === requested)) return requested;
  } catch {
    /* ignore */
  }
  return "feed";
}

export interface DiscoverProps extends ViewProps {
  /** есть ли станция в каталоге пользователя (сравнение по url) */
  isAdded: (d: Draft) => boolean;
  onAddDrafts: (d: Draft[]) => void;
  onToggleDraft: (d: Draft) => void;
  onPreview: (d: Draft, list?: Draft[], sourceTitle?: string) => void;
  activeStation?: Station | null;
  playStatus?: PlayStatus;
  nowMetaTitle?: string | null;
  /** Открыть глобус с поиском города по запросу из ленты. */
  onGlobeSearch?: (query: string) => void;
  /** Поиск исполнителя из плеера/треков: вкладка ленты открывается с этим запросом. */
  feedSearch?: { q: string; nonce: number } | null;
  /** Персональные семена «Микса»: жанры избранных/недавних станций (англ. жанры Audius). */
  feedPersonal?: string[];
}
