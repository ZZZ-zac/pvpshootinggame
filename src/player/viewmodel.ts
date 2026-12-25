import * as THREE from 'three';
import type { WeaponId } from '../config';

export interface GunModel {
  group: THREE.Group;
  bolt?: THREE.Mesh;
  magazine?: THREE.Mesh;
  magRestPos?: THREE.Vector3;
  magRestRot?: THREE.Euler;
  slide?: THREE.Mesh;
  slideRestZ?: number;
}

const steel = new THREE.MeshStandardMaterial({ color: 0x111719, roughness: 0.5, metalness: 0.55 });
const chrome = new THREE.MeshStandardMaterial({ color: 0xaab2b8, roughness: 0.28, metalness: 0.85 });
const green = new THREE.MeshStandardMaterial({ color: 0x344538, roughness: 0.72, metalness: 0.18 });
const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2a, roughness: 0.85, metalness: 0.05 });
const polymer = new THREE.MeshStandardMaterial({ color: 0x2a2e30, roughness: 0.6, metalness: 0.35 });
const magazineMat = new THREE.MeshStandardMaterial({ color: 0x3a3f42, roughness: 0.55, metalness: 0.5 });

const box = (w: number, h: number, d: number, material: THREE.Material, position: [number, number, number], rotation: [number, number, number] = [0, 0, 0]): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(...position);
  mesh.rotation.set(...rotation);
  return mesh;
};

const cylinder = (radiusTop: number, radiusBottom: number, length: number, material: THREE.Material, position: [number, number, number], rotation: [number, number, number], segments = 12): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, length, segments), material);
  mesh.position.set(...position);
  mesh.rotation.set(...rotation);
  return mesh;
};

const buildAwp = (): GunModel => {
  const group = new THREE.Group();
  const add = (mesh: THREE.Mesh): THREE.Mesh => {
    mesh.castShadow = false;
    group.add(mesh);
    return mesh;
  };
  add(box(7, 7, 34, green, [0, 0, -8]));
  const mag = add(box(5, 10, 9, steel, [0, -7, 2], [-0.18, 0, 0]));
  add(box(8, 5, 15, green, [0, 1, 10], [0.12, 0, 0]));
  add(cylinder(1.4, 1.7, 42, steel, [0, 1, -35], [Math.PI / 2, 0, 0]));
  add(cylinder(3, 3, 19, steel, [0, 6, -10], [Math.PI / 2, 0, 0], 16));
  add(cylinder(4, 4, 3, steel, [0, 6, -20], [Math.PI / 2, 0, 0], 16));
  const bolt = add(cylinder(1, 1, 7, steel, [4, 1, 1], [0, 0, Math.PI / 2], 8));
  return {
    group,
    bolt,
    magazine: mag,
    magRestPos: mag.position.clone(),
    magRestRot: mag.rotation.clone(),
  };
};

const buildAk47 = (): GunModel => {
  const group = new THREE.Group();
  const add = (mesh: THREE.Mesh): THREE.Mesh => {
    mesh.castShadow = false;
    group.add(mesh);
    return mesh;
  };
  add(box(6, 8, 34, steel, [0, 0, -6]));
  add(cylinder(1.2, 1.4, 40, steel, [0, 2, -34], [Math.PI / 2, 0, 0]));
  add(box(7, 7, 18, wood, [0, -4, 2]));
  add(box(7, 8, 14, wood, [0, -2, -22], [-0.25, 0, 0]));
  const mag = add(box(6, 10, 7, magazineMat, [0, -8, 5], [0.45, 0, 0]));
  add(box(4, 6, 4, steel, [0, 6, -28]));
  return {
    group,
    magazine: mag,
    magRestPos: mag.position.clone(),
    magRestRot: mag.rotation.clone(),
  };
};

const buildM4a1 = (): GunModel => {
  const group = new THREE.Group();
  const add = (mesh: THREE.Mesh): THREE.Mesh => {
    mesh.castShadow = false;
    group.add(mesh);
    return mesh;
  };
  add(box(6, 8, 30, polymer, [0, 0, -4]));
  add(cylinder(1.1, 1.3, 34, steel, [0, 2, -32], [Math.PI / 2, 0, 0]));
  add(box(5, 8, 16, polymer, [0, -1, -20], [-0.2, 0, 0]));
  const mag = add(box(5, 10, 7, magazineMat, [0, -7, 2], [0.4, 0, 0]));
  add(box(6, 4, 10, polymer, [0, 5, -14]));
  return {
    group,
    magazine: mag,
    magRestPos: mag.position.clone(),
    magRestRot: mag.rotation.clone(),
  };
};

const buildM4a4 = (): GunModel => {
  const group = new THREE.Group();
  const add = (mesh: THREE.Mesh): THREE.Mesh => {
    mesh.castShadow = false;
    group.add(mesh);
    return mesh;
  };
  // Receiver & flat-top rail
  add(box(6.2, 8.2, 31, polymer, [0, 0, -4]));
  add(box(3.2, 1.4, 14, steel, [0, 4.8, -8]));
  // Handguard & unsuppressed barrel (shorter profile than M4A1-S)
  add(box(6.4, 6.2, 15, steel, [0, 0.8, -19]));
  add(cylinder(1.15, 1.35, 16, steel, [0, 1.8, -32], [Math.PI / 2, 0, 0]));
  // Front sight triangle & flash hider
  add(box(1.4, 5.2, 2.2, steel, [0, 4.4, -27]));
  add(cylinder(1.45, 1.45, 3.2, steel, [0, 1.8, -40], [Math.PI / 2, 0, 0], 8));
  // Buttstock & 30-round STANAG magazine
  add(box(5.4, 7.6, 12, polymer, [0, -0.4, 14]));
  const mag = add(box(5.2, 11.2, 7.2, magazineMat, [0, -7.8, 2.2], [0.36, 0, 0]));
  return {
    group,
    magazine: mag,
    magRestPos: mag.position.clone(),
    magRestRot: mag.rotation.clone(),
  };
};

const buildDeagle = (): GunModel => {
  const group = new THREE.Group();
  const add = (mesh: THREE.Mesh): THREE.Mesh => {
    mesh.castShadow = false;
    group.add(mesh);
    return mesh;
  };
  // Heavy brushed-chrome Desert Eagle slide & triangular barrel profile
  const slide = add(box(4.6, 5.2, 20, chrome, [0, 3.2, -6]));
  add(box(4.2, 2.2, 11, chrome, [0, 1.2, -11]));
  add(box(3.8, 2.2, 15, steel, [0, -0.5, -5]));
  // Grip angled slightly forward
  add(box(3.9, 10.5, 5.8, polymer, [0, -5.8, 2.6], [-0.24, 0, 0]));
  // Removable magazine seated inside the grip
  const mag = add(box(3.0, 9.2, 4.4, magazineMat, [0, -6.2, 2.7], [-0.24, 0, 0]));
  // Front & rear iron sights
  add(box(1.0, 1.4, 1.2, steel, [0, 6.2, -14.8]));
  add(box(2.6, 1.3, 1.2, steel, [0, 6.1, 3.0]));
  // Barrel bore
  add(cylinder(1.1, 1.1, 2.0, steel, [0, 3.6, -16.2], [Math.PI / 2, 0, 0], 10));
  return {
    group,
    slide,
    slideRestZ: slide.position.z,
    magazine: mag,
    magRestPos: mag.position.clone(),
    magRestRot: mag.rotation.clone(),
  };
};

export const buildGunModel = (id: WeaponId): GunModel => {
  const model =
    id === 'awp' ? buildAwp()
      : id === 'ak47' ? buildAk47()
        : id === 'm4a1' ? buildM4a1()
          : id === 'm4a4' ? buildM4a4()
            : buildDeagle();
  model.group.position.set(20, -19, -32);
  model.group.rotation.y = -0.04;
  return model;
};
