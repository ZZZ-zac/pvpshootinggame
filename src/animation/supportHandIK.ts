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
 * Phase 3 (WP 3.2): exact two-bone arm IK.
 *  - solve(): left support hand (upperarm_l -> lowerarm_l -> hand_l) -> forend, with an upward elbow arc
 *  - solveRight(): right trigger hand (upperarm_r -> lowerarm_r -> hand_r) -> pistol grip
 *
 * Unlike the previous partial-rotation version, the elbow flexion is the exact
 * law-of-cosines angle for the clamped shoulder->target distance, applied about
 * the animation's natural hinge axis (cross of the upper/forearm directions),
 * followed by an exact world-space delta-angle aim of the upper arm. The hand's
 * world orientation is preserved (weight-blended) so the grip stays on the
 * weapon axis. Post-bend matrix refresh is kept so the aim targets the post-bend
 * hand line. Zero per-frame heap allocations.
 */
export class SupportHandIKSolver {
  private readonly _shoulder = new THREE.Vector3();
  private readonly _elbow = new THREE.Vector3();
  private readonly _hand = new THREE.Vector3();
  private readonly _toTarget = new THREE.Vector3();
  private readonly _toHand = new THREE.Vector3();
  private readonly _u1 = new THREE.Vector3();
  private readonly _u2 = new THREE.Vector3();
  private readonly _upProjected = new THREE.Vector3();
  private readonly _axis = new THREE.Vector3();
  private readonly _qBend = new THREE.Quaternion();
  private readonly _qAim = new THREE.Quaternion();
  private readonly _qw = new THREE.Quaternion();
  private readonly _qId = new THREE.Quaternion();
  private readonly _q1 = new THREE.Quaternion();
  private readonly _q2a = new THREE.Quaternion();
  private readonly _q2old = new THREE.Quaternion();
  private readonly _qKeep = new THREE.Quaternion();
  private readonly _qTmp = new THREE.Quaternion();
  private readonly _qLocal = new THREE.Quaternion();

  /**
   * Pulls a target back toward the shoulder along the shoulder->target line when
   * it exceeds maxFraction of the arm's reach (keeps a slight elbow bend and
   * lets the support hand slide along the handguard instead of over-stretching).
   * Mutates `target` in place; returns true when clamped.
   */
  clampTargetToReach(
    upperarm: THREE.Bone | undefined,
    lowerarm: THREE.Bone | undefined,
    hand: THREE.Bone | undefined,
    target: THREE.Vector3,
    maxFraction = 0.92,
  ): boolean {
    if (!upperarm || !lowerarm || !hand) return false;
    upperarm.updateWorldMatrix(true, true);
    upperarm.getWorldPosition(this._shoulder);
    lowerarm.getWorldPosition(this._elbow);
    hand.getWorldPosition(this._hand);
    const reach = this._shoulder.distanceTo(this._elbow) + this._elbow.distanceTo(this._hand);
    this._toTarget.subVectors(target, this._shoulder);
    const d = this._toTarget.length();
    const maxD = reach * clamp(maxFraction, 0.3, 0.999);
    if (d <= maxD || d < 1e-6) return false;
    target.copy(this._shoulder).addScaledVector(this._toTarget.multiplyScalar(1 / d), maxD);
    return true;
  }

  solve(bones: SupportHandIKBones, targetWorldPos: THREE.Vector3, weight: number): SupportHandIKResult {
    return this.solveArm(bones.upperarmL, bones.lowerarmL, bones.handL, targetWorldPos, weight, -1, true);
  }

  solveRight(bones: RightHandIKBones, targetWorldPos: THREE.Vector3, weight: number): SupportHandIKResult {
    return this.solveArm(bones.upperarmR, bones.lowerarmR, bones.handR, targetWorldPos, weight, 1, false);
  }

  private solveArm(
    upperarm: THREE.Bone | undefined,
    lowerarm: THREE.Bone | undefined,
    hand: THREE.Bone | undefined,
    targetWorldPos: THREE.Vector3,
    weight: number,
    elbowSign: 1 | -1,
    curveElbowUp: boolean,
  ): SupportHandIKResult {
    const w = clamp(weight, 0, 1);
    if (!upperarm || !lowerarm || !hand || w <= 0.001) {
      return { appliedWeight: 0, handDistanceMeters: 0, elbowBendRad: 0 };
    }

    upperarm.updateWorldMatrix(true, true);
    upperarm.getWorldPosition(this._shoulder);
    lowerarm.getWorldPosition(this._elbow);
    hand.getWorldPosition(this._hand);

    const len1 = Math.max(0.01, this._shoulder.distanceTo(this._elbow));
    const len2 = Math.max(0.01, this._elbow.distanceTo(this._hand));
    const maxReach = (len1 + len2) * 0.995;
    const minReach = Math.abs(len1 - len2) + 0.01;

    this._toTarget.subVectors(targetWorldPos, this._shoulder);
    const rawDist = this._toTarget.length();
    if (rawDist < 1e-6) return { appliedWeight: w, handDistanceMeters: 0, elbowBendRad: 0 };
    const targetDist = clamp(rawDist, minReach, maxReach);
    this._toTarget.multiplyScalar(1 / rawDist);

    // 1) Exact elbow flexion (0 = straight) for the clamped distance.
    const cosElbow = clamp((len1 * len1 + len2 * len2 - targetDist * targetDist) / (2 * len1 * len2), -1, 1);
    const elbowAngle = Math.acos(cosElbow);
    const flexDesired = clamp(curveElbowUp ? elbowAngle : Math.PI - elbowAngle, 0.04, 2.45);
    this._u1.subVectors(this._elbow, this._shoulder).multiplyScalar(1 / len1);
    this._u2.subVectors(this._hand, this._elbow).multiplyScalar(1 / len2);
    const flexCurrent = Math.PI - Math.acos(clamp(this._u1.dot(this._u2), -1, 1));
    const bendDelta = (flexDesired - flexCurrent) * w;

    const lowerParent = lowerarm.parent ?? upperarm;
    lowerParent.getWorldQuaternion(this._q1);
    lowerarm.getWorldQuaternion(this._q2old);

    if (Math.abs(bendDelta) > 0.002) {
      if (curveElbowUp) {
        // Choose a vertical bend plane so the support elbow arcs upward while the
        // hand remains on the forend target. The right trigger arm keeps its natural hinge plane.
        this._upProjected.set(0, 1, 0).addScaledVector(this._toTarget, -this._toTarget.y);
        if (this._upProjected.lengthSq() > 1e-10) {
          this._axis.crossVectors(this._toTarget, this._upProjected);
        } else {
          this._axis.crossVectors(this._u1, this._u2);
        }
      } else {
        this._axis.crossVectors(this._u1, this._u2);
      }
      if (this._axis.lengthSq() < 1e-10) {
        // Straight arm: hinge about the upper arm's lateral axis, sign per side.
        this._axis.set(elbowSign, 0, 0).applyQuaternion(this._q1);
      }
      this._axis.normalize();
      this._qBend.setFromAxisAngle(this._axis, bendDelta);
      this._qLocal.copy(lowerarm.quaternion);
      this._qTmp.copy(this._q1).invert();
      lowerarm.quaternion
        .copy(this._qTmp)
        .multiply(this._qBend)
        .multiply(this._q1)
        .multiply(this._qLocal)
        .normalize();
    }

    // Post-bend refresh (required: the aim below targets the post-bend hand line).
    lowerarm.updateWorldMatrix(true, true);
    hand.getWorldPosition(this._hand);

    // 2) Exact delta-angle aim of the upper arm toward the target.
    this._toHand.subVectors(this._hand, this._shoulder);
    if (this._toHand.lengthSq() > 1e-8) {
      this._toHand.normalize();
      this._toTarget.normalize();
      this._qAim.setFromUnitVectors(this._toHand, this._toTarget);
      this._qw.copy(this._qId).slerp(this._qAim, w);
      const upperParent = upperarm.parent ?? upperarm;
      upperParent.getWorldQuaternion(this._q1);
      this._qLocal.copy(upperarm.quaternion);
      this._qTmp.copy(this._q1).invert();
      upperarm.quaternion
        .copy(this._qTmp)
        .multiply(this._qw)
        .multiply(this._q1)
        .multiply(this._qLocal)
        .normalize();
    }

    // 3) Hand: keep the pre-solve world orientation (weight-blended) so the grip
    //    axis does not twist with the upper arm.
    upperarm.updateWorldMatrix(true, true);
    const upperParent = upperarm.parent ?? upperarm;
    upperParent.getWorldQuaternion(this._q1);
    this._q2a.copy(this._q1).multiply(upperarm.quaternion).multiply(lowerarm.quaternion);
    this._qKeep.copy(this._q2a).invert().multiply(this._q2old);
    this._qw.copy(this._qId).slerp(this._qKeep, w);
    this._qLocal.copy(hand.quaternion);
    this._qTmp.copy(this._q2a).invert();
    hand.quaternion.copy(this._qTmp).multiply(this._qw).multiply(this._q2a).multiply(this._qLocal).normalize();
    hand.updateWorldMatrix(true, false);
    hand.getWorldPosition(this._hand);

    return {
      appliedWeight: w,
      handDistanceMeters: this._hand.distanceTo(targetWorldPos),
      elbowBendRad: flexDesired,
    };
  }
}
