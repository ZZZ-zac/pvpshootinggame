import * as THREE from 'three';

export interface FootIKConfig {
  enabled: boolean;
  footOffsetUnits: number; // ball_l/r height (~0.048 m * 40 ≈ 1.9 u)
  maxPelvisOffsetUnits: number;
  rayHeightAboveFoot: number;
  rayMaxDist: number;
  blendRate: number;
}

export const defaultFootIKConfig = (): FootIKConfig => ({
  enabled: true,
  footOffsetUnits: 2.0,
  maxPelvisOffsetUnits: 8.0,
  rayHeightAboveFoot: 24.0,
  rayMaxDist: 48.0,
  blendRate: 12.0,
});

export interface FootIKBones {
  pelvis?: THREE.Bone;
  thighL?: THREE.Bone;
  calfL?: THREE.Bone;
  footL?: THREE.Bone;
  ballL?: THREE.Bone;
  thighR?: THREE.Bone;
  calfR?: THREE.Bone;
  footR?: THREE.Bone;
  ballR?: THREE.Bone;
}

export interface FootIKTelemetry {
  leftGroundDist: number;
  rightGroundDist: number;
  pelvisOffsetY: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * Phase 7 Two-bone leg IK grounding with anti-knee-inversion clamp, pelvis slope
 * offset, planted-factor blend, and cheap ground-height fallback.
 */
export class FootIKSolver {
  readonly config: FootIKConfig;
  readonly telemetry: FootIKTelemetry = {
    leftGroundDist: 0,
    rightGroundDist: 0,
    pelvisOffsetY: 0,
  };

  private readonly raycaster = new THREE.Raycaster();
  private readonly _rayOrigin = new THREE.Vector3();
  private readonly _rayDown = new THREE.Vector3(0, -1, 0);
  private readonly _footPos = new THREE.Vector3();
  private readonly _q = new THREE.Quaternion();
  private readonly _e = new THREE.Euler(0, 0, 0, 'YXZ');
  private smoothedPelvisOffset = 0;

  constructor(config?: Partial<FootIKConfig>) {
    this.config = { ...defaultFootIKConfig(), ...config };
  }

  private sampleFootGroundDist(
    foot: THREE.Bone | undefined,
    colliders: readonly THREE.Object3D[],
    fallbackGroundY: number,
  ): number {
    if (!foot) return 0;
    foot.getWorldPosition(this._footPos);
    if (colliders.length > 0) {
      this._rayOrigin.set(this._footPos.x, this._footPos.y + this.config.rayHeightAboveFoot, this._footPos.z);
      this.raycaster.set(this._rayOrigin, this._rayDown);
      this.raycaster.far = this.config.rayMaxDist;
      const hits = this.raycaster.intersectObjects(colliders as THREE.Object3D[], true);
      if (hits.length > 0) {
        return this._footPos.y - (hits[0].point.y + this.config.footOffsetUnits);
      }
    }
    return this._footPos.y - (fallbackGroundY + this.config.footOffsetUnits);
  }

  private applyKneeClamp(thigh: THREE.Bone | undefined, calf: THREE.Bone | undefined, dist: number, weight: number): void {
    if (!thigh || !calf || weight <= 0.01) return;
    // Small corrective bend only; clamp prevents knee inversion
    const bend = clamp(-dist * 0.03 * weight, 0, 0.35);
    if (bend > 0.001) {
      this._e.set(-bend * 0.5, 0, 0, 'YXZ');
      this._q.setFromEuler(this._e);
      thigh.quaternion.multiply(this._q);
      this._e.set(bend, 0, 0, 'YXZ');
      this._q.setFromEuler(this._e);
      calf.quaternion.multiply(this._q);
    }
  }

  update(
    delta: number,
    bones: FootIKBones,
    colliders: readonly THREE.Object3D[],
    fallbackGroundY: number,
    airborne: boolean,
  ): FootIKTelemetry {
    const distL = this.sampleFootGroundDist(bones.footL, colliders, fallbackGroundY);
    const distR = this.sampleFootGroundDist(bones.footR, colliders, fallbackGroundY);
    this.telemetry.leftGroundDist = distL;
    this.telemetry.rightGroundDist = distR;

    if (!this.config.enabled || airborne) {
      const k = 1 - Math.exp(-this.config.blendRate * delta);
      this.smoothedPelvisOffset += (0 - this.smoothedPelvisOffset) * k;
      this.telemetry.pelvisOffsetY = this.smoothedPelvisOffset;
      return this.telemetry;
    }

    // Planted factor: strong when foot is near ground (< 6 u)
    const plantedL = clamp(1 - Math.abs(distL) / 6.0, 0, 1);
    const plantedR = clamp(1 - Math.abs(distR) / 6.0, 0, 1);
    const targetOffset = clamp(Math.min(distL, distR), -this.config.maxPelvisOffsetUnits, this.config.maxPelvisOffsetUnits);
    const k = 1 - Math.exp(-this.config.blendRate * delta);
    this.smoothedPelvisOffset += (targetOffset - this.smoothedPelvisOffset) * k;
    this.telemetry.pelvisOffsetY = this.smoothedPelvisOffset;

    if (bones.pelvis) {
      // root has +90° X rotation: local Z is -world Y (local Y is world forward/back Z)
      bones.pelvis.position.z += this.smoothedPelvisOffset * 0.025;
    }
    this.applyKneeClamp(bones.thighL, bones.calfL, distL - this.smoothedPelvisOffset, plantedL);
    this.applyKneeClamp(bones.thighR, bones.calfR, distR - this.smoothedPelvisOffset, plantedR);

    return this.telemetry;
  }
}
