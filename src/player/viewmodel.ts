import * as THREE from 'three';
import type { WeaponId } from '../config';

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
  spinPivot?: THREE.Object3D;
  leftHand?: THREE.Group;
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

// Procedural glossy Sapphire Doppler metallic texture (deep cobalt, royal blue, violet & icy-cyan wisps)
const makeSapphireTexture = (): THREE.CanvasTexture => {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const base = ctx.createLinearGradient(0, 0, size, size);
  base.addColorStop(0, '#0c1d9e');
  base.addColorStop(0.28, '#284cff');
  base.addColorStop(0.55, '#6a48ff');
  base.addColorStop(0.78, '#8ecaff');
  base.addColorStop(1, '#1227b8');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  // Soft swirling marble clouds
  for (let i = 0; i < 42; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 18 + Math.random() * 58;
    const grad = ctx.createRadialGradient(x, y, 2, x, y, r);
    const pick = i % 4;
    if (pick === 0) {
      grad.addColorStop(0, 'rgba(215, 240, 255, 0.55)');
      grad.addColorStop(1, 'rgba(130, 195, 255, 0)');
    } else if (pick === 1) {
      grad.addColorStop(0, 'rgba(128, 72, 255, 0.48)');
      grad.addColorStop(1, 'rgba(70, 30, 190, 0)');
    } else if (pick === 2) {
      grad.addColorStop(0, 'rgba(20, 68, 255, 0.55)');
      grad.addColorStop(1, 'rgba(10, 24, 130, 0)');
    } else {
      grad.addColorStop(0, 'rgba(8, 12, 72, 0.45)');
      grad.addColorStop(1, 'rgba(8, 12, 72, 0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle diagonal crystalline streaks for a true Doppler sheen
  ctx.strokeStyle = 'rgba(225, 246, 255, 0.28)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 16; i++) {
    const sx = Math.random() * size;
    const sy = Math.random() * size;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(sx + (Math.random() - 0.5) * 90, sy + (Math.random() - 0.5) * 90, sx + (Math.random() - 0.5) * 140, sy + (Math.random() - 0.5) * 140);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
};

// ---- Karambit | Doppler Sapphire (matches reference silhouette & spins horizontally) ----
const buildKarambit = (): GunModel => {
  const sapphireTex = makeSapphireTexture();
  const sapphireBlade = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: sapphireTex,
    emissive: 0x162fa8,
    emissiveMap: sapphireTex,
    emissiveIntensity: 0.42,
    metalness: 0.9,
    roughness: 0.12,
  });
  const sapphireEdge = new THREE.MeshStandardMaterial({
    color: 0xdff2ff,
    emissive: 0x4ca4ff,
    emissiveIntensity: 0.45,
    metalness: 0.96,
    roughness: 0.08,
  });
  const handleMat = new THREE.MeshStandardMaterial({
    color: 0x43484d,
    roughness: 0.78,
    metalness: 0.12,
  });
  const handleGrooveMat = new THREE.MeshStandardMaterial({
    color: 0x2e3236,
    roughness: 0.85,
    metalness: 0.1,
  });
  const redPinMat = new THREE.MeshStandardMaterial({
    color: 0xd93838,
    emissive: 0x5c0f0f,
    emissiveIntensity: 0.35,
    roughness: 0.35,
    metalness: 0.4,
  });

  const g = new THREE.Group();
  // Pivot at finger ring center so rotating spinPivot.rotation.y spins HORIZONTALLY
  const spinPivot = new THREE.Group();
  spinPivot.position.set(0, -1.5, 4);
  g.add(spinPivot);

  // Inner knife mesh group oriented in XY-plane first, then rotated to face forward along -Z
  const knife = new THREE.Group();
  // Map local +X (pommel->blade) to forward (-Z), local +Y up, thinness along X
  knife.rotation.y = Math.PI / 2;
  // Center finger ring at origin (0, 0, 0) in knife coordinates
  spinPivot.add(knife);

  // 1) Sapphire Doppler finger ring at pommel (0, 0) with pointed outer notch
  const ringShape = new THREE.Shape();
  ringShape.absarc(0, 0, 2.75, 0, Math.PI * 2, false);
  const ringHole = new THREE.Path();
  ringHole.absarc(0, 0, 2.0, 0, Math.PI * 2, true);
  ringShape.holes.push(ringHole);
  const ringGeo = new THREE.ExtrudeGeometry(ringShape, {
    depth: 1.0,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.12,
    bevelSegments: 2,
    curveSegments: 24,
  });
  ringGeo.translate(0, 0, -0.5);
  const ringMesh = new THREE.Mesh(ringGeo, sapphireBlade);
  knife.add(ringMesh);

  // Small pointed tang spike at bottom-rear of the finger ring (matches reference)
  const tangShape = new THREE.Shape();
  tangShape.moveTo(-2.5, -0.9);
  tangShape.lineTo(-2.55, -2.55);
  tangShape.lineTo(-1.1, -2.15);
  tangShape.closePath();
  const tangGeo = new THREE.ExtrudeGeometry(tangShape, { depth: 0.8, bevelEnabled: false });
  tangGeo.translate(0, 0, -0.4);
  knife.add(new THREE.Mesh(tangGeo, sapphireBlade));

  // 2) Sculpted dark-grey polymer handle with 3 deep ergonomic finger grooves
  const handleShape = new THREE.Shape();
  // Start near rear top above finger ring
  handleShape.moveTo(-1.6, 2.25);
  // Sweeping arched backstrap forward toward bolster
  handleShape.bezierCurveTo(1.8, 5.2, 5.6, 9.2, 9.2, 11.4);
  handleShape.lineTo(10.6, 10.6); // angled bolster top
  // Front bolster lip curving into guard
  handleShape.quadraticCurveTo(11.3, 8.2, 12.1, 6.2);
  handleShape.quadraticCurveTo(10.8, 5.2, 9.8, 6.3);
  // Finger groove 1 (index finger)
  handleShape.bezierCurveTo(8.5, 7.6, 6.4, 7.3, 5.9, 5.6);
  // Finger groove 2 (middle finger)
  handleShape.bezierCurveTo(4.7, 5.5, 3.2, 4.7, 3.0, 3.3);
  // Finger groove 3 (ring finger)
  handleShape.bezierCurveTo(1.9, 3.2, 0.7, 2.4, 0.5, 1.3);
  // Join back into top of finger ring
  handleShape.quadraticCurveTo(-0.3, 2.0, -1.6, 2.25);

  const handleGeo = new THREE.ExtrudeGeometry(handleShape, {
    depth: 1.55,
    bevelEnabled: true,
    bevelThickness: 0.24,
    bevelSize: 0.16,
    bevelSegments: 2,
    curveSegments: 20,
  });
  handleGeo.translate(0, 0, -0.775);
  knife.add(new THREE.Mesh(handleGeo, handleMat));

  // Subtle recessed dark-grey grip texture panel & red pivot pin dot near bolster
  const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 2.15, 10), redPinMat);
  pin.rotation.x = Math.PI / 2;
  pin.position.set(10.4, 9.25, 0);
  knife.add(pin);

  // Jimping notches along upper thumb spine & rear tail
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const jx = 7.4 + t * 2.1;
    const jy = 10.6 + t * 1.1;
    knife.add(box(0.32, 0.48, 1.65, handleGrooveMat, [jx, jy, 0], [0, 0, -0.52]));
  }
  for (let i = 0; i < 4; i++) {
    const t = i / 3;
    const jx = -1.35 + t * 1.2;
    const jy = 2.6 + t * 1.65;
    knife.add(box(0.34, 0.42, 1.65, handleGrooveMat, [jx, jy, 0], [0, 0, -0.65]));
  }

  // 3) Smooth crescent Sapphire Doppler talon blade (ExtrudeGeometry)
  const bladeShape = new THREE.Shape();
  // Start at upper bolster junction
  bladeShape.moveTo(9.8, 10.5);
  // Sweeping outer curved spine to razor tip
  bladeShape.bezierCurveTo(15.2, 13.6, 22.8, 12.6, 27.6, 6.9);
  // Razor-sharp inner concave edge returning to lower bolster
  bladeShape.bezierCurveTo(22.2, 9.4, 15.8, 9.3, 11.4, 6.4);
  bladeShape.quadraticCurveTo(10.4, 8.2, 9.8, 10.5);

  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.48,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.1,
    bevelSegments: 2,
    curveSegments: 28,
  });
  bladeGeo.translate(0, 0, -0.24);
  knife.add(new THREE.Mesh(bladeGeo, sapphireBlade));

  // Bright icy-cyan sharpened inner edge bevel highlight
  const edgePts: THREE.Vector3[] = [];
  const edgeCurve = new THREE.CubicBezierCurve(
    new THREE.Vector2(27.5, 6.95),
    new THREE.Vector2(22.1, 9.45),
    new THREE.Vector2(15.8, 9.35),
    new THREE.Vector2(11.45, 6.48),
  );
  for (const p of edgeCurve.getPoints(20)) edgePts.push(new THREE.Vector3(p.x, p.y, 0));
  const edgeTube = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(edgePts), 22, 0.12, 6, false),
    sapphireEdge,
  );
  knife.add(edgeTube);

  return { group: g, spinPivot, melee: true };
};

const GUN_BUILDERS: Record<WeaponId, () => GunModel> = {
  awp: buildAwp,
  ak47: buildAk47,
  m4a1: buildM4a1,
  m4a4: buildM4a4,
  deagle: buildDeagle,
  karambit: buildKarambit,
};

// Stylized tactical gloved left hand used during reload animations
const buildLeftHand = (): THREE.Group => {
  const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x2b363d, roughness: 0.85, metalness: 0.05 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0x1b1e21, roughness: 0.78, metalness: 0.12 });
  const knuckleMat = new THREE.MeshStandardMaterial({ color: 0x3a4046, roughness: 0.55, metalness: 0.45 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xc99c7c, roughness: 0.72, metalness: 0.02 });

  const hand = new THREE.Group();
  hand.visible = false;

  // Forearm sleeve angling back toward bottom-left off-screen
  hand.add(box(5.0, 4.4, 16, sleeveMat, [-2.2, -1.6, 12.2], [-0.14, -0.22, 0.18]));
  // Wrist cuff / tactical strap
  hand.add(box(4.6, 3.8, 2.6, gloveMat, [-0.6, -0.5, 4.2], [-0.08, -0.1, 0.1]));
  hand.add(box(4.8, 0.9, 1.2, knuckleMat, [-0.6, 1.35, 4.2], [-0.08, -0.1, 0.1]));
  // Palm
  hand.add(box(4.4, 3.2, 5.2, gloveMat, [0, 0, 0.6]));
  // Hard knuckle guard
  hand.add(box(4.6, 1.1, 1.8, knuckleMat, [0, 1.4, -0.9]));
  // Curled fingers gripping upward/forward
  for (let i = 0; i < 4; i++) {
    const fx = -1.5 + i * 1.0;
    hand.add(box(0.85, 2.6, 1.1, gloveMat, [fx, 1.6, -2.1], [-0.35, 0, 0]));
    hand.add(box(0.8, 1.2, 0.95, skinMat, [fx, 2.7, -1.5], [0.5, 0, 0]));
  }
  // Opposing thumb on the inner side
  hand.add(box(1.1, 2.8, 1.4, gloveMat, [2.35, 0.6, -0.6], [-0.45, 0, -0.35]));
  return hand;
};

export const buildGunModel = (id: WeaponId): GunModel => {
  const model = GUN_BUILDERS[id]();
  model.group.position.set(20, -19, -32);
  model.group.rotation.y = -0.04;
  if (!model.melee) {
    const leftHand = buildLeftHand();
    model.group.add(leftHand);
    model.leftHand = leftHand;
  }
  return model;
};
