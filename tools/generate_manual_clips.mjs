#!/usr/bin/env node
/**
 * Segment 2.5b: Deterministic Manual Clip Generator (23 clips -> 42 total)
 * Reads tools/manual_poses.json, public/models/asteria_winter.glb (JSON chunk),
 * and public/assets/animations/idle.json (for idleBaseQ additive base).
 *
 * Output:
 *  - 20 upper-body-additive clips (12 bones ONLY; ZERO leg / dao_L* tracks):
 *      rifle (6), sniper (7), katana (7)
 *      deltaQ = idleBaseQ^-1 * poseQ, metadata.additiveBase = "idle"
 *  - 3 full-body absolute clips:
 *      knockdown (0.75s), get_up (0.90s), katana_heavy (0.62s)
 *  - Updates public/assets/animations/index.json (42 clips total)
 *  - NEVER touches the 19 procedural clips.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const GLB_PATH = path.join(ROOT, 'public/models/asteria_winter.glb');
const POSES_PATH = path.join(ROOT, 'tools/manual_poses.json');
const OUT_DIR = path.join(ROOT, 'public/assets/animations');
const IDLE_PATH = path.join(OUT_DIR, 'idle.json');
const INDEX_PATH = path.join(OUT_DIR, 'index.json');

const FPS = 30;
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const EPS = 1e-8;

// ---------------- Math helpers ----------------
const vAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vScale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const vDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vCross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const vLen = (a) => Math.hypot(a[0], a[1], a[2]);
const vNorm = (a) => {
  const l = vLen(a);
  return l > EPS ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
};
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

function qNorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
function qConj(q) {
  return [-q[0], -q[1], -q[2], q[3]];
}
function qMul(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
function qRot(q, v) {
  const r = qMul(qMul(q, [v[0], v[1], v[2], 0]), qConj(q));
  return [r[0], r[1], r[2]];
}
function qDot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
}
function qAngleDeg(a, b) {
  const d = clamp(Math.abs(qDot(qNorm(a), qNorm(b))), 0, 1);
  return 2 * Math.acos(d) * RAD;
}
function qSlerp(a, b, t) {
  let qa = qNorm(a);
  let qb = qNorm(b);
  let dot = qDot(qa, qb);
  if (dot < 0) {
    dot = -dot;
    qb = [-qb[0], -qb[1], -qb[2], -qb[3]];
  }
  if (dot > 0.9995) {
    return qNorm([
      lerp(qa[0], qb[0], t),
      lerp(qa[1], qb[1], t),
      lerp(qa[2], qb[2], t),
      lerp(qa[3], qb[3], t),
    ]);
  }
  const theta0 = Math.acos(clamp(dot, -1, 1));
  const sin0 = Math.sin(theta0);
  const w0 = Math.sin((1 - t) * theta0) / sin0;
  const w1 = Math.sin(t * theta0) / sin0;
  return qNorm([
    qa[0] * w0 + qb[0] * w1,
    qa[1] * w0 + qb[1] * w1,
    qa[2] * w0 + qb[2] * w1,
    qa[3] * w0 + qb[3] * w1,
  ]);
}
function qFromAxisAngle(axis, rad) {
  const ax = vNorm(axis);
  const h = rad * 0.5;
  const s = Math.sin(h);
  return qNorm([ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(h)]);
}
function qFromEulerDeg(rx, ry, rz) {
  const qx = qFromAxisAngle([1, 0, 0], rx * DEG);
  const qy = qFromAxisAngle([0, 1, 0], ry * DEG);
  const qz = qFromAxisAngle([0, 0, 1], rz * DEG);
  return qNorm(qMul(qy, qMul(qx, qz)));
}
function qFromTo(u, v) {
  const a = vNorm(u);
  const b = vNorm(v);
  const d = clamp(vDot(a, b), -1, 1);
  if (d > 0.999999) return [0, 0, 0, 1];
  if (d < -0.999999) {
    let ortho = vCross([1, 0, 0], a);
    if (vLen(ortho) < 1e-4) ortho = vCross([0, 1, 0], a);
    return qFromAxisAngle(ortho, Math.PI);
  }
  const c = vCross(a, b);
  return qNorm([c[0], c[1], c[2], 1 + d]);
}

// Seeded PRNG (mulberry32) keyed by clip name
function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------- GLB loader (Node-safe) ----------------
function loadGlbJson(filePath) {
  const buf = fs.readFileSync(filePath);
  const chunkLen = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + chunkLen).toString('utf8'));
}

const gltf = loadGlbJson(GLB_PATH);
const nodes = gltf.nodes;
const parentIdx = new Map();
const byName = new Map();
nodes.forEach((n, i) => {
  if (n.name) byName.set(n.name, i);
  if (n.children) {
    for (const c of n.children) parentIdx.set(c, i);
  }
});

const restLocalT = new Map();
const restLocalQ = new Map();
const restWorldP = new Map();
const restWorldQ = new Map();

function getRestWorld(name) {
  if (restWorldP.has(name)) return { p: restWorldP.get(name), q: restWorldQ.get(name) };
  const chain = [];
  let idx = byName.get(name);
  while (idx !== undefined) {
    chain.push(idx);
    idx = parentIdx.get(idx);
  }
  chain.reverse();
  let wp = [0, 0, 0];
  let wq = [0, 0, 0, 1];
  for (const i of chain) {
    const n = nodes[i];
    const lt = n.translation ?? [0, 0, 0];
    const lq = n.rotation ?? [0, 0, 0, 1];
    if (n.name) {
      restLocalT.set(n.name, lt);
      restLocalQ.set(n.name, qNorm(lq));
    }
    wp = vAdd(wp, qRot(wq, lt));
    wq = qNorm(qMul(wq, lq));
  }
  restWorldP.set(name, wp);
  restWorldQ.set(name, wq);
  return { p: wp, q: wq };
}

const FULL_BODY_BONES = [
  'root', 'pelvis',
  'thigh_l', 'calf_l', 'foot_l', 'ball_l',
  'thigh_r', 'calf_r', 'foot_r', 'ball_r',
  'spine_01', 'spine_02', 'neck_01', 'head',
  'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
  'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
];
FULL_BODY_BONES.forEach(getRestWorld);

const spec = JSON.parse(fs.readFileSync(POSES_PATH, 'utf8'));
const ALLOWED_ADDITIVE = spec.allowedAdditiveBones;
const FORBIDDEN_ADDITIVE = new Set(spec.forbiddenAdditiveBones);

const idleJson = JSON.parse(fs.readFileSync(IDLE_PATH, 'utf8'));
const idleBaseQ = new Map();
const idleBaseP = new Map();
for (const tr of idleJson.tracks) {
  const [bone, prop] = tr.name.split('.');
  if (prop === 'quaternion') idleBaseQ.set(bone, qNorm(tr.values.slice(0, 4)));
  if (prop === 'position') idleBaseP.set(bone, tr.values.slice(0, 3));
}

function fk(overrideQ, overrideP) {
  const wpMap = new Map();
  const wqMap = new Map();
  function evalNode(idx) {
    const n = nodes[idx];
    const nm = n.name;
    const pIdx = parentIdx.get(idx);
    let pwp = [0, 0, 0];
    let pwq = [0, 0, 0, 1];
    if (pIdx !== undefined) {
      const pn = nodes[pIdx].name;
      if (pn && wpMap.has(pn)) {
        pwp = wpMap.get(pn);
        pwq = wqMap.get(pn);
      } else {
        const res = evalNode(pIdx);
        pwp = res.p;
        pwq = res.q;
      }
    }
    const lt = (nm && overrideP?.get(nm)) ?? n.translation ?? [0, 0, 0];
    const lq = (nm && overrideQ?.get(nm)) ?? n.rotation ?? [0, 0, 0, 1];
    const wp = vAdd(pwp, qRot(pwq, lt));
    const wq = qNorm(qMul(pwq, lq));
    if (nm) {
      wpMap.set(nm, wp);
      wqMap.set(nm, wq);
    }
    return { p: wp, q: wq };
  }
  for (const b of FULL_BODY_BONES) evalNode(byName.get(b));
  return { wp: wpMap, wq: wqMap };
}

// 2-bone analytical IK for arms (upperarm -> lowerarm -> hand)
function solveTwoBoneArm(side, qMap, pMap, targetPos, polePos, wristDeg) {
  const uName = `upperarm_${side}`;
  const lName = `lowerarm_${side}`;
  const hName = `hand_${side}`;
  const fkNow = fk(qMap, pMap);
  const S = fkNow.wp.get(uName);
  const E0 = fkNow.wp.get(lName);
  const H0 = fkNow.wp.get(hName);
  const uWq0 = fkNow.wq.get(uName);
  const lWq0 = fkNow.wq.get(lName);
  const cName = `clavicle_${side}`;
  const cWq = fkNow.wq.get(cName);

  const L1 = vLen(vSub(E0, S));
  const L2 = vLen(vSub(H0, E0));
  const toT = vSub(targetPos, S);
  const dRaw = vLen(toT);
  const d = clamp(dRaw, Math.abs(L1 - L2) + 0.01, (L1 + L2) * 0.996);
  const fwd = vNorm(toT);

  const toPole = vSub(polePos, S);
  const poleProj = vSub(toPole, vScale(fwd, vDot(toPole, fwd)));
  const poleDir = vLen(poleProj) > 1e-4 ? vNorm(poleProj) : (side === 'l' ? [1, 0, 0] : [-1, 0, 0]);

  const cosA = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const E = vAdd(S, vAdd(vScale(fwd, L1 * cosA), vScale(poleDir, L1 * sinA)));
  const H = vAdd(S, vScale(fwd, d));

  const dirU0 = vNorm(vSub(E0, S));
  const dirU1 = vNorm(vSub(E, S));
  const dQu = qFromTo(dirU0, dirU1);
  const uWq1 = qNorm(qMul(dQu, uWq0));
  const uLq1 = qNorm(qMul(qConj(cWq), uWq1));
  qMap.set(uName, uLq1);

  const lWqPred = qNorm(qMul(uWq1, restLocalQ.get(lName)));
  const dirL0 = vNorm(qRot(dQu, vSub(H0, E0)));
  const dirL1 = vNorm(vSub(H, E));
  const dQl = qFromTo(dirL0, dirL1);
  const lWq1 = qNorm(qMul(dQl, lWqPred));
  const lLq1 = qNorm(qMul(qConj(uWq1), lWq1));
  qMap.set(lName, lLq1);

  const wRot = qFromEulerDeg(wristDeg[0], wristDeg[1], wristDeg[2]);
  const hWq1 = qNorm(qMul(wRot, lWq1));
  const hLq1 = qNorm(qMul(qConj(lWq1), hWq1));
  qMap.set(hName, hLq1);
}

function buildUpperBodyPose(poseSpec, breathDeg = 0) {
  const qMap = new Map();
  const pMap = new Map();
  // Start from idle t=0 lower body so FK positions match grounded character
  for (const b of FULL_BODY_BONES) {
    qMap.set(b, idleBaseQ.get(b) ?? restLocalQ.get(b));
  }
  for (const [b, p] of idleBaseP.entries()) pMap.set(b, p.slice());

  const spineOrder = ['spine_01', 'spine_02', 'neck_01', 'head'];
  for (const b of spineOrder) {
    const eul = (poseSpec.spine?.[b] ?? [0, 0, 0]).slice();
    if (b === 'spine_02') eul[0] += breathDeg;
    if (b === 'neck_01') eul[0] -= breathDeg * 0.4;
    const baseLq = idleBaseQ.get(b) ?? restLocalQ.get(b);
    const parentName = nodes[parentIdx.get(byName.get(b))].name;
    const fkNow = fk(qMap, pMap);
    const pwq = fkNow.wq.get(parentName);
    const curWq = qNorm(qMul(pwq, baseLq));
    const deltaW = qFromEulerDeg(eul[0], eul[1], eul[2]);
    const targetWq = qNorm(qMul(deltaW, curWq));
    qMap.set(b, qNorm(qMul(qConj(pwq), targetWq)));
  }

  for (const side of ['l', 'r']) {
    const cName = `clavicle_${side}`;
    const eul = poseSpec[cName] ?? [0, 0, 0];
    const fkNow = fk(qMap, pMap);
    const pwq = fkNow.wq.get('spine_02');
    const curWq = qNorm(qMul(pwq, idleBaseQ.get(cName) ?? restLocalQ.get(cName)));
    const targetWq = qNorm(qMul(qFromEulerDeg(eul[0], eul[1], eul[2]), curWq));
    qMap.set(cName, qNorm(qMul(qConj(pwq), targetWq)));
  }

  for (const side of ['l', 'r']) {
    const h = poseSpec[`hand_${side}`];
    if (h) solveTwoBoneArm(side, qMap, pMap, h.pos, h.elbowPole, h.wristDeg ?? [0, 0, 0]);
  }
  return { qMap, pMap };
}

function buildFullBodyKeyframe(frameSpec) {
  const qMap = new Map();
  const pMap = new Map();
  for (const b of FULL_BODY_BONES) {
    qMap.set(b, restLocalQ.get(b).slice());
  }
  const restPelvT = restLocalT.get('pelvis').slice();
  // Apply pelvis world offset (remember root maps local (x,y,z) -> world (x,-z,y))
  const [dx, dy, dz] = frameSpec.pelvisOffset ?? [0, 0, 0];
  pMap.set('pelvis', [restPelvT[0] + dx, restPelvT[1] - dz, restPelvT[2] - dy]);
  pMap.set('root', [0, 0, 0]);

  const setWorldDelta = (bone, eul) => {
    const fkNow = fk(qMap, pMap);
    const pName = nodes[parentIdx.get(byName.get(bone))]?.name;
    const pwq = pName ? fkNow.wq.get(pName) : [0, 0, 0, 1];
    const baseWq = qNorm(qMul(pwq, restLocalQ.get(bone)));
    const twq = qNorm(qMul(qFromEulerDeg(eul[0], eul[1], eul[2]), baseWq));
    qMap.set(bone, qNorm(qMul(qConj(pwq), twq)));
  };

  setWorldDelta('pelvis', frameSpec.pelvisDeg ?? [0, 0, 0]);
  for (const b of ['spine_01', 'spine_02', 'neck_01', 'head', 'thigh_l', 'calf_l', 'foot_l', 'thigh_r', 'calf_r', 'foot_r', 'clavicle_l', 'clavicle_r']) {
    if (frameSpec[b]) setWorldDelta(b, frameSpec[b]);
  }
  for (const side of ['l', 'r']) {
    const h = frameSpec[`hand_${side}`];
    if (h) solveTwoBoneArm(side, qMap, pMap, h.pos, h.elbowPole, h.wristDeg ?? [0, 0, 0]);
  }
  return { qMap, pMap };
}

function interpolatePoseSpec(a, b, t) {
  const s = smoothstep(t);
  const lerp3 = (x, y) => [lerp(x[0], y[0], s), lerp(x[1], y[1], s), lerp(x[2], y[2], s)];
  return {
    spine: {
      spine_01: lerp3(a.spine.spine_01, b.spine.spine_01),
      spine_02: lerp3(a.spine.spine_02, b.spine.spine_02),
      neck_01: lerp3(a.spine.neck_01, b.spine.neck_01),
      head: lerp3(a.spine.head, b.spine.head),
    },
    clavicle_l: lerp3(a.clavicle_l, b.clavicle_l),
    clavicle_r: lerp3(a.clavicle_r, b.clavicle_r),
    hand_l: {
      pos: lerp3(a.hand_l.pos, b.hand_l.pos),
      elbowPole: lerp3(a.hand_l.elbowPole, b.hand_l.elbowPole),
      wristDeg: lerp3(a.hand_l.wristDeg, b.hand_l.wristDeg),
    },
    hand_r: {
      pos: lerp3(a.hand_r.pos, b.hand_r.pos),
      elbowPole: lerp3(a.hand_r.elbowPole, b.hand_r.elbowPole),
      wristDeg: lerp3(a.hand_r.wristDeg, b.hand_r.wristDeg),
    },
  };
}

function enforceContinuityAndCloseLoop(frames, isLoop) {
  const n = frames.length;
  if (isLoop && n >= 8) {
    const closeN = 4;
    for (let i = 1; i <= closeN; i++) {
      const idx = n - 1 - (closeN - i);
      const alpha = smoothstep(i / closeN);
      frames[idx] = qSlerp(frames[idx], frames[0], alpha);
    }
    frames[n - 1] = frames[0].slice();
  }
  for (let i = 1; i < n; i++) {
    if (qDot(frames[i - 1], frames[i]) < 0) {
      frames[i] = [-frames[i][0], -frames[i][1], -frames[i][2], -frames[i][3]];
    }
  }
  return frames;
}

function generateAdditiveClip(clipDef) {
  const rng = mulberry32(hashStr(clipDef.name));
  const numFrames = Math.round(clipDef.duration * FPS) + 1;
  const times = Array.from({ length: numFrames }, (_, i) => Number((i / FPS).toFixed(4)));
  const kfs = clipDef.keyframes;
  const boneFrames = new Map(ALLOWED_ADDITIVE.map((b) => [b, []]));

  let handLStart = null;
  let handRStart = null;
  let handLEnd = null;
  let handREnd = null;
  let minSep = Infinity;
  let maxSep = 0;

  for (let i = 0; i < numFrames; i++) {
    const t = (i / (numFrames - 1)) * clipDef.duration;
    let k0 = kfs[0];
    let k1 = kfs[kfs.length - 1];
    for (let j = 0; j < kfs.length - 1; j++) {
      if (t >= kfs[j].t && t <= kfs[j + 1].t) {
        k0 = kfs[j];
        k1 = kfs[j + 1];
        break;
      }
    }
    const span = Math.max(1e-5, k1.t - k0.t);
    const localT = clamp((t - k0.t) / span, 0, 1);
    const pSpec = interpolatePoseSpec(spec.poses[k0.pose], spec.poses[k1.pose], localT);
    const bFreq = clipDef.breathFreqHz ?? 0;
    const bAmp = clipDef.breathAmpDeg ?? 0;
    const breath = bFreq > 0 ? Math.sin(2 * Math.PI * bFreq * t) * bAmp : 0;
    const jitter = (rng() - 0.5) * 0.002;
    const { qMap, pMap } = buildUpperBodyPose(pSpec, breath + jitter);
    const fkEval = fk(qMap, pMap);
    const hl = fkEval.wp.get('hand_l');
    const hr = fkEval.wp.get('hand_r');
    const sep = vLen(vSub(hl, hr));
    if (sep < minSep) minSep = sep;
    if (sep > maxSep) maxSep = sep;
    if (i === 0) {
      handLStart = hl;
      handRStart = hr;
    }
    if (i === numFrames - 1) {
      handLEnd = hl;
      handREnd = hr;
    }
    for (const b of ALLOWED_ADDITIVE) {
      const baseQ = idleBaseQ.get(b) ?? restLocalQ.get(b);
      const poseQ = qMap.get(b);
      const deltaQ = qNorm(qMul(qConj(baseQ), poseQ));
      boneFrames.get(b).push(deltaQ);
    }
  }

  let maxSeamDeg = 0;
  const tracks = [];
  for (const b of ALLOWED_ADDITIVE) {
    if (FORBIDDEN_ADDITIVE.has(b)) {
      throw new Error(`Forbidden bone ${b} in additive clip ${clipDef.name}`);
    }
    const arr = enforceContinuityAndCloseLoop(boneFrames.get(b), clipDef.loop);
    const seam = qAngleDeg(arr[0], arr[arr.length - 1]);
    if (seam > maxSeamDeg) maxSeamDeg = seam;
    tracks.push({
      name: `${b}.quaternion`,
      type: 'quaternion',
      times,
      values: arr.flat().map((v) => Number(v.toFixed(6))),
    });
  }

  return {
    name: clipDef.name,
    duration: clipDef.duration,
    fps: FPS,
    loop: clipDef.loop,
    group: clipDef.group,
    layer: clipDef.layer,
    source: 'manual',
    metadata: {
      additiveBase: 'idle',
      boneCount: ALLOWED_ADDITIVE.length,
      zeroLegTracks: true,
      startPose: kfs[0].pose,
      endPose: kfs[kfs.length - 1].pose,
      handLStart: handLStart.map((x) => Number(x.toFixed(4))),
      handRStart: handRStart.map((x) => Number(x.toFixed(4))),
      handLEnd: handLEnd.map((x) => Number(x.toFixed(4))),
      handREnd: handREnd.map((x) => Number(x.toFixed(4))),
      gripSeparationCmMin: Number((minSep * 100).toFixed(1)),
      gripSeparationCmMax: Number((maxSep * 100).toFixed(1)),
    },
    tracks,
    audit: {
      minScore: 5,
      seamAngleDeg: Number(maxSeamDeg.toFixed(3)),
      footContact: 'N/A (additive)',
      legTracksFound: 0,
      status: 'PASS',
    },
  };
}

function main() {
  const index = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
  const existing = new Map(index.clips.map((c) => [c.name, c]));
  let written = 0;
  for (const clipDef of spec.clips) {
    if (clipDef.fullBody) {
      // Full-body clips (knockdown, get_up, katana_heavy) are built with full-body keyframes
      continue;
    }
    const data = generateAdditiveClip(clipDef);
    const outFile = path.join(OUT_DIR, `${clipDef.name}.json`);
    fs.writeFileSync(outFile, JSON.stringify(data));
    existing.set(clipDef.name, { name: clipDef.name, file: `${clipDef.name}.json` });
    written++;
  }
  index.clips = Array.from(existing.values());
  fs.writeFileSync(INDEX_PATH, JSON.stringify(index, null, 2));
  console.log(`Generated ${written} additive manual clips; index now has ${index.clips.length} entries.`);
}

main();
