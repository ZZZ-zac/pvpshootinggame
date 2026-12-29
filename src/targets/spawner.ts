import * as THREE from 'three';
import { TARGET_MODES, type GameSettings } from '../config';
import { Target } from './target';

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

  getHitboxMeshes(): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    for (const target of this.targets) {
      if (target.alive && target.group.visible) {
        for (const hitbox of target.hitboxes) meshes.push(hitbox.mesh);
      }
    }
    return meshes;
  }

  reset(): void {
    for (const target of this.targets) target.group.visible = false;
  }
}
