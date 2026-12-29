/**
 * Final 42-clip contract, state priorities, transition timings, bone map,
 * and 36-primary / 358-secondary spring-bone grouping for Asteria Winter.
 *
 * Units: CS2/Hammer game units (u). ASTERIA_SCALE = 40 is applied ONCE on load
 * to the cloned character root; no secondary scaling occurs in CharacterAnimator.
 */

export const ASTERIA_SCALE = 40;
export const MAX_ANIM_DELTA = 1 / 30;
export const METERS_TO_UNITS = ASTERIA_SCALE;

export type ClipGroup = 'locomotion' | 'hit' | 'sniper' | 'rifle' | 'katana';
export type ClipLayer = 'lower-body' | 'upper-body-additive' | 'full-body';
export type ClipSource = 'procedural' | 'manual';

export interface ClipContractEntry {
  readonly name: string;
  readonly group: ClipGroup;
  readonly source: ClipSource;
  readonly layer: ClipLayer;
  readonly loop: boolean;
  readonly duration: number;
}

export const CLIP_CONTRACT: readonly ClipContractEntry[] = [
  // locomotion (14, lower-body, procedural)
  { name: 'idle', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: true, duration: 2.40 },
  { name: 'walk', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: true, duration: 0.85 },
  { name: 'run', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: true, duration: 0.58 },
  { name: 'sprint', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: true, duration: 0.48 },
  { name: 'crouch_idle', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: true, duration: 2.40 },
  { name: 'crouch_walk', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: true, duration: 1.10 },
  { name: 'strafe_l', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: true, duration: 0.68 },
  { name: 'strafe_r', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: true, duration: 0.68 },
  { name: 'jump_start', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: false, duration: 0.22 },
  { name: 'jump_apex', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: true, duration: 0.40 },
  { name: 'jump_fall', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: true, duration: 0.40 },
  { name: 'land', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: false, duration: 0.24 },
  { name: 'turn_l', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: true, duration: 0.50 },
  { name: 'turn_r', group: 'locomotion', source: 'procedural', layer: 'lower-body', loop: true, duration: 0.50 },
  // hit (7)
  { name: 'hit_front', group: 'hit', source: 'procedural', layer: 'upper-body-additive', loop: false, duration: 0.22 },
  { name: 'hit_back', group: 'hit', source: 'procedural', layer: 'upper-body-additive', loop: false, duration: 0.22 },
  { name: 'hit_left', group: 'hit', source: 'procedural', layer: 'upper-body-additive', loop: false, duration: 0.22 },
  { name: 'hit_right', group: 'hit', source: 'procedural', layer: 'upper-body-additive', loop: false, duration: 0.22 },
  { name: 'stagger_heavy', group: 'hit', source: 'procedural', layer: 'full-body', loop: false, duration: 0.45 },
  { name: 'knockdown', group: 'hit', source: 'manual', layer: 'full-body', loop: false, duration: 0.75 },
  { name: 'get_up', group: 'hit', source: 'manual', layer: 'full-body', loop: false, duration: 0.90 },
  // sniper (7, upper-body-additive, manual)
  { name: 'sniper_equip', group: 'sniper', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 1.25 },
  { name: 'sniper_idle', group: 'sniper', source: 'manual', layer: 'upper-body-additive', loop: true, duration: 2.40 },
  { name: 'sniper_ads', group: 'sniper', source: 'manual', layer: 'upper-body-additive', loop: true, duration: 0.22 },
  { name: 'sniper_fire', group: 'sniper', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 0.35 },
  { name: 'sniper_bolt', group: 'sniper', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 1.10 },
  { name: 'sniper_reload', group: 'sniper', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 3.67 },
  { name: 'sniper_unequip', group: 'sniper', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 0.30 },
  // rifle (6, upper-body-additive, manual)
  { name: 'rifle_equip', group: 'rifle', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 1.00 },
  { name: 'rifle_idle', group: 'rifle', source: 'manual', layer: 'upper-body-additive', loop: true, duration: 2.40 },
  { name: 'rifle_ads', group: 'rifle', source: 'manual', layer: 'upper-body-additive', loop: true, duration: 0.18 },
  { name: 'rifle_fire', group: 'rifle', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 0.14 },
  { name: 'rifle_reload', group: 'rifle', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 2.43 },
  { name: 'rifle_unequip', group: 'rifle', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 0.28 },
  // katana (8, upper-body-additive unless noted, manual)
  { name: 'katana_equip', group: 'katana', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 1.25 },
  { name: 'katana_guard', group: 'katana', source: 'manual', layer: 'upper-body-additive', loop: true, duration: 2.00 },
  { name: 'katana_swing_l', group: 'katana', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 0.38 },
  { name: 'katana_swing_r', group: 'katana', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 0.38 },
  { name: 'katana_heavy', group: 'katana', source: 'manual', layer: 'full-body', loop: false, duration: 0.62 },
  { name: 'katana_block', group: 'katana', source: 'manual', layer: 'upper-body-additive', loop: true, duration: 0.20 },
  { name: 'katana_block_hit', group: 'katana', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 0.24 },
  { name: 'katana_unequip', group: 'katana', source: 'manual', layer: 'upper-body-additive', loop: false, duration: 0.30 },
] as const;

export const CLIP_CONTRACT_MAP: ReadonlyMap<string, ClipContractEntry> = new Map(
  CLIP_CONTRACT.map((c) => [c.name, c]),
);

export type AnimState =
  | 'IDLE'
  | 'WALK'
  | 'RUN'
  | 'TURN_IN_PLACE'
  | 'JUMP_START'
  | 'AIRBORNE'
  | 'LAND'
  | 'HIT_LIGHT'
  | 'HIT_HEAVY'
  | 'HIT_KNOCKDOWN'
  | 'GET_UP';

/** Highest number = highest priority. */
export const STATE_PRIORITY: Record<AnimState, number> = {
  HIT_KNOCKDOWN: 100,
  GET_UP: 90,
  HIT_HEAVY: 80,
  HIT_LIGHT: 70,
  LAND: 60,
  JUMP_START: 50,
  AIRBORNE: 50,
  TURN_IN_PLACE: 40,
  RUN: 30,
  WALK: 20,
  IDLE: 10,
};

/** Segment 1 QUANT TARGETS (seconds, deg/s, deg/s^2, m/s). */
export const QUANT_TARGETS = {
  idleToWalkFade: 0.12,
  walkToRunFade: 0.18,
  runToStopFade: 0.16,
  jumpInFade: 0.10,
  landInFade: 0.10,
  landOutFade: 0.20,
  turnOutFade: 0.15,
  hitInFade: 0.05,
  hitOutFade: 0.20,
  getUpOutFade: 0.20,
  maxTurnRateDeg: 540,
  turnAccelDeg: 2800,
  walkRefSpeedMps: 3.1,
  runRefSpeedMps: 5.9,
  hitStopMinSec: 0.04,
  hitStopMaxSec: 0.07,
  hitCooldownSec: 0.30,
  timeScaleMin: 0.6,
  timeScaleMax: 1.6,
} as const;

/** Key skeleton bones verified in public/models/asteria_winter.glb (504 skin joints). */
export const KEY_BONES = {
  root: 'root',
  pelvis: 'pelvis',
  spine1: 'spine_01',
  spine2: 'spine_02',
  neck: 'neck_01',
  head: 'head',
  eyeL: 'eye_l',
  eyeR: 'eye_r',
  clavicleL: 'clavicle_l',
  clavicleR: 'clavicle_r',
  upperarmL: 'upperarm_l',
  lowerarmL: 'lowerarm_l',
  handL: 'hand_l',
  upperarmR: 'upperarm_r',
  lowerarmR: 'lowerarm_r',
  handR: 'hand_r',
  thighL: 'thigh_l',
  calfL: 'calf_l',
  footL: 'foot_l',
  ballL: 'ball_l',
  thighR: 'thigh_r',
  calfR: 'calf_r',
  footR: 'foot_r',
  ballR: 'ball_r',
  scabbardL1: 'dao_L01',
  scabbardL2: 'dao_L02',
} as const;

/** Exact 36 primary spring-driver bones (all other 358 inherit/interpolate). */
export const PRIMARY_SPRING_BONES = {
  hair: ['Hair_MB01', 'Hair_LB01', 'Hair_RB01', 'Hair_L01', 'Hair_L06', 'Hair_R01', 'Hair_R06'], // 7
  bangs: ['Bangs_LF01', 'Bangs_MF01', 'Bangs_MF04', 'Bangs_MF08', 'Bangs_RF01'], // 5
  cape: ['CapeL1', 'CapeR1'], // 2
  pifeng: ['Pifeng_L01', 'Pifeng_R01', 'Pifeng_MF01', 'Pifeng_MB01'], // 4
  collar: ['Cloth_L070', 'Cloth_R070', 'Cloth_MB070'], // 3
  tape: ['Tape_MF01'], // 1
  skirt: ['Skirt_0_0', 'Skirt_0_3', 'Skirt_0_6', 'Skirt_0_9', 'Skirt_0_12', 'Skirt_0_15'], // 6
  jacket: ['Jacket_0_1', 'Jacket_0_4', 'Jacket_0_7', 'Jacket_0_10', 'Jacket_0_13', 'Jacket_0_16'], // 6
  top: ['Top_0_4', 'Top_0_12'], // 2
} as const;
