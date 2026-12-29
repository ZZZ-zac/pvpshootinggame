import type * as THREE from 'three';
import { QUANT_TARGETS } from './clipContract';

export interface LocomotionBlendConfig {
  walkFullSpeedMps: number;
  runStartSpeedMps: number;
  runFullSpeedMps: number;
  walkRefSpeedMps: number;
  runRefSpeedMps: number;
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
  timeScaleWalk: number;
  timeScaleRun: number;
  smoothedSpeedMps: number;
  normalizedPhase: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / Math.max(1e-5, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * 1D locomotion blend space on planarSpeed (m/s) with overlapping smoothstep regions,
 * normalized phase synchronization, stride-matched timeScale, and anti-slide guard.
 */
export class LocomotionBlendSpace {
  readonly config: LocomotionBlendConfig;
  smoothedSpeedMps = 0;
  private lastSlideWarnTime = -10;
  readonly weights: BlendWeights = {
    idle: 1,
    walk: 0,
    run: 0,
    timeScaleWalk: 1,
    timeScaleRun: 1,
    smoothedSpeedMps: 0,
    normalizedPhase: 0,
  };

  constructor(config?: Partial<LocomotionBlendConfig>) {
    this.config = { ...defaultLocomotionConfig(), ...config };
  }

  /**
   * Computes overlapping idle/walk/run weights and applies them directly to
   * the persistent AnimationActions (caller calls action.play() once at init).
   */
  update(
    delta: number,
    targetPlanarSpeedMps: number,
    idleAction: THREE.AnimationAction | undefined,
    walkAction: THREE.AnimationAction | undefined,
    runAction: THREE.AnimationAction | undefined,
    elapsedSec = 0,
  ): BlendWeights {
    const cfg = this.config;
    // Exponential velocity damping (walk->run ramps over ~0.5s rather than stepping)
    const rate = targetPlanarSpeedMps > this.smoothedSpeedMps ? cfg.accelMps2 : cfg.decelMps2;
    this.smoothedSpeedMps += (targetPlanarSpeedMps - this.smoothedSpeedMps) * (1 - Math.exp(-rate * delta));
    const speed = Math.max(0, this.smoothedSpeedMps);

    // Overlapping smoothstep blend regions
    const wRun = smoothstep(cfg.runStartSpeedMps, cfg.runFullSpeedMps, speed);
    const wMove = smoothstep(0.08, cfg.walkFullSpeedMps, speed);
    const wWalk = wMove * (1 - wRun);
    const wIdle = Math.max(0, 1 - wMove);

    // Stride-matched timeScale clamped to [0.6, 1.6]
    const tsWalk = speed > 0.05
      ? clamp(speed / Math.max(0.1, cfg.walkRefSpeedMps), cfg.timeScaleMin, cfg.timeScaleMax)
      : 1;
    const tsRun = speed > 0.05
      ? clamp(speed / Math.max(0.1, cfg.runRefSpeedMps), cfg.timeScaleMin, cfg.timeScaleMax)
      : 1;

    // Phase-sync walk and run via normalized phase
    let normPhase = 0;
    if (walkAction && runAction) {
      const wDur = walkAction.getClip().duration || 0.85;
      const rDur = runAction.getClip().duration || 0.58;
      if (wWalk >= wRun) {
        normPhase = ((walkAction.time / wDur) % 1 + 1) % 1;
        runAction.time = normPhase * rDur;
      } else {
        normPhase = ((runAction.time / rDur) % 1 + 1) % 1;
        walkAction.time = normPhase * wDur;
      }
    }

    if (idleAction) idleAction.setEffectiveWeight(wIdle);
    if (walkAction) {
      walkAction.setEffectiveWeight(wWalk);
      walkAction.setEffectiveTimeScale(tsWalk);
    }
    if (runAction) {
      runAction.setEffectiveWeight(wRun);
      runAction.setEffectiveTimeScale(tsRun);
    }

    // DEV-only anti-slide guard
    if (cfg.devAntiSlideGuard && speed > 0.3 && elapsedSec - this.lastSlideWarnTime > 1.5) {
      const playbackSpeed = wWalk * (tsWalk * cfg.walkRefSpeedMps) + wRun * (tsRun * cfg.runRefSpeedMps);
      if (Math.abs(playbackSpeed - speed) > cfg.slideWarnThresholdMps) {
        this.lastSlideWarnTime = elapsedSec;
        console.warn(
          `[LocomotionBlend] Anti-slide: ground=${speed.toFixed(2)} m/s vs playback=${playbackSpeed.toFixed(2)} m/s (tsWalk=${tsWalk.toFixed(2)}, tsRun=${tsRun.toFixed(2)})`,
        );
      }
    }

    this.weights.idle = wIdle;
    this.weights.walk = wWalk;
    this.weights.run = wRun;
    this.weights.timeScaleWalk = tsWalk;
    this.weights.timeScaleRun = tsRun;
    this.weights.smoothedSpeedMps = speed;
    this.weights.normalizedPhase = normPhase;
    return this.weights;
  }
}
