import * as THREE from 'three';
import { type GameSettings, type TargetMode } from '../config';
import { globalMovement, spotCount, targetPose } from './behaviors';
import { createTargetModel, type TargetAnimRig, type TargetHitbox } from './model';

const REACTION_TRACKED_MODES = new Set<TargetMode>(['reaction', 'flick', 'peek', 'gap']);

export class Target {
  readonly group: THREE.Group;
  readonly hitboxes: TargetHitbox[];
  readonly helmet: THREE.Mesh;
  readonly anim: TargetAnimRig;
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
  private lastX = 0;
  private lastZ = 0;
  private lastAnimTime?: number;
  private movePhase = 0;
  private smoothSpeed = 0;

  constructor(scene: THREE.Scene, id: number, mode: TargetMode, index: number) {
    const model = createTargetModel(mode);
    this.group = model.group;
    this.hitboxes = model.hitboxes;
    this.helmet = model.helmet;
    this.anim = model.anim;
    this.id = id;
    this.mode = mode;
    this.index = index;
    this.spotIndex = index % spotCount(mode);
    this.movePhase = index * 1.37;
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

    // Body moving animation (leg stride, arm swing, torso bob & subtle strafe lean)
    if (this.lastAnimTime === undefined) {
      this.lastX = pose.x;
      this.lastZ = pose.z;
      this.lastAnimTime = time;
    } else {
      const dt = Math.min(0.1, Math.max(0, (time - this.lastAnimTime) / 1000));
      if (dt > 0.0005) {
        const dx = pose.x - this.lastX;
        const dz = pose.z - this.lastZ;
        const dist = Math.hypot(dx, dz);
        const instSpeed = dist < 120 ? dist / dt : 0; // ignore teleports
        this.smoothSpeed += (instSpeed - this.smoothSpeed) * Math.min(1, dt * 10);
        const moveFactor = Math.min(1, this.smoothSpeed / 120);
        if (moveFactor > 0.03) {
          this.movePhase += (4.5 + moveFactor * 7.0) * dt;
        }
        const stride = Math.sin(this.movePhase);
        const swing = moveFactor * 0.58;
        this.anim.legLeft.rotation.x = stride * swing;
        this.anim.legRight.rotation.x = -stride * swing;
        this.anim.armLeft.rotation.x = -stride * swing * 0.65;
        this.anim.armRight.rotation.x = stride * swing * 0.65;
        const idleBreath = Math.sin(time * 0.0028 + this.index) * 0.55;
        this.anim.torso.position.y = Math.abs(stride) * 2.1 * moveFactor + idleBreath * (1 - moveFactor);
        const strafeLean = Math.max(-0.08, Math.min(0.08, -(dx / Math.max(0.01, dt)) * 0.00045));
        this.anim.torso.rotation.z = strafeLean;

        this.lastX = pose.x;
        this.lastZ = pose.z;
        this.lastAnimTime = time;
      }
    }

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
