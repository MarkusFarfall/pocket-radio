import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { copyGuestIntoCurrent, switchDb, userDbName } from "../db";
import { player } from "../player";
import { provider } from "./index";
import type { AuthProvider, AuthUser, ResetInput } from "./types";
import { clearAudioScope } from "../offline";
import { clearPendingSyncKeys } from "../syncBus";
import { activateProfilePrefs } from "../syncPrefs";
import { safeStorage } from "../safeStorage";

type Phase = "booting" | "auth" | "ready";

const GUEST_KEY = "pr.guest";

interface SignUpOpts {
  login: string;
  password: string;
  displayName: string;
  avatar?: string;
  hue?: number;
  remember: boolean;
  importGuest: boolean;
  /** Отложить показ шага recovery / переход в ready до завершения входной моушен-сцены */
  deferCommit?: boolean;
}

interface SignInOpts {
  deferCommit?: boolean;
}

interface Ctx {
  phase: Phase;
  user: AuthUser | null;
  guest: boolean;
  provider: AuthProvider;
  /** ключ для перемонтирования приложения при смене аккаунта */
  scope: string;
  /** код восстановления, который нужно показать после регистрации */
  pendingRecovery: string | null;
  signIn(login: string, password: string, remember: boolean, opts?: SignInOpts): Promise<AuthUser>;
  signUp(o: SignUpOpts): Promise<{ user: AuthUser; recoveryCode?: string }>;
  /** Завершает отложенный вход / регистрацию после проигрывания моушен-анимации */
  commitAuthTransition(recoveryCode?: string): void;
  resetPassword(i: ResetInput): Promise<void>;
  ackRecovery(): void;
  signOut(): Promise<void>;
  deleteAccount(password: string): Promise<void>;
  continueAsGuest(): void;
  openAuth(): void;
  updateUser(u: AuthUser): void;
}

const AuthCtx = createContext<Ctx | null>(null);

export function useAuth(): Ctx {
  const c = useContext(AuthCtx);
  if (!c) throw new Error("useAuth вызван вне AuthProvider");
  return c;
}

/** Останавливает плеер и дожидается записи статистики — до смены базы данных. */
async function quiesce() {
  try {
    player.stop();
    await player.flush(false);
  } catch {
    /* ignore */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>("booting");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [guest, setGuest] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const userRef = useRef<AuthUser | null>(null);
  userRef.current = user;

  // восстановление сессии при запуске
  useEffect(() => {
    let alive = true;
    const asGuestOrAuth = () => {
      if (safeStorage.getItem(GUEST_KEY) === "1") {
        switchDb(null);
        activateProfilePrefs("guest");
        setGuest(true);
        setPhase("ready");
      } else setPhase("auth");
    };
    provider
      .restore()
      .then((u) => {
        if (!alive) return;
        if (u) {
          switchDb(u.id);
          activateProfilePrefs(u.id);
          setUser(u);
          setPhase("ready");
        } else asGuestOrAuth();
      })
      .catch(() => alive && asGuestOrAuth());
    return () => {
      alive = false;
    };
  }, []);

  // вход или выход в другой вкладке — перезагружаем эту, чтобы не работать «под чужой» базой
  useEffect(
    () =>
      provider.subscribe((u) => {
        if ((u?.id ?? null) !== (userRef.current?.id ?? null)) window.location.reload();
      }),
    []
  );

  const enter = useCallback((u: AuthUser, inheritGuestPrefs = false) => {
    clearPendingSyncKeys();
    switchDb(u.id);
    activateProfilePrefs(u.id, { inheritCurrent: inheritGuestPrefs });
    safeStorage.removeItem(GUEST_KEY);
    setGuest(false);
    setUser(u);
  }, []);

  const commitAuthTransition = useCallback((recoveryCode?: string) => {
    if (recoveryCode) {
      setPending(recoveryCode);
    } else {
      setPhase("ready");
    }
  }, []);

  const signIn = useCallback(
    async (login: string, password: string, remember: boolean, opts?: SignInOpts) => {
      const u = await provider.signIn({ login, password, remember });
      // Настройки устройства (тема, эквалайзер) переходят в профиль, если у профиля
      // на этом устройстве ещё нет своего снимка; облачные документы применятся следом.
      enter(u, true);
      if (!opts?.deferCommit) {
        setPhase("ready");
      }
      return u;
    },
    [enter]
  );

  const signUp = useCallback(
    async (o: SignUpOpts) => {
      const r = await provider.signUp({
        login: o.login,
        password: o.password,
        displayName: o.displayName,
        avatar: o.avatar,
        hue: o.hue,
        remember: o.remember,
      });
      // Новый профиль всегда наследует текущие настройки устройства: иначе регистрация
      // из гостя сбрасывала бы тему и эквалайзер к значениям по умолчанию.
      enter(r.user, true);
      if (o.importGuest) {
        try {
          await copyGuestIntoCurrent();
        } catch {
          /* перенос необязателен */
        }
      }
      if (!o.deferCommit) {
        if (r.recoveryCode) setPending(r.recoveryCode);
        else setPhase("ready");
      }
      return r;
    },
    [enter]
  );

  const resetPassword = useCallback(
    async (i: ResetInput) => {
      if (!provider.resetPassword) return;
      const r = await provider.resetPassword(i);
      enter(r.user);
      setPending(r.recoveryCode);
    },
    [enter]
  );

  const ackRecovery = useCallback(() => {
    setPending(null);
    setPhase("ready");
  }, []);

  const signOut = useCallback(async () => {
    await quiesce();
    await provider.signOut();
    clearPendingSyncKeys();
    switchDb(null);
    activateProfilePrefs("guest");
    safeStorage.removeItem(GUEST_KEY);
    setPhase("auth");
    setUser(null);
    setGuest(false);
  }, []);

  const deleteAccount = useCallback(async (password: string) => {
    const u = userRef.current;
    if (!u) return;
    await quiesce();
    switchDb(null);
    try {
      await provider.deleteAccount(u.id, password);
      await clearAudioScope(userDbName(u.id));
      clearPendingSyncKeys();
      activateProfilePrefs("guest", { removeScope: u.id });
      safeStorage.removeItem(GUEST_KEY);
      setPhase("auth");
      setUser(null);
      setGuest(false);
    } catch (e) {
      switchDb(u.id);
      throw e;
    }
  }, []);

  const continueAsGuest = useCallback(() => {
    clearPendingSyncKeys();
    safeStorage.setItem(GUEST_KEY, "1");
    switchDb(null);
    activateProfilePrefs("guest");
    setUser(null);
    setGuest(true);
    setPhase("ready");
  }, []);

  const openAuth = useCallback(() => {
    void quiesce();
    setPhase("auth");
  }, []);

  const scope = user ? user.id : "guest";
  const value = useMemo<Ctx>(
    () => ({
      phase,
      user,
      guest,
      provider,
      scope,
      pendingRecovery: pending,
      signIn,
      signUp,
      commitAuthTransition,
      resetPassword,
      ackRecovery,
      signOut,
      deleteAccount,
      continueAsGuest,
      openAuth,
      updateUser: setUser,
    }),
    [phase, user, guest, pending, signIn, signUp, commitAuthTransition, resetPassword, ackRecovery, signOut, deleteAccount, continueAsGuest, openAuth, scope]
  );

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
