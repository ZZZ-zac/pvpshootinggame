import * as THREE from 'three';
import type { WeaponId } from '../config';
import { applyToonToObject } from '../render/toon';

export interface GunModel {
  group: THREE.Group;
  bolt?: THREE.Object3D;
  magazine?: THREE.Object3D;
  magRestPos?: THREE.Vector3;
  magRestRot?: THREE.Euler;
  slide?: THREE.Object3D;
  slideRestZ?: number;
  chargingHandle?: THREE.Object3D;
  chargingRestZ?: number;
  hammer?: THREE.Object3D;
  knifeHand?: THREE.Group;
  bladePivot?: THREE.Group;
  leftHand?: THREE.Group;
  rightHand?: THREE.Group;
  leftHandRest?: { pos: [number, number, number]; rot: [number, number, number] };
  muzzleFlash?: THREE.Group;
  suppressed?: boolean;
  rockMag?: boolean; // AK-style rock-and-lock magazine
  melee?: boolean;
}

// PBR materials tuned for crisp first-person readability under ACESFilmic tone mapping
const steel = new THREE.MeshStandardMaterial({ color: 0x1a2024, roughness: 0.42, metalness: 0.72 });
const gunmetal = new THREE.MeshStandardMaterial({ color: 0x2b3238, roughness: 0.48, metalness: 0.65 });
const darkSteel = new THREE.MeshStandardMaterial({ color: 0x101417, roughness: 0.55, metalness: 0.6 });
const chrome = new THREE.MeshStandardMaterial({ color: 0xc2cbd2, roughness: 0.22, metalness: 0.92 });
const brass = new THREE.MeshStandardMaterial({ color: 0xc9a349, roughness: 0.3, metalness: 0.85 });
const olive = new THREE.MeshStandardMaterial({ color: 0x3b4e3e, roughness: 0.72, metalness: 0.14 });
const oliveDark = new THREE.MeshStandardMaterial({ color: 0x263329, roughness: 0.78, metalness: 0.12 });
const wood = new THREE.MeshStandardMaterial({ color: 0x764c26, roughness: 0.74, metalness: 0.04 });
const woodDark = new THREE.MeshStandardMaterial({ color: 0x4e3017, roughness: 0.82, metalness: 0.04 });
const polymer = new THREE.MeshStandardMaterial({ color: 0x23272a, roughness: 0.64, metalness: 0.22 });
const rubber = new THREE.MeshStandardMaterial({ color: 0x16191b, roughness: 0.92, metalness: 0.05 });
const magMat = new THREE.MeshStandardMaterial({ color: 0x2e3439, roughness: 0.48, metalness: 0.6 });
const akMagMat = new THREE.MeshStandardMaterial({ color: 0x342f2a, roughness: 0.52, metalness: 0.58 });
const lensMat = new THREE.MeshStandardMaterial({
  color: 0x4fa3d9,
  emissive: 0x164a70,
  emissiveIntensity: 0.5,
  roughness: 0.08,
  metalness: 0.9,
});
const tritiumMat = new THREE.MeshBasicMaterial({ color: 0x8dffaa });
const flashOuterMat = new THREE.MeshBasicMaterial({
  color: 0xffa63b,
  transparent: true,
  opacity: 0.85,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const flashCoreMat = new THREE.MeshBasicMaterial({
  color: 0xfff5c9,
  transparent: true,
  opacity: 0.95,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});

const box = (
  w: number,
  h: number,
  d: number,
  material: THREE.Material,
  pos: [number, number, number],
  rot: [number, number, number] = [0, 0, 0],
): THREE.Mesh => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(...pos);
  m.rotation.set(...rot);
  m.castShadow = false;
  return m;
};

const cyl = (
  rt: number,
  rb: number,
  len: number,
  material: THREE.Material,
  pos: [number, number, number],
  rot: [number, number, number] = [Math.PI / 2, 0, 0],
  seg = 12,
): THREE.Mesh => {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, len, seg), material);
  m.position.set(...pos);
  m.rotation.set(...rot);
  m.castShadow = false;
  return m;
};

const buildMuzzleFlash = (pos: [number, number, number], scale = 1): THREE.Group => {
  const g = new THREE.Group();
  g.position.set(...pos);
  g.visible = false;
  const starGeo = new THREE.PlaneGeometry(10 * scale, 10 * scale);
  const p1 = new THREE.Mesh(starGeo, flashOuterMat);
  const p2 = new THREE.Mesh(starGeo, flashOuterMat);
  p2.rotation.z = Math.PI / 4;
  const core = new THREE.Mesh(new THREE.PlaneGeometry(4.5 * scale, 4.5 * scale), flashCoreMat);
  core.position.z = -0.3;
  // Side plume planes so the flash reads as 3D from slight angles
  const sideGeo = new THREE.PlaneGeometry(12 * scale, 4.2 * scale);
  const s1 = new THREE.Mesh(sideGeo, flashOuterMat);
  s1.rotation.y = Math.PI / 2;
  s1.position.z = -4 * scale;
  const s2 = new THREE.Mesh(sideGeo, flashOuterMat);
  s2.rotation.z = Math.PI / 2;
  s2.rotation.y = Math.PI / 2;
  s2.position.z = -4 * scale;
  g.add(p1, p2, core, s1, s2);
  return g;
};

const addRailNotches = (
  target: THREE.Group,
  x: number,
  y: number,
  zStart: number,
  count: number,
  spacing: number,
  width = 2.6,
): void => {
  for (let i = 0; i < count; i++) {
    target.add(box(width, 0.55, spacing * 0.45, gunmetal, [x, y, zStart - i * spacing]));
  }
};

const addCurvedMag = (mat: THREE.Material, width: number, curve: number, segLen: number, segDepth: number): THREE.Group => {
  const mag = new THREE.Group();
  const s1 = box(width, segLen, segDepth, mat, [0, 0, 0], [curve * 0.35, 0, 0]);
  const s2 = box(width - 0.1, segLen, segDepth, mat, [0, -segLen * 0.85, -curve * 2.2], [curve * 0.9, 0, 0]);
  const s3 = box(width - 0.2, segLen * 0.85, segDepth, mat, [0, -segLen * 1.55, -curve * 5.8], [curve * 1.45, 0, 0]);
  const basePlate = box(width + 0.35, 0.9, segDepth + 0.5, darkSteel, [0, -segLen * 1.98, -curve * 7.8], [curve * 1.45, 0, 0]);
  // Subtle stamped ribs on magazine sides
  const rib = box(width + 0.22, segLen * 0.6, 0.7, darkSteel, [0, -segLen * 0.85, -curve * 2.2], [curve * 0.9, 0, 0]);
  mag.add(s1, s2, s3, basePlate, rib);
  return mag;
};

const addTriggerGuard = (target: THREE.Group, y: number, z: number): void => {
  target.add(box(1.1, 0.6, 4.4, darkSteel, [0, y - 2.3, z]));
  target.add(box(1.1, 2.3, 0.6, darkSteel, [0, y - 1.2, z - 2.1]));
  target.add(box(1.1, 2.3, 0.6, darkSteel, [0, y - 1.2, z + 2.1]));
  target.add(box(0.55, 1.8, 0.7, chrome, [0, y - 0.9, z - 0.2], [0.22, 0, 0]));
};

const withMag = (group: THREE.Group, magazine: THREE.Object3D, extra: Partial<GunModel> = {}): GunModel => ({
  group,
  magazine,
  magRestPos: magazine.position.clone(),
  magRestRot: magazine.rotation.clone(),
  ...extra,
});

// ---- AWP (.338 Lapua Magnum) ----
const buildAwp = (): GunModel => {
  const g = new THREE.Group();
  // Olive chassis stock & thumbhole grip
  g.add(box(5.6, 5.8, 22, olive, [0, -0.4, -2]));
  g.add(box(5.2, 4.2, 16, olive, [0, -0.6, -21])); // forend
  g.add(box(4.8, 1.0, 14, oliveDark, [0, -2.9, -20])); // under-forend flat
  g.add(box(4.2, 6.4, 15, olive, [0, -0.5, 14])); // rear buttstock
  g.add(box(3.8, 1.8, 9, rubber, [0, 3.3, 13.5])); // cheek riser
  g.add(box(4.6, 6.8, 1.6, rubber, [0, -0.5, 22.0])); // recoil buttpad
  g.add(box(3.6, 7.6, 4.2, oliveDark, [0, -5.2, 7.8], [-0.28, 0, 0])); // pistol grip
  addTriggerGuard(g, -2.6, 3.8);

  // Folding bipod legs tucked neatly under forend
  g.add(cyl(0.55, 0.55, 11.5, darkSteel, [-2.2, -3.2, -25.5], [Math.PI / 2, 0, 0], 8));
  g.add(cyl(0.55, 0.55, 11.5, darkSteel, [2.2, -3.2, -25.5], [Math.PI / 2, 0, 0], 8));
  g.add(box(5.4, 1.4, 2.2, steel, [0, -2.6, -28.5]));

  // Action receiver, ejection port & Picatinny rail
  g.add(box(4.8, 3.8, 16, steel, [0, 2.6, -2]));
  g.add(box(0.6, 1.6, 5.4, brass, [2.45, 2.8, -1.8])); // brass cartridge visible inside port
  g.add(box(3.0, 0.9, 14.5, darkSteel, [0, 4.8, -2]));
  addRailNotches(g, 0, 5.45, 4.2, 8, 1.6, 2.8);

  // Heavy free-float barrel + multi-baffle muzzle brake
  g.add(cyl(1.3, 1.75, 38, steel, [0, 2.4, -29], [Math.PI / 2, 0, 0], 14));
  g.add(cyl(1.9, 1.9, 1.8, gunmetal, [0, 2.4, -48.5], [Math.PI / 2, 0, 0], 8));
  g.add(box(3.4, 2.8, 5.6, darkSteel, [0, 2.4, -51.4]));
  g.add(box(3.6, 1.2, 1.1, steel, [0, 2.4, -50.2]));
  g.add(box(3.6, 1.2, 1.1, steel, [0, 2.4, -52.4]));
  g.add(cyl(0.95, 0.95, 0.6, rubber, [0, 2.4, -54.2], [Math.PI / 2, 0, 0], 10));

  // Scope rings, tapered optic body, turrets & tinted glass lenses
  g.add(box(3.8, 2.6, 2.2, darkSteel, [0, 6.2, 2.2]));
  g.add(box(3.8, 2.6, 2.2, darkSteel, [0, 6.2, -6.2]));
  g.add(cyl(2.2, 2.2, 20, darkSteel, [0, 8.2, -2], [Math.PI / 2, 0, 0], 16)); // main tube
  g.add(cyl(3.2, 2.2, 5.2, darkSteel, [0, 8.2, -14.2], [Math.PI / 2, 0, 0], 16)); // bell taper
  g.add(cyl(3.3, 3.3, 4.8, steel, [0, 8.2, -18.8], [Math.PI / 2, 0, 0], 16)); // objective housing
  g.add(cyl(2.9, 2.9, 0.5, lensMat, [0, 8.2, -21.2], [Math.PI / 2, 0, 0], 16)); // front glass lens
  g.add(cyl(2.5, 2.2, 4.6, darkSteel, [0, 8.2, 9.6], [Math.PI / 2, 0, 0], 16)); // eyepiece
  g.add(cyl(2.15, 2.15, 0.4, lensMat, [0, 8.2, 11.9], [Math.PI / 2, 0, 0], 16)); // rear glass lens
  // Elevation & windage turrets
  g.add(cyl(1.1, 1.1, 2.4, gunmetal, [0, 11.0, -2], [0, 0, 0], 12));
  g.add(cyl(1.0, 1.0, 2.0, gunmetal, [2.7, 8.2, -2], [0, 0, Math.PI / 2], 12));
  g.add(cyl(0.85, 0.85, 1.4, gunmetal, [-2.5, 8.2, -2], [0, 0, Math.PI / 2], 12));

  // Animated bolt assembly (group pivots around centerline!)
  const bolt = new THREE.Group();
  bolt.position.set(0, 2.6, 2.8);
  bolt.add(cyl(1.15, 1.15, 8.5, chrome, [0, 0, 0], [Math.PI / 2, 0, 0], 12));
  bolt.add(box(4.4, 0.9, 1.1, chrome, [2.6, -0.1, 2.2], [0, 0, -0.18]));
  const knob = new THREE.Mesh(new THREE.SphereGeometry(1.15, 10, 8), rubber);
  knob.position.set(4.8, -0.5, 2.2);
  bolt.add(knob);
  g.add(bolt);

  // Detachable steel box magazine
  const mag = new THREE.Group();
  mag.position.set(0, -5.2, -2.5);
  mag.add(box(4.4, 7.2, 8.2, magMat, [0, 0, 0], [-0.12, 0, 0]));
  mag.add(box(4.8, 1.0, 8.6, darkSteel, [0, -3.7, 0.4], [-0.12, 0, 0]));
  mag.add(box(4.6, 0.6, 1.2, brass, [0, 3.6, -0.3]));
  g.add(mag);

  const muzzleFlash = buildMuzzleFlash([0, 2.4, -55.5], 1.55);
  g.add(muzzleFlash);

  return withMag(g, mag, { bolt, muzzleFlash });
};

// ---- AK-47 ----
const buildAk47 = (): GunModel => {
  const g = new THREE.Group();
  // Stamped steel receiver + ribbed top dust cover
  g.add(box(5.0, 6.2, 24, steel, [0, 0.4, -2]));
  g.add(box(4.4, 2.2, 21.5, gunmetal, [0, 4.1, -0.8]));
  for (const rz of [-6, -2, 2, 6]) {
    g.add(box(4.5, 0.45, 0.9, darkSteel, [0, 5.25, rz]));
  }
  // Fire selector lever
  g.add(box(0.45, 1.4, 9.5, darkSteel, [2.7, 1.4, 1.5], [0.16, 0, 0]));
  // Rear tangent sight leaf
  g.add(box(2.2, 1.4, 5.8, darkSteel, [0, 5.4, -12.6]));
  g.add(box(2.4, 0.8, 0.9, chrome, [0, 6.1, -10.4]));

  // Wooden buttstock + steel buttplate
  g.add(box(4.4, 5.6, 16, wood, [0, -1.2, 17.5], [0.12, 0, 0]));
  g.add(box(4.5, 6.6, 0.9, darkSteel, [0, -2.2, 25.4], [0.12, 0, 0]));
  g.add(box(4.6, 1.2, 4.0, darkSteel, [0, 1.4, 10.6]));
  // Textured wooden pistol grip
  g.add(box(3.4, 7.8, 4.2, woodDark, [0, -5.2, 7.2], [-0.34, 0, 0]));
  addTriggerGuard(g, -2.5, 3.0);

  // Wooden lower & upper handguard with steel retainer bands
  g.add(box(4.8, 4.4, 14.5, wood, [0, -0.2, -20.5]));
  g.add(box(4.1, 2.4, 11.5, wood, [0, 3.3, -19.5]));
  g.add(box(5.0, 5.8, 1.4, darkSteel, [0, 1.2, -13.6]));
  g.add(box(5.0, 5.6, 1.4, darkSteel, [0, 1.2, -27.2]));

  // Gas tube, gas block, barrel, front sight ears & slant muzzle brake
  g.add(cyl(1.05, 1.05, 17, gunmetal, [0, 3.6, -24], [Math.PI / 2, 0, 0], 10));
  g.add(box(2.2, 4.2, 3.2, steel, [0, 2.4, -31.8]));
  g.add(cyl(1.15, 1.35, 30, steel, [0, 1.0, -29], [Math.PI / 2, 0, 0], 12));
  // Cleaning rod underneath barrel
  g.add(cyl(0.35, 0.35, 22, darkSteel, [0, -0.8, -32], [Math.PI / 2, 0, 0], 8));
  // Front sight base + protective ears
  g.add(box(2.1, 5.8, 2.4, steel, [0, 3.8, -41.5]));
  g.add(box(0.45, 2.8, 1.6, darkSteel, [-1.1, 6.6, -41.5]));
  g.add(box(0.45, 2.8, 1.6, darkSteel, [1.1, 6.6, -41.5]));
  g.add(box(0.35, 2.0, 0.35, chrome, [0, 6.2, -41.5]));
  // Iconic slant muzzle brake
  g.add(cyl(1.4, 1.4, 3.8, darkSteel, [0, 1.0, -45.6], [Math.PI / 2, 0, 0], 10));

  // Animated bolt carrier / side charging handle
  const chargingHandle = new THREE.Group();
  chargingHandle.position.set(2.4, 2.2, -5.2);
  chargingHandle.add(box(1.1, 1.5, 8.2, chrome, [0, 0, 0]));
  chargingHandle.add(cyl(0.65, 0.65, 3.0, chrome, [1.6, 0.1, -1.6], [0, 0, Math.PI / 2], 10));
  g.add(chargingHandle);

  // Curved steel 30-round AK banana magazine
  const mag = addCurvedMag(akMagMat, 4.1, 0.32, 5.2, 6.6);
  mag.position.set(0, -4.4, -3.5);
  mag.rotation.x = 0.08;
  g.add(mag);

  const muzzleFlash = buildMuzzleFlash([0, 1.0, -48.5], 1.25);
  g.add(muzzleFlash);

  return withMag(g, mag, { chargingHandle, chargingRestZ: chargingHandle.position.z, muzzleFlash, rockMag: true });
};

// ---- M4A1-S (Silenced) ----
const buildM4a1 = (): GunModel => {
  const g = new THREE.Group();
  // Upper & lower forged receivers + dust cover + brass deflector + forward assist
  g.add(box(4.8, 5.6, 22, polymer, [0, 0.6, -2]));
  g.add(box(5.0, 2.2, 16, gunmetal, [0, 3.9, -1]));
  g.add(box(0.7, 1.5, 4.6, darkSteel, [2.6, 2.2, -2.5])); // dust cover
  g.add(box(1.2, 1.8, 1.6, polymer, [2.8, 2.5, 2.8])); // brass deflector
  g.add(cyl(0.85, 0.85, 2.6, steel, [2.9, 2.6, 6.0], [Math.PI / 2, 0.2, 0], 10)); // forward assist
  addRailNotches(g, 0, 5.25, 4.5, 10, 1.55, 2.6);

  // Carry-handle rear sight
  g.add(box(2.4, 2.2, 10.5, steel, [0, 6.2, -0.5]));
  g.add(box(2.6, 1.1, 1.4, darkSteel, [0, 6.4, 4.4]));
  // Buffer tube + LE collapsible stock + pistol grip
  g.add(cyl(1.45, 1.45, 12, gunmetal, [0, 2.0, 15], [Math.PI / 2, 0, 0], 12));
  g.add(box(3.8, 6.8, 8.6, polymer, [0, -0.2, 20.5]));
  g.add(box(4.0, 7.2, 1.1, rubber, [0, -0.2, 25.0]));
  g.add(box(3.2, 7.6, 4.2, polymer, [0, -5.0, 6.5], [-0.3, 0, 0]));
  addTriggerGuard(g, -2.4, 2.4);

  // Slim quad-rail handguard
  g.add(box(4.4, 4.6, 15.5, steel, [0, 1.4, -20.5]));
  addRailNotches(g, 0, 4.0, -14.2, 8, 1.75, 2.2);
  addRailNotches(g, 2.45, 1.4, -14.2, 7, 1.9, 0.6);
  addRailNotches(g, -2.45, 1.4, -14.2, 7, 1.9, 0.6);

  // Barrel + A2 triangle front sight + signature cylindrical suppressor
  g.add(cyl(1.0, 1.15, 12, steel, [0, 1.8, -32], [Math.PI / 2, 0, 0], 12));
  g.add(box(1.5, 5.2, 2.0, darkSteel, [0, 4.2, -31.0]));
  g.add(cyl(1.65, 1.65, 16.5, darkSteel, [0, 1.8, -44.2], [Math.PI / 2, 0, 0], 16));
  g.add(cyl(1.75, 1.75, 1.4, gunmetal, [0, 1.8, -36.5], [Math.PI / 2, 0, 0], 16)); // suppressor collar
  g.add(cyl(0.8, 0.8, 0.5, rubber, [0, 1.8, -52.5], [Math.PI / 2, 0, 0], 10));

  // Animated rear T-charging handle
  const chargingHandle = new THREE.Group();
  chargingHandle.position.set(0, 4.4, 8.6);
  chargingHandle.add(box(5.4, 0.85, 1.6, gunmetal, [0, 0, 0]));
  chargingHandle.add(box(1.4, 0.7, 5.2, steel, [0, 0, -2.4]));
  g.add(chargingHandle);

  // Curved 20-round STANAG magazine
  const mag = addCurvedMag(magMat, 3.8, 0.16, 4.2, 6.2);
  mag.position.set(0, -4.4, -2.2);
  g.add(mag);

  // Subtle suppressed flash
  const muzzleFlash = buildMuzzleFlash([0, 1.8, -53.2], 0.55);
  g.add(muzzleFlash);

  return withMag(g, mag, { chargingHandle, chargingRestZ: chargingHandle.position.z, muzzleFlash, suppressed: true });
};

// ---- M4A4 (Beefier quad-rail, flash hider, 30-rd STANAG) ----
const buildM4a4 = (): GunModel => {
  const g = new THREE.Group();
  // Upper & lower receivers + dust cover + brass deflector + forward assist
  g.add(box(5.0, 5.8, 22.5, polymer, [0, 0.6, -2]));
  g.add(box(5.2, 2.3, 16.5, steel, [0, 3.9, -1]));
  g.add(box(0.7, 1.6, 4.8, darkSteel, [2.7, 2.2, -2.4]));
  g.add(box(1.3, 1.9, 1.7, polymer, [2.9, 2.5, 2.9]));
  g.add(cyl(0.9, 0.9, 2.8, gunmetal, [3.0, 2.6, 6.2], [Math.PI / 2, 0.2, 0], 10));
  addRailNotches(g, 0, 5.3, 4.6, 11, 1.5, 2.8);

  // Flip-up rear iron sight
  g.add(box(2.8, 2.2, 2.4, darkSteel, [0, 6.2, 3.2]));
  g.add(box(1.6, 1.2, 0.8, chrome, [0, 6.6, 3.2]));
  // Buffer tube + crane stock with wide cheek weld
  g.add(cyl(1.5, 1.5, 12.5, gunmetal, [0, 2.0, 15.2], [Math.PI / 2, 0, 0], 12));
  g.add(box(5.2, 6.8, 9.5, polymer, [0, -0.3, 21.0]));
  g.add(box(5.6, 3.2, 8.8, oliveDark, [0, 1.4, 21.0]));
  g.add(box(5.3, 7.2, 1.2, rubber, [0, -0.3, 25.8]));
  g.add(box(3.3, 7.6, 4.2, polymer, [0, -5.0, 6.5], [-0.3, 0, 0]));
  addTriggerGuard(g, -2.4, 2.4);

  // Wider quad-rail handguard with dark rail panels
  g.add(box(5.6, 5.2, 15.5, steel, [0, 1.4, -20.5]));
  g.add(box(6.2, 2.6, 11.5, rubber, [0, 1.4, -20.5])); // side rail covers
  addRailNotches(g, 0, 4.3, -14.2, 8, 1.75, 2.8);

  // Unsuppressed barrel + A2 front sight post + birdcage flash hider
  g.add(cyl(1.1, 1.25, 18.5, steel, [0, 1.8, -35.5], [Math.PI / 2, 0, 0], 12));
  g.add(box(1.6, 5.6, 2.2, darkSteel, [0, 4.4, -32.0]));
  g.add(cyl(1.5, 1.5, 3.8, darkSteel, [0, 1.8, -45.6], [Math.PI / 2, 0, 0], 8));
  g.add(cyl(0.85, 0.85, 0.5, rubber, [0, 1.8, -47.6], [Math.PI / 2, 0, 0], 10));

  // Animated rear T-charging handle
  const chargingHandle = new THREE.Group();
  chargingHandle.position.set(0, 4.5, 8.8);
  chargingHandle.add(box(5.6, 0.85, 1.6, chrome, [0, 0, 0]));
  chargingHandle.add(box(1.4, 0.7, 5.2, steel, [0, 0, -2.4]));
  g.add(chargingHandle);

  // Curved 30-round STANAG magazine
  const mag = addCurvedMag(magMat, 4.0, 0.22, 4.9, 6.4);
  mag.position.set(0, -4.6, -2.4);
  g.add(mag);

  const muzzleFlash = buildMuzzleFlash([0, 1.8, -48.2], 1.15);
  g.add(muzzleFlash);

  return withMag(g, mag, { chargingHandle, chargingRestZ: chargingHandle.position.z, muzzleFlash });
};

// ---- Desert Eagle (.50 AE) ----
const buildDeagle = (): GunModel => {
  const g = new THREE.Group();
  // Fixed barrel shroud & under-barrel rail
  g.add(box(4.0, 2.8, 12.5, chrome, [0, 2.4, -10.8]));
  g.add(box(3.8, 1.4, 10.0, steel, [0, 0.4, -10.0]));
  addRailNotches(g, 0, 4.05, -6.8, 4, 2.1, 2.4);
  // Dark .50 AE muzzle bore
  g.add(cyl(1.1, 1.1, 1.6, darkSteel, [0, 3.0, -17.0], [Math.PI / 2, 0, 0], 12));

  // Animated heavy brushed-chrome slide
  const slide = new THREE.Group();
  slide.position.set(0, 3.0, -5.8);
  slide.add(box(4.6, 4.4, 19.6, chrome, [0, 0, 0]));
  // Side slide serrations
  for (let i = 0; i < 6; i++) {
    slide.add(box(4.85, 3.2, 0.35, gunmetal, [0, 0.1, 5.2 + i * 0.85]));
  }
  // Ejection port cutout
  slide.add(box(1.4, 1.8, 5.8, darkSteel, [1.85, 0.7, -1.6]));
  // Iron sights with glowing tritium dots
  slide.add(box(1.0, 1.5, 1.4, darkSteel, [0, 2.85, -8.6]));
  slide.add(box(0.55, 0.55, 0.4, tritiumMat, [0, 3.0, -7.85]));
  slide.add(box(2.8, 1.4, 1.6, darkSteel, [0, 2.8, 8.6]));
  slide.add(box(0.45, 0.45, 0.4, tritiumMat, [-0.8, 2.95, 9.35]));
  slide.add(box(0.45, 0.45, 0.4, tritiumMat, [0.8, 2.95, 9.35]));
  g.add(slide);

  // Exposed animated hammer
  const hammer = new THREE.Group();
  hammer.position.set(0, 2.2, 4.6);
  hammer.add(box(1.1, 3.2, 1.8, darkSteel, [0, 1.1, 0.4], [-0.35, 0, 0]));
  g.add(hammer);

  // Polymer frame, beavertail & textured wrap-around grip
  g.add(box(3.8, 2.2, 15.6, steel, [0, -0.4, -3.6]));
  g.add(box(3.8, 1.4, 3.2, steel, [0, 0.3, 5.2])); // beavertail
  g.add(box(4.0, 10.6, 5.8, rubber, [0, -5.8, 2.9], [-0.24, 0, 0]));
  g.add(box(4.25, 7.6, 3.8, polymer, [0, -6.2, 3.1], [-0.24, 0, 0])); // grip side panels
  addTriggerGuard(g, -1.2, -3.2);

  // Detachable .50 AE magazine
  const mag = new THREE.Group();
  mag.position.set(0, -6.4, 3.0);
  mag.rotation.x = -0.24;
  mag.add(box(3.0, 9.2, 4.3, magMat, [0, 0, 0]));
  mag.add(box(3.6, 1.0, 4.9, darkSteel, [0, -4.8, 0]));
  g.add(mag);

  const muzzleFlash = buildMuzzleFlash([0, 3.0, -18.2], 1.4);
  g.add(muzzleFlash);

  return withMag(g, mag, { slide, slideRestZ: slide.position.z, hammer, muzzleFlash });
};

// ---- Katana (武士刀) — curved steel blade, gold tsuba, crimson-wrapped tsuka & gloved right hand ----
const buildKatana = (): GunModel => {
  const bladeMat = new THREE.MeshStandardMaterial({
    color: 0xd4dce3,
    roughness: 0.16,
    metalness: 0.94,
  });
  const muneMat = new THREE.MeshStandardMaterial({
    color: 0x5c6670,
    roughness: 0.34,
    metalness: 0.85,
  });
  const haMat = new THREE.MeshStandardMaterial({
    color: 0xf4f9ff,
    emissive: 0x5a7fa3,
    emissiveIntensity: 0.25,
    roughness: 0.08,
    metalness: 0.98,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xc9a246,
    roughness: 0.28,
    metalness: 0.88,
  });
  const tsubaMat = new THREE.MeshStandardMaterial({
    color: 0x2a241d,
    roughness: 0.42,
    metalness: 0.78,
  });
  const itoMat = new THREE.MeshStandardMaterial({
    color: 0x6b1822, // deep crimson tsuka-ito cord wrap
    roughness: 0.84,
    metalness: 0.08,
  });
  const samegawaMat = new THREE.MeshStandardMaterial({
    color: 0xe2dcd0, // pale ray-skin diamonds underneath wrap
    roughness: 0.65,
    metalness: 0.04,
  });

  const g = new THREE.Group();
  const bladePivot = new THREE.Group();
  g.add(bladePivot);

  // Build katana along -Z (handle at +Z, long gently curving blade forward to -Z)
  const sword = new THREE.Group();
  bladePivot.add(sword);

  // 1) Tsuka (handle): pale samegawa core + crimson tsuka-ito diamond wrap bands
  sword.add(box(1.55, 2.35, 16.5, samegawaMat, [0, 0, 8.5]));
  for (let i = 0; i < 8; i++) {
    const z = 1.6 + i * 2.0;
    sword.add(box(1.78, 2.52, 0.95, itoMat, [0, 0, z], [0, 0, 0.08]));
    sword.add(box(1.72, 2.48, 0.45, itoMat, [0, 0, z + 0.95], [0, 0, -0.08]));
  }
  // Kashira (gold pommel cap)
  sword.add(box(1.9, 2.7, 1.4, goldMat, [0, 0, 17.2]));
  sword.add(box(1.6, 2.3, 0.6, tsubaMat, [0, 0, 18.0]));

  // 2) Fuchi (collar), ornate Tsuba (handguard), and Habaki (brass blade collar)
  sword.add(box(1.95, 2.8, 1.2, goldMat, [0, 0, 0.6]));
  // Round-octagonal dark bronze tsuba with gold rim accent
  const tsubaDisc = cyl(3.4, 3.4, 0.65, tsubaMat, [0, 0, -0.1], [Math.PI / 2, 0, 0], 10);
  tsubaDisc.scale.set(0.82, 1, 1.05);
  sword.add(tsubaDisc);
  const tsubaRim = cyl(3.55, 3.55, 0.25, goldMat, [0, 0, -0.1], [Math.PI / 2, 0, 0], 10);
  tsubaRim.scale.set(0.82, 1, 1.05);
  sword.add(tsubaRim);
  // Habaki collar gripping base of blade
  sword.add(box(1.05, 2.35, 2.6, goldMat, [0, 0.1, -1.65]));

  // 3) Curved steel Katana blade (ExtrudeGeometry in XY plane, rotated to extend along -Z)
  const bladeShape = new THREE.Shape();
  // x maps to -Z (forward length), y maps to +Y (gentle upward sori curve)
  bladeShape.moveTo(2.4, -0.95);
  bladeShape.bezierCurveTo(18, -0.5, 36, 0.9, 52, 3.3);     // sharp leading edge (ha)
  bladeShape.lineTo(54.8, 5.55);                             // kissaki razor tip
  bladeShape.bezierCurveTo(40, 4.1, 20, 2.2, 2.4, 1.15);     // spine (mune)
  bladeShape.closePath();

  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.42,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.1,
    bevelSegments: 2,
    curveSegments: 28,
  });
  bladeGeo.translate(0, 0, -0.21);
  const bladeMesh = new THREE.Mesh(bladeGeo, bladeMat);
  bladeMesh.rotation.y = Math.PI / 2;
  sword.add(bladeMesh);

  // Dark brushed spine ridge (mune) along top curve
  const munePts = new THREE.CubicBezierCurve3(
    new THREE.Vector3(0, 1.18, -2.4),
    new THREE.Vector3(0, 2.22, -20),
    new THREE.Vector3(0, 4.12, -40),
    new THREE.Vector3(0, 5.55, -54.8),
  );
  sword.add(new THREE.Mesh(new THREE.TubeGeometry(munePts, 28, 0.22, 6, false), muneMat));

  // Razor-bright polished edge highlight (ha / hamon)
  const haPts = new THREE.CubicBezierCurve3(
    new THREE.Vector3(0, -0.98, -2.4),
    new THREE.Vector3(0, -0.52, -18),
    new THREE.Vector3(0, 0.92, -36),
    new THREE.Vector3(0, 3.32, -52),
  );
  sword.add(new THREE.Mesh(new THREE.TubeGeometry(haPts, 28, 0.14, 6, false), haMat));

  // 4) Gloved tactical right hand gripping the tsuka solidly
  const knifeHand = new THREE.Group();
  knifeHand.position.set(0.4, -0.4, 6.2);
  const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x263038, roughness: 0.86, metalness: 0.06 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x181b1e, roughness: 0.76, metalness: 0.14 });
  const knuckleMat = new THREE.MeshStandardMaterial({ color: 0x3b4248, roughness: 0.5, metalness: 0.5 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xc99c7c, roughness: 0.72, metalness: 0.02 });

  // Forearm sleeve angling back toward bottom-right
  knifeHand.add(box(5.0, 4.6, 23, sleeveMat, [3.7, -4.0, 15.6], [0.18, 0.26, -0.16]));
  // Wrist cuff & velcro strap
  knifeHand.add(box(4.6, 4.0, 2.8, gloveMat, [1.5, -1.3, 5.2], [0.1, 0.14, -0.1]));
  knifeHand.add(box(4.8, 0.95, 1.3, knuckleMat, [1.5, 0.65, 5.2], [0.1, 0.14, -0.1]));
  // Palm wrapping around right side of tsuka
  knifeHand.add(box(3.4, 4.2, 6.2, gloveMat, [1.45, 0.1, 0.4]));
  knifeHand.add(box(1.1, 4.0, 4.4, knuckleMat, [3.0, 0.2, 0.4]));
  // 4 curled fingers wrapping across the front/left of the tsuka
  for (let i = 0; i < 4; i++) {
    const fz = -2.0 + i * 1.45;
    knifeHand.add(box(2.7, 1.05, 1.15, gloveMat, [-0.1, 1.45 - i * 0.08, fz], [0, 0, 0.18]));
    knifeHand.add(box(1.1, 2.1, 1.0, skinMat, [-1.3, 0.4, fz], [0, 0, -0.15]));
  }
  // Opposing thumb bracing on the top-right near the tsuba
  knifeHand.add(box(1.3, 2.6, 1.4, gloveMat, [-0.85, 1.9, -2.5], [-0.45, 0.15, 0.28]));
  bladePivot.add(knifeHand);

  return { group: g, bladePivot, knifeHand, melee: true };
};

const GUN_BUILDERS: Record<WeaponId, () => GunModel> = {
  awp: buildAwp,
  ak47: buildAk47,
  m4a1: buildM4a1,
  m4a4: buildM4a4,
  deagle: buildDeagle,
  katana: buildKatana,
};

const handSleeveMat = new THREE.MeshStandardMaterial({ color: 0x2b363d, roughness: 0.85, metalness: 0.05 });
const handGloveMat = new THREE.MeshStandardMaterial({ color: 0x1b1e21, roughness: 0.78, metalness: 0.12 });
const handKnuckleMat = new THREE.MeshStandardMaterial({ color: 0x3a4046, roughness: 0.55, metalness: 0.45 });
const handSkinMat = new THREE.MeshStandardMaterial({ color: 0xc99c7c, roughness: 0.72, metalness: 0.02 });

// Stylized tactical gloved left hand (supports forend during normal hold & animates during reload/inspect)
const buildLeftHand = (): THREE.Group => {
  const hand = new THREE.Group();
  hand.visible = true;

  // Forearm sleeve angling back toward bottom-left off-screen
  hand.add(box(5.0, 4.4, 24, handSleeveMat, [-3.1, -2.5, 16.0], [-0.14, -0.22, 0.18]));
  // Wrist cuff / tactical strap
  hand.add(box(4.6, 3.8, 2.6, handGloveMat, [-0.6, -0.5, 4.2], [-0.08, -0.1, 0.1]));
  hand.add(box(4.8, 0.9, 1.2, handKnuckleMat, [-0.6, 1.35, 4.2], [-0.08, -0.1, 0.1]));
  // Palm
  hand.add(box(4.4, 3.2, 5.2, handGloveMat, [0, 0, 0.6]));
  // Hard knuckle guard
  hand.add(box(4.6, 1.1, 1.8, handKnuckleMat, [0, 1.4, -0.9]));
  // Curled fingers gripping upward/forward
  for (let i = 0; i < 4; i++) {
    const fx = -1.5 + i * 1.0;
    hand.add(box(0.85, 2.6, 1.1, handGloveMat, [fx, 1.6, -2.1], [-0.35, 0, 0]));
    hand.add(box(0.8, 1.2, 0.95, handSkinMat, [fx, 2.7, -1.5], [0.5, 0, 0]));
  }
  // Opposing thumb on the inner side
  hand.add(box(1.1, 2.8, 1.4, handGloveMat, [2.35, 0.6, -0.6], [-0.45, 0, -0.35]));
  return hand;
};

// Stylized tactical gloved right hand (permanently grips pistol grip / trigger area)
const buildRightHand = (): THREE.Group => {
  const hand = new THREE.Group();
  // Forearm sleeve angling back toward bottom-right off-screen
  hand.add(box(5.0, 4.4, 24, handSleeveMat, [3.2, -3.4, 15.8], [0.16, 0.22, -0.14]));
  // Wrist cuff / tactical strap
  hand.add(box(4.5, 3.8, 2.6, handGloveMat, [1.4, -1.2, 4.8], [0.08, 0.12, -0.1]));
  hand.add(box(4.7, 0.9, 1.2, handKnuckleMat, [1.4, 0.7, 4.8], [0.08, 0.12, -0.1]));
  // Palm wrapping right side of pistol grip
  hand.add(box(2.8, 4.4, 5.0, handGloveMat, [1.75, 0.0, 0.4]));
  // Outer knuckle armor
  hand.add(box(1.0, 3.8, 3.6, handKnuckleMat, [3.2, 0.1, 0.4]));
  // 3 curled lower fingers wrapping across front of grip
  for (let i = 0; i < 3; i++) {
    const fy = -1.4 + i * 1.15;
    hand.add(box(2.9, 0.95, 1.1, handGloveMat, [0.1, fy, -2.0], [0, 0, 0.12]));
    hand.add(box(1.0, 0.9, 1.0, handSkinMat, [-1.45, fy - 0.1, -1.6], [0, 0, -0.12]));
  }
  // Index trigger finger reaching slightly forward along guard
  hand.add(box(0.85, 0.9, 3.2, handGloveMat, [1.2, 1.9, -2.4], [0.08, -0.16, 0]));
  hand.add(box(0.8, 0.85, 1.3, handSkinMat, [0.85, 2.0, -4.1], [0.1, -0.3, 0]));
  // Opposing thumb wrapped behind grip
  hand.add(box(1.2, 2.6, 1.3, handGloveMat, [-1.35, 1.4, 1.4], [-0.4, 0.2, 0.35]));
  return hand;
};

interface HandGripPreset {
  rightPos: [number, number, number];
  rightRot: [number, number, number];
  leftPos: [number, number, number];
  leftRot: [number, number, number];
}

const HAND_GRIPS: Partial<Record<WeaponId, HandGripPreset>> = {
  awp: {
    rightPos: [0.4, -4.6, 7.6],
    rightRot: [-0.26, 0, 0],
    leftPos: [-0.5, -2.6, -15.5],
    leftRot: [0.16, 0.14, 0.12],
  },
  ak47: {
    rightPos: [0.3, -4.6, 7.0],
    rightRot: [-0.30, 0, 0],
    leftPos: [-0.4, -2.2, -16.8],
    leftRot: [0.18, 0.14, 0.10],
  },
  m4a1: {
    rightPos: [0.3, -4.4, 6.3],
    rightRot: [-0.28, 0, 0],
    leftPos: [-0.5, -1.2, -17.5],
    leftRot: [0.16, 0.16, 0.10],
  },
  m4a4: {
    rightPos: [0.3, -4.4, 6.3],
    rightRot: [-0.28, 0, 0],
    leftPos: [-0.5, -1.4, -17.5],
    leftRot: [0.16, 0.16, 0.10],
  },
  deagle: {
    rightPos: [0.4, -4.8, 2.6],
    rightRot: [-0.22, 0, 0],
    leftPos: [-2.0, -5.2, 1.4],
    leftRot: [0.05, 0.36, 0.24],
  },
};

export const buildGunModel = (id: WeaponId): GunModel => {
  const model = GUN_BUILDERS[id]();
  model.group.position.set(20, -19, -32);
  model.group.rotation.y = -0.04;
  if (!model.melee) {
    const grip = HAND_GRIPS[id] ?? HAND_GRIPS.m4a4!;
    const leftHand = buildLeftHand();
    leftHand.position.set(...grip.leftPos);
    leftHand.rotation.set(...grip.leftRot);
    model.group.add(leftHand);
    model.leftHand = leftHand;
    model.leftHandRest = { pos: grip.leftPos, rot: grip.leftRot };

    const rightHand = buildRightHand();
    rightHand.position.set(...grip.rightPos);
    rightHand.rotation.set(...grip.rightRot);
    model.group.add(rightHand);
    model.rightHand = rightHand;
  }
  applyToonToObject(model.group, 4);
  return model;
};
