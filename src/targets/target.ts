import * as THREE from 'three';
import { type GameSettings, type TargetMode } from '../config';
import { globalMovement, spotCount, targetPose } from './behaviors';
import { createTargetModel, type TargetHitbox } from './model';

const REACTION_TRACKED_MODES = new Set<TargetMode>(['reaction', 'flick', 'peek', 'gap']);

export class Target {
  readonly group: THREE.Group;
  readonly hitboxes: TargetHitbox[];
  readonly helmet: THREE.Mesh;
  readonly id: number;
  readonly mode: TargetMode;
  readonly index: number;
  private health = 100;
  private deathAt = Number.NEGATIVE_INFINITY;
  private dead = false;
  private visibleSince?: number;
  private simulationExposed = false;
  private spotIndex: number;
  private respawnDelay = 900;
  private readonly deathPosition = new THREE.Vector3();

  constructor(scene: THREE.Scene, id: number, mode: TargetMode, index: number) {
    const model = createTargetModel(mode);
    this.group = model.group;
    this.hitboxes = model.hitboxes;
    this.helmet = model.helmet;
    this.id = id;
    this.mode = mode;
    this.index = index;
    this.spotIndex = index % spotCount(mode);
    for (const hitbox of this.hitboxes) hitbox.mesh.userData.target = this;
    scene.add(this.group);
  }

  get alive(): boolean {
    return !this.dead;
  }

  get hp(): number {
    return this.health;
  }

  setArmor(enabled: boolean): void {
    this.helmet.visible = enabled;
  }

  setTime(time: number, settings: GameSettings, renderOnly = false): void {
    this.helmet.visible = settings.targetArmor;
    const group = globalMovement(settings, this.mode);
    let justRespawned = false;
    if (this.dead) {
      const elapsed = time - this.deathAt;
      if (!renderOnly && elapsed >= this.respawnDelay) {
        this.respawn();
        justRespawned = true;
      } else {
        this.group.position.copy(this.deathPosition);
        this.group.position.y -= Math.min(18, elapsed * 0.035);
        this.group.rotation.z = Math.min(Math.PI / 2, (elapsed / 600) * (Math.PI / 2));
        this.group.visible = elapsed < this.respawnDelay;
        this.group.updateMatrixWorld(true);
        return;
      }
    }
    const pose = targetPose(this.mode, this.index, time, group, this.spotIndex, settings.peekStyle);
    this.group.position.set(pose.x, pose.y, pose.z);
    this.group.rotation.z = 0;
    if (REACTION_TRACKED_MODES.has(this.mode)) {
      if (!renderOnly) {
        if (pose.exposed && (!this.simulationExposed || justRespawned)) this.visibleSince = time;
        if (!pose.exposed) this.visibleSince = undefined;
        this.simulationExposed = pose.exposed;
      }
      this.group.visible = pose.visible;
    } else {
      this.group.visible = true;
    }
    this.group.updateMatrixWorld(true);
  }

  applyDamage(rawDamage: number, time: number): { damage: number; killed: boolean; hp: number; reactionMs?: number } {
    if (this.dead) return { damage: 0, killed: false, hp: 0 };
    const damage = Math.max(0, Math.round(rawDamage));
    const reactionMs =
      REACTION_TRACKED_MODES.has(this.mode) && this.visibleSince !== undefined
        ? Math.max(0, time - this.visibleSince)
        : undefined;
    this.health = Math.max(0, this.health - damage);
    const killed = this.health <= 0;
    if (killed) {
      this.dead = true;
      this.deathAt = time;
      this.deathPosition.copy(this.group.position);
      this.respawnDelay = 700 + Math.random() * 500;
      this.visibleSince = undefined;
      this.simulationExposed = false;
      for (const hitbox of this.hitboxes) hitbox.mesh.userData.disabled = true;
    }
    return { damage, killed, hp: this.health, reactionMs };
  }

  private respawn(): void {
    this.dead = false;
    this.health = 100;
    this.group.rotation.z = 0;
    const count = spotCount(this.mode);
    if (count > 1) {
      let next = Math.floor(Math.random() * count);
      if (next === this.spotIndex) next = (next + 1) % count;
      this.spotIndex = next;
    }
    for (const hitbox of this.hitboxes) hitbox.mesh.userData.disabled = false;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
  }
}
