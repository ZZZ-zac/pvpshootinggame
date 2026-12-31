import * as THREE from 'three';
import { METERS_TO_UNITS, PRIMARY_SPRING_BONES } from './clipContract';

/**
 * PHASE 2 (WP 2.1–2.3) — World-Space Verlet / PBD Multi-Segment Cloth & Hair Solver
 *
 * Architecture:
 * - Preserves the 36-primary contract (PRIMARY_SPRING_BONES) while simulating 34
 *   representative full-depth Verlet chains (135 free nodes on asteria_winter.glb,
 *   36 virtual-tip chains on the mock stress-test skeleton) and circularly
 *   interpolating 45 intermediate multi-depth radial panels/strands = all 394 bones.
 * - Fixed-substep 1/60s Verlet integration (capped accumulator, zero per-frame allocs).
 * - Closed-ring circular wrap-around (Skirt 17<->0, Top 15<->0) + 74 horizontal PBD
 *   weft cohesion links (Skirt closed ring, Jacket open-front coat sheet, Top).
 * - 12 bone-attached analytical body collision capsules with per-garment bitmasks,
 *   ground plane clamp (y >= groundY + 0.03m), and thigh-rise front cloth clearance.
 *
 * Verified GLB bone-frame convention (all cloth/hair bones):
 *   local +X = char left  (-1,  0,  0)
 *   local +Y = char fwd   ( 0,  0, -1)
 *   local +Z = char down  ( 0, -1,  0)
 */

export type GarmentGroup = keyof typeof PRIMARY_SPRING_BONES;

/** Distance-based LOD tiers for remote/PvP avatars (metres). */
export const REMOTE_LOD_TIERS = {
  lod0MaxMeters: 12, // < 12m: full Verlet every frame
  lod1MaxMeters: 32, // 12-32m: every 2nd frame (still full substeps + capsules on integrated frames)
  lod2MaxMeters: 60, // 32-60m: every 4th frame (still full substeps + capsules on integrated frames)
  // > 60m (LOD3): disabled (rest pose)
} as const;

export interface PrimarySpringConfig {
  /** Shape-retention stiffness pulling toward animated rest direction (1/s^2 scale). */
  stiffness: number;
  /** Velocity damping (1/s); higher = heavier / silkier decay. */
  damping: number;
  /** Max per-segment cone half-angle relative to rest direction (radians). */
  maxAngleRad: number;
  /** Aerodynamic velocity-drag scale (0.5 - 3.5). */
  velocityScale: number;
  /** Per-garment gravity multiplier (0.2 - 1.5, relative to 9.81 m/s^2). */
  gravityScale: number;
  /** Per-garment turbulent wind response multiplier (0.1 - 3.0). */
  windScale: number;
  /** Horizontal weft cohesion weight (0 - 0.55). */
  weftCohesion: number;
}

export interface SpringSystemConfig {
  cascadeLagSec: number; // kept for AnimationDevPanel compatibility (0.0 - 0.08s)
  defaultStiffness: number;
  defaultDamping: number;
  /** Global wind amplitude multiplier (DevPanel slider). */
  windAmplitude: number;
  /** Global cone-angle multiplier (DevPanel slider). */
  coneAngleScale: number;
  /** Fixed Verlet substep in seconds (1/60s). */
  fixedStepSec: number;
  /** Max substeps per render frame (spiral-of-death cap). */
  maxSubsteps: number;
  /** PBD constraint solver iterations per substep. */
  constraintIterations: number;
  /** Enable analytical body collision capsules. */
  collisionsEnabled: boolean;
  /**
   * Contact velocity response (WP 5.2). 0 = legacy (push-out corrections leak into the Verlet
   * velocity, which pumps a limit cycle at persistent capsule contacts -> visible cloth flicker),
   * 1 = inelastic position (prevPos follows the final body push), 2 = inelastic + remove the
   * outward normal velocity component at contact (default).
   */
  contactVelocityMode: 0 | 1 | 2;
  /** WP 5.2: build per-group rest-skip masks (collar/pifeng/cape full, skirt boundary; stops rest-pose fights). */
  restClearanceLimits: boolean;
  /**
   * WP 5.2: a node-capsule pair whose bind-pose distance is within this many game units (at scale 40)
   * of the collider radius is considered "resting in contact" and skipped: capsules are sized to
   * cover the skin surface, so garments are authored slightly inside them, and pushing such pairs
   * every substep fights the spring (chatter amplified by the chain's tip lever).
   */
  restClearTolerance: number;
  /**
   * WP 5.2: temporal low-pass time constant (s) on interpolated secondary panel bones. The panels
   * are interpolated from neighbouring primaries and re-aimed by the capsule pass; hard re-aims at
   * contact boundaries produced 20-45 deg single-frame jumps (visible flicker). 0 disables.
   */
  secondaryPanelTau: number;
  /**
   * WP 5.2b: temporal low-pass time constant (s) on the PRIMARY bones of garments with box
   * colliders (scarf tail, skirt). Box contact clamps individual nodes, so at the contact boundary
   * neighbouring nodes follow the torso with different lag (Tape_MF03..06 jumped 15-40 deg/frame
   * while walking). 0 disables.
   */
  boxChainSmoothTau: number;
  /** WP 5.2b: per-group override of boxChainSmoothTau (skirt hem lags into the legs at 35 ms). */
  boxChainSmoothTauByGroup: Partial<Record<GarmentGroup, number>>;
  perGroup: Record<GarmentGroup, PrimarySpringConfig>;
}

export const defaultSpringConfig = (): SpringSystemConfig => ({
  cascadeLagSec: 0.045,
  defaultStiffness: 42,
  defaultDamping: 7.5,
  windAmplitude: 1.0,
  coneAngleScale: 1.0,
  fixedStepSec: 1 / 60,
  maxSubsteps: 2,
  constraintIterations: 2,
  collisionsEnabled: true,
  contactVelocityMode: 2,
  restClearanceLimits: true,
  restClearTolerance: CAPSULE_REST_TOLERANCE,
  secondaryPanelTau: 0.015,
  boxChainSmoothTau: 0.035,
  boxChainSmoothTauByGroup: { tape: 0.035, skirt: 0.02 },
  perGroup: {
    // Hair: light, medium wind response, more drag (WP 5.2: damped whip-like 60 deg/frame flips)
    hair:   { stiffness: 30, damping: 6.0, maxAngleRad: 0.38, velocityScale: 1.20, gravityScale: 0.65, windScale: 1.20, weftCohesion: 0.30 },
    // Bangs: lightest, strongest wind response, short crisp bounce
    bangs:  { stiffness: 50, damping: 5.8, maxAngleRad: 0.24, velocityScale: 1.15, gravityScale: 0.42, windScale: 2.00, weftCohesion: 0.05 },
    // Cape: medium-heavy winter cape, high gravity, medium drag, dramatic 9-link S-waves
    cape:   { stiffness: 20, damping: 4.6, maxAngleRad: 0.58, velocityScale: 1.75, gravityScale: 1.15, windScale: 1.15, weftCohesion: 0.50 },
    // Pifeng (cloak shoulder): medium-heavy (WP 5.2: more drag, smaller cone)
    pifeng: { stiffness: 34, damping: 7.2, maxAngleRad: 0.26, velocityScale: 1.00, gravityScale: 1.05, windScale: 0.60, weftCohesion: 0.35 },
    // Collar: small, medium-firm
    collar: { stiffness: 62, damping: 8.4, maxAngleRad: 0.16, velocityScale: 0.80, gravityScale: 0.70, windScale: 0.42, weftCohesion: 0.30 },
    // Tape/Ribbon (scarf): light wool scarf feel. WP 5.2: the old "silk ribbon" tuning whipped the
    // tail 70-77 deg/frame (red tail flickering in TPV); stiffer, heavier, far less wind.
    tape:   { stiffness: 20, damping: 8.6, maxAngleRad: 0.42, velocityScale: 1.40, gravityScale: 0.45, windScale: 1.10, weftCohesion: 0.20 },
    // Skirt: medium weight, strong circular radial cohesion, moderate wind
    skirt:  { stiffness: 36, damping: 5.6, maxAngleRad: 0.46, velocityScale: 1.45, gravityScale: 1.00, windScale: 0.95, weftCohesion: 0.50 },
    // Jacket: heavy winter coat, strong weft cohesion, low wind response
    jacket: { stiffness: 48, damping: 7.2, maxAngleRad: 0.32, velocityScale: 1.05, gravityScale: 1.35, windScale: 0.38, weftCohesion: 0.55 },
    // Top: firm/close-fitting, low swing amplitude
    top:    { stiffness: 72, damping: 8.6, maxAngleRad: 0.16, velocityScale: 0.70, gravityScale: 0.85, windScale: 0.28, weftCohesion: 0.25 },
  },
});

export interface PrimaryState {
  name: string;
  group: GarmentGroup;
  bone: THREE.Bone | null;
  restLocalQ: THREE.Quaternion;
  /** Projected swing pitch (rad, around bone local X) for stress-test/API compat. */
  rx: number;
  /** Projected swing lateral (rad, around bone local Y) for stress-test/API compat. */
  rz: number;
  vx: number;
  vz: number;
  prevRx: number;
  prevRz: number;
  /** Index into simulated chains (-1 if interpolated from neighbor primaries). */
  chainIdx: number;
}

export interface SpringUpdateOptions {
  /** Character facing heading in radians (yaw=0 faces -Z, +X right). */
  headingRad?: number;
  /** World ground plane Y in game units for ground clamp (y >= groundY + 0.03m). */
  groundY?: number;
  /** Optional distance from viewer in metres for REMOTE_LOD_TIERS throttling. */
  lodDistanceMeters?: number;
  /** Whether character is currently crouching. */
  crouching?: boolean;
}

export interface SpringPhysicsTelemetry {
  simulatedChainCount: number;
  simulatedNodeCount: number;
  interpolatedPanelCount: number;
  weftLinkCount: number;
  capsuleCount: number;
  totalDrivenBones: number;
  lastSubstepCount: number;
  lastPhysicsMs: number;
  lodTier: 0 | 1 | 2 | 3;
}

export interface BodyCapsule {
  readonly name: string;
  readonly bit: number;
  readonly boneA: THREE.Bone;
  readonly boneB: THREE.Bone | null;
  readonly t0: number;
  readonly t1: number;
  /** Optional local-space offset along boneA axes (head sphere / pelvis lift). */
  readonly offsetAX: number;
  readonly offsetAY: number;
  readonly offsetAZ: number;
  readonly offsetBX: number;
  readonly offsetBY: number;
  readonly offsetBZ: number;
  /** World-space capsule radius (game units). */
  radius: number;
  /** Live world endpoints updated once per frame. */
  readonly pA: THREE.Vector3;
  readonly pB: THREE.Vector3;
  /** Cached AB vector & inverse squared length for fast scalar projection. */
  abX: number;
  abY: number;
  abZ: number;
  invAbLenSq: number;
  /** World-space AABB for O(1) broadphase rejection. */
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

/**
 * WP 5.2: bone-attached oriented box (OBB) collider. Unlike the round capsules it can follow the
 * flat, elliptical volumes of the torso and hips (a chest slab for the scarf tail, a hips/upper
 * thigh volume for the skirt) without overshooting into the garment's authored rest shape.
 * Boxes use REST-LIMITED clamping: each node's bind-pose signed distance to the box surface
 * (minus tolerance) is its limit, so a node may never get closer to the box than at rest — no
 * rest-pose fight, no limit cycle — while any motion that would pull cloth into the volume is
 * pushed back out to the authored depth.
 */
export interface BodyBox {
  readonly name: string;
  readonly bit: number;
  readonly bone: THREE.Bone;
  /** Box centre in bone local space (metres). */
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  /** World axes (X char-left, Y up, Z behind) expressed in bone local space. */
  readonly axL: THREE.Vector3;
  readonly ayL: THREE.Vector3;
  readonly azL: THREE.Vector3;
  /** Half extents along those axes in game units (world scale). */
  readonly hx: number;
  readonly hy: number;
  readonly hz: number;
  /** Live world state (refreshed once per frame). */
  wx: number;
  wy: number;
  wz: number;
  axX: number; axY: number; axZ: number;
  ayX: number; ayY: number; ayZ: number;
  azX: number; azY: number; azZ: number;
  /** World-space AABB for broadphase rejection. */
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

/** Bind-time box frame: world centre and the 3 orthonormal world axes (row-major 9 floats). */
interface BoxWorldState {
  wx: number;
  wy: number;
  wz: number;
  axes: Float64Array;
}

export interface VerletNode {
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  segLen: number;
  restDirLocal: THREE.Vector3;
  restDirWorld: THREE.Vector3;
}

export interface VerletChain {
  name: string;
  group: GarmentGroup;
  primaryIdx: number;
  rootParent: THREE.Object3D | null;
  parentCacheIdx: number;
  anchorLocalPos: THREE.Vector3;
  bones: THREE.Bone[];
  restLocalQs: THREE.Quaternion[];
  swingQs: THREE.Quaternion[];
  prevSwingQs: THREE.Quaternion[];
  /**
   * World-space swing (animated rest segment direction -> simulated direction). All chains share
   * this basis, so interpolated secondary panels must blend THESE (WP 5.0); blending the local
   * swingQs across chains with different rest frames folded panels into the body.
   */
  swingWorldQs: THREE.Quaternion[];
  prevSwingWorldQs: THREE.Quaternion[];
  nodes: VerletNode[];
  hasVirtualTip: boolean;
  phaseOffset: number;
  capsuleMask: number;
  /** Per-garment collision margin added to every capsule radius (game units, scaled). */
  collisionMargin: number;
  /** Mesh extension beyond the last node tested for hem clearance (game units, scaled). */
  hemExtension: number;
  /** Extra margin fraction added linearly toward the last node (hem). */
  marginRamp: number;
  /** Front-clearance side for CR_RiseContact leg-rise drape: 0=none, 1=left, 2=right, 3=center. */
  legRiseSide: 0 | 1 | 2 | 3;
  initialized: boolean;
  /**
   * WP 5.2: per-node, per-capsule REST-SKIP mask (1 = skip that pair), indexed
   * [node * capsuleCount + capsuleIndex], measured from the BIND pose (see REST_SKIP_MODE).
   * Capsule radii sized to the skin surface are larger than a garment chain that rests on (or
   * inside) that surface, so a plain radius test pushes the rest pose outward every substep; the
   * length re-projection pulls it back, which pumped a 25-60 deg/frame limit cycle (visible cloth
   * flicker). Only groups that sit flush against their capsules skip those pairs; skirt only skips
   * boundary-resting pairs so large deficits (crouch thighs) still get the full push-out.
   * null = group uses the plain push-out.
   */
  nodeCapLimits: Uint8Array | null;
  /** Per-capsule skip mask used for the hem-extension tip (last node's clearance). */
  capLimitHem: Uint8Array | null;
  /**
   * WP 5.2 box colliders: per-node signed bind-pose distance (game units) to each box surface
   * minus BOX_REST_TOLERANCE, indexed [node * boxCount + boxIndex]. A node is pushed back out if
   * its live distance drops below this limit. null when the group has no box collider.
   */
  boxLimits: Float32Array | null;
  /** Per-box limit for the hem-extension tip (last node's clearance). */
  boxLimitHem: Float32Array | null;
  /** WP 5.2b: previous frame's final local rotation per primary bone (boxed garments only). */
  smoothQs: THREE.Quaternion[] | null;
  /** Low-pass time constant (s) that goes with smoothQs (0 = none). */
  smoothTau: number;
}

interface SecondaryChainBinding {
  group: GarmentGroup;
  bones: THREE.Bone[];
  restLocalQs: THREE.Quaternion[];
  chainA: number;
  chainB: number;
  blendB: number;
  lagFactor: number;
  /** Body capsules this panel collides against (group mask) + per-garment margin. */
  capsuleMask: number;
  collisionMargin: number;
  /** Segment lengths (from the driving chain) used for the panel tip capsule pass. */
  segLens: number[];
  hemExtension: number;
  marginRamp: number;
  /** Driving chain A's per-node capsule limits (shared reference, read-only). */
  capLimitsA: Uint8Array | null;
  capLimitHemA: Uint8Array | null;
  /** Driving chain A's per-node box rest limits (shared reference, read-only). */
  boxLimitsA: Float32Array | null;
  boxLimitHemA: Float32Array | null;
  /** WP 5.2: previous frame's final local rotation per panel bone (temporal low-pass state). */
  smoothQs: THREE.Quaternion[];
}

export interface WeftLink {
  group: GarmentGroup;
  chainA: number;
  chainB: number;
  depth: number;
  restDist: number;
}

interface ParentTransformCache {
  obj: THREE.Object3D;
  worldQ: THREE.Quaternion;
}

const GRAVITY_UNITS = 9.81 * METERS_TO_UNITS; // 392.4 u/s^2
const TELEPORT_SNAP_SQ = 36 * 36;
const GROUND_CLEARANCE_METERS = 0.03;
/** Rest-clearance tolerance for capsule skip masks (game units at scale 40 = 0.1 cm). */
const CAPSULE_REST_TOLERANCE = 0.1;
/**
 * WP 5.2 rest-skip policy per garment group (measured with flickercheck + clipcheck):
 *  'full'     — skip every node-capsule pair authored inside the collider (flush garments that
 *               sat on the boundary and flipped every substep: collar, shoulder cloak, cape).
 *  'boundary' — skip only pairs resting within REST_SKIP_BOUNDARY_BAND of the surface. Skirt hem
 *               nodes on the thighs stop flickering while deep overlaps (crouch thighs) keep the
 *               full push-out (plain push restored the WP 5.1 skin-penetration numbers).
 *  absent     — plain push-out (jacket: arms removed from its mask instead; tape: mask retuned;
 *               hair/bangs/top were unaffected by the skip and got the mask/preset fixes).
 */
const REST_SKIP_MODE: Partial<Record<GarmentGroup, 'full' | 'boundary'>> = {
  collar: 'full',
  pifeng: 'full',
  cape: 'full',
  skirt: 'boundary',
};
/** Boundary band for 'boundary' mode, in metres before root-scale conversion (0.6 u at scale 40). */
const REST_SKIP_BOUNDARY_BAND = 0.24;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Fast shortest-hemisphere normalized linear interpolation (zero alloc). */
function nlerpQuat(a: THREE.Quaternion, b: THREE.Quaternion, t: number, out: THREE.Quaternion): void {
  const dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  const sign = dot < 0 ? -1 : 1;
  const omt = 1 - t;
  const x = a.x * omt + b.x * sign * t;
  const y = a.y * omt + b.y * sign * t;
  const z = a.z * omt + b.z * sign * t;
  const w = a.w * omt + b.w * sign * t;
  const inv = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1);
  out.set(x * inv, y * inv, z * inv, w * inv);
}

function nlerpIdentity(b: THREE.Quaternion, t: number, out: THREE.Quaternion): void {
  const sign = b.w < 0 ? -1 : 1;
  const x = b.x * sign * t;
  const y = b.y * sign * t;
  const z = b.z * sign * t;
  const w = (1 - t) + b.w * sign * t;
  const inv = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1);
  out.set(x * inv, y * inv, z * inv, w * inv);
}

// Capsule bitmask IDs
const CAP_HEAD      = 1 << 0;
const CAP_NECK      = 1 << 1;
const CAP_SPINE     = 1 << 2;
const CAP_PELVIS    = 1 << 3;
const CAP_THIGH_L   = 1 << 4;
const CAP_THIGH_R   = 1 << 5;
const CAP_CALF_L    = 1 << 6;
const CAP_CALF_R    = 1 << 7;
const CAP_UARM_L    = 1 << 8;
const CAP_UARM_R    = 1 << 9;
const CAP_LARM_L    = 1 << 10;
const CAP_LARM_R    = 1 << 11;
const CAP_ABDOMEN   = 1 << 12;
// WP 5.2 box colliders (same mask space as the capsules)
const BOX_CHEST     = 1 << 13;
const BOX_HIPS      = 1 << 14;
const BOX_MASK_ALL  = BOX_CHEST | BOX_HIPS;
/** Garment groups that collide against each box. */
const BOX_GROUP_MASK: Partial<Record<GarmentGroup, number>> = {
  tape: BOX_CHEST,
  skirt: BOX_HIPS,
};
/** Rest-limit tolerance for box clamping (game units at scale 40). */
const BOX_REST_TOLERANCE = 0.5;
/** Per-call fraction of the box penetration removed (soft PBD contact; 1 = welded to the surface). */
const BOX_PUSH_STIFFNESS = 1.0;
/** Box broadphase AABB slack (game units at scale 40): covers every node's rest limit deficit. */
const BOX_BROADPHASE_SLOP = 4;
const GROUP_CAPSULE_MASK: Record<GarmentGroup, number> = {
  hair:   CAP_HEAD | CAP_NECK | CAP_SPINE | CAP_UARM_L | CAP_UARM_R,
  bangs:  CAP_HEAD | CAP_NECK,
  cape:   CAP_HEAD | CAP_NECK | CAP_SPINE | CAP_ABDOMEN | CAP_PELVIS | CAP_THIGH_L | CAP_THIGH_R | CAP_UARM_L | CAP_UARM_R | CAP_LARM_L | CAP_LARM_R,
  pifeng: CAP_NECK | CAP_SPINE | CAP_UARM_L | CAP_UARM_R,
  collar: CAP_NECK | CAP_SPINE,
  // WP 5.2: scarf tail drapes down the back ON the chest capsule surface (spine r 3.05 + 0.25
  // margin), so every node sat exactly on the constraint boundary and flipped between solutions
  // in clusters of 20-60 deg/frame. Neck keeps it off the head; abdomen covers the lower back.
  tape:   CAP_NECK | CAP_ABDOMEN | BOX_CHEST,
  skirt:  CAP_ABDOMEN | CAP_PELVIS | CAP_THIGH_L | CAP_THIGH_R | CAP_CALF_L | CAP_CALF_R | BOX_HIPS,
  // WP 5.2: no arm capsules. The jacket sleeves are skinned to the arms and move with them; the coat
  // BODY chain collided with the arm capsules whenever the arms swing (or, in TPV, when the pre-IK
  // animation pose differs from the IK aim pose), pumping Jacket_0_10 at 25-60 deg/frame (flicker).
  jacket: CAP_SPINE | CAP_ABDOMEN | CAP_PELVIS | CAP_THIGH_L | CAP_THIGH_R,
  top:    CAP_SPINE | CAP_ABDOMEN | CAP_PELVIS,
};
/**
 * Per-garment collision margin (game units at scale 40) added on top of every capsule radius.
 * Outer layers need to clear the *skinned mesh surface* (capsules are sized to the bone axis,
 * cloth vertices sit at a radius, and interpolated panels chord inward), not just the bone line.
 */
const GARMENT_COLLISION_MARGIN: Record<GarmentGroup, number> = {
  hair: 0.30,
  bangs: 0.20,
  cape: 0.50,
  pifeng: 0.40,
  collar: 0.20,
  tape: 0.25,
  skirt: 0.40,
  jacket: 0.40,
  top: 0.25,
};
/**
 * Extra margin growth toward the hem (fraction of the base margin added at the last node). The
 * hem panels carry vertex offsets and flare; the bent leg sweeps through them between the
 * collided radial chains, so lower nodes clear the body by more.
 */
const GARMENT_MARGIN_DEPTH_RAMP: Record<GarmentGroup, number> = {
  hair: 0.5,
  bangs: 0.2,
  cape: 1.6,
  pifeng: 0.4,
  collar: 0.1,
  tape: 0.4,
  skirt: 1.2,
  jacket: 1.0,
  top: 0.4,
};
/**
 * Mesh hem extension beyond the last simulated node (game units at scale 40). The skinned
 * vertices continue past the bone chain; those hem vertices must be collision-tested too.
 */
const GARMENT_HEM_EXTENSION: Record<GarmentGroup, number> = {
  hair: 2.0,
  bangs: 1.2,
  cape: 2.5,
  pifeng: 1.5,
  collar: 0.8,
  tape: 2.0,
  skirt: 3.0,
  jacket: 3.0,
  top: 1.5,
};

const HAIR_SIM_SET = new Set(['Hair_MB01', 'Hair_LB01', 'Hair_RB01', 'Hair_L06', 'Hair_R06']);
const BANGS_SIM_SET = new Set(['Bangs_LF01', 'Bangs_MF08', 'Bangs_RF01']);

const ANCHOR_ORDER = [
  'root',
  'pelvis',
  'spine_01',
  'spine_02',
  'neck_01',
  'head',
  'clavicle_l',
  'upperarm_l',
  'lowerarm_l',
  'hand_l',
  'clavicle_r',
  'upperarm_r',
  'lowerarm_r',
  'hand_r',
  'thigh_l',
  'calf_l',
  'foot_l',
  'thigh_r',
  'calf_r',
  'foot_r',
] as const;

export class SpringBoneSystem {
  readonly config: SpringSystemConfig;
  readonly primaries: PrimaryState[] = [];
  readonly primaryCount: number;
  readonly telemetry: SpringPhysicsTelemetry;

  readonly chains: VerletChain[] = [];
  readonly weftLinks: WeftLink[] = [];
  readonly capsules: BodyCapsule[] = [];
  /** WP 5.2: bone-attached oriented box colliders (scarf chest slab, skirt hips volume). */
  readonly boxes: BodyBox[] = [];
  /** WP 5.2 box telemetry: number of rest-limit pushes and the deepest one (game units). */
  boxPushCount = 0;
  boxPushMaxDepth = 0;

  private readonly secondaryChains: SecondaryChainBinding[] = [];
  private readonly nameToPrimaryIdx = new Map<string, number>();
  private readonly nameToChainIdx = new Map<string, number>();
  private readonly orderedAncestors: THREE.Object3D[] = [];
  private readonly parentCache: ParentTransformCache[] = [];
  private readonly parentToCacheIdx = new Map<THREE.Object3D, number>();
  private readonly rootObj: THREE.Object3D | null;

  // Thigh/calf bone refs for CR_RiseContact leg-rise clearance
  private readonly thighL: THREE.Bone | null;
  private readonly calfL: THREE.Bone | null;
  private readonly thighR: THREE.Bone | null;
  private readonly calfR: THREE.Bone | null;

  private accumulator = 0;
  private frameCounter = 0;
  /** Effective dt (s) of the last write-back, used by the WP 5.2 panel low-pass. */
  private lastSecondaryDt = 1 / 60;
  private rootScale = METERS_TO_UNITS;
  private hasPrevRootPos = false;
  private readonly prevRootWorldPos = new THREE.Vector3();

  // Live leg-rise state (0..1) and character world forward vector
  private legRiseL = 0;
  private legRiseR = 0;
  private charFwdX = 0;
  private charFwdZ = -1;
  private currentGroundMinY = GROUND_CLEARANCE_METERS * METERS_TO_UNITS;

  // Zero-allocation scratch objects
  private readonly _v0 = new THREE.Vector3();
  private readonly _rootPos = new THREE.Vector3();
  private readonly _actualRootVel = new THREE.Vector3();
  private readonly _inputWorldVel = new THREE.Vector3();
  private readonly _residualVel = new THREE.Vector3();
  private readonly _anchorPos = new THREE.Vector3();
  private readonly _q0 = new THREE.Quaternion();
  private readonly _q2 = new THREE.Quaternion();
  private readonly _parentWQ = new THREE.Quaternion();
  private readonly _restWQ = new THREE.Quaternion();
  private readonly _invRestWQ = new THREE.Quaternion();
  private readonly _swingQ = new THREE.Quaternion();
  private readonly _slerpA = new THREE.Quaternion();
  private readonly _slerpB = new THREE.Quaternion();
  private readonly _swingWQ = new THREE.Quaternion();
  private readonly _restDirTmp = new THREE.Vector3();
  private readonly _v1w = new THREE.Vector3();
  private readonly _secRestWQ = new THREE.Quaternion();
  private readonly _secInvRestWQ = new THREE.Quaternion();
  private readonly _secWQ = new THREE.Quaternion();
  /** Current world rotation of the previous panel bone (interpolated panels are chained bone->bone). */
  private readonly _panelParentWQ = new THREE.Quaternion();

  constructor(boneMap: Map<string, THREE.Bone>, config?: Partial<SpringSystemConfig>) {
    this.config = { ...defaultSpringConfig(), ...config };

    const rootBone = boneMap.get('root') ?? boneMap.values().next().value ?? null;
    let topObj: THREE.Object3D | null = rootBone;
    while (topObj && topObj.parent) topObj = topObj.parent;
    this.rootObj = rootBone?.parent ?? rootBone ?? null;
    if (topObj) topObj.updateMatrixWorld(true);

    if (rootBone) {
      rootBone.getWorldScale(this._v0);
      const s = Math.max(0.01, (Math.abs(this._v0.x) + Math.abs(this._v0.y) + Math.abs(this._v0.z)) / 3);
      this.rootScale = s;
    }

    this.thighL = boneMap.get('thigh_l') ?? null;
    this.calfL = boneMap.get('calf_l') ?? null;
    this.thighR = boneMap.get('thigh_r') ?? null;
    this.calfR = boneMap.get('calf_r') ?? null;

    // Cache topological skeleton bones for fast O(20) matrixWorld refresh
    const seenAnc = new Set<THREE.Object3D>();
    for (const name of ANCHOR_ORDER) {
      const b = boneMap.get(name);
      if (b && !seenAnc.has(b)) {
        seenAnc.add(b);
        this.orderedAncestors.push(b);
      }
    }

    // 1) Register exact 36 primary contract entries
    (Object.keys(PRIMARY_SPRING_BONES) as GarmentGroup[]).forEach((group) => {
      for (const boneName of PRIMARY_SPRING_BONES[group]) {
        const idx = this.primaries.length;
        this.nameToPrimaryIdx.set(boneName, idx);
        const bone = boneMap.get(boneName) ?? null;
        this.primaries.push({
          name: boneName,
          group,
          bone,
          restLocalQ: bone ? bone.quaternion.clone() : new THREE.Quaternion(),
          rx: 0,
          rz: 0,
          vx: 0,
          vz: 0,
          prevRx: 0,
          prevRz: 0,
          chainIdx: -1,
        });
      }
    });
    this.primaryCount = this.primaries.length;

    // 2) Build full-depth Verlet chains for representative primaries
    for (let i = 0; i < this.primaries.length; i++) {
      const p = this.primaries[i];
      if (!p.bone) continue;
      const isRealMultiDepth = p.bone.children.length > 0;
      if (isRealMultiDepth && p.group === 'hair' && !HAIR_SIM_SET.has(p.name)) continue;
      if (isRealMultiDepth && p.group === 'bangs' && !BANGS_SIM_SET.has(p.name)) continue;

      const chainBones = this.collectLinearChain(p.bone, p.group);
      const cIdx = this.registerChain(p.name, p.group, i, chainBones);
      p.chainIdx = cIdx;

      // Tape_MF01 branches into two independent silk ribbon tails (MF08..011 and MF03..06)
      if (p.group === 'tape' && p.bone.children.length >= 2) {
        for (let bIdx = 1; bIdx < p.bone.children.length; bIdx++) {
          const branchChild = p.bone.children[bIdx];
          if (!(branchChild instanceof THREE.Bone)) continue;
          const subBones = this.collectLinearChain(branchChild, 'tape');
          if (subBones.length > 0) {
            this.registerChain(branchChild.name, 'tape', -1, subBones);
          }
        }
      }
    }

    // Auxiliary mirror lapel for open-front winter coat (Jacket_0_19 mirrors Jacket_0_1)
    const jacket19 = boneMap.get('Jacket_0_19');
    if (jacket19 && !this.nameToChainIdx.has('Jacket_0_19')) {
      const j19Bones = this.collectLinearChain(jacket19, 'jacket');
      this.registerChain('Jacket_0_19', 'jacket', -1, j19Bones);
    }

    // 3) Bind full-depth interpolated secondary panels/strands & horizontal weft links
    this.bindHairSecondaries(boneMap);
    this.bindBangsSecondaries(boneMap);
    this.bindCollarSecondaries(boneMap);
    this.bindSkirtSecondaries(boneMap);
    this.bindJacketSecondaries(boneMap);
    this.bindTopSecondaries(boneMap);
    this.bindWeftLinks();

    // 4) Build 12 analytical bone-attached body collision capsules
    this.bindBodyCapsules(boneMap);
    // 4a) WP 5.2: oriented box colliders (scarf chest slab, skirt hips volume) — see BodyBox
    this.bindBoxColliders(boneMap);
    // 4b) WP 5.2: per-node rest clearance vs every capsule (bind pose) — see VerletChain.nodeCapLimits
    if (this.config.restClearanceLimits) this.computeRestCapsuleLimits();
    this.computeBoxRestLimits();

    // 5) Telemetry totals
    let simNodes = 0;
    let simBones = 0;
    for (let i = 0; i < this.chains.length; i++) {
      simNodes += this.chains[i].nodes.length - 1;
      simBones += this.chains[i].bones.length;
    }
    let secBones = 0;
    for (let i = 0; i < this.secondaryChains.length; i++) {
      secBones += this.secondaryChains[i].bones.length;
    }
    this.telemetry = {
      simulatedChainCount: this.chains.length,
      simulatedNodeCount: simNodes,
      interpolatedPanelCount: this.secondaryChains.length,
      weftLinkCount: this.weftLinks.length,
      capsuleCount: this.capsules.length,
      totalDrivenBones: simBones + secBones,
      lastSubstepCount: 0,
      lastPhysicsMs: 0,
      lodTier: 0,
    };
  }

  private getOrAddParentCache(parent: THREE.Object3D | null): number {
    if (!parent) return -1;
    const existing = this.parentToCacheIdx.get(parent);
    if (existing !== undefined) return existing;
    const idx = this.parentCache.length;
    this.parentCache.push({ obj: parent, worldQ: new THREE.Quaternion() });
    this.parentToCacheIdx.set(parent, idx);
    return idx;
  }

  private collectLinearChain(startBone: THREE.Bone, group: GarmentGroup): THREE.Bone[] {
    const out: THREE.Bone[] = [startBone];
    let cur: THREE.Bone = startBone;
    while (cur.children.length > 0) {
      let next: THREE.Bone | null = null;
      for (let i = 0; i < cur.children.length; i++) {
        const ch = cur.children[i];
        if (ch instanceof THREE.Bone && this.matchesGroup(ch.name, group)) {
          next = ch;
          break;
        }
      }
      if (!next) break;
      out.push(next);
      cur = next;
    }
    return out;
  }

  private matchesGroup(name: string, group: GarmentGroup): boolean {
    switch (group) {
      case 'hair': return /^Hair/i.test(name);
      case 'bangs': return /^Bangs/i.test(name);
      case 'cape': return /^Cape/i.test(name);
      case 'pifeng': return /^Pifeng/i.test(name);
      case 'collar': return /^Cloth_/i.test(name);
      case 'tape': return /^Tape/i.test(name);
      case 'skirt': return /^Skirt/i.test(name);
      case 'jacket': return /^Jacket/i.test(name);
      case 'top': return /^Top/i.test(name);
    }
  }

  private classifyLegRiseSide(name: string): 0 | 1 | 2 | 3 {
    if (name === 'Skirt_0_0') return 3; // front center
    if (name === 'Skirt_0_3' || name === 'Jacket_0_1' || name === 'Jacket_0_4') return 1; // front left
    if (name === 'Skirt_0_15' || name === 'Jacket_0_16' || name === 'Jacket_0_19') return 2; // front right
    return 0;
  }

  private registerChain(
    name: string,
    group: GarmentGroup,
    primaryIdx: number,
    bones: THREE.Bone[],
  ): number {
    const idx = this.chains.length;
    this.nameToChainIdx.set(name, idx);

    const hasVirtualTip = bones.length === 1;
    const nodeCount = hasVirtualTip ? 2 : bones.length;
    const restLocalQs = bones.map((b) => b.quaternion.clone());
    const segCount = nodeCount - 1;
    const swingQs = Array.from({ length: segCount }, () => new THREE.Quaternion());
    const prevSwingQs = Array.from({ length: segCount }, () => new THREE.Quaternion());
    const swingWorldQs = Array.from({ length: segCount }, () => new THREE.Quaternion());
    const prevSwingWorldQs = Array.from({ length: segCount }, () => new THREE.Quaternion());
    const nodes: VerletNode[] = [];

    for (let k = 0; k < nodeCount; k++) {
      const wp = new THREE.Vector3();
      const restDirLocal = new THREE.Vector3(0, 0, 1);
      let segLen = 0;

      if (k < bones.length) {
        bones[k].getWorldPosition(wp);
        if (k > 0) {
          const prevWp = nodes[k - 1].pos;
          segLen = Math.max(0.01 * this.rootScale, wp.distanceTo(prevWp));
          if (bones[k].position.lengthSq() > 1e-10) {
            restDirLocal.copy(bones[k].position).normalize();
          }
        }
      } else {
        const b0 = bones[0];
        b0.getWorldQuaternion(this._q0);
        segLen = 0.065 * this.rootScale;
        this._v0.set(0, 0, 1).applyQuaternion(this._q0).multiplyScalar(segLen);
        wp.copy(nodes[0].pos).add(this._v0);
        restDirLocal.set(0, 0, 1);
      }

      nodes.push({
        pos: wp.clone(),
        prevPos: wp.clone(),
        segLen,
        restDirLocal,
        restDirWorld: new THREE.Vector3(0, -1, 0),
      });
    }

    let hash = 0;
    for (let c = 0; c < name.length; c++) hash = (hash * 31 + name.charCodeAt(c)) | 0;
    const phaseOffset = ((hash & 0xffff) / 0xffff) * Math.PI * 2;

    const rootParent = bones[0].parent ?? null;
    this.chains.push({
      name,
      group,
      primaryIdx,
      rootParent,
      parentCacheIdx: this.getOrAddParentCache(rootParent),
      anchorLocalPos: bones[0].position.clone(),
      bones,
      restLocalQs,
      swingQs,
      prevSwingQs,
      swingWorldQs,
      prevSwingWorldQs,
      nodes,
      hasVirtualTip,
      phaseOffset,
      capsuleMask: GROUP_CAPSULE_MASK[group],
      collisionMargin: GARMENT_COLLISION_MARGIN[group] * (this.rootScale / METERS_TO_UNITS),
      hemExtension: GARMENT_HEM_EXTENSION[group] * (this.rootScale / METERS_TO_UNITS),
      marginRamp: GARMENT_MARGIN_DEPTH_RAMP[group],
      legRiseSide: this.classifyLegRiseSide(name),
      initialized: false,
      nodeCapLimits: null,
      capLimitHem: null,
      boxLimits: null,
      boxLimitHem: null,
      smoothQs: null,
      smoothTau: 0,
    });
    return idx;
  }

  private addSecondaryChain(
    group: GarmentGroup,
    rootBone: THREE.Bone | undefined,
    chainNameA: string,
    chainNameB: string,
    blendB: number,
    lagFactor = 0.25,
  ): void {
    if (!rootBone) return;
    const chainA = this.nameToChainIdx.get(chainNameA);
    const chainB = this.nameToChainIdx.get(chainNameB);
    if (chainA === undefined || chainB === undefined) return;
    const bones = this.collectLinearChain(rootBone, group);
    const cA = this.chains[chainA];
    const segLens: number[] = [];
    for (let d = 0; d < bones.length; d++) {
      segLens.push(cA.nodes[Math.min(d + 1, cA.nodes.length - 1)].segLen);
    }
    this.secondaryChains.push({
      group,
      bones,
      restLocalQs: bones.map((b) => b.quaternion.clone()),
      chainA,
      chainB,
      blendB,
      lagFactor,
      capsuleMask: GROUP_CAPSULE_MASK[group],
      collisionMargin: GARMENT_COLLISION_MARGIN[group] * (this.rootScale / METERS_TO_UNITS),
      segLens,
      hemExtension: GARMENT_HEM_EXTENSION[group] * (this.rootScale / METERS_TO_UNITS),
      marginRamp: GARMENT_MARGIN_DEPTH_RAMP[group],
      capLimitsA: cA.nodeCapLimits,
      capLimitHemA: cA.capLimitHem,
      boxLimitsA: cA.boxLimits,
      boxLimitHemA: cA.boxLimitHem,
      smoothQs: bones.map((b) => b.quaternion.clone()),
    });
  }

  private bindHairSecondaries(boneMap: Map<string, THREE.Bone>): void {
    if (!this.nameToChainIdx.has('Hair_L01')) {
      this.addSecondaryChain('hair', boneMap.get('Hair_L01'), 'Hair_LB01', 'Hair_L06', 0.40, 0.22);
    }
    if (!this.nameToChainIdx.has('Hair_R01')) {
      this.addSecondaryChain('hair', boneMap.get('Hair_R01'), 'Hair_RB01', 'Hair_R06', 0.40, 0.22);
    }
    this.addSecondaryChain('hair', boneMap.get('Hair_MB06'), 'Hair_MB01', 'Hair_MB01', 0.0, 0.30);
  }

  private bindBangsSecondaries(boneMap: Map<string, THREE.Bone>): void {
    if (!this.nameToChainIdx.has('Bangs_MF01')) {
      this.addSecondaryChain('bangs', boneMap.get('Bangs_MF01'), 'Bangs_MF08', 'Bangs_LF01', 0.20, 0.18);
    }
    if (!this.nameToChainIdx.has('Bangs_MF04')) {
      this.addSecondaryChain('bangs', boneMap.get('Bangs_MF04'), 'Bangs_MF08', 'Bangs_LF01', 0.32, 0.18);
    }
  }

  private bindCollarSecondaries(boneMap: Map<string, THREE.Bone>): void {
    this.addSecondaryChain('collar', boneMap.get('Cloth_LF070'), 'Cloth_L070', 'Cloth_MB070', 0.25, 0.25);
    this.addSecondaryChain('collar', boneMap.get('Cloth_RF070'), 'Cloth_R070', 'Cloth_MB070', 0.25, 0.25);
  }

  private bindSkirtSecondaries(boneMap: Map<string, THREE.Bone>): void {
    for (let i = 0; i <= 17; i++) {
      if (i % 3 === 0 && i <= 15) continue;
      const bone = boneMap.get(`Skirt_0_${i}`);
      if (i >= 16) {
        const t = (i - 15) / 3;
        this.addSecondaryChain('skirt', bone, 'Skirt_0_15', 'Skirt_0_0', t, 0.12);
      } else {
        const left = Math.floor(i / 3) * 3;
        const right = left + 3;
        const t = (i - left) / 3;
        this.addSecondaryChain('skirt', bone, `Skirt_0_${left}`, `Skirt_0_${right}`, t, 0.12);
      }
    }
  }

  private bindJacketSecondaries(boneMap: Map<string, THREE.Bone>): void {
    const simIdx = this.nameToChainIdx.has('Jacket_0_19')
      ? [1, 4, 7, 10, 13, 16, 19]
      : [1, 4, 7, 10, 13, 16];
    for (let i = 1; i <= 19; i++) {
      if (simIdx.includes(i)) continue;
      const bone = boneMap.get(`Jacket_0_${i}`);
      if (i > simIdx[simIdx.length - 1]) {
        const last = simIdx[simIdx.length - 1];
        this.addSecondaryChain('jacket', bone, `Jacket_0_${last}`, `Jacket_0_${last}`, 0, 0.25);
      } else {
        const seg = Math.floor((i - 1) / 3);
        const left = simIdx[seg];
        const right = simIdx[seg + 1];
        const t = (i - left) / (right - left);
        this.addSecondaryChain('jacket', bone, `Jacket_0_${left}`, `Jacket_0_${right}`, t, 0.14);
      }
    }
  }

  private bindTopSecondaries(boneMap: Map<string, THREE.Bone>): void {
    for (let i = 0; i <= 15; i++) {
      if (i === 4 || i === 12) continue;
      const bone = boneMap.get(`Top_0_${i}`);
      if (i > 4 && i < 12) {
        const t = (i - 4) / 8;
        this.addSecondaryChain('top', bone, 'Top_0_4', 'Top_0_12', t, 0.12);
      } else {
        const distFrom12 = i > 12 ? i - 12 : i + 4;
        const t = distFrom12 / 8;
        this.addSecondaryChain('top', bone, 'Top_0_12', 'Top_0_4', t, 0.12);
      }
    }
  }

  private addWeftPair(group: GarmentGroup, nameA: string, nameB: string): void {
    const a = this.nameToChainIdx.get(nameA);
    const b = this.nameToChainIdx.get(nameB);
    if (a === undefined || b === undefined) return;
    const cA = this.chains[a];
    const cB = this.chains[b];
    const maxDepth = Math.min(cA.nodes.length, cB.nodes.length);
    for (let d = 1; d < maxDepth; d++) {
      const restDist = cA.nodes[d].pos.distanceTo(cB.nodes[d].pos);
      if (restDist > 1e-4) {
        this.weftLinks.push({ group, chainA: a, chainB: b, depth: d, restDist });
      }
    }
  }

  private bindWeftLinks(): void {
    const skirtRing = ['Skirt_0_0', 'Skirt_0_3', 'Skirt_0_6', 'Skirt_0_9', 'Skirt_0_12', 'Skirt_0_15'];
    for (let i = 0; i < skirtRing.length; i++) {
      this.addWeftPair('skirt', skirtRing[i], skirtRing[(i + 1) % skirtRing.length]);
    }
    const jacketArc = ['Jacket_0_1', 'Jacket_0_4', 'Jacket_0_7', 'Jacket_0_10', 'Jacket_0_13', 'Jacket_0_16', 'Jacket_0_19'];
    for (let i = 0; i < jacketArc.length - 1; i++) {
      this.addWeftPair('jacket', jacketArc[i], jacketArc[i + 1]);
    }
    this.addWeftPair('top', 'Top_0_4', 'Top_0_12');
    // WP 5.0: lateral (panel-width) links for garments that previously had none. Without them the
    // sheets fold into a tube under gravity/cone angles (cape L/R chord collapsed 15.1u -> 1.8u at idle).
    this.addWeftPair('cape', 'CapeL1', 'CapeR1');
    const hairBack = ['Hair_MB01', 'Hair_LB01', 'Hair_RB01', 'Hair_L06', 'Hair_R06'];
    const hairPairs: Array<[string, string]> = [
      ['Hair_MB01', 'Hair_LB01'], ['Hair_MB01', 'Hair_RB01'],
      ['Hair_LB01', 'Hair_L06'], ['Hair_RB01', 'Hair_R06'],
    ];
    for (const [a, b] of hairPairs) if (hairBack.includes(a) && hairBack.includes(b)) this.addWeftPair('hair', a, b);
    const pifengPairs: Array<[string, string]> = [
      ['Pifeng_L01', 'Pifeng_MF01'], ['Pifeng_MF01', 'Pifeng_MB01'],
      ['Pifeng_MB01', 'Pifeng_R01'], ['Pifeng_L01', 'Pifeng_R01'],
    ];
    for (const [a, b] of pifengPairs) this.addWeftPair('pifeng', a, b);
  }

  /**
   * Registers 13 bone-attached analytical body collision capsules sized to the asteria_winter.glb
   * skinned-mesh surface (WP 5.0: radii raised to the measured skin surface radius; the abdomen
   * gap between the pelvis band and the chest capsule is now covered).
   */
  private bindBodyCapsules(boneMap: Map<string, THREE.Bone>): void {
    const s = this.rootScale / METERS_TO_UNITS;
    const addCap = (
      name: string,
      bit: number,
      boneAName: string,
      boneBName: string | null,
      radiusAt40: number,
      t0 = 0,
      t1 = 1,
      offAX = 0, offAY = 0, offAZ = 0,
      offBX = 0, offBY = 0, offBZ = 0,
    ): void => {
      const boneA = boneMap.get(boneAName);
      if (!boneA) return;
      const boneB = boneBName ? (boneMap.get(boneBName) ?? null) : null;
      if (boneBName && !boneB) return;
      this.capsules.push({
        name,
        bit,
        boneA,
        boneB,
        t0,
        t1,
        offsetAX: offAX,
        offsetAY: offAY,
        offsetAZ: offAZ,
        offsetBX: offBX,
        offsetBY: offBY,
        offsetBZ: offBZ,
        radius: radiusAt40 * s,
        pA: new THREE.Vector3(),
        pB: new THREE.Vector3(),
        abX: 0,
        abY: 0,
        abZ: 0,
        invAbLenSq: 0,
        minX: 0, minY: 0, minZ: 0,
        maxX: 0, maxY: 0, maxZ: 0,
      });
    };

    // Head sphere (offset along head local -Z = world +Y up by 0.08m = 3.2u)
    addCap('head', CAP_HEAD, 'head', null, 2.55, 0, 1, 0, 0.005, -0.072, 0, 0.005, -0.088);
    // Neck capsule
    addCap('neck_01', CAP_NECK, 'neck_01', 'head', 1.80, 0.0, 1.0);
    // Upper torso / chest capsule (spine_01 -> neck_01); skin p50 ~4.0u around the chest bone line
    addCap('spine_02', CAP_SPINE, 'spine_01', 'neck_01', 3.05, 0.10, 0.80);
    // Abdomen (pelvis -> spine_01): previously uncovered waist gap between chest and pelvis capsules
    addCap('abdomen', CAP_ABDOMEN, 'pelvis', 'spine_01', 2.90, 0.0, 1.0);
    // Pelvis horizontal hip capsule (thigh_l -> thigh_r, raised slightly into hip core)
    addCap('pelvis', CAP_PELVIS, 'thigh_l', 'thigh_r', 2.75, 0.22, 0.78, 0, 0, -0.025, 0, 0, -0.025);
    // Thighs (skirt rest ~2.98u from the thigh line; 2.70 + skirt margin 0.40 keeps the surface clear)
    addCap('thigh_l', CAP_THIGH_L, 'thigh_l', 'calf_l', 3.00, 0.06, 0.96);
    addCap('thigh_r', CAP_THIGH_R, 'thigh_r', 'calf_r', 3.00, 0.06, 0.96);
    // Calves
    addCap('calf_l', CAP_CALF_L, 'calf_l', 'foot_l', 2.05, 0.05, 0.92);
    addCap('calf_r', CAP_CALF_R, 'calf_r', 'foot_r', 2.05, 0.05, 0.92);
    // Upper arms
    addCap('upperarm_l', CAP_UARM_L, 'upperarm_l', 'lowerarm_l', 1.95, 0.08, 0.94);
    addCap('upperarm_r', CAP_UARM_R, 'upperarm_r', 'lowerarm_r', 1.95, 0.08, 0.94);
    // Forearms
    addCap('lowerarm_l', CAP_LARM_L, 'lowerarm_l', 'hand_l', 1.60, 0.05, 0.88);
    addCap('lowerarm_r', CAP_LARM_R, 'lowerarm_r', 'hand_r', 1.60, 0.05, 0.88);
  }

  /** Fast O(20) topological world-matrix refresh + parent quaternion cache (6 unique parents). */
  /**
   * WP 5.2: registers the bone-attached oriented box colliders. Box specs are given in the
   * character frame (X = char left, Y = up, Z = behind) relative to the bone's bind world position,
   * in game units at scale 40, and converted to bone-local space here (they follow the bone).
   */
  private bindBoxColliders(boneMap: Map<string, THREE.Bone>): void {
    const addBox = (
      name: string,
      bit: number,
      boneName: string,
      c: readonly [number, number, number],
      h: readonly [number, number, number],
    ): void => {
      const bone = boneMap.get(boneName);
      if (!bone) return;
      const m = bone.matrixWorld;
      // World -> bone local (inverse upper 3x3): maps a world-unit offset to bone-local metres,
      // and its columns give the local direction of each world axis.
      const inv = new THREE.Matrix4().copy(m).invert().elements;
      const mk = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(
        inv[0] * x + inv[4] * y + inv[8] * z,
        inv[1] * x + inv[5] * y + inv[9] * z,
        inv[2] * x + inv[6] * y + inv[10] * z,
      ).normalize();
      const dx = c[0];
      const dy = c[1];
      const dz = c[2];
      this.boxes.push({
        name,
        bit,
        bone,
        cx: inv[0] * dx + inv[4] * dy + inv[8] * dz,
        cy: inv[1] * dx + inv[5] * dy + inv[9] * dz,
        cz: inv[2] * dx + inv[6] * dy + inv[10] * dz,
        axL: mk(1, 0, 0),
        ayL: mk(0, 1, 0),
        azL: mk(0, 0, 1),
        hx: h[0],
        hy: h[1],
        hz: h[2],
        wx: 0, wy: 0, wz: 0,
        axX: 1, axY: 0, axZ: 0,
        ayX: 0, ayY: 1, ayZ: 0,
        azX: 0, azY: 0, azZ: 1,
        minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0,
      });
    };
    // Scarf chest slab (rel. spine_01): covers collarbone down to the upper abdomen. Front face at
    // Z -2.4 (behind the bind tail nodes, which hang at Z -0.2..-3.2 from the spine axis): with the
    // rest limit each tail node may approach the chest to within 0.5 u of its bind distance, so the
    // box catches the tail in crouch/landing swings without being in contact every frame at rest
    // (a box face at the bind depth welded the tail to the torso: 70 deg/frame tape chatter).
    addBox('scarf_chest', BOX_CHEST, 'spine_01', [0, 4.0, 0.2], [5.0, 6.5, 2.6]);
    // Skirt hips / upper-thigh volume (rel. pelvis): the skirt ring drapes around it; per-node rest
    // limits keep every hem node at its authored distance so leg lift / drag cannot pull cloth in.
    addBox('skirt_hips', BOX_HIPS, 'pelvis', [0, -0.5, 0.6], [4.6, 3.4, 3.4]);
  }

  /** WP 5.2: per-node signed rest distance to each box surface (bind pose) minus tolerance. */
  private computeBoxRestLimits(): void {
    const boxes = this.boxes;
    if (boxes.length === 0) return;
    const s = this.rootScale / METERS_TO_UNITS;
    const tol = BOX_REST_TOLERANCE * s;
    const boxCount = boxes.length;
    // Bind-pose world state of every box (same construction as refreshBoxes)
    const st = boxes.map((b) => this.boxWorldState(b));
    for (const chain of this.chains) {
      const mask = BOX_GROUP_MASK[chain.group] ?? 0;
      if (mask === 0) continue;
      const nodeCount = chain.nodes.length;
      const lim = new Float32Array(nodeCount * boxCount);
      for (let k = 0; k < nodeCount; k++) {
        const p = chain.nodes[k].pos;
        for (let i = 0; i < boxCount; i++) {
          if ((mask & boxes[i].bit) === 0) continue;
          lim[k * boxCount + i] = this.boxSignedDistance(boxes[i], st[i], p.x, p.y, p.z) - tol;
        }
      }
      chain.boxLimits = lim;
      chain.boxLimitHem = lim.subarray((nodeCount - 1) * boxCount, nodeCount * boxCount);
      chain.smoothTau = this.config.boxChainSmoothTauByGroup[chain.group] ?? this.config.boxChainSmoothTau;
      chain.smoothQs = chain.smoothTau > 0 ? chain.bones.map((b) => b.quaternion.clone()) : null;
    }
    for (const sec of this.secondaryChains) {
      const cA = this.chains[sec.chainA];
      sec.boxLimitsA = cA.boxLimits;
      sec.boxLimitHemA = cA.boxLimitHem;
    }
  }

  /** Bind-time box world state (centre + orthonormal axes) from the bone's current matrixWorld. */
  private boxWorldState(b: BodyBox): BoxWorldState {
    const m = b.bone.matrixWorld.elements;
    const st: BoxWorldState = { wx: 0, wy: 0, wz: 0, axes: new Float64Array(9) };
    st.wx = m[12] + m[0] * b.cx + m[4] * b.cy + m[8] * b.cz;
    st.wy = m[13] + m[1] * b.cx + m[5] * b.cy + m[9] * b.cz;
    st.wz = m[14] + m[2] * b.cx + m[6] * b.cy + m[10] * b.cz;
    const rot = (v: THREE.Vector3, out: Float64Array, o: number): void => {
      let x = m[0] * v.x + m[4] * v.y + m[8] * v.z;
      let y = m[1] * v.x + m[5] * v.y + m[9] * v.z;
      let z = m[2] * v.x + m[6] * v.y + m[10] * v.z;
      const l = 1 / Math.sqrt(x * x + y * y + z * z);
      x *= l; y *= l; z *= l;
      out[o] = x; out[o + 1] = y; out[o + 2] = z;
    };
    rot(b.axL, st.axes, 0);
    rot(b.ayL, st.axes, 3);
    rot(b.azL, st.axes, 6);
    return st;
  }

  /** Signed distance from a point to the box surface (positive outside, negative inside depth). */
  private boxSignedDistance(b: BodyBox, st: BoxWorldState, px: number, py: number, pz: number): number {
    const dx = px - st.wx;
    const dy = py - st.wy;
    const dz = pz - st.wz;
    const a = st.axes;
    const qx = dx * a[0] + dy * a[1] + dz * a[2];
    const qy = dx * a[3] + dy * a[4] + dz * a[5];
    const qz = dx * a[6] + dy * a[7] + dz * a[8];
    const o1 = (qx < 0 ? -qx : qx) - b.hx;
    const o2 = (qy < 0 ? -qy : qy) - b.hy;
    const o3 = (qz < 0 ? -qz : qz) - b.hz;
    if (o1 <= 0 && o2 <= 0 && o3 <= 0) return o1 > o2 ? (o1 > o3 ? o1 : o3) : (o2 > o3 ? o2 : o3);
    const cx = qx < -b.hx ? -b.hx : qx > b.hx ? b.hx : qx;
    const cy = qy < -b.hy ? -b.hy : qy > b.hy ? b.hy : qy;
    const cz = qz < -b.hz ? -b.hz : qz > b.hz ? b.hz : qz;
    return Math.sqrt((qx - cx) ** 2 + (qy - cy) ** 2 + (qz - cz) ** 2);
  }

  /**
   * WP 5.2: measures, in the bind (rest) pose, how far each chain node and each capsule axis are
   * apart and marks the node-capsule pairs to SKIP in pushOutCapsules (REST_SKIP_MODE per group).
   * The constraint then no longer fights the garment's rest shape for flush-fitting groups.
   */
  private computeRestCapsuleLimits(): void {
    const caps = this.capsules;
    const capCount = caps.length;
    if (capCount === 0) return;
    const unit = this.rootScale / METERS_TO_UNITS;
    const tol = this.config.restClearTolerance * unit;
    const band = REST_SKIP_BOUNDARY_BAND * unit;

    // Capsule endpoints in the bind pose (same construction as refreshSkeletonAndCapsules)
    const ax = new Float64Array(capCount), ay = new Float64Array(capCount), az = new Float64Array(capCount);
    const bx = new Float64Array(capCount), by = new Float64Array(capCount), bz = new Float64Array(capCount);
    for (let i = 0; i < capCount; i++) {
      const cap = caps[i];
      const mA = cap.boneA.matrixWorld.elements;
      let aX = mA[12], aY = mA[13], aZ = mA[14];
      aX += mA[0] * cap.offsetAX + mA[4] * cap.offsetAY + mA[8] * cap.offsetAZ;
      aY += mA[1] * cap.offsetAX + mA[5] * cap.offsetAY + mA[9] * cap.offsetAZ;
      aZ += mA[2] * cap.offsetAX + mA[6] * cap.offsetAY + mA[10] * cap.offsetAZ;
      let bX: number, bY: number, bZ: number;
      if (cap.boneB) {
        const mB = cap.boneB.matrixWorld.elements;
        bX = mB[12]; bY = mB[13]; bZ = mB[14];
        bX += mB[0] * cap.offsetBX + mB[4] * cap.offsetBY + mB[8] * cap.offsetBZ;
        bY += mB[1] * cap.offsetBX + mB[5] * cap.offsetBY + mB[9] * cap.offsetBZ;
        bZ += mB[2] * cap.offsetBX + mB[6] * cap.offsetBY + mB[10] * cap.offsetBZ;
        const dx = bX - aX, dy = bY - aY, dz = bZ - aZ;
        ax[i] = aX + dx * cap.t0; ay[i] = aY + dy * cap.t0; az[i] = aZ + dz * cap.t0;
        bx[i] = aX + dx * cap.t1; by[i] = aY + dy * cap.t1; bz[i] = aZ + dz * cap.t1;
      } else {
        ax[i] = aX; ay[i] = aY; az[i] = aZ;
        bx[i] = mA[12] + mA[0] * cap.offsetBX + mA[4] * cap.offsetBY + mA[8] * cap.offsetBZ;
        by[i] = mA[13] + mA[1] * cap.offsetBX + mA[5] * cap.offsetBY + mA[9] * cap.offsetBZ;
        bz[i] = mA[14] + mA[2] * cap.offsetBX + mA[6] * cap.offsetBY + mA[10] * cap.offsetBZ;
      }
    }

    const segDist = (px: number, py: number, pz: number, i: number): number => {
      const abx = bx[i] - ax[i], aby = by[i] - ay[i], abz = bz[i] - az[i];
      const l2 = abx * abx + aby * aby + abz * abz;
      let t = l2 > 1e-10 ? ((px - ax[i]) * abx + (py - ay[i]) * aby + (pz - az[i]) * abz) / l2 : 0;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      return Math.sqrt(
        (px - (ax[i] + abx * t)) ** 2 + (py - (ay[i] + aby * t)) ** 2 + (pz - (az[i] + abz * t)) ** 2,
      );
    };

    for (const chain of this.chains) {
      const mode = REST_SKIP_MODE[chain.group] ?? 'none';
      if (mode === 'none') continue;
      const nodeCount = chain.nodes.length;
      const skip = new Uint8Array(nodeCount * capCount);
      for (let k = 0; k < nodeCount; k++) {
        const p = chain.nodes[k].pos;
        const base = k * capCount;
        for (let i = 0; i < capCount; i++) {
          if ((chain.capsuleMask & caps[i].bit) === 0) continue;
          const r = caps[i].radius + chain.collisionMargin;
          const lr = segDist(p.x, p.y, p.z, i) - tol;
          if (lr >= r) continue; // rests clear of the collider: normal push-out
          // 'full': flush/inside rest -> never push (scarf-like chatter). 'boundary': only pairs
          // resting within the band of the surface (skirt hem on thighs); deeper deficits are real
          // overlaps (crouch thighs through the skirt) and keep the plain push-out.
          if (mode === 'full' || lr >= r - band) skip[base + i] = 1;
        }
      }
      chain.nodeCapLimits = skip;
      chain.capLimitHem = skip.subarray((nodeCount - 1) * capCount, nodeCount * capCount);
    }
    // Secondary panels read chain A's limits (the interpolated bone shares the radial chain's frame)
    for (const sec of this.secondaryChains) {
      const cA = this.chains[sec.chainA];
      sec.capLimitsA = cA.nodeCapLimits;
      sec.capLimitHemA = cA.capLimitHem;
    }
  }

  private refreshSkeletonAndCapsules(): void {
    if (this.rootObj) {
      this.rootObj.updateWorldMatrix(true, false);
    }
    for (let i = 0; i < this.orderedAncestors.length; i++) {
      const b = this.orderedAncestors[i];
      b.updateMatrix();
      if (b.parent) {
        b.matrixWorld.multiplyMatrices(b.parent.matrixWorld, b.matrix);
      } else {
        b.matrixWorld.copy(b.matrix);
      }
    }

    // Cache world quaternion ONCE per unique chain rootParent (eliminates ~62 Matrix4.decompose calls)
    for (let i = 0; i < this.parentCache.length; i++) {
      const entry = this.parentCache[i];
      entry.obj.getWorldQuaternion(entry.worldQ);
    }

    // Update live body collision capsule endpoints & broadphase AABBs
    for (let i = 0; i < this.capsules.length; i++) {
      const cap = this.capsules[i];
      const mA = cap.boneA.matrixWorld.elements;
      let ax = mA[12], ay = mA[13], az = mA[14];
      if (cap.offsetAX !== 0 || cap.offsetAY !== 0 || cap.offsetAZ !== 0) {
        ax += mA[0] * cap.offsetAX + mA[4] * cap.offsetAY + mA[8] * cap.offsetAZ;
        ay += mA[1] * cap.offsetAX + mA[5] * cap.offsetAY + mA[9] * cap.offsetAZ;
        az += mA[2] * cap.offsetAX + mA[6] * cap.offsetAY + mA[10] * cap.offsetAZ;
      }

      let bx: number, by: number, bz: number;
      if (cap.boneB) {
        const mB = cap.boneB.matrixWorld.elements;
        bx = mB[12]; by = mB[13]; bz = mB[14];
        if (cap.offsetBX !== 0 || cap.offsetBY !== 0 || cap.offsetBZ !== 0) {
          bx += mB[0] * cap.offsetBX + mB[4] * cap.offsetBY + mB[8] * cap.offsetBZ;
          by += mB[1] * cap.offsetBX + mB[5] * cap.offsetBY + mB[9] * cap.offsetBZ;
          bz += mB[2] * cap.offsetBX + mB[6] * cap.offsetBY + mB[10] * cap.offsetBZ;
        }
        const dx = bx - ax, dy = by - ay, dz = bz - az;
        cap.pA.set(ax + dx * cap.t0, ay + dy * cap.t0, az + dz * cap.t0);
        cap.pB.set(ax + dx * cap.t1, ay + dy * cap.t1, az + dz * cap.t1);
      } else {
        cap.pA.set(ax, ay, az);
        bx = mA[12] + mA[0] * cap.offsetBX + mA[4] * cap.offsetBY + mA[8] * cap.offsetBZ;
        by = mA[13] + mA[1] * cap.offsetBX + mA[5] * cap.offsetBY + mA[9] * cap.offsetBZ;
        bz = mA[14] + mA[2] * cap.offsetBX + mA[6] * cap.offsetBY + mA[10] * cap.offsetBZ;
        cap.pB.set(bx, by, bz);
      }

      const abx = cap.pB.x - cap.pA.x;
      const aby = cap.pB.y - cap.pA.y;
      const abz = cap.pB.z - cap.pA.z;
      cap.abX = abx;
      cap.abY = aby;
      cap.abZ = abz;
      const lenSq = abx * abx + aby * aby + abz * abz;
      cap.invAbLenSq = lenSq > 1e-8 ? 1 / lenSq : 0;

      const r = cap.radius;
      cap.minX = (cap.pA.x < cap.pB.x ? cap.pA.x : cap.pB.x) - r;
      cap.maxX = (cap.pA.x > cap.pB.x ? cap.pA.x : cap.pB.x) + r;
      cap.minY = (cap.pA.y < cap.pB.y ? cap.pA.y : cap.pB.y) - r;
      cap.maxY = (cap.pA.y > cap.pB.y ? cap.pA.y : cap.pB.y) + r;
      cap.minZ = (cap.pA.z < cap.pB.z ? cap.pA.z : cap.pB.z) - r;
      cap.maxZ = (cap.pA.z > cap.pB.z ? cap.pA.z : cap.pB.z) + r;
    }

    // WP 5.2: refresh oriented box colliders (centre, orthonormal axes, broadphase AABB)
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      const m = b.bone.matrixWorld.elements;
      b.wx = m[12] + m[0] * b.cx + m[4] * b.cy + m[8] * b.cz;
      b.wy = m[13] + m[1] * b.cx + m[5] * b.cy + m[9] * b.cz;
      b.wz = m[14] + m[2] * b.cx + m[6] * b.cy + m[10] * b.cz;
      let x = m[0] * b.axL.x + m[4] * b.axL.y + m[8] * b.axL.z;
      let y = m[1] * b.axL.x + m[5] * b.axL.y + m[9] * b.axL.z;
      let z = m[2] * b.axL.x + m[6] * b.axL.y + m[10] * b.axL.z;
      let l = 1 / Math.sqrt(x * x + y * y + z * z);
      b.axX = x * l; b.axY = y * l; b.axZ = z * l;
      x = m[0] * b.ayL.x + m[4] * b.ayL.y + m[8] * b.ayL.z;
      y = m[1] * b.ayL.x + m[5] * b.ayL.y + m[9] * b.ayL.z;
      z = m[2] * b.ayL.x + m[6] * b.ayL.y + m[10] * b.ayL.z;
      l = 1 / Math.sqrt(x * x + y * y + z * z);
      b.ayX = x * l; b.ayY = y * l; b.ayZ = z * l;
      x = m[0] * b.azL.x + m[4] * b.azL.y + m[8] * b.azL.z;
      y = m[1] * b.azL.x + m[5] * b.azL.y + m[9] * b.azL.z;
      z = m[2] * b.azL.x + m[6] * b.azL.y + m[10] * b.azL.z;
      l = 1 / Math.sqrt(x * x + y * y + z * z);
      b.azX = x * l; b.azY = y * l; b.azZ = z * l;
      const ex = b.hx * Math.abs(b.axX) + b.hy * Math.abs(b.ayX) + b.hz * Math.abs(b.azX) + BOX_BROADPHASE_SLOP;
      const ey = b.hx * Math.abs(b.axY) + b.hy * Math.abs(b.ayY) + b.hz * Math.abs(b.azY) + BOX_BROADPHASE_SLOP;
      const ez = b.hx * Math.abs(b.axZ) + b.hy * Math.abs(b.ayZ) + b.hz * Math.abs(b.azZ) + BOX_BROADPHASE_SLOP;
      b.minX = b.wx - ex; b.maxX = b.wx + ex;
      b.minY = b.wy - ey; b.maxY = b.wy + ey;
      b.minZ = b.wz - ez; b.maxZ = b.wz + ez;
    }

    // Compute forward thigh lift (CR_RiseContact inspiration) for front skirt/jacket drape
    this.legRiseL = this.measureThighForwardRise(this.thighL, this.calfL);
    this.legRiseR = this.measureThighForwardRise(this.thighR, this.calfR);
  }

  private measureThighForwardRise(thigh: THREE.Bone | null, calf: THREE.Bone | null): number {
    if (!thigh || !calf) return 0;
    const mt = thigh.matrixWorld.elements;
    const mc = calf.matrixWorld.elements;
    const dx = mc[12] - mt[12];
    const dy = mc[13] - mt[13];
    const dz = mc[14] - mt[14];
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-5) return 0;
    // Dot unit thigh direction with character world forward; subtract standing rest ~0.04
    const fwdDot = (dx * this.charFwdX + dz * this.charFwdZ) / len;
    return clamp((fwdDot - 0.08) * 1.45, 0, 1);
  }

  private snapChainToRest(chain: VerletChain): void {
    if (chain.rootParent) {
      this._anchorPos.copy(chain.anchorLocalPos).applyMatrix4(chain.rootParent.matrixWorld);
      this._parentWQ.copy(this.parentCache[chain.parentCacheIdx].worldQ);
    } else {
      this._anchorPos.copy(chain.bones[0].position);
      this._parentWQ.identity();
    }

    chain.nodes[0].pos.copy(this._anchorPos);
    chain.nodes[0].prevPos.copy(this._anchorPos);

    for (let k = 0; k < chain.nodes.length - 1; k++) {
      const restLocalQ = k < chain.restLocalQs.length ? chain.restLocalQs[k] : this._q2.identity();
      this._restWQ.copy(this._parentWQ).multiply(restLocalQ);
      const node = chain.nodes[k + 1];
      node.restDirWorld.copy(node.restDirLocal).applyQuaternion(this._restWQ).normalize();
      node.pos.copy(chain.nodes[k].pos).addScaledVector(node.restDirWorld, node.segLen);
      node.prevPos.copy(node.pos);
      this._parentWQ.copy(this._restWQ);
      chain.swingQs[k].identity();
      chain.prevSwingQs[k].identity();
      chain.swingWorldQs[k].identity();
      chain.prevSwingWorldQs[k].identity();
    }
    chain.initialized = true;
  }

  /**
   * Advances world-space Verlet cloth & hair simulation.
   *
   * - localLateralVel: +right, -left (game units/sec)
   * - localForwardVel: +forward (facing dir), -backward (game units/sec)
   */
  update(
    delta: number,
    localLateralVel: number,
    localForwardVel: number,
    timeSec: number,
    opts?: SpringUpdateOptions,
  ): void {
    const tStart = typeof performance !== 'undefined' ? performance.now() : 0;
    const dt = clamp(delta, 0.0005, 1 / 30);

    // Distance LOD throttling for remote avatars (local character has undefined distance -> LOD0)
    const dist = opts?.lodDistanceMeters;
    let lodTier: 0 | 1 | 2 | 3 = 0;
    if (dist !== undefined) {
      if (dist > REMOTE_LOD_TIERS.lod2MaxMeters) lodTier = 3;
      else if (dist > REMOTE_LOD_TIERS.lod1MaxMeters) lodTier = 2;
      else if (dist > REMOTE_LOD_TIERS.lod0MaxMeters) lodTier = 1;
    }
    this.telemetry.lodTier = lodTier;
    this.frameCounter++;
    if (lodTier === 3) {
      this.telemetry.lastSubstepCount = 0;
      this.telemetry.lastPhysicsMs = 0;
      return;
    }
    if ((lodTier === 1 && (this.frameCounter & 1) !== 0) || (lodTier === 2 && (this.frameCounter & 3) !== 0)) {
      this.telemetry.lastSubstepCount = 0;
      this.telemetry.lastPhysicsMs = 0;
      return;
    }

    const heading = opts?.headingRad ?? 0;
    const sinY = Math.sin(heading);
    const cosY = Math.cos(heading);
    this.charFwdX = -sinY;
    this.charFwdZ = -cosY;
    this.currentGroundMinY = (opts?.groundY ?? 0) + GROUND_CLEARANCE_METERS * this.rootScale;

    // 1) Refresh skeleton anchor transforms, parent quaternion cache & 12 body capsules
    this.refreshSkeletonAndCapsules();

    // 2) Compute world-space input velocity & actual root velocity (zero double-counting)
    this._inputWorldVel.set(
      -localForwardVel * sinY + localLateralVel * cosY,
      0,
      -localForwardVel * cosY - localLateralVel * sinY,
    );

    if (this.rootObj) {
      this._rootPos.setFromMatrixPosition(this.rootObj.matrixWorld);
    } else {
      this._rootPos.set(0, 0, 0);
    }
    if (!this.hasPrevRootPos) {
      this.prevRootWorldPos.copy(this._rootPos);
      this.hasPrevRootPos = true;
    }
    this._actualRootVel.copy(this._rootPos).sub(this.prevRootWorldPos).divideScalar(dt);
    const rootJumpSq = this._rootPos.distanceToSquared(this.prevRootWorldPos);
    this.prevRootWorldPos.copy(this._rootPos);

    const scaleRatio = this.rootScale / METERS_TO_UNITS;
    if (rootJumpSq > TELEPORT_SNAP_SQ * scaleRatio * scaleRatio) {
      this._actualRootVel.set(0, 0, 0);
    }
    this._residualVel.copy(this._inputWorldVel).sub(this._actualRootVel);

    // 3) Fixed-substep Verlet integration (1/60s, capped accumulator)
    const fixedDt = this.config.fixedStepSec;
    const effectiveDt = lodTier === 0 ? dt : lodTier === 1 ? Math.min(dt * 2, 1 / 20) : Math.min(dt * 4, 1 / 15);
    this.accumulator = Math.min(this.accumulator + effectiveDt, fixedDt * this.config.maxSubsteps);

    let substeps = 0;
    const gravityY = -GRAVITY_UNITS * scaleRatio;

    if (this.chains.length > 0 && !this.chains[0].initialized) {
      this.accumulator = fixedDt;
    }

    const crouchBoost = opts?.crouching ? 0.25 : 0;
    while (this.accumulator >= fixedDt && substeps < this.config.maxSubsteps) {
      this.accumulator -= fixedDt;
      substeps++;
      this.stepVerlet(fixedDt, gravityY, timeSec + (substeps - 1) * fixedDt, crouchBoost);
    }

    // 4) Write back bone quaternions + interpolate all secondary panels/strands
    this.writeBackChains();
    this.lastSecondaryDt = effectiveDt;
    this.writeBackSecondaries();

    const tEnd = typeof performance !== 'undefined' ? performance.now() : 0;
    this.telemetry.lastSubstepCount = substeps;
    this.telemetry.lastPhysicsMs = Math.max(0, tEnd - tStart);
  }

  private stepVerlet(h: number, gravityY: number, simTime: number, crouchBoost: number): void {
    const h2 = h * h;
    const invH = 1 / h;
    const iters = this.config.constraintIterations;
    const coneScale = this.config.coneAngleScale;
    const scaleRatio = this.rootScale / METERS_TO_UNITS;
    const snapThresholdSq = TELEPORT_SNAP_SQ * scaleRatio * scaleRatio;
    const maxAcc = 180 * this.rootScale;
    const maxAccSq = maxAcc * maxAcc;
    const resVx = this._residualVel.x;
    const resVy = this._residualVel.y;
    const resVz = this._residualVel.z;
    const windBase = 0.24 * this.config.windAmplitude * this.rootScale; // graceful idle breeze (~0.24 m/s base)
    const collisionsOn = this.config.collisionsEnabled && this.capsules.length > 0;
    const minGroundY = this.currentGroundMinY;
    const fwdX = this.charFwdX;
    const fwdZ = this.charFwdZ;

    // 1) Integrate all simulated chains
    for (let c = 0; c < this.chains.length; c++) {
      const chain = this.chains[c];
      const gcfg = this.config.perGroup[chain.group];

      let ax: number, ay: number, az: number;
      if (chain.rootParent) {
        const m = chain.rootParent.matrixWorld.elements;
        const lx = chain.anchorLocalPos.x;
        const ly = chain.anchorLocalPos.y;
        const lz = chain.anchorLocalPos.z;
        ax = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
        ay = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
        az = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
        this._parentWQ.copy(this.parentCache[chain.parentCacheIdx].worldQ);
      } else {
        ax = chain.bones[0].position.x;
        ay = chain.bones[0].position.y;
        az = chain.bones[0].position.z;
        this._parentWQ.identity();
      }

      const n0 = chain.nodes[0].pos;
      const jdx = ax - n0.x, jdy = ay - n0.y, jdz = az - n0.z;
      if (!chain.initialized || jdx * jdx + jdy * jdy + jdz * jdz > snapThresholdSq) {
        this.snapChainToRest(chain);
        continue;
      }

      chain.nodes[0].prevPos.copy(n0);
      n0.set(ax, ay, az);

      // Precompute rest world directions along the chain
      this._q0.copy(this._parentWQ);
      const nodeCount = chain.nodes.length;
      for (let k = 0; k < nodeCount - 1; k++) {
        const restQ = k < chain.restLocalQs.length ? chain.restLocalQs[k] : this._q2.identity();
        this._restWQ.copy(this._q0).multiply(restQ);
        chain.nodes[k + 1].restDirWorld
          .copy(chain.nodes[k + 1].restDirLocal)
          .applyQuaternion(this._restWQ);
        this._q0.copy(this._restWQ);
      }

      // Sample 3-harmonic turbulent wind ONCE per chain root (saves ~640 trig calls/frame)
      const p = chain.phaseOffset;
      const wBaseX = (Math.sin(simTime * 1.7 + p) * 0.55 + Math.sin(simTime * 3.9 + p * 1.7) * 0.30 + Math.cos(simTime * 7.3 + p * 2.3) * 0.15) * windBase * gcfg.windScale;
      const wBaseY = (Math.cos(simTime * 2.3 + p * 1.3) * 0.18 + Math.sin(simTime * 5.1 + p * 2.1) * 0.10) * windBase * gcfg.windScale;
      const wBaseZ = (Math.cos(simTime * 1.5 + p * 0.9) * 0.55 + Math.sin(simTime * 4.3 + p * 1.5) * 0.30 + Math.sin(simTime * 6.9 + p * 2.7) * 0.15) * windBase * gcfg.windScale;

      // Leg-rise clearance forward force for front skirt/jacket panels (CR_RiseContact)
      let risePush = 0;
      if (chain.legRiseSide !== 0) {
        const r =
          chain.legRiseSide === 1 ? this.legRiseL :
          chain.legRiseSide === 2 ? this.legRiseR :
          Math.max(this.legRiseL, this.legRiseR);
        risePush = clamp(r + crouchBoost * (r > 0.05 ? 1 : 0.4), 0, 1) * 140 * this.rootScale;
      }

      const velDamp = clamp(1 - gcfg.damping * h, 0.55, 0.992);
      const aeroGain = gcfg.velocityScale * 15.0;
      const stiffGain = gcfg.stiffness * 13.0;
      const gravY = gravityY * gcfg.gravityScale;
      const invDepthSpan = 1 / Math.max(1, nodeCount - 2);

      for (let k = 1; k < nodeCount; k++) {
        const node = chain.nodes[k];
        const prevNodePos = chain.nodes[k - 1].pos;
        const pos = node.pos;
        const prevPos = node.prevPos;

        const depthT = (k - 1) * invDepthSpan;
        const segStiff = stiffGain * (1 - 0.35 * depthT);
        // Subtle depth-dependent wind ripple wave without extra trig calls
        const ripple = 0.80 + 0.45 * depthT;
        const wx = wBaseX * ripple;
        const wy = wBaseY * ripple;
        const wz = wBaseZ * ripple;

        const dx = pos.x - prevPos.x;
        const dy = pos.y - prevPos.y;
        const dz = pos.z - prevPos.z;
        const vx = dx * invH;
        const vy = dy * invH;
        const vz = dz * invH;

        const tx = prevNodePos.x + node.restDirWorld.x * node.segLen;
        const ty = prevNodePos.y + node.restDirWorld.y * node.segLen;
        const tz = prevNodePos.z + node.restDirWorld.z * node.segLen;

        // Aerodynamic drag against (wind - residualVel) ensures W->+Z back, A->+X right, D->-X left
        let acx = (tx - pos.x) * segStiff + (wx - resVx - vx) * aeroGain + fwdX * risePush * (0.4 + 0.6 * depthT);
        let acy = gravY + (ty - pos.y) * segStiff + (wy - resVy - vy) * aeroGain;
        let acz = (tz - pos.z) * segStiff + (wz - resVz - vz) * aeroGain + fwdZ * risePush * (0.4 + 0.6 * depthT);

        const accLenSq = acx * acx + acy * acy + acz * acz;
        if (accLenSq > maxAccSq) {
          const s = maxAcc / Math.sqrt(accLenSq);
          acx *= s; acy *= s; acz *= s;
        }

        const nx = pos.x + dx * velDamp + acx * h2;
        const ny = pos.y + dy * velDamp + acy * h2;
        const nz = pos.z + dz * velDamp + acz * h2;

        prevPos.set(pos.x, pos.y, pos.z);
        if (Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)) {
          pos.set(nx, ny, nz);
        } else {
          pos.set(tx, ty, tz);
        }
      }
    }

    // 2) PBD constraint solver (iters passes). WP 5.0 order (body/floor have the LAST word):
    //    A) cone clamp + exact segment length  ->  B) horizontal weft cohesion
    //    ->  C) body capsule push-out + ground clamp  ->  length re-projection
    //    ->  final capsule push-out + final ground clamp.
    //    (Before WP 5.0 the exact length re-projection ran last and pulled nodes back into the
    //    capsules/floor; the capsule pass now brackets the re-projection.)
    for (let iter = 0; iter < iters; iter++) {
      // A) Cone clamp + exact length projection
      for (let c = 0; c < this.chains.length; c++) {
        const chain = this.chains[c];
        if (!chain.initialized) continue;
        const gcfg = this.config.perGroup[chain.group];
        const maxCone = clamp(gcfg.maxAngleRad * coneScale, 0.04, 1.35);
        const cosMaxCone = Math.cos(maxCone);
        const sinMaxCone = Math.sin(maxCone);
        const nodeCount = chain.nodes.length;

        for (let k = 1; k < nodeCount; k++) {
          const prevPos = chain.nodes[k - 1].pos;
          const node = chain.nodes[k];

          // Segment direction + cone clamp + exact length projection
          let dx = node.pos.x - prevPos.x;
          let dy = node.pos.y - prevPos.y;
          let dz = node.pos.z - prevPos.z;
          const lenSq = dx * dx + dy * dy + dz * dz;
          const rw = node.restDirWorld;
          if (lenSq < 1e-10) {
            dx = rw.x; dy = rw.y; dz = rw.z;
          } else {
            const invL = 1 / Math.sqrt(lenSq);
            dx *= invL; dy *= invL; dz *= invL;
          }

          const dot = dx * rw.x + dy * rw.y + dz * rw.z;
          if (dot < cosMaxCone) {
            const px = dx - rw.x * dot;
            const py = dy - rw.y * dot;
            const pz = dz - rw.z * dot;
            const pLenSq = px * px + py * py + pz * pz;
            if (pLenSq > 1e-10) {
              const invP = 1 / Math.sqrt(pLenSq);
              dx = rw.x * cosMaxCone + px * invP * sinMaxCone;
              dy = rw.y * cosMaxCone + py * invP * sinMaxCone;
              dz = rw.z * cosMaxCone + pz * invP * sinMaxCone;
            } else {
              dx = rw.x; dy = rw.y; dz = rw.z;
            }
          }

          node.pos.set(prevPos.x + dx * node.segLen, prevPos.y + dy * node.segLen, prevPos.z + dz * node.segLen);
        }
      }

      // B) Horizontal weft cohesion between adjacent radial garment panels (panel width / ring closure)
      for (let w = 0; w < this.weftLinks.length; w++) {
        const link = this.weftLinks[w];
        const cA = this.chains[link.chainA];
        const cB = this.chains[link.chainB];
        if (!cA.initialized || !cB.initialized) continue;
        const strength = clamp(this.config.perGroup[link.group].weftCohesion, 0, 0.55);
        if (strength <= 0.001) continue;

        const pA = cA.nodes[link.depth].pos;
        const pB = cB.nodes[link.depth].pos;
        const dx = pB.x - pA.x;
        const dy = pB.y - pA.y;
        const dz = pB.z - pA.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq < 1e-10) continue;
        const dist = Math.sqrt(distSq);
        const factor = ((dist - link.restDist) / dist) * 0.5 * strength;
        pA.x += dx * factor; pA.y += dy * factor; pA.z += dz * factor;
        pB.x -= dx * factor; pB.y -= dy * factor; pB.z -= dz * factor;
      }

      // C) Body capsule push-out + ground clamp LAST (capsule-respecting length re-projection)
      if (collisionsOn) {
        for (let c = 0; c < this.chains.length; c++) {
          const chain = this.chains[c];
          if (!chain.initialized) continue;
          const mask = chain.capsuleMask;
          const baseMargin = chain.collisionMargin;
          const ramp = chain.collisionMargin * chain.marginRamp;
          const nodeCount = chain.nodes.length;
          const invDepth = 1 / (nodeCount - 1);

          for (let k = 1; k < nodeCount; k++) {
            const prevPos = chain.nodes[k - 1].pos;
            const node = chain.nodes[k];
            const pos = node.pos;
            const margin = baseMargin + ramp * k * invDepth;

            const lim = chain.nodeCapLimits;
            const limBase = lim ? k * this.capsules.length : 0;
            const boxLim = chain.boxLimits;
            const boxBase = boxLim ? k * this.boxes.length : 0;
            // Boxes only in the FINAL push-out calls: their displacement is then covered by the
            // inelastic contact-velocity response below (otherwise the box push is re-read as
            // Verlet velocity -> tail bounce/limit cycle).
            this.pushOutCapsules(pos.x, pos.y, pos.z, mask, margin, lim, limBase);
            let nx = this._capX;
            let ny = this._capY;
            let nz = this._capZ;
            if (ny < minGroundY) ny = minGroundY;
            // [clip-hook:post-capsule]

            // Re-project segment length so bones never stretch (may step back toward prevPos)
            const rx = nx - prevPos.x;
            const ry = ny - prevPos.y;
            const rz = nz - prevPos.z;
            const rLenSq = rx * rx + ry * ry + rz * rz;
            if (rLenSq > 1e-10) {
              const s = node.segLen / Math.sqrt(rLenSq);
              nx = prevPos.x + rx * s;
              ny = prevPos.y + ry * s;
              nz = prevPos.z + rz * s;
            }

            // Final capsule push-out so the re-projection can never end inside the body
            // (two passes: overlapping capsules such as pelvis/abdomen/chest can undo each other)
            this.pushOutCapsules(nx, ny, nz, mask, margin, lim, limBase);
            this.pushOutCapsules(this._capX, this._capY, this._capZ, mask, margin, lim, limBase, boxLim, boxBase);
            ny = this._capY;
            // Final ground clamp
            if (ny < minGroundY) ny = this._capY = minGroundY;
            // [clip-hook:final]
            // WP 5.2 contact response: the final body push is inelastic. Without this the push-out
            // displacement is re-read as Verlet velocity on the next substep, which pumps an
            // oscillation (Jacket_0_10 swung 25-60 deg/frame while walking) that shows up as cloth
            // flicker/clipping in third person.
            const cvMode = this.config.contactVelocityMode;
            if (cvMode !== 0) {
              const fx = this._capX;
              const fy = this._capY;
              const fz = this._capZ;
              const pdx = fx - nx;
              const pdy = fy - ny;
              const pdz = fz - nz;
              const pushSq = pdx * pdx + pdy * pdy + pdz * pdz;
              if (pushSq > 1e-10) {
                const prevP = node.prevPos;
                if (cvMode === 1) {
                  prevP.x += pdx; prevP.y += pdy; prevP.z += pdz;
                } else {
                  // Verlet velocity that this correction would imply
                  let vx = fx - prevP.x;
                  let vy = fy - prevP.y;
                  let vz = fz - prevP.z;
                  const invN = 1 / Math.sqrt(pushSq);
                  const vn = (vx * pdx + vy * pdy + vz * pdz) * invN;
                  if (vn > 0) {
                    // Remove the outward normal component: cloth slides along the body, never bounces
                    const k2 = vn * invN;
                    vx -= pdx * k2; vy -= pdy * k2; vz -= pdz * k2;
                    prevP.set(fx - vx, fy - vy, fz - vz);
                  }
                }
              }
            }
            pos.set(this._capX, this._capY, this._capZ);
          }
        }
      } else {
        // Collisions disabled (DevPanel "Body Collisions Enabled" off): keep lengths + ground only
        for (let c = 0; c < this.chains.length; c++) {
          const chain = this.chains[c];
          if (!chain.initialized) continue;
          const nodeCount = chain.nodes.length;
          for (let k = 1; k < nodeCount; k++) {
            const prevPos = chain.nodes[k - 1].pos;
            const pos = chain.nodes[k].pos;
            const rx = pos.x - prevPos.x;
            const ry = pos.y - prevPos.y;
            const rz = pos.z - prevPos.z;
            const rLenSq = rx * rx + ry * ry + rz * rz;
            let ny = pos.y;
            if (rLenSq > 1e-10) {
              const s = chain.nodes[k].segLen / Math.sqrt(rLenSq);
              ny = prevPos.y + ry * s;
              pos.set(prevPos.x + rx * s, ny, prevPos.z + rz * s);
            }
            if (ny < minGroundY) pos.y = minGroundY;
          }
        }
      }
    }
  }

  /** Scratch output of pushOutCapsules (zero allocation). */
  private _capX = 0;
  private _capY = 0;
  private _capZ = 0;

  /**
   * Analytical capsule push-out (O(1) AABB broadphase + garment mask + per-garment margin).
   * Result written to _capX/_capY/_capZ.
   */
  private pushOutCapsules(
    nx: number, ny: number, nz: number, mask: number, margin: number,
    limits: Uint8Array | null = null, limitsBase = 0,
    boxLimits: Float32Array | null = null, boxBase = 0,
  ): void {
    // WP 5.2 box colliders: rest-limited clamp (never closer to the box than in the bind pose). Applied
    // BEFORE the capsule pass so the body capsules always have the last word (a box push along its
    // gradient has tangential components that could otherwise end inside a thigh capsule).
    const boxes = this.boxes;
    if (boxes.length > 0 && boxLimits !== null && (mask & BOX_MASK_ALL) !== 0) {
      for (let bi = 0; bi < boxes.length; bi++) {
        const b = boxes[bi];
        if ((mask & b.bit) === 0) continue;
        if (nx < b.minX || nx > b.maxX || ny < b.minY || ny > b.maxY || nz < b.minZ || nz > b.maxZ) continue;
        const dx = nx - b.wx;
        const dy = ny - b.wy;
        const dz = nz - b.wz;
        const qx = dx * b.axX + dy * b.axY + dz * b.axZ;
        const qy = dx * b.ayX + dy * b.ayY + dz * b.ayZ;
        const qz = dx * b.azX + dy * b.azY + dz * b.azZ;
        const o1 = (qx < 0 ? -qx : qx) - b.hx;
        const o2 = (qy < 0 ? -qy : qy) - b.hy;
        const o3 = (qz < 0 ? -qz : qz) - b.hz;
        // Signed distance (magnitude of the push) …
        let o: number;
        if (o1 <= 0 && o2 <= 0 && o3 <= 0) {
          o = o1 > o2 ? (o1 > o3 ? o1 : o3) : (o2 > o3 ? o2 : o3);
        } else {
          const cx = qx < -b.hx ? -b.hx : qx > b.hx ? b.hx : qx;
          const cy = qy < -b.hy ? -b.hy : qy > b.hy ? b.hy : qy;
          const cz = qz < -b.hz ? -b.hz : qz > b.hz ? b.hz : qz;
          const ex = qx - cx;
          const ey = qy - cy;
          const ez = qz - cz;
          o = Math.sqrt(ex * ex + ey * ey + ez * ez);
        }
        // … and ONE smooth direction everywhere: the ELLIPSOID gradient (qx/hx^2, ...). Nearest-face
        // pushes (inside) or closest-point pushes (outside) are discontinuous across the surface —
        // nodes resting ON a rest limit flipped direction every substep (70-150 deg/frame tape
        // chatter in flickercheck); the ellipsoid gradient varies continuously with position.
        const gx = qx / (b.hx * b.hx);
        const gy = qy / (b.hy * b.hy);
        const gz = qz / (b.hz * b.hz);
        const gl = Math.sqrt(gx * gx + gy * gy + gz * gz);
        let dirX = 0;
        let dirY = 1;
        let dirZ = 0;
        if (gl > 1e-12) {
          dirX = gx / gl; dirY = gy / gl; dirZ = gz / gl;
        }
        const lim = boxLimits[boxBase + bi];
        if (o < lim) {
          this.boxPushCount++;
          this.boxPushMaxDepth = Math.max(this.boxPushMaxDepth, lim - o);
          // SOFT contact (PBD stiffness < 1): a full push welds the tail nodes onto the box surface,
          // so every torso bob was transmitted 1:1 to the short silk bones (tape walk 72 deg/frame).
          const push = (lim - o) * BOX_PUSH_STIFFNESS;
          const nqx = qx + dirX * push;
          const nqy = qy + dirY * push;
          const nqz = qz + dirZ * push;
          nx = b.wx + nqx * b.axX + nqy * b.ayX + nqz * b.azX;
          ny = b.wy + nqx * b.axY + nqy * b.ayY + nqz * b.azY;
          nz = b.wz + nqx * b.axZ + nqy * b.ayZ + nqz * b.azZ;
        }
      }
    }

    const caps = this.capsules;
    for (let ci = 0; ci < caps.length; ci++) {
      const cap = caps[ci];
      if ((mask & cap.bit) === 0) continue;
      // WP 5.2: pairs authored resting against/inside this collider (see REST_SKIP_MODE) are
      // skipped — pushing them every substep against the length re-projection was the 25-77 deg/frame
      // limit-cycle chatter (scarf, collar, cape) in the TPV flicker report.
      if (limits !== null && limits[limitsBase + ci] !== 0) continue;
      const r = cap.radius + margin;
      if (
        nx < cap.minX - (r - cap.radius) || nx > cap.maxX + (r - cap.radius) ||
        ny < cap.minY - (r - cap.radius) || ny > cap.maxY + (r - cap.radius) ||
        nz < cap.minZ - (r - cap.radius) || nz > cap.maxZ + (r - cap.radius)
      ) continue;

      const pax = nx - cap.pA.x;
      const pay = ny - cap.pA.y;
      const paz = nz - cap.pA.z;
      let t = (pax * cap.abX + pay * cap.abY + paz * cap.abZ) * cap.invAbLenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;

      const cx = cap.pA.x + cap.abX * t;
      const cy = cap.pA.y + cap.abY * t;
      const cz = cap.pA.z + cap.abZ * t;
      const ex = nx - cx;
      const ey = ny - cy;
      const ez = nz - cz;
      const dSq = ex * ex + ey * ey + ez * ez;
      if (dSq < r * r) {
        if (dSq > 1e-8) {
          const push = r / Math.sqrt(dSq);
          nx = cx + ex * push;
          ny = cy + ey * push;
          nz = cz + ez * push;
        } else {
          // Degenerate center hit: push forward out of body
          nx = cx + this.charFwdX * r;
          nz = cz + this.charFwdZ * r;
        }
      }
    }
    this._capX = nx;
    this._capY = ny;
    this._capZ = nz;
  }

  /** Converts simulated world node positions into rest-basis bone local quaternions. */
  private writeBackChains(): void {
    for (let c = 0; c < this.chains.length; c++) {
      const chain = this.chains[c];
      if (!chain.initialized) continue;

      if (chain.parentCacheIdx >= 0) {
        this._parentWQ.copy(this.parentCache[chain.parentCacheIdx].worldQ);
      } else {
        this._parentWQ.identity();
      }

      const segCount = chain.nodes.length - 1;
      for (let k = 0; k < segCount; k++) {
        const bone = chain.bones[k];
        const restLocalQ = chain.restLocalQs[k];
        const nodeA = chain.nodes[k];
        const nodeB = chain.nodes[k + 1];

        this._restWQ.copy(this._parentWQ).multiply(restLocalQ);
        this._invRestWQ.copy(this._restWQ).invert();

        const dx = nodeB.pos.x - nodeA.pos.x;
        const dy = nodeB.pos.y - nodeA.pos.y;
        const dz = nodeB.pos.z - nodeA.pos.z;
        const lenSq = dx * dx + dy * dy + dz * dz;
        if (lenSq > 1e-10) {
          const invL = 1 / Math.sqrt(lenSq);
          this._v0.set(dx * invL, dy * invL, dz * invL).applyQuaternion(this._invRestWQ);
          // World swing relative to the animated rest direction (shared basis for panel blending)
          this._restDirTmp.copy(nodeB.restDirLocal).applyQuaternion(this._restWQ).normalize();
          const wdot = (this._restDirTmp.x * dx + this._restDirTmp.y * dy + this._restDirTmp.z * dz) * invL;
          if (wdot > 0.999999 || wdot < -0.999999) this._swingWQ.identity();
          else this._swingWQ.setFromUnitVectors(this._restDirTmp, this._v1w.set(dx * invL, dy * invL, dz * invL));
          chain.prevSwingWorldQs[k].copy(chain.swingWorldQs[k]);
          chain.swingWorldQs[k].copy(this._swingWQ);
          const dot = this._v0.dot(nodeB.restDirLocal);
          if (dot > 0.999999 || dot < -0.999999) {
            this._swingQ.identity();
          } else {
            this._swingQ.setFromUnitVectors(nodeB.restDirLocal, this._v0);
          }
        } else {
          this._swingQ.identity();
        }

        chain.prevSwingQs[k].copy(chain.swingQs[k]);
        chain.swingQs[k].copy(this._swingQ);

        bone.quaternion.copy(restLocalQ).multiply(this._swingQ);
        this._parentWQ.multiply(bone.quaternion);

        if (k === 0 && chain.primaryIdx >= 0) {
          const p = this.primaries[chain.primaryIdx];
          p.prevRx = p.rx;
          p.prevRz = p.rz;
          const signW = this._swingQ.w < 0 ? -1 : 1;
          p.rx = clamp(2 * Math.asin(clamp(this._swingQ.x * signW, -1, 1)), -1.45, 1.45);
          p.rz = clamp(2 * Math.asin(clamp(this._swingQ.y * signW, -1, 1)), -1.45, 1.45);
        }
      }

      if (!chain.hasVirtualTip && chain.bones.length >= 2) {
        const lastIdx = chain.bones.length - 1;
        const lastBone = chain.bones[lastIdx];
        nlerpIdentity(chain.swingQs[segCount - 1], 0.35, this._q0);
        lastBone.quaternion.copy(chain.restLocalQs[lastIdx]).multiply(this._q0);
      }

      // WP 5.0 hem clearance: the skinned mesh continues past the last node; test that extension
      // against the body capsules (with the per-garment margin) and re-aim the last bone if needed.
      if (this.config.collisionsEnabled && this.capsules.length > 0 && chain.hemExtension > 0 && segCount >= 1) {
        const lastBone = chain.bones[segCount - 1];
        if (lastBone) {
          const lastNode = chain.nodes[segCount];
          const rdl = lastNode.restDirLocal;
          const restLocalQ = chain.restLocalQs[segCount - 1];
          // world quaternion of the last bone = restWQ_last * restLocalQ^-1 * bone.quaternion
          this._q0.copy(this._restWQ).multiply(this._invRestWQ.copy(restLocalQ).invert());
          this._secWQ.copy(this._q0).multiply(lastBone.quaternion);
          const extLen = lastNode.segLen + chain.hemExtension;
          this._v0.copy(rdl).applyQuaternion(this._secWQ).multiplyScalar(extLen);
          const hx = lastNode.pos.x;
          const hy = lastNode.pos.y;
          const hz = lastNode.pos.z;
          const tx = hx + this._v0.x;
          const ty = hy + this._v0.y;
          const tz = hz + this._v0.z;
          this.pushOutCapsules(tx, ty, tz, chain.capsuleMask, chain.collisionMargin * (1 + chain.marginRamp), chain.capLimitHem, 0, chain.boxLimitHem, 0);
          let px = this._capX;
          let py = this._capY;
          const pz = this._capZ;
          if (py < this.currentGroundMinY) py = this.currentGroundMinY;
          const ex = px - tx;
          const ey = py - ty;
          const ez = pz - tz;
          if (ex * ex + ey * ey + ez * ez > 1e-10) {
            this._v1w.set(this._v0.x + ex, this._v0.y + ey, this._v0.z + ez).normalize();
            this._restDirTmp.copy(rdl).applyQuaternion(this._restWQ).normalize();
            this._swingWQ.setFromUnitVectors(this._restDirTmp, this._v1w);
            this._q2.multiplyQuaternions(this._invRestWQ.copy(this._restWQ).invert(), this._swingWQ);
            this._q0.multiplyQuaternions(this._q2, this._restWQ);
            lastBone.quaternion.copy(restLocalQ).multiply(this._q0);
          }
        }
      }

      // WP 5.2b temporal low-pass on the PRIMARY bones of boxed garments (see boxChainSmoothTau).
      const sm = chain.smoothQs;
      const tau = chain.smoothTau;
      if (sm !== null && tau > 0) {
        const a = 1 - Math.exp(-clamp(this.lastSecondaryDt, 0.0005, 1 / 15) / tau);
        for (let k = 0; k < sm.length; k++) {
          const prev = sm[k];
          const q = chain.bones[k].quaternion;
          let px = prev.x, py = prev.y, pz = prev.z, pw = prev.w;
          let dot = px * q.x + py * q.y + pz * q.z + pw * q.w;
          if (dot < 0) { px = -px; py = -py; pz = -pz; pw = -pw; dot = -dot; }
          if (dot > 0.99999) { prev.copy(q); continue; }
          const inv = 1 - a;
          const x = inv * px + a * q.x;
          const y = inv * py + a * q.y;
          const z = inv * pz + a * q.z;
          const w = inv * pw + a * q.w;
          const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
          prev.set(x * l, y * l, z * l, w * l);
          q.copy(prev);
        }
      }
    }
  }

  /** Circularly interpolates all intermediate radial panels & secondary strands across all depths. */
  /**
   * WP 5.2: exponential temporal low-pass (slerp toward target, frame-rate independent) on one
   * interpolated panel bone's local rotation. Panel bones have no simulated nodes of their own; they
   * follow the blended radial swings and are snapped by the capsule pass, so at contact/pose
   * boundaries they jumped 20-45 deg between frames (flickering cloth panels in TPV).
   */
  private lowPassPanelBone(sec: SecondaryChainBinding, d: number, a: number): void {
    const bone = sec.bones[d];
    const prev = sec.smoothQs[d];
    const q = bone.quaternion;
    // WP 5.2 perf: manual nlerp (a <= ~0.85 per frame, error < 0.1 deg) instead of THREE slerp,
    // and snap when the residual is below ~0.5 deg so static frames cost one dot product.
    let px = prev.x;
    let py = prev.y;
    let pz = prev.z;
    let pw = prev.w;
    let dot = px * q.x + py * q.y + pz * q.z + pw * q.w;
    if (dot < 0) {
      px = -px; py = -py; pz = -pz; pw = -pw;
      dot = -dot;
    }
    if (dot > 0.99999) {
      prev.copy(q);
      return;
    }
    const inv = 1 - a;
    const x = inv * px + a * q.x;
    const y = inv * py + a * q.y;
    const z = inv * pz + a * q.z;
    const w = inv * pw + a * q.w;
    const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
    prev.set(x * l, y * l, z * l, w * l);
    bone.quaternion.copy(prev);
  }

  private writeBackSecondaries(): void {
    const lagScale = clamp(this.config.cascadeLagSec / 0.06, 0, 1);
    // WP 5.2 temporal low-pass on interpolated panel bones (frame-rate independent blend factor).
    const tau = this.config.secondaryPanelTau;
    const sDt = clamp(this.lastSecondaryDt, 0.0005, 1 / 15);
    const smoothA = tau > 0 ? 1 - Math.exp(-sDt / tau) : 1;

    for (let i = 0; i < this.secondaryChains.length; i++) {
      const sec = this.secondaryChains[i];
      const cA = this.chains[sec.chainA];
      const cB = this.chains[sec.chainB];
      if (!cA.initialized || !cB.initialized) continue;

      const lagBlend = lagScale * sec.lagFactor;
      const maxSegA = cA.swingWorldQs.length - 1;
      const maxSegB = cB.swingWorldQs.length - 1;
      // Only the panel ROOT shares the radial chains' parent bone; deeper panel bones are chained
      // under the previous panel bone (see _panelParentWQ below).
      if (cA.parentCacheIdx >= 0) this._parentWQ.copy(this.parentCache[cA.parentCacheIdx].worldQ);
      else this._parentWQ.identity();
      this._panelParentWQ.copy(this._parentWQ);
      // Panel root world head (matrixWorld refreshed from this frame's ancestor locals)
      sec.bones[0].getWorldPosition(this._v1w);
      let hx = this._v1w.x;
      let hy = this._v1w.y;
      let hz = this._v1w.z;
      const panelCollide = this.config.collisionsEnabled && this.capsules.length > 0;
      const minGroundY = this.currentGroundMinY;

      for (let d = 0; d < sec.bones.length; d++) {
        const idxA = d < maxSegA ? d : maxSegA;
        const idxB = d < maxSegB ? d : maxSegB;

        // Blend swings in the shared WORLD basis (local swingQs have per-chain rest frames)
        if (lagBlend > 0.001) {
          nlerpQuat(cA.swingWorldQs[idxA], cA.prevSwingWorldQs[idxA], lagBlend, this._slerpA);
          nlerpQuat(cB.swingWorldQs[idxB], cB.prevSwingWorldQs[idxB], lagBlend, this._slerpB);
        } else {
          this._slerpA.copy(cA.swingWorldQs[idxA]);
          this._slerpB.copy(cB.swingWorldQs[idxB]);
        }

        if (sec.blendB <= 0.0001 || sec.chainA === sec.chainB) {
          this._swingQ.copy(this._slerpA);
        } else if (sec.blendB >= 0.9999) {
          this._swingQ.copy(this._slerpB);
        } else {
          nlerpQuat(this._slerpA, this._slerpB, sec.blendB, this._swingQ);
        }

        if (d > maxSegA && d > maxSegB) {
          // Virtual continuation beyond both chains: shorten the local swing as before
          nlerpIdentity(this._swingQ, 0.35, this._q0);
          sec.bones[d].quaternion.copy(sec.restLocalQs[d]).multiply(this._q0);
          if (panelCollide) {
            // virtual continuation: no collision, just advance the head for following depths
            const ni = Math.min(d + 1, cA.nodes.length - 1);
            this._secWQ.copy(this._panelParentWQ).multiply(sec.bones[d].quaternion);
            this._v0.copy(cA.nodes[ni].restDirLocal).applyQuaternion(this._secWQ).multiplyScalar(sec.segLens[d]);
            hx += this._v0.x; hy += this._v0.y; hz += this._v0.z;
          }
        } else {
          // swingLocal = restWQ^-1 * swingWorld * restWQ  (same rotation, panel bone's rest basis).
          // Panel bones 1..n are chained under the previous PANEL bone, not the radial chain's
          // parent: their rest basis must use the previous panel bone's world rotation, otherwise
          // the blended swing is applied in the wrong frame and the tip/head drift from the mesh.
          this._secRestWQ.copy(this._panelParentWQ).multiply(sec.restLocalQs[d]);
          this._secInvRestWQ.copy(this._secRestWQ).invert();
          this._q0.multiplyQuaternions(this._secInvRestWQ, this._swingQ);
          this._q2.multiplyQuaternions(this._q0, this._secRestWQ);
          sec.bones[d].quaternion.copy(sec.restLocalQs[d]).multiply(this._q2);
          const child = d + 1 < sec.bones.length ? sec.bones[d + 1] : null;

          // WP 5.0 panel-tip capsule pass: interpolated panels have no simulated nodes of their
          // own, so their tips could hang inside thighs/torso between the collided radial chains.
          if (panelCollide) {
            const ni = Math.min(d + 1, cA.nodes.length - 1);
            const rdl = cA.nodes[ni].restDirLocal;
            const segLen = sec.segLens[d];
            // Advance to the real next-bone head (panel bones are local metres; primary segLens are
            // game units), so the capsule test hits the actual panel geometry.
            const advDir = child ? child.position : rdl;
            const advScale = child ? this.rootScale : segLen;
            const pMargin = sec.collisionMargin * (1 + sec.marginRamp * ni / Math.max(1, cA.nodes.length - 1));
            this._secWQ.copy(this._panelParentWQ).multiply(sec.bones[d].quaternion);
            this._v0.copy(advDir).applyQuaternion(this._secWQ).multiplyScalar(advScale);
            const tx = hx + this._v0.x;
            const ty = hy + this._v0.y;
            const tz = hz + this._v0.z;
            // Mesh hem extends beyond only the terminal panel segment; upper depths test their tips once.
            let exH = 0;
            let eyH = 0;
            let ezH = 0;
            if (d === sec.bones.length - 1 && sec.hemExtension > 0) {
              const heS = 1 + sec.hemExtension / (segLen || 1);
              const hx2 = hx + this._v0.x * heS;
              const hy2 = hy + this._v0.y * heS;
              const hz2 = hz + this._v0.z * heS;
              const limB = sec.capLimitsA ? ni * this.capsules.length : 0;
              this.pushOutCapsules(hx2, hy2, hz2, sec.capsuleMask, pMargin, sec.capLimitsA, limB);
              let px = this._capX;
              let py = this._capY;
              const pz = this._capZ;
              if (py < minGroundY) py = minGroundY;
              exH = px - hx2;
              eyH = py - hy2;
              ezH = pz - hz2;
            }
            // WP 5.2 box colliders act on the PRIMARY chains only: an interpolated panel tip is 0.2-0.4 u
            // from its head, so a 0.1 u box nudge re-aims the panel 20-70 deg/frame (flickercheck).
            // Panels interpolate between box-protected primaries.
            this.pushOutCapsules(tx, ty, tz, sec.capsuleMask, sec.collisionMargin, sec.capLimitsA, sec.capLimitsA ? ni * this.capsules.length : 0);
            if (this._capY < minGroundY) this._capY = minGroundY;
            const ex = exH + this._capX - tx;
            const ey = eyH + this._capY - ty;
            const ez = ezH + this._capZ - tz;
            if (ex * ex + ey * ey + ez * ez > 1e-10) {
              this._v1w.set(this._v0.x + ex, this._v0.y + ey, this._v0.z + ez).normalize();
              // qWorld aims the animated rest direction at the pushed tip, length preserved
              this._restDirTmp.copy(advDir).applyQuaternion(this._secRestWQ).normalize();
              this._swingWQ.setFromUnitVectors(this._restDirTmp, this._v1w);
              this._q0.multiplyQuaternions(this._secInvRestWQ, this._swingWQ);
              this._q2.multiplyQuaternions(this._q0, this._secRestWQ);
              sec.bones[d].quaternion.copy(sec.restLocalQs[d]).multiply(this._q2);
              this._secWQ.copy(this._secRestWQ).multiply(this._q2);
              this._v0.copy(advDir).applyQuaternion(this._secWQ).multiplyScalar(advScale);
            }
            hx += this._v0.x;
            hy += this._v0.y;
            hz += this._v0.z;
          }
        }
        // Low-pass BEFORE the head for the next depth is derived, so the chained panels stay
        // consistent with the smoothed root of each bone.
        if (smoothA < 0.999) this.lowPassPanelBone(sec, d, smoothA);
        // This bone's world rotation is the rest parent of the next interpolated panel bone.
        this._panelParentWQ.multiply(sec.bones[d].quaternion);
      }

      const pIdx = this.nameToPrimaryIdx.get(sec.bones[0].name);


      if (pIdx !== undefined && this.primaries[pIdx].chainIdx === -1) {
        const p = this.primaries[pIdx];
        const aP = cA.primaryIdx >= 0 ? this.primaries[cA.primaryIdx] : null;
        const bP = cB.primaryIdx >= 0 ? this.primaries[cB.primaryIdx] : null;
        if (aP && bP) {
          p.prevRx = p.rx;
          p.prevRz = p.rz;
          p.rx = aP.rx * (1 - sec.blendB) + bP.rx * sec.blendB;
          p.rz = aP.rz * (1 - sec.blendB) + bP.rz * sec.blendB;
        }
      }
    }
  }
}
