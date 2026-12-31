/**
 * Build-time procedural clip generator for asteria_winter.glb (Segment 2.5a).
 * Generates the 19 procedural clips of the 42-clip contract:
 *   - 14 locomotion: idle, walk, run, sprint, crouch_idle, crouch_walk,
 *                    strafe_l, strafe_r, jump_start, jump_apex, jump_fall,
 *                    land, turn_l, turn_r
 *   - 4 hit-additive (upper-body ONLY): hit_front, hit_back, hit_left, hit_right
 *   - 1 hit-fullbody: stagger_heavy
 *
 * Writes schema-compatible JSON for src/animation/clipLoader.ts into:
 *   public/assets/animations/<clipname>.json
 *   public/assets/animations/index.json
 *
 * Idempotent: uses a deterministic Mulberry32 PRNG seeded by clip name.
 * Run from repo root:
 *   node tools/generate_procedural_clips.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as THREE from 'three';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const GLB_PATH = join(REPO_ROOT, 'public/models/asteria_winter.glb');
const OUT_DIR = join(REPO_ROOT, 'public/assets/animations');
const FPS = 30;
const DEG = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const LOOP_BLEND_FRAMES = 5;

const UPPER_BODY_BONES = [
  'spine_01', 'spine_02', 'neck_01', 'head',
  'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
  'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
];

const ALL_BONES = [
  'root', 'pelvis', 'thigh_l', 'calf_l', 'foot_l', 'ball_l',
  'thigh_r', 'calf_r', 'foot_r', 'ball_r',
  ...UPPER_BODY_BONES,
];

function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0 || 1e-6)));
  return t * t * (3 - 2 * t);
}

/**
 * Parse glTF 2.0 JSON chunk directly from asteria_winter.glb (Node-safe, zero browser globals).
 */
function loadGlbRestPose(glbPath) {
  const buf = readFileSync(glbPath);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const nodes = gltf.nodes;
  const parents = new Map();
  nodes.forEach((n, i) => {
    for (const c of n.children ?? []) parents.set(c, i);
  });
  const byName = new Map(nodes.map((n, i) => [n.name, i]));
  const restLocalT = new Map();
  const restLocalQ = new Map();
  const restWorldP = new Map();
  const restWorldQ = new Map();
  const parentName = new Map();

  const computeWorld = (idx) => {
    const chain = [];
    let cur = idx;
    while (cur !== undefined) {
      chain.push(cur);
      cur = parents.get(cur);
    }
    chain.reverse();
    const wp = new THREE.Vector3();
    const wq = new THREE.Quaternion();
    for (const ci of chain) {
      const n = nodes[ci];
      const lt = new THREE.Vector3(...(n.translation ?? [0, 0, 0]));
      const lq = new THREE.Quaternion(...(n.rotation ?? [0, 0, 0, 1]));
      wp.add(lt.applyQuaternion(wq));
      wq.multiply(lq).normalize();
    }
    return { wp, wq };
  };

  for (const name of ALL_BONES) {
    const idx = byName.get(name);
    if (idx === undefined) throw new Error(`Missing required bone "${name}" in GLB`);
    const n = nodes[idx];
    restLocalT.set(name, new THREE.Vector3(...(n.translation ?? [0, 0, 0])));
    restLocalQ.set(name, new THREE.Quaternion(...(n.rotation ?? [0, 0, 0, 1])).normalize());
    const pIdx = parents.get(idx);
    parentName.set(name, pIdx !== undefined ? nodes[pIdx].name : null);
    const { wp, wq } = computeWorld(idx);
    restWorldP.set(name, wp);
    restWorldQ.set(name, wq);
  }

  const footRestY = restWorldP.get('foot_l').y;
  const ballRestY = restWorldP.get('ball_l').y;
  const legLength =
    restWorldP.get('thigh_l').distanceTo(restWorldP.get('calf_l')) +
    restWorldP.get('calf_l').distanceTo(restWorldP.get('foot_l'));

  return { restLocalT, restLocalQ, restWorldP, restWorldQ, parentName, footRestY, ballRestY, legLength };
}

/** World-space Euler XYZ delta converted to bone-local quaternion relative to rest pose. */
function worldEulerToLocalQ(rest, boneName, rx, ry, rz) {
  const dwq = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));
  const wq = rest.restWorldQ.get(boneName);
  const invWq = wq.clone().invert();
  const lDelta = invWq.multiply(dwq).multiply(wq);
  return rest.restLocalQ.get(boneName).clone().multiply(lDelta).normalize();
}

function worldEulerToAdditiveQ(rest, boneName, rx, ry, rz) {
  const baseQ = rest.restLocalQ.get(boneName);
  const hitQ = worldEulerToLocalQ(rest, boneName, rx, ry, rz);
  return baseQ.clone().invert().multiply(hitQ).normalize();
}

/**
 * Two-lobe knee flexion curve (stance absorption bend peaking just after
 * heel-strike + deep swing bend, never locked at 0°). The larger stance base
 * keeps the leg compliant for FootIK foot locking and reads as a human stride
 * instead of a stilted "straight-leg" gait.
 */
function kneeFlexRad(phase, stanceFraction, stancePeakRad, swingPeakRad) {
  const p = ((phase % 1) + 1) % 1;
  if (p < stanceFraction) {
    const u = p / stanceFraction;
    // Early absorption peak (~u=0.35), partial re-extension at terminal stance.
    const absorption = Math.sin(Math.pow(u, 0.8) * Math.PI) * (1 - 0.35 * smoothstep(0.7, 1.0, u));
    const base = 0.15 + (stancePeakRad - 0.15) * absorption;
    const preLift = smoothstep(0.78, 1.0, u) * (swingPeakRad * 0.30);
    return Math.max(0.12, base + preLift);
  }
  const u = (p - stanceFraction) / (1 - stanceFraction);
  // Swing peak slightly before mid-swing so the shank reaches forward early.
  const peak = Math.sin(Math.pow(Math.min(1, u * 1.08), 0.85) * Math.PI);
  return Math.max(0.12, 0.2 + (swingPeakRad - 0.2) * peak);
}

function footClearanceY(rest, boneQuats, pelvisLocalT) {
  const rootW = new THREE.Vector3();
  const rootQ = rest.restWorldQ.get('root').clone();
  const evalChain = (names) => {
    let p = rootW.clone();
    let q = rootQ.clone();
    for (const name of names) {
      const lt = name === 'pelvis' ? pelvisLocalT : rest.restLocalT.get(name);
      const lq = boneQuats[name] ?? rest.restLocalQ.get(name);
      p = p.add(lt.clone().applyQuaternion(q));
      q = q.multiply(lq).normalize();
    }
    return p.y;
  };
  const fL = evalChain(['pelvis', 'thigh_l', 'calf_l', 'foot_l']) - rest.footRestY;
  const bL = evalChain(['pelvis', 'thigh_l', 'calf_l', 'foot_l', 'ball_l']) - rest.ballRestY;
  const fR = evalChain(['pelvis', 'thigh_r', 'calf_r', 'foot_r']) - rest.footRestY;
  const bR = evalChain(['pelvis', 'thigh_r', 'calf_r', 'foot_r', 'ball_r']) - rest.ballRestY;
  return { leftMin: Math.min(fL, bL), rightMin: Math.min(fR, bR), minBoth: Math.min(fL, bL, fR, bR) };
}

function buildPelvisLocalT(rest, dx, dy, dz) {
  // root rotation maps local (x, y, z) -> world (x, -z, y)
  const base = rest.restLocalT.get('pelvis');
  return new THREE.Vector3(base.x + dx, base.y + dz, base.z - dy);
}

function makeLocomotionFrame(rest, p, params, rngNoise) {
  const tau = Math.PI * 2;
  const {
    walkRunBlend, hipAmpDeg, kneeStanceDeg, kneeSwingDeg,
    torsoPitchDeg, armSwingDeg, stanceFraction, crouchDropM,
    bobAmpM, swayAmpM, yawAmpDeg, strafeDir = 0, turnDir = 0,
    breathPhase = 0, isIdle = false,
  } = params;

  const q = {};
  const pelvisQ = worldEulerToLocalQ(
    rest, 'pelvis',
    (crouchDropM * 0.18 + (isIdle ? 0.008 * Math.sin(breathPhase) : 0)),
    (yawAmpDeg * DEG) * Math.sin(tau * p) + (turnDir * 8 * DEG * Math.sin(tau * p)),
    strafeDir * 3 * DEG * Math.sin(tau * p),
  );
  q.pelvis = pelvisQ;

  const spinePitch = (torsoPitchDeg * DEG) + (isIdle ? 1.4 * DEG * Math.sin(breathPhase) : 0.8 * DEG * Math.cos(tau * 2 * p));
  const spineYaw = -(yawAmpDeg * 0.55 * DEG) * Math.sin(tau * p) + (turnDir * 10 * DEG * Math.sin(tau * p));
  q.spine_01 = worldEulerToLocalQ(rest, 'spine_01', spinePitch * 0.45, spineYaw * 0.45, 0);
  q.spine_02 = worldEulerToLocalQ(rest, 'spine_02', spinePitch * 0.55, spineYaw * 0.55, strafeDir * -2 * DEG * Math.sin(tau * p));
  q.neck_01 = worldEulerToLocalQ(rest, 'neck_01', -spinePitch * 0.3, -spineYaw * 0.4 + (isIdle ? 1.2 * DEG * Math.sin(breathPhase * 0.7) : 0), 0);
  q.head = worldEulerToLocalQ(rest, 'head', -spinePitch * 0.35 + (isIdle ? 1.5 * DEG * Math.cos(breathPhase * 0.5) : 0), -spineYaw * 0.4 + rngNoise * 0.004, 0);

  const legSolve = (side, phaseOffset, sign) => {
    const lp = (p + phaseOffset) % 1;
    const knee = kneeFlexRad(lp, stanceFraction, kneeStanceDeg * DEG, kneeSwingDeg * DEG);
    const hipPitch = -(hipAmpDeg * DEG) * Math.cos(tau * lp) - crouchDropM * 0.95;
    const hipRoll = strafeDir * (14 * DEG * Math.sin(tau * lp)) + sign * (crouchDropM > 0.1 ? 3 * DEG : 0);
    const hipYaw = turnDir * sign * 12 * DEG * Math.sin(tau * lp);
    // Heel-strike -> foot-flat -> heel-rise -> toe-off roll (stance),
    // dorsiflexion for toe clearance (swing). "+" ankle pitch = toes down.
    const flat = -(hipPitch + knee) * 0.42;
    let anklePitch = flat;
    let ballPitch = 0;
    if (lp < stanceFraction) {
      const u = lp / stanceFraction;
      const strike = (1 - smoothstep(0.0, 0.16, u)) * (9 + 6 * walkRunBlend) * DEG;
      const rise = smoothstep(0.70, 1.05, u);
      anklePitch = flat - strike + rise * (24 + 16 * walkRunBlend) * DEG;
      ballPitch = -rise * (30 + 14 * walkRunBlend) * DEG;
    } else {
      const u = (lp - stanceFraction) / (1 - stanceFraction);
      const off = 1 - smoothstep(0.0, 0.28, u);
      const clear = Math.sin(Math.min(1, u / 0.85) * Math.PI) * (7 + 4 * walkRunBlend) * DEG;
      anklePitch = flat + off * 13 * DEG - clear;
      ballPitch = -off * 12 * DEG;
    }
    q[`thigh_${side}`] = worldEulerToLocalQ(rest, `thigh_${side}`, hipPitch, hipYaw, hipRoll);
    q[`calf_${side}`] = worldEulerToLocalQ(rest, `calf_${side}`, knee, 0, 0);
    q[`foot_${side}`] = worldEulerToLocalQ(rest, `foot_${side}`, anklePitch, 0, -hipRoll * 0.4);
    q[`ball_${side}`] = worldEulerToLocalQ(rest, `ball_${side}`, ballPitch, 0, 0);
  };

  if (isIdle) {
    const legBend = 0.08 + 0.015 * Math.sin(breathPhase);
    q.thigh_l = worldEulerToLocalQ(rest, 'thigh_l', -legBend * 0.5, 0.04, 0.02);
    q.calf_l = worldEulerToLocalQ(rest, 'calf_l', legBend, 0, 0);
    q.foot_l = worldEulerToLocalQ(rest, 'foot_l', -legBend * 0.5, 0, -0.02);
    q.ball_l = worldEulerToLocalQ(rest, 'ball_l', 0, 0, 0);
    q.thigh_r = worldEulerToLocalQ(rest, 'thigh_r', -legBend * 0.5, -0.04, -0.02);
    q.calf_r = worldEulerToLocalQ(rest, 'calf_r', legBend, 0, 0);
    q.foot_r = worldEulerToLocalQ(rest, 'foot_r', -legBend * 0.5, 0, 0.02);
    q.ball_r = worldEulerToLocalQ(rest, 'ball_r', 0, 0, 0);
  } else {
    legSolve('l', 0.0, 1);
    legSolve('r', 0.5, -1);
  }

  // Arms hang down from T-pose (~76 deg Z), swing opposite legs with a small
  // phase lag (elbow follows the hand), damping while strafing.
  const armDrop = 74 * DEG;
  const armSwing = armSwingDeg * DEG;
  const strafeDamp = strafeDir !== 0 ? 0.45 : 1;
  const swingL = isIdle ? 1.5 * DEG * Math.sin(breathPhase) : armSwing * strafeDamp * Math.cos(tau * (p - 0.035));
  const swingR = isIdle ? 1.5 * DEG * Math.sin(breathPhase + 0.4) : -armSwing * strafeDamp * Math.cos(tau * (p - 0.035));
  const clavLift = strafeDir !== 0 ? 1.5 * DEG : 0;
  q.clavicle_l = worldEulerToLocalQ(rest, 'clavicle_l', -clavLift, 0, -3 * DEG);
  q.clavicle_r = worldEulerToLocalQ(rest, 'clavicle_r', -clavLift, 0, 3 * DEG);
  q.upperarm_l = worldEulerToLocalQ(rest, 'upperarm_l', -swingL - 4 * DEG, 0, -armDrop + strafeDir * 8 * DEG);
  q.upperarm_r = worldEulerToLocalQ(rest, 'upperarm_r', -swingR - 4 * DEG, 0, armDrop + strafeDir * 8 * DEG);
  const elbowBase = (18 + 52 * walkRunBlend) * DEG;
  q.lowerarm_l = worldEulerToLocalQ(rest, 'lowerarm_l', -(elbowBase + Math.max(0, swingL) * 0.7), 0, 0);
  q.lowerarm_r = worldEulerToLocalQ(rest, 'lowerarm_r', -(elbowBase + Math.max(0, swingR) * 0.7), 0, 0);
  q.hand_l = worldEulerToLocalQ(rest, 'hand_l', 0, 0, 0);
  q.hand_r = worldEulerToLocalQ(rest, 'hand_r', 0, 0, 0);

  // Pelvis translation + automatic ground contact clamping during stance
  const rawDx = swayAmpM * Math.sin(tau * p) + (isIdle ? 0.012 * Math.sin(tau * p) : 0);
  const rawDy = -crouchDropM + bobAmpM * (Math.cos(tau * 2 * p) - 1) * 0.5;
  let pelvisT = buildPelvisLocalT(rest, rawDx, rawDy, 0);

  if (!params.isAirborne && crouchDropM < 0.35 && !isIdle) {
    const clr = footClearanceY(rest, q, pelvisT);
    const inFlight = params.flightPhase && ((p > 0.38 && p < 0.48) || (p > 0.88 && p < 0.98));
    if (!inFlight) {
      // Snap lowest planted foot smoothly onto Y = 0
      pelvisT = buildPelvisLocalT(rest, rawDx, rawDy - clr.minBoth, 0);
    } else {
      pelvisT = buildPelvisLocalT(rest, rawDx, rawDy + 0.03, 0);
    }
  } else if (isIdle) {
    const clr = footClearanceY(rest, q, pelvisT);
    pelvisT = buildPelvisLocalT(rest, rawDx, rawDy - clr.minBoth, 0);
  }

  return { quats: q, pelvisT, rootT: new THREE.Vector3(0, 0, 0) };
}

function ensureQuatContinuity(frames, boneNames) {
  for (const name of boneNames) {
    for (let i = 1; i < frames.length; i++) {
      const prev = frames[i - 1].quats[name];
      const curr = frames[i].quats[name];
      if (prev && curr && prev.dot(curr) < 0) {
        curr.set(-curr.x, -curr.y, -curr.z, -curr.w);
      }
    }
  }
}

function closeLoop(frames, boneNames, blendFrames = LOOP_BLEND_FRAMES) {
  const n = frames.length;
  const k = Math.min(blendFrames, Math.floor((n - 1) / 3));
  for (let i = 0; i < k; i++) {
    const t = (i + 1) / (k + 1);
    const a = frames[n - 1 - k + i];
    const b = frames[i];
    for (const name of boneNames) {
      if (a.quats[name] && b.quats[name]) {
        const qa = a.quats[name].clone();
        const qb = b.quats[name].clone();
        if (qa.dot(qb) < 0) qb.set(-qb.x, -qb.y, -qb.z, -qb.w);
        a.quats[name] = qa.slerp(qb, t).normalize();
      }
    }
    if (a.pelvisT && b.pelvisT) a.pelvisT.lerp(b.pelvisT, t);
  }
  // Pin exact seam
  const first = frames[0];
  const last = frames[n - 1];
  for (const name of boneNames) {
    if (first.quats[name]) last.quats[name] = first.quats[name].clone();
  }
  if (first.pelvisT) last.pelvisT = first.pelvisT.clone();
  if (first.rootT) last.rootT = first.rootT.clone();
}

function regroundFrames(rest, frames, flightPhase) {
  for (let i = 0; i < frames.length; i++) {
    const p = i / (frames.length - 1);
    const inFlight = flightPhase && ((p > 0.38 && p < 0.48) || (p > 0.88 && p < 0.98));
    if (inFlight) continue;
    const clr = footClearanceY(rest, frames[i].quats, frames[i].pelvisT);
    // root rotation maps local (x, y, z) -> world (x, -z, y)
    frames[i].pelvisT.z += clr.minBoth;
  }
}

function serializeClip(spec, times, frames, boneNames, includePelvisPos, includeRootPos) {
  const tracks = [];
  for (const name of boneNames) {
    const values = [];
    for (const f of frames) {
      const q = f.quats[name];
      values.push(Number(q.x.toFixed(6)), Number(q.y.toFixed(6)), Number(q.z.toFixed(6)), Number(q.w.toFixed(6)));
    }
    tracks.push({ name: `${name}.quaternion`, type: 'quaternion', times, values });
  }
  if (includePelvisPos) {
    const values = [];
    for (const f of frames) values.push(Number(f.pelvisT.x.toFixed(6)), Number(f.pelvisT.y.toFixed(6)), Number(f.pelvisT.z.toFixed(6)));
    tracks.push({ name: 'pelvis.position', type: 'vector', times, values });
  }
  if (includeRootPos) {
    const values = [];
    for (const f of frames) values.push(Number(f.rootT.x.toFixed(6)), Number(f.rootT.y.toFixed(6)), Number(f.rootT.z.toFixed(6)));
    tracks.push({ name: 'root.position', type: 'vector', times, values });
  }
  return {
    name: spec.name,
    duration: spec.duration,
    fps: FPS,
    loop: spec.loop,
    group: spec.group,
    layer: spec.layer,
    source: spec.source,
    metadata: spec.metadata,
    tracks,
  };
}

function generateAllClips(rest) {
  const clips = [];
  const makeTimes = (dur) => {
    const count = Math.round(dur * FPS) + 1;
    return Array.from({ length: count }, (_, i) => Number(((i / (count - 1)) * dur).toFixed(5)));
  };

  // 14 locomotion clips (shared parameterized gait model)
  const locoSpecs = [
    { name: 'idle', duration: 2.40, loop: true, isIdle: true, walkRunBlend: 0, hipAmpDeg: 0, kneeStanceDeg: 5, kneeSwingDeg: 5, torsoPitchDeg: 2, armSwingDeg: 0, stanceFraction: 1, crouchDropM: 0, bobAmpM: 0, swayAmpM: 0.012, yawAmpDeg: 0, strideLength_m: 0, referenceSpeed_ms: 0 },
    { name: 'walk', duration: 0.85, loop: true, walkRunBlend: 0, hipAmpDeg: 28, kneeStanceDeg: 23, kneeSwingDeg: 62, torsoPitchDeg: 7, armSwingDeg: 22, stanceFraction: 0.62, crouchDropM: 0.02, bobAmpM: 0.032, swayAmpM: 0.018, yawAmpDeg: 4.5, strideLength_m: 2.65, referenceSpeed_ms: 3.1 },
    { name: 'run', duration: 0.58, loop: true, flightPhase: true, walkRunBlend: 0.78, hipAmpDeg: 30, kneeStanceDeg: 34, kneeSwingDeg: 48, torsoPitchDeg: 17, armSwingDeg: 42, stanceFraction: 0.54, crouchDropM: 0.04, bobAmpM: 0.045, swayAmpM: 0.022, yawAmpDeg: 7.0, strideLength_m: 3.45, referenceSpeed_ms: 5.95 },
    { name: 'sprint', duration: 0.48, loop: true, flightPhase: true, walkRunBlend: 1.0, hipAmpDeg: 38, kneeStanceDeg: 40, kneeSwingDeg: 58, torsoPitchDeg: 23, armSwingDeg: 52, stanceFraction: 0.48, crouchDropM: 0.05, bobAmpM: 0.055, swayAmpM: 0.025, yawAmpDeg: 8.5, strideLength_m: 3.36, referenceSpeed_ms: 7.0 },
    { name: 'crouch_idle', duration: 2.40, loop: true, isIdle: false, walkRunBlend: 0, hipAmpDeg: 0, kneeStanceDeg: 58, kneeSwingDeg: 58, torsoPitchDeg: 16, armSwingDeg: 0, stanceFraction: 1, crouchDropM: 0.42, bobAmpM: 0.008, swayAmpM: 0.010, yawAmpDeg: 0, strideLength_m: 0, referenceSpeed_ms: 0 },
    { name: 'crouch_walk', duration: 1.10, loop: true, walkRunBlend: 0.15, hipAmpDeg: 20, kneeStanceDeg: 54, kneeSwingDeg: 74, torsoPitchDeg: 18, armSwingDeg: 14, stanceFraction: 0.68, crouchDropM: 0.38, bobAmpM: 0.020, swayAmpM: 0.016, yawAmpDeg: 3.0, strideLength_m: 1.92, referenceSpeed_ms: 1.75 },
    { name: 'strafe_l', duration: 0.68, loop: true, walkRunBlend: 0.25, hipAmpDeg: 14, kneeStanceDeg: 27, kneeSwingDeg: 52, torsoPitchDeg: 8, armSwingDeg: 14, stanceFraction: 0.58, crouchDropM: 0.04, bobAmpM: 0.028, swayAmpM: 0.025, yawAmpDeg: 2.0, strafeDir: 1, strideLength_m: 1.56, referenceSpeed_ms: 2.3 },
    { name: 'strafe_r', duration: 0.68, loop: true, walkRunBlend: 0.25, hipAmpDeg: 14, kneeStanceDeg: 27, kneeSwingDeg: 52, torsoPitchDeg: 8, armSwingDeg: 14, stanceFraction: 0.58, crouchDropM: 0.04, bobAmpM: 0.028, swayAmpM: 0.025, yawAmpDeg: 2.0, strafeDir: -1, strideLength_m: 1.56, referenceSpeed_ms: 2.3 },
    { name: 'turn_l', duration: 0.50, loop: true, walkRunBlend: 0, hipAmpDeg: 12, kneeStanceDeg: 23, kneeSwingDeg: 40, torsoPitchDeg: 5, armSwingDeg: 10, stanceFraction: 0.65, crouchDropM: 0.02, bobAmpM: 0.018, swayAmpM: 0.012, yawAmpDeg: 3.0, turnDir: 1, strideLength_m: 0.4, referenceSpeed_ms: 0 },
    { name: 'turn_r', duration: 0.50, loop: true, walkRunBlend: 0, hipAmpDeg: 12, kneeStanceDeg: 23, kneeSwingDeg: 40, torsoPitchDeg: 5, armSwingDeg: 10, stanceFraction: 0.65, crouchDropM: 0.02, bobAmpM: 0.018, swayAmpM: 0.012, yawAmpDeg: 3.0, turnDir: -1, strideLength_m: 0.4, referenceSpeed_ms: 0 },
  ];

  for (const spec of locoSpecs) {
    const rng = mulberry32(hashSeed(spec.name));
    const times = makeTimes(spec.duration);
    const frames = times.map((t, i) => {
      const p = i / (times.length - 1);
      const f = makeLocomotionFrame(rest, p, { ...spec, breathPhase: p * Math.PI * 2 }, rng() * 2 - 1);
      f.quats.root = rest.restLocalQ.get('root').clone();
      return f;
    });
    ensureQuatContinuity(frames, ALL_BONES);
    if (spec.loop) {
      closeLoop(frames, ALL_BONES);
      regroundFrames(rest, frames, Boolean(spec.flightPhase));
    }
    clips.push(serializeClip(
      { ...spec, group: 'locomotion', layer: 'lower-body', source: 'procedural', metadata: { strideLength_m: spec.strideLength_m, referenceSpeed_ms: spec.referenceSpeed_ms, walkRunBlend: spec.walkRunBlend, stanceFraction: spec.stanceFraction, torsoPitchDeg: spec.torsoPitchDeg, crouchDropM: spec.crouchDropM, flightPhase: Boolean(spec.flightPhase) } },
      times, frames, ALL_BONES, true, true,
    ));
  }

  // jump_start / jump_apex / jump_fall / land
  const airSpecs = [
    { name: 'jump_start', duration: 0.22, loop: false },
    { name: 'jump_apex', duration: 0.40, loop: true },
    { name: 'jump_fall', duration: 0.40, loop: true },
    { name: 'land', duration: 0.24, loop: false },
  ];
  for (const spec of airSpecs) {
    const times = makeTimes(spec.duration);
    const frames = times.map((t, i) => {
      const u = i / (times.length - 1);
      let crouch = 0, thigh = 0, knee = 0.1, armRaise = 0, torsoP = 8 * DEG;
      // Biomechanical asymmetry: airborne poses are never perfectly symmetric.
      let asym = 0;
      if (spec.name === 'jump_start') {
        const ant = Math.sin(smoothstep(0, 0.45, u) * Math.PI);
        const ext = smoothstep(0.4, 1.0, u);
        crouch = 0.26 * ant - 0.12 * ext;
        thigh = -28 * DEG * ant + 12 * DEG * ext;
        knee = 58 * DEG * ant + 16 * DEG * (1 - ant);
        armRaise = 48 * DEG * ext;
        torsoP = (18 * ant + 6 * ext) * DEG;
      } else if (spec.name === 'jump_apex') {
        asym = 0.8 + 0.2 * Math.sin(u * Math.PI * 2);
        const w = Math.sin(u * Math.PI * 2);
        crouch = -0.10 + 0.02 * w;
        thigh = -36 * DEG + 5 * DEG * w;
        knee = 64 * DEG + 6 * DEG * w;
        armRaise = 42 * DEG;
        torsoP = 10 * DEG;
      } else if (spec.name === 'jump_fall') {
        asym = 0.55;
        const w = Math.sin(u * Math.PI * 2);
        crouch = -0.05 + 0.015 * w;
        thigh = -14 * DEG + 4 * DEG * w;
        knee = 28 * DEG + 5 * DEG * w;
        armRaise = 24 * DEG;
        torsoP = 14 * DEG;
      } else {
        asym = 0.9 + 0.1 * Math.sin(u * Math.PI);
        const dip = Math.sin(Math.pow(u, 0.65) * Math.PI);
        crouch = 0.30 * dip;
        thigh = -34 * DEG * dip;
        knee = 12 * DEG + 62 * DEG * dip;
        armRaise = 28 * DEG * dip;
        torsoP = (20 * dip + 4) * DEG;
      }
      const thighL = thigh - asym * 7 * DEG;
      const thighR = thigh + asym * 4 * DEG;
      const kneeL = knee + asym * 14 * DEG;
      const kneeR = knee - asym * 6 * DEG;
      const q = {
        root: rest.restLocalQ.get('root').clone(),
        pelvis: worldEulerToLocalQ(rest, 'pelvis', torsoP * 0.2, 0, 0),
        spine_01: worldEulerToLocalQ(rest, 'spine_01', torsoP * 0.45, 0, 0),
        spine_02: worldEulerToLocalQ(rest, 'spine_02', torsoP * 0.45, 0, 0),
        neck_01: worldEulerToLocalQ(rest, 'neck_01', -torsoP * 0.25, 0, 0),
        head: worldEulerToLocalQ(rest, 'head', -torsoP * 0.25, 0, 0),
        clavicle_l: worldEulerToLocalQ(rest, 'clavicle_l', 0, 0, -4 * DEG),
        clavicle_r: worldEulerToLocalQ(rest, 'clavicle_r', 0, 0, 4 * DEG),
        upperarm_l: worldEulerToLocalQ(rest, 'upperarm_l', -armRaise - asym * 9 * DEG, 0, -68 * DEG),
        upperarm_r: worldEulerToLocalQ(rest, 'upperarm_r', -armRaise + asym * 5 * DEG, 0, 68 * DEG),
        lowerarm_l: worldEulerToLocalQ(rest, 'lowerarm_l', -(28 + asym * 10) * DEG, 0, 0),
        lowerarm_r: worldEulerToLocalQ(rest, 'lowerarm_r', -(28 + asym * 3) * DEG, 0, 0),
        hand_l: worldEulerToLocalQ(rest, 'hand_l', 0, 0, 0),
        hand_r: worldEulerToLocalQ(rest, 'hand_r', 0, 0, 0),
        thigh_l: worldEulerToLocalQ(rest, 'thigh_l', thighL, 0, 0.03),
        calf_l: worldEulerToLocalQ(rest, 'calf_l', kneeL, 0, 0),
        foot_l: worldEulerToLocalQ(rest, 'foot_l', -(thighL + kneeL) * 0.4 - asym * 4 * DEG, 0, 0),
        ball_l: worldEulerToLocalQ(rest, 'ball_l', -10 * DEG * Math.max(0, crouch), 0, 0),
        thigh_r: worldEulerToLocalQ(rest, 'thigh_r', thighR, 0, -0.03),
        calf_r: worldEulerToLocalQ(rest, 'calf_r', kneeR, 0, 0),
        foot_r: worldEulerToLocalQ(rest, 'foot_r', -(thighR + kneeR) * 0.4 + asym * 2 * DEG, 0, 0),
        ball_r: worldEulerToLocalQ(rest, 'ball_r', -10 * DEG * Math.max(0, crouch), 0, 0),
      };
      return { quats: q, pelvisT: buildPelvisLocalT(rest, 0, -crouch, 0), rootT: new THREE.Vector3(0, 0, 0) };
    });
    ensureQuatContinuity(frames, ALL_BONES);
    if (spec.loop) closeLoop(frames, ALL_BONES);
    clips.push(serializeClip(
      { ...spec, group: 'locomotion', layer: 'lower-body', source: 'procedural', metadata: { kind: 'airborne' } },
      times, frames, ALL_BONES, true, true,
    ));
  }

  // 4 upper-body additive hit clips (deltaQ = idleBaseQ^-1 * hitQ)
  const hitSpecs = [
    { name: 'hit_front', sp: -22, sr: 0, sy: 0, arm: 18 },
    { name: 'hit_back', sp: 22, sr: 0, sy: 0, arm: 12 },
    { name: 'hit_left', sp: -6, sr: -16, sy: -20, arm: 20 },
    { name: 'hit_right', sp: -6, sr: 16, sy: 20, arm: 20 },
  ];
  for (const spec of hitSpecs) {
    const times = makeTimes(0.22);
    const frames = times.map((t, i) => {
      const u = i / (times.length - 1);
      // Snappy peak at 20%, smooth settle by 100%
      const env = u < 0.2 ? smoothstep(0, 0.2, u) : Math.pow(1 - smoothstep(0.2, 1.0, u), 1.35);
      const q = {};
      q.spine_01 = worldEulerToAdditiveQ(rest, 'spine_01', spec.sp * 0.45 * env * DEG, spec.sy * 0.4 * env * DEG, spec.sr * 0.45 * env * DEG);
      q.spine_02 = worldEulerToAdditiveQ(rest, 'spine_02', spec.sp * 0.55 * env * DEG, spec.sy * 0.6 * env * DEG, spec.sr * 0.55 * env * DEG);
      q.neck_01 = worldEulerToAdditiveQ(rest, 'neck_01', spec.sp * 0.35 * env * DEG, spec.sy * 0.35 * env * DEG, spec.sr * 0.25 * env * DEG);
      q.head = worldEulerToAdditiveQ(rest, 'head', spec.sp * 0.4 * env * DEG, spec.sy * 0.4 * env * DEG, spec.sr * 0.25 * env * DEG);
      q.clavicle_l = worldEulerToAdditiveQ(rest, 'clavicle_l', 0, 0, (spec.name === 'hit_left' ? -10 : -4) * env * DEG);
      q.clavicle_r = worldEulerToAdditiveQ(rest, 'clavicle_r', 0, 0, (spec.name === 'hit_right' ? 10 : 4) * env * DEG);
      q.upperarm_l = worldEulerToAdditiveQ(rest, 'upperarm_l', -spec.arm * env * DEG, 0, 12 * env * DEG);
      q.upperarm_r = worldEulerToAdditiveQ(rest, 'upperarm_r', -spec.arm * env * DEG, 0, -12 * env * DEG);
      q.lowerarm_l = worldEulerToAdditiveQ(rest, 'lowerarm_l', -18 * env * DEG, 0, 0);
      q.lowerarm_r = worldEulerToAdditiveQ(rest, 'lowerarm_r', -18 * env * DEG, 0, 0);
      q.hand_l = new THREE.Quaternion(0, 0, 0, 1);
      q.hand_r = new THREE.Quaternion(0, 0, 0, 1);
      return { quats: q };
    });
    ensureQuatContinuity(frames, UPPER_BODY_BONES);
    clips.push(serializeClip(
      { name: spec.name, duration: 0.22, loop: false, group: 'hit', layer: 'upper-body-additive', source: 'procedural', metadata: { additiveBase: 'idle', peakRatio: 0.2 } },
      times, frames, UPPER_BODY_BONES, false, false,
    ));
  }

  // 1 full-body stagger_heavy (0.45s)
  {
    const times = makeTimes(0.45);
    const frames = times.map((t, i) => {
      const u = i / (times.length - 1);
      const env = u < 0.22 ? smoothstep(0, 0.22, u) : Math.pow(1 - smoothstep(0.22, 1.0, u), 1.4);
      const drop = 0.28 * env;
      const backZ = -0.08 * env;
      const q = {
        root: rest.restLocalQ.get('root').clone(),
        pelvis: worldEulerToLocalQ(rest, 'pelvis', -14 * env * DEG, 0, 0),
        spine_01: worldEulerToLocalQ(rest, 'spine_01', -18 * env * DEG, 6 * env * DEG, 0),
        spine_02: worldEulerToLocalQ(rest, 'spine_02', -16 * env * DEG, 8 * env * DEG, 0),
        neck_01: worldEulerToLocalQ(rest, 'neck_01', -10 * env * DEG, 0, 0),
        head: worldEulerToLocalQ(rest, 'head', -12 * env * DEG, 0, 0),
        clavicle_l: worldEulerToLocalQ(rest, 'clavicle_l', 0, 0, -6 * DEG),
        clavicle_r: worldEulerToLocalQ(rest, 'clavicle_r', 0, 0, 6 * DEG),
        upperarm_l: worldEulerToLocalQ(rest, 'upperarm_l', -36 * env * DEG, 0, (-72 + 28 * env) * DEG),
        upperarm_r: worldEulerToLocalQ(rest, 'upperarm_r', -36 * env * DEG, 0, (72 - 28 * env) * DEG),
        lowerarm_l: worldEulerToLocalQ(rest, 'lowerarm_l', -(22 + 24 * env) * DEG, 0, 0),
        lowerarm_r: worldEulerToLocalQ(rest, 'lowerarm_r', -(22 + 24 * env) * DEG, 0, 0),
        hand_l: worldEulerToLocalQ(rest, 'hand_l', 0, 0, 0),
        hand_r: worldEulerToLocalQ(rest, 'hand_r', 0, 0, 0),
        thigh_l: worldEulerToLocalQ(rest, 'thigh_l', (-10 - 30 * env) * DEG, 0.06, 0.04),
        calf_l: worldEulerToLocalQ(rest, 'calf_l', (14 + 54 * env) * DEG, 0, 0),
        foot_l: worldEulerToLocalQ(rest, 'foot_l', (-4 - 24 * env) * DEG, 0, 0),
        ball_l: worldEulerToLocalQ(rest, 'ball_l', -8 * env * DEG, 0, 0),
        thigh_r: worldEulerToLocalQ(rest, 'thigh_r', (-6 - 24 * env) * DEG, -0.06, -0.04),
        calf_r: worldEulerToLocalQ(rest, 'calf_r', (12 + 44 * env) * DEG, 0, 0),
        foot_r: worldEulerToLocalQ(rest, 'foot_r', (-6 - 20 * env) * DEG, 0, 0),
        ball_r: worldEulerToLocalQ(rest, 'ball_r', -6 * env * DEG, 0, 0),
      };
      return { quats: q, pelvisT: buildPelvisLocalT(rest, 0, -drop, 0), rootT: new THREE.Vector3(0, 0, backZ) };
    });
    ensureQuatContinuity(frames, ALL_BONES);
    clips.push(serializeClip(
      { name: 'stagger_heavy', duration: 0.45, loop: false, group: 'hit', layer: 'full-body', source: 'procedural', metadata: { peakRatio: 0.22, rootPushBack_m: 0.08 } },
      times, frames, ALL_BONES, true, true,
    ));
  }

  return clips;
}

const rest = loadGlbRestPose(GLB_PATH);
const clips = generateAllClips(rest);
mkdirSync(OUT_DIR, { recursive: true });

const index = { clips: [] };
for (const clip of clips) {
  const file = `${clip.name}.json`;
  writeFileSync(join(OUT_DIR, file), JSON.stringify(clip, null, 2));
  index.clips.push({ name: clip.name, file });
}
writeFileSync(join(OUT_DIR, 'index.json'), JSON.stringify(index, null, 2));
console.log(`Generated ${clips.length} procedural clips + index.json into ${OUT_DIR}`);
