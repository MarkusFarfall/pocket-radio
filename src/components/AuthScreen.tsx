import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type InputHTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Moon,
  Radio,
  ShieldCheck,
  Sparkles,
  Sun,
  TriangleAlert,
  WifiOff,
} from "lucide-react";
import { useAuth } from "../lib/auth/AuthContext";
import { AuthError } from "../lib/auth";
import type { KnownAccount } from "../lib/auth/types";
import { passwordStrength, validateLogin, validatePassword } from "../lib/auth/validation";
import { INITIALS_AVATAR_ID, STOCK_AVATARS, defaultAvatarIdFor, getStockAvatar } from "../lib/avatars";
import { guestSummary } from "../lib/db";
import { download } from "../lib/m3u";
import { effective, setThemePrefs, useThemePrefs } from "../lib/themes";
import { toast } from "../lib/toast";
import { cn } from "../utils/cn";
import { Toasts, Toggle } from "./ui";
import { Logo } from "./Logo";

type View = "login" | "register" | "reset";

interface Errors {
  login?: string;
  password?: string;
  password2?: string;
  code?: string;
}

interface MotionSceneState {
  mode: "login" | "register";
  login: string;
  displayName: string;
  avatar?: string;
  frequency: number;
  onFinish: () => void;
}

const PRESET_FREQS = [
  { mhz: 88.6, tag: "AMBIENT" },
  { mhz: 96.4, tag: "LO-FI" },
  { mhz: 102.8, tag: "STUDIO" },
  { mhz: 106.2, tag: "NIGHT" },
] as const;

/** Детерминированная частота 88.0–108.0 MHz из логина/имени. */
function deriveFrequency(seed: string, fallback: number): number {
  const clean = seed.trim();
  if (!clean) return fallback;
  let h = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    h ^= clean.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const step = ((h >>> 0) % 200) / 10;
  return Math.round((88.0 + step) * 10) / 10;
}

function prefersStaticMotion(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.dataset.motion === "reduced"
  );
}

/* --------------------- Живой осциллограф на тёмном OLED-экране --------------------- */

function SignalWaveCanvas({
  frequency,
  impulseRef,
  cipher,
  className,
}: {
  frequency: number;
  impulseRef: React.MutableRefObject<number>;
  cipher: boolean;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const freqRef = useRef(frequency);
  const cipherRef = useRef(cipher);
  freqRef.current = frequency;
  cipherRef.current = cipher;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let phase = 0;
    let smoothEnergy = 0.26;
    let smoothFreq = freqRef.current;

    const readAccent = () =>
      getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#e4532b";

    let accentColor = readAccent();
    const observer = new MutationObserver(() => {
      accentColor = readAccent();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-motion"] });

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const drawFrame = (staticOnly: boolean) => {
      const w = canvas.width;
      const h = canvas.height;
      if (!w || !h) return;
      ctx.clearRect(0, 0, w, h);

      const boost = impulseRef.current;
      impulseRef.current *= 0.9;
      if (impulseRef.current < 0.002) impulseRef.current = 0;

      smoothEnergy += (0.27 + boost - smoothEnergy) * 0.14;
      smoothFreq += (freqRef.current - smoothFreq) * 0.09;

      const mid = h * 0.5;
      const normF = (smoothFreq - 88) / 20;
      const cycles = 2.1 + normF * 3.4;
      const isCipher = cipherRef.current;
      const carrierColor = accentColor;

      // Шкала осциллографа (всегда светлый люминофор на тёмном стекле)
      ctx.save();
      ctx.strokeStyle = "rgba(248, 247, 242, 0.22)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, mid);
      ctx.lineTo(w, mid);
      ctx.stroke();

      const ticks = 21;
      for (let i = 1; i < ticks; i++) {
        const tx = (w / ticks) * i;
        const tall = i % 5 === 0 ? h * 0.18 : h * 0.08;
        ctx.beginPath();
        ctx.moveTo(tx, mid - tall);
        ctx.lineTo(tx, mid + tall);
        ctx.stroke();
      }
      ctx.restore();

      const traceWave = (ampScale: number, freqMult: number, phaseOffset: number, stroke: string, alpha: number, width: number) => {
        ctx.save();
        ctx.strokeStyle = stroke;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = width;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.beginPath();
        const steps = Math.max(64, Math.min(180, Math.floor(w / 3)));
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const x = t * w;
          const env = Math.sin(Math.PI * t) ** 1.35;
          const carrier = Math.sin(t * Math.PI * 2 * cycles * freqMult + phase + phaseOffset);
          const mod = isCipher
            ? 0.55 * Math.sin(t * Math.PI * 18 - phase * 1.9)
            : 0.28 * Math.cos(t * Math.PI * 3.5 - phase * 0.65);
          const y = mid + (carrier + mod) * env * h * 0.31 * ampScale * Math.min(1.45, smoothEnergy * 1.9);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      };

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      traceWave(0.62, 1.45, 1.9, "#f8f7f2", 0.14, 1.1 * dpr);
      traceWave(0.82, 0.78, -0.9, "#f8f7f2", 0.3, 1.35 * dpr);
      traceWave(1.0, 1.0, 0, carrierColor, 0.98, 2.2 * dpr);

      if (!staticOnly) {
        phase += isCipher ? 0.068 : 0.036 + boost * 0.08;
        raf = requestAnimationFrame(() => drawFrame(false));
      }
    };

    if (prefersStaticMotion()) {
      drawFrame(true);
    } else {
      raf = requestAnimationFrame(() => drawFrame(false));
    }

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      observer.disconnect();
    };
  }, [impulseRef]);

  return <canvas ref={canvasRef} aria-hidden="true" className={cn("block h-full w-full", className)} />;
}

/* --------------------- 3D Кинематографичный Портал Входа / Регистрации --------------------- */

function AuthMotionPortal({ scene }: { scene: MotionSceneState }) {
  const [exiting, setExiting] = useState(false);
  const [readoutFreq, setReadoutFreq] = useState(88.0);
  const [locked, setLocked] = useState(false);
  const doneRef = useRef(false);
  const armedAtRef = useRef(performance.now() + 240);
  const waveBoostRef = useRef(1.35);

  const finishNow = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    setExiting(true);
    window.setTimeout(() => {
      scene.onFinish();
    }, 280);
  }, [scene]);

  useEffect(() => {
    const duration = scene.mode === "login" ? 1950 : 2200;
    const sweepMs = scene.mode === "login" ? 780 : 920;
    const start = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / sweepMs);
      const eased = 1 - (1 - t) ** 3;
      const cur = 88.0 + (scene.frequency - 88.0) * eased;
      setReadoutFreq(Math.round(cur * 10) / 10);
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        setReadoutFreq(scene.frequency);
        setLocked(true);
        waveBoostRef.current = 1.25;
      }
    };

    if (prefersStaticMotion()) {
      setReadoutFreq(scene.frequency);
      setLocked(true);
    } else {
      raf = requestAnimationFrame(tick);
    }

    const timer = window.setTimeout(finishNow, prefersStaticMotion() ? 650 : duration);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        finishNow();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [scene, finishNow]);

  const cleanCallsign = scene.login.trim() || "listener";
  const titleName = scene.displayName.trim() || (cleanCallsign.includes("@") ? cleanCallsign.split("@")[0] : cleanCallsign);

  return (
    <div
      className="auth-portal-overlay"
      data-exiting={exiting}
      role="status"
      aria-live="polite"
      aria-label={scene.mode === "login" ? "Вход в эфир" : "Создание частотного профиля"}
      onClick={() => {
        if (performance.now() >= armedAtRef.current) finishNow();
      }}
    >
      <div className="auth-portal-backdrop" aria-hidden="true" />

      {scene.mode === "login" ? (
        <>
          <div className="auth-portal-3d-bg" aria-hidden="true">
            <div className="auth-tunnel-stage">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="auth-tunnel-gate" style={{ "--gate-i": i } as CSSProperties} />
              ))}
            </div>
          </div>

          <div className="auth-scanline" aria-hidden="true" />

          <div className="auth-portal-fg">
            <div className="auth-lock-core">
              <div className="auth-passcard-sheen" />

              <span className="auth-telemetry-tag mb-4">
                <span className="auth-live-dot" />
                {locked ? "СИГНАЛ ЗАХВАЧЕН · ON AIR" : "ПОИСК НЕСУЩЕЙ ЧАСТОТЫ…"}
              </span>

              <div className="auth-radial-ring">
                <svg viewBox="0 0 240 240" className="auth-radial-svg" aria-hidden="true">
                  {Array.from({ length: 48 }, (_, i) => {
                    const rad = ((i / 48) * Math.PI * 2) - Math.PI / 2;
                    const pulseLen = locked ? (i % 4 === 0 ? 15 : 8) : (i % 3 === 0 ? 12 : 6);
                    const r1 = 98;
                    const r2 = 98 + pulseLen;
                    const x1 = 120 + Math.cos(rad) * r1;
                    const y1 = 120 + Math.sin(rad) * r1;
                    const x2 = 120 + Math.cos(rad) * r2;
                    const y2 = 120 + Math.sin(rad) * r2;
                    const active = i % 4 === 0 || locked;
                    return (
                      <line
                        key={i}
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={i % 6 === 0 ? "var(--accent)" : "#f8f7f2"}
                        strokeOpacity={active ? (i % 6 === 0 ? 0.95 : 0.4) : 0.15}
                        strokeWidth={i % 6 === 0 ? 2.2 : 1.3}
                        strokeLinecap="round"
                      />
                    );
                  })}
                  <circle cx="120" cy="120" r="88" fill="none" stroke="#f8f7f2" strokeOpacity="0.14" strokeDasharray="3 5" />
                </svg>

                <div className="relative z-10 flex flex-col items-center">
                  <div className="font-mono text-[10px] tracking-[0.24em] text-white/55 uppercase">FM LOCK</div>
                  <div className="mt-0.5 font-display text-4xl font-bold tracking-tight text-white tabular-nums sm:text-5xl">
                    {readoutFreq.toFixed(1)}
                  </div>
                  <div className="mt-0.5 font-mono text-xs font-semibold tracking-[0.2em] text-accent uppercase">MHz</div>
                </div>
              </div>

              <div className="mt-4 h-10 w-full overflow-hidden rounded-xl border border-white/10 bg-black/45 px-2">
                <SignalWaveCanvas frequency={scene.frequency} impulseRef={waveBoostRef} cipher={false} />
              </div>

              <div className="mt-4 flex flex-col items-center gap-1.5">
                <div className="font-display text-lg font-bold tracking-tight text-white sm:text-xl">
                  Добро пожаловать, {titleName}
                </div>
                <div className="rounded-full border border-white/12 bg-white/6 px-3 py-0.5 font-mono text-[11px] text-white/70">
                  @{cleanCallsign} · STEREO READY
                </div>
              </div>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="auth-portal-3d-bg" aria-hidden="true">
            <div className="auth-gyro-stage">
              <div className="auth-gyro-ring auth-gyro-ring-x" />
              <div className="auth-gyro-ring auth-gyro-ring-y" />
              <div className="auth-gyro-ring auth-gyro-ring-z" />
            </div>
          </div>

          <div className="auth-portal-fg">
            <div className="auth-passcard">
              <div className="auth-passcard-sheen" />

              <div className="relative z-10 flex items-center justify-between font-mono text-[10px] tracking-[0.18em] text-white/60 uppercase">
                <span className="inline-flex items-center gap-1.5">
                  <Radio size={12} className="text-accent" /> FREQUENCY PASS
                </span>
                <span className="inline-flex items-center gap-1.5 text-emerald-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  {locked ? "ВЫПУЩЕН" : "КАЛИБРОВКА"}
                </span>
              </div>

              <div className="relative z-10 mt-5 flex items-center gap-3.5">
                {(() => {
                  const st = getStockAvatar(scene.avatar ?? defaultAvatarIdFor(scene.login));
                  return st ? (
                    <span className="h-14 w-14 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-[#16171d] shadow-lg">
                      <img src={st.src} alt="" className="h-full w-full object-cover" draggable={false} />
                    </span>
                  ) : (
                    <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-accent font-display text-xl font-bold text-white shadow-lg">
                      {titleName.slice(0, 1).toUpperCase()}
                    </span>
                  );
                })()}
                <div className="min-w-0 flex-1 text-left">
                  <div className="truncate font-display text-xl font-bold tracking-tight text-white">{titleName}</div>
                  <div className="truncate font-mono text-xs text-white/60">@{cleanCallsign}</div>
                </div>
              </div>

              <div className="relative z-10 my-5 border-t border-dashed border-white/15" />

              <div className="relative z-10 flex items-end justify-between gap-3">
                <div className="text-left">
                  <div className="font-mono text-[10px] tracking-[0.16em] text-white/55 uppercase">ЛИЧНАЯ ЧАСТОТА</div>
                  <div className="mt-0.5 font-display text-3xl font-bold tracking-tight text-white tabular-nums">
                    {readoutFreq.toFixed(1)} <span className="text-sm font-semibold text-accent">MHz</span>
                  </div>
                </div>
                <div className="rounded-lg border border-white/12 bg-white/6 px-2.5 py-1 font-mono text-[10px] tracking-widest text-white/75 uppercase">
                  ID READY
                </div>
              </div>

              <div className="relative z-10 mt-4 h-10 w-full overflow-hidden rounded-xl border border-white/10 bg-black/45 px-2">
                <SignalWaveCanvas frequency={scene.frequency} impulseRef={waveBoostRef} cipher={false} />
              </div>
            </div>
          </div>
        </>
      )}

      <div className="pointer-events-none absolute bottom-6 z-10 font-mono text-[10px] tracking-[0.16em] text-white/55 uppercase">
        Клик или Esc — пропустить
      </div>
    </div>
  );
}

/* --------------------- Поля ввода --------------------- */

function TextField({
  label,
  error,
  hint,
  right,
  className,
  onPulse,
  ...props
}: {
  label: string;
  error?: string;
  hint?: ReactNode;
  right?: ReactNode;
  onPulse?: () => void;
} & InputHTMLAttributes<HTMLInputElement>) {
  const generatedId = useId();
  const inputId = props.id ?? generatedId;
  const descId = error ? `${inputId}-err` : hint ? `${inputId}-hint` : undefined;

  return (
    <div className="block min-w-0">
      <label htmlFor={inputId} className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold tracking-normal text-ink">{label}</span>
        {right}
      </label>
      <div className="auth-input-wrap" data-invalid={!!error}>
        <input
          {...props}
          id={inputId}
          aria-invalid={!!error}
          aria-describedby={descId}
          onChange={(e) => {
            onPulse?.();
            props.onChange?.(e);
          }}
          className={cn("auth-input", className)}
        />
      </div>
      {error ? (
        <span id={descId} className="mt-1.5 block text-xs font-medium text-bad">
          {error}
        </span>
      ) : hint ? (
        <span id={descId} className="mt-1.5 block text-[11px] leading-snug text-muted">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

function PasswordField({
  label,
  error,
  hint,
  id,
  onPulse,
  onCipherChange,
  ...props
}: {
  label: string;
  error?: string;
  hint?: ReactNode;
  onPulse?: () => void;
  onCipherChange?: (active: boolean) => void;
} & InputHTMLAttributes<HTMLInputElement>) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const descriptionId = error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined;

  return (
    <div className="block min-w-0">
      <label htmlFor={inputId} className="mb-1.5 flex items-center justify-between gap-2 text-sm font-semibold text-ink">
        <span className="text-[13px]">{label}</span>
        {caps && (
          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-amber-600 uppercase dark:text-amber-400">
            Caps Lock
          </span>
        )}
      </label>
      <div className="auth-input-wrap flex items-center" data-invalid={!!error}>
        <input
          {...props}
          id={inputId}
          type={show ? "text" : "password"}
          aria-invalid={!!error}
          aria-describedby={descriptionId}
          onFocus={(e) => {
            onCipherChange?.(!show);
            props.onFocus?.(e);
          }}
          onKeyUp={(e) => {
            setCaps(e.getModifierState?.("CapsLock") ?? false);
            props.onKeyUp?.(e);
          }}
          onBlur={(e) => {
            setCaps(false);
            onCipherChange?.(false);
            props.onBlur?.(e);
          }}
          onChange={(e) => {
            onPulse?.();
            props.onChange?.(e);
          }}
          className="auth-input auth-input--password"
        />
        <button
          type="button"
          onClick={() => {
            setShow((prev) => {
              const next = !prev;
              onCipherChange?.(!next);
              onPulse?.();
              return next;
            });
          }}
          className="mr-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-ink"
          aria-label={show ? "Скрыть пароль" : "Показать пароль"}
          aria-pressed={show}
        >
          {show ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      {error ? (
        <span id={descriptionId} className="mt-1.5 block text-xs font-medium text-bad">
          {error}
        </span>
      ) : hint ? (
        <span id={descriptionId} className="mt-1.5 block text-[11px] leading-snug text-muted">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

function StrengthMeter({ password, login }: { password: string; login: string }) {
  if (!password) return null;
  const s = passwordStrength(password, login);
  const color = ["bg-bad", "bg-bad", "bg-amber-500", "bg-ok", "bg-ok"][s.score];
  return (
    <div className="rounded-xl border border-ink/8 bg-ink/[0.025] px-3 py-2 dark:bg-white/[0.02]" aria-live="polite">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-mono tracking-wider text-muted uppercase">Защита сигнала</span>
        <span className="font-semibold text-ink">{s.label}</span>
      </div>
      <div className="mt-1.5 flex gap-1.5">
        {[0, 1, 2, 3].map((i) => (
          <span
            key={i}
            className={cn(
              "h-1.5 flex-1 rounded-full transition-all duration-300",
              i < Math.max(1, s.score) ? color : "bg-ink/12"
            )}
          />
        ))}
      </div>
      {s.tips.length > 0 && <p className="mt-1 text-[11px] text-muted">{s.tips.join(", ")}</p>}
    </div>
  );
}

function Banner({ children, kind = "error" }: { children: ReactNode; kind?: "error" | "info" }) {
  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm",
        kind === "error"
          ? "border-bad/25 bg-bad/8 text-bad"
          : "border-line bg-surface-2/80 text-ink"
      )}
    >
      {kind === "error" && <TriangleAlert size={17} className="mt-0.5 shrink-0" />}
      <span className="min-w-0 flex-1 leading-snug">{children}</span>
    </div>
  );
}

/* --------------------- 3D Сцена Монолита (Desktop Left) --------------------- */

function MonolithStage({
  view,
  frequency,
  onSelectFrequency,
  impulseRef,
  cipher,
  cloudSync,
  passwordScore,
  callsignPreview,
}: {
  view: View;
  frequency: number;
  onSelectFrequency: (mhz: number) => void;
  impulseRef: React.MutableRefObject<number>;
  cipher: boolean;
  cloudSync: boolean;
  passwordScore: number;
  callsignPreview: string;
}) {
  const dialRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const norm = Math.min(1, Math.max(0, (frequency - 88) / 20));
  const angle = -132 + norm * 264;
  const activeTickIndex = Math.round(norm * 32);

  const scrubFromPointer = (clientX: number, clientY: number) => {
    const el = dialRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const deg = (Math.atan2(clientY - cy, clientX - cx) * 180) / Math.PI + 90;
    const wrapped = ((deg + 540) % 360) - 180;
    const clamped = Math.max(-132, Math.min(132, wrapped));
    const mhz = Math.round((88 + ((clamped + 132) / 264) * 20) * 10) / 10;
    onSelectFrequency(mhz);
  };

  const modeLabel =
    view === "register"
      ? "ВЫПУСК ПРОПУСКА · NEW ID"
      : view === "reset"
        ? "ДЕШИФРОВКА · RECOVERY"
        : "СИГНАЛ ЗАХВАЧЕН · LOCK";

  const activeAccent = "var(--accent)";

  return (
    <aside className="auth-stage" aria-hidden="true">
      <div className="auth-stage-top">
        <div className="flex items-center gap-3">
          <Logo size={38} />
          <div>
            <div className="font-display text-base font-bold tracking-tight text-ink">Pocket Radio</div>
            <div className="font-mono text-[10px] font-medium tracking-[0.16em] text-muted uppercase">
              Spatial Audio Receiver
            </div>
          </div>
        </div>
        <span className="auth-telemetry-tag">
          <span className="auth-live-dot" />
          {modeLabel}
        </span>
      </div>

      <div className="auth-monolith-viewport auth-stage-anim">
        <div
          className="auth-monolith-rig"
          style={{ "--auth-dial-angle": `${angle.toFixed(1)}deg` } as CSSProperties}
        >
          <div className="auth-layer-halo" />
          <div className="auth-layer-orbit-back">
            <span className="auth-corner-tick tl" />
            <span className="auth-corner-tick tr" />
            <span className="auth-corner-tick bl" />
            <span className="auth-corner-tick br" />
          </div>

          <div className="auth-floating-badge auth-floating-badge-top">
            <div className="flex items-center gap-2 font-mono text-[10px] font-semibold tracking-widest text-muted uppercase">
              {cipher ? (
                <Lock size={12} style={{ color: activeAccent }} />
              ) : (
                <Radio size={12} style={{ color: activeAccent }} />
              )}
              <span>{view === "register" ? `CALLSIGN · @${callsignPreview}` : cipher ? "CIPHER ACTIVE" : "CARRIER LOCK"}</span>
            </div>
            <div className="mt-1.5 flex items-center gap-1.5">
              {[0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className="h-1.5 w-4 rounded-full transition-all duration-300"
                  style={{
                    background:
                      view === "register"
                        ? i < Math.max(1, passwordScore)
                          ? activeAccent
                          : "rgba(120,120,128,0.22)"
                        : i < 3
                          ? "var(--ink)"
                          : "var(--accent)",
                  }}
                />
              ))}
            </div>
          </div>

          <div className="auth-floating-badge auth-floating-badge-bottom">
            <div className="flex items-center gap-2 font-mono text-[10px] font-semibold tracking-widest text-muted uppercase">
              <ShieldCheck size={12} className="text-ok" />
              <span>{cloudSync ? "CLOUD SYNC · DIRECT ID" : "LOCAL VAULT · IDB"}</span>
            </div>
            <div className="mt-0.5 text-xs font-semibold text-ink">
              {cloudSync ? "Вход по логину без почты" : "Мгновенный офлайн-доступ"}
            </div>
          </div>

          <div className="auth-monolith-chassis">
            <span className="auth-chassis-screw s1" />
            <span className="auth-chassis-screw s2" />
            <span className="auth-chassis-screw s3" />
            <span className="auth-chassis-screw s4" />
            <div className="auth-monolith-glare" />

            <div className="relative z-10 flex items-center justify-between px-2 font-mono text-[10px] font-semibold tracking-[0.16em] text-muted uppercase">
              <span>CH · 01 / STEREO</span>
              <span>{cipher ? "ENCRYPTED" : "PCM · HLS · ICECAST"}</span>
            </div>

            <div
              ref={dialRef}
              className="auth-tuner-core"
              onPointerDown={(e) => {
                dragging.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                scrubFromPointer(e.clientX, e.clientY);
              }}
              onPointerMove={(e) => {
                if (dragging.current) scrubFromPointer(e.clientX, e.clientY);
              }}
              onPointerUp={() => {
                dragging.current = false;
              }}
              onPointerCancel={() => {
                dragging.current = false;
              }}
            >
              <div className="auth-orbital-ring auth-orbital-ring-1" />
              <div className="auth-orbital-ring auth-orbital-ring-2" />

              <svg viewBox="0 0 200 200" className="pointer-events-none absolute inset-0 h-full w-full">
                {Array.from({ length: 33 }, (_, i) => {
                  const a = ((-132 + (i / 32) * 264 - 90) * Math.PI) / 180;
                  const major = i % 4 === 0;
                  const r1 = major ? 83 : 87;
                  const r2 = 95;
                  const x1 = 100 + Math.cos(a) * r1;
                  const y1 = 100 + Math.sin(a) * r1;
                  const x2 = 100 + Math.cos(a) * r2;
                  const y2 = 100 + Math.sin(a) * r2;
                  const lit = i <= activeTickIndex;
                  return (
                    <line
                      key={i}
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={lit ? activeAccent : "var(--ink)"}
                      strokeOpacity={lit ? 0.95 : major ? 0.36 : 0.18}
                      strokeWidth={major ? 2 : 1.2}
                      strokeLinecap="round"
                    />
                  );
                })}
              </svg>

              {/* Глубокий обсидиановый OLED-диск внутри светлого/тёмного корпуса */}
              <div className="auth-orbital-ring auth-orbital-ring-3" />
              <div className="auth-dial-rotor">
                <span className="auth-dial-needle" />
              </div>

              <div className="auth-dial-readout">
                <div className="font-mono text-[9.5px] tracking-[0.22em] text-white/55 uppercase">FM TUNER</div>
                <div className="mt-0.5 font-display text-3xl font-bold tracking-tight text-white tabular-nums">
                  {frequency.toFixed(1)}
                </div>
                <div
                  className="font-mono text-[10px] font-semibold tracking-[0.16em] uppercase"
                  style={{ color: activeAccent }}
                >
                  MHz
                </div>
              </div>
            </div>

            <div className="relative z-10 space-y-2.5">
              <div className="auth-scope-well">
                <SignalWaveCanvas frequency={frequency} impulseRef={impulseRef} cipher={cipher} />
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {PRESET_FREQS.map((p) => (
                  <button
                    key={p.tag}
                    type="button"
                    tabIndex={-1}
                    aria-pressed={Math.abs(frequency - p.mhz) < 0.15}
                    onClick={() => onSelectFrequency(p.mhz)}
                    className="auth-freq-pill text-center tabular-nums"
                  >
                    {p.mhz.toFixed(1)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="auth-stage-bottom">
        <div className="max-w-md">
          <p className="font-display text-2xl font-bold tracking-tight text-ink xl:text-[1.68rem]">
            Чистый эфир. <span className="font-medium text-muted">Личная частота без почты и лишнего шума.</span>
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs font-medium text-muted">
            <span className="inline-flex items-center gap-1.5">
              <Radio size={13} className="text-accent" /> Десятки тысяч станций и HLS
            </span>
            <span className="inline-flex items-center gap-1.5">
              <WifiOff size={13} className="text-accent" /> Офлайн-кэш и эквалайзер
            </span>
          </div>
        </div>
        <div className="hidden rounded-md border border-ink/12 bg-surface/65 px-2.5 py-1 font-mono text-[10px] font-semibold tracking-[0.15em] text-muted uppercase xl:block">
          88.0 — 108.0 MHZ
        </div>
      </div>
    </aside>
  );
}

/* --------------------- Шаг сохранения кода восстановления --------------------- */

function RecoveryStep({ code, onDone }: { code: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  return (
    <div className="space-y-5">
      <div className="auth-stagger" style={{ "--stagger": 0 } as CSSProperties}>
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-accent/25 bg-accent/10 text-accent">
          <KeyRound size={22} />
        </span>
        <h1 className="mt-4 font-display text-2xl font-bold tracking-tight">Сохраните код восстановления</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Поскольку вход работает строго по логину без привязки к почте, этот код — единственный способ сбросить забытый пароль.
        </p>
      </div>

      <div
        className="auth-stagger relative overflow-hidden rounded-2xl border border-white/10 bg-[#15161b] px-4 py-5 text-center text-white shadow-inner"
        style={{ "--stagger": 1 } as CSSProperties}
      >
        <div className="mb-1 font-mono text-[10px] tracking-[0.2em] text-white/50 uppercase">RECOVERY KEY · 16 CHARS</div>
        <div className="select-all font-mono text-xl font-bold tracking-[0.14em] sm:text-2xl">{code}</div>
      </div>

      <div className="auth-stagger grid grid-cols-2 gap-2.5" style={{ "--stagger": 2 } as CSSProperties}>
        <button
          type="button"
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3 py-2.5 text-sm font-semibold transition hover:bg-surface-2"
          onClick={() =>
            navigator.clipboard.writeText(code).then(
              () => {
                setCopied(true);
                toast("Код скопирован", "ok");
                setTimeout(() => setCopied(false), 2000);
              },
              () => toast("Не удалось скопировать", "error")
            )
          }
        >
          {copied ? <Check size={16} className="text-ok" /> : <Copy size={16} />}
          {copied ? "Скопировано" : "Копировать"}
        </button>
        <button
          type="button"
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3 py-2.5 text-sm font-semibold transition hover:bg-surface-2"
          onClick={() =>
            download(
              "pocket-radio-recovery-code.txt",
              `Pocket Radio — код восстановления\n\n${code}\n\nХраните в надёжном месте.\n`,
              "text/plain"
            )
          }
        >
          <Download size={16} /> Скачать .txt
        </button>
      </div>

      <label
        className="auth-stagger flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-bg/50 p-3.5 text-sm transition hover:border-ink/25"
        style={{ "--stagger": 3 } as CSSProperties}
      >
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
        />
        <span>Я сохранил код восстановления в надёжном месте</span>
      </label>

      <button type="button" className="auth-submit-btn" disabled={!saved} onClick={onDone}>
        <span>Войти в эфир</span>
        <ArrowRight size={17} />
      </button>
    </div>
  );
}

/* --------------------- Главный экран входа и регистрации --------------------- */

export function AuthScreen() {
  const auth = useAuth();
  const { provider } = auth;
  const themePrefs = useThemePrefs();
  const isDark = effective(themePrefs).dark;

  const [view, setView] = useState<View>("login");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(true);
  const [importGuest, setImportGuest] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [known, setKnown] = useState<KnownAccount[]>([]);
  const [guestData, setGuestData] = useState(0);
  const [selectedAvatar, setSelectedAvatar] = useState<string>(STOCK_AVATARS[0].id);

  const [manualFreq, setManualFreq] = useState(102.8);
  const [cipher, setCipher] = useState(false);
  const [motionScene, setMotionScene] = useState<MotionSceneState | null>(null);
  const impulseRef = useRef(0.5);
  const universeRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const pulse = useCallback((strength = 0.42) => {
    impulseRef.current = Math.min(1.6, impulseRef.current + strength);
  }, []);

  const shakeCard = useCallback(() => {
    pulse(0.88);
    const el = cardRef.current;
    if (!el || prefersStaticMotion() || typeof el.animate !== "function") return;
    el.animate(
      [
        { transform: "translateX(0)" },
        { transform: "translateX(-7px)" },
        { transform: "translateX(6px)" },
        { transform: "translateX(-4px)" },
        { transform: "translateX(3px)" },
        { transform: "translateX(0)" },
      ],
      { duration: 340, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }
    );
  }, [pulse]);

  const activeFrequency = useMemo(
    () => deriveFrequency(login || name, manualFreq),
    [login, name, manualFreq]
  );

  const strength = useMemo(
    () => (password ? passwordStrength(password, login).score : 0),
    [password, login]
  );

  const previewCallsign = login.trim() || "новый";
  const previewTitle = name.trim() || login.trim() || "Новый слушатель";
  const previewStockAvatar = getStockAvatar(selectedAvatar);

  useEffect(() => {
    provider.listKnown().then(setKnown).catch(() => {});
    guestSummary().then((g) => setGuestData(g.stations)).catch(() => {});
  }, [provider]);

  useEffect(() => {
    const root = universeRef.current;
    if (!root || prefersStaticMotion()) return;

    let targetX = 0;
    let targetY = 0;
    let curX = 0;
    let curY = 0;
    let raf = 0;
    let running = false;

    const step = () => {
      curX += (targetX - curX) * 0.085;
      curY += (targetY - curY) * 0.085;

      root.style.setProperty("--auth-ry", `${(curX * 9.5).toFixed(2)}deg`);
      root.style.setProperty("--auth-rx", `${(-curY * 8.5).toFixed(2)}deg`);
      root.style.setProperty("--auth-px", `${(curX * 22).toFixed(1)}px`);
      root.style.setProperty("--auth-py", `${(curY * 18).toFixed(1)}px`);
      root.style.setProperty("--auth-mx", `${(50 + curX * 38).toFixed(1)}%`);
      root.style.setProperty("--auth-my", `${(50 + curY * 38).toFixed(1)}%`);
      root.style.setProperty("--auth-card-ry", `${(curX * 1.6).toFixed(2)}deg`);
      root.style.setProperty("--auth-card-rx", `${(-curY * 1.4).toFixed(2)}deg`);

      if (Math.abs(targetX - curX) > 0.0015 || Math.abs(targetY - curY) > 0.0015) {
        raf = requestAnimationFrame(step);
      } else {
        running = false;
      }
    };

    const wake = () => {
      if (!running && !prefersStaticMotion()) {
        running = true;
        raf = requestAnimationFrame(step);
      }
    };

    const onPointerMove = (e: globalThis.PointerEvent) => {
      if (e.pointerType === "touch") return;
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      targetX = (e.clientX / w - 0.5) * 2;
      targetY = (e.clientY / h - 0.5) * 2;
      wake();
    };

    const onLeave = () => {
      targetX = 0;
      targetY = 0;
      wake();
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onLeave, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  const onCardPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--card-mx", `${(e.clientX - rect.left).toFixed(0)}px`);
    el.style.setProperty("--card-my", `${(e.clientY - rect.top).toFixed(0)}px`);
  };

  const go = (v: View) => {
    pulse(0.7);
    setView(v);
    setError(null);
    setErrors({});
    setPassword("");
    setPassword2("");
  };

  const triggerInvalid = (errs: Errors) => {
    setErrors(errs);
    shakeCard();
  };

  const fail = (e: unknown) => {
    shakeCard();
    if (e instanceof AuthError) {
      setError(e.message);
    } else {
      setError("Что-то пошло не так. Попробуйте ещё раз.");
    }
  };

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || motionScene) return;
    const errs: Errors = {};
    const le = validateLogin(login);
    if (le) errs.login = le;
    if (!password) errs.password = "Введите пароль";
    if (Object.keys(errs).length) return triggerInvalid(errs);

    setErrors({});
    setBusy(true);
    setError(null);
    pulse(0.95);
    try {
      const skipAnim = prefersStaticMotion();
      const u = await auth.signIn(login, password, remember, { deferCommit: !skipAnim });
      if (skipAnim) return;
      setMotionScene({
        mode: "login",
        login: u.login,
        displayName: u.displayName,
        avatar: u.avatar,
        frequency: deriveFrequency(u.login, activeFrequency),
        onFinish: () => {
          setMotionScene(null);
          auth.commitAuthTransition();
        },
      });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const submitRegister = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || motionScene) return;
    const errs: Errors = {};
    const le = validateLogin(login);
    if (le) errs.login = le;
    const pe = validatePassword(password, login);
    if (pe) errs.password = pe;
    if (password2 !== password) errs.password2 = "Пароли не совпадают";
    if (Object.keys(errs).length) return triggerInvalid(errs);

    setErrors({});
    setBusy(true);
    setError(null);
    pulse(0.95);
    try {
      const skipAnim = prefersStaticMotion();
      const r = await auth.signUp({
        login,
        password,
        displayName: name,
        avatar: selectedAvatar,
        remember,
        importGuest: importGuest && guestData > 0,
        deferCommit: !skipAnim,
      });
      if (skipAnim) return;
      setMotionScene({
        mode: "register",
        login: r.user.login,
        displayName: r.user.displayName,
        avatar: r.user.avatar,
        frequency: deriveFrequency(r.user.login, activeFrequency),
        onFinish: () => {
          setMotionScene(null);
          auth.commitAuthTransition(r.recoveryCode);
        },
      });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || motionScene) return;
    const errs: Errors = {};
    const le = validateLogin(login);
    if (le) errs.login = le;
    if (code.replace(/[^a-z0-9]/gi, "").length < 16) errs.code = "Введите код из 16 символов";
    const pe = validatePassword(password, login);
    if (pe) errs.password = pe;
    if (password2 !== password) errs.password2 = "Пароли не совпадают";
    if (Object.keys(errs).length) return triggerInvalid(errs);

    setErrors({});
    setBusy(true);
    setError(null);
    pulse(0.95);
    try {
      await auth.resetPassword({ login, recoveryCode: code, password });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const tabs = view === "login" || view === "register";
  const deckSerial = auth.pendingRecovery
    ? "RECOVERY VAULT // 04"
    : view === "register"
      ? "ISSUE PASS // 02"
      : view === "reset"
        ? "KEY DECRYPT // 03"
        : "ACCESS DECK // 01";

  return (
    <div ref={universeRef} className="auth-universe" data-auth-mode={view}>
      <div className="auth-ambient-backdrop" aria-hidden="true">
        <div className="auth-ambient-grid" />
        <div className="auth-ambient-orb auth-ambient-orb-a" />
        <div className="auth-ambient-orb auth-ambient-orb-b" />
      </div>

      <div className={cn("auth-shell", motionScene && "auth-shell-recede")}>
        <MonolithStage
          view={view}
          frequency={activeFrequency}
          onSelectFrequency={(mhz) => {
            setManualFreq(mhz);
            pulse(0.65);
          }}
          impulseRef={impulseRef}
          cipher={cipher}
          cloudSync={provider.capabilities.cloudSync}
          passwordScore={strength}
          callsignPreview={previewCallsign.slice(0, 14)}
        />

        <div className="auth-vault-column">
          <header className="auth-vault-topbar">
            <div className="flex min-w-0 items-center gap-2.5 lg:invisible">
              <Logo size={32} />
              <span className="truncate font-display text-base font-bold tracking-tight">Pocket Radio</span>
            </div>
            <div className="ml-auto flex items-center gap-2">
              <span className="hidden rounded-full border border-ink/12 bg-surface/85 px-2.5 py-1 font-mono text-[10px] font-semibold tracking-widest text-muted uppercase shadow-xs sm:inline-block">
                {provider.id === "local" ? "LOCAL MODE" : "CLOUD SYNC"}
              </span>
              <button
                type="button"
                onClick={() => {
                  pulse(0.5);
                  setThemePrefs({ mode: isDark ? "light" : "dark" });
                }}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-ink/14 bg-surface/90 text-ink shadow-xs backdrop-blur transition hover:border-ink/35"
                aria-label={isDark ? "Включить светлую тему" : "Включить тёмную тему"}
                title={isDark ? "Светлая тема" : "Тёмная тема"}
              >
                {isDark ? <Sun size={16} /> : <Moon size={16} />}
              </button>
            </div>
          </header>

          <main className="auth-vault-center">
            <div ref={cardRef} onPointerMove={onCardPointerMove} className="auth-vault-card">
              {/* Верхняя контрастная обсидиановая OLED-шапка карточки */}
              <div className="auth-deck-cap" aria-hidden="true">
                <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] font-semibold tracking-[0.14em] uppercase">
                  <span className="inline-flex items-center gap-2 text-white/85">
                    <span className="auth-live-dot" />
                    {deckSerial}
                  </span>
                  <span className="rounded-md border border-white/12 bg-white/8 px-2 py-0.5 text-white tabular-nums">
                    FM {activeFrequency.toFixed(1)} MHz
                  </span>
                </div>

                {/* На мобильных/планшетах (< 1024px) живой осциллограф встроен прямо в OLED-шапку */}
                <div className="mt-2 h-7 w-full lg:hidden">
                  <SignalWaveCanvas frequency={activeFrequency} impulseRef={impulseRef} cipher={cipher} />
                </div>
              </div>

              <div className="auth-deck-body">
                {auth.pendingRecovery ? (
                  <RecoveryStep code={auth.pendingRecovery} onDone={auth.ackRecovery} />
                ) : view === "reset" ? (
                  <form onSubmit={submitReset} className="space-y-4" noValidate>
                    <button
                      type="button"
                      onClick={() => go("login")}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted uppercase transition hover:text-ink"
                    >
                      <ArrowLeft size={15} /> Назад ко входу
                    </button>
                    <div className="auth-stagger" style={{ "--stagger": 0 } as CSSProperties}>
                      <h1 className="font-display text-2xl font-bold tracking-tight sm:text-[1.7rem]">Восстановление доступа</h1>
                      <p className="mt-1.5 text-sm text-muted">
                        Введите логин и 16-символьный код восстановления, полученный при создании аккаунта.
                      </p>
                    </div>
                    {error && <Banner>{error}</Banner>}
                    <div className="auth-stagger space-y-3.5" style={{ "--stagger": 1 } as CSSProperties}>
                      <TextField
                        label="Логин"
                        value={login}
                        onChange={(e) => setLogin(e.target.value)}
                        onPulse={() => pulse(0.35)}
                        error={errors.login}
                        placeholder="ваш логин"
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                      />
                      <TextField
                        label="Код восстановления"
                        value={code}
                        onChange={(e) => setCode(e.target.value.toUpperCase())}
                        onPulse={() => pulse(0.4)}
                        error={errors.code}
                        placeholder="XXXX-XXXX-XXXX-XXXX"
                        className="font-mono tracking-wider"
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <PasswordField
                        label="Новый пароль"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        onPulse={() => pulse(0.35)}
                        onCipherChange={setCipher}
                        error={errors.password}
                        autoComplete="new-password"
                      />
                      <StrengthMeter password={password} login={login} />
                      <PasswordField
                        label="Повторите пароль"
                        value={password2}
                        onChange={(e) => setPassword2(e.target.value)}
                        onPulse={() => pulse(0.35)}
                        onCipherChange={setCipher}
                        error={errors.password2}
                        autoComplete="new-password"
                      />
                    </div>
                    <button type="submit" className="auth-submit-btn" disabled={busy}>
                      {busy ? <Loader2 size={17} className="animate-spin" /> : null}
                      <span>Сменить пароль и войти</span>
                      {!busy && <ArrowRight size={16} />}
                    </button>
                  </form>
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h1 className="font-display text-[1.72rem] font-bold leading-tight tracking-tight sm:text-[1.95rem]">
                          {view === "login" ? "С возвращением" : "Создайте аккаунт"}
                        </h1>
                        <p className="mt-1 text-sm leading-relaxed text-muted">
                          {view === "login"
                            ? "Откройте личную фонотеку, плейлисты и историю эфира."
                            : "Настройте личный частотный пропуск — только логин и пароль."}
                        </p>
                      </div>
                      <span
                        aria-hidden="true"
                        className="hidden shrink-0 select-none font-display text-3xl font-bold tracking-tighter text-ink/12 sm:block"
                      >
                        {view === "login" ? "01" : "02"}
                      </span>
                    </div>

                    {tabs && (
                      <div className="auth-segmented mt-4" data-active={view} role="tablist">
                        <span className="auth-segmented-thumb" aria-hidden="true" />
                        {(
                          [
                            ["login", "Вход", "01"],
                            ["register", "Регистрация", "02"],
                          ] as const
                        ).map(([v, l, num]) => (
                          <button
                            key={v}
                            type="button"
                            role="tab"
                            aria-label={l}
                            aria-selected={view === v}
                            onClick={() => go(v)}
                            className={cn(
                              "relative z-10 inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-semibold transition-colors",
                              view === v ? "text-white dark:text-bg" : "text-muted hover:text-ink"
                            )}
                          >
                            <span aria-hidden="true" className="font-mono text-[10px] opacity-60">
                              {num}
                            </span>
                            <span>{l}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* УНИКАЛЬНЫЙ РЕЖИМ РЕГИСТРАЦИИ: Живая карточка частотного пропуска + стоковые ИИ-аватары */}
                    {view === "register" && (
                      <div className="auth-pass-studio auth-stagger mt-4" style={{ "--stagger": 1 } as CSSProperties}>
                        <div className="auth-pass-studio-glow" />

                        <div className="relative z-10 flex items-center gap-3">
                          {previewStockAvatar ? (
                            <span
                              aria-hidden="true"
                              className="h-11 w-11 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-[#16171d] shadow-md"
                            >
                              <img src={previewStockAvatar.src} alt="" className="h-full w-full object-cover" draggable={false} />
                            </span>
                          ) : (
                            <span
                              aria-hidden="true"
                              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent font-display text-base font-bold text-white shadow-md"
                            >
                              {previewTitle.slice(0, 1).toUpperCase()}
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-sm font-bold text-white">{previewTitle}</span>
                              <span className="shrink-0 rounded-full border border-white/12 bg-white/8 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-white tabular-nums">
                                FM {activeFrequency.toFixed(1)} MHz
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center justify-between gap-2">
                              <span className="truncate font-mono text-[11px] text-white/60">@{previewCallsign}</span>
                              <span className="font-mono text-[9.5px] tracking-widest text-accent uppercase">FREQUENCY PASS</span>
                            </div>
                          </div>
                        </div>

                        <div className="relative z-10 mt-3 border-t border-white/10 pt-2.5">
                          <div className="mb-1.5 flex items-center justify-between gap-2">
                            <span className="font-mono text-[9.5px] tracking-[0.14em] text-white/55 uppercase">АВАТАР ПРОФИЛЯ</span>
                            <span className="font-mono text-[9.5px] text-white/70">
                              {previewStockAvatar ? previewStockAvatar.label : "Инициал"}
                            </span>
                          </div>
                          <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-6" role="radiogroup" aria-label="Аватар профиля">
                            {STOCK_AVATARS.map((av) => {
                              const active = selectedAvatar === av.id;
                              return (
                                <button
                                  key={av.id}
                                  type="button"
                                  role="radio"
                                  aria-checked={active}
                                  aria-label={`Аватар: ${av.label}`}
                                  title={av.label}
                                  onClick={() => {
                                    pulse(0.45);
                                    setSelectedAvatar(av.id);
                                  }}
                                  className={cn(
                                    "relative mx-auto h-9 w-9 overflow-hidden rounded-xl border bg-[#16171d] transition hover:scale-105",
                                    active
                                      ? "border-accent ring-2 ring-accent/55"
                                      : "border-white/12 opacity-80 hover:border-white/30 hover:opacity-100"
                                  )}
                                >
                                  <img src={av.src} alt="" className="h-full w-full object-cover" draggable={false} />
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              role="radio"
                              aria-checked={selectedAvatar === INITIALS_AVATAR_ID}
                              aria-label="Аватар: Буква"
                              title="Буква имени"
                              onClick={() => {
                                pulse(0.45);
                                setSelectedAvatar(INITIALS_AVATAR_ID);
                              }}
                              className={cn(
                                "mx-auto flex h-9 w-9 items-center justify-center rounded-xl border bg-accent font-display text-xs font-bold text-white transition hover:scale-105",
                                selectedAvatar === INITIALS_AVATAR_ID
                                  ? "border-white ring-2 ring-accent/65"
                                  : "border-white/15 opacity-80 hover:opacity-100"
                              )}
                            >
                              {previewTitle.slice(0, 1).toUpperCase()}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {view === "login" && known.length > 0 && (
                      <div className="mt-4">
                        <div className="mb-2 font-mono text-[10px] font-semibold tracking-[0.14em] text-muted uppercase">
                          Быстрый выбор профиля
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {known.map((k) => {
                            const st = getStockAvatar(k.avatar ?? defaultAvatarIdFor(k.login));
                            return (
                              <button
                                key={k.login}
                                type="button"
                                onClick={() => {
                                  pulse(0.65);
                                  setLogin(k.login);
                                  setErrors({});
                                  document.getElementById("auth-password")?.focus();
                                }}
                                className={cn(
                                  "flex max-w-full items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-xs font-semibold transition hover:border-ink/35",
                                  login === k.login ? "border-accent bg-accent/10 text-ink" : "border-line bg-bg/60 text-ink"
                                )}
                              >
                                {st ? (
                                  <span className="h-6 w-6 shrink-0 overflow-hidden rounded-full bg-[#16171d]">
                                    <img src={st.src} alt="" className="h-full w-full object-cover" draggable={false} />
                                  </span>
                                ) : (
                                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-bold text-white">
                                    {(k.displayName || k.login).slice(0, 1).toUpperCase()}
                                  </span>
                                )}
                                <span className="truncate">{k.displayName}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <form
                      onSubmit={view === "login" ? submitLogin : submitRegister}
                      className="mt-4 space-y-3.5"
                      noValidate
                    >
                      {error && <Banner>{error}</Banner>}

                      {view === "register" ? (
                        /* Модульная двухколоночная сетка для Регистрации */
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <TextField
                              label="Логин"
                              value={login}
                              onChange={(e) => setLogin(e.target.value)}
                              onPulse={() => pulse(0.32)}
                              error={errors.login}
                              hint="от 3 символов"
                              placeholder="ваш логин"
                              autoComplete="username"
                              autoCapitalize="none"
                              autoCorrect="off"
                              spellCheck={false}
                              autoFocus
                            />
                            <TextField
                              label="Как вас называть"
                              value={name}
                              onChange={(e) => setName(e.target.value)}
                              onPulse={() => pulse(0.28)}
                              hint="Отображается в эфире"
                              placeholder="Псевдоним"
                              maxLength={40}
                              autoComplete="nickname"
                            />
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <PasswordField
                              id="auth-password"
                              label="Пароль"
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              onPulse={() => pulse(0.38)}
                              onCipherChange={setCipher}
                              error={errors.password}
                              placeholder="Мин. 8 символов"
                              autoComplete="new-password"
                            />
                            <PasswordField
                              label="Повторите пароль"
                              value={password2}
                              onChange={(e) => setPassword2(e.target.value)}
                              onPulse={() => pulse(0.35)}
                              onCipherChange={setCipher}
                              error={errors.password2}
                              placeholder="Ещё раз"
                              autoComplete="new-password"
                            />
                          </div>

                          <StrengthMeter password={password} login={login} />
                        </div>
                      ) : (
                        <div className="space-y-3.5">
                          <TextField
                            label="Логин"
                            value={login}
                            onChange={(e) => setLogin(e.target.value)}
                            onPulse={() => pulse(0.32)}
                            error={errors.login}
                            placeholder="ваш логин"
                            autoComplete="username"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            autoFocus
                          />

                          <PasswordField
                            id="auth-password"
                            label="Пароль"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            onPulse={() => pulse(0.38)}
                            onCipherChange={setCipher}
                            error={errors.password}
                            placeholder="••••••••"
                            autoComplete="current-password"
                          />
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
                        <div className="flex items-center gap-2.5">
                          <Toggle
                            checked={remember}
                            onChange={(v) => {
                              pulse(0.3);
                              setRemember(v);
                            }}
                            label="Запомнить меня"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              pulse(0.3);
                              setRemember((prev) => !prev);
                            }}
                            className="text-sm text-muted transition select-none hover:text-ink"
                          >
                            Запомнить меня
                          </button>
                        </div>
                        {view === "login" && (
                          <button
                            type="button"
                            onClick={() => go("reset")}
                            className="text-sm font-semibold text-ink/85 underline-offset-4 transition hover:text-accent hover:underline"
                          >
                            Забыли пароль?
                          </button>
                        )}
                      </div>

                      {view === "register" && guestData > 0 && (
                        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-accent/25 bg-accent/6 p-3 text-sm transition hover:border-accent/45">
                          <input
                            type="checkbox"
                            checked={importGuest}
                            onChange={(e) => setImportGuest(e.target.checked)}
                            className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                              <Sparkles size={14} className="text-accent" /> Перенести мои гостевые данные
                            </span>
                            <span className="mt-0.5 block text-xs text-muted">
                              Станций: {guestData}, включая избранное и накопленную статистику.
                            </span>
                          </span>
                        </label>
                      )}

                      <div className="pt-0.5">
                        <button type="submit" className="auth-submit-btn" disabled={busy}>
                          {busy ? <Loader2 size={17} className="animate-spin" /> : null}
                          <span>{view === "login" ? "Войти" : "Создать аккаунт"}</span>
                          {!busy && <ArrowRight size={17} />}
                        </button>
                      </div>
                    </form>

                    <div className="mt-4 border-t border-ink/10 pt-3.5 text-center">
                      <button
                        type="button"
                        onClick={auth.continueAsGuest}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-ink/14 bg-bg/60 px-4 py-2.5 text-sm font-semibold text-ink transition hover:border-ink/30 hover:bg-surface-2"
                      >
                        <span>{auth.guest ? "Вернуться в гостевой режим" : "Продолжить без аккаунта"}</span>
                      </button>
                      <p className="mt-2 text-[11px] leading-relaxed text-muted">
                        {provider.id === "local"
                          ? "Профиль защищён хешем пароля в браузере. Прежние логины с символом @ также работают."
                          : "Только логин и пароль без писем. Старые аккаунты входят по прежнему адресу как по логину."}
                      </p>
                    </div>
                  </>
                )}
              </div>
            </div>
          </main>

          <footer className="mx-auto flex w-full max-w-[30rem] items-center justify-between font-mono text-[10px] font-medium tracking-[0.15em] text-muted/80 uppercase">
            <span>POCKET RADIO</span>
            <span>DIRECT LOGIN · NO EMAIL</span>
          </footer>
        </div>
      </div>

      {motionScene && <AuthMotionPortal scene={motionScene} />}
      <Toasts />
    </div>
  );
}

export function Splash() {
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-bg text-ink">
      <div className="relative flex flex-col items-center gap-4">
        <div className="relative flex h-16 w-16 items-center justify-center">
          <span className="auth-pulse-wave absolute inset-0 rounded-2xl border border-accent/40" />
          <Logo size={48} className="relative z-10" />
        </div>
        <div className="text-center">
          <div className="font-display text-lg font-bold tracking-tight">Pocket Radio</div>
          <div className="mt-0.5 font-mono text-[10px] tracking-[0.2em] text-muted uppercase">TUNING SIGNAL…</div>
        </div>
      </div>
    </div>
  );
}
