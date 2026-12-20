import { RETRY_BACKOFF_MS } from "../net/backoff";

const RECOVERY_MS = 35_000;
const ATTEMPT_MS = 10_000;

/** Один таймер для активного эфира: либо ждём повтора, либо ответа источника. */
export class LiveRecovery {
  private timer: number | null = null;
  private pending: (() => void) | null = null;
  private deadline = 0;
  private attempts = 0;
  private lastExpedite = -Infinity;

  get waiting() { return this.pending !== null; }
  get active() { return this.timer !== null; }
  get count() { return this.attempts; }

  cancel() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.pending = null;
  }

  reset() {
    this.cancel();
    this.attempts = 0;
    this.deadline = 0;
    this.lastExpedite = -Infinity;
  }

  /** Только первый запуск получает собственный дедлайн. Повторы его не продлевают. */
  watch(recovering: boolean, initialMs: number, timeout: () => void) {
    this.cancel();
    const now = Date.now();
    if (!this.deadline) this.deadline = now + (recovering ? RECOVERY_MS : initialMs);
    const remaining = this.deadline - now;
    this.timer = window.setTimeout(() => {
      this.cancel();
      timeout();
    }, recovering ? Math.min(remaining, ATTEMPT_MS) : remaining);
  }

  schedule(recovering: boolean, initialLimit: number, fast: boolean, retry: () => void, expired: () => void) {
    if (this.waiting) return true;
    const now = Date.now();
    if (!this.deadline) this.deadline = now + RECOVERY_MS;
    if (now >= this.deadline || this.attempts >= (recovering ? RETRY_BACKOFF_MS.length : initialLimit)) return false;
    this.cancel();
    const index = this.attempts++;
    const wait = recovering ? (fast && index === 0 ? 400 : RETRY_BACKOFF_MS[index]) : 1200 * (index + 1);
    const run = () => {
      this.cancel();
      // Вкладка могла проспать весь срок ожидания.
      if (Date.now() >= this.deadline) expired();
      else retry();
    };
    this.pending = run;
    this.timer = window.setTimeout(run, Math.min(wait, this.deadline - now));
    return true;
  }

  /** Смена сети ускоряет уже назначенную попытку без обнуления лимитов. */
  expedite() {
    if (!this.pending || Date.now() - this.lastExpedite < 3000) return;
    this.lastExpedite = Date.now();
    this.pending();
  }
}
