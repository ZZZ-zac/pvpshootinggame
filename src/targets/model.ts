import * as THREE from 'three';
import type { HitboxName, TargetMode } from '../config';

export interface TargetHitbox {
  mesh: THREE.Mesh;
  part: HitboxName;
}

export interface TargetModel {
  group: THREE.Group;
  hitboxes: TargetHitbox[];
  helmet: THREE.Mesh;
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

  const addVisible = (size: [number, number, number], position: [number, number, number], material: THREE.Material): THREE.Mesh => {
    const mesh = new THREE.Mesh(boxGeometry(size), material);
    mesh.position.set(...position);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  const addHitbox = (
    part: HitboxName,
    geometry: THREE.BufferGeometry,
    position: [number, number, number],
    scale: [number, number, number] = [1, 1, 1],
  ): void => {
    const mesh = new THREE.Mesh(geometry, invisible);
    mesh.position.set(...position);
    mesh.scale.set(...scale);
    mesh.userData.hitbox = part;
    group.add(mesh);
    hitboxes.push({ mesh, part });
  };

  // Rounded CS2-style head silhouette + toggleable helmet cap
  const headMesh = new THREE.Mesh(headGeo, skin);
  headMesh.position.set(0, 66, 0);
  headMesh.scale.set(0.95, 1.08, 1.0);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  group.add(headMesh);

  const helmet = new THREE.Mesh(helmetGeo, helmetMat);
  helmet.position.set(0, 66.5, 0);
  helmet.scale.set(1.0, 1.06, 1.05);
  helmet.castShadow = true;
  group.add(helmet);

  addVisible([28, 22, 16], [0, 50, 0], uniform);
  addVisible([27, 10, 17.5], [0, 48, 0], vest);
  addVisible([24, 12, 14], [0, 33, 0], uniform);
  addVisible([8, 30, 10], [-18, 44, 0], uniform);
  addVisible([8, 30, 10], [18, 44, 0], uniform);
  addVisible([11, 32, 14], [-7.5, 16, 0], pants);
  addVisible([11, 32, 14], [7.5, 16, 0], pants);

  // Match visible head + helmet height (reaches y ≈ 73.8) so corner-peek headshots register accurately
  addHitbox('head', headHitboxGeo, [0, 66.4, 0], [0.98, 1.07, 1.02]);
  addHitbox('chest', boxGeometry([28, 22, 16]), [0, 50, 0]);
  addHitbox('stomach', boxGeometry([24, 12, 14]), [0, 33, 0]);
  addHitbox('armLeft', boxGeometry([8, 30, 10]), [-18, 44, 0]);
  addHitbox('armRight', boxGeometry([8, 30, 10]), [18, 44, 0]);
  addHitbox('legLeft', boxGeometry([11, 32, 14]), [-7.5, 16, 0]);
  addHitbox('legRight', boxGeometry([11, 32, 14]), [7.5, 16, 0]);

  if (mode === 'reaction' || mode === 'flick') {
    const ring = new THREE.Mesh(ringGeometry, mode === 'reaction' ? reactionRing : flickRing);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 1;
    group.add(ring);
  }
  return { group, hitboxes, helmet };
};
