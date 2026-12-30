import * as THREE from 'three';

export interface SupportHandIKBones {
  upperarmL?: THREE.Bone;
  lowerarmL?: THREE.Bone;
  handL?: THREE.Bone;
  handR?: THREE.Bone;
}

export interface RightHandIKBones {
  upperarmR?: THREE.Bone;
  lowerarmR?: THREE.Bone;
  handR?: THREE.Bone;
}

export interface SupportHandIKResult {
  appliedWeight: number;
  handDistanceMeters: number;
  elbowBendRad: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * Phase W8 two-bone arm IK solver.
 * - solve(): left support hand (upperarm_l -> lowerarm_l -> hand_l) -> forend
 * - solveRight(): right trigger hand (upperarm_r -> lowerarm_r -> hand_r) -> pistol grip
 * Adapted from the FootIKSolver pattern with anti-elbow-inversion clamps and
 * smooth weight blending. Zero per-frame heap allocations.
 */
export class SupportHandIKSolver {
  private readonly _shoulderPos = new THREE.Vector3();
  private readonly _elbowPos = new THREE.Vector3();
  private readonly _handPos = new THREE.Vector3();
  private readonly _toTarget = new THREE.Vector3();
  private readonly _toHand = new THREE.Vector3();
  private readonly _axis = new THREE.Vector3();
  private readonly _qDelta = new THREE.Quaternion();
  private readonly _qInvParent = new THREE.Quaternion();
  private readonly _qParent = new THREE.Quaternion();
  private readonly _e = new THREE.Euler(0, 0, 0, 'YXZ');

  solve(
    bones: SupportHandIKBones,
    targetWorldPos: THREE.Vector3,
    weight: number,
  ): SupportHandIKResult {
    return this.solveArm(
      bones.upperarmL,
      bones.lowerarmL,
      bones.handL,
      targetWorldPos,
      weight,
      -1,
    );
  }

  solveRight(
    bones: RightHandIKBones,
    targetWorldPos: THREE.Vector3,
    weight: number,
  ): SupportHandIKResult {
    return this.solveArm(
      bones.upperarmR,
      bones.lowerarmR,
      bones.handR,
      targetWorldPos,
      weight,
      1,
    );
  }

  private solveArm(
    upperarm: THREE.Bone | undefined,
    lowerarm: THREE.Bone | undefined,
    hand: THREE.Bone | undefined,
    targetWorldPos: THREE.Vector3,
    weight: number,
    elbowSign: 1 | -1,
  ): SupportHandIKResult {
    const w = clamp(weight, 0, 1);
    if (!upperarm || !lowerarm || !hand || w <= 0.001) {
      return { appliedWeight: 0, handDistanceMeters: 0, elbowBendRad: 0 };
    }

    upperarm.updateWorldMatrix(true, true);
    upperarm.getWorldPosition(this._shoulderPos);
    lowerarm.getWorldPosition(this._elbowPos);
    hand.getWorldPosition(this._handPos);

    const len1 = Math.max(0.01, this._shoulderPos.distanceTo(this._elbowPos));
    const len2 = Math.max(0.01, this._elbowPos.distanceTo(this._handPos));
    const maxReach = (len1 + len2) * 0.995;
    const minReach = Math.abs(len1 - len2) + 0.01;

    this._toTarget.subVectors(targetWorldPos, this._shoulderPos);
    const rawDist = this._toTarget.length();
    const targetDist = clamp(rawDist, minReach, maxReach);

    // 1) Analytic two-bone law-of-cosines elbow bend (anti-inversion clamp >= 0.04 rad)
    const cosElbow = clamp(
      (len1 * len1 + len2 * len2 - targetDist * targetDist) / (2 * len1 * len2),
      -1,
      1,
    );
    const desiredBend = clamp(Math.PI - Math.acos(cosElbow), 0.04, 2.45);
    this._e.set(0, elbowSign * desiredBend * w * 0.25, 0, 'YXZ');
    this._qDelta.setFromEuler(this._e);
    lowerarm.quaternion.multiply(this._qDelta);

    // Refresh hand world position after elbow bend so shoulder aim targets post-bend line
    lowerarm.updateWorldMatrix(true, true);
    hand.getWorldPosition(this._handPos);

    // 2) Aim upperarm toward target direction in parent-local space
    this._toHand.subVectors(this._handPos, this._shoulderPos);
    if (this._toHand.lengthSq() > 1e-6 && this._toTarget.lengthSq() > 1e-6) {
      this._toHand.normalize();
      this._toTarget.normalize();
      const dot = clamp(this._toHand.dot(this._toTarget), -1, 1);
      const angle = Math.acos(dot) * w;
      if (angle > 0.001) {
        this._axis.crossVectors(this._toHand, this._toTarget).normalize();
        if (this._axis.lengthSq() > 1e-6) {
          this._qDelta.setFromAxisAngle(this._axis, angle);
          if (upperarm.parent) {
            upperarm.parent.getWorldQuaternion(this._qParent);
            this._qInvParent.copy(this._qParent).invert();
            this._qDelta.premultiply(this._qInvParent).multiply(this._qParent);
          }
          upperarm.quaternion.premultiply(this._qDelta);
        }
      }
    }

    hand.updateWorldMatrix(true, false);
    hand.getWorldPosition(this._handPos);
    return {
      appliedWeight: w,
      handDistanceMeters: this._handPos.distanceTo(targetWorldPos),
      elbowBendRad: desiredBend,
    };
  }
}
