import * as THREE from 'three';
import { QUANT_TARGETS } from './clipContract';

export interface ProceduralConfig {
  breathAmpDeg: number;
  swayAmpDeg: number;
  idleShiftUnits: number;
  noiseAmpDeg: number;
  leanMaxDeg: number;
  maxTurnRateDeg: number;
  turnAccelDeg: number;
  headYawMaxDeg: number;
  headPitchMaxDeg: number;
  hitSpringStiffness: number;
  hitSpringDamping: number;
}

export const defaultProceduralConfig = (): ProceduralConfig => ({
  breathAmpDeg: 1.4,
  swayAmpDeg: 0.9,
  idleShiftUnits: 0.65, // ~1.6 cm at ASTERIA_SCALE = 40
  noiseAmpDeg: 0.3,
  leanMaxDeg: 4.5,
  maxTurnRateDeg: QUANT_TARGETS.maxTurnRateDeg,
  turnAccelDeg: QUANT_TARGETS.turnAccelDeg,
  headYawMaxDeg: 60,
  headPitchMaxDeg: 30,
  hitSpringStiffness: 65,
  hitSpringDamping: 10.5,
});

export interface ProceduralContext {
  timeSec: number;
  delta: number;
  planarSpeedMps: number;
  forwardAccelMps2: number;
  desiredHeadingRad: number;
  lookTargetYawRad: number;
  lookTargetPitchRad: number;
  lookTargetInFront: boolean;
  /** Segment 3 will drive this flag so look-at yields to ADS. */
  aiming: boolean;
  justJumped: boolean;
  justLanded: boolean;
  hitKickPitchRad: number;
  hitKickRollRad: number;
}

export interface ProceduralBones {
  root?: THREE.Object3D;
  pelvis?: THREE.Bone;
  spine1?: THREE.Bone;
  spine2?: THREE.Bone;
  head?: THREE.Bone;
}

const DEG2RAD = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const wrapAngle = (a: number): number => {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
};

/** Fast allocation-free 1D smooth value noise for breaking periodicity. */
const noise1D = (x: number): number => {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const h = (n: number): number => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  return h(i) * (1 - u) + h(i + 1) * u;
};

/**
 * Phase 5 non-accumulating local-space procedural/additive layer.
 * Applied AFTER mixer.update(delta), multiplying delta quaternions onto the
 * animated pose. Zero per-frame heap allocations.
 */
export class ProceduralLayer {
  readonly config: ProceduralConfig;
  headingRad = 0;
  angularVelocityRad = 0;
  private lookWeight = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private leanPitch = 0;
  private leanRoll = 0;
  private squashTimer = 0;
  private squashSign = 0; // +1 stretch on launch, -1 squash on land
  private hitPitch = 0;
  private hitPitchVel = 0;
  private hitRoll = 0;
  private hitRollVel = 0;
  private readonly baseScale = new THREE.Vector3(1, 1, 1);
  private baseScaleCaptured = false;

  // Scratch quaternions & euler (zero GC)
  private readonly _e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _q = new THREE.Quaternion();

  constructor(config?: Partial<ProceduralConfig>) {
    this.config = { ...defaultProceduralConfig(), ...config };
  }

  private addLocal(bone: THREE.Bone | undefined, rx: number, ry: number, rz: number): void {
    if (!bone) return;
    if (rx === 0 && ry === 0 && rz === 0) return;
    this._e.set(rx, ry, rz, 'YXZ');
    this._q.setFromEuler(this._e);
    bone.quaternion.multiply(this._q);
  }

  /** Integrates heading with maxTurnRate (540 deg/s) and accel (2800 deg/s^2). */
  stepTurn(delta: number, desiredHeadingRad: number): number {
    const diff = wrapAngle(desiredHeadingRad - this.headingRad);
    const maxRate = this.config.maxTurnRateDeg * DEG2RAD;
    const maxAccel = this.config.turnAccelDeg * DEG2RAD;
    const targetVel = clamp(diff * 8.0, -maxRate, maxRate);
    const dv = clamp(targetVel - this.angularVelocityRad, -maxAccel * delta, maxAccel * delta);
    this.angularVelocityRad = clamp(this.angularVelocityRad + dv, -maxRate, maxRate);
    const step = this.angularVelocityRad * delta;
    if (Math.abs(step) >= Math.abs(diff)) {
      this.headingRad = desiredHeadingRad;
      this.angularVelocityRad = 0;
    } else {
      this.headingRad = wrapAngle(this.headingRad + step);
    }
    return this.headingRad;
  }

  apply(bones: ProceduralBones, ctx: ProceduralContext): void {
    const dt = ctx.delta;
    const cfg = this.config;
    const speedNorm = clamp(ctx.planarSpeedMps / 5.5, 0, 1);
    const breathScale = 1.0 - 0.7 * speedNorm; // idle 100%, run 30%

    // 1) Layered additive breathing + sway (0.23Hz, 0.37Hz, 0.11Hz) + 0.3 deg noise
    const t = ctx.timeSec;
    const breath = (
      Math.sin(t * Math.PI * 2 * 0.23) * 0.65 +
      Math.sin(t * Math.PI * 2 * 0.37) * 0.25 +
      Math.sin(t * Math.PI * 2 * 0.11) * 0.10
    ) * cfg.breathAmpDeg * DEG2RAD * breathScale;
    const swayZ = Math.sin(t * Math.PI * 2 * 0.11 + 0.8) * cfg.swayAmpDeg * DEG2RAD * breathScale;
    const spineNoise = noise1D(t * 0.75) * cfg.noiseAmpDeg * DEG2RAD;

    // 2) Turn integration + 4) Lean / bank
    this.stepTurn(dt, ctx.desiredHeadingRad);
    const leanMax = cfg.leanMaxDeg * DEG2RAD;
    const targetPitch = clamp(ctx.forwardAccelMps2 * 0.008, -leanMax, leanMax);
    const targetRoll = clamp(-this.angularVelocityRad * 0.015, -leanMax, leanMax);
    const dampK = 1 - Math.exp(-8.5 * dt);
    this.leanPitch += (targetPitch - this.leanPitch) * dampK;
    this.leanRoll += (targetRoll - this.leanRoll) * dampK;

    // 7b) Hit follow-through springs (~0.3-0.5s settle)
    const k = cfg.hitSpringStiffness;
    const d = cfg.hitSpringDamping;
    this.hitPitchVel += (ctx.hitKickPitchRad - this.hitPitch) * k * dt;
    this.hitPitchVel *= Math.exp(-d * dt);
    this.hitPitch += this.hitPitchVel * dt;

    this.hitRollVel += (ctx.hitKickRollRad - this.hitRoll) * k * dt;
    this.hitRollVel *= Math.exp(-d * dt);
    this.hitRoll += this.hitRollVel * dt;

    // Apply additive spine/pelvis rotations
    this.addLocal(bones.pelvis, this.hitPitch * 0.35, 0, this.hitRoll * 0.35);
    this.addLocal(bones.spine1, this.leanPitch * 0.5 + breath * 0.4 + this.hitPitch * 0.35, spineNoise, this.leanRoll * 0.5 + swayZ * 0.5 + this.hitRoll * 0.35);
    this.addLocal(bones.spine2, this.leanPitch * 0.5 + breath * 0.6 + this.hitPitch * 0.30, -spineNoise * 0.5, this.leanRoll * 0.5 + swayZ * 0.5 + this.hitRoll * 0.30);

    // 2) Head look-at (clamped +/-60 yaw, +/-30 pitch, yields to aiming flag)
    const targetW = ctx.lookTargetInFront && !ctx.aiming ? 1 : 0;
    this.lookWeight += (targetW - this.lookWeight) * (1 - Math.exp(-10 * dt)); // ~0.3s blend
    const maxYaw = cfg.headYawMaxDeg * DEG2RAD;
    const maxPitch = cfg.headPitchMaxDeg * DEG2RAD;
    const clampedYaw = clamp(ctx.lookTargetYawRad, -maxYaw, maxYaw) * this.lookWeight;
    const clampedPitch = clamp(ctx.lookTargetPitchRad, -maxPitch, maxPitch) * this.lookWeight;
    const headK = 1 - Math.exp(-12 * dt);
    this.lookYaw += (clampedYaw - this.lookYaw) * headK;
    this.lookPitch += (clampedPitch - this.lookPitch) * headK;
    this.addLocal(bones.head, this.lookPitch - breath * 0.35, this.lookYaw, -swayZ * 0.4);

    // 5) Jump stretch / squash (~0.2s ease-out)
    if (ctx.justJumped) {
      this.squashTimer = 0.20;
      this.squashSign = 1;
    } else if (ctx.justLanded) {
      this.squashTimer = 0.20;
      this.squashSign = -1;
    }
    if (bones.root) {
      if (!this.baseScaleCaptured) {
        this.baseScale.copy(bones.root.scale);
        this.baseScaleCaptured = true;
      }
      if (this.squashTimer > 0) {
        this.squashTimer = Math.max(0, this.squashTimer - dt);
        const p = this.squashTimer / 0.20;
        const amt = p * p * 0.045 * this.squashSign;
        bones.root.scale.set(
          this.baseScale.x * (1 - amt * 0.5),
          this.baseScale.y * (1 + amt),
          this.baseScale.z * (1 - amt * 0.5),
        );
      } else {
        bones.root.scale.copy(this.baseScale);
      }
    }

    // 6) Idle weight shift disabled (idle.json already carries subtle hip sway;
    //    additive += on pelvis.position.x caused visible left-right drift after get_up).
  }
}
