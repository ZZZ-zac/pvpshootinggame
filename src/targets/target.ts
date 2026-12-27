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
  private lastY = 0;
  private lastZ = 0;
  private lastAnimTime?: number;
  private movePhase = 0;
  private smoothSpeed = 0;
  private smoothVx = 0;
  private smoothVz = 0;
  private smoothVy = 0;
  private wasAirborne = false;
  private landDip = 0;
  private hitFlinch = 0;
  private hitFlashUntil = 0;
  private flashSavedMats: { mat: THREE.MeshStandardMaterial; emissive: number; intensity: number }[] = [];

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

    // Articulated body movement animation (stride, strafe side-step, torso twist/lean, jump tuck & landing dip)
    if (this.lastAnimTime === undefined) {
      this.lastX = pose.x;
      this.lastY = pose.y;
      this.lastZ = pose.z;
      this.lastAnimTime = time;
    } else {
      const dt = Math.min(0.1, Math.max(0, (time - this.lastAnimTime) / 1000));
      if (dt > 0.0005) {
        const dx = pose.x - this.lastX;
        const dy = pose.y - this.lastY;
        const dz = pose.z - this.lastZ;
        const dist = Math.hypot(dx, dz);
        const instVx = dist < 120 ? dx / dt : 0;
        const instVz = dist < 120 ? dz / dt : 0;
        const instVy = Math.abs(dy) < 120 ? dy / dt : 0;
        const instSpeed = Math.hypot(instVx, instVz);
        const smooth = Math.min(1, dt * 11);
        this.smoothVx += (instVx - this.smoothVx) * smooth;
        this.smoothVz += (instVz - this.smoothVz) * smooth;
        this.smoothVy += (instVy - this.smoothVy) * Math.min(1, dt * 14);
        this.smoothSpeed += (instSpeed - this.smoothSpeed) * smooth;

        const airborne = Math.abs(this.smoothVy) > 55;
        if (this.wasAirborne && !airborne) {
          this.landDip = Math.min(1, Math.max(this.landDip, 0.85));
        }
        this.wasAirborne = airborne;
        this.landDip = Math.max(0, this.landDip - dt * 3.8);

        const moveFactor = Math.min(1, this.smoothSpeed / 120);
        const fwdFactor = Math.max(-1, Math.min(1, -this.smoothVz / 120));
        const strafeFactor = Math.max(-1, Math.min(1, this.smoothVx / 120));
        if (moveFactor > 0.03 && !airborne) {
          this.movePhase += (4.8 + moveFactor * 7.8) * dt;
        }
        const stride = Math.sin(this.movePhase);
        const swing = moveFactor * 0.6;
        const airBlend = airborne ? 1 : 0;

        // Legs: forward/back stride blended with outward strafe flare and mid-air tuck
        const legStrafe = stride * Math.abs(strafeFactor) * 0.2;
        const targetLegLX = airborne ? -0.38 : stride * swing * (0.45 + 0.55 * Math.abs(fwdFactor));
        const targetLegRX = airborne ? 0.26 : -stride * swing * (0.45 + 0.55 * Math.abs(fwdFactor));
        const targetLegLZ = airborne ? -0.06 : strafeFactor * 0.1 + legStrafe;
        const targetLegRZ = airborne ? 0.06 : strafeFactor * 0.1 - legStrafe;
        const legLerp = Math.min(1, dt * 14);
        this.anim.legLeft.rotation.x += (targetLegLX - this.anim.legLeft.rotation.x) * legLerp;
        this.anim.legRight.rotation.x += (targetLegRX - this.anim.legRight.rotation.x) * legLerp;
        this.anim.legLeft.rotation.z += (targetLegLZ - this.anim.legLeft.rotation.z) * legLerp;
        this.anim.legRight.rotation.z += (targetLegRZ - this.anim.legRight.rotation.z) * legLerp;

        // Arms: counter-swing with slight inward athletic tuck & airborne balance
        const targetArmLX = airborne ? 0.34 : -stride * swing * 0.72;
        const targetArmRX = airborne ? -0.26 : stride * swing * 0.72;
        const targetArmLZ = airborne ? 0.2 : -0.05 + Math.abs(stride) * 0.04 * moveFactor;
        const targetArmRZ = airborne ? -0.2 : 0.05 - Math.abs(stride) * 0.04 * moveFactor;
        this.anim.armLeft.rotation.x += (targetArmLX - this.anim.armLeft.rotation.x) * legLerp;
        this.anim.armRight.rotation.x += (targetArmRX - this.anim.armRight.rotation.x) * legLerp;
        this.anim.armLeft.rotation.z += (targetArmLZ - this.anim.armLeft.rotation.z) * legLerp;
        this.anim.armRight.rotation.z += (targetArmRZ - this.anim.armRight.rotation.z) * legLerp;

        // Torso: bounce + idle breathing + landing dip + run pitch, strafe roll & hip counter-twist
        const idleBreath = Math.sin(time * 0.0028 + this.index) * 0.6;
        const runBob = Math.abs(stride) * 2.4 * moveFactor * (1 - airBlend);
        const dipOffset = -this.landDip * 4.5;
        this.anim.torso.position.y = runBob + idleBreath * (1 - moveFactor) + dipOffset;
        this.anim.torso.rotation.x += (fwdFactor * 0.11 + (airborne ? -0.08 : 0) + this.landDip * 0.09 - this.hitFlinch * 0.28 - this.anim.torso.rotation.x) * legLerp;
        this.anim.torso.rotation.z += (-strafeFactor * 0.095 - this.anim.torso.rotation.z) * legLerp;
        this.anim.torso.rotation.y += (stride * moveFactor * 0.12 * (1 - airBlend) - this.anim.torso.rotation.y) * legLerp;
        this.hitFlinch = Math.max(0, this.hitFlinch - dt * 9.5);

        // Restore emissive flash after brief damage pop
        if (this.flashSavedMats.length > 0 && time >= this.hitFlashUntil) {
          for (const saved of this.flashSavedMats) {
            saved.mat.emissive.setHex(saved.emissive);
            saved.mat.emissiveIntensity = saved.intensity;
          }
          this.flashSavedMats.length = 0;
        }

        this.lastX = pose.x;
        this.lastY = pose.y;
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
      if (this.flashSavedMats.length > 0) {
        for (const saved of this.flashSavedMats) {
          saved.mat.emissive.setHex(saved.emissive);
          saved.mat.emissiveIntensity = saved.intensity;
        }
        this.flashSavedMats.length = 0;
      }
    } else {
      // Tactile non-lethal hit flinch & brief white emissive pop
      this.hitFlinch = 1;
      this.hitFlashUntil = time + 85;
      if (this.flashSavedMats.length === 0) {
        const seen = new Set<THREE.MeshStandardMaterial>();
        this.group.traverse((obj) => {
          if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial && obj.material.visible && obj.material.opacity > 0.5) {
            const mat = obj.material;
            if (!seen.has(mat)) {
              seen.add(mat);
              this.flashSavedMats.push({ mat, emissive: mat.emissive.getHex(), intensity: mat.emissiveIntensity });
              mat.emissive.setHex(0xffffff);
              mat.emissiveIntensity = 0.65;
            }
          }
        });
      }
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
