import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { applyToonToObject, toToonMaterial } from '../render/toon';
import { loadAsteriaMaps, registerAsteriaMaterial } from '../render/asteriaMaps';
import type { WeaponId } from '../config';
import { CharacterAnimator } from '../animation/CharacterAnimator';

/** Horizontal world units per single footstep (half gait cycle, π rad). */
export const STEP_UNITS = 42;

/** Asteria Winter GLB is in meters (~1.73m tall, eyes at 1.631m) -> scale 40 matches CS2 64u eye height. */
const ASTERIA_SCALE = 40;

/** Reference model path with cache-busting query so browsers load the newly packed morph+texture GLB. */
const ASTERIA_GLB_URL = './models/asteria_winter.glb?v=3';

/** Morph target indices baked into Asteria_Face mesh (matches KEEP_TARGETS in packer). */
const MORPH = {
  BLINK: 0,      // まばたき
  WINK_L: 1,     // ウィンク
  WINK_R: 2,     // ウィンク右
  SMILE_EYE: 3,  // 笑い
  JITO_EYE: 4,   // じと目 (focused)
  ANGRY: 5,      // 怒り
  TROUBLED: 6,   // 困る (hit/flinch)
  SURPRISED: 7,  // びっくり
  BLUSH: 8,      // 照れ
  MOUTH_A: 9,    // あ
  MOUTH_SMILE: 10, // 口角上げ
  PUPIL_SMALL: 11, // 瞳小
} as const;

interface BoneFrame {
  bone: THREE.Bone;
  restLocalQ: THREE.Quaternion;
  restWorldQ: THREE.Quaternion;
  invRestWorldQ: THREE.Quaternion;
}

/** 2nd-order spring-damper state for PostPhysics cloth/hair/ribbon chains (ABP_PostPhysics). */
interface SpringState {
  rx: number;
  rz: number;
  vx: number;
  vz: number;
}

/** Per-weapon third-person anchor offset table (BP_PlayerTPWeaponOffset pattern). */
const TP_WEAPON_OFFSETS: Record<WeaponId, { x: number; y: number; z: number; yaw: number }> = {
  awp: { x: 0.4, y: 0.9, z: -7.5, yaw: -0.09 },
  ak47: { x: 0.3, y: 0.8, z: -6.2, yaw: -0.08 },
  m4a1: { x: 0.3, y: 0.8, z: -6.4, yaw: -0.08 },
  m4a4: { x: 0.3, y: 0.8, z: -6.2, yaw: -0.08 },
  deagle: { x: 0.2, y: 0.5, z: -4.2, yaw: -0.04 },
};

/** Per-weapon DigitRig finger curl offsets (FingerSurface_* pattern). */
const FINGER_SURFACE_OFFSETS: Record<WeaponId, { curlL: number; curlR: number; thumb: number }> = {
  awp: { curlL: 0.56, curlR: 0.68, thumb: 0.42 },
  ak47: { curlL: 0.58, curlR: 0.70, thumb: 0.44 },
  m4a1: { curlL: 0.54, curlR: 0.66, thumb: 0.40 },
  m4a4: { curlL: 0.55, curlR: 0.67, thumb: 0.41 },
  deagle: { curlL: 0.48, curlR: 0.74, thumb: 0.38 },
};

/** Separate idle vs moving spring profiles (Asteria_Hair_Idle / Asteria_Hair_Move). */
const HAIR_IDLE_SPRING = { stiffness: 28, damping: 6.2 };
const HAIR_MOVE_SPRING = { stiffness: 46, damping: 8.4 };
const CAPE_SPRING = { stiffness: 32, damping: 6.8 };
const CLOTH_SPRING = { stiffness: 42, damping: 7.5 };
const CHEST_SPRING = { stiffness: 68, damping: 8.2 };

const FINGER_SCALE = [0.82, 1.0, 1.12, 1.22];

export interface CheyanneBones {
  pelvis?: THREE.Bone;
  spine1?: THREE.Bone;
  spine2?: THREE.Bone;
  neck?: THREE.Bone;
  head?: THREE.Bone;
  clavicleL?: THREE.Bone;
  clavicleR?: THREE.Bone;
  thighL?: THREE.Bone;
  calfL?: THREE.Bone;
  footL?: THREE.Bone;
  ballL?: THREE.Bone;
  thighR?: THREE.Bone;
  calfR?: THREE.Bone;
  footR?: THREE.Bone;
  ballR?: THREE.Bone;
  upperarmL?: THREE.Bone;
  lowerarmL?: THREE.Bone;
  handL?: THREE.Bone;
  upperarmR?: THREE.Bone;
  lowerarmR?: THREE.Bone;
  handR?: THREE.Bone;
  eyeL?: THREE.Bone;
  eyeR?: THREE.Bone;
  hairBack: THREE.Bone[];
  hairSideL: THREE.Bone[];
  hairSideR: THREE.Bone[];
  bangs: THREE.Bone[];
  capeL: THREE.Bone[];
  capeR: THREE.Bone[];
  skirtRoots: THREE.Bone[];
  jacketRoots: THREE.Bone[];
  topRoots: THREE.Bone[];
  pifengRoots: THREE.Bone[];
  collarRoots: THREE.Bone[];
  tapeRoots: THREE.Bone[];
  chestL?: THREE.Bone;
  chestR?: THREE.Bone;
  fingersL: THREE.Bone[];
  fingersR: THREE.Bone[];
  thumbsL: THREE.Bone[];
  thumbsR: THREE.Bone[];
}

export interface CheyannePose {
  time: number;
  dt?: number;
  moveFactor: number;
  fwdFactor: number;
  strafeFactor: number;
  stride: number;
  movePhase?: number;
  airborne: boolean;
  vy?: number;
  turnRate?: number;
  landDip: number;
  hitFlinch: number;
  aimPitch?: number;
  crouch?: number;
  holdingGun?: boolean;
  weaponId?: WeaponId;
  fireKick?: number;
  reloadProgress?: number;
  phaseOffset?: number;
}

export interface CheyanneDetailInput {
  timeMs: number;
  dt: number;
  moveFactor: number;
  airborne: boolean;
  hitFlinch: number;
  aimPitch: number;
  holdingGun: boolean;
  weaponId: WeaponId;
  fireKick: number;
  /** True when the local TPV shoulder/hand mount already owns weapon position and rotation. */
  weaponPoseExternallyDriven?: boolean;
  phaseOffset?: number;
}

export interface CheyanneInstance {
  root: THREE.Group;
  meshes: THREE.SkinnedMesh[];
  bones: CheyanneBones;
  rifle: THREE.Group | null;
  animator?: CharacterAnimator;
  updatePose: (pose: CheyannePose) => void;
  /** Non-conflicting FaceMotion (12 morphs), DigitRig finger curl, and TP weapon sync for CharacterAnimator-owned characters. */
  updateAnimatorDetails: (input: CheyanneDetailInput) => void;
  setFlashMaterial: (flashMat: THREE.Material | null) => void;
}

let templateScene: THREE.Group | null = null;
let loadPromise: Promise<THREE.Group | null> | null = null;
const readyListeners: Array<() => void> = [];

const rifleDarkMat = new THREE.MeshStandardMaterial({ color: 0x1e2429, roughness: 0.48, metalness: 0.62 });
const rifleAccentMat = new THREE.MeshStandardMaterial({ color: 0x3b4248, roughness: 0.58, metalness: 0.42 });
const awpOliveMat = new THREE.MeshStandardMaterial({ color: 0x4e5e41, roughness: 0.68, metalness: 0.12 });
const akWoodMat = new THREE.MeshStandardMaterial({ color: 0x7c4d2b, roughness: 0.72, metalness: 0.08 });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xcfd6dc, roughness: 0.25, metalness: 0.85 });

const addBox = (g: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, rx = 0): THREE.Mesh => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  if (rx !== 0) m.rotation.x = rx;
  g.add(m);
  return m;
};

const addCyl = (g: THREE.Group, rt: number, rb: number, len: number, x: number, y: number, z: number, mat: THREE.Material, seg = 8): THREE.Mesh => {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, len, seg), mat);
  m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z);
  g.add(m);
  return m;
};

const finalizeWeaponMesh = (g: THREE.Group): THREE.Group => {
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });
  applyToonToObject(g, 4);
  return g;
};

const createTpvWeapons = (): Record<WeaponId, THREE.Group> => {
  const awp = new THREE.Group();
  addBox(awp, 2.7, 4.4, 21, 0, 1.5, -5.5, awpOliveMat);
  addBox(awp, 2.3, 3.0, 16, 0, 1.4, -20.5, awpOliveMat);
  addBox(awp, 2.4, 4.6, 13.5, 0, 1.0, 10.5, awpOliveMat);
  addBox(awp, 1.7, 5.2, 2.6, 0, -2.1, -0.5, rifleDarkMat, 0.28);
  addBox(awp, 1.7, 5.0, 4.4, 0, -2.2, -10.0, rifleDarkMat);
  addCyl(awp, 0.56, 0.64, 25, 0, 2.1, -39, rifleDarkMat);
  addBox(awp, 1.6, 1.5, 3.2, 0, 2.1, -52, rifleDarkMat);
  addCyl(awp, 1.45, 1.35, 14.5, 0, 5.2, -6.5, rifleDarkMat, 10);
  addBox(awp, 1.2, 1.8, 7.0, 0, 3.9, -6.5, rifleAccentMat);

  const ak47 = new THREE.Group();
  addBox(ak47, 2.6, 4.0, 18.5, 0, 1.4, -5.0, rifleDarkMat);
  addBox(ak47, 2.3, 3.2, 12.0, 0, 1.2, -18.5, akWoodMat);
  addBox(ak47, 2.2, 4.2, 12.0, 0, 0.7, 9.5, akWoodMat, -0.1);
  addBox(ak47, 1.7, 5.2, 2.6, 0, -2.2, -0.5, akWoodMat, 0.3);
  addBox(ak47, 1.6, 5.2, 3.4, 0, -2.6, -9.8, rifleAccentMat, -0.22);
  addBox(ak47, 1.6, 4.2, 3.2, 0, -6.2, -11.4, rifleAccentMat, -0.42);
  addCyl(ak47, 0.45, 0.52, 15, 0, 1.7, -30.5, rifleDarkMat);
  addCyl(ak47, 0.5, 0.5, 10, 0, 3.0, -19.5, rifleDarkMat);

  const m4a1 = new THREE.Group();
  addBox(m4a1, 2.4, 3.8, 17.5, 0, 1.4, -5.0, rifleDarkMat);
  addBox(m4a1, 2.1, 2.7, 13.0, 0, 1.5, -19.0, rifleAccentMat);
  addBox(m4a1, 1.9, 3.8, 10.5, 0, 1.2, 9.0, rifleDarkMat);
  addBox(m4a1, 1.6, 4.8, 2.4, 0, -1.9, -0.4, rifleDarkMat, 0.28);
  addBox(m4a1, 1.4, 5.2, 3.0, 0, -2.4, -9.5, rifleAccentMat, -0.1);
  addBox(m4a1, 1.1, 1.4, 8.5, 0, 3.9, -5.5, rifleDarkMat);
  addCyl(m4a1, 0.9, 0.9, 13.5, 0, 1.6, -34.0, rifleDarkMat, 10);

  const m4a4 = new THREE.Group();
  addBox(m4a4, 2.5, 4.0, 18.0, 0, 1.4, -5.0, rifleAccentMat);
  addBox(m4a4, 2.5, 3.0, 13.0, 0, 1.4, -19.0, rifleDarkMat);
  addBox(m4a4, 2.0, 4.0, 11.0, 0, 1.2, 9.0, rifleDarkMat);
  addBox(m4a4, 1.6, 5.0, 2.5, 0, -2.0, -0.4, rifleDarkMat, 0.28);
  addBox(m4a4, 1.5, 6.0, 3.3, 0, -2.7, -9.8, rifleAccentMat, -0.18);
  addCyl(m4a4, 0.45, 0.5, 11.5, 0, 1.6, -30.5, rifleDarkMat);
  addCyl(m4a4, 0.95, 0.95, 6.0, 0, 4.1, -6.0, rifleDarkMat, 8);

  const deagle = new THREE.Group();
  addBox(deagle, 2.0, 2.7, 13.5, 0, 2.4, -6.5, chromeMat);
  addBox(deagle, 1.8, 1.5, 9.5, 0, 0.8, -5.0, rifleDarkMat);
  addBox(deagle, 1.6, 5.2, 3.0, 0, -1.8, -0.5, rifleDarkMat, 0.34);

  return {
    awp: finalizeWeaponMesh(awp),
    ak47: finalizeWeaponMesh(ak47),
    m4a1: finalizeWeaponMesh(m4a1),
    m4a4: finalizeWeaponMesh(m4a4),
    deagle: finalizeWeaponMesh(deagle),
  };
};

export const ensureCheyanneLoaded = (): Promise<THREE.Group | null> => {
  if (templateScene) return Promise.resolve(templateScene);
  if (loadPromise) return loadPromise;
  const loader = new GLTFLoader();
  loadPromise = new Promise<THREE.Group | null>((resolve) => {
    loader.load(
      ASTERIA_GLB_URL,
      (gltf) => {
        const root = gltf.scene;
        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = false;
            obj.receiveShadow = false;
            obj.frustumCulled = false;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            const firstName = mats[0]?.name || '';
            if (firstName === 'M_Hidden' || firstName === 'M_PMX_Emotions') {
              obj.visible = false;
              return;
            }
            const converted = mats.map((mat) => {
              if (mat instanceof THREE.MeshStandardMaterial) {
                const name = mat.name || '';
                if (name === 'M_Hidden' || name === 'M_PMX_Emotions') {
                  mat.transparent = true;
                  mat.opacity = 0;
                  mat.depthWrite = false;
                  return mat;
                }
                if (
                  mat.alphaTest > 0 ||
                  mat.transparent ||
                  name.includes('eyelash') ||
                  name.includes('eyenewadd') ||
                  name.includes('ubertrans') ||
                  name.includes('Double')
                ) {
                  mat.side = THREE.DoubleSide;
                  if (name.includes('eyenewadd') || name.includes('ubertrans')) {
                    mat.transparent = true;
                    mat.depthWrite = false;
                    mat.polygonOffset = true;
                    mat.polygonOffsetFactor = -1;
                    mat.polygonOffsetUnits = -2;
                  } else if (mat.alphaTest > 0) {
                    mat.alphaTest = 0.4;
                  }
                }
                if (name.includes('hairuber')) {
                  mat.side = THREE.DoubleSide;
                }
                const isUnlitDetail =
                  name.includes('eyenew') ||
                  name.includes('eyelash') ||
                  name.includes('Emotions');
                const isFaceOrSkin =
                  name.includes('faceuber') ||
                  name.includes('skinuber') ||
                  name.includes('body_d');
                const conv = toToonMaterial(mat, {
                  unlit: isUnlitDetail,
                  softFaceRamp: isFaceOrSkin,
                  anisotropy: 4,
                });
                // WP 4.1: queue ReadyOrNot/ _n / _rmo / hair _spc / GF2 ramp binding.
                registerAsteriaMaterial(name, conv);
                return conv;
              }
              return mat;
            });
            obj.material = Array.isArray(obj.material) ? converted : converted[0];
          }
        });
        templateScene = root;
        for (const cb of readyListeners.splice(0)) cb();
        resolve(templateScene);
      },
      undefined,
      (err) => {
        console.warn(`[AsteriaWinter] Failed to load ${ASTERIA_GLB_URL}:`, err);
        resolve(null);
      },
    );
  });
  return loadPromise;
};

export const onCheyanneReady = (cb: () => void): void => {
  if (templateScene) cb();
  else {
    readyListeners.push(cb);
    void ensureCheyanneLoaded();
  }
};

export const isCheyanneLoaded = (): boolean => templateScene !== null;

const findBone = (map: Map<string, THREE.Bone>, ...names: string[]): THREE.Bone | undefined => {
  for (const name of names) {
    const b = map.get(name);
    if (b) return b;
  }
  return undefined;
};

const findBones = (map: Map<string, THREE.Bone>, names: string[]): THREE.Bone[] => {
  const out: THREE.Bone[] = [];
  for (const name of names) {
    const b = map.get(name);
    if (b) out.push(b);
  }
  return out;
};

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};
const damp = (cur: number, target: number, lambda: number, dt: number): number =>
  cur + (target - cur) * (1 - Math.exp(-lambda * dt));

const stepSpring = (
  state: SpringState,
  targetX: number,
  targetZ: number,
  stiffness: number,
  damping: number,
  dt: number,
): void => {
  const ax = (targetX - state.rx) * stiffness - state.vx * damping;
  const az = (targetZ - state.rz) * stiffness - state.vz * damping;
  state.vx += ax * dt;
  state.vz += az * dt;
  state.rx += state.vx * dt;
  state.rz += state.vz * dt;
};

const _eulerTmp = new THREE.Euler(0, 0, 0, 'YXZ');
const _qDelta = new THREE.Quaternion();
const _qTmp = new THREE.Quaternion();

const captureFrame = (bone: THREE.Bone | undefined): BoneFrame | null => {
  if (!bone) return null;
  const restLocalQ = bone.quaternion.clone();
  const restWorldQ = new THREE.Quaternion();
  bone.getWorldQuaternion(restWorldQ);
  const invRestWorldQ = restWorldQ.clone().invert();
  return { bone, restLocalQ, restWorldQ, invRestWorldQ };
};

/**
 * Applies a rotation delta expressed in unrotated model space (+X left, +Y up, +Z forward),
 * converting cleanly through the bone's rest orientation so UE's -90° root rotation and diagonal
 * A-pose arm quaternions never cause flipped joints.
 */
const applyModelDelta = (frame: BoneFrame | null, rx: number, ry: number, rz: number): void => {
  if (!frame) return;
  _eulerTmp.set(rx, ry, rz, 'YXZ');
  _qDelta.setFromEuler(_eulerTmp);
  _qTmp.copy(frame.invRestWorldQ).multiply(_qDelta).multiply(frame.restWorldQ);
  frame.bone.quaternion.copy(frame.restLocalQ).multiply(_qTmp);
};

const FINGER_NAMES_L = [
  'index_01_l', 'index_02_l', 'index_03_l',
  'middle_01_l', 'middle_02_l', 'middle_03_l',
  'ring_01_l', 'ring_02_l', 'ring_03_l',
  'pinky_01_l', 'pinky_02_l', 'pinky_03_l',
];
const FINGER_NAMES_R = [
  'index_01_r', 'index_02_r', 'index_03_r',
  'middle_01_r', 'middle_02_r', 'middle_03_r',
  'ring_01_r', 'ring_02_r', 'ring_03_r',
  'pinky_01_r', 'pinky_02_r', 'pinky_03_r',
];
const THUMB_NAMES_L = ['thumb_01_l', 'thumb_02_l'];
const THUMB_NAMES_R = ['thumb_01_r', 'thumb_02_r'];

export const instantiateCheyanne = (): CheyanneInstance | null => {
  if (!templateScene) return null;
  const cloned = SkeletonUtils.clone(templateScene) as THREE.Group;
  cloned.rotation.y = 0;
  cloned.scale.setScalar(1);
  cloned.updateMatrixWorld(true);

  const root = new THREE.Group();
  root.add(cloned);

  const boneMap = new Map<string, THREE.Bone>();
  const meshes: THREE.SkinnedMesh[] = [];
  const morphMeshes: THREE.SkinnedMesh[] = [];
  const savedMaterials = new Map<THREE.SkinnedMesh, THREE.Material | THREE.Material[]>();
  let isFlashing = false;

  cloned.traverse((obj) => {
    if (obj instanceof THREE.Bone) {
      if (!boneMap.has(obj.name)) boneMap.set(obj.name, obj);
    } else if (obj instanceof THREE.SkinnedMesh) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.frustumCulled = false;
      if (obj.visible) {
        meshes.push(obj);
        savedMaterials.set(obj, obj.material);
        if (obj.morphTargetInfluences && obj.morphTargetInfluences.length >= 12) {
          morphMeshes.push(obj);
        }
      }
    }
  });

  const bones: CheyanneBones = {
    pelvis: findBone(boneMap, 'pelvis'),
    spine1: findBone(boneMap, 'spine_01'),
    spine2: findBone(boneMap, 'spine_02'),
    neck: findBone(boneMap, 'neck_01'),
    head: findBone(boneMap, 'head'),
    clavicleL: findBone(boneMap, 'clavicle_l'),
    clavicleR: findBone(boneMap, 'clavicle_r'),
    thighL: findBone(boneMap, 'thigh_l'),
    calfL: findBone(boneMap, 'calf_l'),
    footL: findBone(boneMap, 'foot_l'),
    ballL: findBone(boneMap, 'ball_l'),
    thighR: findBone(boneMap, 'thigh_r'),
    calfR: findBone(boneMap, 'calf_r'),
    footR: findBone(boneMap, 'foot_r'),
    ballR: findBone(boneMap, 'ball_r'),
    upperarmL: findBone(boneMap, 'upperarm_l'),
    lowerarmL: findBone(boneMap, 'lowerarm_l'),
    handL: findBone(boneMap, 'hand_l'),
    upperarmR: findBone(boneMap, 'upperarm_r'),
    lowerarmR: findBone(boneMap, 'lowerarm_r'),
    handR: findBone(boneMap, 'hand_r'),
    eyeL: findBone(boneMap, 'eye_l'),
    eyeR: findBone(boneMap, 'eye_r'),
    hairBack: findBones(boneMap, [
      'Hair_MB01', 'Hair_MB02', 'Hair_MB03', 'Hair_MB04', 'Hair_MB06', 'Hair_MB07',
      'Hair_RB01', 'Hair_RB02', 'Hair_RB03', 'Hair_RB04',
      'Hair_LB01', 'Hair_LB02', 'Hair_LB03', 'Hair_LB04',
    ]),
    hairSideL: findBones(boneMap, ['Hair_L01', 'Hair_L02', 'Hair_L03', 'Hair_L04']),
    hairSideR: findBones(boneMap, ['Hair_R01', 'Hair_R02', 'Hair_R03', 'Hair_R04']),
    bangs: findBones(boneMap, ['Bangs_RF01', 'Bangs_MF08', 'Bangs_MF04', 'Bangs_MF01', 'Bangs_LF01']),
    capeL: findBones(boneMap, ['CapeL1', 'CapeL2', 'CapeL3', 'CapeL4', 'CapeL5', 'CapeL6', 'CapeL7', 'CapeL8', 'CapeL9']),
    capeR: findBones(boneMap, ['CapeR1', 'CapeR2', 'CapeR3', 'CapeR4', 'CapeR5', 'CapeR6', 'CapeR7', 'CapeR8', 'CapeR9']),
    skirtRoots: Array.from({ length: 18 }, (_, i) => boneMap.get(`Skirt_0_${i}`)).filter((b): b is THREE.Bone => Boolean(b)),
    jacketRoots: Array.from({ length: 20 }, (_, i) => boneMap.get(`Jacket_0_${i}`)).filter((b): b is THREE.Bone => Boolean(b)),
    topRoots: Array.from({ length: 16 }, (_, i) => boneMap.get(`Top_0_${i}`)).filter((b): b is THREE.Bone => Boolean(b)),
    pifengRoots: findBones(boneMap, ['Pifeng_L01', 'Pifeng_R01', 'Pifeng_MF01', 'Pifeng_MB01']),
    collarRoots: findBones(boneMap, ['Cloth_RF070', 'Cloth_R070', 'Cloth_MB070', 'Cloth_LF070', 'Cloth_L070']),
    tapeRoots: findBones(boneMap, ['Tape_MF01']),
    chestL: findBone(boneMap, 'Chest_L'),
    chestR: findBone(boneMap, 'Chest_R'),
    fingersL: findBones(boneMap, FINGER_NAMES_L),
    fingersR: findBones(boneMap, FINGER_NAMES_R),
    thumbsL: findBones(boneMap, THUMB_NAMES_L),
    thumbsR: findBones(boneMap, THUMB_NAMES_R),
  };

  // Capture rest frames strictly in identity model space (+X left, +Y up, +Z forward)
  const f = {
    pelvis: captureFrame(bones.pelvis),
    spine1: captureFrame(bones.spine1),
    spine2: captureFrame(bones.spine2),
    neck: captureFrame(bones.neck),
    head: captureFrame(bones.head),
    clavicleL: captureFrame(bones.clavicleL),
    clavicleR: captureFrame(bones.clavicleR),
    thighL: captureFrame(bones.thighL),
    calfL: captureFrame(bones.calfL),
    footL: captureFrame(bones.footL),
    ballL: captureFrame(bones.ballL),
    thighR: captureFrame(bones.thighR),
    calfR: captureFrame(bones.calfR),
    footR: captureFrame(bones.footR),
    ballR: captureFrame(bones.ballR),
    upperarmL: captureFrame(bones.upperarmL),
    lowerarmL: captureFrame(bones.lowerarmL),
    handL: captureFrame(bones.handL),
    upperarmR: captureFrame(bones.upperarmR),
    lowerarmR: captureFrame(bones.lowerarmR),
    handR: captureFrame(bones.handR),
    hairBack: bones.hairBack.map(captureFrame),
    hairSideL: bones.hairSideL.map(captureFrame),
    hairSideR: bones.hairSideR.map(captureFrame),
    bangs: bones.bangs.map(captureFrame),
    capeL: bones.capeL.map(captureFrame),
    capeR: bones.capeR.map(captureFrame),
    skirtRoots: bones.skirtRoots.map(captureFrame),
    jacketRoots: bones.jacketRoots.map(captureFrame),
    topRoots: bones.topRoots.map(captureFrame),
    pifengRoots: bones.pifengRoots.map(captureFrame),
    collarRoots: bones.collarRoots.map(captureFrame),
    tapeRoots: bones.tapeRoots.map(captureFrame),
    chestL: captureFrame(bones.chestL),
    chestR: captureFrame(bones.chestR),
    fingersL: bones.fingersL.map(captureFrame),
    fingersR: bones.fingersR.map(captureFrame),
    thumbsL: bones.thumbsL.map(captureFrame),
    thumbsR: bones.thumbsR.map(captureFrame),
  };

  // Rotate 180° around Y to face -Z (cs2training forward) and scale meters -> CS2 units
  cloned.rotation.y = Math.PI;
  cloned.scale.setScalar(ASTERIA_SCALE);
  cloned.updateMatrixWorld(true);

  const animator = new CharacterAnimator(cloned);
  void animator.init();

  const rifle = new THREE.Group();
  rifle.visible = false;
  rifle.rotation.order = 'YXZ';
  const tpvWeapons = createTpvWeapons();
  for (const [id, mesh] of Object.entries(tpvWeapons)) {
    mesh.visible = id === 'ak47';
    rifle.add(mesh);
  }
  root.add(rifle);

  // PostPhysics spring states (ABP_PostPhysics)
  const makeSprings = (n: number): SpringState[] =>
    Array.from({ length: n }, () => ({ rx: 0, rz: 0, vx: 0, vz: 0 }));
  const hairBackSprings = makeSprings(f.hairBack.length);
  const hairSideLSprings = makeSprings(f.hairSideL.length);
  const hairSideRSprings = makeSprings(f.hairSideR.length);
  const bangsSprings = makeSprings(f.bangs.length);
  const capeLSprings = makeSprings(f.capeL.length);
  const capeRSprings = makeSprings(f.capeR.length);
  const pifengSprings = makeSprings(f.pifengRoots.length);
  const collarSprings = makeSprings(f.collarRoots.length);
  const tapeSprings = makeSprings(f.tapeRoots.length);
  const chestSpring: SpringState = { rx: 0, rz: 0, vx: 0, vz: 0 };

  const ARM_REST_Z = 0.78;
  let internalPhase = 0;
  let turnStepPhase = 0;
  let smoothAir = 0;
  let smoothAirArc = 0;
  let smoothTurn = 0;
  let smoothTurnAll = 0;
  let smoothRunBlend = 0;
  let smoothFingerL = 0.24;
  let smoothFingerR = 0.24;
  let smoothThumb = 0.20;
  let lastWeaponId: WeaponId = 'ak47';
  let switchContinuity = 0;

  // Facial expression state machine (FaceMotion: real morphTargetInfluences)
  let nextBlinkAt = 2200 + Math.random() * 2600;
  let blinkElapsed = -1;
  let nextWinkAt = 9000 + Math.random() * 8000;
  let winkElapsed = -1;
  const smoothMorph = new Float32Array(12);

  const setMorph = (idx: number, val: number): void => {
    for (const m of morphMeshes) {
      if (m.morphTargetInfluences && idx < m.morphTargetInfluences.length) {
        m.morphTargetInfluences[idx] = val;
      }
    }
  };

  const applyDigitRig = (
    dt: number,
    activeWeaponId: WeaponId,
    tacticalStance: boolean,
    walkWeight: number,
    runBlend: number,
  ): void => {
    const fingerPreset = FINGER_SURFACE_OFFSETS[activeWeaponId];
    const targetFingerL = tacticalStance ? fingerPreset.curlL : 0.24 + 0.14 * runBlend * walkWeight;
    const targetFingerR = tacticalStance ? fingerPreset.curlR : 0.24 + 0.14 * runBlend * walkWeight;
    const targetThumb = tacticalStance ? fingerPreset.thumb : 0.18;
    smoothFingerL = damp(smoothFingerL, targetFingerL, 10, dt);
    smoothFingerR = damp(smoothFingerR, targetFingerR, 10, dt);
    smoothThumb = damp(smoothThumb, targetThumb, 10, dt);

    for (let i = 0; i < f.fingersL.length; i++) {
      const k = FINGER_SCALE[Math.floor(i / 3)] ?? 1;
      applyModelDelta(f.fingersL[i], 0, 0, -smoothFingerL * k * 0.55);
    }
    for (let i = 0; i < f.fingersR.length; i++) {
      const k = FINGER_SCALE[Math.floor(i / 3)] ?? 1;
      applyModelDelta(f.fingersR[i], 0, 0, smoothFingerR * k * 0.55);
    }
    for (const tf of f.thumbsL) applyModelDelta(tf, -smoothThumb * 0.3, 0, -smoothThumb * 0.4);
    for (const tf of f.thumbsR) applyModelDelta(tf, -smoothThumb * 0.3, 0, smoothThumb * 0.4);
  };

  const applyFaceMotion = (
    dt: number,
    timeMs: number,
    mRaw: number,
    airborne: boolean,
    hitFlinch: number,
    fireKick: number,
    tacticalStance: boolean,
    phaseOffset: number,
  ): void => {
    // Eye bones stay strictly neutral so real eyelid morph targets do the blinking
    if (bones.eyeL) {
      bones.eyeL.rotation.set(0, 0, 0);
      bones.eyeL.scale.set(1, 1, 1);
    }
    if (bones.eyeR) {
      bones.eyeR.rotation.set(0, 0, 0);
      bones.eyeR.scale.set(1, 1, 1);
    }

    if (morphMeshes.length === 0) return;

    let blinkW = 0;
    if (timeMs >= nextBlinkAt && blinkElapsed < 0) blinkElapsed = 0;
    if (blinkElapsed >= 0) {
      blinkElapsed += dt;
      const BLINK_DUR = 0.16;
      if (blinkElapsed >= BLINK_DUR) {
        blinkElapsed = -1;
        nextBlinkAt = timeMs + 2400 + Math.random() * 2800;
      } else {
        blinkW = Math.sin((blinkElapsed / BLINK_DUR) * Math.PI);
      }
    }

    let winkLW = 0;
    if (!tacticalStance && hitFlinch < 0.05 && timeMs >= nextWinkAt && winkElapsed < 0) {
      winkElapsed = 0;
    }
    if (winkElapsed >= 0) {
      winkElapsed += dt;
      const WINK_DUR = 0.45;
      if (winkElapsed >= WINK_DUR) {
        winkElapsed = -1;
        nextWinkAt = timeMs + 10000 + Math.random() * 9000;
      } else {
        winkLW = Math.sin((winkElapsed / WINK_DUR) * Math.PI) * 0.9;
      }
    }

    const hitW = clamp(hitFlinch, 0, 1);
    const fireW = clamp(fireKick, 0, 1);
    const idleRelax = clamp(1 - mRaw * 1.4 - hitW * 2 - fireW * 2, 0, 1);
    const targets = [
      clamp(blinkW, 0, 1),                                                  // 0: まばたき
      winkLW,                                                                // 1: ウィンク
      0,                                                                     // 2: ウィンク右
      idleRelax * (tacticalStance ? 0.15 : 0.48),                            // 3: 笑い
      tacticalStance ? 0.35 + fireW * 0.4 : 0,                               // 4: じと目
      tacticalStance ? 0.32 + fireW * 0.55 : 0,                              // 5: 怒り
      hitW * 0.95,                                                           // 6: 困る
      clamp(hitW * 0.8 + (airborne ? 0.25 : 0), 0, 1),                       // 7: びっくり
      idleRelax * (0.22 + 0.15 * Math.sin(timeMs * 0.0008 + phaseOffset)),   // 8: 照れ
      clamp(hitW * 0.7 + fireW * 0.45 + (airborne ? 0.2 : 0), 0, 1),         // 9: あ
      idleRelax * (tacticalStance ? 0.2 : 0.65),                             // 10: 口角上げ
      clamp(hitW * 0.55 + fireW * 0.35, 0, 1),                               // 11: 瞳小
    ];
    for (let i = 0; i < 12; i++) {
      const rate = i === MORPH.BLINK ? 30 : 10;
      smoothMorph[i] = damp(smoothMorph[i], targets[i], rate, dt);
      setMorph(i, smoothMorph[i]);
    }
  };

  const s = {
    thighLX: 0, thighLZ: 0, thighRX: 0, thighRZ: 0,
    calfLX: 0, calfRX: 0, footLX: 0, footRX: 0,
    ballLX: 0, ballRX: 0,
    pelvisX: 0, pelvisY: 0, pelvisZ: 0,
    spineX: 0, spineY: 0, spineZ: 0,
    neckX: 0, neckY: 0, headX: 0, headY: 0, headZ: 0,
    clavLY: 0, clavRY: 0, clavLZ: 0, clavRZ: 0,
    armLX: 0, armLY: 0, armLZ: -ARM_REST_Z,
    armRX: 0, armRY: 0, armRZ: ARM_REST_Z,
    elbowLX: -0.16, elbowRX: -0.16,
    handLX: 0, handRX: 0,
    bobY: 0, shiftX: 0,
  };

  const _handWorldPos = new THREE.Vector3();

  /**
   * Composable Asteria V10 Pose Pipeline:
   * 1) ABP_Movement + AS_SideStep_Stance09 + ABP_WalkSeatFinal (locomotion, crouch-walk, toe push-off, jump arc)
   * 2) spine_pre_pull (compensates torso yaw/lean before upper-body weapon aim)
   * 3) Tactical Stance + BP_PlayerTPWeaponOffset + AS_ArmContinuity + overlapping clavicle/elbow/wrist lag
   * 4) ABP_DigitRig / FingerSurface_* grip curl
   * 5) Real FaceMotion (morphTargetInfluences: まばたき/笑い/怒り/困る/照れ/あ/じと目/ウィンク)
   * 6) Full ABP_PostPhysics (Hair, Bangs, CapeL/R, Pifeng, Skirt_0_0..17, Jacket_0_0..19, Top_0_0..15, Collar, Tape, Chest)
   */
  const updatePose = (pose: CheyannePose): void => {
    const dt = clamp(pose.dt ?? 1 / 60, 0.001, 0.08);
    const mRaw = clamp(pose.moveFactor, 0, 1);
    const m = smoothstep(0.02, 0.96, mRaw);
    const fwd = clamp(pose.fwdFactor, -1, 1);
    const str = clamp(pose.strafeFactor, -1, 1);
    const crouch = clamp(pose.crouch ?? 0, 0, 1);
    const aim = clamp(pose.aimPitch ?? 0, -0.75, 0.75);
    const phaseOffset = pose.phaseOffset ?? 0;
    const holdingGun = Boolean(pose.holdingGun);
    const activeWeaponId: WeaponId = pose.weaponId ?? 'ak47';
    if (activeWeaponId !== lastWeaponId) {
      lastWeaponId = activeWeaponId;
      switchContinuity = 1;
    }
    switchContinuity = Math.max(0, switchContinuity - dt * 5.2);

    const isPistol = activeWeaponId === 'deagle';
    const isSniper = activeWeaponId === 'awp';
    const tacticalStance = holdingGun;
    const fireKick = clamp(pose.fireKick ?? 0, 0, 1);
    const reloadP = clamp(pose.reloadProgress ?? 0, 0, 1);

    // -----------------------------------------------------------------------
    // LAYER 1: ABP_Movement + AS_SideStep_Stance09 + ABP_WalkSeatFinal
    // -----------------------------------------------------------------------
    const targetRunBlend = smoothstep(0.32, 0.85, mRaw);
    smoothRunBlend = damp(smoothRunBlend, targetRunBlend, 7.5, dt);
    const runBlend = smoothRunBlend;

    smoothAir = damp(smoothAir, pose.airborne ? 1 : 0, pose.airborne ? 14 : 11, dt);
    smoothAirArc = damp(smoothAirArc, pose.airborne ? clamp((pose.vy ?? 0) / 190, -1, 1) : 0, 9.5, dt);
    const airArc = smoothAirArc;

    const rawTurn = clamp(pose.turnRate ?? 0, -8, 8);
    smoothTurn = damp(smoothTurn, rawTurn * m, 8.5, dt);
    smoothTurnAll = damp(smoothTurnAll, rawTurn, 9.5, dt);
    const inPlaceTurn = Math.abs(smoothTurnAll) > 0.35 && m < 0.25 && !pose.airborne
      ? clamp((Math.abs(smoothTurnAll) - 0.35) / 2.2, 0, 1)
      : 0;
    if (inPlaceTurn > 0.02) {
      turnStepPhase += (5.2 + inPlaceTurn * 4.5) * dt * Math.sign(smoothTurnAll || 1);
    }
    const turnLiftL = Math.max(0, Math.sin(turnStepPhase)) * inPlaceTurn;
    const turnLiftR = Math.max(0, -Math.sin(turnStepPhase)) * inPlaceTurn;

    if (pose.movePhase !== undefined) {
      internalPhase = pose.movePhase;
    } else if (mRaw > 0.03 && !pose.airborne) {
      internalPhase += (4.4 + mRaw * 8.4) * dt;
    }
    const pL = internalPhase;
    const pR = internalPhase + Math.PI;
    const sinL = Math.sin(pL);
    const sinR = Math.sin(pR);
    const cosL = Math.cos(pL);

    const groundWeight = 1 - smoothAir;
    const strideWeight = smoothstep(0.03, 0.26, mRaw) * groundWeight;
    const walkWeight = strideWeight * (1 - crouch * 0.25);
    const dirLen = Math.hypot(fwd, str);
    const normFwd = dirLen > 0.02 ? fwd / dirLen : 0;
    const normStr = dirLen > 0.02 ? str / dirLen : 0;
    const fwdWeight = 0.58 + 0.42 * Math.abs(normFwd);
    const swingSign = normFwd < -0.15 ? -1 : 1;

    const kneeFlexPos = (p: number, weight: number): number => {
      const swingLift = Math.pow(Math.max(0, Math.sin(p - 1.12)), 1.48) * (0.56 + 0.66 * runBlend);
      const contactAbsorb = Math.pow(Math.max(0, Math.sin(p + 0.35)), 2.1) * (0.16 + 0.18 * runBlend);
      return (swingLift + contactAbsorb + 0.05 + 0.06 * runBlend) * weight;
    };

    const ankleRoll = (p: number, weight: number): number => {
      // Heel-strike dorsiflexion (-X) as foot lands forward, toe-off plantarflexion (+X) as leg trails back
      const heelStrike = Math.pow(Math.max(0, Math.sin(p + 0.85)), 2.0) * (0.16 + 0.08 * runBlend);
      const toeOff = Math.pow(Math.max(0, Math.sin(p - 1.95)), 1.7) * (0.28 + 0.24 * runBlend);
      return (toeOff - heelStrike) * weight * swingSign;
    };

    const toeBend = (p: number, weight: number): number => {
      // Toes bend up (-X) on push-off roll and relax downward (+X) during mid-swing
      const pushOff = Math.pow(Math.max(0, Math.sin(p - 1.85)), 1.6) * (0.42 + 0.24 * runBlend);
      const swingRelax = Math.pow(Math.max(0, Math.sin(p - 0.35)), 1.8) * 0.14;
      return (-pushOff + swingRelax) * weight;
    };

    const idleBreath = Math.sin(pose.time * 0.0022 + phaseOffset);
    const idleShift = Math.sin(pose.time * 0.00095 + phaseOffset * 0.7) * (1 - walkWeight) * groundWeight;
    const idleStance = (1 - m) * groundWeight * (1 - crouch);

    const thighAmp = walkWeight * (0.46 + 0.32 * runBlend) * fwdWeight * (1 - crouch * 0.22);
    const strafeStepL = Math.sin(pL + 0.22) * Math.abs(normStr) * walkWeight * 0.24;

    // Crouch-walk (ABP_WalkSeatFinal): strong visible knee drive & grounded heel-toe roll at slower speeds
    const crouchStride = smoothstep(0.03, 0.34, mRaw) * groundWeight * crouch;
    const crouchLiftL = Math.max(0, Math.sin(pL - 0.55)) * crouchStride;
    const crouchLiftR = Math.max(0, Math.sin(pR - 0.55)) * crouchStride;
    const crouchPushL = Math.pow(Math.max(0, Math.sin(pL - 1.9)), 1.6) * crouchStride;
    const crouchPushR = Math.pow(Math.max(0, Math.sin(pR - 1.9)), 1.6) * crouchStride;

    const tacIdleL = tacticalStance ? -0.11 : -0.05 + idleShift * 0.03;
    const tacIdleR = tacticalStance ? 0.11 : 0.04 - idleShift * 0.03;

    // Multi-phase jump arc: takeoff drive (rise), mid-air tuck (apex), landing prep (fall), touchdown cushion (landDip)
    const rise = Math.max(0, airArc);
    const fall = Math.max(0, -airArc);
    const apex = Math.max(0, 1 - Math.abs(airArc) * 1.8) * smoothAir;

    const groundThighLX = (-sinL * swingSign * thighAmp + idleStance * tacIdleL - turnLiftL * 0.28) * (1 - crouch)
      + (-0.84 - sinL * swingSign * 0.42 * crouchStride - crouchLiftL * 0.18) * crouch;
    const groundThighRX = (-sinR * swingSign * thighAmp + idleStance * tacIdleR - turnLiftR * 0.28) * (1 - crouch)
      + (-0.84 - sinR * swingSign * 0.42 * crouchStride - crouchLiftR * 0.18) * crouch;
    const groundCalfLX = (kneeFlexPos(pL, walkWeight) + idleStance * (tacticalStance ? 0.16 : 0.07) + pose.landDip * 0.72 + turnLiftL * 0.48) * (1 - crouch)
      + (1.46 + crouchLiftL * 0.46 + pose.landDip * 0.25) * crouch;
    const groundCalfRX = (kneeFlexPos(pR, walkWeight) + idleStance * (tacticalStance ? 0.12 : 0.05) + pose.landDip * 0.72 + turnLiftR * 0.48) * (1 - crouch)
      + (1.46 + crouchLiftR * 0.46 + pose.landDip * 0.25) * crouch;

    const airThighLX = -0.32 - rise * 0.54 - apex * 0.18 + fall * 0.10;
    const airThighRX = 0.18 + rise * 0.28 - apex * 0.12 - fall * 0.34;
    const airCalfLX = 0.64 + rise * 0.68 + apex * 0.26 - fall * 0.30;
    const airCalfRX = 0.30 - rise * 0.06 + apex * 0.20 + fall * 0.08;

    const targetThighLX = groundThighLX * groundWeight + airThighLX * smoothAir;
    const targetThighRX = groundThighRX * groundWeight + airThighRX * smoothAir;
    const targetCalfLX = groundCalfLX * groundWeight + airCalfLX * smoothAir;
    const targetCalfRX = groundCalfRX * groundWeight + airCalfRX * smoothAir;
    const targetThighLZ = (str * 0.09 + strafeStepL + crouch * 0.10 + (tacticalStance ? 0.05 : 0.02 + idleShift * 0.02)) * groundWeight + (0.05 + apex * 0.04) * smoothAir;
    const targetThighRZ = (str * 0.09 - strafeStepL - crouch * 0.10 - (tacticalStance ? 0.05 : 0.02 - idleShift * 0.02)) * groundWeight - (0.05 + apex * 0.04) * smoothAir;

    s.thighLX = damp(s.thighLX, targetThighLX, 14, dt);
    s.thighRX = damp(s.thighRX, targetThighRX, 14, dt);
    s.thighLZ = damp(s.thighLZ, targetThighLZ, 14, dt);
    s.thighRZ = damp(s.thighRZ, targetThighRZ, 14, dt);
    s.calfLX = damp(s.calfLX, targetCalfLX, 14, dt);
    s.calfRX = damp(s.calfRX, targetCalfRX, 14, dt);

    const targetFootLX = (-(s.thighLX + s.calfLX) * (crouch > 0.2 ? 0.92 : 0.85) + ankleRoll(pL, walkWeight) * (1 - crouch) + crouchPushL * 0.22 - pose.landDip * 0.14) * groundWeight
      + (rise * 0.24 - fall * 0.16) * smoothAir;
    const targetFootRX = (-(s.thighRX + s.calfRX) * (crouch > 0.2 ? 0.92 : 0.85) + ankleRoll(pR, walkWeight) * (1 - crouch) + crouchPushR * 0.22 - pose.landDip * 0.14) * groundWeight
      + (rise * 0.28 - fall * 0.18) * smoothAir;
    s.footLX = damp(s.footLX, targetFootLX, 14, dt);
    s.footRX = damp(s.footRX, targetFootRX, 14, dt);

    const targetBallLX = (toeBend(pL, walkWeight) * (1 - crouch) - crouchPushL * 0.34) * groundWeight + (rise * 0.18 - fall * 0.12) * smoothAir;
    const targetBallRX = (toeBend(pR, walkWeight) * (1 - crouch) - crouchPushR * 0.34) * groundWeight + (rise * 0.20 - fall * 0.12) * smoothAir;
    s.ballLX = damp(s.ballLX, targetBallLX, 15, dt);
    s.ballRX = damp(s.ballRX, targetBallRX, 15, dt);

    applyModelDelta(f.thighL, s.thighLX, 0, s.thighLZ);
    applyModelDelta(f.thighR, s.thighRX, 0, s.thighRZ);
    applyModelDelta(f.calfL, s.calfLX, 0, 0);
    applyModelDelta(f.calfR, s.calfRX, 0, 0);
    applyModelDelta(f.footL, s.footLX, 0, 0);
    applyModelDelta(f.footR, s.footRX, 0, 0);
    applyModelDelta(f.ballL, s.ballLX, 0, 0);
    applyModelDelta(f.ballR, s.ballRX, 0, 0);

    // -----------------------------------------------------------------------
    // LAYER 2: spine_pre_pull (Pre-compensate pelvis twist before arms/aim)
    // -----------------------------------------------------------------------
    const pelvisYaw = -sinL * walkWeight * (0.08 + 0.05 * runBlend) * swingSign + idleShift * 0.04;
    const pelvisRoll = cosL * walkWeight * (0.035 + 0.025 * runBlend) + idleShift * 0.045;
    const pelvisPitch = fwd * (0.03 + 0.04 * runBlend) * groundWeight + (tacticalStance ? 0.05 * groundWeight : 0) + crouch * 0.14 + pose.landDip * 0.12 + rise * 0.08 * smoothAir - pose.hitFlinch * 0.14;
    s.pelvisX = damp(s.pelvisX, pelvisPitch, 11, dt);
    s.pelvisY = damp(s.pelvisY, pelvisYaw, 11, dt);
    s.pelvisZ = damp(s.pelvisZ, pelvisRoll, 11, dt);
    applyModelDelta(f.pelvis, s.pelvisX, s.pelvisY, s.pelvisZ);

    const bladedYaw = tacticalStance ? (isSniper ? 0.28 : isPistol ? 0.12 : 0.22) : 0;
    const spinePrePullYaw = tacticalStance ? -pelvisYaw * 0.52 + bladedYaw : -pelvisYaw * 1.35;
    const runLean = fwd * (0.05 + 0.15 * runBlend) * groundWeight + (tacticalStance ? 0.09 * groundWeight : 0);
    const spinePitch = runLean + crouch * 0.22 + pose.landDip * 0.16 + rise * 0.10 * smoothAir - fall * 0.06 * smoothAir - pose.hitFlinch * 0.28 + idleBreath * 0.022;
    const spineYaw = spinePrePullYaw - clamp(smoothTurnAll * 0.042, -0.22, 0.22);
    const spineRoll = clamp(-str * 0.075 - pelvisRoll * 0.5 + smoothTurn * 0.06, -0.18, 0.18);
    s.spineX = damp(s.spineX, spinePitch, 10, dt);
    s.spineY = damp(s.spineY, spineYaw, 10, dt);
    s.spineZ = damp(s.spineZ, spineRoll, 10, dt);
    applyModelDelta(f.spine1, s.spineX * 0.5, s.spineY * 0.5, s.spineZ * 0.55);
    applyModelDelta(f.spine2, s.spineX * 0.5 - aim * 0.20, s.spineY * 0.5, s.spineZ * 0.45);

    // -----------------------------------------------------------------------
    // LAYER 3: Tactical Stance + AS_ArmContinuity + Overlapping Clavicle/Arm/Wrist Lag
    // -----------------------------------------------------------------------
    const rawSwingL = Math.sin(pR - 0.18);
    const rawSwingR = Math.sin(pL - 0.18);
    const elbowOscL = Math.sin(pR - 0.62);
    const elbowOscR = Math.sin(pL - 0.62);
    const handOscL = Math.sin(pR - 0.95);
    const handOscR = Math.sin(pL - 0.95);
    const switchDip = switchContinuity * 0.16;
    let clavLY = 0;
    let clavRY = 0;
    let clavLZ = 0;
    let clavRZ = 0;
    let armLX: number;
    let armLY: number;
    let armLZ: number;
    let armRX: number;
    let armRY: number;
    let armRZ: number;
    let elbowLX: number;
    let elbowRX: number;
    let handLX = 0;
    let handRX = 0;

    if (tacticalStance) {
      const swayX = Math.sin(internalPhase * 2 - 0.35) * (0.04 + 0.04 * runBlend) * walkWeight;
      const swayY = Math.cos(internalPhase - 0.25) * (0.045 + 0.035 * runBlend) * walkWeight;
      const recoilLift = fireKick * (isSniper ? 0.22 : isPistol ? 0.24 : 0.10);
      const reloadDrop = reloadP > 0.08 && reloadP < 0.84 ? Math.sin(((reloadP - 0.08) / 0.76) * Math.PI) : 0;

      clavRZ = recoilLift * 0.14;
      clavLZ = -reloadDrop * 0.08;

      armRX = -0.92 - aim * 0.58 - recoilLift + swayX + crouch * 0.08 + switchDip + idleBreath * 0.012;
      armRY = 0.14 + swayY * 0.5;
      armRZ = ARM_REST_Z - 0.24 - clamp(str * 0.05, -0.08, 0.08);
      elbowRX = -(isPistol ? 0.28 : 0.72) + aim * 0.10 - recoilLift * 0.3;

      armLX = -0.96 - aim * 0.54 + reloadDrop * 0.42 + swayX + crouch * 0.08 + switchDip + idleBreath * 0.012;
      armLY = -0.38 + swayY * 0.5;
      armLZ = -ARM_REST_Z + 0.28 - clamp(str * 0.05, -0.08, 0.08);
      elbowLX = -(isPistol ? 0.34 : 0.68) - reloadDrop * 0.4;
      handRX = recoilLift * 0.18;
      handLX = reloadDrop * 0.22;
    } else {
      const armScale = walkWeight * (0.54 + 0.38 * runBlend) * fwdWeight * swingSign;
      const idleGentle = (1 - walkWeight) * 0.04 * Math.sin(pose.time * 0.0014 + phaseOffset);
      const airLift = (rise * 0.36 + apex * 0.24 + fall * 0.12) * smoothAir;
      const airFlare = (rise * 0.22 + apex * 0.30 + fall * 0.18) * smoothAir;

      clavLY = rawSwingL * armScale * 0.16;
      clavRY = -rawSwingR * armScale * 0.16;
      clavLZ = (rise * 0.14 + apex * 0.10) * smoothAir;
      clavRZ = -(rise * 0.14 + apex * 0.10) * smoothAir;

      armLX = (-rawSwingL * armScale * 0.60 - crouch * 0.32 - idleBreath * 0.018 + idleGentle) * groundWeight
        + (-0.42 - airLift * 0.55) * smoothAir;
      armRX = (-rawSwingR * armScale * 0.54 - crouch * 0.32 + idleBreath * 0.018 - idleGentle) * groundWeight
        + (0.12 - airLift * 0.35) * smoothAir;
      armLZ = (-ARM_REST_Z + 0.05 * walkWeight + crouch * 0.08 + Math.max(0, idleBreath) * 0.02) * groundWeight
        + (-ARM_REST_Z + 0.26 + airFlare) * smoothAir;
      armRZ = (ARM_REST_Z - 0.05 * walkWeight - crouch * 0.08 - Math.max(0, idleBreath) * 0.02) * groundWeight
        + (ARM_REST_Z - 0.26 - airFlare) * smoothAir;
      armLY = 0;
      armRY = 0;

      const elbowBase = 0.18 + crouch * 0.50 + (0.30 + 0.72 * runBlend) * walkWeight;
      elbowLX = -(elbowBase + elbowOscL * 0.15 * walkWeight) * groundWeight - (0.58 + rise * 0.26) * smoothAir;
      elbowRX = -(elbowBase + elbowOscR * 0.14 * walkWeight) * groundWeight - (0.48 + rise * 0.22) * smoothAir;
      handLX = handOscL * 0.14 * walkWeight * groundWeight;
      handRX = handOscR * 0.14 * walkWeight * groundWeight;
    }

    s.clavLY = damp(s.clavLY, clavLY, 10, dt);
    s.clavRY = damp(s.clavRY, clavRY, 10, dt);
    s.clavLZ = damp(s.clavLZ, clavLZ, 10, dt);
    s.clavRZ = damp(s.clavRZ, clavRZ, 10, dt);
    s.armLX = damp(s.armLX, armLX, 11.5, dt);
    s.armLY = damp(s.armLY, armLY, 11.5, dt);
    s.armLZ = damp(s.armLZ, armLZ, 11.5, dt);
    s.armRX = damp(s.armRX, armRX, 11.5, dt);
    s.armRY = damp(s.armRY, armRY, 11.5, dt);
    s.armRZ = damp(s.armRZ, armRZ, 11.5, dt);
    s.elbowLX = damp(s.elbowLX, elbowLX, 11, dt);
    s.elbowRX = damp(s.elbowRX, elbowRX, 11, dt);
    s.handLX = damp(s.handLX, handLX, 12, dt);
    s.handRX = damp(s.handRX, handRX, 12, dt);

    applyModelDelta(f.clavicleL, 0, s.clavLY, s.clavLZ);
    applyModelDelta(f.clavicleR, 0, s.clavRY, s.clavRZ);
    applyModelDelta(f.upperarmL, s.armLX, s.armLY, s.armLZ);
    applyModelDelta(f.upperarmR, s.armRX, s.armRY, s.armRZ);
    applyModelDelta(f.lowerarmL, s.elbowLX, 0, 0);
    applyModelDelta(f.lowerarmR, s.elbowRX, 0, 0);
    applyModelDelta(f.handL, s.handLX, 0, 0);
    applyModelDelta(f.handR, s.handRX, 0, 0);

    // -----------------------------------------------------------------------
    // LAYER 4: ABP_DigitRig / FingerSurface_* Per-Weapon Grip
    // -----------------------------------------------------------------------
    applyDigitRig(dt, activeWeaponId, tacticalStance, walkWeight, runBlend);

    // -----------------------------------------------------------------------
    // LAYER 5: Real FaceMotion (morphTargetInfluences + safe head tracking)
    // -----------------------------------------------------------------------
    const idleLookYaw = Math.sin(pose.time * 0.00072 + phaseOffset * 1.4) * 0.10 * (1 - walkWeight) * (tacticalStance ? 0.2 : 1);
    const idleHeadTilt = Math.sin(pose.time * 0.00055 + phaseOffset) * 0.04 * (1 - walkWeight) * (tacticalStance ? 0.1 : 1);
    const headYaw = (tacticalStance ? -bladedYaw : -s.spineY * 0.28) + idleLookYaw;
    const headPitch = clamp(-s.spineX * 0.30 - aim * 0.32 + pose.hitFlinch * 0.16, -0.32, 0.28);
    s.neckX = damp(s.neckX, headPitch * 0.45, 9, dt);
    s.neckY = damp(s.neckY, headYaw * 0.45, 9, dt);
    s.headX = damp(s.headX, headPitch * 0.55, 8.5, dt);
    s.headY = damp(s.headY, headYaw * 0.55, 8.5, dt);
    s.headZ = damp(s.headZ, -s.spineZ * 0.42 + idleHeadTilt, 8.5, dt);
    applyModelDelta(f.neck, s.neckX, s.neckY, 0);
    applyModelDelta(f.head, s.headX, s.headY, s.headZ);

    applyFaceMotion(dt, pose.time, mRaw, pose.airborne, pose.hitFlinch, fireKick, tacticalStance, phaseOffset);

    // -----------------------------------------------------------------------
    // LAYER 6: Full ABP_PostPhysics (Hair, Bangs, Cape, Pifeng, Skirt, Jacket, Top, Collar, Tape, Chest)
    // -----------------------------------------------------------------------
    const movingBlend = smoothstep(0.05, 0.75, mRaw);
    const hairStiff = HAIR_IDLE_SPRING.stiffness + (HAIR_MOVE_SPRING.stiffness - HAIR_IDLE_SPRING.stiffness) * movingBlend;
    const hairDamp = HAIR_IDLE_SPRING.damping + (HAIR_MOVE_SPRING.damping - HAIR_IDLE_SPRING.damping) * movingBlend;
    const drag = fwd * (0.055 + 0.095 * runBlend) * walkWeight + Math.max(0, -airArc) * 0.12 * smoothAir;
    const breeze = Math.sin(pose.time * 0.0018 + phaseOffset) * 0.018;
    const bounce = Math.sin(internalPhase * 2 - 0.7) * (0.022 + 0.022 * runBlend) * walkWeight;
    const turnSway = clamp(smoothTurnAll * 0.028, -0.11, 0.11);

    // Hair chains (unrotated model space +X left, +Y up, +Z forward: +rx swings hanging tip -Z = BACKWARD behind character)
    for (let i = 0; i < f.hairBack.length; i++) {
      const wave = Math.sin(pose.time * 0.0021 - i * 0.45 + phaseOffset) * (0.014 + 0.014 * walkWeight);
      const tX = (drag + bounce) * (0.36 + (i % 4) * 0.06) + wave + breeze;
      const tZ = turnSway * (0.45 + (i % 3) * 0.10);
      stepSpring(hairBackSprings[i], tX, tZ, hairStiff, hairDamp, dt);
      applyModelDelta(f.hairBack[i], clamp(hairBackSprings[i].rx, -0.16, 0.28), 0, clamp(hairBackSprings[i].rz, -0.16, 0.16));
    }
    for (let i = 0; i < f.hairSideL.length; i++) {
      stepSpring(hairSideLSprings[i], drag * 0.28 + breeze * 0.5, breeze * 0.35 - turnSway * 0.25, hairStiff, hairDamp, dt);
      applyModelDelta(f.hairSideL[i], clamp(hairSideLSprings[i].rx, -0.14, 0.22), 0, clamp(hairSideLSprings[i].rz, -0.14, 0.14));
    }
    for (let i = 0; i < f.hairSideR.length; i++) {
      stepSpring(hairSideRSprings[i], drag * 0.28 + breeze * 0.5, -breeze * 0.35 - turnSway * 0.25, hairStiff, hairDamp, dt);
      applyModelDelta(f.hairSideR[i], clamp(hairSideRSprings[i].rx, -0.14, 0.22), 0, clamp(hairSideRSprings[i].rz, -0.14, 0.14));
    }
    for (let i = 0; i < f.bangs.length; i++) {
      const wave = Math.sin(pose.time * 0.0024 + i * 0.7 + phaseOffset) * 0.012;
      stepSpring(bangsSprings[i], -bounce * 0.45 + pose.landDip * 0.09 + wave, turnSway * 0.2, CLOTH_SPRING.stiffness, CLOTH_SPRING.damping, dt);
      applyModelDelta(f.bangs[i], clamp(bangsSprings[i].rx, -0.14, 0.12), 0, clamp(bangsSprings[i].rz, -0.10, 0.10));
    }

    // CR_SkirtContact + CR_HemFloor clamps
    const legPushL = Math.max(0, -s.thighLX) * 0.20 + crouch * 0.14;
    const legPushR = Math.max(0, -s.thighRX) * 0.20 + crouch * 0.14;
    const floorMaxDrop = crouch > 0.2 ? 0.08 : 0.16;
    // Lateral air drag in model space: +str (strafing right) -> +rz swings tip +X (model) = LEFT (char), trailing opposite travel
    const strafeDrag = str * (0.07 + 0.07 * runBlend) * walkWeight;

    // CapeL / CapeR scarf tails (18 bones: +rx trails BACKWARD on W, -rx trails FORWARD on S)
    for (let i = 0; i < f.capeL.length; i++) {
      const chainScale = 0.28 + (i / Math.max(1, f.capeL.length - 1)) * 0.48;
      const tX = (drag + bounce) * (0.38 + chainScale * 0.28) + legPushL * 0.25;
      const tZ = (breeze * 0.6 + walkWeight * 0.035 + legPushL * 0.30 + strafeDrag) * chainScale - turnSway * 0.28;
      stepSpring(capeLSprings[i], tX, tZ, CAPE_SPRING.stiffness, CAPE_SPRING.damping, dt);
      applyModelDelta(f.capeL[i], clamp(capeLSprings[i].rx, -floorMaxDrop, 0.34), 0, clamp(capeLSprings[i].rz, -0.28, 0.28));
    }
    for (let i = 0; i < f.capeR.length; i++) {
      const chainScale = 0.28 + (i / Math.max(1, f.capeR.length - 1)) * 0.48;
      const tX = (drag + bounce) * (0.38 + chainScale * 0.28) + legPushR * 0.25;
      const tZ = (-breeze * 0.6 - walkWeight * 0.035 - legPushR * 0.30 + strafeDrag) * chainScale - turnSway * 0.28;
      stepSpring(capeRSprings[i], tX, tZ, CAPE_SPRING.stiffness, CAPE_SPRING.damping, dt);
      applyModelDelta(f.capeR[i], clamp(capeRSprings[i].rx, -floorMaxDrop, 0.34), 0, clamp(capeRSprings[i].rz, -0.28, 0.28));
    }

    // Pifeng winter cloak roots (4 bones)
    for (let i = 0; i < f.pifengRoots.length; i++) {
      const sign = i === 0 ? 1 : i === 1 ? -1 : 0;
      stepSpring(pifengSprings[i], (drag + bounce) * 0.40, sign * (0.05 * walkWeight + breeze * 0.45) + strafeDrag * 0.55 - turnSway * 0.25, CAPE_SPRING.stiffness, CAPE_SPRING.damping, dt);
      applyModelDelta(f.pifengRoots[i], clamp(pifengSprings[i].rx, -floorMaxDrop, 0.26), 0, clamp(pifengSprings[i].rz, -0.20, 0.20));
    }

    // Collar / scarf roots (5 bones) & ribbon tape (1 bone)
    for (let i = 0; i < f.collarRoots.length; i++) {
      stepSpring(collarSprings[i], -bounce * 0.35 + breeze * 0.4, turnSway * 0.2, CLOTH_SPRING.stiffness, CLOTH_SPRING.damping, dt);
      applyModelDelta(f.collarRoots[i], clamp(collarSprings[i].rx, -0.15, 0.12), 0, clamp(collarSprings[i].rz, -0.12, 0.12));
    }
    for (let i = 0; i < f.tapeRoots.length; i++) {
      stepSpring(tapeSprings[i], (drag + bounce) * 0.45 + breeze * 0.65, strafeDrag * 0.75 + turnSway * 0.3, HAIR_IDLE_SPRING.stiffness, HAIR_IDLE_SPRING.damping, dt);
      applyModelDelta(f.tapeRoots[i], clamp(tapeSprings[i].rx, -0.16, 0.28), 0, clamp(tapeSprings[i].rz, -0.20, 0.20));
    }

    // Skirt_0_0..17 radial flare + thigh contact push + floor clamp (CR_SkirtContact / CR_HemFloor)
    const nSkirt = f.skirtRoots.length;
    if (nSkirt > 0) {
      const baseFlare = 0.04 + crouch * 0.24 + fall * 0.22 * smoothAir + walkWeight * (0.06 + 0.08 * runBlend);
      for (let i = 0; i < nSkirt; i++) {
        const ang = (i / nSkirt) * Math.PI * 2;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        const legPush = sinA < 0 ? Math.max(0, -s.thighLX) * 0.24 : Math.max(0, -s.thighRX) * 0.24;
        const sway = Math.sin(internalPhase - ang) * 0.055 * walkWeight + breeze * 0.45;
        const flare = clamp(baseFlare + legPush + sway, -0.12, crouch > 0.2 ? 0.36 : 0.48);
        applyModelDelta(f.skirtRoots[i], -cosA * flare, 0, sinA * flare);
      }
    }

    // Jacket_0_0..19 hem panels (19 roots)
    const nJacket = f.jacketRoots.length;
    if (nJacket > 0) {
      const jacketFlare = 0.03 + walkWeight * (0.07 + 0.08 * runBlend) + fall * 0.16 * smoothAir;
      for (let i = 0; i < nJacket; i++) {
        const ang = (i / nJacket) * Math.PI * 2;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        const wave = Math.sin(internalPhase - ang + 0.5) * 0.045 * walkWeight;
        const mag = clamp(jacketFlare + wave + Math.max(0, drag) * 0.12, -0.08, 0.34);
        applyModelDelta(f.jacketRoots[i], -cosA * mag, 0, sinA * mag);
      }
    }

    // Top_0_0..15 upper hem panels (16 roots)
    const nTop = f.topRoots.length;
    if (nTop > 0) {
      const topPulse = 0.02 + Math.max(0, idleBreath) * 0.02 + walkWeight * 0.04;
      for (let i = 0; i < nTop; i++) {
        const ang = (i / nTop) * Math.PI * 2;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        applyModelDelta(f.topRoots[i], -cosA * topPulse, 0, sinA * topPulse);
      }
    }

    // Secondary Chest spring (Chest_L / Chest_R)
    const chestTargetX = -bounce * 0.7 - pose.landDip * 0.18 - idleBreath * 0.02;
    stepSpring(chestSpring, chestTargetX, 0, CHEST_SPRING.stiffness, CHEST_SPRING.damping, dt);
    const chestClamped = clamp(chestSpring.rx, -0.14, 0.14);
    applyModelDelta(f.chestL, chestClamped, 0, 0);
    applyModelDelta(f.chestR, chestClamped, 0, 0);

    // Bob & floor-grounded crouch drop
    const bobAmp = (1.1 + 1.4 * runBlend) * walkWeight;
    const smoothBob = Math.sin(internalPhase * 2 - 0.55) * bobAmp;
    const lateralShift = cosL * (0.85 + 0.35 * runBlend) * walkWeight;
    const crouchDrop = crouch * 11.2 + (tacticalStance ? 1.5 * (1 - crouch) * groundWeight : 0);
    s.bobY = damp(s.bobY, smoothBob - pose.landDip * 4.8 - crouchDrop, 15, dt);
    s.shiftX = damp(s.shiftX, lateralShift, 11, dt);
    cloned.position.y = s.bobY;
    cloned.position.x = s.shiftX;

    // Position third-person weapon cleanly using BP_PlayerTPWeaponOffset table
    rifle.visible = holdingGun;
    if (rifle.visible && bones.handR) {
      for (const [id, mesh] of Object.entries(tpvWeapons)) {
        mesh.visible = id === activeWeaponId;
      }
      const off = TP_WEAPON_OFFSETS[activeWeaponId];
      bones.handR.updateWorldMatrix(true, false);
      bones.handR.getWorldPosition(_handWorldPos);
      root.worldToLocal(_handWorldPos);
      rifle.position.set(_handWorldPos.x + off.x, _handWorldPos.y + off.y, _handWorldPos.z + off.z);
      const recoilKickX = fireKick * (isSniper ? 0.14 : isPistol ? 0.16 : 0.06);
      rifle.rotation.set(aim + recoilKickX, off.yaw, 0);
    }
  };

  /**
   * Single-owner CharacterAnimator companion layer: keeps cloned.position strictly
   * zeroed, drives DigitRig finger curl and FaceMotion 12 morph targets (neither is
   * touched by CharacterAnimator clips), and syncs TP weapon visibility/rotation.
   */
  const updateAnimatorDetails = (input: CheyanneDetailInput): void => {
    const dt = clamp(input.dt, 0.001, 0.08);
    const mRaw = clamp(input.moveFactor, 0, 1);
    const fireKick = clamp(input.fireKick, 0, 1);
    const activeWeaponId = input.weaponId;
    const holdingGun = input.holdingGun;
    const isSniper = activeWeaponId === 'awp';
    const isPistol = activeWeaponId === 'deagle';

    // Guarantee zero residual root offset from legacy updatePose bob/crouchDrop
    if (cloned.position.x !== 0 || cloned.position.y !== 0 || cloned.position.z !== 0) {
      cloned.position.set(0, 0, 0);
    }

    applyDigitRig(dt, activeWeaponId, holdingGun, mRaw, smoothstep(0.32, 0.85, mRaw));
    applyFaceMotion(
      dt,
      input.timeMs,
      mRaw,
      input.airborne,
      input.hitFlinch,
      fireKick,
      holdingGun,
      input.phaseOffset ?? 0,
    );

    rifle.visible = holdingGun;
    if (rifle.visible) {
      for (const [id, mesh] of Object.entries(tpvWeapons)) {
        mesh.visible = id === activeWeaponId;
      }
      if (!input.weaponPoseExternallyDriven) {
        const off = TP_WEAPON_OFFSETS[activeWeaponId];
        const aim = clamp(input.aimPitch, -1.15, 1.15);
        const recoilKickX = fireKick * (isSniper ? 0.14 : isPistol ? 0.16 : 0.06);
        rifle.rotation.set(aim + recoilKickX, off.yaw, 0);
      }
    }
  };

  const setFlashMaterial = (flashMat: THREE.Material | null): void => {
    if (flashMat && !isFlashing) {
      isFlashing = true;
      for (const mesh of meshes) mesh.material = flashMat;
    } else if (!flashMat && isFlashing) {
      isFlashing = false;
      for (const mesh of meshes) {
        const orig = savedMaterials.get(mesh);
        if (orig) mesh.material = orig;
      }
    }
  };

  return { root, meshes, bones, rifle, animator, updatePose, updateAnimatorDetails, setFlashMaterial };
};

// WP 4.1: kick off external Asteria PBR companion maps (GLB untouched).
void loadAsteriaMaps();
