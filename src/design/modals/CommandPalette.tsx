import { useEffect, useMemo, useState } from "react";
import { Command } from "cmdk";
import {
  Globe2,
  ListMusic,
  Moon,
  Pause,
  Play,
  Plus,
  QrCode,
  Radio,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Sun,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/shadcn";
import { NAV, type Tab } from "../nav";
import { setAppearance, useResolvedTheme } from "../theme";
import type { Playlist, Station } from "../types";

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  stations: Station[];
  playlists: Playlist[];
  onPlayStation: (s: Station) => void;
  onOpenTab: (t: Tab) => void;
  onOpenPlaylist: (id: string) => void;
  onAddStation: () => void;
  onOpenEq: () => void;
  onOpenStage: () => void;
  hasPlayer: boolean;
  isPlaying?: boolean;
  onTogglePlay?: () => void;
  onNext?: () => void;
  onPrev?: () => void;
  onSurprise?: () => void;
  onOpenGlobe?: () => void;
  onScan?: () => void;
  onSearchGlobal?: (query: string) => void;
}

export default function CommandPalette({
  open,
  onClose,
  stations,
  playlists,
  onPlayStation,
  onOpenTab,
  onOpenPlaylist,
  onAddStation,
  onOpenEq,
  onOpenStage,
  hasPlayer,
  isPlaying,
  onTogglePlay,
  onNext,
  onPrev,
  onSurprise,
  onOpenGlobe,
  onScan,
  onSearchGlobal,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const dark = useResolvedTheme() === "dark";

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const run = (fn: () => void) => {
    onClose();
    fn();
  };

  // Фильтруем по полному списку до обрезки, чтобы 61-я станция и 31-й плейлист всегда находились
  const qLower = query.trim().toLowerCase();
  const visibleStations = useMemo(() => {
    if (!qLower) return stations.slice(0, 30);
    return stations
      .filter((s) =>
        `${s.name} ${s.genre ?? ""} ${s.country ?? ""} ${s.city ?? ""} ${s.tags?.join(" ") ?? ""}`
          .toLowerCase()
          .includes(qLower)
      )
      .slice(0, 40);
  }, [stations, qLower]);

  const visiblePlaylists = useMemo(() => {
    if (!qLower) return playlists.slice(0, 20);
    return playlists
      .filter((p) => `${p.name} ${p.desc ?? ""}`.toLowerCase().includes(qLower))
      .slice(0, 30);
  }, [playlists, qLower]);

  const headingCls =
    "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted";
  const itemCls =
    "flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm text-ink transition-colors aria-selected:bg-accent/15 aria-selected:text-accent";

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="p-0" aria-label="Быстрый поиск и команды">
        <DialogTitle className="sr-only">Быстрый поиск и команды</DialogTitle>
        <DialogDescription className="sr-only">
          Поиск по станциям, плейлистам, разделам и быстрым действиям
        </DialogDescription>
        <Command
          label="Командная палитра"
          className="flex max-h-[70dvh] flex-col bg-transparent text-ink"
        >
          <div className="flex items-center gap-2.5 border-b border-[var(--air-card-border)] px-4 py-3">
            <Search size={17} className="shrink-0 text-muted" />
            <Command.Input
              autoFocus
              value={query}
              onValueChange={setQuery}
              placeholder="Станции, плейлисты, разделы, действия…"
              className="w-full bg-transparent text-[15px] text-ink placeholder:text-muted/70 focus:outline-none"
            />
            <kbd className="hidden shrink-0 rounded-md border border-[var(--air-card-border)] bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-muted sm:inline-block">
              ESC
            </kbd>
          </div>

          <Command.List className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
            <Command.Empty className="px-4 py-8 text-center text-sm text-muted">
              <p>Ничего не найдено в вашей медиатеке по запросу «{query}»</p>
              {query.trim() && onSearchGlobal && (
                <button
                  type="button"
                  onClick={() => run(() => onSearchGlobal(query.trim()))}
                  className="btn btn-tint btn-sm btn-pill mt-3"
                >
                  <Search size={14} /> Искать «{query.trim()}» в ленте и каталоге
                </button>
              )}
            </Command.Empty>

            <Command.Group heading="Разделы" className={headingCls}>
              {NAV.map((n) => (
                <Command.Item
                  key={n.id}
                  value={`раздел ${n.label}`}
                  onSelect={() => run(() => onOpenTab(n.id))}
                  className={itemCls}
                >
                  <n.icon size={16} className="shrink-0 opacity-80" />
                  <span className="flex-1 truncate font-medium">{n.label}</span>
                </Command.Item>
              ))}
              {onOpenGlobe && (
                <Command.Item
                  value="радио планета глобус карта мира globe"
                  onSelect={() => run(onOpenGlobe)}
                  className={itemCls}
                >
                  <Globe2 size={16} className="shrink-0 opacity-80" />
                  <span className="flex-1 truncate font-medium">Радио-планета (Глобус)</span>
                </Command.Item>
              )}
            </Command.Group>

            <Command.Group heading="Действия и плеер" className={`mt-1 ${headingCls}`}>
              {hasPlayer && onTogglePlay && (
                <Command.Item
                  value="играть пауза play pause старт стоп"
                  onSelect={() => run(onTogglePlay)}
                  className={itemCls}
                >
                  {isPlaying ? <Pause size={16} className="shrink-0 opacity-80" /> : <Play size={16} className="shrink-0 opacity-80" />}
                  <span className="flex-1 truncate font-medium">{isPlaying ? "Пауза" : "Продолжить воспроизведение"}</span>
                </Command.Item>
              )}
              {hasPlayer && onNext && (
                <Command.Item
                  value="следующая станция трек next"
                  onSelect={() => run(onNext)}
                  className={itemCls}
                >
                  <SkipForward size={16} className="shrink-0 opacity-80" />
                  <span className="flex-1 truncate font-medium">Следующая станция / трек</span>
                </Command.Item>
              )}
              {hasPlayer && onPrev && (
                <Command.Item
                  value="предыдущая станция трек prev"
                  onSelect={() => run(onPrev)}
                  className={itemCls}
                >
                  <SkipBack size={16} className="shrink-0 opacity-80" />
                  <span className="flex-1 truncate font-medium">Предыдущая станция / трек</span>
                </Command.Item>
              )}
              {onSurprise && (
                <Command.Item
                  value="удиви меня случайная станция shuffle random"
                  onSelect={() => run(onSurprise)}
                  className={itemCls}
                >
                  <Shuffle size={16} className="shrink-0 opacity-80" />
                  <span className="flex-1 truncate font-medium">Случайная станция («Удиви меня»)</span>
                </Command.Item>
              )}
              <Command.Item
                value="добавить станцию новый поток"
                onSelect={() => run(onAddStation)}
                className={itemCls}
              >
                <Plus size={16} className="shrink-0 opacity-80" />
                <span className="flex-1 truncate font-medium">Добавить станцию</span>
              </Command.Item>
              <Command.Item
                value="эквалайзер звук частоты eq"
                onSelect={() => run(onOpenEq)}
                className={itemCls}
              >
                <Sliders size={16} className="shrink-0 opacity-80" />
                <span className="flex-1 truncate font-medium">Открыть эквалайзер</span>
              </Command.Item>
              {hasPlayer && (
                <Command.Item
                  value="полноэкранный плеер сцена stage"
                  onSelect={() => run(onOpenStage)}
                  className={itemCls}
                >
                  <Sparkles size={16} className="shrink-0 opacity-80" />
                  <span className="flex-1 truncate font-medium">Открыть полноэкранный плеер</span>
                </Command.Item>
              )}
              {onScan && (
                <Command.Item
                  value="сканировать qr код камера"
                  onSelect={() => run(onScan)}
                  className={itemCls}
                >
                  <QrCode size={16} className="shrink-0 opacity-80" />
                  <span className="flex-1 truncate font-medium">Сканировать QR-код</span>
                </Command.Item>
              )}
              <Command.Item
                value="сменить тему светлая тёмная theme dark light"
                onSelect={() => run(() => setAppearance({ mode: dark ? "light" : "dark" }))}
                className={itemCls}
              >
                {dark ? <Sun size={16} className="shrink-0 opacity-80" /> : <Moon size={16} className="shrink-0 opacity-80" />}
                <span className="flex-1 truncate font-medium">
                  Переключить на {dark ? "светлую" : "тёмную"} тему
                </span>
              </Command.Item>
            </Command.Group>

            {visibleStations.length > 0 && (
              <Command.Group heading={`Станции (${stations.length})`} className={`mt-1 ${headingCls}`}>
                {visibleStations.map((s) => (
                  <Command.Item
                    key={s.id}
                    value={`${s.name} ${s.genre ?? ""} ${s.country ?? ""} ${s.city ?? ""} ${(Array.isArray(s.tags) ? s.tags : []).join(" ")}`}
                    onSelect={() => run(() => onPlayStation(s))}
                    className={itemCls}
                  >
                    <Radio size={15} className="shrink-0 opacity-75" />
                    <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
                    {s.genre && (
                      <span className="shrink-0 text-xs text-muted">{s.genre}</span>
                    )}
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {visiblePlaylists.length > 0 && (
              <Command.Group heading={`Плейлисты (${playlists.length})`} className={`mt-1 ${headingCls}`}>
                {visiblePlaylists.map((p) => (
                  <Command.Item
                    key={p.id}
                    value={`плейлист ${p.name} ${p.desc ?? ""}`}
                    onSelect={() => run(() => onOpenPlaylist(p.id))}
                    className={itemCls}
                  >
                    <ListMusic size={15} className="shrink-0 opacity-75" />
                    <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
                    <span className="shrink-0 text-xs text-muted">{p.items.length}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
