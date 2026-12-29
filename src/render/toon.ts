import * as THREE from 'three';

let toonRamp3: THREE.DataTexture | null = null;
let toonRampSoft2: THREE.DataTexture | null = null;
const matCache = new WeakMap<THREE.Material, THREE.Material>();

/**
 * 3-step cel-shading ramp for clothes, hair, weapons, and environment (razor-sharp bands via NearestFilter).
 */
export const getToonRamp3 = (): THREE.DataTexture => {
  if (toonRamp3) return toonRamp3;
  const data = new Uint8Array([
    102, 102, 102, 255,
    176, 176, 176, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  toonRamp3 = tex;
  return tex;
};

/**
 * Soft warm anime face/skin ramp so faces stay bright, warm, and clean
 * without harsh grey shadow bands across the nose, cheeks, or eye sockets.
 */
export const getToonRampSoft2 = (): THREE.DataTexture => {
  if (toonRampSoft2) return toonRampSoft2;
  const data = new Uint8Array([
    236, 214, 210, 255,
    244, 228, 224, 255,
    253, 248, 246, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  toonRampSoft2 = tex;
  return tex;
};

export interface ToonConvertOptions {
  softFaceRamp?: boolean;
  /** Render luminous facial details (eyes, highlights, teeth, lashes) unlit so they never turn grey. */
  unlit?: boolean;
  anisotropy?: number;
}

/**
 * Converts a MeshStandardMaterial (or keeps an existing MeshToonMaterial) into a crisp
 * cel-shaded MeshToonMaterial (or unlit MeshBasicMaterial for anime eyes/details) while
 * caching shared materials to preserve draw-call batching.
 */
export const toToonMaterial = (
  mat: THREE.Material,
  opts: ToonConvertOptions = {},
): THREE.Material => {
  if (mat instanceof THREE.MeshToonMaterial || mat instanceof THREE.MeshBasicMaterial) return mat;
  if (!(mat instanceof THREE.MeshStandardMaterial)) return mat;

  const cached = matCache.get(mat);
  if (cached) return cached;

  const map = mat.map;
  if (map && opts.anisotropy) {
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.anisotropy = opts.anisotropy;
    map.needsUpdate = true;
  }

  if (opts.unlit) {
    const basic = new THREE.MeshBasicMaterial({
      name: mat.name,
      color: mat.color.clone(),
      map: map ?? null,
      transparent: mat.transparent,
      opacity: mat.opacity,
      alphaTest: mat.alphaTest,
      depthWrite: mat.depthWrite,
      depthTest: mat.depthTest,
      side: mat.side,
      polygonOffset: mat.polygonOffset,
      polygonOffsetFactor: mat.polygonOffsetFactor,
      polygonOffsetUnits: mat.polygonOffsetUnits,
      fog: mat.fog,
    });
    matCache.set(mat, basic);
    return basic;
  }

  const toon = new THREE.MeshToonMaterial({
    name: mat.name,
    color: mat.color.clone(),
    map: map ?? null,
    gradientMap: opts.softFaceRamp ? getToonRampSoft2() : getToonRamp3(),
    emissive: opts.softFaceRamp ? new THREE.Color(0xffe8e2) : mat.emissive.clone(),
    emissiveIntensity: opts.softFaceRamp ? 0.08 : mat.emissiveIntensity,
    emissiveMap: mat.emissiveMap ?? null,
    transparent: mat.transparent,
    opacity: mat.opacity,
    alphaTest: mat.alphaTest,
    depthWrite: mat.depthWrite,
    depthTest: mat.depthTest,
    side: mat.side,
    polygonOffset: mat.polygonOffset,
    polygonOffsetFactor: mat.polygonOffsetFactor,
    polygonOffsetUnits: mat.polygonOffsetUnits,
    fog: mat.fog,
  });

  matCache.set(mat, toon);
  return toon;
};

/**
 * Recursively converts all MeshStandardMaterial instances under an Object3D to cel-shaded MeshToonMaterial.
 */
export const applyToonToObject = (root: THREE.Object3D, anisotropy = 4): void => {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.userData.skipToon || obj.userData.isToonOutline) return;
    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map((m) => toToonMaterial(m, { anisotropy }));
    } else if (obj.material) {
      obj.material = toToonMaterial(obj.material, { anisotropy });
    }
  });
};

const outlineMatCache = new Map<string, THREE.MeshToonMaterial>();

/**
 * Creates a solid anime ink inverted-hull outline material that automatically supports
 * Three.js skeletal skinning (USE_SKINNING), morph targets, and fog.
 * Uses emissive ink color with black diffuse so lighting never turns outlines muddy.
 */
export const getOutlineMaterial = (thickness = 0.22, hexColor = 0x261d2b): THREE.MeshToonMaterial => {
  const key = `${thickness.toFixed(3)}_${hexColor.toString(16)}`;
  const existing = outlineMatCache.get(key);
  if (existing) return existing;

  const ink = new THREE.MeshToonMaterial({
    color: 0x000000,
    emissive: new THREE.Color(hexColor),
    emissiveIntensity: 1.0,
    side: THREE.BackSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    fog: true,
  });

  ink.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineWidth = { value: thickness };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uOutlineWidth;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\ntransformed += normalize(objectNormal) * uOutlineWidth;',
      );
  };
  ink.customProgramCacheKey = () => `toon_outline_${key}`;

  outlineMatCache.set(key, ink);
  return ink;
};
