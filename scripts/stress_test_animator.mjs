/**
 * Pure-Node stress-test harness for CharacterAnimator (no browser, no WebGLRenderer).
 * Loads the REAL 19 procedural clips from public/assets/animations/index.json
 * (remaining 23 contract clips use placeholders), runs runStressTest() on a mock
 * 504-joint skeleton (KEY_BONES + all 36 PRIMARY_SPRING_BONES), asserts
 * nanFound=false, explodedRotationFound=false, stuckHitFound=false, and prints
 * real-load avgStepMs / maxStepMs.
 *
 * Run from repo root:
 *   node scripts/stress_test_animator.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';

const repoRoot = resolve(import.meta.dirname, '..');
const cacheRoot = join(repoRoot, 'node_modules', '.cache');
mkdirSync(cacheRoot, { recursive: true });
const tmpDir = mkdtempSync(join(cacheRoot, 'anim-stress-'));
const entryFile = resolve(repoRoot, 'src/animation/CharacterAnimator.ts');
const contractFile = resolve(repoRoot, 'src/animation/clipContract.ts');
const animDir = resolve(repoRoot, 'public/assets/animations');

async function loadBundledModules() {
  const esbuild = await import('esbuild');
  const animOut = join(tmpDir, 'CharacterAnimator.mjs');
  const contractOut = join(tmpDir, 'clipContract.mjs');

  await esbuild.build({
    entryPoints: [entryFile],
    outfile: animOut,
    bundle: true,
    platform: 'node',
    format: 'esm',
    external: ['three'],
    logLevel: 'silent',
  });
  await esbuild.build({
    entryPoints: [contractFile],
    outfile: contractOut,
    bundle: true,
    platform: 'node',
    format: 'esm',
    external: ['three'],
    logLevel: 'silent',
  });

  const [{ CharacterAnimator }, { KEY_BONES, PRIMARY_SPRING_BONES }] = await Promise.all([
    import(pathToFileURL(animOut).href),
    import(pathToFileURL(contractOut).href),
  ]);
  return { CharacterAnimator, KEY_BONES, PRIMARY_SPRING_BONES };
}

function loadRealProceduralClips() {
  const indexPath = join(animDir, 'index.json');
  if (!existsSync(indexPath)) return [];
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const clips = [];
  for (const item of index.clips ?? []) {
    const data = JSON.parse(readFileSync(join(animDir, item.file), 'utf8'));
    const tracks = data.tracks.map((t) => {
      if (t.type === 'quaternion') return new THREE.QuaternionKeyframeTrack(t.name, t.times, t.values);
      if (t.type === 'vector') return new THREE.VectorKeyframeTrack(t.name, t.times, t.values);
      return new THREE.NumberKeyframeTrack(t.name, t.times, t.values);
    });
    clips.push(new THREE.AnimationClip(data.name, data.duration ?? -1, tracks));
  }
  return clips;
}

function buildMock504Skeleton(KEY_BONES, PRIMARY_SPRING_BONES) {
  const scene = new THREE.Scene();
  const rootBone = new THREE.Bone();
  rootBone.name = KEY_BONES.root ?? 'root';
  const bones = [rootBone];
  const seen = new Set([rootBone.name]);

  const addBone = (name, parent, y = 0.05) => {
    if (seen.has(name)) return bones.find((b) => b.name === name);
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(0, y, 0);
    parent.add(b);
    bones.push(b);
    seen.add(name);
    return b;
  };

  const pelvis = addBone(KEY_BONES.pelvis, rootBone, 1.05);
  const spine1 = addBone(KEY_BONES.spine1, pelvis, 0.13);
  const spine2 = addBone(KEY_BONES.spine2, spine1, 0.08);
  const neck1 = addBone(KEY_BONES.neck1 ?? 'neck_01', spine2, 0.25);
  const head = addBone(KEY_BONES.head, neck1, 0.07);

  const thighL = addBone(KEY_BONES.thighL, pelvis, -0.05);
  const calfL = addBone(KEY_BONES.calfL, thighL, -0.45);
  const footL = addBone(KEY_BONES.footL, calfL, -0.42);
  addBone(KEY_BONES.ballL, footL, -0.07);

  const thighR = addBone(KEY_BONES.thighR, pelvis, -0.05);
  const calfR = addBone(KEY_BONES.calfR, thighR, -0.45);
  const footR = addBone(KEY_BONES.footR, calfR, -0.42);
  addBone(KEY_BONES.ballR, footR, -0.07);

  addBone(KEY_BONES.scabbardL1, thighL, -0.1);
  addBone(KEY_BONES.scabbardL2, thighL, -0.2);

  for (const name of Object.values(KEY_BONES)) {
    if (typeof name === 'string') addBone(name, spine2, 0.02);
  }

  for (const [group, list] of Object.entries(PRIMARY_SPRING_BONES)) {
    const parent = group === 'hair' || group === 'bangs' ? head : group === 'skirt' ? pelvis : spine2;
    for (const name of list) addBone(name, parent, 0.04);
  }

  let idx = 0;
  while (bones.length < 504) addBone(`mock_joint_${idx++}`, spine2, 0.01);

  const geom = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  const mat = new THREE.MeshBasicMaterial();
  const skinned = new THREE.SkinnedMesh(geom, mat);
  skinned.name = 'Mock_Asteria_Body';
  skinned.add(rootBone);
  skinned.bind(new THREE.Skeleton(bones));
  scene.add(skinned);
  scene.updateMatrixWorld(true);

  return { scene, skinned, boneCount: bones.length };
}

try {
  const { CharacterAnimator, KEY_BONES, PRIMARY_SPRING_BONES } = await loadBundledModules();
  const { scene, boneCount } = buildMock504Skeleton(KEY_BONES, PRIMARY_SPRING_BONES);
  assert.equal(boneCount, 504, `Expected 504 mock joints, got ${boneCount}`);

  const realClips = loadRealProceduralClips();
  const realCount = realClips.length;
  const placeholderCount = 42 - realCount;
  console.log(`Loaded clips: ${realCount} real + ${placeholderCount} placeholder = 42 total`);

  const animator = new CharacterAnimator(scene);
  await animator.init({ gltfAnimations: realClips });

  assert.equal(animator.clips.size, 42, `Expected 42 clips, got ${animator.clips.size}`);
  assert.equal(animator.springs.primaryCount, 36, `Expected 36 primary springs, got ${animator.springs.primaryCount}`);

  const report = animator.runStressTest();
  console.log('=== CharacterAnimator REAL-LOAD Node Stress Test ===');
  console.log(JSON.stringify(report, null, 2));
  console.log(`avgStepMs: ${report.avgStepMs.toFixed(4)} ms (budget 0.3000 ms)`);
  console.log(`maxStepMs: ${report.maxStepMs.toFixed(4)} ms`);

  assert.equal(report.nanFound, false, 'nanFound must be false');
  assert.equal(report.explodedRotationFound, false, 'explodedRotationFound must be false');
  assert.equal(report.stuckHitFound, false, 'stuckHitFound must be false');
  console.log('PASS: all stress-test assertions satisfied.');
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
