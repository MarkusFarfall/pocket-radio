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

/** Окна замера длятся около секунды. Не меняем режим из-за одного тяжёлого кадра. */
export class AutoFrameRate {
  target: 30 | 60 = 60;
  private streak = 0;

  observe(measured: number) {
    if (this.target === 60) {
      this.streak = measured < 50 ? this.streak + 1 : 0;
      if (this.streak < 2) return;
      this.target = 30;
    } else {
      // Пробуем 60 снова только после длительной стабильной работы.
      this.streak = measured >= 29 ? this.streak + 1 : 0;
      if (this.streak < 35) return;
      this.target = 60;
    }
    this.streak = 0;
  }
}
