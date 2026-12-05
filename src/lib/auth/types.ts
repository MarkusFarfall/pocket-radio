export type AuthErrorCode = "validation" | "exists" | "credentials" | "locked" | "network" | "unsupported" | "unknown";

export class AuthError extends Error {
  code: AuthErrorCode;
  constructor(code: AuthErrorCode, message: string) {
    super(message);
    this.name = "AuthError";
    this.code = code;
  }
}

export interface AuthUser {
  id: string;
  /** Логин пользователя (для старых облачных аккаунтов может совпадать с прежним email) */
  login: string;
  displayName: string;
  /** идентификатор стокового аватара (или "initials") */
  avatar?: string;
  /** оттенок аватара 0–359 (для обратной совместимости) */
  hue: number;
  createdAt: number;
  lastLoginAt?: number;
  provider: "local" | "supabase";
}

export interface KnownAccount {
  login: string;
  displayName: string;
  avatar?: string;
  hue: number;
}

export interface SignUpInput {
  login: string;
  password: string;
  displayName?: string;
  avatar?: string;
  hue?: number;
  remember: boolean;
}
export interface SignInInput {
  login: string;
  password: string;
  remember: boolean;
}
export interface ResetInput {
  login: string;
  recoveryCode: string;
  password: string;
}

/**
 * Единый интерфейс «поставщика аккаунтов» (только логин + пароль, без почтовых писем).
 * Пользователи, ранее зарегистрированные по email, входят по этому же значению как по логину.
 */
export interface AuthProvider {
  id: "local" | "supabase";
  label: string;
  loginKind: "login";
  capabilities: {
    recoveryCode: boolean;
    changePassword: boolean;
    deleteAccount: boolean;
    cloudSync: boolean;
  };
  restore(): Promise<AuthUser | null>;
  signUp(i: SignUpInput): Promise<{ user: AuthUser; recoveryCode?: string }>;
  signIn(i: SignInInput): Promise<AuthUser>;
  signOut(): Promise<void>;
  updateProfile(userId: string, patch: { displayName?: string; avatar?: string; hue?: number }): Promise<AuthUser>;
  changePassword(userId: string, current: string, next: string): Promise<void>;
  newRecoveryCode?(userId: string, password: string): Promise<string>;
  resetPassword?(i: ResetInput): Promise<{ user: AuthUser; recoveryCode: string }>;
  deleteAccount(userId: string, password: string): Promise<void>;
  listKnown(): Promise<KnownAccount[]>;
  /** Изменение сессии в другой вкладке. Собственные действия сюда не приходят. */
  subscribe(cb: (u: AuthUser | null) => void): () => void;
}
