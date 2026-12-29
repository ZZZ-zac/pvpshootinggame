import * as THREE from 'three';

export interface CameraCouplingConfig {
  tpFollowK: number; // 6 - 10
  fpPosSpringK: number;
  fpLookLagK: number;
  sprintFovKickDeg: number; // 2 - 4 deg
}

export const defaultCameraCouplingConfig = (): CameraCouplingConfig => ({
  tpFollowK: 8.0,
  fpPosSpringK: 14.0,
  fpLookLagK: 12.0,
  sprintFovKickDeg: 3.0,
});

/**
 * Phase 8 Camera Coupling primitives (TP inspect damped follow + FP springs,
 * sprint FOV kick, and event-only shake — never per-frame ambient shake).
 */
export class CameraCoupling {
  readonly config: CameraCouplingConfig;
  readonly tpPos = new THREE.Vector3();
  readonly fpOffset = new THREE.Vector3();
  fovKickDeg = 0;
  private shakeIntensity = 0;
  private shakeTimer = 0;
  private shakePitch = 0;
  private shakeYaw = 0;
  private initializedTp = false;

  constructor(config?: Partial<CameraCouplingConfig>) {
    this.config = { ...defaultCameraCouplingConfig(), ...config };
  }

  /** Event-only shake (e.g., heavy hit or landing). */
  triggerShake(intensity: number, durationSec = 0.14): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTimer = Math.max(this.shakeTimer, durationSec);
  }

  updateTpFollow(delta: number, desiredPos: THREE.Vector3, outPos: THREE.Vector3): THREE.Vector3 {
    if (!this.initializedTp) {
      this.tpPos.copy(desiredPos);
      this.initializedTp = true;
    } else {
      const k = 1 - Math.exp(-this.config.tpFollowK * delta);
      this.tpPos.lerp(desiredPos, k);
    }
    return outPos.copy(this.tpPos);
  }

  updateFpPrimitives(
    delta: number,
    baseFovDeg: number,
    isSprinting: boolean,
  ): { fovDeg: number; shakePitch: number; shakeYaw: number } {
    const targetKick = isSprinting ? this.config.sprintFovKickDeg : 0;
    this.fovKickDeg += (targetKick - this.fovKickDeg) * (1 - Math.exp(-8.0 * delta));

    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - delta);
      const decay = Math.min(1, this.shakeTimer / 0.14) * this.shakeIntensity;
      this.shakePitch = (Math.random() - 0.5) * 2 * decay;
      this.shakeYaw = (Math.random() - 0.5) * 2 * decay;
    } else {
      this.shakeIntensity = 0;
      this.shakePitch = 0;
      this.shakeYaw = 0;
    }

    return {
      fovDeg: baseFovDeg + this.fovKickDeg,
      shakePitch: this.shakePitch,
      shakeYaw: this.shakeYaw,
    };
  }
}
