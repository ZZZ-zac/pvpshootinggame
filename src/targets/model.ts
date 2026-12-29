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
  anim: TargetAnimRig;
}

const reactionRing = new THREE.MeshStandardMaterial({ color: 0xf0a34b, emissive: 0xd06a1f, emissiveIntensity: 0.8, roughness: 0.5 });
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

const headHitboxGeo = new THREE.SphereGeometry(6.9, 14, 12);
const ringGeometry = new THREE.TorusGeometry(18, 1.2, 6, 32);

export const createTargetModel = (mode: TargetMode): TargetModel => {
  const group = new THREE.Group();
  const hitboxes: TargetHitbox[] = [];

  const torso = new THREE.Group();
  group.add(torso);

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

  addHitbox(torso, 'head', headHitboxGeo, [0, 66.4, 0], [0.98, 1.07, 1.02]);
  addHitbox(torso, 'chest', boxGeometry([28, 22, 16]), [0, 50, 0]);
  addHitbox(torso, 'stomach', boxGeometry([24, 12, 14]), [0, 33, 0]);

  // Shoulder-pivoted arms (hitboxes swing with Cheyanne's animation)
  const armLeft = new THREE.Group();
  armLeft.position.set(-18, 57, 0);
  addHitbox(armLeft, 'armLeft', boxGeometry([8, 30, 10]), [0, -13, 0]);
  torso.add(armLeft);

  const armRight = new THREE.Group();
  armRight.position.set(18, 57, 0);
  addHitbox(armRight, 'armRight', boxGeometry([8, 30, 10]), [0, -13, 0]);
  torso.add(armRight);

  // Hip-pivoted legs (hitboxes stride with Cheyanne's animation)
  const legLeft = new THREE.Group();
  legLeft.position.set(-7.5, 32, 0);
  addHitbox(legLeft, 'legLeft', boxGeometry([11, 32, 14]), [0, -16, 0]);
  group.add(legLeft);

  const legRight = new THREE.Group();
  legRight.position.set(7.5, 32, 0);
  addHitbox(legRight, 'legRight', boxGeometry([11, 32, 14]), [0, -16, 0]);
  group.add(legRight);

  if (mode === 'reaction' || mode === 'flick') {
    const ring = new THREE.Mesh(ringGeometry, mode === 'reaction' ? reactionRing : flickRing);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 1;
    group.add(ring);
  }
  return { group, hitboxes, anim: { torso, armLeft, armRight, legLeft, legRight } };
};
