import { useEffect, useRef, useState } from "react";
import { Copy, Download, KeyRound, Trash2, Upload } from "lucide-react";
import { cn } from "../../utils/cn";
import type { AuthUser } from "../types";
import { Modal, toast } from "../ui/Modal";
import { Avatar } from "../ui/primitives";
import { useAuth } from "../../lib/auth/AuthContext";
import { exportJSON } from "../../lib/backup";
import { importFile } from "../../lib/importer";
import { download } from "../../lib/m3u";
import { getStockAvatar } from "../../lib/avatars";
import { AvatarGridPicker, Pass } from "./accountBits";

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