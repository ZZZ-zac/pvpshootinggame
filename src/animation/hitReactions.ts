import { ASTERIA_SCALE, QUANT_TARGETS } from './clipContract';

export type HitKind = 'light' | 'heavy' | 'knockdown';
export type HitClipName = 'hit_front' | 'hit_back' | 'hit_left' | 'hit_right' | 'stagger_heavy' | 'knockdown' | 'get_up';
export type HitPhase = 'NONE' | 'HIT_LIGHT' | 'HIT_HEAVY' | 'HIT_KNOCKDOWN' | 'GET_UP';

export interface HitReactionConfig {
  hitStopDurationSec: number; // 0.04 - 0.07s (2-4 frames)
  hitStopTimeScale: number;
  hitStopRampSec: number;
  cooldownSec: number; // 0.25 - 0.4s
  commitRatio: number; // 0.50 - 0.60
  lightThreshold: number;
  heavyThreshold: number;
  impulseDampK: number;
  hitLightAmplitudeScale: number;
}

export const defaultHitReactionConfig = (): HitReactionConfig => ({
  hitStopDurationSec: 0.055,
  hitStopTimeScale: 0.05,
  hitStopRampSec: 0.08,
  cooldownSec: QUANT_TARGETS.hitCooldownSec,
  commitRatio: 0.55,
  lightThreshold: 1,
  heavyThreshold: 45,
  impulseDampK: 9.0,
  hitLightAmplitudeScale: 0.6,
});

export interface HitEvent {
  kind: HitKind;
  /** Direction vector in character-local space from attacker -> victim (x=right, z=forward). */
  localDirX: number;
  localDirZ: number;
  damage?: number;
}

const HIT_DURATIONS: Record<HitClipName, number> = {
  hit_front: 0.22,
  hit_back: 0.22,
  hit_left: 0.22,
  hit_right: 0.22,
  stagger_heavy: 0.45,
  knockdown: 0.75,
  get_up: 0.90,
};

/**
 * Phase 4B Hit Reaction System:
 * - Directional light hit selection (45° dominant axis boundary) as upper-body-additive
 * - Full-body heavy stagger, knockdown -> get_up chain (committed, uninterruptible)
 * - Delta-accumulated hit-stop (never setTimeout)
 * - Exponentially damped displacement impulse (in game units u) + torso kick radians
 * - Per-character cooldown & stuck-HIT assertion
 */
export class HitReactionSystem {
  readonly config: HitReactionConfig;
  phase: HitPhase = 'NONE';
  activeClip: HitClipName | null = null;
  phaseElapsed = 0;
  phaseDuration = 0;
  cooldownTimer = 0;
  hitStopRemaining = 0;
  hitStopRampElapsed = 0;
  isAdditive = false;

  /** Exponentially damped impulse offset in game units (u). */
  impulseX = 0;
  impulseZ = 0;
  /** Rotation kick in radians (3-8 deg) fed into procedural follow-through springs. */
  kickPitchRad = 0;
  kickRollRad = 0;

  /** Stuck-HIT assertion flag for Phase 9 verification. */
  stuckHitDetected = false;

  constructor(config?: Partial<HitReactionConfig>) {
    this.config = { ...defaultHitReactionConfig(), ...config };
  }

  selectDirectionClip(localDirX: number, localDirZ: number): HitClipName {
    // Dominant axis with 45-deg boundary; diagonal prefers larger component
    if (Math.abs(localDirZ) >= Math.abs(localDirX)) {
      return localDirZ >= 0 ? 'hit_front' : 'hit_back';
    }
    return localDirX >= 0 ? 'hit_left' : 'hit_right';
  }

  isCommitted(): boolean {
    if (this.phase === 'NONE') return false;
    if (this.phase === 'GET_UP') return true;
    return this.phaseElapsed < this.phaseDuration * this.config.commitRatio;
  }

  trigger(ev: HitEvent): HitClipName | null {
    // Cannot interrupt committed window, GET_UP, or active cooldown
    if (this.cooldownTimer > 0 && ev.kind === 'light') return null;
    if (this.phase === 'GET_UP') return null;
    if (this.isCommitted() && ev.kind !== 'knockdown') return null;

    let clip: HitClipName;
    if (ev.kind === 'knockdown') {
      this.phase = 'HIT_KNOCKDOWN';
      clip = 'knockdown';
      this.isAdditive = false;
    } else if (ev.kind === 'heavy' || (ev.damage !== undefined && ev.damage >= this.config.heavyThreshold)) {
      this.phase = 'HIT_HEAVY';
      clip = 'stagger_heavy';
      this.isAdditive = false;
    } else {
      this.phase = 'HIT_LIGHT';
      clip = this.selectDirectionClip(ev.localDirX, ev.localDirZ);
      this.isAdditive = true;
    }

    this.activeClip = clip;
    this.phaseElapsed = 0;
    this.phaseDuration = HIT_DURATIONS[clip];
    this.cooldownTimer = this.config.cooldownSec;
    this.hitStopRemaining = this.config.hitStopDurationSec;
    this.hitStopRampElapsed = 0;

    // Normalize direction & apply small damped displacement (0.1 - 0.4 m * ASTERIA_SCALE)
    const len = Math.hypot(ev.localDirX, ev.localDirZ) || 1;
    const nx = ev.localDirX / len;
    const nz = ev.localDirZ / len;
    const meters = ev.kind === 'knockdown' ? 0.40 : ev.kind === 'heavy' ? 0.28 : 0.12;
    this.impulseX = nx * meters * ASTERIA_SCALE;
    this.impulseZ = nz * meters * ASTERIA_SCALE;

    const kickDeg =
      ev.kind === 'knockdown'
        ? 8.0
        : ev.kind === 'heavy'
          ? 6.5 * 0.65
          : 3.5 * this.config.hitLightAmplitudeScale;
    const kickRad = (kickDeg * Math.PI) / 180;
    this.kickPitchRad = -nz * kickRad;
    this.kickRollRad = nx * kickRad;
    return clip;
  }

  /**
   * Advances hit-stop, timers, and damped impulse.
   * Returns the effective mixer timeScale multiplier (0.05 during hit-stop, ramping to 1.0).
   */
  update(delta: number): { timeScale: number; finishedClip: HitClipName | null; autoStartedClip: HitClipName | null } {
    let timeScale = 1.0;
    if (this.cooldownTimer > 0) this.cooldownTimer = Math.max(0, this.cooldownTimer - delta);

    // Decay impulse and rotation kick exponentially
    const decay = Math.exp(-this.config.impulseDampK * delta);
    this.impulseX *= decay;
    this.impulseZ *= decay;
    this.kickPitchRad *= decay;
    this.kickRollRad *= decay;

    if (this.hitStopRemaining > 0) {
      this.hitStopRemaining = Math.max(0, this.hitStopRemaining - delta);
      timeScale = this.config.hitStopTimeScale;
      return { timeScale, finishedClip: null, autoStartedClip: null };
    }
    if (this.hitStopRampElapsed < this.config.hitStopRampSec) {
      this.hitStopRampElapsed += delta;
      const t = Math.min(1, this.hitStopRampElapsed / Math.max(1e-4, this.config.hitStopRampSec));
      timeScale = this.config.hitStopTimeScale + (1 - this.config.hitStopTimeScale) * t;
    }

    if (this.phase === 'NONE') {
      return { timeScale, finishedClip: null, autoStartedClip: null };
    }

    this.phaseElapsed += delta * timeScale;
    let finishedClip: HitClipName | null = null;
    let autoStartedClip: HitClipName | null = null;

    if (this.phaseElapsed >= this.phaseDuration) {
      finishedClip = this.activeClip;
      if (this.phase === 'HIT_KNOCKDOWN') {
        this.phase = 'GET_UP';
        this.activeClip = 'get_up';
        this.phaseElapsed = 0;
        this.phaseDuration = HIT_DURATIONS.get_up;
        this.isAdditive = false;
        autoStartedClip = 'get_up';
      } else {
        this.phase = 'NONE';
        this.activeClip = null;
        this.phaseElapsed = 0;
        this.phaseDuration = 0;
        this.isAdditive = false;
      }
    }

    // Stuck-HIT guard: clip duration + max fade (0.30s)
    if (this.phase !== 'NONE' && this.phaseElapsed > this.phaseDuration + 0.35) {
      this.stuckHitDetected = true;
      this.phase = 'NONE';
      this.activeClip = null;
    }

    return { timeScale, finishedClip, autoStartedClip };
  }
}
