import { useEffect, useState } from "react";
import { MonitorDown, Share, Smartphone } from "lucide-react";
import { btnGhost, btnPrimary } from "./ui";
import { useInstall } from "../lib/hooks";
import { cn } from "../utils/cn";

const DISMISS_KEY = "pr.installDismissed";
const ASKED_KEY = "pr.installAsked";
const IOS_KEY = "pr.iosHintDismissed";

/**
 * Уведомление-приглашение установить приложение.
 * Chrome/Android: показываем, когда браузер сам разрешает установку (beforeinstallprompt).
 * iOS Safari: приглашения нет по устройству браузера — показываем инструкцию «Поделиться → На экран Домой».
 * Один показ: «Не сейчас» и установка запоминаются, навязчиво не возвращаемся (в настройках «Устройство» доступно всегда).
 */
export function InstallBanner() {
  const inst = useInstall();
  const [ready, setReady] = useState(false);
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    const t = window.setTimeout(() => setReady(true), inst.ios ? 8000 : 6000);
    return () => window.clearTimeout(t);
  }, [inst.ios]);

  useEffect(() => {
    if (inst.installed) {
      setHidden(true);
      return;
    }
    if (inst.ios) {
      setHidden(localStorage.getItem(IOS_KEY) === "1" || !ready);
      return;
    }
    if (inst.canInstall) {
      setHidden(localStorage.getItem(ASKED_KEY) === "1" || localStorage.getItem(DISMISS_KEY) === "1" || !ready);
      return;
    }
    // Десктоп без системного приглашения (Firefox, Safari, подавленный BIP):
    // показываем инструкцию, где в этом браузере включается установка.
    setHidden(!window.isSecureContext || localStorage.getItem(DISMISS_KEY) === "1" || !ready);
  }, [inst.canInstall, inst.installed, inst.ios, ready]);

  if (hidden) return null;

  if (inst.ios) {
    return (
      <div
        role="status"
        className="pr-banner-in fixed inset-x-4 bottom-20 z-40 sm:inset-x-auto sm:bottom-24 sm:right-5 sm:w-[370px]"
      >
        <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface p-4 shadow-xl">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/12 text-accent">
            <Share size={19} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold">Установить Pocket Radio</div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              В Safari: «Поделиться» → «На экран Домой». Приложение откроется без адресной строки и будет работать офлайн.
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              <button
                className={cn(btnGhost, "h-9 px-3.5")}
                onClick={() => {
                  localStorage.setItem(IOS_KEY, "1");
                  setHidden(true);
                }}
              >
                Понятно
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const ua = navigator.userAgent;
  const manualHint = /firefox/i.test(ua)
    ? "В Firefox: меню → «Установить приложение» (или значок в адресной строке)."
    : /safari/i.test(ua) && !/chrome|chromium|edg\//i.test(ua)
      ? "В Safari: меню «Файл» → «Добавить в Dock»."
      : "В меню браузера (⋮) → «Установить приложение».";

  if (!inst.canInstall) {
    return (
      <div role="status" className="pr-banner-in fixed inset-x-4 bottom-20 z-40 sm:inset-x-auto sm:bottom-24 sm:right-5 sm:w-[370px]">
        <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface p-4 shadow-xl">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/12 text-accent">
            <MonitorDown size={19} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold">Установить Pocket Radio</div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              {manualHint} Приложение откроется в своём окне и будет работать офлайн.
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              <button
                className={cn(btnGhost, "h-9 px-3.5")}
                onClick={() => {
                  localStorage.setItem(DISMISS_KEY, "1");
                  setHidden(true);
                }}
              >
                Понятно
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      className="pr-banner-in fixed inset-x-4 bottom-20 z-40 sm:inset-x-auto sm:bottom-24 sm:right-5 sm:w-[370px]"
    >
      <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface p-4 shadow-xl">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/12 text-accent">
          <Smartphone size={19} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold">Установить Pocket Radio</div>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            Откроется как приложение, без адресной строки. Работает офлайн, управление с экрана блокировки.
          </p>
          <div className="mt-2.5 flex items-center gap-2">
            <button
              className={cn(btnPrimary, "h-9 px-3.5")}
              onClick={() => {
                localStorage.setItem(ASKED_KEY, "1");
                void inst.install();
                setHidden(true);
              }}
            >
              <Smartphone size={15} /> Установить
            </button>
            <button
              className={cn(btnGhost, "h-9 px-3.5")}
              onClick={() => {
                localStorage.setItem(DISMISS_KEY, "1");
                setHidden(true);
              }}
            >
              Не сейчас
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
