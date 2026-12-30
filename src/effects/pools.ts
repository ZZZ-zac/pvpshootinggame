export interface PoolEntryStats {
  used: number;
  peak: number;
  size: number;
}

export interface EffectPoolStats {
  tracers: PoolEntryStats;
  muzzle: PoolEntryStats;
  decals: PoolEntryStats;
  shells: PoolEntryStats;
  damage: PoolEntryStats;
  dust: PoolEntryStats;
}

export const POOL_SIZES = {
  tracers: 64,
  muzzle: 32,
  decals: 128,
  shells: 32,
  damage: 32,
  dust: 64,
} as const;

export class FixedObjectPool<T> {
  readonly size: number;
  readonly items: T[];
  private readonly inUse: Uint8Array;
  private cursor = 0;
  used = 0;
  peak = 0;

  constructor(size: number, factory: (index: number) => T) {
    this.size = size;
    this.items = new Array<T>(size);
    this.inUse = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      this.items[i] = factory(i);
    }
  }

  acquire(): { item: T; index: number } | null {
    for (let n = 0; n < this.size; n++) {
      const idx = (this.cursor + n) % this.size;
      if (this.inUse[idx] === 0) {
        this.inUse[idx] = 1;
        this.cursor = (idx + 1) % this.size;
        this.used++;
        if (this.used > this.peak) this.peak = this.used;
        return { item: this.items[idx], index: idx };
      }
    }
    return null;
  }

  release(index: number): void {
    if (index < 0 || index >= this.size || this.inUse[index] === 0) return;
    this.inUse[index] = 0;
    this.used--;
  }

  getStats(): PoolEntryStats {
    return { used: this.used, peak: this.peak, size: this.size };
  }
}

export interface EffectPoolRegistry {
  tracers: PoolEntryStats;
  muzzle: PoolEntryStats;
  decals: PoolEntryStats;
  shells: PoolEntryStats;
  damage: PoolEntryStats;
  dust: PoolEntryStats;
}
