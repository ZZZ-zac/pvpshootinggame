import * as THREE from 'three';

/**
 * WP 4.1 — ReadyOrNot/ Asteria PBR companion maps bound at runtime.
 *
 * Extracted by `tools/extract_asteria_maps.mjs` into `public/textures/asteria/`:
 *  - `_n`   tangent-space normal maps (GLB meshes already carry TANGENT) -> MeshToonMaterial.normalMap
 *  - `_rmo` UE R=roughness / G=metallic / B=AO packs -> shader injection:
 *           AO darkens `outgoingLight`, roughness drives a hard "cel specular" band (cloth sheen, zippers, buckles)
 *  - `T_c_AsteriaSSR01_slg_hair_spc` streak mask -> anime "angel-ring" fresnel band on hair
 *  - `T_RampMap_Linear_RGBAHalf` GF2 4-band cel ramp (row 5) -> gradientMap for cloth/body/hair
 *
 * `asteria_winter.glb` is never modified; everything lives as external runtime files.
 */

export interface AsteriaMapEntry {
  file: string;
  width: number;
  height: number;
}
export interface AsteriaMaterialEntry {
  n?: string;
  rmo?: string;
  hairSpc?: string;
  normalScale?: number;
}
interface AsteriaManifest {
  base: string;
  maps: Record<string, AsteriaMapEntry | null>;
  materials: Record<string, AsteriaMaterialEntry>;
}

export interface AsteriaMapsTuning {
  /** AO strength from rmo.B (0 = off). */
  aoStrength: number;
  /** Cel-specular intensity (0 = off). */
  specStrength: number;
  /** Smoothstep threshold on pow(N.H, exponent). */
  specThreshold: number;
  hairStrength: number;
  hairBandLo: number;
  hairBandHi: number;
  /** Replaces the synthetic 3-step ramp with the GF2 LUT for cloth/body/hair. */
  useGltRamp: boolean;
  enabled: boolean;
  /** Bumped by applyAllTuning; part of the program cache key (baked literals). */
  version: number;
}

export const asteriaMapsTuning: AsteriaMapsTuning = {
  aoStrength: 0.38,
  specStrength: 0.42,
  specThreshold: 0.5,
  hairStrength: 0.55,
  hairBandLo: 0.42,
  hairBandHi: 0.62,
  useGltRamp: true,
  enabled: true,
  version: 1,
};

export const asteriaMapsStatus = {
  loaded: false,
  failed: false,
  registered: 0,
  bound: 0,
};

const pending = new Map<string, Set<THREE.Material>>();
const applied = new WeakSet<THREE.Material>();
const textureCache = new Map<string, THREE.Texture>();
let manifest: AsteriaManifest | null = null;
let started = false;
let hookSerial = 0;
let lastTuningSnap = '';
const HAIR_COLOR = new THREE.Color(0xf6efe6);

/** Called by the GLB loader for every converted toon material (cheap; async apply later). */
export const registerAsteriaMaterial = (name: string, mat: THREE.Material): void => {
  if (!manifest) {
    let set = pending.get(name);
    if (!set) {
      set = new Set();
      pending.set(name, set);
    }
    set.add(mat);
    return;
  }
  asteriaMapsStatus.registered++;
  applyToMaterial(name, mat);
};

const loadTexture = (base: string, entry: AsteriaMapEntry, srgb: boolean): THREE.Texture => {
  const url = `${base}${entry.file}`;
  const cached = textureCache.get(url);
  if (cached) return cached;
  const tex = new THREE.TextureLoader().load(url, () => {
    applyAllTuning();
  });
  tex.flipY = false; // glTF UV convention (TEXCOORD_0 origin at top-left)
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  textureCache.set(url, tex);
  return tex;
};

const installShaderHook = (mat: THREE.Material, withRmo: boolean, withHair: boolean): void => {
  const anyMat = mat as THREE.MeshToonMaterial & { asteriaHook?: boolean; defines?: Record<string, unknown> };
  if (anyMat.asteriaHook) return;
  anyMat.asteriaHook = true;
  const uniforms = {
    uRmoMap: { value: null as THREE.Texture | null },
    uHairSpc: { value: null as THREE.Texture | null },
  };
  mat.userData.asteriaUniforms = uniforms;
  const defines: string[] = [];
  if (withRmo) defines.push('AST_RMO');
  if (withHair) defines.push('AST_HAIR');
  anyMat.defines = { ...(anyMat.defines ?? {}), ...Object.fromEntries(defines.map((d) => [d, ''])) };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    // Scalar tuning is baked as GLSL literals: values assigned in onBeforeCompile did not
    // reach the GPU reliably on this pipeline, while compile-time constants always do.
    const t = asteriaMapsTuning;
    const f = (v: number): string => (Math.round(v * 1000) / 1000).toFixed(3);
    const aoS = f(t.enabled ? t.aoStrength : 0);
    const specS = f(t.enabled ? t.specStrength : 0);
    const specLo = f(t.specThreshold);
    const hairS = f(t.enabled ? t.hairStrength : 0);
    const hairLo = f(t.hairBandLo);
    const hairHi = f(t.hairBandHi);
    const hairCol = `${f(HAIR_COLOR.r)}, ${f(HAIR_COLOR.g)}, ${f(HAIR_COLOR.b)}`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vAstUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAstUv = uv;');
    let fragCommon = '#include <common>\nvarying vec2 vAstUv;\n';
    if (withRmo) fragCommon += 'uniform sampler2D uRmoMap;\n';
    if (withHair) fragCommon += 'uniform sampler2D uHairSpc;\n';
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', fragCommon);
    // Anchor BEFORE <opaque_fragment>: that chunk itself does
    // `gl_FragColor = vec4( outgoingLight, diffuseColor.a )` in three r180, so anything
    // appended after it would modify outgoingLight only after it was already written out
    // (root cause of the earlier 0-pixel AO/spec/ring diffs).
    let inject = '';
    if (withRmo) {
      inject += [
        'vec3 astRmo = texture2D(uRmoMap, vAstUv).rgb;',
        `float astAo = mix(1.0, astRmo.b, ${aoS});`,
        'outgoingLight *= astAo;',
        '#if NUM_DIR_LIGHTS > 0',
        '  float astRough = clamp(astRmo.r, 0.06, 1.0);',
        '  vec3 astH = normalize(geometryViewDir + directionalLights[0].direction);',
        '  float astNdh = clamp(dot(geometryNormal, astH), 0.0, 1.0);',
        '  float astNdl = dot(geometryNormal, directionalLights[0].direction);',
        '  float astExp = mix(160.0, 6.0, astRough);',
        '  float astPow = pow(astNdh, astExp);',
        `  float astBand = smoothstep(${specLo}, ${f(t.specThreshold + 0.02)}, astPow) * (1.0 - 0.6 * astRough);`,
        '  vec3 astSpecCol = mix(vec3(1.0), material.diffuseColor.rgb * 1.6 + 0.05, clamp(astRmo.g, 0.0, 1.0) * 0.6);',
        `  outgoingLight += astSpecCol * directionalLights[0].color * astBand * ${specS} * step(0.0, astNdl);`,
        '#endif',
      ].join('\n');
    }
    if (withHair) {
      inject += [
        // View-space normal Z is the most stable "facing the camera" measure for anime hair.
        'float astFres = 1.0 - clamp(geometryNormal.z, 0.0, 1.0);',
        `float astRing = smoothstep(${hairLo}, ${f(t.hairBandLo + 0.04)}, astFres) * (1.0 - smoothstep(${hairHi}, ${f(t.hairBandHi + 0.04)}, astFres));`,
        'vec3 astSpc = texture2D(uHairSpc, vAstUv).rgb;',
        'float astMask = max(astSpc.r, max(astSpc.g, astSpc.b));',
        `outgoingLight += vec3(${hairCol}) * astRing * (0.30 + 1.4 * astMask) * ${hairS};`,
      ].join('\n');
    }
    if (inject) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `${inject}\n#include <opaque_fragment>`);
    }
  };
  // Unique per material AND tuning version: three only calls onBeforeCompile on a
  // program-cache miss; the version recompiles baked literals when sliders change.
  const serial = ++hookSerial;
  mat.customProgramCacheKey = () => `asteria_${withRmo ? 'r' : ''}${withHair ? 'h' : ''}_${serial}_v${asteriaMapsTuning.version}`;
  mat.needsUpdate = true;
};

const applyToMaterial = (name: string, mat: THREE.Material): void => {
  if (!manifest || !(mat instanceof THREE.MeshToonMaterial)) return;
  const entry = manifest.materials[name];
  if (!entry) return;
  const base = manifest.base;
  const get = (key: string | undefined): AsteriaMapEntry | null => (key ? manifest!.maps[key] ?? null : null);
  let changed = false;
  const nEntry = get(entry.n);
  const rmoEntry = get(entry.rmo);
  const hairEntry = get(entry.hairSpc);
  if (nEntry) {
    const s = entry.normalScale ?? 0.8;
    mat.normalMap = loadTexture(base, nEntry, false);
    mat.normalScale = new THREE.Vector2(s, s);
    changed = true;
  }
  if (rmoEntry || hairEntry) {
    installShaderHook(mat, Boolean(rmoEntry), Boolean(hairEntry));
    const u = mat.userData.asteriaUniforms as Record<string, { value: unknown }> | undefined;
    if (u && rmoEntry) u.uRmoMap.value = loadTexture(base, rmoEntry, false);
    if (u && hairEntry) u.uHairSpc.value = loadTexture(base, hairEntry, false);
    changed = true;
  }
  if (!name.includes('faceuber') && get('ramp')) {
    if (mat.userData.origGradientMap === undefined) {
      // Remember the procedural ramp so the dev panel can A/B back to it.
      mat.userData.origGradientMap = mat.gradientMap ?? null;
    }
    if (asteriaMapsTuning.useGltRamp) {
      const ramp = get('ramp')!;
      const tex = loadTexture(base, ramp, false);
      tex.wrapS = THREE.RepeatWrapping; // three samples x = NdotL*0.5+0.5
      if (mat.gradientMap !== tex) {
        mat.gradientMap = tex;
        changed = true;
      }
    }
  }
  if (changed && !applied.has(mat)) {
    applied.add(mat);
    asteriaMapsStatus.bound++;
  }
  mat.needsUpdate = true;
};

/** Push live tuning values into every bound material (dev panel sliders). */
export const applyAllTuning = (): void => {
  const t = asteriaMapsTuning;
  const snap = `${t.enabled}|${t.aoStrength}|${t.specStrength}|${t.specThreshold}|${t.hairStrength}|${t.hairBandLo}|${t.hairBandHi}|${t.useGltRamp}`;
  if (snap === lastTuningSnap) return;
  const first = lastTuningSnap === '';
  lastTuningSnap = snap;
  t.version++;
  const seen = new Set<THREE.Material>();
  for (const mats of pending.values()) {
    for (const mat of mats) {
      if (seen.has(mat)) continue;
      seen.add(mat);
      if (!mat.userData.asteriaUniforms) continue;
      // Scalar tuning is baked into the shader; a version bump recompiles on next draw.
      // Never triggers during load (uniforms are initialised from the same tuning values).
      if (!first) mat.needsUpdate = true;
    }
  }
};

/** Dev-panel toggle: swap every bound material between the GF2 LUT and the procedural ramp. */
export const setGltRamp = (on: boolean): void => {
  asteriaMapsTuning.useGltRamp = on;
  const ramp = manifest?.maps.ramp;
  const base = manifest?.base ?? '/';
  const tex = ramp ? loadTexture(base, ramp, false) : null;
  if (tex) tex.wrapS = THREE.RepeatWrapping;
  const seen = new Set<THREE.Material>();
  for (const mats of pending.values()) {
    for (const mat of mats) {
      if (seen.has(mat)) continue;
      seen.add(mat);
      if (!(mat instanceof THREE.MeshToonMaterial) || mat.userData.origGradientMap === undefined) continue;
      const orig = mat.userData.origGradientMap as THREE.Texture | null;
      const next = on && tex ? tex : orig;
      if (mat.gradientMap !== next) {
        mat.gradientMap = next;
        mat.needsUpdate = true;
      }
    }
  }
};

export const loadAsteriaMaps = async (baseUrl = '/'): Promise<void> => {
  if (started) return;
  started = true;
  try {
    const res = await fetch(`${baseUrl}textures/asteria/maps.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as AsteriaManifest;
    // manifest file paths already include the `textures/asteria/` prefix
    manifest = { ...data, base: baseUrl };
    asteriaMapsStatus.loaded = true;
    for (const [name, mats] of pending) {
      for (const mat of mats) applyToMaterial(name, mat);
    }
  } catch (err) {
    asteriaMapsStatus.failed = true;
    console.warn('[AsteriaMaps] maps.json unavailable; keeping procedural toon ramp', err);
  }
};
