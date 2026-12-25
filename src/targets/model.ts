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
  hitboxes: TargetHitbox[];
  helmet: THREE.Mesh;
  anim: TargetAnimRig;
}

const skin = new THREE.MeshStandardMaterial({ color: 0xc59a72, roughness: 0.9 });
const shirt = new THREE.MeshStandardMaterial({ color: 0xb87732, roughness: 0.88 });
const movingShirt = new THREE.MeshStandardMaterial({ color: 0x4f8f9d, roughness: 0.86 });
const jumpingShirt = new THREE.MeshStandardMaterial({ color: 0x7a6fa8, roughness: 0.86 });
const pants = new THREE.MeshStandardMaterial({ color: 0x2d3338, roughness: 0.94 });
const vest = new THREE.MeshStandardMaterial({ color: 0x1e2529, roughness: 0.78 });
const helmetMat = new THREE.MeshStandardMaterial({ color: 0x1f262a, roughness: 0.65, metalness: 0.25 });
const reactionShirt = new THREE.MeshStandardMaterial({ color: 0xc94f3d, roughness: 0.82, emissive: 0x3a0d08, emissiveIntensity: 0.35 });
const reactionRing = new THREE.MeshStandardMaterial({ color: 0xf0a34b, emissive: 0xd06a1f, emissiveIntensity: 0.8, roughness: 0.5 });
const flickShirt = new THREE.MeshStandardMaterial({ color: 0x63b24d, roughness: 0.82, emissive: 0x0d2a08, emissiveIntensity: 0.4 });
const trackShirt = new THREE.MeshStandardMaterial({ color: 0x4a86c8, roughness: 0.84 });
const peekShirt = new THREE.MeshStandardMaterial({ color: 0xe06b35, roughness: 0.8, emissive: 0x381506, emissiveIntensity: 0.25 });
const gapShirt = new THREE.MeshStandardMaterial({ color: 0x2fb6c4, roughness: 0.8, emissive: 0x072b30, emissiveIntensity: 0.28 });
const elevationShirt = new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.82, emissive: 0x2e2107, emissiveIntensity: 0.2 });
const battleShirt = new THREE.MeshStandardMaterial({ color: 0xd63e52, roughness: 0.78, emissive: 0x3b0912, emissiveIntensity: 0.28 });
const flickRing = new THREE.MeshStandardMaterial({ color: 0x9fe08a, emissive: 0x2f7a1f, emissiveIntensity: 0.8, roughness: 0.5 });
const invisible = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });

const boxCache = new Map<string, THREE.BoxGeometry>();
const boxGeometry = (size: [number, number, number]): THREE.BoxGeometry => {
  const key = size.join(',');
  let geometry = boxCache.get(key);
  if (!geometry) {
    geometry = new THREE.BoxGeometry(...size);
    boxCache.set(key, geometry);
  }
  return geometry;
};

const headGeo = new THREE.SphereGeometry(6.3, 14, 12);
const headHitboxGeo = new THREE.SphereGeometry(6.9, 14, 12);
const helmetGeo = new THREE.SphereGeometry(6.9, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.58);
const ringGeometry = new THREE.TorusGeometry(18, 1.2, 6, 32);

export const createTargetModel = (mode: TargetMode): TargetModel => {
  const group = new THREE.Group();
  const hitboxes: TargetHitbox[] = [];
  const uniform =
    mode === 'reaction' ? reactionShirt :
    mode === 'moving' ? movingShirt :
    mode === 'jumping' ? jumpingShirt :
    mode === 'flick' ? flickShirt :
    mode === 'track' ? trackShirt :
    mode === 'peek' ? peekShirt :
    mode === 'gap' ? gapShirt :
    mode === 'elevation' ? elevationShirt :
    mode === 'battle' ? battleShirt :
    shirt;

  const torso = new THREE.Group();
  group.add(torso);

  const addVisible = (
    parent: THREE.Object3D,
    size: [number, number, number],
    position: [number, number, number],
    material: THREE.Material,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(boxGeometry(size), material);
    mesh.position.set(...position);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const addHitbox = (
    parent: THREE.Object3D,
    part: HitboxName,
    geometry: THREE.BufferGeometry,
    position: [number, number, number],
    scale: [number, number, number] = [1, 1, 1],
  ): void => {
    const mesh = new THREE.Mesh(geometry, invisible);
    mesh.position.set(...position);
    mesh.scale.set(...scale);
    mesh.userData.hitbox = part;
    parent.add(mesh);
    hitboxes.push({ mesh, part });
  };

  // Rounded CS2-style head silhouette + toggleable helmet cap (attached to torso)
  const headMesh = new THREE.Mesh(headGeo, skin);
  headMesh.position.set(0, 66, 0);
  headMesh.scale.set(0.95, 1.08, 1.0);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  torso.add(headMesh);

  const helmet = new THREE.Mesh(helmetGeo, helmetMat);
  helmet.position.set(0, 66.5, 0);
  helmet.scale.set(1.0, 1.06, 1.05);
  helmet.castShadow = true;
  torso.add(helmet);

  addVisible(torso, [28, 22, 16], [0, 50, 0], uniform);
  addVisible(torso, [27, 10, 17.5], [0, 48, 0], vest);
  addVisible(torso, [24, 12, 14], [0, 33, 0], uniform);

  addHitbox(torso, 'head', headHitboxGeo, [0, 66.4, 0], [0.98, 1.07, 1.02]);
  addHitbox(torso, 'chest', boxGeometry([28, 22, 16]), [0, 50, 0]);
  addHitbox(torso, 'stomach', boxGeometry([24, 12, 14]), [0, 33, 0]);

  // Shoulder-pivoted arms (so visible mesh + hitbox swing together)
  const armLeft = new THREE.Group();
  armLeft.position.set(-18, 57, 0);
  addVisible(armLeft, [8, 30, 10], [0, -13, 0], uniform);
  addHitbox(armLeft, 'armLeft', boxGeometry([8, 30, 10]), [0, -13, 0]);
  torso.add(armLeft);

  const armRight = new THREE.Group();
  armRight.position.set(18, 57, 0);
  addVisible(armRight, [8, 30, 10], [0, -13, 0], uniform);
  addHitbox(armRight, 'armRight', boxGeometry([8, 30, 10]), [0, -13, 0]);
  torso.add(armRight);

  // Hip-pivoted legs (so visible mesh + hitbox stride together)
  const legLeft = new THREE.Group();
  legLeft.position.set(-7.5, 32, 0);
  addVisible(legLeft, [11, 32, 14], [0, -16, 0], pants);
  addHitbox(legLeft, 'legLeft', boxGeometry([11, 32, 14]), [0, -16, 0]);
  group.add(legLeft);

  const legRight = new THREE.Group();
  legRight.position.set(7.5, 32, 0);
  addVisible(legRight, [11, 32, 14], [0, -16, 0], pants);
  addHitbox(legRight, 'legRight', boxGeometry([11, 32, 14]), [0, -16, 0]);
  group.add(legRight);

  if (mode === 'reaction' || mode === 'flick') {
    const ring = new THREE.Mesh(ringGeometry, mode === 'reaction' ? reactionRing : flickRing);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 1;
    group.add(ring);
  }
  return { group, hitboxes, helmet, anim: { torso, armLeft, armRight, legLeft, legRight } };
};
