import { useEffect, useState } from "react";
import { Check, HardDrive, Keyboard, MonitorDown, RotateCcw, ShieldCheck, X } from "lucide-react";
import { cn } from "../../../utils/cn";
import { wakeSupported } from "../../../lib/appPrefs";
import { copyAddressAction, installManualHint, useInstall } from "../../../lib/hooks";
import { cacheSupported, storageEstimate } from "../../../lib/offline";
import { DEFAULT_APPEARANCE, setAppearance } from "../../theme";
import { toast } from "../../ui/Modal";
import { Chip, Field, SettingGroup, SettingRow, Toggle } from "../../ui/primitives";
import { fmtBytes } from "../../util";
import type { SettingsProps } from "./shared";

/* ------------------------------- Устройство ------------------------------- */
export function Device({ onShortcuts }: SettingsProps) {
  const inst = useInstall();
  const [persist, setPersist] = useState(false);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [hlsJsOk, setHlsJsOk] = useState<boolean>(typeof MediaSource !== "undefined");

  useEffect(() => {
    void storageEstimate().then(setStorage);
    if (navigator.storage?.persisted) {
      void navigator.storage.persisted().then(setPersist).catch(() => undefined);
    }
    void import("hls.js/light").then((m) => setHlsJsOk(m.default.isSupported())).catch(() => undefined);
  }, []);

  const togglePersist = async (want: boolean) => {
    if (!want || !navigator.storage?.persist) return;
    try {
      const granted = await navigator.storage.persist();
      setPersist(granted);
      toast(granted ? "Браузер защитил данные от автоочистки" : "Браузер оставил управление памятью за собой", granted ? "ok" : "info");
    } catch {
      toast("Не удалось запросить защиту хранилища", "error");
    }
  };

  const handleInstall = () => {
    if (inst.canInstall) {
      void inst.install();
    } else if (inst.installed) {
      toast("Приложение уже установлено", "ok");
    } else {
      toast(installManualHint(), "info", copyAddressAction());
    }
  };

  const pct = storage && storage.quota > 0 ? Math.min(100, Math.max(2, Math.round((storage.usage / storage.quota) * 100))) : 0;

  const w = typeof window !== "undefined" ? (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }) : {};
  const hasWebAudio = !!(w.AudioContext || w.webkitAudioContext);
  const probeAudio = typeof Audio !== "undefined" ? new Audio() : null;
  const nativeHls = !!probeAudio?.canPlayType("application/vnd.apple.mpegurl");
  const hasHls = nativeHls || hlsJsOk;
  const hasSw = typeof navigator !== "undefined" && "serviceWorker" in navigator;
  const hasIdb = typeof indexedDB !== "undefined";
  const hasMediaSession = typeof navigator !== "undefined" && "mediaSession" in navigator;

  const checks: [string, boolean, string][] = [
    ["Web Audio", hasWebAudio, hasWebAudio ? "10-полосный эквалайзер и эмбиент доступны" : "Недоступно в этом браузере"],
    ["HLS", hasHls, nativeHls ? "Нативная поддержка браузера" : hasHls ? "Через движок hls.js" : "Потоки .m3u8 не поддерживаются"],
    ["Service Worker & Cache", hasSw && cacheSupported(), hasSw ? "Офлайн-оболочка и аудиокэш активны" : "Офлайн-режим ограничен"],
    ["IndexedDB", hasIdb, "Каталог, плейлисты и статистика сохраняются"],
    ["Media Session", hasMediaSession, "Кнопки управления на экране блокировки и в наушниках"],
    ["Wake Lock", wakeSupported, wakeSupported ? "Удержание экрана активно" : "Экран может гаснуть по системному таймеру"],
  ];

  return (
    <>
      <SettingGroup title="Установка">
        <SettingRow
          icon={MonitorDown}
          title="На домашний экран"
          desc={inst.installed ? "Уже работает как отдельное приложение" : "Откроется как отдельное приложение, без панели браузера"}
        >
          <button className="btn btn-tint btn-sm" disabled={inst.installed} onClick={handleInstall}>
            {inst.installed ? "Установлено" : "Установить"}
          </button>
        </SettingRow>
        {onShortcuts && (
          <SettingRow icon={Keyboard} title="Горячие клавиши" desc="Пробел, стрелки, M, F, 1–6 и другие сочетания для компьютера">
            <button className="btn btn-ghost btn-sm" onClick={onShortcuts}>Открыть</button>
          </SettingRow>
        )}
      </SettingGroup>

      <SettingGroup title="Хранилище">
        <SettingRow icon={HardDrive} title="Занято места" desc="Каталог, избранное, офлайн-аудио и статистика хранятся на этом устройстве" stack>
          <div>
            <div className="h-2.5 overflow-hidden rounded-full bg-surface-2">
              <i className="block h-full rounded-full bg-tint-strong transition-[width] duration-[1200ms]" style={{ width: `${pct}%`, transitionTimingFunction: "var(--ease)" }} />
            </div>
            <div className="mt-2 flex justify-between text-xs text-muted">
              <span>{storage ? fmtBytes(storage.usage) : "—"}</span>
              <span>{storage && storage.quota ? `из ${fmtBytes(storage.quota)} доступно браузеру` : "квота определяется браузером"}</span>
            </div>
          </div>
        </SettingRow>
        <SettingRow icon={ShieldCheck} title="Защита данных от очистки" desc="Просит браузер не удалять кэш и базу при нехватке места">
          <Toggle checked={persist} disabled={persist} onChange={(v) => void togglePersist(v)} label="Защита данных" />
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Диагностика" hint="Если что-то не работает, начните отсюда: список показывает реальные возможности вашего браузера.">
        {checks.map(([n, ok, d]) => (
          <div key={n} className="flex items-center gap-3 px-4 py-3">
            <span className={cn("grid h-8 w-8 place-items-center rounded-full", ok ? "bg-ok/15 text-ok" : "bg-warn/15 text-warn")}>
              {ok ? <Check size={16} /> : <X size={16} />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">{n}</div>
              <div className="text-xs text-muted">{d}</div>
            </div>
          </div>
        ))}
      </SettingGroup>

      <SettingGroup title="О приложении">
        <SettingRow title="Pocket Radio" desc="Дизайн «Tint» · потоки, подкасты, архивы и офлайн-плеер" />
        <SettingRow icon={RotateCcw} title="Сбросить оформление" desc="Вернёт стандартные тему, стиль и цвета. Станции и аккаунт не затрагиваются.">
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setAppearance({ ...DEFAULT_APPEARANCE });
              toast("Оформление сброшено", "ok");
            }}
          >
            Сбросить
          </button>
        </SettingRow>
      </SettingGroup>
      <div className="hidden">
        <Chip>·</Chip>
        <Field label="·"><span /></Field>
      </div>
    </>
  );
}
