import * as THREE from 'three';
import { TARGET_MODES, type GameSettings } from '../config';
import { Target, type TargetRayHit } from './target';

export class TargetSpawner {
  private targets: Target[] = [];
  private nextId = 1;
  private signature = '';

  constructor(private readonly scene: THREE.Scene) {}

  sync(settings: GameSettings): void {
    const signature = TARGET_MODES.map((mode) => `${settings.groups[mode].enabled ? 1 : 0}:${settings.groups[mode].count}`).join('|');
    if (signature === this.signature) {
      for (const target of this.targets) target.setArmor(settings.targetArmor);
      return;
    }
    this.signature = signature;
    for (const target of this.targets) target.dispose(this.scene);
    this.targets = [];
    for (const mode of TARGET_MODES) {
      const group = settings.groups[mode];
      if (!group.enabled) continue;
      for (let i = 0; i < group.count; i++) {
        const target = new Target(this.scene, this.nextId++, mode, i);
        target.setArmor(settings.targetArmor);
        this.targets.push(target);
      }
    }
  }

  setTime(time: number, settings: GameSettings, renderOnly = false, camPos?: THREE.Vector3, camDir?: THREE.Vector3): void {
    for (const target of this.targets) target.setTime(time, settings, renderOnly, camPos, camDir);
  }

  /**
   * Phase N1 static hitbox query across all alive visible targets.
   * Returns the nearest hit { target, zone, part, distance, point } or null.
   */
  intersectRay(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): TargetRayHit | null {
    let best: TargetRayHit | null = null;
    let bestDist = maxDist;
    for (let i = 0; i < this.targets.length; i++) {
      const target = this.targets[i];
      if (!target.alive || !target.group.visible) continue;
      const hit = target.intersectRay(origin, dir, bestDist);
      if (hit && hit.distance < bestDist) {
        bestDist = hit.distance;
        best = hit;
      }
    }
    return best;
  }

  /** Retained for legacy callers expecting hitbox meshes (proxy meshes). */
  getHitboxMeshes(): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    for (const target of this.targets) {
      if (target.alive && target.group.visible) {
        for (const hitbox of target.hitboxes) meshes.push(hitbox.mesh);
      }
    }
    return meshes;
  }

  getTargetCount(): number {
    return this.targets.length;
  }

  reset(): void {
    for (const target of this.targets) target.group.visible = false;
  }
}
