import * as THREE from 'three';
import { CLIP_CONTRACT, type ClipContractEntry } from './clipContract';

interface JsonTrack {
  name: string;
  type: 'quaternion' | 'vector' | 'number';
  times: number[];
  values: number[];
}

interface JsonClipData {
  name: string;
  duration?: number;
  tracks: JsonTrack[];
}

interface JsonClipIndex {
  clips: Array<{ name: string; file: string }>;
}

const clipCache = new Map<string, THREE.AnimationClip>();
let loggedPlaceholderWarning = false;
const loggedMissingClipWarnings = new Set<string>();

/**
 * Collects all bone/node names under a skeleton root so reworked clips can be
 * strictly validated before creating AnimationActions.
 */
export const collectSkeletonBoneNames = (root: THREE.Object3D): Set<string> => {
  const names = new Set<string>();
  root.traverse((obj) => {
    if (obj.name) names.add(obj.name);
  });
  return names;
};

/**
 * Validates every track's target bone name against the loaded skeleton.
 * Throws a clear error listing all missing bone names.
 */
export const validateClipBones = (clip: THREE.AnimationClip, boneNames: Set<string>): void => {
  const missing: string[] = [];
  for (const track of clip.tracks) {
    const dot = track.name.indexOf('.');
    const targetName = dot > 0 ? track.name.slice(0, dot) : track.name;
    if (!boneNames.has(targetName)) {
      missing.push(targetName);
    }
  }
  if (missing.length > 0) {
    const unique = Array.from(new Set(missing));
    throw new Error(`[clipLoader] Clip "${clip.name}" targets missing bones: ${unique.join(', ')}`);
  }
};

const buildClipFromJson = (data: JsonClipData): THREE.AnimationClip => {
  const tracks: THREE.KeyframeTrack[] = data.tracks.map((t) => {
    if (t.type === 'quaternion') {
      return new THREE.QuaternionKeyframeTrack(t.name, t.times, t.values);
    }
    if (t.type === 'vector') {
      return new THREE.VectorKeyframeTrack(t.name, t.times, t.values);
    }
    return new THREE.NumberKeyframeTrack(t.name, t.times, t.values);
  });
  const clip = new THREE.AnimationClip(data.name, data.duration ?? -1, tracks);
  clip.optimize();
  return clip;
};

/**
 * Deterministic no-op placeholder clip carrying a single dummy quaternion key
 * on `root`? No — never touch `root` rotation. Uses an empty track list with
 * the exact contract duration so LoopOnce / finished events and weights work.
 */
const buildPlaceholderClip = (entry: ClipContractEntry): THREE.AnimationClip => {
  const clip = new THREE.AnimationClip(entry.name, entry.duration, []);
  return clip;
};

export interface LoadClipsOptions {
  baseUrl?: string;
  gltfAnimations?: readonly THREE.AnimationClip[];
  skeletonRoot: THREE.Object3D;
}

/**
 * Phase 2B-ADAPTER runtime contract:
 * 1) Attempts to load `assets/animations/index.json` + per-clip JSON files.
 * 2) Validates every reworked clip's target bone names against the skeleton.
 * 3) Falls back to `gltf.animations` (reworked clips override by name).
 * 4) If neither exists, logs a single warning and registers contract placeholders.
 */
export const loadContractClips = async (opts: LoadClipsOptions): Promise<Map<string, THREE.AnimationClip>> => {
  const baseUrl = (opts.baseUrl ?? './assets/animations').replace(/\/$/, '');
  const boneNames = collectSkeletonBoneNames(opts.skeletonRoot);
  const result = new Map<string, THREE.AnimationClip>();

  // 1) Seed from glTF embedded clips if any exist
  if (opts.gltfAnimations) {
    for (const raw of opts.gltfAnimations) {
      const cached = clipCache.get(raw.name);
      if (cached) {
        result.set(cached.name, cached);
        continue;
      }
      const optimized = raw.clone();
      optimized.optimize();
      clipCache.set(optimized.name, optimized);
      result.set(optimized.name, optimized);
    }
  }

  // 2) Try loading reworked clips from assets/animations/index.json
  let loadedAnyJson = false;
  try {
    const res = await fetch(`${baseUrl}/index.json`);
    if (res.ok) {
      const index = (await res.json()) as JsonClipIndex;
      if (Array.isArray(index.clips)) {
        await Promise.all(
          index.clips.map(async (item) => {
            const existing = clipCache.get(item.name);
            if (existing) {
              result.set(existing.name, existing);
              loadedAnyJson = true;
              return;
            }
            const clipRes = await fetch(`${baseUrl}/${item.file}`);
            if (!clipRes.ok) return;
            const json = (await clipRes.json()) as JsonClipData;
            const clip = buildClipFromJson(json);
            validateClipBones(clip, boneNames);
            clipCache.set(clip.name, clip);
            result.set(clip.name, clip);
            loadedAnyJson = true;
          }),
        );
      }
    }
  } catch {
    // Graceful fallback when assets/animations/ does not exist yet
  }

  if (!loadedAnyJson && (!opts.gltfAnimations || opts.gltfAnimations.length === 0)) {
    if (!loggedPlaceholderWarning) {
      loggedPlaceholderWarning = true;
      console.warn('no reworked clips yet; placeholder mode active');
    }
  }

  // 3) Ensure all 42 contract clip names exist (placeholders log warning ONCE per clip)
  for (const entry of CLIP_CONTRACT) {
    if (!result.has(entry.name)) {
      if (!loggedMissingClipWarnings.has(entry.name)) {
        loggedMissingClipWarnings.add(entry.name);
        if (loadedAnyJson) {
          console.warn(`[clipLoader] Missing contract clip "${entry.name}" — registering placeholder (${entry.duration}s).`);
        }
      }
      const placeholder = clipCache.get(`__ph__${entry.name}`) ?? buildPlaceholderClip(entry);
      clipCache.set(`__ph__${entry.name}`, placeholder);
      result.set(entry.name, placeholder);
    }
  }

  return result;
};
