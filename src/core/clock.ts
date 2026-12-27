export const nowMs = (): number => performance.now();
export const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const degreesToRadians = (degrees: number): number => degrees * Math.PI / 180;

export class FixedClock {
  private previous = nowMs();
  private accumulator = 0;
  private tickDuration: number;

  constructor(tickRate: number) {
    this.tickDuration = 1000 / tickRate;
  }

  reset(): void {
    this.previous = nowMs();
    this.accumulator = 0;
  }

  setTickRate(tickRate: number): void {
    this.tickDuration = 1000 / tickRate;
    this.accumulator = 0;
    this.previous = nowMs();
  }

  advance(callback: (tickStart: number, tickEnd: number) => void): { alpha: number; time: number; tick: number } {
    const time = nowMs();
    this.accumulator += Math.min(time - this.previous, 250);
    this.previous = time;
    let tick = this.previous - this.accumulator;
    let count = 0;
    const maxCatchup = Math.max(12, Math.ceil(64 / this.tickDuration));
    while (this.accumulator + 0.0001 >= this.tickDuration && count < maxCatchup) {
      const end = tick + this.tickDuration;
      callback(tick, end);
      tick = end;
      this.accumulator -= this.tickDuration;
      count++;
    }
    return { alpha: clamp(this.accumulator / this.tickDuration, 0, 1), time, tick };
  }
}
