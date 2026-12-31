import * as THREE from 'three';

/**
 * Phase 3 (WP 3.2): decoupled right-shoulder TP weapon mount.
 *
 * The third-person weapon is seated from the animated shoulder (clavicle_r,
 * falling back to upperarm_r) plus the bind-pose hand-to-shoulder gap and the
 * per-weapon shoulder-pocket offset, instead of being glued to the animated
 * right hand. It therefore follows chest / crouch / lean motion but ignores
 * arm swing, and its orientation follows the player's aim (partial yaw follow
 * of the body heading + pitch) with a critically-damped recoil kick and the
 * FP sway/breath/look-lag/landing-dip outputs. At low IK weight (equip /
 * unequip / reload hand-offs) it blends back to the legacy hand-follow seat.
 */
export interface WeaponMountBones {
  clavicleR?: THREE.Bone;
  upperarmR?: THREE.Bone;
  handR?: THREE.Bone;
}

export interface WeaponMountSway {
  breathRotX: number;
  breathRotY: number;
  breathPosX: number;
  breathPosY: number;
  bobPosX: number;
  bobPosY: number;
  lagRotX: number;
  lagRotY: number;
  landDipY: number;
}

export interface WeaponMountInput {
  weaponId: string;
  /** Player look yaw (world, radians). */
  yawRad: number;
  /** Aim pitch (radians, + = up, matches player.pitch). */
  pitchRad: number;
  /** WeaponAnimatorOutput.recoilOffset (FP units: x = pitch rad, z = back offset). */
  recoil: { x: number; z: number };
  sway?: WeaponMountSway | null;
  /** Frame delta (s). */
  delta: number;
  /** WeaponAnimator support-hand IK weight (1 = fully shouldered). */
  weight: number;
  /**
   * WP 4.2 aim convergence (world space): after the base aim orientation, the muzzle
   * is slerped toward this point so the TP weapon visually points where traceShot()
   * actually aims (the camera ray). `weight` 0 disables. traceShot() is not affected.
   */
  converge?: { point: THREE.Vector3; weight: number } | null;
}

/**
 * Grip-origin pocket offsets RELATIVE TO THE ANIMATED RIGHT SHOULDER
 * (clavicle_r origin, root-local units). Derived from the held rifle_idle pose:
 * (old hand-relative pocket) + (holding-pose hand - shoulder gap), so the
 * shouldered look matches the previous seat while no longer following the hand.
 */
export const TP_POCKET_OFFSETS: Record<string, readonly [number, number, number]> = {
  awp: [9.3, -4.4, -10.4],
  ak47: [9.9, -4.4, -10.4],
  m4a1: [9.9, -4.4, -10.4],
  m4a4: [9.9, -4.4, -10.4],
  deagle: [5.1, -5.8, -10.4],
};

/** Legacy hand-follow pockets (equip / unequip / reload hand-offs, IK weight < 1). */
export const TP_HAND_POCKET_OFFSETS: Record<string, readonly [number, number, number]> = {
  awp: [4.2, 3.0, 0.5],
  ak47: [4.8, 3.0, 0.5],
  m4a1: [4.8, 3.0, 0.5],
  m4a4: [4.8, 3.0, 0.5],
  deagle: [0.0, 1.6, 0.5],
};

export const TP_LOCAL_YAW: Record<string, number> = {
  awp: -0.09,
  ak47: -0.08,
  m4a1: -0.08,
  m4a4: -0.08,
  deagle: -0.04,
};

const wrapAngle = (a: number): number => {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
};

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

const UP_Y = new THREE.Vector3(0, 1, 0);

export class WeaponMountSolver {
  readonly config = {
    /** Fraction of body-vs-look yaw error the weapon takes (rest is spine twist). */
    yawFollow: 0.85,
    /** FP sway positions are authored in metres-equivalent units; ×40 = character units. */
    swayPosScale: 40,
    recoilPitchScale: 0.8,
    recoilBackScale: 40,
    recoilStiffness: 160,
    recoilDamping: 19,
    pitchClampRad: 1.15,
    /** Time constant (s) of the muzzle -> converge-point slerp. */
    convergeTau: 0.045,
  };

  /** Last applied root-local mount (for telemetry / dev tools). */
  readonly mountLocal = new THREE.Vector3();
  readonly telemetry = { handErrorR: 0, handErrorL: 0, kickPitch: 0, kickBack: 0, blendedHandSeat: 0 };

  private bound = false;
  private readonly _s = new THREE.Vector3();
  private readonly _h = new THREE.Vector3();
  private readonly _q = new THREE.Quaternion();
  private readonly _e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _mw = new THREE.Vector3();
  private readonly _cdir = new THREE.Vector3();
  private readonly _cm = new THREE.Matrix4();
  private readonly _ql = new THREE.Quaternion();
  private readonly _qp = new THREE.Quaternion();
  private readonly _qbase = new THREE.Quaternion();
  private readonly _handWorldQ = new THREE.Quaternion();
  private readonly _handLocalQ = new THREE.Quaternion();
  private readonly _rootInvQ = new THREE.Quaternion();
  private readonly _actionRotOffset = new THREE.Quaternion();
  private readonly _actionRotQ = new THREE.Quaternion();
  private actionRotOffsetValid = false;
  private actionRotOffsetWeaponId = '';
  private wasInHandAction = false;
  /** Persistent converged orientation (parent-local); chases the aim ray. */
  private readonly convQ = new THREE.Quaternion();
  private convActive = false;
  private kickPitch = 0;
  private kickVelPitch = 0;
  private kickBack = 0;
  private kickVelBack = 0;

  bindBones(root: THREE.Object3D, bones: WeaponMountBones): void {
    const shoulder = bones.clavicleR ?? bones.upperarmR;
    if (!shoulder || !bones.handR) return;
    root.updateMatrixWorld(true);
    shoulder.getWorldPosition(this._s);
    root.worldToLocal(this._s);
    this.bound = true;
  }

  reset(): void {
    this.kickPitch = 0;
    this.kickVelPitch = 0;
    this.kickBack = 0;
    this.kickVelBack = 0;
    this.convActive = false;
    this.actionRotOffsetValid = false;
    this.wasInHandAction = false;
  }

  update(
    root: THREE.Object3D,
    bones: WeaponMountBones,
    rifle: THREE.Object3D,
    input: WeaponMountInput,
  ): void {
    if (!this.bound) this.bindBones(root, bones);
    const shoulder = bones.clavicleR ?? bones.upperarmR;
    if (!this.bound || !shoulder) return;
    const dt = clamp(input.delta, 1e-4, 1 / 30);
    const w = clamp(input.weight, 0, 1);
    const id = input.weaponId;
    const pocket = TP_POCKET_OFFSETS[id] ?? TP_POCKET_OFFSETS.ak47;
    const localYaw = TP_LOCAL_YAW[id] ?? -0.08;

    // Recoil springs (critically damped, driven by the FP recoil offsets).
    const targetPitch = input.recoil.x * this.config.recoilPitchScale;
    const targetBack = input.recoil.z * this.config.recoilBackScale;
    const st = this.config.recoilStiffness;
    const dp = this.config.recoilDamping;
    this.kickVelPitch += ((targetPitch - this.kickPitch) * st - this.kickVelPitch * dp) * dt;
    this.kickPitch += this.kickVelPitch * dt;
    this.kickVelBack += ((targetBack - this.kickBack) * st - this.kickVelBack * dp) * dt;
    this.kickBack += this.kickVelBack * dt;

    shoulder.updateWorldMatrix(true, false);
    shoulder.getWorldPosition(this._s);
    root.worldToLocal(this._s);

    const sw = input.sway ?? null;
    const swayPX = sw ? (sw.breathPosX + sw.bobPosX) * this.config.swayPosScale : 0;
    const swayPY = sw ? (sw.breathPosY + sw.bobPosY + sw.landDipY) * this.config.swayPosScale : 0;
    const swayRX = sw ? sw.breathRotX + sw.lagRotX : 0;
    const swayRY = sw ? sw.breathRotY + sw.lagRotY : 0;

    // Shoulder seat (fixed shoulder-relative pocket: decoupled from hand/arm swing).
    const sx = this._s.x + pocket[0] + swayPX;
    const sy = this._s.y + pocket[1] + swayPY;
    const sz = this._s.z + pocket[2] + this.kickBack;

    // Legacy hand-follow seat (equip / unequip / low-weight hand-offs).
    let hx = sx;
    let hy = sy;
    let hz = sz;
    let hasHandActionPose = false;
    if (w < 0.999 && bones.handR) {
      const hp = TP_HAND_POCKET_OFFSETS[id] ?? TP_HAND_POCKET_OFFSETS.ak47;
      bones.handR.updateWorldMatrix(true, false);
      bones.handR.getWorldPosition(this._h);
      root.worldToLocal(this._h);
      hx = this._h.x + hp[0];
      hy = this._h.y + hp[1];
      hz = this._h.z + hp[2];
      bones.handR.getWorldQuaternion(this._handWorldQ);
      root.getWorldQuaternion(this._rootInvQ).invert();
      this._handLocalQ.multiplyQuaternions(this._rootInvQ, this._handWorldQ);
      hasHandActionPose = true;
    }
    const b = w;
    this.mountLocal.set(sx * b + hx * (1 - b), sy * b + hy * (1 - b), sz * b + hz * (1 - b));
    rifle.position.copy(this.mountLocal);

    root.getWorldQuaternion(this._q);
    this._e.setFromQuaternion(this._q, 'YXZ');
    const aimYawErr = wrapAngle(input.yawRad - this._e.y) * this.config.yawFollow;
    const maxP = this.config.pitchClampRad;
    const pitch = clamp(input.pitchRad + this.kickPitch + swayRX, -maxP, maxP) * b;
    const yaw = (aimYawErr + localYaw + swayRY) * b;
    this._e.set(pitch, yaw, 0, 'YXZ');
    this._qbase.setFromEuler(this._e);
    if (hasHandActionPose) {
      if (!this.actionRotOffsetValid || this.actionRotOffsetWeaponId !== id || !this.wasInHandAction) {
        // Preserve the current aimed seat on the first hand-follow frame, then carry that
        // calibration with the animated hand through equip / reload / bolt / holster clips.
        this._actionRotOffset.copy(this._handLocalQ).invert().multiply(this._qbase);
        this.actionRotOffsetValid = true;
        this.actionRotOffsetWeaponId = id;
      }
      this.wasInHandAction = true;
      this._actionRotQ.multiplyQuaternions(this._handLocalQ, this._actionRotOffset);
      rifle.quaternion.copy(this._actionRotQ).slerp(this._qbase, b);
    } else {
      this.wasInHandAction = false;
      rifle.quaternion.copy(this._qbase);
    }
    rifle.updateMatrixWorld(true);

    // WP 4.2: converge the muzzle onto the camera aim ray (world point).
    // convQ persists across frames (a per-frame slerp from the base pose would
    // only ever reach k x the angular error and never settle).
    const conv = input.converge;
    let converged = false;
    if (conv) {
      rifle.getWorldPosition(this._mw);
      this._cdir.subVectors(conv.point, this._mw);
      if (this._cdir.lengthSq() > 1e-6) {
        this._cm.lookAt(this._mw, conv.point, UP_Y); // object -Z -> target
        this._ql.setFromRotationMatrix(this._cm);
        root.getWorldQuaternion(this._qp).invert();
        this._ql.premultiply(this._qp); // world -> parent-local
        this._qbase.copy(rifle.quaternion);
        if (!this.convActive) {
          this.convQ.copy(this._qbase);
          this.convActive = true;
        }
        const k = 1 - Math.exp(-dt / Math.max(1e-3, this.config.convergeTau));
        this.convQ.slerp(this._ql, k);
        rifle.quaternion.copy(this._qbase).slerp(this.convQ, clamp(conv.weight, 0, 1));
        rifle.updateMatrixWorld(true);
        converged = true;
      }
    }
    if (!converged) this.convActive = false;

    this.telemetry.kickPitch = this.kickPitch;
    this.telemetry.kickBack = this.kickBack;
    this.telemetry.blendedHandSeat = 1 - b;
  }
}

/** Pistol-grip IK targets (weapon-local units). */
export const TP_GRIP_TARGETS: Record<string, readonly [number, number, number]> = {
  awp: [0, -2.1, -0.5],
  ak47: [0, -2.2, -0.5],
  m4a1: [0, -1.9, -0.4],
  m4a4: [0, -2.0, -0.4],
  deagle: [0, -1.8, -0.5],
};

/** Support (forend) IK targets (weapon-local units). */
export const TP_FOREND_TARGETS: Record<string, readonly [number, number, number]> = {
  awp: [-0.2, -0.5, -18.0],
  ak47: [-0.2, -0.4, -15.5],
  m4a1: [-0.2, -0.4, -15.5],
  m4a4: [-0.2, -0.4, -15.5],
  deagle: [-0.5, -1.2, -1.5],
};

export interface WeaponIKBones {
  upperarmR?: THREE.Bone;
  lowerarmR?: THREE.Bone;
  handR?: THREE.Bone;
  upperarmL?: THREE.Bone;
  lowerarmL?: THREE.Bone;
  handL?: THREE.Bone;
}

/** Minimal structural type of SupportHandIKSolver used here (avoids an import cycle). */
interface DualHandSolver {
  solve(bones: { upperarmL?: THREE.Bone; lowerarmL?: THREE.Bone; handL?: THREE.Bone; handR?: THREE.Bone }, target: THREE.Vector3, weight: number): unknown;
  solveRight(bones: { upperarmR?: THREE.Bone; lowerarmR?: THREE.Bone; handR?: THREE.Bone }, target: THREE.Vector3, weight: number): unknown;
  clampTargetToReach(upperarm: THREE.Bone | undefined, lowerarm: THREE.Bone | undefined, hand: THREE.Bone | undefined, target: THREE.Vector3, maxFraction?: number): boolean;
}

const _gripT = new THREE.Vector3();
const _foreT = new THREE.Vector3();

/**
 * Order-preserving dual-hand IK: right hand -> pistol grip, then the support
 * target is reach-clamped and the left hand -> forend. Call AFTER the weapon
 * mount has written & updated the rifle's world matrix.
 */
export function applyWeaponDualHandIK(
  ik: DualHandSolver,
  bones: WeaponIKBones,
  rifle: THREE.Object3D,
  weaponId: string,
  weight: number,
): void {
  const g = TP_GRIP_TARGETS[weaponId] ?? TP_GRIP_TARGETS.ak47;
  _gripT.set(g[0], g[1], g[2]);
  rifle.localToWorld(_gripT);
  ik.solveRight({ upperarmR: bones.upperarmR, lowerarmR: bones.lowerarmR, handR: bones.handR }, _gripT, weight);
  const f = TP_FOREND_TARGETS[weaponId] ?? TP_FOREND_TARGETS.ak47;
  _foreT.set(f[0], f[1], f[2]);
  rifle.localToWorld(_foreT);
  ik.clampTargetToReach(bones.upperarmL, bones.lowerarmL, bones.handL, _foreT, 0.92);
  ik.solve(
    { upperarmL: bones.upperarmL, lowerarmL: bones.lowerarmL, handL: bones.handL, handR: bones.handR },
    _foreT,
    weight,
  );
}
