/**
 * Набираем дополнительный запас только после опустошения MediaSource.
 * Первый запуск и ручная перемотка не ждут, скорость музыки не меняется.
 */
export class LiveBuffer {
  private lastStall = -Infinity;
  private severity = 0;

  private level(now: number) {
    // За каждую минуту без остановок снижаем защиту на одну ступень.
    return Math.max(0, this.severity - Math.floor((now - this.lastStall) / 60_000));
  }

  underrun(now: number) {
    if (now - this.lastStall < 5000) return 0;
    this.severity = Math.min(3, this.level(now) + 1);
    this.lastStall = now;
    return [0, 750, 1500, 3000][this.severity];
  }

  /** Сколько секунд оставлять при автоматическом возврате к краю после сна. */
  reserve(now: number) {
    return [2.5, 3.5, 5, 8][this.level(now)];
  }
}
