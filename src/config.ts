export const CS2 = {
  tickRate: 64,
  mYaw: 0.022,
  mPitch: 0.022,
  gravity: 800,
  jumpVelocity: 301.992889,
  friction: 5.2,
  stopSpeed: 80, // CS2 default sv_stopspeed 80
  groundAccelerate: 5.5,
  airAccelerate: 12,
  airWishSpeedCap: 30,
  eyeHeight: 64,
  crouchEyeHeight: 46,
  playerHalfWidth: 16,
  playerHeight: 72,
  crouchHeight: 54,
  stepHeight: 18, // Source sv_stepsize for smooth stair climbing
  walkSpeedMultiplier: 0.52,
  crouchSpeedMultiplier: 0.34,
  accurateStopSpeed: 5, // u/s epsilon: only accurate when essentially stopped
  horizontalFov: 90, // 4:3 Hor+ base FOV (~73.74° vertical, ~106.26° horizontal on 16:9)
  baseAspect: 4 / 3,
  scopedHorizontalFov: [40, 15], // CS2 AWP zoom1=40°, zoom2=15° (4:3 Hor+)
  zoomSensitivityRatio: 1,
  viewRecoilTracking: 0.45, // CS2 view_recoil_tracking
} as const;

export type HitboxName = 'head' | 'chest' | 'stomach' | 'armLeft' | 'armRight' | 'legLeft' | 'legRight';

export type WeaponId = 'awp' | 'ak47' | 'm4a1' | 'm4a4' | 'deagle' | 'katana';

/**
 * Cumulative per-bullet recoil offsets in degrees, relative to bullet 1 (0, 0).
 * pitch: positive = UP (+rotation.x in Three.js)
 * yaw:   positive = RIGHT (negated to -rotation.y in Three.js when applied)
 */
export interface RecoilTable {
  pitch: number[];
  yaw: number[];
}

export interface WeaponDefinition {
  id: WeaponId;
  label: string;
  calibre: string;
  magazine: number;
  reserve: number;
  cycleTime: number;
  singleCycleTime?: number; // slightly slower cooldown when tapping single shots on auto weapons
  reloadTime: number;
  deployTime: number;
  maxSpeed: number;
  scopedMaxSpeed?: number;
  scoped: boolean;
  bolt: boolean;
  auto: boolean;
  baseDamage: number;
  armorPenetration: number;
  headshotMultiplier: number;
  rangeModifier: number; // damage multiplier per 500 units
  maxRange?: number; // optional hard raycast limit in Hammer units (defaults to 6000)
  accurateSpeedRatio: number; // CS2 ~34% of maxSpeed deadzone
  inaccuracyStand: number; // degrees
  inaccuracyCrouch: number; // degrees
  inaccuracyMove: number; // degrees at maxSpeed
  inaccuracyJump: number; // degrees while airborne
  inaccuracyUnscoped?: number; // extra degrees when firing sniper without scope (moving/airborne)
  inaccuracyUnscopedStand?: number; // reduced extra degrees when firing sniper unscoped while stopped on ground
  recoil: RecoilTable;
  melee?: boolean;
}

export const HITBOX_MULTIPLIERS: Record<HitboxName, number> = {
  head: 4.0,
  chest: 1.0,
  stomach: 0.88,
  armLeft: 0.75,
  armRight: 0.75,
  legLeft: 0.75,
  legRight: 0.75,
};

export const calculateCs2Damage = (
  weapon: WeaponDefinition,
  part: HitboxName,
  distance: number,
  hasArmor: boolean,
): number => {
  const distFalloff = Math.pow(weapon.rangeModifier, distance / 500);
  const partMult = part === 'head' ? weapon.headshotMultiplier : HITBOX_MULTIPLIERS[part];
  let dmg = weapon.baseDamage * distFalloff * partMult;
  if (hasArmor) {
    dmg *= weapon.armorPenetration;
  }
  return Math.max(1, Math.floor(dmg));
};

export const WEAPONS: Record<WeaponId, WeaponDefinition> = {
  awp: {
    id: 'awp', label: 'AWP', calibre: '.338 LAPUA', magazine: 5, reserve: 10, // post-Mar 2026: 2 spare mags
    cycleTime: 1.455, reloadTime: 3.67, deployTime: 1.25,
    maxSpeed: 145, scopedMaxSpeed: 145, scoped: true, bolt: true, auto: false,
    baseDamage: 115, armorPenetration: 0.975, headshotMultiplier: 4.0, rangeModifier: 0.99,
    accurateSpeedRatio: 0.34,
    inaccuracyStand: 0.03, inaccuracyCrouch: 0.02, inaccuracyMove: 9.5, inaccuracyJump: 12.0,
    inaccuracyUnscoped: 7.5,
    inaccuracyUnscopedStand: 2.2,
    recoil: { pitch: [0, 3.2], yaw: [0, 0.45] },
  },
  ak47: {
    id: 'ak47', label: 'AK-47', calibre: '7.62 MM', magazine: 30, reserve: 90,
    cycleTime: 0.1, singleCycleTime: 60 / 500, reloadTime: 2.43, deployTime: 1.0, // 600 RPM auto, 500 RPM single-shot
    maxSpeed: 215, scoped: false, bolt: false, auto: true,
    baseDamage: 36, armorPenetration: 0.775, headshotMultiplier: 4.0, rangeModifier: 0.98, maxRange: 2000,
    accurateSpeedRatio: 0.34,
    inaccuracyStand: 0.18, inaccuracyCrouch: 0.11, inaccuracyMove: 6.2, inaccuracyJump: 9.5,
    // Measured CS2 1.41.9.0 cumulative recoil (30 bullets, degrees, +pitch up, +yaw right)
    recoil: {
      pitch: [
        0.000, 1.015, 2.636, 4.437, 6.065, 7.507, 8.706, 9.486, 9.288, 9.491,
        10.048, 10.169, 9.874, 10.048, 10.256, 10.545, 10.919, 10.936, 10.452, 10.464,
        10.556, 10.879, 11.161, 10.982, 11.046, 11.184, 11.028, 10.135, 10.071, 10.071,
      ],
      yaw: [
        0.000, -0.048, 0.018, 0.036, -0.591, -1.009, -1.778, -0.895, 1.307, 2.594,
        1.927, 2.737, 4.069, 4.337, 2.350, 1.152, 0.322, -1.044, -2.928, -1.885,
        -2.118, -1.766, -1.313, -2.338, -2.612, -1.629, 0.209, 2.559, 3.547, 3.547,
      ],
    },
  },
  m4a1: {
    id: 'm4a1', label: 'M4A1-S', calibre: '5.56 MM', magazine: 20, reserve: 60, // post-Mar 2026: 3 spare mags
    cycleTime: 0.1, singleCycleTime: 60 / 500, reloadTime: 3.07, deployTime: 1.13, // 600 RPM auto, 500 RPM single-shot
    maxSpeed: 225, scoped: false, bolt: false, auto: true,
    baseDamage: 38, armorPenetration: 0.70, headshotMultiplier: 3.48, rangeModifier: 0.94, maxRange: 2000,
    accurateSpeedRatio: 0.34,
    inaccuracyStand: 0.12, inaccuracyCrouch: 0.08, inaccuracyMove: 5.0, inaccuracyJump: 8.5,
    // Measured CS2 1.41.9.0 cumulative recoil (20 bullets, degrees, +pitch up, +yaw right)
    recoil: {
      pitch: [
        0.000, 0.245, 0.901, 1.921, 2.928, 3.939, 4.639, 5.249, 5.297, 5.634,
        5.941, 5.829, 5.693, 5.498, 5.687, 5.982, 5.894, 5.717, 5.900, 5.888,
      ],
      yaw: [
        0.000, -0.006, 0.191, -0.072, 0.263, 0.477, -0.281, -0.680, -1.593, -1.229,
        -0.418, 0.782, 1.796, 2.690, 2.523, 2.106, 2.588, 3.130, 3.005, 2.981,
      ],
    },
  },
  m4a4: {
    id: 'm4a4', label: 'M4A4', calibre: '5.56 MM', magazine: 30, reserve: 120, // post-Mar 2026: 4 spare mags
    cycleTime: 0.09, singleCycleTime: 60 / 500, reloadTime: 3.07, deployTime: 1.13, // 667 RPM auto, 500 RPM single-shot
    maxSpeed: 225, scoped: false, bolt: false, auto: true,
    baseDamage: 33, armorPenetration: 0.70, headshotMultiplier: 4.0, rangeModifier: 0.97, maxRange: 2000,
    accurateSpeedRatio: 0.34,
    inaccuracyStand: 0.15, inaccuracyCrouch: 0.09, inaccuracyMove: 5.3, inaccuracyJump: 9.0,
    // Measured CS2 1.41.9.0 cumulative recoil (30 bullets, degrees, +pitch up, +yaw right)
    recoil: {
      pitch: [
        0.000, 0.567, 1.480, 2.743, 3.951, 5.267, 6.148, 6.931, 7.149, 7.518,
        7.929, 7.888, 7.735, 7.366, 7.618, 7.958, 7.934, 7.647, 7.929, 8.016,
        8.227, 8.233, 8.432, 8.624, 8.717, 8.811, 8.921, 9.026, 9.108, 9.114,
      ],
      yaw: [
        0.000, 0.018, 0.215, -0.036, 0.310, 0.656, -0.197, -0.794, -2.016, -1.665,
        -0.800, 0.734, 2.130, 3.434, 3.547, 3.100, 3.648, 4.372, 4.301, 2.559,
        1.855, 0.507, -0.078, -0.674, -0.203, -0.370, -0.573, -0.764, -0.985, -0.991,
      ],
    },
  },
  deagle: {
    id: 'deagle', label: 'DEAGLE', calibre: '.50 AE', magazine: 7, reserve: 21, // post-Mar 2026: 3 spare mags
    cycleTime: 0.225, reloadTime: 2.2, deployTime: 1.0,
    maxSpeed: 230, scoped: false, bolt: false, auto: false,
    baseDamage: 53, armorPenetration: 0.932, headshotMultiplier: 3.9, rangeModifier: 0.85,
    accurateSpeedRatio: 0.34,
    inaccuracyStand: 0.22, inaccuracyCrouch: 0.14, inaccuracyMove: 8.5, inaccuracyJump: 10.5,
    // Heavy cumulative kick that punishes spamming; recovers once you pause between shots
    recoil: {
      pitch: [0.00, 1.85, 3.60, 5.10, 6.30, 7.10, 7.60],
      yaw: [0.00, 0.15, -0.35, 0.45, -0.60, 0.55, -0.45],
    },
  },
  katana: {
    id: 'katana', label: 'KATANA', calibre: 'IAIJUTSU', magazine: 1, reserve: 0,
    cycleTime: 1.05, reloadTime: 0.1, deployTime: 1.25,
    maxSpeed: 260, scoped: false, bolt: false, auto: false, melee: true,
    baseDamage: 50, armorPenetration: 1.0, headshotMultiplier: 1.0, rangeModifier: 1.0, maxRange: 700,
    accurateSpeedRatio: 1.0,
    inaccuracyStand: 0, inaccuracyCrouch: 0, inaccuracyMove: 0, inaccuracyJump: 0,
    recoil: { pitch: [0], yaw: [0] },
  },
};

export const WEAPON_ORDER: WeaponId[] = ['awp', 'ak47', 'm4a1', 'm4a4', 'deagle', 'katana'];

export type TargetMode =
  | 'fixed'
  | 'moving'
  | 'jumping'
  | 'reaction'
  | 'flick'
  | 'track'
  | 'peek'
  | 'gap'
  | 'elevation'
  | 'battle';

export const TARGET_MODES: readonly TargetMode[] = [
  'fixed',
  'moving',
  'jumping',
  'reaction',
  'flick',
  'track',
  'peek',
  'gap',
  'elevation',
  'battle',
] as const;

export const MODE_LABELS: Record<TargetMode, string> = {
  fixed: '正面固定',
  moving: '兩側橫移',
  jumping: '背後跳躍',
  reaction: '反應區',
  flick: '甩槍',
  track: '跟槍',
  peek: '牆角探頭',
  gap: '窄縫狙擊',
  elevation: '高低差',
  battle: '戰術靶場',
};

export type PeekStyle = 'mixed' | 'wide' | 'jiggle' | 'crouch';

export type BayId = 'main' | 'peek' | 'west' | 'battle' | 'pvp';

export interface BaySpawn {
  id: BayId;
  label: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export const BAYS: readonly BaySpawn[] = [
  { id: 'main', label: '主射擊場', x: 0, y: CS2.eyeHeight, z: 0, yaw: 0 },
  { id: 'peek', label: '探頭區（東翼）', x: 1800, y: CS2.eyeHeight, z: 220, yaw: 0 },
  { id: 'west', label: '窄縫／高台區（西翼）', x: -1680, y: CS2.eyeHeight, z: 220, yaw: 0 },
  { id: 'battle', label: '戰術對戰場', x: 4400, y: CS2.eyeHeight, z: 220, yaw: 0 },
  { id: 'pvp', label: 'PvP 多層競技場', x: 7800, y: CS2.eyeHeight, z: 240, yaw: 0 },
] as const;

export const PVP_SPAWNS = [
  { x: 7800, y: CS2.eyeHeight, z: 240, yaw: 0 }, // South bunker (facing North)
  { x: 7800, y: CS2.eyeHeight, z: -1840, yaw: Math.PI }, // North bunker (facing South)
  { x: 6940, y: 144 + CS2.eyeHeight, z: -200, yaw: 0 }, // West Floor 1 balcony
  { x: 8660, y: 144 + CS2.eyeHeight, z: -1400, yaw: Math.PI }, // East Floor 1 balcony
] as const;

export const TEAM_SPAWNS = {
  blue: [
    { x: 7800, y: CS2.eyeHeight, z: 240, yaw: 0 },
    { x: 7660, y: CS2.eyeHeight, z: 280, yaw: 0 },
    { x: 7940, y: CS2.eyeHeight, z: 280, yaw: 0 },
    { x: 7520, y: CS2.eyeHeight, z: 220, yaw: 0 },
  ],
  gold: [
    { x: 7800, y: CS2.eyeHeight, z: -1840, yaw: Math.PI },
    { x: 7660, y: CS2.eyeHeight, z: -1880, yaw: Math.PI },
    { x: 7940, y: CS2.eyeHeight, z: -1880, yaw: Math.PI },
    { x: 7520, y: CS2.eyeHeight, z: -1820, yaw: Math.PI },
  ],
} as const;

export interface PeekCornerDef {
  id: string;
  /** Center X of the solid wall box */
  wallCenterX: number;
  wallWidth: number;
  wallHeight: number;
  wallDepth: number;
  wallZ: number;
  /** Exact corner X that the target peeks past */
  edgeX: number;
  /** +1 peeks toward +X, -1 peeks toward -X */
  dir: 1 | -1;
  /** Z where the target stands behind the wall */
  targetZ: number;
  /** True when this corner belongs to a shared pillar (skip duplicate mesh creation) */
  sharedWall?: boolean;
}

export const PEEK_HOLD_POS = { x: 1800, z: 220 } as const;

export const PEEK_CORNERS: readonly PeekCornerDef[] = [
  {
    id: 'close-left',
    wallCenterX: 1480, wallWidth: 400, wallHeight: 160, wallDepth: 28, wallZ: -280,
    edgeX: 1680, dir: 1, targetZ: -322,
  },
  {
    id: 'close-right',
    wallCenterX: 2120, wallWidth: 400, wallHeight: 160, wallDepth: 28, wallZ: -280,
    edgeX: 1920, dir: -1, targetZ: -322,
  },
  {
    id: 'mid-left',
    wallCenterX: 1800, wallWidth: 120, wallHeight: 160, wallDepth: 28, wallZ: -680,
    edgeX: 1740, dir: -1, targetZ: -722,
  },
  {
    id: 'mid-right',
    wallCenterX: 1800, wallWidth: 120, wallHeight: 160, wallDepth: 28, wallZ: -680,
    edgeX: 1860, dir: 1, targetZ: -722,
    sharedWall: true,
  },
  {
    id: 'long-left',
    wallCenterX: 1410, wallWidth: 300, wallHeight: 180, wallDepth: 28, wallZ: -1280,
    edgeX: 1560, dir: 1, targetZ: -1322,
  },
  {
    id: 'long-right',
    wallCenterX: 2190, wallWidth: 300, wallHeight: 180, wallDepth: 28, wallZ: -1280,
    edgeX: 2040, dir: -1, targetZ: -1322,
  },
] as const;

export const MID_DOORS = {
  centerX: -1680,
  gapWidth: 54,
  wallZ: -680,
  wallDepth: 24,
  wallHeight: 200,
  panelWidth: 213,
  targetZ: -780,
  holdZ: 220,
} as const;

export const ELEVATION_PLATFORMS = [
  { minX: -2388, maxX: -2080, minZ: -500, maxZ: -100, topY: 80 },
  { minX: -2388, maxX: -2080, minZ: -1300, maxZ: -572, topY: 128 },
  { minX: -1440, maxX: -1240, minZ: -480, maxZ: -240, topY: 96 },
] as const;

export interface TargetGroupSettings {
  enabled: boolean;
  count: number;
  speed: number;
  range: number;
}

export interface GameSettings {
  tickRate: number;
  sensitivity: number;
  zoomSensitivityRatio: number;
  infiniteAmmo: boolean;
  targetArmor: boolean;
  subtick: boolean;
  moveSpeed: number;
  moveRange: number;
  peekStyle: PeekStyle;
  groups: Record<TargetMode, TargetGroupSettings>;
}

export const defaultSettings = (): GameSettings => ({
  tickRate: CS2.tickRate,
  sensitivity: 1,
  zoomSensitivityRatio: CS2.zoomSensitivityRatio,
  infiniteAmmo: true,
  targetArmor: true,
  subtick: true,
  moveSpeed: 100,
  moveRange: 160,
  peekStyle: 'mixed',
  groups: {
    fixed: { enabled: true, count: 6, speed: 0, range: 0 },
    moving: { enabled: true, count: 6, speed: 100, range: 160 },
    jumping: { enabled: true, count: 6, speed: 100, range: 160 },
    reaction: { enabled: true, count: 1, speed: 0, range: 0 },
    flick: { enabled: true, count: 1, speed: 0, range: 0 },
    track: { enabled: true, count: 4, speed: 100, range: 160 },
    peek: { enabled: true, count: 2, speed: 220, range: 52 },
    gap: { enabled: true, count: 1, speed: 235, range: 170 },
    elevation: { enabled: true, count: 3, speed: 80, range: 90 },
    battle: { enabled: true, count: 14, speed: 120, range: 220 },
  },
});

export const REACTION_ZONE = { minX: -180, maxX: 180, minZ: -650, maxZ: -250 } as const;
export const REACTION_VISIBLE_MS = 2000;
export const FLICK_VISIBLE_MS = 1500;
export const TARGET_HEAD_HEIGHT = 66;
