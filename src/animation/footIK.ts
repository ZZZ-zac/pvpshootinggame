import * as THREE from 'three';

/**
 * Phase 3 (WP 3.1): analytic two-bone (thigh -> calf -> ankle) leg IK.
 *
 *  - Law-of-cosines knee bend driven by a pole vector taken from the animated
 *    knee, so knees never invert and keep their clip-authored swing direction.
 *  - World-space delta rotations premultiplied onto thigh / calf / foot, so the
 *    solve is exact for any weight (0 = pure animation, 1 = ankle on target).
 *  - Ramp normals: down-ray hits provide the surface normal; planted feet tilt
 *    to the slope (clamped) about the ankle.
 *  - Foot locking: when a sole lands, its ankle position is anchored in the
 *    root-yaw frame with hysteresis, removing stance-foot sliding during
 *    in-place locomotion clips while the body moves. Released on toe-off,
 *    over-extension, airborne, or when IK is suppressed.
 *
 * Works identically on the real GLB (units, scale 40) and mock skeletons
 * (meters, scale 1) by deriving every threshold from bind-pose metrics.
 */
export interface FootIKConfig {
  enabled: boolean;
  footOffsetUnits: number; // ball_l/r rest height (~0.0483 m * 40 ≈ 1.93 u)
  maxPelvisOffsetUnits: number;
  rayHeightAboveFoot: number;
  rayMaxDist: number;
  blendRate: number;
  /** Sole clearance (GLB units) below which a foot counts as planted (lock enter). */
  contactEnterUnits: number;
  /** Sole clearance (GLB units) above which a locked foot releases. */
  contactExitUnits: number;
  /** Maximum foot tilt when following ramp normals. */
  maxSlopeDeg: number;
  /** Lock blend rate (1/s). */
  lockBlendRate: number;
  footLock: boolean;
  slopeAlign: boolean;
}

export const defaultFootIKConfig = (): FootIKConfig => ({
  enabled: true,
  footOffsetUnits: 1.93,
  maxPelvisOffsetUnits: 8.0,
  rayHeightAboveFoot: 24.0,
  rayMaxDist: 48.0,
  blendRate: 12.0,
  contactEnterUnits: 1.6,
  contactExitUnits: 3.4,
  maxSlopeDeg: 38,
  lockBlendRate: 14.0,
  footLock: true,
  slopeAlign: true,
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
  leftLocked: boolean;
  rightLocked: boolean;
  leftWeight: number;
  rightWeight: number;
  slopeLeftRad: number;
  slopeRightRad: number;
}

interface GroundHit {
  y: number;
  nx: number;
  ny: number;
  nz: number;
  hit: boolean;
}

interface LegState {
  locked: boolean;
  armed: boolean;
  lockW: number;
  lockLocal: THREE.Vector3;
  localPrev: THREE.Vector3;
  hasPrev: boolean;
  soleDist: number;
  ankleSole: number;
  slopeRad: number;
  weight: number;
}

const makeLegState = (): LegState => ({
  locked: false,
  armed: true,
  lockW: 0,
  lockLocal: new THREE.Vector3(),
  localPrev: new THREE.Vector3(),
  hasPrev: false,
  soleDist: 0,
  ankleSole: 0,
  slopeRad: 0,
  weight: 0,
});

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export class FootIKSolver {
  readonly config: FootIKConfig;
  readonly telemetry: FootIKTelemetry = {
    leftGroundDist: 0,
    rightGroundDist: 0,
    pelvisOffsetY: 0,
    leftLocked: false,
    rightLocked: false,
    leftWeight: 0,
    rightWeight: 0,
    slopeLeftRad: 0,
    slopeRightRad: 0,
  };

  private readonly raycaster = new THREE.Raycaster();
  private readonly _rayOrigin = new THREE.Vector3();
  private readonly _rayDown = new THREE.Vector3(0, -1, 0);
  private readonly _hits: THREE.Intersection[] = [];
  private readonly _m3 = new THREE.Matrix3();
  private readonly _m4 = new THREE.Matrix4();
  private readonly _n = new THREE.Vector3();
  private readonly _up = new THREE.Vector3(0, 1, 0);

  private readonly gFoot: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, hit: false };
  private readonly gBall: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, hit: false };

  private readonly _H = new THREE.Vector3();
  private readonly _C = new THREE.Vector3();
  private readonly _F = new THREE.Vector3();
  private readonly _B = new THREE.Vector3();
  private readonly _T = new THREE.Vector3();
  private readonly _K = new THREE.Vector3();
  private readonly _lockWorld = new THREE.Vector3();
  private readonly _toT = new THREE.Vector3();
  private readonly _dir = new THREE.Vector3();
  private readonly _pole = new THREE.Vector3();
  private readonly _u1 = new THREE.Vector3();
  private readonly _u2 = new THREE.Vector3();
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _axis = new THREE.Vector3();
  private readonly _fwd = new THREE.Vector3(0, 0, -1);
  private readonly _rootPos = new THREE.Vector3();
  private readonly _rootQ = new THREE.Quaternion();
  private readonly _qYaw = new THREE.Quaternion();
  private readonly _qP = new THREE.Quaternion();
  private readonly _q1 = new THREE.Quaternion();
  private readonly _q1n = new THREE.Quaternion();
  private readonly _q2n = new THREE.Quaternion();
  private readonly _qLocal = new THREE.Quaternion();
  private readonly _qd1 = new THREE.Quaternion();
  private readonly _qd2 = new THREE.Quaternion();
  private readonly _qw = new THREE.Quaternion();
  private readonly _qTmp = new THREE.Quaternion();
  private readonly _qSlope = new THREE.Quaternion();
  private readonly _qId = new THREE.Quaternion();
  private readonly _e = new THREE.Euler(0, 0, 0, 'YXZ');

  private root: THREE.Object3D | null = null;
  private bonesBound = false;
  private footRestYUnits = 4.91;
  private ballRestYUnits = 1.93;
  private unitScale = 1; // GLB authored units -> skeleton units (1 for the real GLB)
  private readonly pelvisUpLocal = new THREE.Vector3(0, 1, 0);
  private pelvisUnitsToLocal = 1 / 40;
  private smoothedPelvisOffset = 0;
  private activeWeight = 1;
  private rootYaw = 0;

  private readonly legL: LegState = makeLegState();
  private readonly legR: LegState = makeLegState();

  constructor(config?: Partial<FootIKConfig>) {
    this.config = { ...defaultFootIKConfig(), ...config };
  }

  /**
   * Captures exact bind-pose ankle/ball sole clearances, leg segment lengths,
   * pelvis up-axis and unit scale so the solver behaves identically on the
   * real GLB and on mock skeletons.
   */
  bindBones(root: THREE.Object3D, bones: FootIKBones): void {
    this.bonesBound = true;
    this.root = root;
    root.updateMatrixWorld(true);
    root.getWorldPosition(this._H);
    const rootY = this._H.y;

    if (bones.footL) {
      bones.footL.getWorldPosition(this._F);
      this.footRestYUnits = Math.max(0.01, this._F.y - rootY);
    }
    if (bones.ballL) {
      bones.ballL.getWorldPosition(this._B);
      this.ballRestYUnits = Math.max(0.005, this._B.y - rootY);
    } else {
      this.ballRestYUnits = Math.min(this.config.footOffsetUnits, this.footRestYUnits);
    }
    // Real GLB ankle height is 4.91 u; use it to scale all tuning thresholds.
    this.unitScale = clamp(this.footRestYUnits / 4.91, 0.01, 4);

    if (bones.pelvis && bones.pelvis.parent) {
      bones.pelvis.parent.getWorldQuaternion(this._qP);
      this._qP.invert();
      this.pelvisUpLocal.set(0, 1, 0).applyQuaternion(this._qP).normalize();
      bones.pelvis.parent.getWorldScale(this._H);
      this.pelvisUnitsToLocal = 1 / Math.max(1e-4, Math.abs(this._H.y));
    } else {
      this.pelvisUpLocal.set(0, 1, 0);
      this.pelvisUnitsToLocal = 1;
    }
  }

  /** Clears locks and fades IK out (used for knockdown/get-up poses). */
  suspend(delta: number): void {
    this.setActiveWeight(0, delta);
    this.smoothedPelvisOffset *= Math.exp(-this.config.blendRate * Math.max(0, delta));
    this.releaseLeg(this.legL);
    this.releaseLeg(this.legR);
    this.telemetry.pelvisOffsetY = this.smoothedPelvisOffset;
    this.telemetry.leftLocked = false;
    this.telemetry.rightLocked = false;
    this.telemetry.leftWeight = 0;
    this.telemetry.rightWeight = 0;
  }

  private releaseLeg(state: LegState): void {
    state.locked = false;
    state.armed = true;
    state.hasPrev = false;
  }

  private setActiveWeight(target: number, delta: number): void {
    const k = 1 - Math.exp(-this.config.blendRate * Math.max(0, delta));
    this.activeWeight += (target - this.activeWeight) * k;
  }

  private sampleGround(
    x: number,
    z: number,
    refY: number,
    colliders: readonly THREE.Object3D[],
    fallbackGroundY: number,
    out: GroundHit,
  ): void {
    out.y = fallbackGroundY;
    out.nx = 0;
    out.ny = 1;
    out.nz = 0;
    out.hit = false;
    if (colliders.length === 0) return;
    this._rayOrigin.set(x, refY + this.config.rayHeightAboveFoot, z);
    this.raycaster.set(this._rayOrigin, this._rayDown);
    this.raycaster.near = 0;
    this.raycaster.far = this.config.rayHeightAboveFoot + this.config.rayMaxDist;
    this._hits.length = 0;
    this.raycaster.intersectObjects(colliders as THREE.Object3D[], false, this._hits);
    const maxWalkableY = fallbackGroundY + this.config.maxPelvisOffsetUnits;
    for (let i = 0; i < this._hits.length; i++) {
      const h = this._hits[i];
      if (h.point.y > maxWalkableY) continue;
      out.y = h.point.y;
      out.hit = true;
      if (h.face) {
        h.object.updateWorldMatrix(true, false);
        this._m4.extractRotation(h.object.matrixWorld);
        this._n.copy(h.face.normal).applyMatrix3(this._m3.setFromMatrix4(this._m4));
        const nl = this._n.length();
        if (nl > 1e-6) {
          this._n.multiplyScalar(1 / nl);
          if (this._n.y < 0) this._n.negate();
          out.nx = this._n.x;
          out.ny = this._n.y;
          out.nz = this._n.z;
        }
      }
      break;
    }
  }

  update(
    delta: number,
    bones: FootIKBones,
    colliders: readonly THREE.Object3D[],
    fallbackGroundY: number,
    airborne: boolean,
  ): FootIKTelemetry {
    if (!this.bonesBound && bones.pelvis) {
      let r: THREE.Object3D = bones.pelvis;
      while (r.parent && r.parent.type !== 'Scene') r = r.parent;
      this.bindBones(r, bones);
    }
    const dt = clamp(delta, 1e-4, 0.05);
    const active = this.config.enabled && !airborne;
    this.setActiveWeight(active ? 1 : 0, dt);
    if (!active || this.activeWeight < 0.001) {
      this.releaseLeg(this.legL);
      this.releaseLeg(this.legR);
      this.legL.lockW *= Math.exp(-this.config.lockBlendRate * dt);
      this.legR.lockW *= Math.exp(-this.config.lockBlendRate * dt);
    }

    // Root frame (position + yaw) used for world-anchored foot locks.
    if (this.root) {
      this.root.getWorldPosition(this._rootPos);
      this.root.getWorldQuaternion(this._rootQ);
      this._e.setFromQuaternion(this._rootQ, 'YXZ');
      this.rootYaw = this._e.y;
      this._qYaw.setFromAxisAngle(this._up, this.rootYaw);
      this._fwd.set(0, 0, -1).applyQuaternion(this._qYaw);
    } else {
      this._rootPos.set(0, 0, 0);
      this.rootYaw = 0;
      this._qYaw.identity();
      this._fwd.set(0, 0, -1);
    }

    // Pre-sample both feet for the pelvis slope/step offset.
    const maxOff = this.config.maxPelvisOffsetUnits;
    let dL = 0;
    let dR = 0;
    let validL = false;
    let validR = false;
    if (this.activeWeight > 0.001) {
      if (bones.footL) {
        bones.footL.getWorldPosition(this._F);
        this.sampleGround(this._F.x, this._F.z, this._F.y, colliders, fallbackGroundY, this.gFoot);
        dL = this.gFoot.y - fallbackGroundY;
        validL = dL >= -maxOff && dL <= maxOff;
      }
      if (bones.footR) {
        bones.footR.getWorldPosition(this._F);
        this.sampleGround(this._F.x, this._F.z, this._F.y, colliders, fallbackGroundY, this.gFoot);
        dR = this.gFoot.y - fallbackGroundY;
        validR = dR >= -maxOff && dR <= maxOff;
      }
    }
    let targetPelvisY = 0;
    if (validL && validR) targetPelvisY = Math.min(dL, dR);
    else if (validL) targetPelvisY = dL;
    else if (validR) targetPelvisY = dR;
    targetPelvisY = clamp(targetPelvisY, -maxOff, maxOff);

    const k = 1 - Math.exp(-this.config.blendRate * dt);
    this.smoothedPelvisOffset += (targetPelvisY - this.smoothedPelvisOffset) * k;
    if (Math.abs(this.smoothedPelvisOffset) < 0.001) this.smoothedPelvisOffset = 0;
    this.telemetry.pelvisOffsetY = this.smoothedPelvisOffset;

    if (bones.pelvis && this.smoothedPelvisOffset !== 0) {
      bones.pelvis.position.addScaledVector(this.pelvisUpLocal, this.smoothedPelvisOffset * this.pelvisUnitsToLocal);
    }

    if (this.activeWeight <= 0.001) {
      this.telemetry.leftGroundDist = 0;
      this.telemetry.rightGroundDist = 0;
      this.telemetry.leftWeight = 0;
      this.telemetry.rightWeight = 0;
      this.telemetry.leftLocked = false;
      this.telemetry.rightLocked = false;
      return this.telemetry;
    }

    const wl = this.solveLeg(bones.thighL, bones.calfL, bones.footL, bones.ballL, this.legL, colliders, fallbackGroundY, dt);
    const wr = this.solveLeg(bones.thighR, bones.calfR, bones.footR, bones.ballR, this.legR, colliders, fallbackGroundY, dt);
    this.telemetry.leftGroundDist = this.legL.soleDist;
    this.telemetry.rightGroundDist = this.legR.soleDist;
    this.telemetry.leftLocked = this.legL.locked;
    this.telemetry.rightLocked = this.legR.locked;
    this.telemetry.leftWeight = wl;
    this.telemetry.rightWeight = wr;
    this.telemetry.slopeLeftRad = this.legL.slopeRad;
    this.telemetry.slopeRightRad = this.legR.slopeRad;
    return this.telemetry;
  }

  /** Exact analytic two-bone solve for one leg; returns the applied weight. */
  private solveLeg(
    thigh: THREE.Bone | undefined,
    calf: THREE.Bone | undefined,
    foot: THREE.Bone | undefined,
    ball: THREE.Bone | undefined,
    state: LegState,
    colliders: readonly THREE.Object3D[],
    fallbackGroundY: number,
    dt: number,
  ): number {
    if (!thigh || !calf || !foot) {
      state.locked = false;
      state.weight = 0;
      state.soleDist = 0;
      return 0;
    }
    const w = this.activeWeight;
    state.weight = w;
    const scale = this.unitScale;

    // Refresh the leg subtree from the just-updated pelvis / hips.
    thigh.updateWorldMatrix(true, true);
    thigh.getWorldPosition(this._H);
    calf.getWorldPosition(this._C);
    foot.getWorldPosition(this._F);
    const hasBall = Boolean(ball);
    if (ball) ball.getWorldPosition(this._B);
    const L1 = Math.max(0.01, this._H.distanceTo(this._C));
    const L2 = Math.max(0.01, this._C.distanceTo(this._F));

    this.sampleGround(this._F.x, this._F.z, this._F.y, colliders, fallbackGroundY, this.gFoot);
    const bx = hasBall ? this._B.x : this._F.x;
    const bz = hasBall ? this._B.z : this._F.z;
    this.sampleGround(bx, bz, this._F.y, colliders, fallbackGroundY, this.gBall);

    const ankleSole = this._F.y - (this.gFoot.y + this.footRestYUnits);
    state.ankleSole = ankleSole;
    let sole = ankleSole;
    if (hasBall) sole = Math.min(sole, this._B.y - (this.gBall.y + this.ballRestYUnits));
    state.soleDist = sole;

    // Ramp normal: blend ankle + ball surface normals, clamp slope angle.
    const blendHit = this.gFoot.hit && this.gBall.hit;
    this._n.set(
      blendHit ? this.gFoot.nx + this.gBall.nx : this.gFoot.nx,
      blendHit ? this.gFoot.ny + this.gBall.ny : this.gFoot.ny,
      blendHit ? this.gFoot.nz + this.gBall.nz : this.gFoot.nz,
    );
    const nl = this._n.length();
    if (nl < 1e-6) this._n.set(0, 1, 0);
    else this._n.multiplyScalar(1 / nl);
    let slope = Math.acos(clamp(this._n.y, -1, 1));
    const maxSlope = (this.config.maxSlopeDeg * Math.PI) / 180;
    if (slope > maxSlope) {
      this._axis.set(this._n.z, 0, -this._n.x);
      if (this._axis.lengthSq() < 1e-10) this._axis.set(1, 0, 0);
      this._axis.normalize();
      this._n.set(0, 1, 0).applyAxisAngle(this._axis, maxSlope);
      slope = maxSlope;
    }
    state.slopeRad = slope;

    // Contact: low ankle + (moving backward in the root frame, i.e. the in-place
    // clip's stance) or simply at ground level. Ball clearance is excluded so
    // ramp penetration cannot hold the lock open, and is fixed by slope tilt.
    const enter = this.config.contactEnterUnits * scale;
    this._lockWorld.subVectors(this._F, this._rootPos).applyQuaternion(this._qTmp.copy(this._qYaw).invert());
    let stanceVelZ = 0;
    if (state.hasPrev) {
      stanceVelZ = (this._lockWorld.z - state.localPrev.z) / dt;
    }
    state.localPrev.copy(this._lockWorld);
    state.hasPrev = true;
    const lowAnkle = ankleSole < enter;
    const contact = (lowAnkle && stanceVelZ > 8 * scale) || ankleSole < enter * 0.5;

    // Ankle target: never below ground; anchored while locked.
    this._T.copy(this._F);
    const floorY = this.gFoot.y + this.footRestYUnits;
    if (this._T.y < floorY) this._T.y = floorY;

    // Only plant when the foot is near/under the body (can be held to toe-off).
    const plantable = Math.hypot(this._F.x - this._H.x, this._F.z - this._H.z) < L1 + L2;
    const hipDist = this._H.distanceTo(this._F);
    if (this.config.footLock && contact && !state.locked && state.armed && plantable && hipDist < (L1 + L2) * 0.985) {
      // Plant: world-anchor the current ankle XZ (target == animated ankle now,
      // so snapping lockW in is pop-free).
      state.locked = true;
      state.lockLocal.copy(this._F);
      state.lockW = 1;
    }
    if (state.locked) {
      this._lockWorld.copy(state.lockLocal);
      const reach = this._lockWorld.distanceTo(this._H);
      const driftX = this._lockWorld.x - this._rootPos.x;
      const driftZ = this._lockWorld.z - this._rootPos.z;
      const rootDrift = Math.hypot(driftX, driftZ);
      if (!contact || reach > (L1 + L2) * 0.998 || rootDrift > (L1 + L2) * 0.55) {
        state.locked = false;
        // Over-extension release: wait for a fresh footfall before re-planting.
        if (contact) state.armed = false;
      }
    }
    const lk = 1 - Math.exp(-this.config.lockBlendRate * dt);
    state.lockW += ((state.locked ? 1 : 0) - state.lockW) * lk;
    if (state.lockW < 0.001) state.lockW = 0;
    if (state.lockW > 0) {
      this._T.x += (state.lockLocal.x - this._T.x) * state.lockW;
      this._T.z += (state.lockLocal.z - this._T.z) * state.lockW;
    }

    // Two-bone analytic solve.
    this._toT.subVectors(this._T, this._H);
    const rawDist = this._toT.length();
    if (rawDist < 1e-6) return w;
    const minReach = Math.abs(L1 - L2) + 1e-3 * scale;
    const maxReach = (L1 + L2) * 0.998;
    const d = clamp(rawDist, minReach, maxReach);
    this._dir.copy(this._toT).multiplyScalar(1 / rawDist);

    // Pole vector: animated knee offset perpendicular to hip->target.
    this._pole.subVectors(this._C, this._H);
    this._pole.addScaledVector(this._dir, -this._pole.dot(this._dir));
    if (this._pole.lengthSq() < (0.05 * L1) * (0.05 * L1)) {
      this._pole.copy(this._fwd);
      this._pole.addScaledVector(this._dir, -this._pole.dot(this._dir));
      if (this._pole.lengthSq() < 1e-8) {
        this._axis.set(1, 0, 0);
        this._pole.crossVectors(this._dir, this._axis);
        if (this._pole.lengthSq() < 1e-8) this._pole.set(0, 0, 1);
      }
    }
    this._pole.normalize();

    const cosA = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    this._K.copy(this._H).addScaledVector(this._dir, L1 * cosA).addScaledVector(this._pole, L1 * sinA);
    this._u1.subVectors(this._K, this._H).normalize();
    this._u2.subVectors(this._T, this._K);
    if (this._u2.lengthSq() < 1e-10) this._u2.copy(this._dir);
    else this._u2.normalize();
    this._v1.subVectors(this._C, this._H).normalize();
    this._v2.subVectors(this._F, this._C).normalize();

    // Thigh: world delta qd1 (weighted), local = inv(QP) * qw * QP * local.
    this._qd1.setFromUnitVectors(this._v1, this._u1);
    this._qw.copy(this._qId).slerp(this._qd1, w);
    const thighParent = thigh.parent ?? thigh;
    thighParent.getWorldQuaternion(this._qP);
    this._q1.copy(this._qP).multiply(thigh.quaternion);
    this._qLocal.copy(thigh.quaternion);
    this._qTmp.copy(this._qP).invert();
    thigh.quaternion.copy(this._qTmp).multiply(this._qw).multiply(this._qP).multiply(this._qLocal).normalize();
    this._q1n.copy(this._qw).multiply(this._q1);

    // Calf: desired world dir after the thigh rotation, then exact delta qd2.
    this._v2.applyQuaternion(this._qw);
    this._qd2.setFromUnitVectors(this._v2, this._u2);
    this._qw.copy(this._qId).slerp(this._qd2, w);
    this._qLocal.copy(calf.quaternion);
    calf.quaternion.copy(this._q1n).invert().multiply(this._qw).multiply(this._q1n).multiply(this._qLocal).normalize();
    this._q2n.copy(this._qw).multiply(this._q1n);

    // Foot: keep the clip-authored world orientation, tilt to the ramp normal
    // while the ankle is near its contact height (even mid-stride on ramps).
    const slopePlant = clamp(1 - Math.max(0, ankleSole - enter) / (4 * scale), 0, 1);
    const slopeW = this.config.slopeAlign ? w * slopePlant : 0;
    if (slopeW > 0.001 && slope > 0.01) {
      this._axis.set(this._n.z, 0, -this._n.x);
      if (this._axis.lengthSq() < 1e-10) this._axis.set(1, 0, 0);
      else this._axis.normalize();
      this._qSlope.setFromAxisAngle(this._axis, slope * slopeW);
    } else {
      this._qSlope.identity();
    }
    this._qLocal.copy(foot.quaternion);
    foot.quaternion.copy(this._q2n).invert().multiply(this._qSlope).multiply(this._q2n).multiply(this._qLocal).normalize();
    foot.updateMatrixWorld(true);

    // Post-solve sole clearance for telemetry.
    foot.getWorldPosition(this._F);
    this.sampleGround(this._F.x, this._F.z, this._F.y, colliders, fallbackGroundY, this.gFoot);
    let postSole = this._F.y - (this.gFoot.y + this.footRestYUnits);
    if (hasBall && ball) {
      ball.getWorldPosition(this._B);
      this.sampleGround(this._B.x, this._B.z, this._B.y, colliders, fallbackGroundY, this.gBall);
      postSole = Math.min(postSole, this._B.y - (this.gBall.y + this.ballRestYUnits));
    }
    state.soleDist = postSole;
    return w;
  }
}
