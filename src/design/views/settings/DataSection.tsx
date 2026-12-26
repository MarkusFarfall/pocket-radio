import { useMemo, useRef, useState } from "react";
import { Download, FileUp, HardDrive, Link2, Stethoscope, Trash2 } from "lucide-react";
import { clearHistory, deleteStation } from "../../../lib/db";
import { exportJSON } from "../../../lib/backup";
import { checkStations } from "../../../lib/health";
import { useOfflineItems } from "../../../lib/hooks";
import { importFile, importText, importUrl } from "../../../lib/importer";
import { download, exportM3U } from "../../../lib/m3u";
import { removeVod } from "../../../lib/offline";
import { offlineLibrary } from "../../../lib/offlineLibrary";
import { Cover } from "../../ui/Cover";
import { ConfirmDialog, toast } from "../../ui/Modal";
import { SettingGroup, SettingRow, Toggle } from "../../ui/primitives";
import { fmtBytes } from "../../util";
import type { SettingsProps } from "./shared";

/* -------------------------------- Данные -------------------------------- */
export function Data({ stations, playlists = [], online, onClearStations }: SettingsProps) {
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [checking, setChecking] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<null | "history" | "all">(null);
  const [withStats, setWithStats] = useState(true);
  const [busyImport, setBusyImport] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const offlineRows = useOfflineItems();
  const offlineTracks = useMemo(() => offlineLibrary(stations, playlists, offlineRows), [stations, playlists, offlineRows]);
  const totalOfflineBytes = useMemo(() => offlineRows.reduce((a, r) => a + r.size, 0), [offlineRows]);

  const checkAll = async () => {
    if (!stations.length || checking != null) return;
    setChecking(0);
    try {
      const { done, bad } = await checkStations(stations, (prog) => setChecking(Math.round((prog.done / Math.max(1, prog.total)) * 100)));
      const ok = done - bad;
      toast(`Проверено: ${ok} отвечают${bad ? `, ${bad} нет` : ""}`, bad ? "info" : "ok");
    } catch {
      toast("Не удалось завершить проверку", "error");
    } finally {
      setChecking(null);
    }
  };

  const handleExportJson = async () => {
    try {
      const json = await exportJSON(withStats);
      download(`pocket-radio-backup-${new Date().toISOString().slice(0, 10)}.json`, json, "application/json");
      toast("Резервная копия сохранена", "ok");
    } catch {
      toast("Не удалось сформировать копию", "error");
    }
  };

  const handleExportM3U = () => {
    if (!stations.length) {
      toast("В каталоге пока нет станций", "info");
      return;
    }
    download("pocket-radio.m3u", exportM3U(stations), "audio/x-mpegurl");
    toast("M3U сохранён", "ok");
  };

  const handleUrlImport = async () => {
    if (!url.trim() || busyImport) return;
    setBusyImport(true);
    try {
      await importUrl(url.trim());
      setUrl("");
    } finally {
      setBusyImport(false);
    }
  };

  const handleTextImport = async () => {
    if (!text.trim() || busyImport) return;
    setBusyImport(true);
    try {
      await importText(text, "текст");
      setText("");
    } finally {
      setBusyImport(false);
    }
  };

  const bad = stations.filter((s) => s.health && !s.health.ok);

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept=".json,.m3u,.m3u8,.pls"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importFile(f);
          e.currentTarget.value = "";
        }}
      />

      <SettingGroup title="Резервная копия и экспорт">
        <SettingRow icon={Download} title="Скачать резервную копию" desc="JSON — каталог, плейлисты и прогресс; скачанное аудио в копию не входит" stackMobile>
          <div className="flex gap-2">
            <button className="btn btn-tint btn-sm" onClick={() => void handleExportJson()}>JSON</button>
            <button className="btn btn-ghost btn-sm" onClick={handleExportM3U}>M3U</button>
          </div>
        </SettingRow>
        <SettingRow title="Экспорт со статистикой" desc="Добавить историю прослушивания в JSON">
          <Toggle checked={withStats} onChange={setWithStats} label="Экспорт со статистикой" />
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Импорт">
        <SettingRow icon={FileUp} title="Из файла" desc="Файлы .json, .m3u, .m3u8, .pls. Дубликаты по адресу пропускаются.">
          <button className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()}>Выбрать</button>
        </SettingRow>
        <SettingRow icon={Link2} title="По ссылке" desc="Адрес M3U/PLS/JSON-плейлиста в интернете (нужен CORS на сервере)." stack>
          <div className="flex gap-2">
            <input className="input" aria-label="Импортировать по ссылке" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void handleUrlImport()} />
            <button className="btn btn-tint shrink-0" disabled={!url.trim() || busyImport} onClick={() => void handleUrlImport()}>Импорт</button>
          </div>
        </SettingRow>
        <SettingRow title="Из текста" desc="Вставьте содержимое M3U, PLS или JSON." stack>
          <div className="space-y-2">
            <textarea className="input font-mono text-xs" placeholder="#EXTM3U…" value={text} onChange={(e) => setText(e.target.value)} />
            <button className="btn btn-tint btn-sm" disabled={!text.trim() || busyImport} onClick={() => void handleTextImport()}>Импортировать</button>
          </div>
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Здоровье станций">
        <SettingRow icon={Stethoscope} title="Проверка доступности" desc={`${stations.length} станций · не отвечают: ${bad.length}`}>
          <button className="btn btn-ghost btn-sm relative overflow-hidden" disabled={!online || !stations.length || checking != null} onClick={() => void checkAll()}>
            {checking != null && <i className="absolute inset-y-0 left-0 bg-tint/60 transition-[width]" style={{ width: `${checking}%` }} />}
            <span className="relative">{checking != null ? `${checking}%` : "Проверить все"}</span>
          </button>
        </SettingRow>
        {bad.map((s) => (
          <div key={s.id} className="flex items-center gap-3 px-4 py-3">
            <Cover s={s} size={40} radius={26} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{s.name}</div>
              <div className="text-xs text-bad">{s.health?.msg || "Не отвечает"}</div>
            </div>
            <button
              className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-bad/10 hover:text-bad"
              aria-label="Удалить станцию"
              onClick={() => void deleteStation(s.id).then(() => toast(`«${s.name}» удалена`, "info"))}
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </SettingGroup>

      <SettingGroup title="Офлайн-аудио">
        <SettingRow icon={HardDrive} title="Доступно офлайн" desc={`${offlineRows.length} записей · ${fmtBytes(totalOfflineBytes)}`}>
          <span />
        </SettingRow>
        {offlineTracks.slice(0, 12).map((row) => (
          <div key={row.station.id} className="flex items-center gap-3 px-4 py-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-ok/12 text-ok">
              <Download size={17} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{row.station.name}</div>
              <div className="text-xs text-muted">
                {fmtBytes(row.size)}
                {row.album ? ` · ${row.album}` : ""}
              </div>
            </div>
            <button
              className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-bad/10 hover:text-bad"
              aria-label="Удалить из кэша"
              onClick={() => void removeVod(row.station).then(() => toast("Удалено из офлайн-кэша", "info"))}
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </SettingGroup>

      <SettingGroup title="Очистка">
        <SettingRow title="Очистить историю" desc="Удалит сессии, ошибки и счётчики прослушивания. Станции останутся.">
          <button className="btn btn-danger btn-sm" onClick={() => setConfirm("history")}>Очистить</button>
        </SettingRow>
        <SettingRow title="Удалить все станции" desc="Каталог, избранное и загрузки станций">
          <button className="btn btn-danger btn-sm" aria-label="Удалить все станции" onClick={() => setConfirm("all")}>
            <Trash2 size={15} /> Удалить
          </button>
        </SettingRow>
      </SettingGroup>

      <ConfirmDialog
        open={confirm === "history"}
        onClose={() => setConfirm(null)}
        title="Очистить историю?"
        text="Статистика прослушивания будет сброшена. Станции и плейлисты останутся."
        confirm="Очистить"
        onConfirm={() => void clearHistory().then(() => toast("История очищена", "info"))}
      />
      <ConfirmDialog
        open={confirm === "all"}
        onClose={() => setConfirm(null)}
        title="Удалить все станции?"
        text="Каталог станет пустым — вернуться к стартовому набору можно в «Каталоге» через «Быстрый старт»."
        onConfirm={() => {
          onClearStations();
          toast("Каталог очищен", "info");
        }}
      />
    </>
  );
}
