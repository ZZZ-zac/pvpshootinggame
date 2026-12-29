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
  /** Populated in Segment 3. Do NOT read weapon IDs here in Segment 2. */
  aiming: boolean;
}

export interface AnimatorUpdateInput {
  /** Raw frame delta in seconds; clamped to 1/30 internally. */
  rawDelta: number;
  /** Horizontal world velocity in game units/sec (converted to m/s via METERS_TO_UNITS). */
  velXUnits: number;
  velZUnits: number;
  verticalVelocityUnits: number;
  airborne: boolean;
  justJumped: boolean;
  justLanded: boolean;
  desiredHeadingRad: number;
  lookTargetYawRad?: number;
  lookTargetPitchRad?: number;
  lookTargetInFront?: boolean;
  /** External aiming flag consumed by head look-at (supplied in Segment 3). */
  aiming?: boolean;
  groundColliders?: readonly THREE.Object3D[];
  fallbackGroundY?: number;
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
  readonly camera = new CameraCoupling();

  private readonly procBones: ProceduralBones;
  private readonly ikBones: FootIKBones;
  private elapsedSec = 0;
  private prevSpeedMps = 0;
  private activeAdditiveHit: THREE.AnimationAction | null = null;
  private lastDeltaMs = 0;
  private lastUpdateCostMs = 0;
  private nanDetected = false;
  private devDebugTick = 0;
  public devLogIntervalFrames = 0; // 0 = off; set > 0 for DEV-ONLY periodic console log

  constructor(root: THREE.Object3D) {
    this.root = root;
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
      head: this.boneMap.get(KEY_BONES.head),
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
   * Loads all 42 contract clips (from assets/animations/index.json if present,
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
  }

  play(name: string, opts?: PlayOptions): THREE.AnimationAction | null {
    const action = this.actions.get(name);
    if (!action) return null;
    const entry = CLIP_CONTRACT_MAP.get(name);
    const fadeSec = opts?.fadeSec ?? 0.14;
    const loop = opts?.loop ?? entry?.loop ?? true;

    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    action.clampWhenFinished = opts?.clampWhenFinished ?? !loop;
    action.reset().setEffectiveTimeScale(opts?.timeScale ?? 1).setEffectiveWeight(opts?.weight ?? 1);

    if (this.currentAction && this.currentAction !== action) {
      this.previousAction = this.currentAction;
      this.currentAction.crossFadeTo(action, fadeSec, Boolean(opts?.warp));
    } else {
      action.fadeIn(fadeSec).play();
    }
    this.currentAction = action;
    return action;
  }

  triggerHit(ev: HitEvent): string | null {
    const clipName = this.hitReactions.trigger(ev);
    if (!clipName) return null;
    const action = this.actions.get(clipName);
    if (!action) return clipName;

    if (this.hitReactions.isAdditive) {
      // Upper-body additive over active locomotion (weight 1, blend in 0.05s)
      if (this.activeAdditiveHit && this.activeAdditiveHit !== action) {
        this.activeAdditiveHit.fadeOut(0.05);
      }
      action.reset().setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      action.setEffectiveWeight(1).setEffectiveTimeScale(1).fadeIn(0.05).play();
      this.activeAdditiveHit = action;
    } else {
      // Full-body replacement (stagger_heavy / knockdown / get_up)
      this.play(clipName, { fadeSec: this.stateMachine.config.hitInFade, loop: false, clampWhenFinished: true });
    }
    return clipName;
  }

  /**
   * Intentionally EMPTY in Segment 2.
   * Segment 3 fills this for weapon holding poses and FP viewmodel sync.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  applyUpperBodyAdditive(_delta: number, _ctx: UpperBodyAdditiveContext): void {
    // Reserved for Segment 3 (weapon layer). Do not add weapon logic here.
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

  update(input: AnimatorUpdateInput): AnimatorDebugSnapshot {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const delta = Math.max(0.0001, Math.min(input.rawDelta, MAX_ANIM_DELTA));
    this.elapsedSec += delta;
    this.lastDeltaMs = delta * 1000;

    const targetSpeedUnits = Math.hypot(input.velXUnits, input.velZUnits);
    const targetSpeedMps = targetSpeedUnits / METERS_TO_UNITS;
    const fwdAccelMps2 = (targetSpeedMps - this.prevSpeedMps) / delta;
    this.prevSpeedMps = targetSpeedMps;

    // Phase 4B: advance hit reactions & hit-stop timeScale
    const hitTick = this.hitReactions.update(delta);
    this.mixer.timeScale = hitTick.timeScale;
    if (hitTick.autoStartedClip === 'get_up') {
      this.play('get_up', { fadeSec: 0.10, loop: false, clampWhenFinished: true });
    }

    // Phase 3: 1D locomotion blend space
    const idleA = this.actions.get('idle');
    const walkA = this.actions.get('walk');
    const runA = this.actions.get('run');
    const weights = this.blendSpace.update(delta, targetSpeedMps, idleA, walkA, runA, this.elapsedSec);

    // Phase 4: priority state machine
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

    if (transition && transition.to !== 'IDLE' && transition.to !== 'WALK' && transition.to !== 'RUN' && transition.to !== 'HIT_LIGHT') {
      const clipName = this.resolveClipForState(transition.to, input.verticalVelocityUnits);
      const entry = CLIP_CONTRACT_MAP.get(clipName);
      this.play(clipName, {
        fadeSec: transition.fadeSec,
        loop: entry?.loop ?? false,
        warp: false,
      });
    } else if (transition && (transition.to === 'IDLE' || transition.to === 'WALK' || transition.to === 'RUN')) {
      const isWalkToRun = transition.from === 'WALK' && transition.to === 'RUN';
      if (isWalkToRun && walkA && runA) {
        // Phase-sync (warp) WALK -> RUN inside the persistent 1D blend space (Phase 3.3)
        const walkDur = walkA.getClip().duration;
        const runDur = runA.getClip().duration;
        if (walkDur > 0 && runDur > 0) {
          runA.time = (walkA.time / walkDur) * runDur;
        }
        if (this.devLogIntervalFrames > 0) {
          console.log(`[AnimDebug] WALK->RUN warp=true phaseSync runTime=${runA.time.toFixed(3)}s`);
        }
      }
      // Return smoothly to persistent locomotion blend space
      const backTarget = transition.to === 'RUN' ? runA : transition.to === 'WALK' ? walkA : idleA;
      if (this.currentAction && this.currentAction !== idleA && this.currentAction !== walkA && this.currentAction !== runA && backTarget) {
        this.currentAction.fadeOut(transition.fadeSec);
        backTarget.fadeIn(transition.fadeSec).play();
        this.currentAction = backTarget;
      }
    }

    // Advance AnimationMixer once
    this.mixer.update(delta);

    // Phase 5: non-accumulating procedural layer
    this.procedural.apply(this.procBones, {
      timeSec: this.elapsedSec,
      delta,
      planarSpeedMps: weights.smoothedSpeedMps,
      forwardAccelMps2: fwdAccelMps2,
      desiredHeadingRad: input.desiredHeadingRad,
      lookTargetYawRad: input.lookTargetYawRad ?? 0,
      lookTargetPitchRad: input.lookTargetPitchRad ?? 0,
      lookTargetInFront: input.lookTargetInFront ?? true,
      aiming: Boolean(input.aiming),
      justJumped: input.justJumped,
      justLanded: input.justLanded,
      hitKickPitchRad: this.hitReactions.kickPitchRad,
      hitKickRollRad: this.hitReactions.kickRollRad,
    });

    // Empty Segment 3 hook
    this.applyUpperBodyAdditive(delta, { aiming: Boolean(input.aiming) });

    // Phase 6: 36 primary spring drivers (358 secondary inherit/interpolate)
    this.springs.update(delta, input.velXUnits, input.velZUnits, this.elapsedSec);

    // Phase 7: two-bone foot IK grounding
    const ikTel = this.footIK.update(
      delta,
      this.ikBones,
      input.groundColliders ?? [],
      input.fallbackGroundY ?? 0,
      input.airborne,
    );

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
