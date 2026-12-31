import * as THREE from 'three';

export type WeaponAnimId = 'sniper' | 'rifle';

export type WeaponAnimState =
  | 'UNEQUIPPED'
  | 'EQUIPPING'
  | 'IDLE'
  | 'ADS'
  | 'FIRING'
  | 'BOLTING'
  | 'RELOADING'
  | 'UNEQUIPPING';

export interface WeaponMountOffset {
  position: [number, number, number]; // meters in hand_r local space
  rotation: [number, number, number]; // euler XYZ radians in hand_r local space
  adsPosition: [number, number, number]; // eye-level ADS offset (FP viewmodel)
  supportGripLocal: [number, number, number]; // left-hand IK target in weapon local space (meters)
}

/**
 * Per-weapon hand_r local mount offsets (meters / radians).
 * Character .glb has NO weapon sockets; rifle/sniper mount from hand_r.
 */
export const WEAPON_MOUNT_OFFSETS: Record<WeaponAnimId, WeaponMountOffset> = {
  sniper: {
    position: [0.02, -0.02, 0.34],
    rotation: [0.0, 0.0, 0.0],
    adsPosition: [-20.0, 10.6, 8.0],
    supportGripLocal: [0.0, -0.02, 0.35],
  },
  rifle: {
    position: [0.015, -0.015, 0.24],
    rotation: [0.0, 0.0, 0.0],
    adsPosition: [-20.0, 11.2, 6.0],
    supportGripLocal: [0.0, -0.02, 0.275],
  },
};

export interface WeaponSpec {
  equipDuration: number;
  unequipDuration: number;
  adsDuration: number;
  fireDuration: number;
  boltDuration: number;
  reloadDuration: number;
  fireInterval: number; // seconds between shots (auto RPM or bolt delay)
  recoilRad: number;
  recoilRecoverySec: number;
  crossfadeSec: number;
  gripTargetMeters: [number, number];
}

export const WEAPON_SPECS: Record<WeaponAnimId, WeaponSpec> = {
  sniper: {
    equipDuration: 1.25,
    unequipDuration: 0.30,
    adsDuration: 0.22,
    fireDuration: 0.35,
    boltDuration: 1.10,
    reloadDuration: 3.67,
    fireInterval: 1.46,
    recoilRad: 0.22,
    recoilRecoverySec: 0.35,
    crossfadeSec: 0.12,
    gripTargetMeters: [0.30, 0.40],
  },
  rifle: {
    equipDuration: 1.00,
    unequipDuration: 0.28,
    adsDuration: 0.18,
    // Extended slightly from raw 0.14s clip so single-shot muzzle recoil reads clearly (last frame clamps)
    fireDuration: 0.22,
    boltDuration: 0.0,
    reloadDuration: 2.43,
    fireInterval: 60 / 600, // 600 RPM = 0.10s
    recoilRad: 0.08,
    recoilRecoverySec: 0.14,
    crossfadeSec: 0.10,
    gripTargetMeters: [0.25, 0.30],
  },
};

export interface WeaponAnimatorInput {
  /** Requested weapon to equip ('sniper' | 'rifle' | null). */
  requestedWeapon?: WeaponAnimId | null;
  /** Primary fire held. */
  fireInput?: boolean;
  /** Fresh trigger pull edge (ensures quick taps always trigger FIRING). */
  firePressed?: boolean;
  /** ADS hold. */
  adsOrBlockInput?: boolean;
  /** Reload trigger edge (manual R or auto-reload on empty). */
  reloadPressed?: boolean;
  /** CharacterAnimator state (HIT_*, GET_UP, LAND freeze weapon state). */
  characterState?: string;
  /** Planar movement speed in m/s for movement bob. */
  planarSpeedMps?: number;
  /** Camera look angular deltas (radians/frame) for look-lag spring. */
  lookDeltaYaw?: number;
  lookDeltaPitch?: number;
  /** Landing edge from character controller. */
  justLanded?: boolean;
  /** Optional hook to play full-body clip on CharacterAnimator. */
  onPlayFullBody?: (clipName: string, fadeSec: number) => void;
}

export interface CameraRecoilEvent {
  pitchRad: number;
  yawRad: number;
  fovPunchDeg: number;
}

export interface WeaponSwayOutput {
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

export interface WeaponAnimatorOutput {
  weaponId: WeaponAnimId | null;
  state: WeaponAnimState;
  activeClipName: string | null;
  isFullBodyClip: boolean;
  blendWeights: Map<string, number>;
  adsBlend: number;
  aiming: boolean;
  reloadProgress: number;
  reloadLock: boolean;
  fireCooldown: number;
  scabbardVisible: boolean;
  supportHandIKWeight: number;
  recoilOffset: THREE.Vector3;
  sway: WeaponSwayOutput;
  /** Increments when a one-shot weapon action must restart its additive animation clip. */
  clipRestartToken: number;
  frozenByCharacterState: boolean;
  muzzleFlashFired: boolean;
  shellEjectFired: boolean;
  advanceTime: boolean;
}

const HIGH_PRIORITY_FREEZE_STATES = new Set([
  'HIT_LIGHT',
  'HIT_HEAVY',
  'HIT_KNOCKDOWN',
  'GET_UP',
  'LAND',
]);

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const DEG2RAD = Math.PI / 180;

/**
 * Shared single-source-of-truth weapon state machine for both FP viewmodel
 * (procedural animation in viewmodel.ts) and TP character (applyUpperBodyAdditive
 * in CharacterAnimator.ts).
 */
export class WeaponAnimator {
  weaponId: WeaponAnimId | null = null;
  state: WeaponAnimState = 'UNEQUIPPED';
  adsBlend = 0;
  reloadProgress = 0;
  reloadLock = false;
  fireCooldown = 0;
  scabbardVisible = true;
  supportHandIKWeight = 0;

  readonly recoilOffset = new THREE.Vector3();
  clipRestartToken = 0;
  private pendingRecoilEvent: CameraRecoilEvent | null = null;

  private activeClipName: string | null = null;
  private prevClipName: string | null = null;
  private crossfadeElapsed = 1;
  private crossfadeDuration = 0.12;
  private readonly blendWeights = new Map<string, number>();

  private stateElapsed = 0;
  private stateDuration = 0;
  private returnToAds = false;
  private pendingUnequipTo: WeaponAnimId | null = null;
  private isFullBodyClip = false;

  // Phase W6 sway / look-lag / landing-dip state
  private elapsedSec = 0;
  private bobPhase = 0;
  private lagYaw = 0;
  private lagPitch = 0;
  private lagYawVel = 0;
  private lagPitchVel = 0;
  private landTimer = 0;

  /** Consumes the latest camera recoil kick event emitted on fire (main.ts). */
  consumeRecoilEvent(): CameraRecoilEvent | null {
    const ev = this.pendingRecoilEvent;
    this.pendingRecoilEvent = null;
    return ev;
  }

  /** Direct helper to equip a weapon immediately through EQUIPPING. */
  equip(id: WeaponAnimId, opts?: { fast?: boolean }): void {
    if (this.weaponId === id && this.state !== 'UNEQUIPPED' && this.state !== 'UNEQUIPPING') {
      if (!opts?.fast) return;
      // Same-class swap (e.g., ak47 -> m4a1, rifle -> deagle): play fast equip (~0.5s)
      const spec = WEAPON_SPECS[id];
      this.activeClipName = null;
      this.enterState('EQUIPPING');
      this.stateDuration = spec.equipDuration * 0.5;
      return;
    }
    if (this.weaponId && this.state !== 'UNEQUIPPED' && this.state !== 'UNEQUIPPING') {
      this.pendingUnequipTo = id;
      this.enterState('UNEQUIPPING');
      return;
    }
    this.weaponId = id;
    this.pendingUnequipTo = null;
    this.enterState('EQUIPPING');
  }

  /** Toggles scabbard anchor bones (dao_L01 / dao_L02) and any attached mesh children. */
  applyScabbardVisibility(skeletonRoot: THREE.Object3D): { foundBones: string[]; toggledMeshes: number } {
    const foundBones: string[] = [];
    let toggledMeshes = 0;
    skeletonRoot.traverse((obj) => {
      if (obj.name === 'dao_L01' || obj.name === 'dao_L02') {
        foundBones.push(obj.name);
        obj.visible = this.scabbardVisible;
        obj.traverse((child) => {
          if (child !== obj && child instanceof THREE.Mesh) {
            child.visible = this.scabbardVisible;
            toggledMeshes++;
          }
        });
      }
    });
    return { foundBones, toggledMeshes };
  }

  private idleClipFor(id: WeaponAnimId | null): string | null {
    // Match *_reload chest-level ready pose during idle; *_ads raises to eye level only while aiming
    if (id === 'sniper') return 'sniper_idle';
    if (id === 'rifle') return 'rifle_idle';
    return null;
  }

  private setActiveClip(clip: string | null, fadeSec = 0.10): void {
    if (clip === this.activeClipName) return;
    this.prevClipName = this.activeClipName;
    this.activeClipName = clip;
    this.crossfadeDuration = Math.max(0.01, fadeSec);
    this.crossfadeElapsed = 0;
  }

  private enterState(next: WeaponAnimState): void {
    const id = this.weaponId;
    const spec = id ? WEAPON_SPECS[id] : null;
    this.state = next;
    this.stateElapsed = 0;
    this.isFullBodyClip = false;

    if (next === 'UNEQUIPPED') {
      this.weaponId = null;
      this.stateDuration = 0;
      this.reloadProgress = 0;
      this.reloadLock = false;
      this.setActiveClip(null, 0.10);
      return;
    }

    if (!id || !spec) return;

    switch (next) {
      case 'EQUIPPING':
        this.stateDuration = spec.equipDuration;
        this.reloadProgress = 0;
        this.reloadLock = false;
        this.setActiveClip(`${id}_equip`, spec.crossfadeSec);
        break;
      case 'IDLE':
        this.stateDuration = 0;
        this.reloadProgress = 0;
        this.reloadLock = false;
        this.setActiveClip(this.idleClipFor(id), spec.crossfadeSec);
        break;
      case 'ADS':
        this.stateDuration = 0;
        this.setActiveClip(`${id}_ads`, spec.adsDuration);
        break;
      case 'FIRING':
        this.stateDuration = spec.fireDuration;
        this.fireCooldown = spec.fireInterval;
        this.setActiveClip(`${id}_fire`, spec.crossfadeSec);
        this.clipRestartToken++;
        // Trigger recoil impulse + camera kick event
        this.recoilOffset.z += id === 'sniper' ? 0.12 : 0.05;
        this.recoilOffset.x += spec.recoilRad;
        this.pendingRecoilEvent = {
          pitchRad: spec.recoilRad,
          yawRad: Math.sin(this.elapsedSec * 73.1) * 0.25 * spec.recoilRad,
          fovPunchDeg: id === 'sniper' ? 2.2 : 0.55,
        };
        break;
      case 'BOLTING':
        this.stateDuration = spec.boltDuration;
        this.setActiveClip('sniper_bolt', 0.08);
        break;
      case 'RELOADING':
        this.stateDuration = spec.reloadDuration;
        this.reloadProgress = 0;
        this.reloadLock = true;
        this.returnToAds = false;
        // Snap ADS blend & recoil to 0 so AWP enters reload immediately without shifting away and back
        this.adsBlend = 0;
        this.recoilOffset.set(0, 0, 0);
        this.setActiveClip(`${id}_reload`, 0.10);
        break;
      case 'UNEQUIPPING':
        this.stateDuration = spec.unequipDuration;
        this.reloadProgress = 0;
        this.reloadLock = false;
        this.setActiveClip(`${id}_unequip`, 0.08);
        break;
    }
  }

  private buildBlendWeights(delta: number): void {
    this.crossfadeElapsed = Math.min(this.crossfadeDuration, this.crossfadeElapsed + delta);
    const t = clamp(this.crossfadeElapsed / Math.max(0.01, this.crossfadeDuration), 0, 1);
    this.blendWeights.clear();
    if (this.activeClipName) {
      this.blendWeights.set(this.activeClipName, t);
    }
    if (this.prevClipName && this.prevClipName !== this.activeClipName && t < 1) {
      this.blendWeights.set(this.prevClipName, 1 - t);
    }
  }

  update(rawDelta: number, input: WeaponAnimatorInput): WeaponAnimatorOutput {
    const dt = clamp(rawDelta, 0.0001, 1 / 30);
    const frozen = Boolean(input.characterState && HIGH_PRIORITY_FREEZE_STATES.has(input.characterState));
    let muzzleFlashFired = false;
    let shellEjectFired = false;

    if (!frozen) {
      this.elapsedSec += dt;
      if (this.fireCooldown > 0) this.fireCooldown = Math.max(0, this.fireCooldown - dt);

      // Handle requested weapon switches
      if (input.requestedWeapon !== undefined && input.requestedWeapon !== this.weaponId) {
        if (input.requestedWeapon === null) {
          if (this.weaponId && this.state !== 'UNEQUIPPING' && this.state !== 'UNEQUIPPED') {
            this.pendingUnequipTo = null;
            this.enterState('UNEQUIPPING');
          }
        } else {
          this.equip(input.requestedWeapon);
        }
      }

      const id = this.weaponId;
      const spec = id ? WEAPON_SPECS[id] : null;
      this.stateElapsed += dt;

      if (id && spec) {
        this.stepGun(id, spec, input, {
          onFire: () => {
            muzzleFlashFired = true;
            shellEjectFired = id === 'rifle';
          },
          onBolt: () => {
            shellEjectFired = true;
          },
        });
      }

      // ADS blend ramp (0 -> 1 over 0.18s rifle / 0.22s sniper); instant 0 while reloading
      if (this.state === 'RELOADING') {
        this.adsBlend = 0;
      } else {
        const adsTarget =
          id && (this.state === 'ADS' || (this.state === 'FIRING' && this.returnToAds) || (this.state === 'BOLTING' && this.returnToAds))
            ? 1
            : 0;
        const adsDur = spec?.adsDuration ?? 0.18;
        const adsStep = dt / Math.max(0.05, adsDur);
        if (this.adsBlend < adsTarget) this.adsBlend = Math.min(adsTarget, this.adsBlend + adsStep);
        else if (this.adsBlend > adsTarget) this.adsBlend = Math.max(adsTarget, this.adsBlend - adsStep);
      }

      // Support hand IK blend (0->1 over 0.1s when equipped & not reloading/unequipping)
      const ikTarget =
        id !== null &&
        this.state !== 'UNEQUIPPED' &&
        this.state !== 'EQUIPPING' &&
        this.state !== 'UNEQUIPPING' &&
        this.state !== 'BOLTING' &&
        this.state !== 'RELOADING'
          ? 1
          : 0;
      const ikStep = dt / 0.10;
      if (this.supportHandIKWeight < ikTarget) this.supportHandIKWeight = Math.min(ikTarget, this.supportHandIKWeight + ikStep);
      else if (this.supportHandIKWeight > ikTarget) this.supportHandIKWeight = Math.max(ikTarget, this.supportHandIKWeight - ikStep);

      // Recoil spring back to 0 over recoverySec (0.14s rifle / 0.35s sniper)
      const recSec = Math.max(0.05, spec?.recoilRecoverySec ?? 0.20);
      const decay = Math.exp((-5.0 * dt) / recSec);
      this.recoilOffset.multiplyScalar(decay);
      if (this.recoilOffset.lengthSq() < 1e-8) this.recoilOffset.set(0, 0, 0);

      // Look-lag damped spring
      const lagScale = 1 - this.adsBlend * 0.72;
      const targetLagY = clamp(-(input.lookDeltaYaw ?? 0) * 1.8 * lagScale, -0.14, 0.14);
      const targetLagX = clamp(-(input.lookDeltaPitch ?? 0) * 1.6 * lagScale, -0.10, 0.10);
      this.lagYawVel += (targetLagY - this.lagYaw) * 90 * dt;
      this.lagYawVel *= Math.exp(-13 * dt);
      this.lagYaw += this.lagYawVel * dt;
      this.lagPitchVel += (targetLagX - this.lagPitch) * 90 * dt;
      this.lagPitchVel *= Math.exp(-13 * dt);
      this.lagPitch += this.lagPitchVel * dt;

      // Movement bob stride phase (2x stride freq)
      const speed = input.planarSpeedMps ?? 0;
      if (speed > 0.15) {
        this.bobPhase += speed * 2.2 * dt;
      }

      // Landing sway dip (decay 0.25s)
      if (input.justLanded) this.landTimer = 0.25;
      if (this.landTimer > 0) this.landTimer = Math.max(0, this.landTimer - dt);

      this.buildBlendWeights(dt);
    }

    // Phase W6 sway outputs
    const t = this.elapsedSec;
    const breathScale = 1 - this.adsBlend * 0.75;
    const breathRotX = (Math.sin(t * Math.PI * 2 * 0.23) * 0.7 + Math.sin(t * Math.PI * 2 * 0.37) * 0.3) * 1.4 * DEG2RAD * breathScale;
    const breathRotY = Math.sin(t * Math.PI * 2 * 0.23 + 1.1) * 1.1 * DEG2RAD * breathScale;
    const breathPosX = Math.sin(t * Math.PI * 2 * 0.23 + 0.4) * 0.006 * breathScale;
    const breathPosY = Math.sin(t * Math.PI * 2 * 0.37) * 0.007 * breathScale;

    const bobEnabled = this.adsBlend <= 0.5;
    const speedNorm = clamp((input.planarSpeedMps ?? 0) / 5.5, 0, 1);
    const bobAmp = bobEnabled ? speedNorm : 0;
    const bobPosX = Math.cos(this.bobPhase) * 0.012 * bobAmp;
    const bobPosY = Math.abs(Math.sin(this.bobPhase)) * 0.014 * bobAmp;

    const landP = this.landTimer / 0.25;
    const landDipY = -landP * landP * 0.045;

    return {
      weaponId: this.weaponId,
      state: this.state,
      activeClipName: this.activeClipName,
      isFullBodyClip: this.isFullBodyClip,
      blendWeights: this.blendWeights,
      adsBlend: this.adsBlend,
      aiming: this.adsBlend > 0.5,
      reloadProgress: this.reloadProgress,
      reloadLock: this.reloadLock,
      fireCooldown: this.fireCooldown,
      scabbardVisible: this.scabbardVisible,
      supportHandIKWeight: this.supportHandIKWeight,
      recoilOffset: this.recoilOffset,
      sway: {
        breathRotX,
        breathRotY,
        breathPosX,
        breathPosY,
        bobPosX,
        bobPosY,
        lagRotX: this.lagPitch,
        lagRotY: this.lagYaw,
        landDipY,
      },
      clipRestartToken: this.clipRestartToken,
      frozenByCharacterState: frozen,
      muzzleFlashFired,
      shellEjectFired,
      advanceTime: !frozen,
    };
  }

  private stepGun(
    id: 'sniper' | 'rifle',
    spec: WeaponSpec,
    input: WeaponAnimatorInput,
    cb: { onFire: () => void; onBolt: () => void },
  ): void {
    const wantsFire = Boolean(input.firePressed || input.fireInput);
    switch (this.state) {
      case 'EQUIPPING':
        if (this.stateElapsed >= this.stateDuration) {
          this.enterState('IDLE');
        }
        break;
      case 'IDLE':
        if (input.reloadPressed) {
          this.enterState('RELOADING');
        } else if (wantsFire && this.fireCooldown <= 0 && !this.reloadLock) {
          this.returnToAds = false;
          this.enterState('FIRING');
          cb.onFire();
        } else if (input.adsOrBlockInput && !this.reloadLock) {
          this.enterState('ADS');
        }
        break;
      case 'ADS':
        if (input.reloadPressed) {
          this.enterState('RELOADING');
        } else if (wantsFire && this.fireCooldown <= 0 && !this.reloadLock) {
          this.returnToAds = true;
          this.enterState('FIRING');
          cb.onFire();
        } else if (!input.adsOrBlockInput) {
          this.enterState('IDLE');
        }
        break;
      case 'FIRING':
        if (input.reloadPressed) {
          this.enterState('RELOADING');
          break;
        }
        if (this.stateElapsed >= this.stateDuration) {
          if (id === 'sniper') {
            this.enterState('BOLTING');
            cb.onBolt();
          } else if (wantsFire && this.fireCooldown <= 0 && !this.reloadLock) {
            this.returnToAds = Boolean(input.adsOrBlockInput);
            this.enterState('FIRING');
            cb.onFire();
          } else if (this.returnToAds && input.adsOrBlockInput) {
            this.enterState('ADS');
          } else {
            this.enterState('IDLE');
          }
        }
        break;
      case 'BOLTING':
        if (input.reloadPressed) {
          this.enterState('RELOADING');
          break;
        }
        if (this.stateElapsed >= this.stateDuration) {
          if (this.returnToAds && input.adsOrBlockInput) {
            this.enterState('ADS');
          } else {
            this.enterState('IDLE');
          }
        }
        break;
      case 'RELOADING':
        this.reloadProgress = clamp(this.stateElapsed / Math.max(0.01, spec.reloadDuration), 0, 1);
        this.reloadLock = this.reloadProgress < 0.85;
        if (this.stateElapsed >= this.stateDuration) {
          this.reloadProgress = 1;
          this.reloadLock = false;
          this.enterState(input.adsOrBlockInput ? 'ADS' : 'IDLE');
        }
        break;
      case 'UNEQUIPPING':
        if (this.stateElapsed >= this.stateDuration) {
          const next = this.pendingUnequipTo;
          this.pendingUnequipTo = null;
          if (next) {
            this.weaponId = next;
            this.enterState('EQUIPPING');
          } else {
            this.enterState('UNEQUIPPED');
          }
        }
        break;
      default:
        break;
    }
  }
}
