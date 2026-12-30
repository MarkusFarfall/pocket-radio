import { useState } from "react";
import { Check, CloudOff, Cloud, Download, Globe2, PencilLine, Plus, Play, QrCode, Wifi } from "lucide-react";
import { cn } from "../../utils/cn";
import type { Playlist, Station } from "../types";
import { SCENES, type SceneId } from "../../lib/ambientMeta";
import { playableOffline } from "../../lib/playlists";
import { Cover } from "../ui/Cover";
import { Modal } from "../ui/Modal";
import { PlCover } from "../ui/Playlist";
import { plural } from "../util";

/** «В плейлист» — вызывается из меню станции, плеера, подкастов и открытой музыки. */
export function PlaylistPicker({
  open, onClose, title, suggest, playlists, onPick, onCreate, willDownload,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  suggest?: string;
  playlists: Playlist[];
  onPick: (id: string) => void;
  onCreate: (name: string) => void;
  willDownload?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState(suggest ?? "");
  const [done, setDone] = useState<string | null>(null);
  const pick = (id: string) => {
    if (done) return;
    setDone(id);
    setTimeout(() => {
      onPick(id);
      setDone(null);
      onClose();
    }, 320);
  };
  return (
    <Modal open={open} onClose={() => { setAdding(false); onClose(); }} size="sm" title="В плейлист" eyebrow={title}>
      <div className="px-3 pb-5">
        {willDownload && <p className="px-2 pb-3 text-xs leading-relaxed text-muted">После добавления сразу начнётся скачивание для офлайн-прослушивания.</p>}
        <ul className="space-y-1">
          {playlists.map((pl, i) => (
            <li key={pl.id} style={{ animation: `rise .45s var(--ease) ${i * 40}ms both` }}>
              <button type="button" disabled={!!done} onClick={() => pick(pl.id)} className="flex w-full items-center gap-3 rounded-2xl p-2 text-left transition hover:bg-surface-2 active:scale-[0.98] disabled:pointer-events-none">
                <PlCover pl={pl} size={48} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[0.95rem] font-semibold">{pl.name}</span>
                  <span className="block text-xs text-muted">{pl.items.length} {plural(pl.items.length, "трек", "трека", "треков")}</span>
                </span>
                <span className={cn("grid h-8 w-8 place-items-center rounded-full transition-all duration-300", done === pl.id ? "scale-110 bg-ok text-white" : "bg-surface-2 text-muted")} style={{ transitionTimingFunction: "var(--spring)" }}>
                  {done === pl.id ? <Check size={16} strokeWidth={3} /> : <Plus size={16} />}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-2 border-t border-line pt-3">
          {adding ? (
            <div className="flex gap-2 px-1" style={{ animation: "pop-in .3s var(--spring) both" }}>
              <input
                aria-label="Название нового плейлиста"
                className="input"
                placeholder="Например, «Дорога» или «Хиты шансона»"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && name.trim()) {
                    onCreate(name.trim());
                    setName("");
                    setAdding(false);
                    onClose();
                  }
                }}
              />
              <button
                className="btn btn-tint shrink-0"
                disabled={!name.trim()}
                onClick={() => {
                  onCreate(name.trim());
                  setName("");
                  setAdding(false);
                  onClose();
                }}
              >
                Создать
              </button>
            </div>
          ) : (
            <button onClick={() => { setName(suggest ?? ""); setAdding(true); }} className="flex w-full items-center gap-3 rounded-2xl p-2 text-left font-semibold transition hover:bg-surface-2">
              <span className="grid h-12 w-12 place-items-center rounded-2xl border-2 border-dashed border-line"><Plus size={20} /></span>
              Новый плейлист
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** «Интернет пропал» */
export function OfflineOfferModal({
  open, onClose, playlists, cachedIds, onPlaylist, onAmbient,
}: {
  open: boolean;
  onClose: () => void;
  playlists: Playlist[];
  cachedIds?: Set<string>;
  onPlaylist: (id: string) => void;
  onAmbient: (scene: SceneId) => void;
}) {
  const offSet = cachedIds ?? new Set<string>();
  const avail = playlists.filter((p) => p.items.some((i) => playableOffline(i, offSet)));
  return (
    <Modal open={open} onClose={onClose} size="sm" title="Интернет пропал" eyebrow="Эфир остановлен">
      <div className="space-y-5 px-5 pb-6">
        <div className="flex items-center gap-3 rounded-2xl bg-warn/12 p-3.5 text-sm text-warn">
          <CloudOff size={22} className="shrink-0" />
          <span className="font-medium text-ink">Связь недоступна. Можно продолжить с тем, что есть на устройстве.</span>
        </div>
        {avail.length > 0 && (
          <div>
            <div className="eyebrow mb-2">Доступно без сети</div>
            <ul className="space-y-1">
              {avail.map((pl) => {
                const count = pl.items.filter((i) => playableOffline(i, offSet)).length;
                return (
                  <li key={pl.id}>
                    <button onClick={() => { onPlaylist(pl.id); onClose(); }} className="group flex w-full items-center gap-3 rounded-2xl p-2 text-left transition hover:bg-surface-2">
                      <PlCover pl={pl} size={46} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[0.95rem] font-semibold">{pl.name}</span>
                        <span className="flex items-center gap-1 text-xs text-ok"><Download size={11} /> скачано: {count}</span>
                      </span>
                      <span className="grid h-9 w-9 place-items-center rounded-full bg-surface-2 transition group-hover:bg-tint group-hover:text-tint-ink">
                        <Play size={14} fill="currentColor" strokeWidth={0} className="ml-0.5" />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <div>
          <div className="eyebrow mb-2">Генеративная фоновая сцена (без интернета)</div>
          <div className="flex flex-wrap gap-2">
            {SCENES.map((s) => (
              <button key={s.id} className="chip" onClick={() => { onAmbient(s.id); onClose(); }}>
                {s.title}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** «Интернет вернулся» */
export function RecoveryOfferModal({
  open, onClose, station, onLive, onStay,
}: {
  open: boolean;
  onClose: () => void;
  station: Station | null;
  onLive: () => void;
  onStay: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title="Интернет вернулся"
      eyebrow="Связь восстановлена"
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <button className="btn btn-ghost flex-1" onClick={() => { onStay(); onClose(); }}>
            <CloudOff size={16} /> Продолжить офлайн
          </button>
          <button className="btn btn-tint flex-1" onClick={() => { onLive(); onClose(); }}>
            <Cloud size={16} /> Вернуться в эфир
          </button>
        </div>
      }
    >
      <div className="flex flex-col items-center gap-4 px-5 pb-5 text-center">
        <div className="relative">
          {station ? <Cover s={station} size={96} radius={26} playing motion /> : <span className="grid h-24 w-24 place-items-center rounded-3xl bg-tint text-tint-ink"><Wifi size={36} /></span>}
        </div>
        <p className="text-sm leading-relaxed text-muted">
          {station ? <>Можно вернуться на <b className="text-ink">{station.name}</b> или доиграть то, что уже скачано.</> : "Можно вернуться в эфир или доиграть скачанное."}
        </p>
      </div>
    </Modal>
  );
}

/** «Добавить станцию»: сначала предлагаем найти в мировом каталоге, ручная форма — второй шаг. */
export function AddStationChooser({
  open, onClose, onFind, onManual, onScan,
}: {
  open: boolean;
  onClose: () => void;
  onFind: () => void;
  onManual: () => void;
  onScan: () => void;
}) {
  const rows: { icon: typeof Globe2; title: string; sub: string; primary?: boolean; run: () => void }[] = [
    { icon: Globe2, title: "Найти в мировом каталоге", sub: "Radio Browser: название, жанр, страна", primary: true, run: onFind },
    { icon: PencilLine, title: "Заполнить вручную", sub: "Свой адрес потока: Icecast, Shoutcast, HLS, mp3", run: onManual },
    { icon: QrCode, title: "Сканировать QR", sub: "Перенести станцию с другого устройства", run: onScan },
  ];
  return (
    <Modal open={open} onClose={onClose} size="sm" title="Добавить станцию" eyebrow="Каталог">
      <div className="space-y-1.5 px-1 pb-2">
        {rows.map((r) => (
          <button
            key={r.title}
            type="button"
            onClick={r.run}
            className={cn(
              "flex w-full items-center gap-3.5 rounded-2xl p-3 text-left transition hover:bg-surface-2 active:scale-[0.99]",
              r.primary && "!bg-tint-soft !border-accent/25 border"
            )}
          >
            <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-2xl", r.primary ? "bg-tint text-tint-ink" : "bg-surface-2 text-muted")}>
              <r.icon size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold leading-tight">{r.title}</span>
              <span className="mt-0.5 block truncate text-xs text-muted">{r.sub}</span>
            </span>
          </button>
        ))}
      </div>
    </Modal>
  );
}
