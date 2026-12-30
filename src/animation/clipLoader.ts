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
const auditScoreCache = new Map<string, number>();
const inFlightIndexCache = new Map<string, Promise<JsonClipIndex | null>>();
const inFlightClipCache = new Map<string, Promise<JsonClipData | null>>();
const MAX_CONCURRENT_FETCHES = 6;

let loggedPlaceholderWarning = false;
const loggedMissingClipWarnings = new Set<string>();

/** Returns cached clip audit minScore values without re-fetching any JSON files. */
export const getClipAuditScores = (): ReadonlyMap<string, number> => auditScoreCache;

declare const process: { cwd(): string } | undefined;

const fetchJsonWithDedup = <T>(
  url: string,
  cache: Map<string, Promise<T | null>>,
): Promise<T | null> => {
  const existing = cache.get(url);
  if (existing) return existing;
  const p = (async (): Promise<T | null> => {
    try {
      if (typeof window === 'undefined' && typeof process !== 'undefined') {
        const fsMod = 'node:' + 'fs';
        const pathMod = 'node:' + 'path';
        // @ts-ignore - node:fs is not typed in browser-only tsconfig
        const fs = await import(/* @vite-ignore */ fsMod);
        // @ts-ignore - node:path is not typed in browser-only tsconfig
        const path = await import(/* @vite-ignore */ pathMod);
        const resolved = path.resolve(process.cwd(), 'public', url.replace(/^\.\//, ''));
        return JSON.parse(fs.readFileSync(resolved, 'utf8')) as T;
      }
      const res = await fetch(url);
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch (err) {
      console.warn(`[clipLoader] Failed to fetch ${url}:`, err);
      return null;
    }
  })();
  cache.set(url, p);
  return p;
};

const runWithConcurrency = async <T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> => {
  let cursor = 0;
  const runner = async (): Promise<void> => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx]);
    }
  };
  const workers: Promise<void>[] = [];
  const count = Math.min(Math.max(1, limit), items.length);
  for (let i = 0; i < count; i++) workers.push(runner());
  await Promise.all(workers);
};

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

  // 2) Try loading reworked clips from assets/animations/index.json (deduped + throttled)
  let loadedAnyJson = false;
  try {
    const index = await fetchJsonWithDedup<JsonClipIndex>(
      `${baseUrl}/index.json`,
      inFlightIndexCache,
    );
    if (index && Array.isArray(index.clips)) {
      await runWithConcurrency(index.clips, MAX_CONCURRENT_FETCHES, async (item) => {
        const existing = clipCache.get(item.name);
        if (existing) {
          result.set(existing.name, existing);
          loadedAnyJson = true;
          return;
        }
        const json = await fetchJsonWithDedup<JsonClipData & { audit?: { minScore?: number } }>(
          `${baseUrl}/${item.file}`,
          inFlightClipCache,
        );
        if (!json) return;
        if (typeof json.audit?.minScore === 'number') {
          auditScoreCache.set(json.name, json.audit.minScore);
        }
        const cachedAfterWait = clipCache.get(json.name);
        if (cachedAfterWait) {
          result.set(cachedAfterWait.name, cachedAfterWait);
          loadedAnyJson = true;
          return;
        }
        const clip = buildClipFromJson(json);
        validateClipBones(clip, boneNames);
        clipCache.set(clip.name, clip);
        result.set(clip.name, clip);
        loadedAnyJson = true;
      });
    }
  } catch (err) {
    console.warn('[clipLoader] Error loading animation clips:', err);
  }

  if (!loadedAnyJson && (!opts.gltfAnimations || opts.gltfAnimations.length === 0)) {
    if (!loggedPlaceholderWarning) {
      loggedPlaceholderWarning = true;
      console.warn('no reworked clips yet; placeholder mode active');
    }
  }

  // 3) Ensure all 34 contract clip names exist (placeholders log warning ONCE per clip)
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
