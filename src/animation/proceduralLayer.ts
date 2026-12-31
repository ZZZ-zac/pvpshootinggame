import * as THREE from 'three';
import { QUANT_TARGETS } from './clipContract';

export interface ProceduralConfig {
  breathAmpDeg: number;
  swayAmpDeg: number;
  idleShiftUnits: number;
  noiseAmpDeg: number;
  leanMaxDeg: number;
  aimPitchMaxDeg: number;
  landingDipMaxUnits: number;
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
  leanMaxDeg: 6.0,
  aimPitchMaxDeg: 66,
  landingDipMaxUnits: 2.4,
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
  localForwardMps?: number;
  localLateralMps?: number;
  lateralAccelMps2?: number;
  desiredHeadingRad: number;
  /** Camera vertical aim pitch in radians (+ = looking UP, matches player.pitch). */
  aimPitchRad?: number;
  /** Suppresses aim pitch & landing knee flex during knockdown / get-up states. */
  suppressAim?: boolean;
  /** Downward impact speed in units/sec captured right before touchdown. */
  landingSpeedUnits?: number;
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
  neck?: THREE.Bone;
  head?: THREE.Bone;
  thighL?: THREE.Bone;
  calfL?: THREE.Bone;
  footL?: THREE.Bone;
  thighR?: THREE.Bone;
  calfR?: THREE.Bone;
  footR?: THREE.Bone;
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

interface BoneRestBasis {
  restRelQ: THREE.Quaternion;
  invRestRelQ: THREE.Quaternion;
}

/**
 * Phase 5 non-accumulating procedural/additive layer.
 * Applied AFTER mixer.update(delta), converting unrotated character model-space
 * deltas (+X left, +Y up, +Z forward) into each bone's rest-space basis so UE's
 * +90 deg X root rotation never swaps yaw/roll axes. Zero per-frame heap allocations.
 */
export class ProceduralLayer {
  readonly config: ProceduralConfig;
  headingRad = 0;
  angularVelocityRad = 0;
  private lookWeight = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private smoothAimPitch = 0;
  private leanPitch = 0;
  private leanRoll = 0;
  private pelvisDipUnits = 0;
  private pelvisDipVel = 0;
  private hitPitch = 0;
  private hitPitchVel = 0;
  private hitRoll = 0;
  private hitRollVel = 0;

  private readonly boneBases = new Map<THREE.Bone, BoneRestBasis>();
  private readonly pelvisUpLocal = new THREE.Vector3(0, 1, 0);
  private pelvisUnitsToLocal = 1;
  private bonesBound = false;

  // Scratch quaternions, vectors & euler (zero GC)
  private readonly _e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _qModel = new THREE.Quaternion();
  private readonly _qLocal = new THREE.Quaternion();
  private readonly _qRoot = new THREE.Quaternion();
  private readonly _qInvRoot = new THREE.Quaternion();
  private readonly _qParent = new THREE.Quaternion();
  private readonly _vScale = new THREE.Vector3(1, 1, 1);

  constructor(config?: Partial<ProceduralConfig>) {
    this.config = { ...defaultProceduralConfig(), ...config };
  }

  /**
   * Captures rest orientations relative to bones.root (unrotated model space:
   * +X left, +Y up, +Z forward) and pelvis parent up-axis once at bind time.
   */
  bindBones(bones: ProceduralBones): void {
    this.boneBases.clear();
    this.bonesBound = true;
    if (bones.root) {
      bones.root.updateMatrixWorld(true);
      bones.root.getWorldQuaternion(this._qRoot);
      this._qInvRoot.copy(this._qRoot).invert();
    } else {
      this._qInvRoot.identity();
    }

    const list = [
      bones.pelvis,
      bones.spine1,
      bones.spine2,
      bones.neck,
      bones.head,
      bones.thighL,
      bones.calfL,
      bones.footL,
      bones.thighR,
      bones.calfR,
      bones.footR,
    ];
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b || this.boneBases.has(b)) continue;
      const restRelQ = new THREE.Quaternion();
      b.getWorldQuaternion(restRelQ);
      restRelQ.premultiply(this._qInvRoot).normalize();
      const invRestRelQ = restRelQ.clone().invert();
      this.boneBases.set(b, { restRelQ, invRestRelQ });
    }

    if (bones.pelvis && bones.pelvis.parent) {
      bones.pelvis.parent.getWorldQuaternion(this._qParent);
      this._qParent.invert();
      this.pelvisUpLocal.set(0, 1, 0).applyQuaternion(this._qParent).normalize();
      bones.pelvis.parent.getWorldScale(this._vScale);
      this.pelvisUnitsToLocal = 1 / Math.max(1e-4, Math.abs(this._vScale.y));
    } else {
      this.pelvisUpLocal.set(0, 1, 0);
      this.pelvisUnitsToLocal = 1;
    }
  }

  /**
   * Applies an additive rotation expressed in unrotated character model space:
   *   +rx = pitch forward/down (-rx = look UP)
   *   +ry = yaw left           (-ry = turn RIGHT)
   *   +rz = bank/roll right    (-rz = bank LEFT)
   */
  private addModelDelta(bone: THREE.Bone | undefined, rx: number, ry: number, rz: number): void {
    if (!bone) return;
    if (rx === 0 && ry === 0 && rz === 0) return;
    this._e.set(rx, ry, rz, 'YXZ');
    this._qModel.setFromEuler(this._e);
    const basis = this.boneBases.get(bone);
    if (basis) {
      this._qLocal.copy(basis.invRestRelQ).multiply(this._qModel).multiply(basis.restRelQ);
      bone.quaternion.multiply(this._qLocal);
    } else {
      bone.quaternion.multiply(this._qModel);
    }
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
    if (!this.bonesBound) {
      this.bindBones(bones);
    }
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

    // 2) Turn integration + 4) Forward accel/speed lean & lateral strafe/turn banking
    this.stepTurn(dt, ctx.desiredHeadingRad);
    const leanMax = cfg.leanMaxDeg * DEG2RAD;
    const localFwd = ctx.localForwardMps ?? 0;
    const localLat = ctx.localLateralMps ?? 0;
    const latAccel = ctx.lateralAccelMps2 ?? 0;
    const targetPitch = clamp(ctx.forwardAccelMps2 * 0.0075 + localFwd * 0.010, -leanMax, leanMax);
    // +rz banks RIGHT; strafing right (localLat > 0) banks right, turning left (angVel > 0) banks left
    const targetRoll = clamp(localLat * 0.015 + latAccel * 0.0045 - this.angularVelocityRad * 0.014, -leanMax, leanMax);
    const dampK = 1 - Math.exp(-9.5 * dt);
    this.leanPitch += (targetPitch - this.leanPitch) * dampK;
    this.leanRoll += (targetRoll - this.leanRoll) * dampK;

    // 3) Vertical camera aim pitch (+aimPitch = looking UP -> negative model X pitch)
    const aimMaxRad = cfg.aimPitchMaxDeg * DEG2RAD;
    const targetAimPitch = ctx.suppressAim ? 0 : clamp(ctx.aimPitchRad ?? 0, -aimMaxRad, aimMaxRad);
    const aimK = 1 - Math.exp(-22 * dt);
    this.smoothAimPitch += (targetAimPitch - this.smoothAimPitch) * aimK;
    const aimModelPitch = -this.smoothAimPitch;

    // 7b) Hit follow-through springs (~0.3-0.5s settle)
    const k = cfg.hitSpringStiffness;
    const d = cfg.hitSpringDamping;
    this.hitPitchVel += (ctx.hitKickPitchRad - this.hitPitch) * k * dt;
    this.hitPitchVel *= Math.exp(-d * dt);
    this.hitPitch += this.hitPitchVel * dt;

    this.hitRollVel += (ctx.hitKickRollRad - this.hitRoll) * k * dt;
    this.hitRollVel *= Math.exp(-d * dt);
    this.hitRoll += this.hitRollVel * dt;

    // Apply additive pelvis/spine rotations in true model space
    this.addModelDelta(bones.pelvis, this.hitPitch * 0.35, 0, this.hitRoll * 0.35);
    this.addModelDelta(
      bones.spine1,
      this.leanPitch * 0.48 + breath * 0.4 + this.hitPitch * 0.35 + aimModelPitch * 0.20,
      spineNoise,
      this.leanRoll * 0.48 + swayZ * 0.5 + this.hitRoll * 0.35,
    );
    this.addModelDelta(
      bones.spine2,
      this.leanPitch * 0.52 + breath * 0.6 + this.hitPitch * 0.30 + aimModelPitch * 0.28,
      -spineNoise * 0.5,
      this.leanRoll * 0.52 + swayZ * 0.5 + this.hitRoll * 0.30,
    );

    // Head/neck look-at (clamped +/-60 yaw, +/-30 pitch, yields to aiming flag) + aim pitch + horizon stabilization
    const targetW = ctx.lookTargetInFront && !ctx.aiming && !ctx.suppressAim ? 1 : 0;
    this.lookWeight += (targetW - this.lookWeight) * (1 - Math.exp(-10 * dt)); // ~0.3s blend
    const maxYaw = cfg.headYawMaxDeg * DEG2RAD;
    const maxPitch = cfg.headPitchMaxDeg * DEG2RAD;
    const clampedYaw = clamp(ctx.lookTargetYawRad, -maxYaw, maxYaw) * this.lookWeight;
    const clampedPitch = clamp(ctx.lookTargetPitchRad, -maxPitch, maxPitch) * this.lookWeight;
    const headK = 1 - Math.exp(-12 * dt);
    this.lookYaw += (clampedYaw - this.lookYaw) * headK;
    this.lookPitch += (clampedPitch - this.lookPitch) * headK;

    const hasNeck = Boolean(bones.neck);
    if (bones.neck) {
      this.addModelDelta(
        bones.neck,
        -this.lookPitch * 0.40 + aimModelPitch * 0.22 - breath * 0.15,
        this.lookYaw * 0.40,
        -this.leanRoll * 0.25 - swayZ * 0.15,
      );
    }
    this.addModelDelta(
      bones.head,
      -this.lookPitch * (hasNeck ? 0.60 : 1.0) + aimModelPitch * (hasNeck ? 0.30 : 0.52) - breath * 0.25,
      this.lookYaw * (hasNeck ? 0.60 : 1.0),
      -this.leanRoll * (hasNeck ? 0.45 : 0.65) - swayZ * 0.35,
    );

    // 5) Physical pelvis-dip & knee-flexion spring on jump/land (never warps bones.root.scale)
    if (!ctx.suppressAim) {
      if (ctx.justLanded) {
        const impactNorm = clamp((ctx.landingSpeedUnits ?? 220) / 420, 0.30, 1.0);
        this.pelvisDipVel -= impactNorm * 34;
      } else if (ctx.justJumped) {
        this.pelvisDipVel += 14;
      }
    }
    const dipAcc = -180 * this.pelvisDipUnits - 22 * this.pelvisDipVel;
    this.pelvisDipVel += dipAcc * dt;
    this.pelvisDipUnits = clamp(
      this.pelvisDipUnits + this.pelvisDipVel * dt,
      -cfg.landingDipMaxUnits,
      1.4,
    );
    if (Math.abs(this.pelvisDipUnits) < 0.01 && Math.abs(this.pelvisDipVel) < 0.05) {
      this.pelvisDipUnits = 0;
      this.pelvisDipVel = 0;
    }

    if (!ctx.suppressAim && Math.abs(this.pelvisDipUnits) > 0.01) {
      if (bones.pelvis) {
        bones.pelvis.position.addScaledVector(
          this.pelvisUpLocal,
          this.pelvisDipUnits * this.pelvisUnitsToLocal,
        );
      }
      if (this.pelvisDipUnits < -0.05) {
        // Gentle coupled knee flexion complements land.json without lifting soles off the floor
        const flex = clamp(-this.pelvisDipUnits * 0.032, 0, 0.14);
        this.addModelDelta(bones.thighL, -flex, 0, 0);
        this.addModelDelta(bones.calfL, flex * 2, 0, 0);
        this.addModelDelta(bones.footL, -flex, 0, 0);
        this.addModelDelta(bones.thighR, -flex, 0, 0);
        this.addModelDelta(bones.calfR, flex * 2, 0, 0);
        this.addModelDelta(bones.footR, -flex, 0, 0);
      }
    }

    // 6) Idle weight shift disabled (idle.json already carries subtle hip sway;
    //    additive += on pelvis.position.x caused visible left-right drift after get_up).
  }
}
