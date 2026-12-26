import { useEffect, useState } from "react";
import { Cloud, Copy, Database, Download, Loader2, RefreshCw } from "lucide-react";
import { useAuth } from "../../../lib/auth/AuthContext";
import { copyGuestIntoCurrent, guestSummary } from "../../../lib/db";
import { pullFromCloud, pushToCloud, setAutoSync, syncAvailable, syncNow, useSyncState } from "../../../lib/sync";
import { toast } from "../../ui/Modal";
import { Avatar, SettingGroup, SettingRow, Toggle } from "../../ui/primitives";
import { SYNC_DOCS_SQL, type SettingsProps } from "./shared";

/* ------------------------------ Аккаунт ------------------------------ */
export function Profile({ user, online, onAccount, onAuth }: SettingsProps) {
  const auth = useAuth();
  const sync = useSyncState();
  const cloudCapable = syncAvailable();
  const [busy, setBusy] = useState(false);
  const [guestInfo, setGuestInfo] = useState<{ stations: number; tracks: number }>({ stations: 0, tracks: 0 });

  useEffect(() => {
    if (!user) return;
    void guestSummary().then(setGuestInfo).catch(() => undefined);
  }, [user]);

  const handleSyncNow = async () => {
    setBusy(true);
    try {
      await syncNow();
      toast("Синхронизация завершена", "ok");
    } catch (e) {
      toast((e as Error).message || "Не удалось синхронизировать", "error");
    } finally {
      setBusy(false);
    }
  };

  const handlePush = async () => {
    setBusy(true);
    try {
      await pushToCloud();
      toast("Снимок профиля отправлен в облако", "ok");
    } catch (e) {
      toast((e as Error).message || "Не удалось отправить копию", "error");
    } finally {
      setBusy(false);
    }
  };

  const handlePull = async () => {
    setBusy(true);
    try {
      const res = await pullFromCloud();
      toast(res ? `Загружено из облака (станций: +${res.added})` : "В облаке пока нет снимка", res ? "ok" : "info");
    } catch (e) {
      toast((e as Error).message || "Не удалось загрузить копию", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleCopyGuest = async () => {
    const added = await copyGuestIntoCurrent();
    setGuestInfo({ stations: 0, tracks: 0 });
    toast(added ? `Перенесено гостевых станций: ${added}` : "Все гостевые станции уже в профиле", "ok");
  };

  const syncDesc = !cloudCapable
    ? "Облако не настроено (VITE_SUPABASE_URL) — аккаунты работают локально на устройстве"
    : !user
      ? "Войдите в облачный профиль, чтобы синхронизировать станции, плейлисты и оформление"
      : sync.phase === "syncing"
        ? "Идёт обмен данными с облаком…"
        : sync.phase === "error" && sync.error
          ? sync.error
          : sync.lastSyncAt
            ? `Последняя синхронизация: ${new Date(sync.lastSyncAt).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" })}`
            : "Станции, плейлисты с обложками, прогресс, статистика и оформление";

  return (
    <>
      <SettingGroup title="Аккаунт">
        <div className="flex items-center gap-4 p-4">
          <Avatar user={user} size={64} />
          <div className="min-w-0 flex-1">
            <div className="font-display text-lg font-bold tracking-tight">{user?.displayName ?? "Гостевой режим"}</div>
            <div className="text-sm text-muted">
              {user ? `@${user.login}` : "Данные хранятся без аккаунта. Войдите или создайте профиль, чтобы разделить каталоги или синхронизировать устройства."}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 p-4 pt-2">
          {user ? (
            <>
              <button className="btn btn-tint btn-sm" onClick={onAccount}>Профиль</button>
              {guestInfo.stations > 0 && (
                <button className="btn btn-ghost btn-sm" onClick={() => void handleCopyGuest()}>
                  Перенести гостевые ({guestInfo.stations})
                </button>
              )}
              <button
                className="btn btn-danger btn-sm"
                onClick={() => {
                  void auth.signOut().then(() => toast("Вы вышли из аккаунта", "info"));
                }}
              >
                Выйти
              </button>
            </>
          ) : (
            <button className="btn btn-tint" onClick={onAuth}>Войти или создать профиль</button>
          )}
        </div>
      </SettingGroup>

      <SettingGroup title="Облако" hint="Облако не обязательно: без аккаунта всё работает локально, а перенос всегда доступен через JSON-копию.">
        <SettingRow icon={Cloud} title="Полная синхронизация" desc={syncDesc}>
          <Toggle
            checked={sync.auto && !!user && cloudCapable}
            disabled={!cloudCapable}
            onChange={(v) => (user ? setAutoSync(v) : onAuth())}
            label="Автоматическая синхронизация"
          />
        </SettingRow>
        {cloudCapable && user && (
          <SettingRow title="Обмен вручную" desc="Мгновенная синхронизация документов или резервный снимок" stack>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-tint btn-sm" disabled={!online || busy || sync.phase === "syncing"} onClick={() => void handleSyncNow()}>
                {busy || sync.phase === "syncing" ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Синхронизировать
              </button>
              <button className="btn btn-ghost btn-sm" disabled={!online || busy} onClick={() => void handlePush()}>В облако</button>
              <button className="btn btn-ghost btn-sm" disabled={!online || busy} onClick={() => void handlePull()}>Из облака</button>
            </div>
          </SettingRow>
        )}
        <SettingRow icon={Download} title="Скачанная музыка" desc="Скачанные аудиофайлы остаются на своём устройстве: в облако уходят названия, обложки и списки треков.">
          <span className="tag tag-ok">Метаданные</span>
        </SettingRow>
        {(sync.phase === "setup" || sync.readiness?.docs === false) && (
          <SettingRow icon={Database} title="Подготовить сервер" desc="Один раз выполните SQL (supabase/schema.sql) в панели Supabase" stack>
            <pre className="relative overflow-x-auto rounded-xl border border-line bg-surface-2 p-3.5 font-mono text-xs leading-relaxed text-ink" aria-label="SQL для синхронизации">
              {SYNC_DOCS_SQL}
              <button
                className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-lg bg-surface hover:bg-tint-soft"
                aria-label="Копировать"
                onClick={() =>
                  navigator.clipboard
                    .writeText(SYNC_DOCS_SQL)
                    .then(() => toast("SQL скопирован", "ok"))
                    .catch(() => toast("Не удалось скопировать", "error"))
                }
              >
                <Copy size={14} />
              </button>
            </pre>
          </SettingRow>
        )}
      </SettingGroup>
    </>
  );
}
