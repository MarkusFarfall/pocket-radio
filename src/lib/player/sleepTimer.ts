export interface SleepTimerHooks {
  onSleepAt: (at: number | null) => void;
  onGainChange: () => void;
  onExpire: () => void;
}

/**
 * Таймер сна с единым setTimeout до окна затухания (20 с)
 * и плавным линейным fade-out только на последних 20 секундах.
 */
export class SleepTimer {
  static readonly FADE_MS = 20_000;

  private _gain = 1;
  private timer: number | null = null;

  get gain(): number {
    return this._gain;
  }

  clear(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this._gain = 1;
  }

  set(minutes: number | null, hooks: SleepTimerHooks): void {
    this.clear();
    this._gain = 1;
    hooks.onGainChange();
    if (!minutes) {
      hooks.onSleepAt(null);
      return;
    }
    const at = Date.now() + minutes * 60_000;
    hooks.onSleepAt(at);
    const finish = () => {
      this.clear();
      this._gain = 1;
      hooks.onExpire();
    };
    this.timer = window.setTimeout(() => {
      this.timer = null;
      const left = at - Date.now();
      if (left <= 0) {
        finish();
        return;
      }
      this.timer = window.setInterval(() => {
        const rest = at - Date.now();
        if (rest <= 0) {
          finish();
        } else if (rest < SleepTimer.FADE_MS) {
          this._gain = rest / SleepTimer.FADE_MS;
          hooks.onGainChange();
        }
      }, 500);
    }, Math.max(0, at - Date.now() - SleepTimer.FADE_MS));
  }
}
