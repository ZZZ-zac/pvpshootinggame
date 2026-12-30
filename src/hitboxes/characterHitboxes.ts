import * as THREE from 'three';
import {
  ASTERIA_SCALE,
  CHARACTER_HITBOX_SPEC,
  queryHitbox,
  resolveDynamicHitbox,
  type HitboxZone,
  type ResolvedHitbox,
} from './characterHitboxSpec';

// ---------------------------------------------------------------------------
// Phase N2 — Batched Dynamic Character Hitboxes + Server Validation
// ---------------------------------------------------------------------------

export interface DynamicCharacterCandidate {
  id: string;
  root: THREE.Object3D;
  boneMap: ReadonlyMap<string, THREE.Bone>;
  alive: boolean;
  /** True when team outline is drawn for this character (forces hitbox refresh). */
  showOutline?: boolean;
}

export interface CharacterHitResult {
  characterId: string;
  zone: HitboxZone;
  distance: number;
  point: THREE.Vector3;
}

export interface HitboxValidationResult {
  accepted: boolean;
  reason?: 'DEAD' | 'OUT_OF_RANGE' | 'NO_LOS' | 'MISSED';
  zone?: HitboxZone;
  distance?: number;
}

/**
 * Single-pass batched hitbox cache for PvP characters.
 *
 * Update order (critical — hitboxes match VISIBLE pose):
 *   mixer.update(delta)
 *     -> proceduralLayer.apply()
 *     -> springBones.update()
 *     -> footIK.update()
 *     -> supportHandIK.update()
 *     -> applyUpperBodyAdditive()   // may no-op when weapon ctx is empty
 *     -> scene.updateMatrixWorld()  // finalize bone world matrices
 *     -> hitboxManager.updateBatch()
 *     -> physics / raycast queries
 *     -> render
 */
export class CharacterHitboxManager {
  private readonly cache = new Map<string, ResolvedHitbox[]>();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

  /**
   * Batches hitbox bone reads once per frame for candidates within hitRangeUnits
   * (or forced by active query / team outline). Ignores visual-only weapon sway/recoil.
   */
  updateBatch(
    candidates: readonly DynamicCharacterCandidate[],
    attackerPositions: readonly THREE.Vector3[],
    hitRangeUnits = 6000,
    forceQueryIds?: ReadonlySet<string>,
  ): number {
    const rangeSq = hitRangeUnits * hitRangeUnits;
    let updatedCount = 0;

    for (let c = 0; c < candidates.length; c++) {
      const cand = candidates[c];
      if (!cand.alive) continue;

      let needed = Boolean(cand.showOutline) || Boolean(forceQueryIds?.has(cand.id));
      if (!needed) {
        cand.root.getWorldPosition(this.tmpPos);
        for (let a = 0; a < attackerPositions.length; a++) {
          if (this.tmpPos.distanceToSquared(attackerPositions[a]) <= rangeSq) {
            needed = true;
            break;
          }
        }
      }
      if (!needed) continue;

      let zones = this.cache.get(cand.id);
      if (!zones) {
        zones = CHARACTER_HITBOX_SPEC.map(() => ({
          center: new THREE.Vector3(),
          radius: 0,
          start: new THREE.Vector3(),
          end: new THREE.Vector3(),
        }));
        this.cache.set(cand.id, zones);
      }

      for (let z = 0; z < CHARACTER_HITBOX_SPEC.length; z++) {
        resolveDynamicHitbox(CHARACTER_HITBOX_SPEC[z], cand.boneMap, zones[z]);
      }
      updatedCount++;
    }

    return updatedCount;
  }

  /** Queries dynamic hitboxes for the nearest hit across all candidates. */
  queryCharacters(
    candidates: readonly DynamicCharacterCandidate[],
    rayOrigin: THREE.Vector3,
    rayDir: THREE.Vector3,
    maxDist: number,
  ): CharacterHitResult | null {
    this.tmpDir.copy(rayDir).normalize();
    let best: CharacterHitResult | null = null;
    let bestDist = maxDist;

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      if (!cand.alive) continue;
      const hit = queryHitbox(rayOrigin, this.tmpDir, bestDist, (zone, out) => {
        resolveDynamicHitbox(zone, cand.boneMap, out);
      });
      if (hit && hit.distance < bestDist) {
        bestDist = hit.distance;
        best = {
          characterId: cand.id,
          zone: hit.zone,
          distance: hit.distance,
          point: rayOrigin.clone().addScaledVector(this.tmpDir, hit.distance),
        };
      }
    }
    return best;
  }

  /** Returns cached hitbox zones for team-outline rendering (N4). */
  getCachedZones(characterId: string): readonly ResolvedHitbox[] | undefined {
    return this.cache.get(characterId);
  }

  /**
   * Server-authoritative validation hook (N2.4):
   * Verifies target alive, hit within range, dynamic hitbox hit, and clear LOS.
   */
  validateServerHit(
    target: DynamicCharacterCandidate,
    rayOrigin: THREE.Vector3,
    rayDir: THREE.Vector3,
    maxDist: number,
    coverMeshes: readonly THREE.Object3D[],
  ): HitboxValidationResult {
    if (!target.alive) return { accepted: false, reason: 'DEAD' };
    const hit = queryHitbox(rayOrigin, rayDir, maxDist, (zone, out) => {
      resolveDynamicHitbox(zone, target.boneMap, out);
    });
    if (!hit) return { accepted: false, reason: 'MISSED' };
    if (hit.distance > maxDist) return { accepted: false, reason: 'OUT_OF_RANGE' };

    if (coverMeshes.length > 0) {
      this.tmpDir.copy(rayDir).normalize();
      const raycaster = new THREE.Raycaster(rayOrigin, this.tmpDir, 0.1, hit.distance);
      const blockers = raycaster.intersectObjects(coverMeshes as THREE.Object3D[], false);
      if (blockers.length > 0 && blockers[0].distance < hit.distance - 0.5) {
        return { accepted: false, reason: 'NO_LOS' };
      }
    }

    return { accepted: true, zone: hit.zone, distance: hit.distance };
  }

  remove(characterId: string): void {
    this.cache.delete(characterId);
  }
}

// ---------------------------------------------------------------------------
// Phase N4 — Visibility Rules, Frustum Culling & Remote LOD Tiers
// ---------------------------------------------------------------------------

/** Bones hidden ONLY on the local player's own FP view (never remote players). */
export const FP_HIDDEN_BONES: ReadonlySet<string> = new Set([
  'head',
  'neck_01',
  'spine_02',
  'clavicle_l',
  'clavicle_r',
  'upperarm_l',
  'upperarm_r',
]);

/**
 * Applies FP visibility to the local character only.
 * Scales hidden upper-body bones to near-zero while preserving world existence.
 */
export function applyLocalFPVisibility(
  boneMap: ReadonlyMap<string, THREE.Bone>,
  isFirstPerson: boolean,
): void {
  const s = isFirstPerson ? 0.0001 : 1;
  FP_HIDDEN_BONES.forEach((name) => {
    const bone = boneMap.get(name);
    if (bone) bone.scale.setScalar(s);
  });
}

/** Remote characters ALWAYS render the full model (never hidden by FP rules). */
export function applyRemoteFullVisibility(boneMap: ReadonlyMap<string, THREE.Bone>): void {
  FP_HIDDEN_BONES.forEach((name) => {
    const bone = boneMap.get(name);
    if (bone && bone.scale.x < 0.999) bone.scale.setScalar(1);
  });
}

/** Root-level frustum cull using a conservative standing bounding sphere (no partial culling). */
const _cullSphere = new THREE.Sphere();
export function isRemoteInFrustum(
  root: THREE.Object3D,
  frustum: THREE.Frustum,
  radiusUnits = 42,
): boolean {
  root.getWorldPosition(_cullSphere.center);
  _cullSphere.center.y += 35.6; // half of 71.2u Asteria height
  _cullSphere.radius = radiusUnits;
  return frustum.intersectsSphere(_cullSphere);
}

export interface RemoteLodTier {
  id: 'LOD0' | 'LOD1' | 'LOD2' | 'LOD3';
  maxDistanceMeters: number;
  proceduralEveryNFrames: number;
  springsEveryNFrames: number;
  mixerEveryNFrames: number;
  hitboxEveryNFrames: number; // 0 = on demand only
  enableIK: boolean;
  singleBlendClip: boolean;
}

export const REMOTE_LOD_TIERS: readonly RemoteLodTier[] = [
  { id: 'LOD0', maxDistanceMeters: 15, proceduralEveryNFrames: 1, springsEveryNFrames: 1, mixerEveryNFrames: 1, hitboxEveryNFrames: 1, enableIK: true, singleBlendClip: false },
  { id: 'LOD1', maxDistanceMeters: 40, proceduralEveryNFrames: 2, springsEveryNFrames: 2, mixerEveryNFrames: 1, hitboxEveryNFrames: 1, enableIK: true, singleBlendClip: false },
  { id: 'LOD2', maxDistanceMeters: 80, proceduralEveryNFrames: 4, springsEveryNFrames: 4, mixerEveryNFrames: 2, hitboxEveryNFrames: 2, enableIK: false, singleBlendClip: false },
  { id: 'LOD3', maxDistanceMeters: Infinity, proceduralEveryNFrames: 0, springsEveryNFrames: 0, mixerEveryNFrames: 4, hitboxEveryNFrames: 0, enableIK: false, singleBlendClip: true },
] as const;

export function getRemoteLodTier(distanceUnits: number): RemoteLodTier {
  const distanceMeters = distanceUnits / ASTERIA_SCALE;
  for (let i = 0; i < REMOTE_LOD_TIERS.length; i++) {
    if (distanceMeters < REMOTE_LOD_TIERS[i].maxDistanceMeters) return REMOTE_LOD_TIERS[i];
  }
  return REMOTE_LOD_TIERS[REMOTE_LOD_TIERS.length - 1];
}
