import * as THREE from 'three';
import {
  type AnimState,
  CLIP_CONTRACT,
  CLIP_CONTRACT_MAP,
  KEY_BONES,
  MAX_ANIM_DELTA,
  METERS_TO_UNITS,
} from './clipContract';
import { loadContractClips } from './clipLoader';
import { LocomotionBlendSpace } from './locomotionBlend';
import { AnimationStateMachine } from './stateMachine';
import { type HitEvent, HitReactionSystem } from './hitReactions';
import { type ProceduralBones, ProceduralLayer } from './proceduralLayer';
import { SpringBoneSystem } from './springBones';
import { ContactShadow } from '../render/contactShadow';
import { type FootIKBones, FootIKSolver } from './footIK';
import { CameraCoupling } from './cameraCoupling';

export interface PlayOptions {
  fadeSec?: number;
  warp?: boolean;
  loop?: boolean;
  clampWhenFinished?: boolean;
  timeScale?: number;
  weight?: number;
}

export interface UpperBodyAdditiveContext {
  aiming: boolean;
  /** Primary weapon additive clip name (from WeaponAnimator). */
  activeClipName?: string | null;
  /** Optional crossfade blend weights (clipName -> 0..1). */
  blendWeights?: ReadonlyMap<string, number>;
  /** Restarts a one-shot additive clip when a repeated shot reuses the same clip name. */
  clipRestartToken?: number;
  /** Left-hand support IK blend weight (0..1). */
  supportHandIKWeight?: number;
  /** When false, additive clip times freeze (HIT_KNOCKDOWN / GET_UP / LAND). */
  advanceTime?: boolean;
}

export interface AnimatorUpdateInput {
  /** Raw frame delta in seconds; clamped to 1/30 internally. */
  rawDelta: number;
  /** Horizontal world velocity in game units/sec (converted to m/s via METERS_TO_UNITS). */
  velXUnits: number;
  velZUnits: number;
  verticalVelocityUnits: number;
  airborne: boolean;
  crouching?: boolean;
  justJumped: boolean;
  justLanded: boolean;
  desiredHeadingRad: number;
  /** Camera vertical aim pitch in radians (+ = looking UP, matches player.pitch). */
  aimPitchRad?: number;
  /** Downward impact velocity in units/sec captured right before touchdown. */
  landingSpeedUnits?: number;
  lookTargetYawRad?: number;
  lookTargetPitchRad?: number;
  lookTargetInFront?: boolean;
  /** External aiming flag consumed by head look-at (supplied in Segment 3). */
  aiming?: boolean;
  /** Upper-body additive weapon context from WeaponAnimator (Segment 3). */
  weaponAdditiveContext?: UpperBodyAdditiveContext;
  groundColliders?: readonly THREE.Object3D[];
  fallbackGroundY?: number;
  /** Distance (m) from the local viewpoint, used for remote spring-bone LOD. */
  lodDistanceMeters?: number;
  /**
   * WP 5.2: runs after the body pose + foot IK and BEFORE the spring-bone cloth solver. Used by TPV
   * to mount the weapon and run the dual-hand IK on the real arms first, so the arm capsules the
   * cloth collides against match the arms actually rendered (previously they used the pre-IK
   * animation arm swing, a phantom pose that pumped the coat/hair every stride).
   */
  postPoseHook?: () => void;
}

export interface AnimatorDebugSnapshot {
  state: AnimState;
  planarSpeedMps: number;
  targetSpeedMps: number;
  weightIdle: number;
  weightWalk: number;
  weightRun: number;
  timeScaleWalk: number;
  timeScaleRun: number;
  mixerTimeScale: number;
  footIKLeftDist: number;
  footIKRightDist: number;
  frameDeltaMs: number;
  updateCostMs: number;
  hitCooldownSec: number;
  hitPhase: string;
  primarySpringCount: number;
  nanDetected: boolean;
}

export interface StressTestReport {
  steps: number;
  nanFound: boolean;
  explodedRotationFound: boolean;
  stuckHitFound: boolean;
  maxStepMs: number;
  avgStepMs: number;
}

/** Structural view of three.js r180 PropertyMixer (internal class, not in the public typings). */
interface MixerPropertyBinding {
  valueSize: number;
  buffer: Float64Array;
  binding: { setValue(buffer: Float64Array, offset: number): void };
  apply(accuIndex: number): void;
  __cs2ForcedWrite?: boolean;
}
interface MixerWithBindings {
  _bindings?: MixerPropertyBinding[];
}

/**
 * Core runtime animation controller for a single SkeletonUtils-cloned character.
 *
 * Units: game units (u) internally; ASTERIA_SCALE = 40 is applied ONCE on load.
 * Timing: strictly mixer.update(delta) with delta clamped to MAX_ANIM_DELTA (1/30s).
 * Never uses setTimeout, setInterval, frame counters, or AnimationAction.stop()
 * without a fade.
 */
export class CharacterAnimator {
  readonly root: THREE.Object3D;
  readonly mixer: THREE.AnimationMixer;
  readonly clips = new Map<string, THREE.AnimationClip>();
  readonly actions = new Map<string, THREE.AnimationAction>();
  readonly boneMap = new Map<string, THREE.Bone>();

  currentAction: THREE.AnimationAction | null = null;
  previousAction: THREE.AnimationAction | null = null;
  state: AnimState = 'IDLE';

  readonly blendSpace = new LocomotionBlendSpace();
  readonly stateMachine = new AnimationStateMachine();
  readonly hitReactions = new HitReactionSystem();
  readonly procedural = new ProceduralLayer();
  readonly springs: SpringBoneSystem;
  readonly footIK = new FootIKSolver();
  /** WP 4.1 soft ground contact shadow decal (child of root). */
  readonly contactShadow: ContactShadow;
  readonly camera = new CameraCoupling();

  private readonly procBones: ProceduralBones;
  private readonly ikBones: FootIKBones;
  private readonly tempPelvisPos = new THREE.Vector3();
  private elapsedSec = 0;
  private prevForwardMps = 0;
  private prevLateralMps = 0;
  private crouchBlend = 0;
  private locoFadeWeight = 1;
  private locoFadeTarget = 1;
  private locoFadeRate = 0;
  private activeBodyAction: THREE.AnimationAction | null = null;
  private prevBodyAction: THREE.AnimationAction | null = null;
  private bodyTransitionAlpha = 1;
  private bodyTransitionRate = 0;
  private transitionLogFrames = 0;
  private transitionLogLabel = '';
  public devTransitionLog = false; // DEV-only 6-frame transition logger
  private activeAdditiveHit: THREE.AnimationAction | null = null;
  private lastAdditiveRestartToken = 0;
  private lastDeltaMs = 0;
  private lastUpdateCostMs = 0;
  private nanDetected = false;
  private devDebugTick = 0;
  public devLogIntervalFrames = 0; // 0 = off; set > 0 for DEV-ONLY periodic console log
  private mixerBindingCount = 0;

  constructor(root: THREE.Object3D) {
    this.root = root;
    this.contactShadow = new ContactShadow(this.root);
    this.mixer = new THREE.AnimationMixer(root);

    root.traverse((obj) => {
      if (obj instanceof THREE.Bone && !this.boneMap.has(obj.name)) {
        this.boneMap.set(obj.name, obj);
      }
    });

    this.procBones = {
      root,
      pelvis: this.boneMap.get(KEY_BONES.pelvis),
      spine1: this.boneMap.get(KEY_BONES.spine1),
      spine2: this.boneMap.get(KEY_BONES.spine2),
      neck: this.boneMap.get(KEY_BONES.neck),
      head: this.boneMap.get(KEY_BONES.head),
      thighL: this.boneMap.get(KEY_BONES.thighL),
      calfL: this.boneMap.get(KEY_BONES.calfL),
      footL: this.boneMap.get(KEY_BONES.footL),
      thighR: this.boneMap.get(KEY_BONES.thighR),
      calfR: this.boneMap.get(KEY_BONES.calfR),
      footR: this.boneMap.get(KEY_BONES.footR),
    };

    this.ikBones = {
      pelvis: this.boneMap.get(KEY_BONES.pelvis),
      thighL: this.boneMap.get(KEY_BONES.thighL),
      calfL: this.boneMap.get(KEY_BONES.calfL),
      footL: this.boneMap.get(KEY_BONES.footL),
      ballL: this.boneMap.get(KEY_BONES.ballL),
      thighR: this.boneMap.get(KEY_BONES.thighR),
      calfR: this.boneMap.get(KEY_BONES.calfR),
      footR: this.boneMap.get(KEY_BONES.footR),
      ballR: this.boneMap.get(KEY_BONES.ballR),
    };

    this.procedural.bindBones(this.procBones);
    this.footIK.bindBones(this.root, this.ikBones);
    this.springs = new SpringBoneSystem(this.boneMap);

    this.mixer.addEventListener('finished', (e) => {
      const action = (e as { action?: THREE.AnimationAction }).action;
      if (!action) return;
      const name = action.getClip().name;
      if (action === this.activeAdditiveHit) {
        this.activeAdditiveHit.fadeOut(this.stateMachine.config.hitOutFade);
        this.activeAdditiveHit = null;
      }
      if (name === 'land') {
        this.stateMachine.forceState(
          this.blendSpace.smoothedSpeedMps > 0.15 ? 'WALK' : 'IDLE',
          this.stateMachine.config.landOutFade,
        );
      }
    });
  }

  /**
   * Loads all 34 contract clips (from assets/animations/index.json if present,
   * else gltf.animations, else contract placeholders) and binds AnimationActions.
   */
  async init(opts?: { baseUrl?: string; gltfAnimations?: readonly THREE.AnimationClip[] }): Promise<void> {
    const loaded = await loadContractClips({
      baseUrl: opts?.baseUrl,
      gltfAnimations: opts?.gltfAnimations,
      skeletonRoot: this.root,
    });

    for (const entry of CLIP_CONTRACT) {
      const clip = loaded.get(entry.name);
      if (!clip) continue;
      this.clips.set(entry.name, clip);
      const action = this.mixer.clipAction(clip);
      if (entry.loop) {
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.clampWhenFinished = false;
      } else {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      action.setEffectiveWeight(0);
      action.setEffectiveTimeScale(1);
      this.actions.set(entry.name, action);
    }

    // Start core locomotion blend-space actions once; weights drive blending
    const idle = this.actions.get('idle');
    const walk = this.actions.get('walk');
    const run = this.actions.get('run');
    if (idle) {
      idle.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
      this.currentAction = idle;
    }
    if (walk) walk.reset().setEffectiveTimeScale(1).setEffectiveWeight(0).play();
    if (run) run.reset().setEffectiveTimeScale(1).setEffectiveWeight(0).play();
    const crouchIdle = this.actions.get('crouch_idle');
    const crouchWalk = this.actions.get('crouch_walk');
    if (crouchIdle) crouchIdle.reset().setEffectiveTimeScale(1).setEffectiveWeight(0).play();
    if (crouchWalk) crouchWalk.reset().setEffectiveTimeScale(1).setEffectiveWeight(0).play();
    const strafeL = this.actions.get('strafe_l');
    const strafeR = this.actions.get('strafe_r');
    if (strafeL) strafeL.reset().setEffectiveTimeScale(1).setEffectiveWeight(0).play();
    if (strafeR) strafeR.reset().setEffectiveTimeScale(1).setEffectiveWeight(0).play();

    // Cache frame-0 arm quaternions from idle so additive weapon layers
    // replace walk/run arm swing instead of compounding on top of it.
    const idleClip = this.clips.get('idle');
    if (idleClip) {
      for (let i = 0; i < idleClip.tracks.length; i++) {
        const track = idleClip.tracks[i];
        if (!(track instanceof THREE.QuaternionKeyframeTrack)) continue;
        const dot = track.name.indexOf('.');
        const boneName = dot > 0 ? track.name.slice(0, dot) : track.name;
        if (CharacterAnimator.WEAPON_HOLD_ARM_BONES.has(boneName) && track.values.length >= 4) {
          this.idleArmBaseQuats.set(
            boneName,
            new THREE.Quaternion(track.values[0], track.values[1], track.values[2], track.values[3]),
          );
        }
      }
    }
  }

  play(name: string, opts?: PlayOptions): THREE.AnimationAction | null {
    const action = this.actions.get(name);
    if (!action) return null;
    const entry = CLIP_CONTRACT_MAP.get(name);
    const fadeSec = Math.max(0.05, opts?.fadeSec ?? 0.14);
    const loop = opts?.loop ?? entry?.loop ?? true;

    const isLoco =
      name === 'idle' ||
      name === 'walk' ||
      name === 'run' ||
      name === 'strafe_l' ||
      name === 'strafe_r' ||
      name === 'crouch_idle' ||
      name === 'crouch_walk';
    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = opts?.clampWhenFinished ?? !loop;
    action.enabled = true;
    action.reset().setEffectiveTimeScale(opts?.timeScale ?? 1).play();

    if (isLoco) {
      // Locomotion weights are owned exclusively by the blend space + locoFadeWeight
      this.locoFadeTarget = 1;
      this.locoFadeRate = 1 / fadeSec;
      this.currentAction = action;
      return action;
    }

    // Full-body clip: hand off smoothly using exact-complement weights (zero fadeIn/fadeOut conflict)
    if (this.activeBodyAction && this.activeBodyAction !== action) {
      if (this.prevBodyAction && this.prevBodyAction !== this.activeBodyAction && this.prevBodyAction !== action) {
        this.prevBodyAction.setEffectiveWeight(0);
        this.prevBodyAction.enabled = false;
      }
      this.prevBodyAction = this.activeBodyAction;
      this.bodyTransitionAlpha = 0;
      this.bodyTransitionRate = 1 / fadeSec;
    } else if (!this.activeBodyAction) {
      this.prevBodyAction = null;
      this.bodyTransitionAlpha = 1;
      this.bodyTransitionRate = 0;
    }
    this.activeBodyAction = action;
    this.locoFadeTarget = 0;
    this.locoFadeRate = 1 / fadeSec;
    action.setEffectiveWeight(0);
    this.previousAction = this.currentAction;
    this.currentAction = action;
    return action;
  }

  triggerHit(ev: HitEvent): string | null {
    const clipName = this.hitReactions.trigger(ev);
    if (!clipName) return null;
    const action = this.actions.get(clipName);
    if (!action) return clipName;

    if (this.hitReactions.isAdditive) {
      // Upper-body additive over active locomotion (amplitude scaled by hitLightAmplitudeScale)
      if (this.activeAdditiveHit && this.activeAdditiveHit !== action) {
        this.activeAdditiveHit.fadeOut(0.05);
      }
      action.reset().setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      action.setEffectiveWeight(this.hitReactions.config.hitLightAmplitudeScale).setEffectiveTimeScale(1).fadeIn(0.05).play();
      this.activeAdditiveHit = action;
    } else {
      // Full-body replacement (stagger_heavy / knockdown / get_up)
      this.play(clipName, { fadeSec: this.stateMachine.config.hitInFade, loop: false, clampWhenFinished: true });
    }
    return clipName;
  }

  private static readonly WEAPON_HOLD_ARM_BONES = new Set([
    'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
    'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
  ]);
  private readonly idleArmBaseQuats = new Map<string, THREE.Quaternion>();
  private readonly additiveClipTimes = new Map<string, number>();
  private prevAdditiveActive = new Set<string>();
  private nextAdditiveActive = new Set<string>();
  private readonly additiveEntries: Array<[string, number]> = [];
  private readonly _addIdentityQ = new THREE.Quaternion(0, 0, 0, 1);
  private readonly _addSampleQ = new THREE.Quaternion();
  private readonly _addNextQ = new THREE.Quaternion();
  private readonly _addBlendedQ = new THREE.Quaternion();

  /**
   * Option B pre-baked additive weapon layer (Segment 3 Phase W2).
   * Samples quaternion deltaQ tracks directly from loaded clip JSONs
   * (additiveBase: "idle") and multiplies onto mixer output bone quaternions.
   * Zero makeClipAdditive calls at runtime.
   */
  applyUpperBodyAdditive(delta: number, ctx: UpperBodyAdditiveContext): void {
    if (!ctx || (!ctx.activeClipName && (!ctx.blendWeights || ctx.blendWeights.size === 0))) {
      this.prevAdditiveActive.clear();
      return;
    }
    if (ctx.clipRestartToken !== undefined && ctx.clipRestartToken !== this.lastAdditiveRestartToken) {
      if (ctx.activeClipName) {
        this.prevAdditiveActive.delete(ctx.activeClipName);
        this.additiveClipTimes.set(ctx.activeClipName, 0);
      }
      this.lastAdditiveRestartToken = ctx.clipRestartToken;
    }
    const characterFrozen =
      this.state === 'HIT_KNOCKDOWN' ||
      this.state === 'GET_UP' ||
      this.state === 'LAND';
    const shouldAdvance = !characterFrozen && ctx.advanceTime !== false;

    const entries = this.additiveEntries;
    entries.length = 0;
    if (ctx.blendWeights && ctx.blendWeights.size > 0) {
      ctx.blendWeights.forEach((w, name) => {
        if (w > 0.001) entries.push([name, Math.min(1, w)]);
      });
    } else if (ctx.activeClipName) {
      entries.push([ctx.activeClipName, 1]);
    }

    // Override walk/run arm swing with the idle reference pose before applying
    // additive weapon deltaQ (baked against additiveBase: "idle"), keeping legs
    // moving while arms hold the weapon steady.
    if (!characterFrozen && entries.length > 0 && this.idleArmBaseQuats.size > 0) {
      let armLockWeight = 0;
      for (let e = 0; e < entries.length; e++) {
        const [clipName, w] = entries[e];
        const contract = CLIP_CONTRACT_MAP.get(clipName);
        if (contract && contract.layer === 'full-body') continue;
        armLockWeight += w;
      }
      armLockWeight = Math.min(1, armLockWeight);
      if (armLockWeight > 0.001) {
        this.idleArmBaseQuats.forEach((baseQ, boneName) => {
          const bone = this.boneMap.get(boneName);
          if (!bone) return;
          if (armLockWeight >= 0.999) {
            bone.quaternion.copy(baseQ);
          } else {
            bone.quaternion.slerp(baseQ, armLockWeight);
          }
        });
      }
    }

    const nextActive = this.nextAdditiveActive;
    nextActive.clear();
    for (let e = 0; e < entries.length; e++) {
      const [clipName, weight] = entries[e];
      const clip = this.clips.get(clipName);
      if (!clip || clip.tracks.length === 0) continue;
      const contract = CLIP_CONTRACT_MAP.get(clipName);
      if (contract && contract.layer === 'full-body') continue; // full-body plays on base mixer

      nextActive.add(clipName);
      const dur = Math.max(0.0001, clip.duration);
      let t = this.additiveClipTimes.get(clipName) ?? 0;
      if (!contract?.loop && !this.prevAdditiveActive.has(clipName)) {
        t = 0;
      }
      if (shouldAdvance) {
        t += delta;
        if (contract?.loop) {
          t = ((t % dur) + dur) % dur;
        } else {
          t = Math.min(dur, t);
        }
        this.additiveClipTimes.set(clipName, t);
      }

      for (let i = 0; i < clip.tracks.length; i++) {
        const track = clip.tracks[i];
        if (!(track instanceof THREE.QuaternionKeyframeTrack)) continue;
        const dot = track.name.indexOf('.');
        const boneName = dot > 0 ? track.name.slice(0, dot) : track.name;
        const bone = this.boneMap.get(boneName);
        if (!bone) continue;

        const times = track.times;
        const vals = track.values;
        const n = times.length;
        if (n === 0) continue;

        if (t <= times[0]) {
          this._addSampleQ.set(vals[0], vals[1], vals[2], vals[3]);
        } else if (t >= times[n - 1]) {
          const o = (n - 1) * 4;
          this._addSampleQ.set(vals[o], vals[o + 1], vals[o + 2], vals[o + 3]);
        } else {
          let hi = 1;
          while (hi < n - 1 && times[hi] < t) hi++;
          const lo = hi - 1;
          const span = Math.max(1e-6, times[hi] - times[lo]);
          const alpha = (t - times[lo]) / span;
          const o0 = lo * 4;
          const o1 = hi * 4;
          this._addSampleQ.set(vals[o0], vals[o0 + 1], vals[o0 + 2], vals[o0 + 3]);
          this._addNextQ.set(vals[o1], vals[o1 + 1], vals[o1 + 2], vals[o1 + 3]);
          this._addSampleQ.slerp(this._addNextQ, alpha);
        }

        if (weight < 0.999) {
          this._addBlendedQ.copy(this._addIdentityQ).slerp(this._addSampleQ, weight);
          bone.quaternion.multiply(this._addBlendedQ);
        } else {
          bone.quaternion.multiply(this._addSampleQ);
        }
      }
    }
    const tmp = this.prevAdditiveActive;
    this.prevAdditiveActive = nextActive;
    this.nextAdditiveActive = tmp;
  }

  private resolveClipForState(state: AnimState, verticalVel: number): string {
    if (state === 'JUMP_START') return 'jump_start';
    if (state === 'AIRBORNE') return verticalVel > 0 ? 'jump_apex' : 'jump_fall';
    if (state === 'LAND') return 'land';
    if (state === 'TURN_IN_PLACE') return this.stateMachine.turnDir >= 0 ? 'turn_l' : 'turn_r';
    if (state === 'HIT_HEAVY') return 'stagger_heavy';
    if (state === 'HIT_KNOCKDOWN') return 'knockdown';
    if (state === 'GET_UP') return 'get_up';
    return 'idle';
  }

  /**
   * Three r180 PropertyMixer.apply() (node_modules/three/src/animation/PropertyMixer.js:198-244)
   * only calls binding.setValue() when the freshly blended buffer differs from the previous one.
   * Constant tracks (e.g. the fixed torso tracks of jump_apex/jump_fall) therefore stop refreshing
   * the bone once the procedural / weapon-additive layers have modified it, and every frame's
   * external delta compounds until a varying landing track snaps it back (airborne body spin).
   * Wrap each quaternion/vector PropertyMixer ONCE so each mixer pass writes the blended base pose
   * to the bone, so the external layers always start from this frame's clip pose. The wrapper is
   * installed only when new actions create bindings; no allocation happens per frame.
   */
  private refreshMixerWriteBindings(): void {
    const bindings = (this.mixer as unknown as MixerWithBindings)._bindings;
    if (!bindings) return;
    while (this.mixerBindingCount < bindings.length) {
      const pm = bindings[this.mixerBindingCount++];
      if (pm.__cs2ForcedWrite || (pm.valueSize !== 3 && pm.valueSize !== 4)) continue;
      const stride = pm.valueSize;
      const originalApply = pm.apply;
      pm.apply = function forcePropertyWrite(this: MixerPropertyBinding, accuIndex: number): void {
        originalApply.call(this, accuIndex);
        this.binding.setValue(this.buffer, accuIndex * stride + stride);
      };
      pm.__cs2ForcedWrite = true;
    }
  }

  update(input: AnimatorUpdateInput): AnimatorDebugSnapshot {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const delta = Math.max(0.0001, Math.min(input.rawDelta, MAX_ANIM_DELTA));
    this.elapsedSec += delta;
    this.lastDeltaMs = delta * 1000;

    const targetSpeedUnits = Math.hypot(input.velXUnits, input.velZUnits);
    const targetSpeedMps = targetSpeedUnits / METERS_TO_UNITS;

    // Phase 4B: advance hit reactions & hit-stop timeScale
    const hitTick = this.hitReactions.update(delta);
    this.mixer.timeScale = hitTick.timeScale;
    if (hitTick.autoStartedClip === 'get_up') {
      this.play('get_up', { fadeSec: 0.10, loop: false, clampWhenFinished: true });
    }

    // Phase 3a: decompose planar velocity into player-local axes (yaw=0 faces -Z, +X right)
    const sinY = Math.sin(input.desiredHeadingRad);
    const cosY = Math.cos(input.desiredHeadingRad);
    const targetForwardMps = (-input.velXUnits * sinY - input.velZUnits * cosY) / METERS_TO_UNITS;
    const targetLateralMps = (input.velXUnits * cosY - input.velZUnits * sinY) / METERS_TO_UNITS;
    const fwdAccelMps2 = Math.max(-25, Math.min(25, (targetForwardMps - this.prevForwardMps) / delta));
    const latAccelMps2 = Math.max(-25, Math.min(25, (targetLateralMps - this.prevLateralMps) / delta));
    this.prevForwardMps = targetForwardMps;
    this.prevLateralMps = targetLateralMps;

    // Advance 2D locomotion blend space speed, phase & timeScales
    const idleA = this.actions.get('idle');
    const walkA = this.actions.get('walk');
    const runA = this.actions.get('run');
    const strafeLA = this.actions.get('strafe_l');
    const strafeRA = this.actions.get('strafe_r');
    const crouchIdleA = this.actions.get('crouch_idle');
    const crouchWalkA = this.actions.get('crouch_walk');
    const weights = this.blendSpace.update(
      delta,
      targetForwardMps,
      idleA,
      walkA,
      runA,
      this.elapsedSec,
      false,
      1,
      targetLateralMps,
      strafeLA,
      strafeRA,
    );

    // Phase 4: priority state machine (runs BEFORE applying weights so state is never 1 frame stale)
    const headingDeltaRad = input.desiredHeadingRad - this.procedural.headingRad;
    let headingDeltaDeg = (headingDeltaRad * 180) / Math.PI;
    while (headingDeltaDeg > 180) headingDeltaDeg -= 360;
    while (headingDeltaDeg < -180) headingDeltaDeg += 360;

    const transition = this.stateMachine.update(delta, {
      planarSpeedMps: weights.smoothedSpeedMps,
      airborne: input.airborne,
      verticalVelocity: input.verticalVelocityUnits,
      justLanded: input.justLanded,
      justJumped: input.justJumped,
      headingDeltaDeg,
      hitState: this.hitReactions.phase,
    });
    this.state = this.stateMachine.state;
    const isLocomotionState = this.state === 'IDLE' || this.state === 'WALK' || this.state === 'RUN';

    if (transition && this.devTransitionLog) {
      this.transitionLogFrames = 6;
      this.transitionLogLabel = `${transition.from}->${transition.to}`;
    }

    if (
      transition &&
      transition.to !== 'IDLE' &&
      transition.to !== 'WALK' &&
      transition.to !== 'RUN' &&
      transition.to !== 'HIT_LIGHT' &&
      !(transition.to === 'GET_UP' && hitTick.autoStartedClip === 'get_up')
    ) {
      const clipName = this.resolveClipForState(transition.to, input.verticalVelocityUnits);
      const entry = CLIP_CONTRACT_MAP.get(clipName);
      this.play(clipName, {
        fadeSec: transition.fadeSec,
        loop: entry?.loop ?? false,
        warp: false,
      });
    } else if (transition && isLocomotionState) {
      const isWalkToRun = transition.from === 'WALK' && transition.to === 'RUN';
      if (isWalkToRun && walkA && runA) {
        const walkDur = walkA.getClip().duration;
        const runDur = runA.getClip().duration;
        if (walkDur > 0 && runDur > 0) {
          runA.time = (walkA.time / walkDur) * runDur;
        }
      }
      // Smoothly ramp locomotion back in as exact complement to activeBodyAction
      this.locoFadeTarget = 1;
      this.locoFadeRate = 1 / Math.max(0.05, transition.fadeSec);
      this.currentAction = transition.to === 'RUN' ? runA ?? null : transition.to === 'WALK' ? walkA ?? null : idleA ?? null;
    }

    // Phase 3b: exact-complement weight application BEFORE mixer.update(delta)
    // Invariant: idle + walk + run + strafe_l + strafe_r + crouch_idle + crouch_walk + activeBody + prevBody == 1.000
    if (this.locoFadeRate > 0) {
      const step = delta * this.locoFadeRate;
      if (this.locoFadeWeight < this.locoFadeTarget) {
        this.locoFadeWeight = Math.min(this.locoFadeTarget, this.locoFadeWeight + step);
      } else if (this.locoFadeWeight > this.locoFadeTarget) {
        this.locoFadeWeight = Math.max(this.locoFadeTarget, this.locoFadeWeight - step);
      }
      if (Math.abs(this.locoFadeWeight - this.locoFadeTarget) < 1e-4) {
        this.locoFadeWeight = this.locoFadeTarget;
        this.locoFadeRate = 0;
      }
    } else {
      this.locoFadeWeight = this.locoFadeTarget;
    }

    const bodyTotal = 1 - this.locoFadeWeight;
    const crouchTarget = input.crouching && !input.airborne ? 1 : 0;
    this.crouchBlend += (crouchTarget - this.crouchBlend) * (1 - Math.exp(-12 * delta));
    if (Math.abs(this.crouchBlend) < 0.001) this.crouchBlend = 0;

    // Crouched lateral movement falls back to crouch_walk (no crouch_strafe clip in contract)
    const effCrouch = this.crouchBlend;
    const standScale = (1 - effCrouch) * this.locoFadeWeight;
    if (idleA) idleA.setEffectiveWeight(weights.idle * standScale);
    if (walkA) walkA.setEffectiveWeight(weights.walk * standScale);
    if (runA) runA.setEffectiveWeight(weights.run * standScale);
    if (strafeLA) strafeLA.setEffectiveWeight(weights.strafeL * standScale);
    if (strafeRA) strafeRA.setEffectiveWeight(weights.strafeR * standScale);
    if (effCrouch > 0.001) {
      const cwFactor = Math.max(0, Math.min(1, weights.smoothedSpeedMps / 1.5));
      if (crouchIdleA) crouchIdleA.setEffectiveWeight(effCrouch * (1 - cwFactor) * this.locoFadeWeight);
      if (crouchWalkA) {
        crouchWalkA.setEffectiveWeight(effCrouch * cwFactor * this.locoFadeWeight);
        const crouchAbsTs = Math.max(0.5, Math.min(1.8, weights.smoothedSpeedMps / 2.2 || 1));
        const crouchReverse =
          weights.smoothedForwardMps < -0.08 &&
          Math.abs(weights.smoothedForwardMps) >= Math.abs(weights.smoothedLateralMps) * 0.5;
        crouchWalkA.setEffectiveTimeScale(crouchReverse ? -crouchAbsTs : crouchAbsTs);
      }
    } else {
      if (crouchIdleA) crouchIdleA.setEffectiveWeight(0);
      if (crouchWalkA) crouchWalkA.setEffectiveWeight(0);
    }

    if (this.activeBodyAction) {
      if (this.prevBodyAction && this.bodyTransitionRate > 0) {
        this.bodyTransitionAlpha = Math.min(1, this.bodyTransitionAlpha + delta * this.bodyTransitionRate);
        this.prevBodyAction.setEffectiveWeight(bodyTotal * (1 - this.bodyTransitionAlpha));
        this.activeBodyAction.setEffectiveWeight(bodyTotal * this.bodyTransitionAlpha);
        if (this.bodyTransitionAlpha >= 1) {
          this.prevBodyAction.setEffectiveWeight(0);
          this.prevBodyAction.enabled = false;
          this.prevBodyAction = null;
          this.bodyTransitionRate = 0;
        }
      } else {
        this.activeBodyAction.setEffectiveWeight(bodyTotal);
      }

      if (bodyTotal <= 0.0001 && this.locoFadeTarget === 1) {
        this.activeBodyAction.setEffectiveWeight(0);
        this.activeBodyAction.enabled = false;
        this.activeBodyAction = null;
        if (this.prevBodyAction) {
          this.prevBodyAction.setEffectiveWeight(0);
          this.prevBodyAction.enabled = false;
          this.prevBodyAction = null;
        }
        this.bodyTransitionAlpha = 1;
        this.bodyTransitionRate = 0;
      }
    }

    if (this.transitionLogFrames > 0) {
      this.transitionLogFrames--;
      const wi = idleA?.getEffectiveWeight() ?? 0;
      const ww = walkA?.getEffectiveWeight() ?? 0;
      const wr = runA?.getEffectiveWeight() ?? 0;
      const wsl = strafeLA?.getEffectiveWeight() ?? 0;
      const wsr = strafeRA?.getEffectiveWeight() ?? 0;
      const wc = (crouchIdleA?.getEffectiveWeight() ?? 0) + (crouchWalkA?.getEffectiveWeight() ?? 0);
      const wb = (this.activeBodyAction?.getEffectiveWeight() ?? 0) + (this.prevBodyAction?.getEffectiveWeight() ?? 0);
      const sumW = wi + ww + wr + wsl + wsr + wc + wb;
      console.log(
        `[AnimTrans] dt=${(delta * 1000).toFixed(1)}ms ${this.transitionLogLabel} state=${this.state} ` +
        `isLoco=${isLocomotionState} locoW=${this.locoFadeWeight.toFixed(2)} ` +
        `idle=${wi.toFixed(2)} walk=${ww.toFixed(2)}(ts=${(walkA?.getEffectiveTimeScale() ?? 1).toFixed(2)}) ` +
        `run=${wr.toFixed(2)}(ts=${(runA?.getEffectiveTimeScale() ?? 1).toFixed(2)}) ` +
        `sL=${wsl.toFixed(2)} sR=${wsr.toFixed(2)}(ts=${weights.timeScaleStrafe.toFixed(2)}) ` +
        `crouch=${wc.toFixed(2)} body=${wb.toFixed(2)} sum=${sumW.toFixed(3)} t=${this.mixer.time.toFixed(3)}s`,
      );
    }

    // Advance AnimationMixer once (after all weights are finalized)
    this.refreshMixerWriteBindings();
    this.mixer.update(delta);

    // Phase 5: non-accumulating procedural layer (rest-basis model space)
    this.contactShadow.update(this.root, input.groundColliders ?? [], input.fallbackGroundY ?? 0, {
      airborne: input.airborne,
      crouch: Boolean(input.crouching),
      skipRaycast: (input.lodDistanceMeters ?? 0) > 40 || this.state === 'HIT_KNOCKDOWN' || this.state === 'GET_UP',
    });
    const isNonStandingState = this.state === 'HIT_KNOCKDOWN' || this.state === 'GET_UP';
    this.procedural.apply(this.procBones, {
      timeSec: this.elapsedSec,
      delta,
      planarSpeedMps: weights.smoothedSpeedMps,
      forwardAccelMps2: fwdAccelMps2,
      localForwardMps: weights.smoothedForwardMps,
      localLateralMps: weights.smoothedLateralMps,
      lateralAccelMps2: latAccelMps2,
      desiredHeadingRad: input.desiredHeadingRad,
      aimPitchRad: input.aimPitchRad ?? 0,
      suppressAim: isNonStandingState,
      landingSpeedUnits: input.landingSpeedUnits ?? 0,
      lookTargetYawRad: input.lookTargetYawRad ?? 0,
      lookTargetPitchRad: input.lookTargetPitchRad ?? 0,
      lookTargetInFront: input.lookTargetInFront ?? true,
      aiming: Boolean(input.aiming),
      justJumped: input.justJumped,
      justLanded: input.justLanded,
      hitKickPitchRad: this.hitReactions.kickPitchRad,
      hitKickRollRad: this.hitReactions.kickRollRad,
    });

    // Segment 3 upper-body additive weapon layer (driven by WeaponAnimator output)
    this.applyUpperBodyAdditive(
      delta,
      input.weaponAdditiveContext ?? { aiming: Boolean(input.aiming) },
    );

    const groundY = input.fallbackGroundY ?? 0;
    // Phase 6: two-bone foot IK grounding (suppressed for non-standing poses).
    // WP 5.0: runs BEFORE the spring-bone solver so the thigh/calf capsules used by cloth
    // collision are built from the final (post-IK) leg pose of this frame, not the previous one.
    const pelvisWorldY = this.ikBones.pelvis
      ? this.ikBones.pelvis.getWorldPosition(this.tempPelvisPos).y
      : groundY + 1.0488 * METERS_TO_UNITS;
    const restPelvisHeightUnits = 1.0488 * METERS_TO_UNITS;
    const isPelvisBelowHalf = pelvisWorldY - groundY < restPelvisHeightUnits * 0.5;
    if (isNonStandingState || isPelvisBelowHalf) this.footIK.suspend(delta);
    const ikTel = this.footIK.update(
      delta,
      this.ikBones,
      input.groundColliders ?? [],
      groundY,
      input.airborne || isNonStandingState || isPelvisBelowHalf,
    );

    // WP 5.2: optional post-pose (weapon mount / arm IK) before the cloth solver reads the capsules.
    if (input.postPoseHook) {
      // No full updateMatrixWorld here: weaponMount / supportHandIK already refresh the bones they
      // read via targeted updateWorldMatrix(true, ...), and the solver's ANCHOR_ORDER refresh below
      // (root..pelvis..spine..clavicle..hand, topological) rebuilds the IK'd arm matrices for the
      // capsules. A full skeleton update here doubled matrix work per frame (stress budget).
      input.postPoseHook();
    }

    // Phase 7: 36 primary spring drivers (358 secondary inherit/interpolate), after all body layers.
    // Pass character-local velocity (+lateral = right, +forward = facing dir) so cloth lags opposite travel
    const localLateralUnits = targetLateralMps * METERS_TO_UNITS;
    const localForwardUnits = targetForwardMps * METERS_TO_UNITS;
    this.springs.update(delta, localLateralUnits, localForwardUnits, this.elapsedSec, {
      headingRad: input.desiredHeadingRad,
      groundY,
      crouching: Boolean(input.crouching),
      lodDistanceMeters: input.lodDistanceMeters ?? 0,
    });

    // Check root quaternion for NaN safety
    if (!Number.isFinite(this.root.position.x) || !Number.isFinite(this.root.position.y) || !Number.isFinite(this.root.rotation.y)) {
      this.nanDetected = true;
    }

    const t1 = typeof performance !== 'undefined' ? performance.now() : 0;
    this.lastUpdateCostMs = Math.max(0, t1 - t0);

    // Optional DEV-ONLY periodic console logger
    if (this.devLogIntervalFrames > 0) {
      this.devDebugTick++;
      if (this.devDebugTick % this.devLogIntervalFrames === 0) {
        console.log(
          `[AnimDebug] state=${this.state} speed=${weights.smoothedSpeedMps.toFixed(2)}m/s ` +
          `w=(${weights.idle.toFixed(2)},${weights.walk.toFixed(2)},${weights.run.toFixed(2)}) ` +
          `ts=(${weights.timeScaleWalk.toFixed(2)},${weights.timeScaleRun.toFixed(2)}) mixerTs=${this.mixer.timeScale.toFixed(2)}`,
        );
      }
    }

    return {
      state: this.state,
      planarSpeedMps: weights.smoothedSpeedMps,
      targetSpeedMps,
      weightIdle: weights.idle,
      weightWalk: weights.walk,
      weightRun: weights.run,
      timeScaleWalk: weights.timeScaleWalk,
      timeScaleRun: weights.timeScaleRun,
      mixerTimeScale: this.mixer.timeScale,
      footIKLeftDist: ikTel.leftGroundDist,
      footIKRightDist: ikTel.rightGroundDist,
      frameDeltaMs: this.lastDeltaMs,
      updateCostMs: this.lastUpdateCostMs,
      hitCooldownSec: this.hitReactions.cooldownTimer,
      hitPhase: this.hitReactions.phase,
      primarySpringCount: this.springs.primaryCount,
      nanDetected: this.nanDetected,
    };
  }

  /**
   * Stress test: rapid stop/start, 180-deg reversals, jump spam, hit spam,
   * and 500 ms delta injection. Asserts no NaNs, no exploded rotations, no stuck hits.
   */
  runStressTest(): StressTestReport {
    let nanFound = false;
    let explodedRotationFound = false;
    let maxStepMs = 0;
    let totalMs = 0;
    const steps = 120;

    for (let i = 0; i < steps; i++) {
      const injectedDelta = i === 60 ? 0.5 : 1 / 60;
      const stopStart = i % 10 < 5 ? 240 : 0;
      const heading = i % 20 < 10 ? 0 : Math.PI;
      const justJumped = i % 15 === 0;
      if (i % 12 === 0) {
        this.triggerHit({ kind: i % 36 === 0 ? 'knockdown' : i % 24 === 0 ? 'heavy' : 'light', localDirX: (i % 2) * 2 - 1, localDirZ: 1 });
      }
      const snap = this.update({
        rawDelta: injectedDelta,
        velXUnits: stopStart,
        velZUnits: 0,
        verticalVelocityUnits: justJumped ? 300 : 0,
        airborne: justJumped,
        justJumped,
        justLanded: i % 15 === 4,
        desiredHeadingRad: heading,
      });
      maxStepMs = Math.max(maxStepMs, snap.updateCostMs);
      totalMs += snap.updateCostMs;
      if (snap.nanDetected || Number.isNaN(snap.planarSpeedMps) || Number.isNaN(snap.weightIdle)) nanFound = true;
      for (const p of this.springs.primaries) {
        if (Math.abs(p.rx) > 1.5 || Math.abs(p.rz) > 1.5 || Number.isNaN(p.rx) || Number.isNaN(p.rz)) {
          explodedRotationFound = true;
        }
      }
    }

    // Drain remaining hit/get_up timers
    for (let i = 0; i < 120; i++) {
      this.update({
        rawDelta: 1 / 60,
        velXUnits: 0,
        velZUnits: 0,
        verticalVelocityUnits: 0,
        airborne: false,
        justJumped: false,
        justLanded: false,
        desiredHeadingRad: 0,
      });
    }

    return {
      steps,
      nanFound,
      explodedRotationFound,
      stuckHitFound: this.hitReactions.stuckHitDetected || this.hitReactions.phase !== 'NONE',
      maxStepMs,
      avgStepMs: totalMs / steps,
    };
  }
}
