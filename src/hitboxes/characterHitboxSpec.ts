import * as THREE from 'three';
import { HITBOX_MULTIPLIERS, type HitboxName } from '../config';

/** Asteria world scale: 1.7848m * 40 = 71.392u (~71.2u standing height). */
export const ASTERIA_SCALE = 40;

export type HitboxZoneName =
  | 'HEAD'
  | 'NECK'
  | 'CHEST'
  | 'STOMACH'
  | 'UPPER_ARM_L'
  | 'UPPER_ARM_R'
  | 'LOWER_ARM_L'
  | 'LOWER_ARM_R'
  | 'UPPER_LEG_L'
  | 'UPPER_LEG_R'
  | 'LOWER_LEG_L'
  | 'LOWER_LEG_R';

export interface HitboxZone {
  name: HitboxZoneName;
  shape: 'sphere' | 'capsule';
  boneStart: string;
  boneEnd?: string;
  radiusMeters: number;
  /** Preserved from src/config.ts HITBOX_MULTIPLIERS (never silently changed). */
  damageMultiplier: number;
}

export interface ResolvedHitbox {
  center: THREE.Vector3;
  radius: number;
  /** Capsule endpoints in world units (for exact ray-capsule tests). */
  start?: THREE.Vector3;
  end?: THREE.Vector3;
}

/**
 * Rest-pose bone positions (meters, character local space, Y-up).
 * Matches public/models/asteria_winter.glb rest pose (height 1.7848m).
 */
export const REST_BONE_POS_METERS: Readonly<Record<string, readonly [number, number, number]>> = {
  root: [0, 0, 0],
  pelvis: [0, 1.049, 0.020],
  spine_01: [0, 1.240, 0.005],
  spine_02: [0, 1.430, -0.015],
  neck_01: [0, 1.515, -0.028],
  head: [0, 1.585, -0.014],
  clavicle_l: [-0.075, 1.460, -0.025],
  clavicle_r: [0.075, 1.460, -0.025],
  upperarm_l: [-0.180, 1.425, -0.032],
  upperarm_r: [0.180, 1.425, -0.032],
  lowerarm_l: [-0.365, 1.295, -0.043],
  lowerarm_r: [0.365, 1.295, -0.043],
  hand_l: [-0.537, 1.166, -0.053],
  hand_r: [0.537, 1.166, -0.053],
  thigh_l: [-0.090, 0.960, 0.010],
  thigh_r: [0.090, 0.960, 0.010],
  calf_l: [-0.075, 0.540, -0.015],
  calf_r: [0.075, 0.540, -0.015],
  foot_l: [-0.060, 0.123, -0.035],
  foot_r: [0.060, 0.123, -0.035],
};

/** Maps N0 spec zones to legacy config.ts HitboxName for HUD/score compatibility. */
export const ZONE_TO_HITBOX_NAME: Readonly<Record<HitboxZoneName, HitboxName>> = {
  HEAD: 'head',
  NECK: 'chest',
  CHEST: 'chest',
  STOMACH: 'stomach',
  UPPER_ARM_L: 'armLeft',
  UPPER_ARM_R: 'armRight',
  LOWER_ARM_L: 'armLeft',
  LOWER_ARM_R: 'armRight',
  UPPER_LEG_L: 'legLeft',
  UPPER_LEG_R: 'legRight',
  LOWER_LEG_L: 'legLeft',
  LOWER_LEG_R: 'legRight',
};

/**
 * Single source of truth for hitbox layout and damage multipliers (N0).
 * Damage multipliers are pulled directly from src/config.ts HITBOX_MULTIPLIERS
 * so training targets and PvP characters share identical balance.
 */
export const CHARACTER_HITBOX_SPEC: HitboxZone[] = [
  { name: 'HEAD', shape: 'sphere', boneStart: 'head', radiusMeters: 0.11, damageMultiplier: HITBOX_MULTIPLIERS.head },
  { name: 'NECK', shape: 'capsule', boneStart: 'head', boneEnd: 'neck_01', radiusMeters: 0.06, damageMultiplier: HITBOX_MULTIPLIERS.chest },
  { name: 'CHEST', shape: 'capsule', boneStart: 'spine_02', boneEnd: 'spine_01', radiusMeters: 0.20, damageMultiplier: HITBOX_MULTIPLIERS.chest },
  { name: 'STOMACH', shape: 'capsule', boneStart: 'spine_01', boneEnd: 'pelvis', radiusMeters: 0.18, damageMultiplier: HITBOX_MULTIPLIERS.stomach },
  { name: 'UPPER_ARM_L', shape: 'capsule', boneStart: 'upperarm_l', boneEnd: 'lowerarm_l', radiusMeters: 0.06, damageMultiplier: HITBOX_MULTIPLIERS.armLeft },
  { name: 'UPPER_ARM_R', shape: 'capsule', boneStart: 'upperarm_r', boneEnd: 'lowerarm_r', radiusMeters: 0.06, damageMultiplier: HITBOX_MULTIPLIERS.armRight },
  { name: 'LOWER_ARM_L', shape: 'capsule', boneStart: 'lowerarm_l', boneEnd: 'hand_l', radiusMeters: 0.05, damageMultiplier: HITBOX_MULTIPLIERS.armLeft },
  { name: 'LOWER_ARM_R', shape: 'capsule', boneStart: 'lowerarm_r', boneEnd: 'hand_r', radiusMeters: 0.05, damageMultiplier: HITBOX_MULTIPLIERS.armRight },
  { name: 'UPPER_LEG_L', shape: 'capsule', boneStart: 'thigh_l', boneEnd: 'calf_l', radiusMeters: 0.09, damageMultiplier: HITBOX_MULTIPLIERS.legLeft },
  { name: 'UPPER_LEG_R', shape: 'capsule', boneStart: 'thigh_r', boneEnd: 'calf_r', radiusMeters: 0.09, damageMultiplier: HITBOX_MULTIPLIERS.legRight },
  { name: 'LOWER_LEG_L', shape: 'capsule', boneStart: 'calf_l', boneEnd: 'foot_l', radiusMeters: 0.07, damageMultiplier: HITBOX_MULTIPLIERS.legLeft },
  { name: 'LOWER_LEG_R', shape: 'capsule', boneStart: 'calf_r', boneEnd: 'foot_r', radiusMeters: 0.07, damageMultiplier: HITBOX_MULTIPLIERS.legRight },
];

// Reusable scratch vectors to avoid per-ray GC allocations.
const _tmpStart = new THREE.Vector3();
const _tmpEnd = new THREE.Vector3();
const _tmpResolved: ResolvedHitbox = { center: new THREE.Vector3(), radius: 0, start: new THREE.Vector3(), end: new THREE.Vector3() };

/**
 * Static resolver (Phase N1 training targets):
 * Computes hitbox world center & capsule endpoints from rest offsets * ASTERIA_SCALE + worldPos.
 */
export function resolveStaticHitbox(
  zone: HitboxZone,
  worldPos: THREE.Vector3,
  out: ResolvedHitbox,
): void {
  const s = REST_BONE_POS_METERS[zone.boneStart] ?? [0, 0, 0];
  const sx = worldPos.x + s[0] * ASTERIA_SCALE;
  const sy = worldPos.y + s[1] * ASTERIA_SCALE;
  const sz = worldPos.z + s[2] * ASTERIA_SCALE;
  out.radius = zone.radiusMeters * ASTERIA_SCALE;

  if (zone.shape === 'capsule' && zone.boneEnd) {
    const e = REST_BONE_POS_METERS[zone.boneEnd] ?? s;
    const ex = worldPos.x + e[0] * ASTERIA_SCALE;
    const ey = worldPos.y + e[1] * ASTERIA_SCALE;
    const ez = worldPos.z + e[2] * ASTERIA_SCALE;
    out.center.set((sx + ex) * 0.5, (sy + ey) * 0.5, (sz + ez) * 0.5);
    if (out.start) out.start.set(sx, sy, sz);
    if (out.end) out.end.set(ex, ey, ez);
  } else {
    out.center.set(sx, sy, sz);
    if (out.start) out.start.set(sx, sy, sz);
    if (out.end) out.end.set(sx, sy, sz);
  }
}

/**
 * Dynamic resolver (Phase N2 PvP characters):
 * Reads finalized world positions directly from the live skeleton boneMap
 * AFTER scene.updateMatrixWorld(). Visual-only weapon sway/recoil are ignored.
 */
export function resolveDynamicHitbox(
  zone: HitboxZone,
  boneMap: ReadonlyMap<string, THREE.Bone>,
  out: ResolvedHitbox,
): void {
  out.radius = zone.radiusMeters * ASTERIA_SCALE;
  const boneStart = boneMap.get(zone.boneStart);
  if (!boneStart) {
    out.center.set(0, -99999, 0);
    return;
  }
  boneStart.getWorldPosition(_tmpStart);

  if (zone.shape === 'capsule' && zone.boneEnd) {
    const boneEnd = boneMap.get(zone.boneEnd);
    if (boneEnd) {
      boneEnd.getWorldPosition(_tmpEnd);
      out.center.addVectors(_tmpStart, _tmpEnd).multiplyScalar(0.5);
      if (out.start) out.start.copy(_tmpStart);
      if (out.end) out.end.copy(_tmpEnd);
      return;
    }
  }
  out.center.copy(_tmpStart);
  if (out.start) out.start.copy(_tmpStart);
  if (out.end) out.end.copy(_tmpStart);
}

/** Ray-sphere intersection returning nearest positive distance or -1. */
function intersectRaySphere(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  cx: number, cy: number, cz: number,
  r: number,
): number {
  const ocx = ox - cx;
  const ocy = oy - cy;
  const ocz = oz - cz;
  const b = ocx * dx + ocy * dy + ocz * dz;
  const c = ocx * ocx + ocy * ocy + ocz * ocz - r * r;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const sqrtD = Math.sqrt(disc);
  const t0 = -b - sqrtD;
  if (t0 >= 0) return t0;
  const t1 = -b + sqrtD;
  return t1 >= 0 ? t1 : -1;
}

/** Exact ray-capsule intersection via closest segment-point distance check. */
function intersectRayCapsule(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  r: number,
  maxDist: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  if (abLenSq < 1e-6) {
    return intersectRaySphere(ox, oy, oz, dx, dy, dz, ax, ay, az, r);
  }

  const aox = ox - ax;
  const aoy = oy - ay;
  const aoz = oz - az;
  const abDotD = abx * dx + aby * dy + abz * dz;
  const abDotAO = abx * aox + aby * aoy + abz * aoz;
  const dDotAO = dx * aox + dy * aoy + dz * aoz;

  const denom = abLenSq - abDotD * abDotD;
  let tRay = 0;
  let sSeg = 0;
  if (denom > 1e-6) {
    sSeg = Math.max(0, Math.min(1, (abDotAO - abDotD * dDotAO) / denom));
    tRay = Math.max(0, Math.min(maxDist, sSeg * abDotD - dDotAO));
    sSeg = Math.max(0, Math.min(1, (abDotAO + tRay * abDotD) / abLenSq));
  } else {
    sSeg = Math.max(0, Math.min(1, abDotAO / abLenSq));
    tRay = Math.max(0, Math.min(maxDist, -dDotAO));
  }

  const cpx = ax + abx * sSeg;
  const cpy = ay + aby * sSeg;
  const cpz = az + abz * sSeg;
  const rx = ox + dx * tRay - cpx;
  const ry = oy + dy * tRay - cpy;
  const rz = oz + dz * tRay - cpz;
  if (rx * rx + ry * ry + rz * rz <= r * r) {
    const tExact = intersectRaySphere(ox, oy, oz, dx, dy, dz, cpx, cpy, cpz, r);
    return tExact >= 0 && tExact <= maxDist ? tExact : tRay;
  }
  return -1;
}

/**
 * Tests a ray against all zones in CHARACTER_HITBOX_SPEC using the provided resolver.
 * Returns the nearest hit { zone, distance } or null.
 */
export function queryHitbox(
  rayOrigin: THREE.Vector3,
  rayDir: THREE.Vector3,
  maxDist: number,
  resolver: (zone: HitboxZone, out: ResolvedHitbox) => void,
): { zone: HitboxZone; distance: number } | null {
  const len = rayDir.length();
  if (len < 1e-6) return null;
  const dx = rayDir.x / len;
  const dy = rayDir.y / len;
  const dz = rayDir.z / len;

  let bestZone: HitboxZone | null = null;
  let bestDist = maxDist;

  for (let i = 0; i < CHARACTER_HITBOX_SPEC.length; i++) {
    const zone = CHARACTER_HITBOX_SPEC[i];
    resolver(zone, _tmpResolved);
    let dist = -1;
    if (zone.shape === 'capsule' && _tmpResolved.start && _tmpResolved.end) {
      dist = intersectRayCapsule(
        rayOrigin.x, rayOrigin.y, rayOrigin.z,
        dx, dy, dz,
        _tmpResolved.start.x, _tmpResolved.start.y, _tmpResolved.start.z,
        _tmpResolved.end.x, _tmpResolved.end.y, _tmpResolved.end.z,
        _tmpResolved.radius,
        bestDist,
      );
    } else {
      dist = intersectRaySphere(
        rayOrigin.x, rayOrigin.y, rayOrigin.z,
        dx, dy, dz,
        _tmpResolved.center.x, _tmpResolved.center.y, _tmpResolved.center.z,
        _tmpResolved.radius,
      );
    }
    if (dist >= 0 && dist < bestDist) {
      bestDist = dist;
      bestZone = zone;
    }
  }

  return bestZone ? { zone: bestZone, distance: bestDist } : null;
}
