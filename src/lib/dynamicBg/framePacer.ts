/** Дедлайн сохраняет дробный остаток периода на экранах 90/120/144 Гц.
 * После пропуска нескольких кадров рисуем только актуальный кадр. */
export class FramePacer {
  private due = 0;
  private fps = 0;

  ready(now: number, fps: number): boolean {
    const period = 1000 / fps;
    if (this.fps !== fps || now - this.due >= period) {
      this.fps = fps;
      this.due = now;
    }
    if (now < this.due - 1.5) return false;
    this.due += period;
    return true;
  }
}
