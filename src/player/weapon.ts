import { CS2, type WeaponDefinition } from '../config';

export type WeaponPhase = 'READY' | 'BOLT' | 'RELOAD' | 'DEPLOY' | 'EMPTY';

export class Weapon {
  ammo: number;
  reserve: number;
  zoomLevel = 0;
  private cycleRemaining = 0;
  private activeCycleTime = 0;
  private singlePenaltyApplied = false;
  private reloadRemaining = 0;
  private deployRemaining = 0;
  private scopeBeforeCycle = 0;
  infiniteAmmo = true;

  constructor(public readonly def: WeaponDefinition) {
    this.ammo = def.magazine;
    this.reserve = def.reserve;
    this.activeCycleTime = def.cycleTime;
  }

  get phase(): WeaponPhase {
    if (this.deployRemaining > 0) return 'DEPLOY';
    if (this.reloadRemaining > 0) return 'RELOAD';
    if (this.def.bolt && this.cycleRemaining > 0) return 'BOLT';
    if (this.ammo === 0) return 'EMPTY';
    return 'READY';
  }

  get visualScoped(): boolean {
    if (!this.def.scoped || this.zoomLevel === 0 || this.ammo <= 0 || this.reloadRemaining > 0 || this.deployRemaining > 0) return false;
    if (this.cycleRemaining <= 0) return true;
    const elapsed = this.def.cycleTime - this.cycleRemaining;
    return elapsed < 0.12 || elapsed > 1.12;
  }

  get isScoped(): boolean {
    return this.def.scoped && this.zoomLevel > 0 && this.ammo > 0 && this.reloadRemaining <= 0 && this.deployRemaining <= 0;
  }

  get currentMaxSpeed(): number {
    if (this.isScoped && this.def.scopedMaxSpeed !== undefined) return this.def.scopedMaxSpeed;
    return this.def.maxSpeed;
  }

  get zoomFov(): number {
    const fovs = CS2.scopedHorizontalFov;
    return fovs[Math.min(Math.max(this.zoomLevel, 1), fovs.length) - 1];
  }

  get scopeAmount(): number {
    return this.visualScoped ? 1 : 0;
  }

  get canFire(): boolean {
    return this.deployRemaining <= 0 && this.cycleRemaining <= 0 && this.reloadRemaining <= 0 && this.ammo > 0;
  }

  get progress(): number {
    if (this.deployRemaining > 0) return 1 - this.deployRemaining / this.def.deployTime;
    return this.cycleRemaining > 0 ? 1 - this.cycleRemaining / this.activeCycleTime : 1;
  }

  get fireKick(): number {
    return this.cycleRemaining > 0 ? this.cycleRemaining / this.activeCycleTime : 0;
  }

  get deployProgress(): number {
    return this.deployRemaining > 0 ? this.deployRemaining / this.def.deployTime : 0;
  }

  get reloadProgress(): number {
    return this.reloadRemaining > 0 ? 1 - this.reloadRemaining / this.def.reloadTime : 0;
  }

  draw(): void {
    this.zoomLevel = 0;
    this.scopeBeforeCycle = 0;
    this.reloadRemaining = 0;
    this.cycleRemaining = 0;
    this.activeCycleTime = this.def.cycleTime;
    this.singlePenaltyApplied = false;
    this.deployRemaining = this.def.deployTime;
  }

  toggleScope(): boolean {
    if (!this.def.scoped || this.ammo <= 0 || this.deployRemaining > 0 || this.cycleRemaining > 0 || this.reloadRemaining > 0) return false;
    this.zoomLevel = (this.zoomLevel + 1) % (CS2.scopedHorizontalFov.length + 1);
    return true;
  }

  reload(): boolean {
    if (this.deployRemaining > 0 || this.reloadRemaining > 0 || this.cycleRemaining > 0 || this.ammo >= this.def.magazine) return false;
    if (!this.infiniteAmmo && this.reserve <= 0) return false;
    this.reloadRemaining = this.def.reloadTime;
    this.zoomLevel = 0;
    return true;
  }

  fire(): boolean {
    if (!this.canFire) return false;
    if (!this.def.melee) this.ammo--;
    this.cycleRemaining = this.def.cycleTime;
    this.activeCycleTime = this.def.cycleTime;
    this.singlePenaltyApplied = false;
    if (this.ammo === 0) {
      this.zoomLevel = 0;
      this.scopeBeforeCycle = 0;
    } else if (this.def.bolt) {
      this.scopeBeforeCycle = this.zoomLevel;
    }
    return true;
  }

  markSingleShot(): void {
    if (!this.def.auto || !this.def.singleCycleTime || this.cycleRemaining <= 0 || this.singlePenaltyApplied) return;
    const extra = this.def.singleCycleTime - this.def.cycleTime;
    if (extra > 0) {
      this.cycleRemaining += extra;
      this.activeCycleTime = this.def.singleCycleTime;
    }
    this.singlePenaltyApplied = true;
  }

  update(dt: number): void {
    if (this.deployRemaining > 0) {
      this.deployRemaining = Math.max(0, this.deployRemaining - dt);
    }
    if (this.cycleRemaining > 0) {
      this.cycleRemaining = Math.max(0, this.cycleRemaining - dt);
      if (this.cycleRemaining === 0 && this.def.bolt && this.scopeBeforeCycle === 0) this.zoomLevel = 0;
    }
    if (this.reloadRemaining > 0) {
      this.reloadRemaining = Math.max(0, this.reloadRemaining - dt);
      if (this.reloadRemaining === 0) {
        const needed = this.def.magazine - this.ammo;
        if (this.infiniteAmmo) this.ammo = this.def.magazine;
        else {
          const loaded = Math.min(needed, this.reserve);
          this.ammo += loaded;
          this.reserve -= loaded;
        }
      }
    }
  }
}
