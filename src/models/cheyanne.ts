import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface CheyanneBones {
  center?: THREE.Bone;
  lowerBody?: THREE.Bone;
  upperBody?: THREE.Bone;
  upperBody2?: THREE.Bone;
  neck?: THREE.Bone;
  head?: THREE.Bone;
  legL?: THREE.Bone;
  kneeL?: THREE.Bone;
  ankleL?: THREE.Bone;
  legR?: THREE.Bone;
  kneeR?: THREE.Bone;
  ankleR?: THREE.Bone;
  armL?: THREE.Bone;
  elbowL?: THREE.Bone;
  armR?: THREE.Bone;
  elbowR?: THREE.Bone;
}

export interface CheyannePose {
  time: number;
  moveFactor: number;
  fwdFactor: number;
  strafeFactor: number;
  stride: number;
  airborne: boolean;
  landDip: number;
  hitFlinch: number;
  aimPitch?: number;
  crouch?: number;
  holdingGun?: boolean;
  phaseOffset?: number;
}

export interface CheyanneInstance {
  root: THREE.Group;
  meshes: THREE.SkinnedMesh[];
  bones: CheyanneBones;
  updatePose: (pose: CheyannePose) => void;
  setFlashMaterial: (flashMat: THREE.Material | null) => void;
}

let templateScene: THREE.Group | null = null;
let loadPromise: Promise<THREE.Group | null> | null = null;
const readyListeners: Array<() => void> = [];

export const ensureCheyanneLoaded = (): Promise<THREE.Group | null> => {
  if (templateScene) return Promise.resolve(templateScene);
  if (loadPromise) return loadPromise;
  const loader = new GLTFLoader();
  loadPromise = new Promise<THREE.Group | null>((resolve) => {
    loader.load(
      './models/cheyanne.glb',
      (gltf) => {
        const root = gltf.scene;
        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            obj.frustumCulled = false;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              if (mat instanceof THREE.MeshStandardMaterial) {
                mat.roughness = Math.max(0.65, mat.roughness);
                mat.metalness = Math.min(0.15, mat.metalness);
              }
            }
          }
        });
        templateScene = root;
        for (const cb of readyListeners.splice(0)) cb();
        resolve(templateScene);
      },
      undefined,
      (err) => {
        console.warn('[Cheyanne] Failed to load ./models/cheyanne.glb:', err);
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

export const instantiateCheyanne = (): CheyanneInstance | null => {
  if (!templateScene) return null;
  const cloned = SkeletonUtils.clone(templateScene) as THREE.Group;
  const root = new THREE.Group();
  root.add(cloned);

  const boneMap = new Map<string, THREE.Bone>();
  const meshes: THREE.SkinnedMesh[] = [];
  const savedMaterials = new Map<THREE.SkinnedMesh, THREE.Material | THREE.Material[]>();
  let isFlashing = false;

  cloned.traverse((obj) => {
    if (obj instanceof THREE.Bone) {
      if (!boneMap.has(obj.name)) boneMap.set(obj.name, obj);
    } else if (obj instanceof THREE.SkinnedMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      obj.frustumCulled = false;
      meshes.push(obj);
      savedMaterials.set(obj, obj.material);
    }
  });

  const bones: CheyanneBones = {
    center: findBone(boneMap, 'センター', 'グルーブ'),
    lowerBody: findBone(boneMap, '腰', '下半身'),
    upperBody: findBone(boneMap, '上半身'),
    upperBody2: findBone(boneMap, '上半身2'),
    neck: findBone(boneMap, '首'),
    head: findBone(boneMap, '頭'),
    legL: findBone(boneMap, '左足'),
    kneeL: findBone(boneMap, '左ひざ'),
    ankleL: findBone(boneMap, '左足首'),
    legR: findBone(boneMap, '右足'),
    kneeR: findBone(boneMap, '右ひざ'),
    ankleR: findBone(boneMap, '右足首'),
    armL: findBone(boneMap, '左腕'),
    elbowL: findBone(boneMap, '左ひじ'),
    armR: findBone(boneMap, '右腕'),
    elbowR: findBone(boneMap, '右ひじ'),
  };

  // A-pose arm rest lowering: in RH coords (+X right, -Z forward), rotating left arm (-X) by +Z lowers it,
  // rotating right arm (+X) by -Z lowers it.
  const ARM_REST_Z = 0.72;
  const smooth = (cur: number, target: number, alpha: number): number => cur + (target - cur) * alpha;

  const updatePose = (pose: CheyannePose): void => {
    const a = 0.28;
    const air = pose.airborne ? 1 : 0;
    const m = pose.moveFactor;
    const fwd = pose.fwdFactor;
    const str = pose.strafeFactor;
    const s = pose.stride;
    const crouch = pose.crouch ?? 0;
    const aim = Math.max(-0.7, Math.min(0.7, pose.aimPitch ?? 0));
    const phase = pose.phaseOffset ?? 0;

    // Slight forward/back stride swing (in RH coords around +X: +theta swings -Y leg toward -Z forward)
    const swingAmp = m * 0.62 * (0.45 + 0.55 * Math.abs(fwd));
    const strafeFlare = s * Math.abs(str) * 0.22;

    const legLX = pose.airborne ? 0.55 : crouch > 0.2 ? 0.55 * crouch : s * swingAmp;
    const legRX = pose.airborne ? -0.25 : crouch > 0.2 ? 0.55 * crouch : -s * swingAmp;
    const legLZ = pose.airborne ? -0.05 : -str * 0.08 + strafeFlare;
    const legRZ = pose.airborne ? 0.05 : -str * 0.08 - strafeFlare;

    // Knee bends backward (-theta around +X)
    const kneeLX = pose.airborne ? -0.95 : crouch > 0.2 ? -0.95 * crouch : -Math.max(0, -s * m) * 0.75 - m * 0.14 - pose.landDip * 0.45;
    const kneeRX = pose.airborne ? -0.45 : crouch > 0.2 ? -0.95 * crouch : -Math.max(0, s * m) * 0.75 - m * 0.14 - pose.landDip * 0.45;

    if (bones.legL) {
      bones.legL.rotation.x = smooth(bones.legL.rotation.x, legLX, a);
      bones.legL.rotation.z = smooth(bones.legL.rotation.z, legLZ, a);
    }
    if (bones.legR) {
      bones.legR.rotation.x = smooth(bones.legR.rotation.x, legRX, a);
      bones.legR.rotation.z = smooth(bones.legR.rotation.z, legRZ, a);
    }
    if (bones.kneeL) bones.kneeL.rotation.x = smooth(bones.kneeL.rotation.x, kneeLX, a);
    if (bones.kneeR) bones.kneeR.rotation.x = smooth(bones.kneeR.rotation.x, kneeRX, a);
    if (bones.ankleL) bones.ankleL.rotation.x = smooth(bones.ankleL.rotation.x, -(legLX + kneeLX) * 0.35, a);
    if (bones.ankleR) bones.ankleR.rotation.x = smooth(bones.ankleR.rotation.x, -(legRX + kneeRX) * 0.35, a);

    // Arms: lower from A-pose, counter-swing on run (or raise right arm to aim in PvP)
    const armSwing = s * m * 0.58;
    const armLX = pose.airborne ? -0.35 : pose.holdingGun ? 0.55 + aim * 0.35 : -armSwing;
    const armRX = pose.airborne ? 0.25 : pose.holdingGun ? 0.92 + aim * 0.75 : armSwing;
    const elbowLX = pose.holdingGun ? 0.65 : 0.18 + Math.max(0, -armSwing) * 0.45;
    const elbowRX = pose.holdingGun ? 0.35 : 0.18 + Math.max(0, armSwing) * 0.45;

    if (bones.armL) {
      bones.armL.rotation.z = smooth(bones.armL.rotation.z, ARM_REST_Z + (pose.airborne ? -0.18 : 0), a);
      bones.armL.rotation.x = smooth(bones.armL.rotation.x, armLX, a);
    }
    if (bones.armR) {
      bones.armR.rotation.z = smooth(bones.armR.rotation.z, -ARM_REST_Z + (pose.airborne ? 0.18 : 0), a);
      bones.armR.rotation.x = smooth(bones.armR.rotation.x, armRX, a);
    }
    if (bones.elbowL) bones.elbowL.rotation.x = smooth(bones.elbowL.rotation.x, elbowLX, a);
    if (bones.elbowR) bones.elbowR.rotation.x = smooth(bones.elbowR.rotation.x, elbowRX, a);

    // Spine / torso: run lean (-X tilts forward toward -Z), strafe roll, counter-twist & hit flinch
    const idleBreath = Math.sin(pose.time * 0.0028 + phase) * 0.025 * (1 - m);
    const leanX = -fwd * 0.12 + (pose.airborne ? 0.08 : 0) + pose.hitFlinch * 0.34 - crouch * 0.16;
    const rollZ = str * 0.09;
    const twistY = s * m * 0.12 * (1 - air);

    if (bones.upperBody) {
      bones.upperBody.rotation.x = smooth(bones.upperBody.rotation.x, leanX * 0.55 + idleBreath, a);
      bones.upperBody.rotation.z = smooth(bones.upperBody.rotation.z, rollZ, a);
      bones.upperBody.rotation.y = smooth(bones.upperBody.rotation.y, twistY, a);
    }
    if (bones.upperBody2) {
      bones.upperBody2.rotation.x = smooth(bones.upperBody2.rotation.x, leanX * 0.45 + aim * 0.2 + idleBreath, a);
      bones.upperBody2.rotation.y = smooth(bones.upperBody2.rotation.y, twistY * 0.5, a);
    }
    if (bones.head) {
      bones.head.rotation.x = smooth(bones.head.rotation.x, -leanX * 0.5 + aim * 0.35 - pose.hitFlinch * 0.18, a);
    }

    // Vertical run bob & landing dip on the model root (doesn't shift hitboxes unpredictably)
    const runBob = Math.abs(s) * 2.2 * m * (1 - air);
    const dipOffset = -pose.landDip * 4.2;
    cloned.position.y = runBob + dipOffset;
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

  return { root, meshes, bones, updatePose, setFlashMaterial };
};
