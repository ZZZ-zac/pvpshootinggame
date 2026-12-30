import * as THREE from 'three';
import { type GameSettings, type HitboxName, type TargetMode } from '../config';
import {
  queryHitbox,
  resolveStaticHitbox,
  ZONE_TO_HITBOX_NAME,
  type HitboxZone,
} from '../hitboxes/characterHitboxSpec';
import { globalMovement, spotCount, targetPose } from './behaviors';
import { createTargetModel, type TargetAnimRig, type TargetHitbox } from './model';

const REACTION_TRACKED_MODES = new Set<TargetMode>(['reaction', 'flick', 'peek', 'gap']);
const HIT_FLASH_MAT = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  emissive: 0xffffff,
  emissiveIntensity: 0.85,
  roughness: 0.5,
});

export interface TargetRayHit {
  target: Target;
  zone: HitboxZone;
  part: HitboxName;
  distance: number;
  point: THREE.Vector3;
}

export class Target {
  readonly group: THREE.Group;
  readonly proxyMeshes: THREE.Mesh[];
  readonly baseMaterial: THREE.MeshStandardMaterial;
  readonly hitboxes: TargetHitbox[];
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
  private hitFlashUntil = 0;
  private isFlashing = false;

  constructor(scene: THREE.Scene, id: number, mode: TargetMode, index: number) {
    const model = createTargetModel(mode);
    this.group = model.group;
    this.proxyMeshes = model.proxyMeshes;
    this.baseMaterial = model.baseMaterial;
    this.hitboxes = model.hitboxes;
    this.anim = model.anim;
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

  setArmor(_enabled: boolean): void {
    // Simplified proxy target has no separate helmet mesh
  }

  /**
   * Phase N1 static hitbox ray query via N0 CHARACTER_HITBOX_SPEC.
   * Rest offset * ASTERIA_SCALE + target worldPos.
   */
  intersectRay(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): TargetRayHit | null {
    if (this.dead || !this.group.visible) return null;
    const hit = queryHitbox(origin, dir, maxDist, (zone, out) => {
      resolveStaticHitbox(zone, this.group.position, out);
    });
    if (!hit) return null;
    const part = ZONE_TO_HITBOX_NAME[hit.zone.name];
    const point = origin.clone().addScaledVector(dir, hit.distance);
    return { target: this, zone: hit.zone, part, distance: hit.distance, point };
  }

  setTime(
    time: number,
    settings: GameSettings,
    renderOnly = false,
    _camPos?: THREE.Vector3,
    _camDir?: THREE.Vector3,
  ): void {
    const group = globalMovement(settings, this.mode);
    let justRespawned = false;
    if (this.dead) {
      const elapsed = time - this.deathAt;
      if (!renderOnly && elapsed >= this.respawnDelay) {
        this.respawn();
        justRespawned = true;
      } else {
        const fallT = Math.min(1, elapsed / 520);
        const fallEase = 1 - Math.pow(1 - fallT, 3);
        this.group.position.copy(this.deathPosition);
        this.group.position.y -= Math.min(18, fallEase * 18);
        this.group.rotation.z = fallEase * (Math.PI / 2);
        this.group.visible = elapsed < this.respawnDelay;
        this.group.updateMatrixWorld(true);
        return;
      }
    }

    const pose = targetPose(this.mode, this.index, time, group, this.spotIndex, settings.peekStyle);
    this.group.position.set(pose.x, pose.y, pose.z);
    this.group.rotation.z = 0;

    if (this.isFlashing && time >= this.hitFlashUntil) {
      this.restoreFlash();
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

    if (!renderOnly && this.group.visible) {
      this.group.updateMatrix();
      this.group.matrixWorld.copy(this.group.matrix);
    }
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
      this.restoreFlash();
    } else {
      this.hitFlashUntil = time + 85;
      this.setFlash(true);
    }
    return { damage, killed, hp: this.health, reactionMs };
  }

  private setFlash(on: boolean): void {
    this.isFlashing = on;
    const mat = on ? HIT_FLASH_MAT : this.baseMaterial;
    for (let i = 0; i < this.proxyMeshes.length; i++) {
      this.proxyMeshes[i].material = mat;
    }
  }

  private restoreFlash(): void {
    if (this.isFlashing) this.setFlash(false);
  }

  private respawn(): void {
    this.restoreFlash();
    this.dead = false;
    this.health = 100;
    this.group.rotation.z = 0;
    this.group.rotation.y = 0;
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
