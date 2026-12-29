import * as THREE from 'three';
import { type GameSettings, type TargetMode } from '../config';
import { globalMovement, spotCount, targetPose } from './behaviors';
import { createTargetModel, type TargetAnimRig, type TargetHitbox } from './model';
import { instantiateCheyanne, onCheyanneReady, STEP_UNITS, type CheyanneInstance } from '../models/cheyanne';

const REACTION_TRACKED_MODES = new Set<TargetMode>(['reaction', 'flick', 'peek', 'gap']);
const HIT_FLASH_MAT = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.75, roughness: 0.6 });

export class Target {
  readonly group: THREE.Group;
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
  private cheyanne: CheyanneInstance | null = null;
  private disposed = false;

  constructor(scene: THREE.Scene, id: number, mode: TargetMode, index: number) {
    const model = createTargetModel(mode);
    this.group = model.group;
    this.hitboxes = model.hitboxes;
    this.anim = model.anim;
    this.id = id;
    this.mode = mode;
    this.index = index;
    this.spotIndex = index % spotCount(mode);
    this.movePhase = index * 1.37;
    for (const hitbox of this.hitboxes) hitbox.mesh.userData.target = this;
    scene.add(this.group);

    onCheyanneReady(() => {
      if (this.disposed || this.cheyanne) return;
      const inst = instantiateCheyanne();
      if (!inst) return;
      this.cheyanne = inst;
      this.group.add(inst.root);
    });
  }

  get alive(): boolean {
    return !this.dead;
  }

  get hp(): number {
    return this.health;
  }

  setArmor(_enabled: boolean): void {
    // Cheyanne model has no separate boxman helmet mesh
  }

  setTime(time: number, settings: GameSettings, renderOnly = false, camPos?: THREE.Vector3, camDir?: THREE.Vector3): void {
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
        // Smoothly rotate character to face movement direction (local -Z is forward)
        const targetYaw = this.smoothSpeed > 12 ? Math.atan2(-this.smoothVx, -this.smoothVz) : 0;
        let dyaw = targetYaw - this.group.rotation.y;
        while (dyaw > Math.PI) dyaw -= Math.PI * 2;
        while (dyaw < -Math.PI) dyaw += Math.PI * 2;
        const yawStep = dyaw * (1 - Math.exp(-10 * dt));
        this.group.rotation.y += yawStep;
        const turnRate = yawStep / dt;

        // Since body now turns toward movement, run forward in local space instead of strafing sideways
        const fwdFactor = moveFactor;
        const strafeFactor = 0;
        if (dist > 0.05 && dist < 120 && !airborne) {
          this.movePhase += (dist / STEP_UNITS) * Math.PI;
        }
        const stride = Math.sin(this.movePhase);
        const swing = moveFactor * 0.6;
        const airBlend = airborne ? 1 : 0;

        // Keep articulated hitbox rig synced to movement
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

        const targetArmLX = airborne ? 0.34 : -stride * swing * 0.72;
        const targetArmRX = airborne ? -0.26 : stride * swing * 0.72;
        const targetArmLZ = airborne ? 0.2 : -0.05 + Math.abs(stride) * 0.04 * moveFactor;
        const targetArmRZ = airborne ? -0.2 : 0.05 - Math.abs(stride) * 0.04 * moveFactor;
        this.anim.armLeft.rotation.x += (targetArmLX - this.anim.armLeft.rotation.x) * legLerp;
        this.anim.armRight.rotation.x += (targetArmRX - this.anim.armRight.rotation.x) * legLerp;
        this.anim.armLeft.rotation.z += (targetArmLZ - this.anim.armLeft.rotation.z) * legLerp;
        this.anim.armRight.rotation.z += (targetArmRZ - this.anim.armRight.rotation.z) * legLerp;

        const idleBreath = Math.sin(time * 0.0028 + this.index) * 0.6;
        const runBob = Math.abs(stride) * 2.4 * moveFactor * (1 - airBlend);
        const dipOffset = -this.landDip * 4.5;
        this.anim.torso.position.y = runBob + idleBreath * (1 - moveFactor) + dipOffset;
        this.anim.torso.rotation.x += (fwdFactor * 0.11 + (airborne ? -0.08 : 0) + this.landDip * 0.09 - this.hitFlinch * 0.28 - this.anim.torso.rotation.x) * legLerp;
        this.anim.torso.rotation.z += (-strafeFactor * 0.095 - this.anim.torso.rotation.z) * legLerp;
        this.anim.torso.rotation.y += (stride * moveFactor * 0.12 * (1 - airBlend) - this.anim.torso.rotation.y) * legLerp;

        // Cull far/off-bay/behind-camera Cheyanne rigs & skip 395-bone updates when not drawn
        if (this.cheyanne && renderOnly) {
          let showMesh = !REACTION_TRACKED_MODES.has(this.mode) || pose.visible;
          if (showMesh && camPos && camDir) {
            const dx = pose.x - camPos.x;
            const dy = pose.y + 40 - camPos.y;
            const dz = pose.z - camPos.z;
            const distSq = dx * dx + dy * dy + dz * dz;
            if (distSq > 2200 * 2200) {
              showMesh = false;
            } else if (distSq > 240 * 240) {
              const dot = (dx * camDir.x + dy * camDir.y + dz * camDir.z) / Math.sqrt(distSq);
              if (dot < -0.15) showMesh = false;
            }
          }
          this.cheyanne.root.visible = showMesh;
          if (showMesh) {
            this.cheyanne.updatePose({
              time,
              dt,
              moveFactor,
              fwdFactor,
              strafeFactor,
              stride,
              movePhase: this.movePhase,
              airborne,
              vy: this.smoothVy,
              turnRate,
              landDip: this.landDip,
              hitFlinch: this.hitFlinch,
              phaseOffset: this.index * 1.1,
            });
          }
        }

        this.hitFlinch = Math.max(0, this.hitFlinch - dt * 9.5);

        // Restore original materials after brief damage pop
        if (time >= this.hitFlashUntil) {
          this.restoreFlash();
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
    if (!renderOnly && this.group.visible) {
      // Update only the hitbox hierarchy for physics/hitscan (never traverse 395 Cheyanne bones per sub-tick)
      this.group.updateMatrix();
      this.group.matrixWorld.copy(this.group.matrix);
      this.anim.torso.updateMatrixWorld(true);
      this.anim.legLeft.updateMatrixWorld(true);
      this.anim.legRight.updateMatrixWorld(true);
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
      // Tactile non-lethal hit flinch & per-target white material swap (never mutates shared materials)
      this.hitFlinch = 1;
      this.hitFlashUntil = time + 85;
      if (this.cheyanne) {
        this.cheyanne.setFlashMaterial(HIT_FLASH_MAT);
      }
    }
    return { damage, killed, hp: this.health, reactionMs };
  }

  private restoreFlash(): void {
    if (this.cheyanne) this.cheyanne.setFlashMaterial(null);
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
    this.disposed = true;
    scene.remove(this.group);
  }
}
