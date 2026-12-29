import { type AnimState, QUANT_TARGETS, STATE_PRIORITY } from './clipContract';

export interface StateMachineInput {
  planarSpeedMps: number;
  airborne: boolean;
  verticalVelocity: number;
  justLanded: boolean;
  justJumped: boolean;
  headingDeltaDeg: number;
  hitState: 'NONE' | 'HIT_LIGHT' | 'HIT_HEAVY' | 'HIT_KNOCKDOWN' | 'GET_UP';
}

export interface StateTransition {
  from: AnimState;
  to: AnimState;
  fadeSec: number;
  reason: string;
}

export interface StateMachineConfig {
  idleToWalkFade: number;
  walkToRunFade: number;
  runToStopFade: number;
  jumpInFade: number;
  landInFade: number;
  landOutFade: number;
  turnOutFade: number;
  hitInFade: number;
  hitOutFade: number;
  getUpOutFade: number;
  turnEnterDeg: number;
  turnExitDeg: number;
  landCommitRatio: number;
}

export const defaultStateMachineConfig = (): StateMachineConfig => ({
  idleToWalkFade: QUANT_TARGETS.idleToWalkFade,
  walkToRunFade: QUANT_TARGETS.walkToRunFade,
  runToStopFade: QUANT_TARGETS.runToStopFade,
  jumpInFade: QUANT_TARGETS.jumpInFade,
  landInFade: QUANT_TARGETS.landInFade,
  landOutFade: QUANT_TARGETS.landOutFade,
  turnOutFade: QUANT_TARGETS.turnOutFade,
  hitInFade: QUANT_TARGETS.hitInFade,
  hitOutFade: QUANT_TARGETS.hitOutFade,
  getUpOutFade: QUANT_TARGETS.getUpOutFade,
  turnEnterDeg: 120,
  turnExitDeg: 10,
  landCommitRatio: 0.6,
});

/**
 * Priority-based state machine for locomotion, airborne, landing, turn-in-place,
 * and hit states. All transitions use seconds-based fade durations.
 */
export class AnimationStateMachine {
  readonly config: StateMachineConfig;
  state: AnimState = 'IDLE';
  previousState: AnimState = 'IDLE';
  stateElapsed = 0;
  transitionTimer = 0;
  activeFadeDuration = 0;
  turnDir: -1 | 0 | 1 = 0;

  constructor(config?: Partial<StateMachineConfig>) {
    this.config = { ...defaultStateMachineConfig(), ...config };
  }

  private isTransitionLocked(): boolean {
    return this.transitionTimer > 0;
  }

  canTransitionTo(next: AnimState, force = false): boolean {
    if (force) return true;
    if (next === this.state) return false;
    if (this.isTransitionLocked() && STATE_PRIORITY[next] <= STATE_PRIORITY[this.state]) {
      return false;
    }
    return true;
  }

  resolveFade(from: AnimState, to: AnimState): number {
    const c = this.config;
    if (to === 'HIT_LIGHT' || to === 'HIT_HEAVY' || to === 'HIT_KNOCKDOWN') return c.hitInFade;
    if (from === 'GET_UP') return c.getUpOutFade;
    if (from === 'HIT_LIGHT' || from === 'HIT_HEAVY' || from === 'HIT_KNOCKDOWN') return c.hitOutFade;
    if (to === 'JUMP_START' || to === 'AIRBORNE') return c.jumpInFade;
    if (to === 'LAND') return c.landInFade;
    if (from === 'LAND') return c.landOutFade;
    if (from === 'TURN_IN_PLACE') return c.turnOutFade;
    if (from === 'IDLE' && to === 'WALK') return c.idleToWalkFade;
    if (from === 'WALK' && to === 'RUN') return c.walkToRunFade;
    if ((from === 'RUN' || from === 'WALK') && to === 'IDLE') return c.runToStopFade;
    return 0.14;
  }

  update(delta: number, input: StateMachineInput): StateTransition | null {
    this.stateElapsed += delta;
    if (this.transitionTimer > 0) this.transitionTimer = Math.max(0, this.transitionTimer - delta);

    let desired: AnimState = this.state;
    let reason = '';

    // 1) Highest priority: Hit states
    if (input.hitState !== 'NONE') {
      desired = input.hitState;
      reason = `hit:${input.hitState}`;
    } else if (input.justJumped) {
      desired = 'JUMP_START';
      reason = 'jump_start';
    } else if (input.airborne) {
      desired = this.state === 'JUMP_START' && this.stateElapsed < 0.22 ? 'JUMP_START' : 'AIRBORNE';
      reason = desired === 'AIRBORNE' ? 'airborne' : 'jump_start';
    } else if (input.justLanded) {
      desired = 'LAND';
      reason = 'land';
    } else if (this.state === 'LAND' && this.stateElapsed < 0.24 * this.config.landCommitRatio) {
      desired = 'LAND';
      reason = 'land_commit';
    } else {
      // Turn-in-place loop: enter > 120 deg when nearly stationary, exit < 10 deg
      const absDelta = Math.abs(input.headingDeltaDeg);
      const nearlyStill = input.planarSpeedMps < 0.35;
      if (nearlyStill && (absDelta > this.config.turnEnterDeg || (this.state === 'TURN_IN_PLACE' && absDelta > this.config.turnExitDeg))) {
        desired = 'TURN_IN_PLACE';
        this.turnDir = input.headingDeltaDeg >= 0 ? 1 : -1;
        reason = 'turn_in_place';
      } else if (input.planarSpeedMps >= 3.2) {
        desired = 'RUN';
        this.turnDir = 0;
        reason = 'speed_run';
      } else if (input.planarSpeedMps >= 0.12) {
        desired = 'WALK';
        this.turnDir = 0;
        reason = 'speed_walk';
      } else {
        desired = 'IDLE';
        this.turnDir = 0;
        reason = 'idle';
      }
    }

    if (desired !== this.state && this.canTransitionTo(desired, input.hitState !== 'NONE' && STATE_PRIORITY[desired] > STATE_PRIORITY[this.state])) {
      const from = this.state;
      const fadeSec = this.resolveFade(from, desired);
      this.previousState = from;
      this.state = desired;
      this.stateElapsed = 0;
      this.activeFadeDuration = fadeSec;
      this.transitionTimer = fadeSec;
      return { from, to: desired, fadeSec, reason };
    }

    return null;
  }

  forceState(next: AnimState, fadeSec = 0.12): StateTransition {
    const from = this.state;
    this.previousState = from;
    this.state = next;
    this.stateElapsed = 0;
    this.activeFadeDuration = fadeSec;
    this.transitionTimer = fadeSec;
    return { from, to: next, fadeSec, reason: 'forced' };
  }
}
