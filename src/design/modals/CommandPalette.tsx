import { useEffect, useState } from "react";
import { Command } from "cmdk";
import {
  ListMusic,
  Moon,
  Plus,
  Radio,
  Search,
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
            <Command.Empty className="py-10 text-center text-sm text-muted">
              Ничего не найдено по запросу «{query}»
            </Command.Empty>

            <Command.Group
              heading="Разделы"
              className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted"
            >
              {NAV.map((n) => (
                <Command.Item
                  key={n.id}
                  value={`раздел ${n.label}`}
                  onSelect={() => run(() => onOpenTab(n.id))}
                  className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm text-ink transition-colors aria-selected:bg-accent/15 aria-selected:text-accent"
                >
                  <n.icon size={16} className="shrink-0 opacity-80" />
                  <span className="flex-1 truncate font-medium">{n.label}</span>
                </Command.Item>
              ))}
            </Command.Group>

            <Command.Group
              heading="Действия"
              className="mt-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted"
            >
              <Command.Item
                value="добавить станцию новый поток"
                onSelect={() => run(onAddStation)}
                className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm text-ink transition-colors aria-selected:bg-accent/15 aria-selected:text-accent"
              >
                <Plus size={16} className="shrink-0 opacity-80" />
                <span className="flex-1 truncate font-medium">Добавить станцию</span>
              </Command.Item>
              <Command.Item
                value="эквалайзер звук частоты"
                onSelect={() => run(onOpenEq)}
                className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm text-ink transition-colors aria-selected:bg-accent/15 aria-selected:text-accent"
              >
                <Sliders size={16} className="shrink-0 opacity-80" />
                <span className="flex-1 truncate font-medium">Открыть эквалайзер</span>
              </Command.Item>
              {hasPlayer && (
                <Command.Item
                  value="полноэкранный плеер сцена stage"
                  onSelect={() => run(onOpenStage)}
                  className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm text-ink transition-colors aria-selected:bg-accent/15 aria-selected:text-accent"
                >
                  <Sparkles size={16} className="shrink-0 opacity-80" />
                  <span className="flex-1 truncate font-medium">Открыть плеер</span>
                </Command.Item>
              )}
              <Command.Item
                value="сменить тему светлая тёмная"
                onSelect={() => run(() => setAppearance({ mode: dark ? "light" : "dark" }))}
                className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm text-ink transition-colors aria-selected:bg-accent/15 aria-selected:text-accent"
              >
                {dark ? <Sun size={16} className="shrink-0 opacity-80" /> : <Moon size={16} className="shrink-0 opacity-80" />}
                <span className="flex-1 truncate font-medium">
                  Переключить на {dark ? "светлую" : "тёмную"} тему
                </span>
              </Command.Item>
            </Command.Group>

            {stations.length > 0 && (
              <Command.Group
                heading="Станции"
                className="mt-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted"
              >
                {stations.slice(0, 60).map((s) => (
                  <Command.Item
                    key={s.id}
                    value={`${s.name} ${s.genre ?? ""} ${s.country ?? ""}`}
                    onSelect={() => run(() => onPlayStation(s))}
                    className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm text-ink transition-colors aria-selected:bg-accent/15 aria-selected:text-accent"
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

            {playlists.length > 0 && (
              <Command.Group
                heading="Плейлисты"
                className="mt-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted"
              >
                {playlists.slice(0, 30).map((p) => (
                  <Command.Item
                    key={p.id}
                    value={`плейлист ${p.name}`}
                    onSelect={() => run(() => onOpenPlaylist(p.id))}
                    className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm text-ink transition-colors aria-selected:bg-accent/15 aria-selected:text-accent"
                  >
                    <ListMusic size={15} className="shrink-0 opacity-75" />
                    <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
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
