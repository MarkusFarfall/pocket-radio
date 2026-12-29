import { useEffect, useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { cn } from "../../utils/cn";
import type { AuthUser, KnownAccount } from "../types";
import { Modal, toast } from "../ui/Modal";
import { Field, Logo, Segmented, StockAvatarTile, Toggle } from "../ui/primitives";
import { useAuth } from "../../lib/auth/AuthContext";
import { guestSummary } from "../../lib/db";
import { getStockAvatar, randomAvatarId } from "../../lib/avatars";
import { AvatarGridPicker, Pass, strength } from "./accountBits";
import { validatePassword } from "../../lib/auth/validation";

export function AuthModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone?: (u: AuthUser) => void }) {
  const auth = useAuth();
  const [mode, setMode] = useState<"in" | "up" | "rec">("in");
  const [step, setStep] = useState<"form" | "key">("form");
  const [login, setLogin] = useState("");
  const [name, setName] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [code, setCode] = useState("");
  const [selectedAvatar, setSelectedAvatar] = useState<string>(() => randomAvatarId());
  const [remember, setRemember] = useState(true);
  const [importGuest, setImportGuest] = useState(true);
  const [guestInfo, setGuestInfo] = useState<{ stations: number; tracks: number }>({ stations: 0, tracks: 0 });
  const [known, setKnown] = useState<KnownAccount[]>([]);
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [createdUser, setCreatedUser] = useState<AuthUser | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setStep("form");
    setSaved(false);
    setRecoveryKey(null);
    void guestSummary().then(setGuestInfo).catch(() => undefined);
    void auth.provider.listKnown().then(setKnown).catch(() => undefined);
  }, [open, auth.provider]);

  const st = strength(pw);
  const hasRecovery = auth.provider.capabilities.recoveryCode && !!auth.provider.resetPassword;
  // Пока человек печатает пароль при регистрации/смене, объясняем, чего не хватает:
  // раньше при коротком пароле кнопка просто серая, без единого слова почему.
  const pwProblem = mode !== "in" && pw ? validatePassword(pw, login.trim()) : null;
  const pwTooShort = mode !== "in" && pw.length > 0 && pw.length < 8;

  const closeAsGuest = () => {
    if (auth.phase === "auth") auth.continueAsGuest();
    onClose();
  };

  const finishWithKey = () => {
    auth.ackRecovery();
    if (createdUser) onDone?.(createdUser);
    onClose();
    setStep("form");
    setSaved(false);
    setPw("");
    setPw2("");
    setCode("");
    setRecoveryKey(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step === "key") {
      if (saved) finishWithKey();
      return;
    }
    setErr(null);
    if (mode !== "in" && pw !== pw2) {
      setErr("Пароли не совпадают");
      return;
    }
    setBusy(true);
    try {
      if (mode === "in") {
        const u = await auth.signIn(login.trim(), pw, remember);
        onDone?.(u);
        onClose();
        setPw("");
      } else if (mode === "up") {
        const res = await auth.signUp({
          login: login.trim(),
          password: pw,
          displayName: name.trim() || login.trim(),
          avatar: selectedAvatar,
          remember: true,
          importGuest: importGuest && (guestInfo.stations > 0 || guestInfo.tracks > 0),
        });
        setCreatedUser(res.user);
        if (res.recoveryCode) {
          setRecoveryKey(res.recoveryCode);
          setStep("key");
        } else {
          onDone?.(res.user);
          onClose();
          setPw("");
          setPw2("");
        }
      } else {
        await auth.resetPassword({ login: login.trim(), recoveryCode: code.trim(), password: pw });
        setStep("key");
      }
    } catch (ex) {
      setErr((ex as Error).message || "Не удалось выполнить вход");
    } finally {
      setBusy(false);
    }
  };

  const shownKey = recoveryKey ?? auth.pendingRecovery ?? "";
  const modeOptions = hasRecovery
    ? [{ id: "in" as const, label: "Войти" }, { id: "up" as const, label: "Создать" }, { id: "rec" as const, label: "Забыл пароль" }]
    : [{ id: "in" as const, label: "Войти" }, { id: "up" as const, label: "Создать" }];

  return (
    <Modal open={open} onClose={step === "key" ? () => undefined : closeAsGuest} size="md" mobile="page" title={step === "key" ? "Сохраните код" : "Личный профиль"} eyebrow="Без почты и лишнего шума">
      <form onSubmit={(e) => void submit(e)} className="space-y-5 px-5 pb-8 md:px-6">
        {step === "form" && (
          <>
            <div className="hero relative flex items-center gap-4 overflow-hidden rounded-3xl p-4">
              <div className="rings-bg pointer-events-none absolute inset-0" />
              <Logo size={48} className="relative" />
              <p className="relative text-sm font-medium leading-snug">
                {auth.provider.id === "supabase"
                  ? "Облачный профиль синхронизирует станции, плейлисты и историю между устройствами. Логин и пароль, без писем."
                  : "Профиль хранится на этом устройстве. Логин и пароль, никаких писем."}
              </p>
              {auth.provider.id !== "supabase" && import.meta.env.PROD && (
                <p className="relative mt-2 rounded-xl border border-line bg-surface-2/70 px-3 py-2 text-xs leading-snug text-muted">
                  Облачный вход на этом домене недоступен: сборка собрана без ключей Supabase
                  (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY). Локальный аккаунт с тем же логином
                  здесь не совпадёт с облачным.
                </p>
              )}
            </div>
            <Segmented className="w-full" ariaLabel="Режим входа" value={mode} onChange={(m) => { setMode(m); setErr(null); }} options={modeOptions} />

            {mode === "in" && known.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {known.map((k) => {
                  const stock = getStockAvatar(k.avatar, k.login);
                  return (
                    <button
                      key={k.login}
                      type="button"
                      onClick={() => setLogin(k.login)}
                      className={cn("chip !pl-1.5", login === k.login && "is-on")}
                    >
                      <StockAvatarTile avatar={stock} size={22} className="rounded-full" />
                      <span className="truncate">{k.displayName || `@${k.login}`}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div key={mode} className="page-enter space-y-4">
              {mode === "up" && (
                <>
                  <Field label="Как вас называть">
                    <input className="input" placeholder="Псевдоним" value={name} onChange={(e) => setName(e.target.value)} />
                  </Field>
                  <Field label="Аватар профиля">
                    <div className="rounded-2xl border border-line bg-surface p-3">
                      <AvatarGridPicker value={selectedAvatar} onChange={setSelectedAvatar} compact />
                    </div>
                  </Field>
                </>
              )}
              <Field label="Логин" hint={mode === "up" ? "от 3 символов (латиница, цифры, _.-)" : undefined}>
                <input className="input" placeholder="ваш логин" autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} />
              </Field>
              {mode === "rec" && (
                <Field label="Код восстановления">
                  <input className="input font-mono tracking-widest" placeholder="XXXX-XXXX-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
                </Field>
              )}
              <Pass label={mode === "rec" ? "Новый пароль" : "Пароль"} value={pw} onChange={setPw} placeholder={mode === "in" ? "••••••••" : "Мин. 8 символов"} />
              {mode !== "in" && (
                <div className="-mt-1 flex gap-1.5" aria-label="Надёжность пароля">
                  {[0, 1, 2, 3].map((i) => (
                    <i key={i} className="h-1.5 flex-1 rounded-full transition-colors duration-500" style={{ background: i < st ? (st < 3 ? "var(--warn)" : "var(--ok)") : "var(--surface-2)" }} />
                  ))}
                </div>
              )}
              {pwProblem && (
                <p className="-mt-1 text-xs leading-snug text-muted" role="status">{pwProblem}</p>
              )}
              {pwTooShort && pwProblem && (
                <p className="-mt-1 text-xs leading-snug text-muted">
                  Кнопка {mode === "rec" ? "«Сменить пароль и войти»" : "«Создать профиль»"} станет активной, когда пароль пройдёт все требования.
                </p>
              )}
              {mode !== "in" && <Pass label="Повторите пароль" value={pw2} onChange={setPw2} placeholder="Ещё раз" />}
              {mode === "in" && (
                <label className="flex items-center justify-between gap-3 rounded-2xl bg-surface-2 px-4 py-3 text-sm font-semibold">
                  Запомнить меня
                  <Toggle checked={remember} onChange={setRemember} label="Запомнить меня" />
                </label>
              )}
              {mode === "up" && (guestInfo.stations > 0 || guestInfo.tracks > 0) && (
                <label className="flex items-center justify-between gap-3 rounded-2xl bg-surface-2 px-4 py-3 text-sm font-semibold">
                  <span>Перенести гостевой каталог ({guestInfo.stations} ст.)</span>
                  <Toggle checked={importGuest} onChange={setImportGuest} label="Перенести гостевые данные" />
                </label>
              )}
            </div>

            {err && <div className="rounded-2xl bg-bad/12 px-4 py-3 text-sm font-medium text-bad">{err}</div>}

            {(() => {
              const guestPrimary = auth.phase === "auth" && !login.trim() && !pw;
              const submitBtn = (
                <button
                  type="submit"
                  className={cn("btn btn-lg w-full", guestPrimary ? "btn-ghost" : "btn-tint")}
                  disabled={busy || !login.trim() || (mode === "in" ? !pw : pw.length < 8)}
                >
                  {busy && <Loader2 size={17} className="animate-spin" />}
                  {mode === "in" ? "Войти" : mode === "up" ? "Создать профиль" : "Сменить пароль и войти"}
                </button>
              );
              const guestBtn = (
                <button
                  type="button"
                  className={cn("btn btn-lg w-full", guestPrimary ? "btn-tint" : "btn-ghost")}
                  onClick={closeAsGuest}
                >
                  {auth.phase === "auth" ? "Продолжить без аккаунта" : "Остаться гостем"}
                </button>
              );
              return guestPrimary ? (
                <>
                  {guestBtn}
                  {submitBtn}
                </>
              ) : (
                <>
                  {submitBtn}
                  {guestBtn}
                </>
              );
            })()}
          </>
        )}
        {step === "key" && (
          <div className="space-y-5" style={{ animation: "rise .6s var(--ease) both" }}>
            <p className="text-sm leading-relaxed text-muted">Если забудете пароль, это единственный способ вернуть профиль. Запишите код или сохраните в менеджере паролей.</p>
            <div className="island relative overflow-hidden !rounded-3xl p-6">
              <div className="rings-bg pointer-events-none absolute inset-0 opacity-40" />
              <div className="eyebrow relative opacity-65">Код восстановления</div>
              <div className="relative mt-3 break-all font-mono text-[1.5rem] font-bold leading-tight tracking-[0.14em] text-accent md:text-2xl">
                {shownKey}
              </div>
              <button
                type="button"
                className="btn btn-sm relative mt-4 bg-current/10 text-[var(--island-fg)] hover:bg-current/18"
                onClick={() =>
                  navigator.clipboard
                    .writeText(shownKey)
                    .then(() => toast("Код скопирован", "ok"))
                    .catch(() => toast("Не удалось скопировать", "error"))
                }
              >
                <Copy size={15} /> Копировать
              </button>
            </div>
            <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line p-4 text-sm font-medium">
              <span className={cn("mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border-2 transition", saved ? "border-tint bg-tint text-tint-ink" : "border-line")}>
                {saved && <Check size={13} strokeWidth={3.5} />}
              </span>
              <input type="checkbox" className="sr-only" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
              Я сохранил код восстановления в надёжном месте
            </label>
            <button type="submit" className="btn btn-tint btn-lg w-full" disabled={!saved}>
              Войти в профиль
            </button>
          </div>
        )}
      </form>
    </Modal>
  );
}