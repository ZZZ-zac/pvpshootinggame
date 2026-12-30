import * as THREE from 'three';
import type { HitboxName, TargetMode } from '../config';

export interface TargetHitbox {
  mesh: THREE.Mesh;
  part: HitboxName;
}

export interface TargetAnimRig {
  torso: THREE.Group;
  armLeft: THREE.Group;
  armRight: THREE.Group;
  legLeft: THREE.Group;
  legRight: THREE.Group;
}

export interface TargetModel {
  group: THREE.Group;
  /** Visible simplified proxy meshes (5 meshes, 128 tris total, 0 bones, 0 SkinnedMesh). */
  proxyMeshes: THREE.Mesh[];
  baseMaterial: THREE.MeshStandardMaterial;
  hitboxes: TargetHitbox[];
  anim: TargetAnimRig;
}

// Shared simplified geometries (128 triangles per target total):
// - Head sphere:  SphereGeometry(4.4, 8, 6)  ->  80 tris  (radius 0.11m * 40 = 4.4u, center y=63.4u)
// - Torso box:    BoxGeometry(16, 22, 10)    ->  12 tris  (chest/stomach silhouette, center y=50u)
// - Lower box:    BoxGeometry(14, 39, 10)    ->  12 tris  (legs down to y=0, total top y=67.8u / 71.2u w/ margin)
// - Arm boxes x2: BoxGeometry(5, 22, 5)      ->  24 tris  (shoulder to hand, 12 tris each)
const HEAD_GEO = new THREE.SphereGeometry(4.4, 8, 6);
const TORSO_GEO = new THREE.BoxGeometry(16, 22, 10);
const LOWER_GEO = new THREE.BoxGeometry(14, 39, 10);
const ARM_GEO = new THREE.BoxGeometry(5, 22, 5);

const BASE_MAT_BY_MODE: Partial<Record<TargetMode, THREE.MeshStandardMaterial>> = {
  reaction: new THREE.MeshStandardMaterial({ color: 0xf0a34b, emissive: 0x3a1c06, emissiveIntensity: 0.25, roughness: 0.55 }),
  flick: new THREE.MeshStandardMaterial({ color: 0x6dd97c, emissive: 0x103018, emissiveIntensity: 0.25, roughness: 0.55 }),
  peek: new THREE.MeshStandardMaterial({ color: 0xe66f51, emissive: 0x2d0e06, emissiveIntensity: 0.2, roughness: 0.55 }),
  gap: new THREE.MeshStandardMaterial({ color: 0xe9c46a, emissive: 0x2b2008, emissiveIntensity: 0.2, roughness: 0.55 }),
};

const DEFAULT_TEAM_MAT = new THREE.MeshStandardMaterial({
  color: 0x4ea1ff,
  emissive: 0x0b223d,
  emissiveIntensity: 0.2,
  roughness: 0.55,
});

/**
 * Phase N1 Simplified Training Target:
 * - Exactly 5 visible meshes (head sphere + torso box + lower box + left/right arm boxes)
 * - 128 triangles total (<= 200 budget)
 * - 0 SkinnedMesh, 0 bones, 0 AnimationMixer
 * - Silhouette aligned with CHARACTER_HITBOX_SPEC (Asteria scale = 40, ~71.2u tall)
 * - Hit detection uses N0 static spec (CHARACTER_HITBOX_SPEC), NOT mesh raycasting
 */
export const createTargetModel = (mode: TargetMode): TargetModel => {
  const group = new THREE.Group();
  const mat = BASE_MAT_BY_MODE[mode] ?? DEFAULT_TEAM_MAT;

  const headMesh = new THREE.Mesh(HEAD_GEO, mat);
  headMesh.position.set(0, 63.4, -0.56); // head rest center: (0, 1.585, -0.014) * 40
  headMesh.userData.hitbox = 'head' satisfies HitboxName;
  group.add(headMesh);

  const torsoMesh = new THREE.Mesh(TORSO_GEO, mat);
  torsoMesh.position.set(0, 50.0, 0); // chest + stomach silhouette
  torsoMesh.userData.hitbox = 'chest' satisfies HitboxName;
  group.add(torsoMesh);

  const lowerMesh = new THREE.Mesh(LOWER_GEO, mat);
  lowerMesh.position.set(0, 19.5, 0); // hips down to feet (y = 0..39)
  lowerMesh.userData.hitbox = 'legLeft' satisfies HitboxName;
  group.add(lowerMesh);

  // Left & right arm proxy boxes (shoulder ±10.9u, y=54.4u down to hand ±18u, y=49.22u / lowered resting silhouette)
  const armLeftMesh = new THREE.Mesh(ARM_GEO, mat);
  armLeftMesh.position.set(-14.45, 51.8, -1.7);
  armLeftMesh.rotation.z = -0.35;
  armLeftMesh.userData.hitbox = 'armLeft' satisfies HitboxName;
  group.add(armLeftMesh);

  const armRightMesh = new THREE.Mesh(ARM_GEO, mat);
  armRightMesh.position.set(14.45, 51.8, -1.7);
  armRightMesh.rotation.z = 0.35;
  armRightMesh.userData.hitbox = 'armRight' satisfies HitboxName;
  group.add(armRightMesh);

  const torso = new THREE.Group();
  const armLeft = new THREE.Group();
  const armRight = new THREE.Group();
  const legLeft = new THREE.Group();
  const legRight = new THREE.Group();

  const proxyMeshes = [headMesh, torsoMesh, lowerMesh, armLeftMesh, armRightMesh];
  const hitboxes: TargetHitbox[] = [
    { mesh: headMesh, part: 'head' },
    { mesh: torsoMesh, part: 'chest' },
    { mesh: lowerMesh, part: 'legLeft' },
    { mesh: armLeftMesh, part: 'armLeft' },
    { mesh: armRightMesh, part: 'armRight' },
  ];

  return {
    group,
    proxyMeshes,
    baseMaterial: mat,
    hitboxes,
    anim: { torso, armLeft, armRight, legLeft, legRight },
  };
};
