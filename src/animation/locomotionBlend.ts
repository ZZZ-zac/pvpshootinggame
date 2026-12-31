import type * as THREE from 'three';
import { QUANT_TARGETS } from './clipContract';

export interface LocomotionBlendConfig {
  walkFullSpeedMps: number;
  runStartSpeedMps: number;
  runFullSpeedMps: number;
  walkRefSpeedMps: number;
  runRefSpeedMps: number;
  strafeRefSpeedMps: number;
  accelMps2: number;
  decelMps2: number;
  timeScaleMin: number;
  timeScaleMax: number;
  slideWarnThresholdMps: number;
  devAntiSlideGuard: boolean;
}

export const defaultLocomotionConfig = (): LocomotionBlendConfig => ({
  walkFullSpeedMps: 2.0,
  runStartSpeedMps: 1.6,
  runFullSpeedMps: 4.5,
  walkRefSpeedMps: QUANT_TARGETS.walkRefSpeedMps,
  runRefSpeedMps: QUANT_TARGETS.runRefSpeedMps,
  strafeRefSpeedMps: 3.6,
  accelMps2: 10.0,
  decelMps2: 13.0,
  timeScaleMin: QUANT_TARGETS.timeScaleMin,
  timeScaleMax: QUANT_TARGETS.timeScaleMax,
  slideWarnThresholdMps: 1.25,
  devAntiSlideGuard: false,
});

export interface BlendWeights {
  idle: number;
  walk: number;
  run: number;
  strafeL: number;
  strafeR: number;
  timeScaleWalk: number;
  timeScaleRun: number;
  timeScaleStrafe: number;
  smoothedSpeedMps: number;
  smoothedForwardMps: number;
  smoothedLateralMps: number;
  normalizedPhase: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / Math.max(1e-5, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * 2D locomotion blend space on local (forward, lateral) planar speed (m/s)
 * with overlapping smoothstep regions, normalized phase synchronization,
 * stride-matched timeScale (including strafe_l / strafe_r), and anti-slide guard.
 *
 * Invariant: idle + walk + run + strafeL + strafeR == 1.000
 */
export class LocomotionBlendSpace {
  readonly config: LocomotionBlendConfig;
  smoothedSpeedMps = 0;
  smoothedForwardMps = 0;
  smoothedLateralMps = 0;
  private forwardDirSign: 1 | -1 = 1;
  private lastSlideWarnTime = -10;
  readonly weights: BlendWeights = {
    idle: 1,
    walk: 0,
    run: 0,
    strafeL: 0,
    strafeR: 0,
    timeScaleWalk: 1,
    timeScaleRun: 1,
    timeScaleStrafe: 1,
    smoothedSpeedMps: 0,
    smoothedForwardMps: 0,
    smoothedLateralMps: 0,
    normalizedPhase: 0,
  };

  constructor(config?: Partial<LocomotionBlendConfig>) {
    this.config = { ...defaultLocomotionConfig(), ...config };
  }

  /**
   * Computes overlapping idle/walk/run/strafe_l/strafe_r weights and updates
   * timeScales every frame. Pass targetLateralMps / strafe actions for 2D strafing;
   * omitting them preserves 1D forward-only behavior.
   */
  update(
    delta: number,
    targetForwardMps: number,
    idleAction: THREE.AnimationAction | undefined,
    walkAction: THREE.AnimationAction | undefined,
    runAction: THREE.AnimationAction | undefined,
    elapsedSec = 0,
    applyWeights = true,
    weightScale = 1,
    targetLateralMps = 0,
    strafeLAction?: THREE.AnimationAction,
    strafeRAction?: THREE.AnimationAction,
  ): BlendWeights {
    const cfg = this.config;
    const fRate = Math.abs(targetForwardMps) > Math.abs(this.smoothedForwardMps) ? cfg.accelMps2 : cfg.decelMps2;
    const lRate = Math.abs(targetLateralMps) > Math.abs(this.smoothedLateralMps) ? cfg.accelMps2 : cfg.decelMps2;
    this.smoothedForwardMps += (targetForwardMps - this.smoothedForwardMps) * (1 - Math.exp(-fRate * delta));
    this.smoothedLateralMps += (targetLateralMps - this.smoothedLateralMps) * (1 - Math.exp(-lRate * delta));

    const speed = Math.hypot(this.smoothedForwardMps, this.smoothedLateralMps);
    this.smoothedSpeedMps = speed;
    const absF = Math.abs(this.smoothedForwardMps);
    const absL = Math.abs(this.smoothedLateralMps);
    // Hysteresis around zero prevents sign chatter when stopping
    if (this.smoothedForwardMps < -0.08) this.forwardDirSign = -1;
    else if (this.smoothedForwardMps > 0.08) this.forwardDirSign = 1;

    // Overall idle vs moving blend
    const wMove = smoothstep(0.08, cfg.walkFullSpeedMps, speed);
    const wIdle = Math.max(0, 1 - wMove);

    // 2D directional split between forward (walk/run) and lateral (strafe_l / strafe_r)
    const hasStrafeActions = Boolean(strafeLAction || strafeRAction);
    const sumSq = absF * absF + absL * absL;
    const lateralRatio = hasStrafeActions && sumSq > 1e-4 ? (absL * absL) / sumSq : 0;
    const forwardRatio = 1 - lateralRatio;

    // Cap run posture slightly when backpedaling so S-key retreat stays upright & controlled
    const rawRunBlend = smoothstep(cfg.runStartSpeedMps, cfg.runFullSpeedMps, speed);
    const runBlend = this.forwardDirSign < 0 ? rawRunBlend * 0.65 : rawRunBlend;
    const wFwdMove = wMove * forwardRatio;
    const wRun = wFwdMove * runBlend;
    const wWalk = wFwdMove * (1 - runBlend);

    // Smooth signed crossfade between strafe_l and strafe_r across zero for crisp A/D jiggle-peeking
    const wStrafeTotal = wMove * lateralRatio;
    const strafeRightFrac = smoothstep(-0.35, 0.35, this.smoothedLateralMps);
    const wStrafeR = wStrafeTotal * strafeRightFrac;
    const wStrafeL = wStrafeTotal * (1 - strafeRightFrac);

    // Stride-matched timeScale clamped to [0.6, 1.6], signed negative when moving backward
    const absTsWalk = speed > 0.05
      ? clamp(speed / Math.max(0.1, cfg.walkRefSpeedMps), cfg.timeScaleMin, cfg.timeScaleMax)
      : 1;
    const absTsRun = speed > 0.05
      ? clamp(speed / Math.max(0.1, cfg.runRefSpeedMps), cfg.timeScaleMin, cfg.timeScaleMax)
      : 1;
    const tsWalk = this.forwardDirSign * absTsWalk;
    const tsRun = this.forwardDirSign * absTsRun;
    const strafeSpeedRef = Math.max(absL, speed * 0.65);
    const tsStrafe = strafeSpeedRef > 0.05
      ? clamp(strafeSpeedRef / Math.max(0.1, cfg.strafeRefSpeedMps), cfg.timeScaleMin, cfg.timeScaleMax)
      : 1;

    // Phase-sync walk, run, and strafe via normalized phase
    let normPhase = 0;
    const wDur = walkAction ? walkAction.getClip().duration || 0.85 : 0.85;
    const rDur = runAction ? runAction.getClip().duration || 0.58 : 0.58;
    const sLDur = strafeLAction ? strafeLAction.getClip().duration || 0.68 : 0.68;
    const sRDur = strafeRAction ? strafeRAction.getClip().duration || 0.68 : 0.68;
    if (wStrafeTotal > wFwdMove) {
      if (wStrafeL >= wStrafeR && strafeLAction) {
        normPhase = ((strafeLAction.time / sLDur) % 1 + 1) % 1;
      } else if (strafeRAction) {
        normPhase = ((strafeRAction.time / sRDur) % 1 + 1) % 1;
      }
      if (walkAction) walkAction.time = normPhase * wDur;
      if (runAction) runAction.time = normPhase * rDur;
      if (strafeLAction && wStrafeR > wStrafeL) strafeLAction.time = normPhase * sLDur;
      if (strafeRAction && wStrafeL >= wStrafeR) strafeRAction.time = normPhase * sRDur;
    } else if (walkAction && runAction) {
      if (wWalk >= wRun) {
        normPhase = ((walkAction.time / wDur) % 1 + 1) % 1;
        runAction.time = normPhase * rDur;
      } else {
        normPhase = ((runAction.time / rDur) % 1 + 1) % 1;
        walkAction.time = normPhase * wDur;
      }
      if (strafeLAction) strafeLAction.time = normPhase * sLDur;
      if (strafeRAction) strafeRAction.time = normPhase * sRDur;
    }

    // Always keep stride-matched timeScales fresh
    if (walkAction) walkAction.setEffectiveTimeScale(tsWalk);
    if (runAction) runAction.setEffectiveTimeScale(tsRun);
    if (strafeLAction) strafeLAction.setEffectiveTimeScale(tsStrafe);
    if (strafeRAction) strafeRAction.setEffectiveTimeScale(tsStrafe);

    if (applyWeights) {
      const scale = clamp(weightScale, 0, 1);
      if (idleAction) idleAction.setEffectiveWeight(wIdle * scale);
      if (walkAction) walkAction.setEffectiveWeight(wWalk * scale);
      if (runAction) runAction.setEffectiveWeight(wRun * scale);
      if (strafeLAction) strafeLAction.setEffectiveWeight(wStrafeL * scale);
      if (strafeRAction) strafeRAction.setEffectiveWeight(wStrafeR * scale);
    }

    // DEV-only anti-slide guard
    if (cfg.devAntiSlideGuard && speed > 0.3 && elapsedSec - this.lastSlideWarnTime > 1.5) {
      const playbackSpeed =
        wWalk * (absTsWalk * cfg.walkRefSpeedMps) +
        wRun * (absTsRun * cfg.runRefSpeedMps) +
        wStrafeTotal * (tsStrafe * cfg.strafeRefSpeedMps);
      if (Math.abs(playbackSpeed - speed) > cfg.slideWarnThresholdMps) {
        this.lastSlideWarnTime = elapsedSec;
        console.warn(
          `[LocomotionBlend] Anti-slide: ground=${speed.toFixed(2)} m/s vs playback=${playbackSpeed.toFixed(2)} m/s (tsWalk=${tsWalk.toFixed(2)}, tsRun=${tsRun.toFixed(2)}, tsStrafe=${tsStrafe.toFixed(2)})`,
        );
      }
    }

    this.weights.idle = wIdle;
    this.weights.walk = wWalk;
    this.weights.run = wRun;
    this.weights.strafeL = wStrafeL;
    this.weights.strafeR = wStrafeR;
    this.weights.timeScaleWalk = tsWalk;
    this.weights.timeScaleRun = tsRun;
    this.weights.timeScaleStrafe = tsStrafe;
    this.weights.smoothedSpeedMps = speed;
    this.weights.smoothedForwardMps = this.smoothedForwardMps;
    this.weights.smoothedLateralMps = this.smoothedLateralMps;
    this.weights.normalizedPhase = normPhase;
    return this.weights;
  }
}
