import {
  CS2,
  ELEVATION_PLATFORMS,
  FLICK_VISIBLE_MS,
  MID_DOORS,
  PEEK_CORNERS,
  PEEK_HOLD_POS,
  REACTION_VISIBLE_MS,
  REACTION_ZONE,
  type GameSettings,
  type PeekStyle,
  type TargetGroupSettings,
  type TargetMode,
} from '../config';
import { BATTLE_TARGETS } from '../world/battlemap';

const RAW_SPOTS: Record<TargetMode, ReadonlyArray<readonly [number, number]>> = {
  fixed: [
    [-420, -150], [420, -220], [160, -700], [-260, -850],
    [320, -1200], [260, -900], [-300, -2000], [500, -2400],
    [-420, -2800], [-500, -1400], [600, -2600], [-1060, -1500],
  ],
  moving: [
    [-300, -100], [300, -100], [-700, -200], [700, -200],
    [900, -600], [-340, -1450], [-700, -900], [350, -1550],
    [-300, -1300], [300, -1300], [-420, -1700], [390, -1700],
  ],
  jumping: [
    [-200, 300], [200, 300], [-450, 220], [450, 220],
    [-150, 120], [150, 120], [-700, 140], [700, 140],
    [-350, 180], [350, 180], [-600, 400], [600, 400],
  ],
  // reaction generates random coordinates inside REACTION_ZONE directly
  reaction: [[0, -450]],
  // Repositioned clear of all Main Range crates from origin (0, 64, 0)
  flick: [
    [-600, -300], [600, -300], [-860, -260], [900, -600],
    [240, -900], [-300, -900], [340, -1450], [-360, -1450],
    [500, -2000], [-500, -2000], [290, -1200], [-900, -1200],
  ],
  // Repositioned clear of all Main Range crates from origin (0, 64, 0)
  track: [
    [-300, -500], [300, -500], [-350, -1380], [340, -1380],
    [-420, -1700], [400, -1700], [-600, -1900], [600, -1900],
  ],
  // Indexed into PEEK_CORNERS
  peek: PEEK_CORNERS.map((c) => [c.edgeX, c.targetZ] as const),
  // Single lane behind West Wing Mid Doors
  gap: [[MID_DOORS.centerX, MID_DOORS.targetZ]],
  // Elevated West Wing catwalk & sniper ledge spots
  elevation: [
    [-2180, -240],
    [-2260, -400],
    [-2160, -700],
    [-2220, -960],
    [-2180, -1180],
    [-1340, -360],
  ],
  battle: BATTLE_TARGETS.map((t) => [t.x, t.z] as const),
};

const ELEVATION_HEIGHTS = [80, 80, 128, 128, 128, 96] as const;

const intersectsReactionZone = (x: number, z: number): boolean =>
  x + 16 > REACTION_ZONE.minX && x - 16 < REACTION_ZONE.maxX && z + 16 > REACTION_ZONE.minZ && z - 16 < REACTION_ZONE.maxZ;

export const blocksReactionView = (x: number, z: number): boolean => {
  if (z >= 0 || z < REACTION_ZONE.minZ - 16) return false;
  const referenceDepth = z < REACTION_ZONE.maxZ ? REACTION_ZONE.minZ : REACTION_ZONE.maxZ;
  const corridorHalf = (REACTION_ZONE.maxX + 20) * (z / referenceDepth);
  return Math.abs(x) - 16 < corridorHalf;
};

const keepClearOfReactionZone = (x: number, z: number, fallbackSign: number): number => {
  if (!blocksReactionView(x, z)) return x;
  const referenceDepth = z < REACTION_ZONE.maxZ ? REACTION_ZONE.minZ : REACTION_ZONE.maxZ;
  const corridorHalf = (REACTION_ZONE.maxX + 20) * (z / referenceDepth);
  const sign = fallbackSign || (x >= 0 ? 1 : -1);
  return sign * (corridorHalf + 17);
};

const SPOTS: Record<TargetMode, ReadonlyArray<readonly [number, number]>> = {
  fixed: RAW_SPOTS.fixed.filter(([x, z]) => !intersectsReactionZone(x, z) && !blocksReactionView(x, z)),
  moving: RAW_SPOTS.moving.filter(([x, z]) => !intersectsReactionZone(x, z) && !blocksReactionView(x, z)),
  jumping: RAW_SPOTS.jumping.filter(([x, z]) => !intersectsReactionZone(x, z) && !blocksReactionView(x, z)),
  reaction: RAW_SPOTS.reaction,
  flick: RAW_SPOTS.flick,
  track: RAW_SPOTS.track,
  peek: RAW_SPOTS.peek,
  gap: RAW_SPOTS.gap,
  elevation: RAW_SPOTS.elevation,
  battle: RAW_SPOTS.battle,
};

const hash = (value: number): number => {
  const raw = Math.sin(value * 12.9898 + 78.233) * 43758.5453;
  return raw - Math.floor(raw);
};

const clampX = (x: number): number => Math.max(-1150, Math.min(1150, x));

const triangleWave = (time: number, speed: number, range: number): number => {
  const halfRange = range / 2;
  if (speed <= 0 || halfRange <= 0) return 0;
  const cycle = 4 * halfRange;
  const phase = (time * speed) % cycle;
  if (phase < halfRange) return phase;
  if (phase < 3 * halfRange) return 2 * halfRange - phase;
  return phase - cycle;
};

export interface TargetPose {
  x: number;
  y: number;
  z: number;
  visible: boolean;
  /** True when the target can be seen/shot by the player (used for reaction timing on reaction/flick/peek/gap) */
  exposed: boolean;
}

const PEEK_ARCHETYPES: readonly Exclude<PeekStyle, 'mixed'>[] = ['wide', 'jiggle', 'crouch'];
const TARGET_ARM_HALF = 22;

export const getPeekRayCornerX = (cornerIndex: number): number => {
  const corner = PEEK_CORNERS[cornerIndex % PEEK_CORNERS.length];
  const frontZ = corner.wallZ + corner.wallDepth / 2;
  return (
    PEEK_HOLD_POS.x +
    (corner.edgeX - PEEK_HOLD_POS.x) *
      ((PEEK_HOLD_POS.z - corner.targetZ) / (PEEK_HOLD_POS.z - frontZ))
  );
};

export const spotCount = (mode: TargetMode): number => SPOTS[mode].length;

export const targetPose = (
  mode: TargetMode,
  index: number,
  time: number,
  group: TargetGroupSettings,
  spotIndex?: number,
  peekStyle: PeekStyle = 'mixed',
): TargetPose => {
  const spots = SPOTS[mode];
  if (mode === 'reaction' || mode === 'flick') {
    const visibleMs = mode === 'reaction' ? REACTION_VISIBLE_MS : FLICK_VISIBLE_MS;
    const cycleLength = mode === 'reaction' ? 3000 : 2500;
    const offset = index * 733;
    const cycleIndex = Math.floor((time + offset) / cycleLength);
    const phase = (time + offset) % cycleLength;
    const appearAt = 400 + hash(cycleIndex * 31 + index * 17) * 600;
    const visible = phase >= appearAt && phase < appearAt + visibleMs;
    if (mode === 'reaction') {
      const x = REACTION_ZONE.minX + hash(cycleIndex * 17 + index * 7 + 3) * (REACTION_ZONE.maxX - REACTION_ZONE.minX);
      const z = REACTION_ZONE.minZ + hash(cycleIndex * 23 + index * 11 + 5) * (REACTION_ZONE.maxZ - REACTION_ZONE.minZ);
      return { x, y: 0, z, visible, exposed: visible };
    }
    const spot = spots[Math.floor(hash(cycleIndex * 7 + index * 13) * spots.length) % spots.length];
    return { x: spot[0], y: 0, z: spot[1], visible, exposed: visible };
  }

  if (mode === 'peek') {
    const cycleLength = 2600;
    const offset = index * 1150;
    const cycleIndex = Math.floor((time + offset) / cycleLength);
    const t = ((time + offset) % cycleLength) / 1000;
    const cornerIndex = ((spotIndex ?? index) + cycleIndex) % PEEK_CORNERS.length;
    const corner = PEEK_CORNERS[cornerIndex];
    const rayCornerX = getPeekRayCornerX(cornerIndex);
    // Leading arm edge touches sightline ray at emergeX; tucked 8u behind at hiddenX
    const emergeX = rayCornerX - corner.dir * TARGET_ARM_HALF;
    const hiddenX = rayCornerX - corner.dir * (TARGET_ARM_HALF + 8);

    const archetype: Exclude<PeekStyle, 'mixed'> =
      peekStyle === 'mixed'
        ? PEEK_ARCHETYPES[Math.floor(hash(cycleIndex * 19 + index * 7 + 3) * PEEK_ARCHETYPES.length)]
        : peekStyle;

    // Relative speed multiplier derived from user slider (baseline 100 -> 1.0x)
    const speedScale = Math.max(0.55, Math.min(1.6, group.speed > 0 ? group.speed / 100 : 1));
    const holdDelay = 0.45 + hash(cycleIndex * 31 + index * 17) * 0.75;
    let exposureDist: number;
    let outSpeed: number;
    let pauseDur: number;
    let backSpeed: number;
    let crouchOffset = 0;

    if (archetype === 'wide') {
      exposureDist = 54;
      outSpeed = 225 * speedScale;
      pauseDur = 0.52;
      backSpeed = 225 * speedScale;
    } else if (archetype === 'jiggle') {
      exposureDist = 24;
      outSpeed = 245 * speedScale;
      pauseDur = 0.1;
      backSpeed = 260 * speedScale;
    } else {
      exposureDist = 44;
      outSpeed = 175 * speedScale;
      pauseDur = 0.55;
      backSpeed = 185 * speedScale;
      crouchOffset = -(CS2.eyeHeight - CS2.crouchEyeHeight);
    }

    const totalTravel = 8 + exposureDist;
    const outDur = totalTravel / outSpeed;
    const backDur = totalTravel / backSpeed;
    let travel = 0;
    if (t >= holdDelay) {
      const p = t - holdDelay;
      if (p < outDur) travel = p * outSpeed;
      else if (p < outDur + pauseDur) travel = totalTravel;
      else if (p < outDur + pauseDur + backDur) travel = totalTravel - (p - outDur - pauseDur) * backSpeed;
    }

    const x = hiddenX + corner.dir * travel;
    const exposed = corner.dir * (x - emergeX) > 2;
    const y = exposed || travel > 4 ? crouchOffset : 0;
    return { x, y, z: corner.targetZ, visible: true, exposed };
  }

  if (mode === 'gap') {
    const cycleLength = 2400;
    const offset = index * 900;
    const cycleIndex = Math.floor((time + offset) / cycleLength);
    const t = ((time + offset) % cycleLength) / 1000;
    const holdDelay = 0.5 + hash(cycleIndex * 41 + index * 11) * 0.85;
    const dir = hash(cycleIndex * 13 + index * 5 + 1) < 0.5 ? 1 : -1;
    const speedScale = Math.max(0.55, Math.min(1.6, group.speed > 0 ? group.speed / 100 : 1));
    const crossSpeed = 235 * speedScale;
    const startOffset = 95;
    const startX = MID_DOORS.centerX - dir * startOffset;
    const endX = MID_DOORS.centerX + dir * startOffset;
    const crossDur = (startOffset * 2) / crossSpeed;

    let x = startX;
    let y = 0;
    if (t >= holdDelay) {
      const p = t - holdDelay;
      if (p < crossDur) {
        x = startX + dir * p * crossSpeed;
        // ~25% of gap crosses include a realistic jump-cross
        const shouldJump = hash(cycleIndex * 53 + index * 29) < 0.25;
        if (shouldJump) {
          const jt = Math.max(0, p - crossDur * 0.22);
          const airTime = (2 * CS2.jumpVelocity) / CS2.gravity;
          if (jt < airTime) y = CS2.jumpVelocity * jt - 0.5 * CS2.gravity * jt * jt;
        }
      } else {
        x = endX;
      }
    }

    const doorFrontZ = MID_DOORS.wallZ + MID_DOORS.wallDepth / 2;
    const halfVisibleGap =
      (MID_DOORS.gapWidth / 2) *
      ((MID_DOORS.holdZ - MID_DOORS.targetZ) / (MID_DOORS.holdZ - doorFrontZ));
    const exposed = Math.abs(x - MID_DOORS.centerX) < halfVisibleGap + TARGET_ARM_HALF - 2;
    return { x, y, z: MID_DOORS.targetZ, visible: true, exposed };
  }

  const slot = (spotIndex ?? index) % spots.length;
  const [baseX, baseZ] = spots[slot];
  if (mode === 'battle') {
    const spec = BATTLE_TARGETS[index % BATTLE_TARGETS.length];
    const t = time / 1000 + index * 0.43;
    if (spec.archetype === 'sniper') {
      const dx = spec.range > 0 ? triangleWave(t, spec.speed, spec.range) : 0;
      return { x: spec.x + dx, y: spec.y, z: spec.z, visible: true, exposed: true };
    }
    if (spec.archetype === 'peek') {
      const cycle = t % 2.4;
      const out = cycle < 0.35 ? cycle / 0.35 : cycle < 0.95 ? 1 : cycle < 1.3 ? 1 - (cycle - 0.95) / 0.35 : 0;
      return { x: spec.x + spec.dir * out * spec.range, y: spec.y, z: spec.z, visible: true, exposed: out > 0.25 };
    }
    if (spec.archetype === 'jump') {
      const dx = triangleWave(t, spec.speed, spec.range);
      const jumpPeriod = 1.25;
      const airTime = (2 * CS2.jumpVelocity) / CS2.gravity;
      const phase = t % jumpPeriod;
      const dy = phase < airTime ? CS2.jumpVelocity * phase - 0.5 * CS2.gravity * phase * phase : 0;
      return { x: spec.x + dx, y: spec.y + dy, z: spec.z, visible: true, exposed: true };
    }
    // strafe & runner
    const dx = triangleWave(t, spec.speed, spec.range) * spec.dir;
    return { x: spec.x + dx, y: spec.y, z: spec.z, visible: true, exposed: true };
  }

  if (mode === 'fixed') return { x: baseX, y: 0, z: baseZ, visible: true, exposed: true };

  const localTime = time / 1000 + index * 0.27;
  if (mode === 'elevation') {
    const platY = ELEVATION_HEIGHTS[slot] ?? 80;
    const plat = ELEVATION_PLATFORMS.find(
      (p) => baseX >= p.minX && baseX <= p.maxX && baseZ >= p.minZ && baseZ <= p.maxZ,
    );
    const maxOffset = plat ? Math.min(group.range / 2, baseX - plat.minX - 28, plat.maxX - baseX - 28) : 0;
    const safeRange = Math.max(0, maxOffset * 2);
    const x = baseX + triangleWave(localTime, Math.min(110, group.speed || 80), safeRange);
    return { x, y: platY, z: baseZ, visible: true, exposed: true };
  }

  if (mode === 'track') {
    const maxClearRadius = baseZ > REACTION_ZONE.minZ - 20 && baseZ < REACTION_ZONE.maxZ + 60
      ? Math.max(24, Math.abs(baseX) - REACTION_ZONE.maxX - 26)
      : Infinity;
    const radiusX = Math.min(maxClearRadius, Math.max(24, group.range / 2));
    const radiusZ = Math.max(14, group.range / 4);
    const angularSpeed = Math.max(0.2, group.speed) / radiusX;
    const angle = localTime * angularSpeed + index * 1.9;
    return {
      x: clampX(baseX + Math.cos(angle) * radiusX),
      y: 0,
      z: baseZ + Math.sin(angle) * radiusZ,
      visible: true,
      exposed: true,
    };
  }

  const rawX = baseX + triangleWave(localTime, group.speed, group.range);
  const x = clampX(keepClearOfReactionZone(rawX, baseZ, Math.sign(baseX) || 1));
  if (mode === 'moving') return { x, y: 0, z: baseZ, visible: true, exposed: true };

  const jumpPeriod = 1.18;
  const airTime = (2 * CS2.jumpVelocity) / CS2.gravity;
  const phase = localTime % jumpPeriod;
  const y = phase < airTime ? CS2.jumpVelocity * phase - 0.5 * CS2.gravity * phase * phase : 0;
  return { x, y, z: baseZ, visible: true, exposed: true };
};

export const globalMovement = (settings: GameSettings, mode: TargetMode): TargetGroupSettings => ({
  ...settings.groups[mode],
  speed: settings.moveSpeed,
  range: settings.moveRange,
});
