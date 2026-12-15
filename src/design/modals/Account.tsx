import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, Eye, EyeOff, KeyRound, Loader2, Shuffle, Trash2, Upload } from "lucide-react";
import { cn } from "../../utils/cn";
import type { AuthUser, KnownAccount } from "../types";
import { Modal, toast } from "../ui/Modal";
import { Avatar, Field, Logo, Segmented, StockAvatarTile, Toggle } from "../ui/primitives";
import { useAuth } from "../../lib/auth/AuthContext";
import { exportJSON, guestSummary } from "../../lib/db";
import { importFile } from "../../lib/importer";
import { download } from "../../lib/m3u";
import {
  AVATAR_CATEGORIES,
  STOCK_AVATARS,
  getStockAvatar,
  randomAvatarId,
  type AvatarCategoryId,
} from "../../lib/avatars";

function Pass({ label, value, onChange, placeholder, hint }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; hint?: string }) {
  const [show, setShow] = useState(false);
  return (
    <Field label={label} hint={hint}>
      <div className="relative">
        <input className="input pr-11" type={show ? "text" : "password"} placeholder={placeholder ?? "••••••••"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
        <button type="button" aria-pressed={show} className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-muted hover:bg-surface-2" onClick={() => setShow(!show)} aria-label={show ? "Скрыть пароль" : "Показать пароль"}>
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
    </Field>
  );
}

const strength = (p: string) => Math.min(4, (p.length >= 8 ? 1 : 0) + (/[A-ZА-Я]/.test(p) ? 1 : 0) + (/\d/.test(p) ? 1 : 0) + (/[^\w]/.test(p) || p.length >= 14 ? 1 : 0));

function AvatarGridPicker({
  value,
  onChange,
  compact = false,
}: {
  value: string;
  onChange: (id: string) => void;
  compact?: boolean;
}) {
  const [filter, setFilter] = useState<"all" | AvatarCategoryId>("all");
  const current = getStockAvatar(value);
  const items = filter === "all" ? STOCK_AVATARS : STOCK_AVATARS.filter((a) => a.category === filter);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["all", `Все (${STOCK_AVATARS.length})`],
              ...AVATAR_CATEGORIES.map((c) => [c.id, c.label] as const),
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              aria-pressed={filter === id}
              className={cn("chip !h-8 !px-3 !text-xs", filter === id && "is-on")}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-label="Случайный аватар"
          title="Случайный аватар"
          onClick={() => onChange(randomAvatarId(current.id))}
        >
          <Shuffle size={14} /> Случайный
        </button>
      </div>

      <div
        className={cn("grid gap-2", compact ? "grid-cols-5" : "grid-cols-3 sm:grid-cols-5")}
        role="listbox"
        aria-label="Набор пользовательских аватаров"
      >
        {items.map((av) => {
          const selected = av.id === current.id;
          return (
            <button
              key={av.id}
              type="button"
              role="option"
              aria-selected={selected}
              aria-label={`Аватар: ${av.label}`}
              title={av.label}
              onClick={() => onChange(av.id)}
              className={cn(
                "group relative flex flex-col items-center gap-1.5 rounded-2xl border p-2 transition active:scale-95",
                selected
                  ? "border-accent bg-tint-soft ring-1 ring-accent/40"
                  : "border-line bg-surface hover:bg-surface-2"
              )}
            >
              <StockAvatarTile
                avatar={av}
                className={cn("rounded-xl transition group-hover:scale-105", compact ? "h-10 w-10" : "h-12 w-12")}
              />
              <span className="w-full truncate text-center text-[11px] font-semibold leading-tight text-ink/90">
                {av.label}
              </span>
              {selected && (
                <span className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-tint text-tint-ink shadow">
                  <Check size={10} strokeWidth={3} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------ Профиль ------------------------------ */
export function AccountModal({
  open, onClose, user, onChange, onSignOut,
}: {
  open: boolean;
  onClose: () => void;
  user: AuthUser | null;
  onChange: (u: AuthUser) => void;
  onSignOut: () => void;
}) {
  const auth = useAuth();
  const [name, setName] = useState(user?.displayName ?? "");
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [p3, setP3] = useState("");
  const [rkPw, setRkPw] = useState("");
  const [revealedCode, setRevealedCode] = useState<string | null>(null);
  const [del, setDel] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open && user) {
      setName(user.displayName);
      setP1("");
      setP2("");
      setP3("");
      setRkPw("");
      setRevealedCode(null);
      setDel("");
    }
  }, [open, user]);

  if (!user) return null;
  const card = "card p-4 md:p-5";
  const caps = auth.provider.capabilities;
  const currentAvatar = getStockAvatar(user.avatar, user.login).id;

  const saveName = async () => {
    if (!name.trim() || name.trim() === user.displayName) return;
    setBusy(true);
    try {
      const updated = await auth.provider.updateProfile(user.id, { displayName: name.trim() });
      onChange(updated);
      toast("Имя сохранено", "ok");
    } catch (e) {
      toast((e as Error).message || "Не удалось обновить имя", "error");
    } finally {
      setBusy(false);
    }
  };

  const pickAvatar = async (avatarId: string) => {
    try {
      const updated = await auth.provider.updateProfile(user.id, { avatar: avatarId });
      onChange(updated);
    } catch (e) {
      toast((e as Error).message || "Не удалось обновить аватар", "error");
    }
  };

  const changePw = async () => {
    if (!p1 || p2.length < 8 || p2 !== p3) return;
    setBusy(true);
    try {
      await auth.provider.changePassword(user.id, p1, p2);
      setP1("");
      setP2("");
      setP3("");
      toast("Пароль изменён", "ok");
    } catch (e) {
      toast((e as Error).message || "Не удалось сменить пароль", "error");
    } finally {
      setBusy(false);
    }
  };

  const issueRecovery = async () => {
    if (!rkPw || !auth.provider.newRecoveryCode) return;
    setBusy(true);
    try {
      const code = await auth.provider.newRecoveryCode(user.id, rkPw);
      setRevealedCode(code);
      setRkPw("");
      toast("Выпущен новый код восстановления — сохраните его", "ok");
    } catch (e) {
      toast((e as Error).message || "Неверный пароль", "error");
    } finally {
      setBusy(false);
    }
  };

  const exportBackup = async () => {
    try {
      const json = await exportJSON(true);
      const stamp = new Date().toISOString().slice(0, 10);
      download(`pocket-radio-${user.login}-${stamp}.json`, json, "application/json");
      toast("Копия профиля сохранена", "ok");
    } catch {
      toast("Не удалось создать копию", "error");
    }
  };

  const removeAccount = async () => {
    if (!del) return;
    setBusy(true);
    try {
      await auth.deleteAccount(del);
      toast("Аккаунт удалён", "info");
      onClose();
    } catch (e) {
      toast((e as Error).message || "Не удалось удалить аккаунт", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} size="lg" mobile="page" eyebrow={`@${user.login}`} title="Аккаунт">
      <div className="space-y-4 px-5 pb-8 md:px-6">
        <div className={cn(card, "flex items-center gap-4")}>
          <Avatar user={user} size={72} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-display text-xl font-bold tracking-tight">{user.displayName}</div>
            <div className="text-sm text-muted">
              {user.provider === "supabase" ? "Облачный аккаунт · синхронизация доступна" : "Локальный профиль на этом устройстве"}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              onSignOut();
              onClose();
            }}
          >
            Выйти
          </button>
        </div>

        <section className={card}>
          <h3 className="mb-3 font-display text-base font-bold">Имя</h3>
          <div className="flex gap-2">
            <input className="input" aria-label="Имя" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void saveName()} />
            <button type="button" className="btn btn-tint shrink-0" disabled={busy || !name.trim() || name.trim() === user.displayName} onClick={() => void saveName()}>
              Сохранить
            </button>
          </div>
        </section>

        <section className={card}>
          <h3 className="mb-3 font-display text-base font-bold">Аватар</h3>
          <AvatarGridPicker value={currentAvatar} onChange={(id) => void pickAvatar(id)} />
        </section>

        {caps.changePassword && (
          <section className={cn(card, "space-y-3")}>
            <h3 className="font-display text-base font-bold">Смена пароля</h3>
            <Pass label="Текущий пароль" value={p1} onChange={setP1} placeholder="Текущий пароль" />
            <Pass label="Новый пароль" value={p2} onChange={setP2} placeholder="Мин. 8 символов" />
            <Pass label="Повторите" value={p3} onChange={setP3} placeholder="Повторите новый пароль" />
            <button type="button" className="btn btn-tint" disabled={busy || !p1 || p2.length < 8 || p2 !== p3} onClick={() => void changePw()}>
              Изменить пароль
            </button>
          </section>
        )}

        {caps.recoveryCode && auth.provider.newRecoveryCode && (
          <section className={cn(card, "space-y-3")}>
            <h3 className="flex items-center gap-2 font-display text-base font-bold">
              <KeyRound size={18} /> Код восстановления
            </h3>
            <p className="text-sm text-muted">Единственный способ вернуть доступ, если забыли пароль. Подтвердите паролем, чтобы выпустить новый код.</p>
            <div className="flex gap-2">
              <input className="input" type="password" placeholder="Пароль для подтверждения" value={rkPw} onChange={(e) => setRkPw(e.target.value)} />
              <button type="button" className="btn btn-ghost shrink-0" disabled={busy || !rkPw} onClick={() => void issueRecovery()}>
                Выпустить
              </button>
            </div>
            {revealedCode && (
              <div className="island flex items-center gap-2 !rounded-2xl p-4 font-mono text-lg font-bold tracking-[0.18em]" style={{ animation: "pop-in .4s var(--spring) both" }}>
                <span className="flex-1 break-all text-accent">{revealedCode}</span>
                <button
                  type="button"
                  className="grid h-9 w-9 place-items-center rounded-lg bg-current/10 hover:bg-current/18"
                  aria-label="Копировать"
                  onClick={() => navigator.clipboard.writeText(revealedCode).then(() => toast("Код скопирован", "ok")).catch(() => toast("Не удалось скопировать", "error"))}
                >
                  <Copy size={16} />
                </button>
              </div>
            )}
          </section>
        )}

        <section className={cn(card, "space-y-3")}>
          <h3 className="font-display text-base font-bold">Резервная копия</h3>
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
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void exportBackup()}>
              <Download size={15} /> Скачать
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()}>
              <Upload size={15} /> Восстановить
            </button>
          </div>
        </section>

        {caps.deleteAccount && (
          <section className={cn(card, "space-y-3 !border-bad/40")}>
            <h3 className="flex items-center gap-2 font-display text-base font-bold text-bad">
              <Trash2 size={18} /> Удаление аккаунта
            </h3>
            <p className="text-sm text-muted">Профиль, каталог и статистика на этом устройстве будут удалены без возможности восстановления.</p>
            <div className="flex gap-2">
              <input className="input" type="password" placeholder="Пароль" value={del} onChange={(e) => setDel(e.target.value)} />
              <button type="button" className="btn btn-danger-solid shrink-0" disabled={busy || !del} onClick={() => void removeAccount()}>
                Удалить
              </button>
            </div>
          </section>
        )}
      </div>
    </Modal>
  );
}

/* ----------------------------- Вход / создание ----------------------------- */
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

            {/* Аудит H-2: путь новичка — главная кнопка, форма входа — вторичная.
                Первый экран не должен выглядеть стеной логина. */}
            <button type="button" className="btn btn-tint btn-lg w-full" onClick={closeAsGuest}>
              Продолжить без аккаунта
            </button>
            <button
              type="submit"
              className="btn btn-ghost btn-lg w-full"
              disabled={busy || !login.trim() || (mode === "in" ? !pw : pw.length < 8)}
            >
              {busy && <Loader2 size={17} className="animate-spin" />}
              {mode === "in" ? "Войти" : mode === "up" ? "Создать профиль" : "Сменить пароль и войти"}
            </button>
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
