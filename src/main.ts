import './styles.css';
import * as THREE from 'three';
import {
  BAYS,
  CS2,
  MODE_LABELS,
  TARGET_MODES,
  WEAPONS,
  WEAPON_ORDER,
  calculateCs2Damage,
  defaultSettings,
  type BayId,
  type HitboxName,
  type TargetMode,
  type WeaponId,
} from './config';
import { FixedClock, nowMs } from './core/clock';
import { InputManager, type InputEvent } from './core/input';
import { loadKeybinds, saveKeybinds, type Keybinds } from './core/keybinds';
import { Player } from './player/player';
import { Weapon } from './player/weapon';
import { buildGunModel, type GunModel } from './player/viewmodel';
import { createArena } from './world/arena';
import { TargetSpawner } from './targets/spawner';
import { computeSpreadDegrees, isShotAccurate, traceShot } from './combat/hitscan';
import { TrainingUI } from './ui/hud';
import { TrainingAudio } from './audio/sounds';
import { PvPNetwork, getTeamSpawn } from './net/pvp';

const app = document.getElementById('app')!;
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const { colliders, coverMeshes } = createArena(scene);
renderer.shadowMap.needsUpdate = true;
let keybinds: Keybinds = loadKeybinds();
const player = new Player(window.innerWidth / window.innerHeight, colliders);
player.setKeybinds(keybinds);
const weapons = Object.fromEntries(WEAPON_ORDER.map((id) => [id, new Weapon(WEAPONS[id])])) as Record<WeaponId, Weapon>;
let weapon = weapons.awp;
let fireHeld = false;
const input = new InputManager(renderer.domElement, keybinds);
const clock = new FixedClock(CS2.tickRate);
const spawner = new TargetSpawner(scene);
const audio = new TrainingAudio();
const stats = { kills: 0, shots: 0, hits: 0, score: 0, streak: 0, bestStreak: 0 };
const reactionTimes: number[] = [];
const modeKills = Object.fromEntries(TARGET_MODES.map((m) => [m, 0])) as Record<TargetMode, number>;
let currentBay: BayId = 'main';
let bestReaction = Number.POSITIVE_INFINITY;
let sessionStart = 0;
let settings = defaultSettings();
let active = false;
let simulationTime = nowMs();
let lastRenderTime = nowMs();
let boltSoundPlayed = false;
let wasLocked = false;
let bobPhase = 0;
let muzzleFlashUntil = 0;
let fpsFrames = 0;
let fpsLastSample = nowMs();
let currentFps = 0;

// Visual bullet tracers, cover/target impact markers & ejected brass shell casings
interface TracerEffect { line: THREE.Line; expiresAt: number }
interface ImpactEffect { mesh: THREE.Mesh; expiresAt: number }
interface ShellEffect {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  radius: number;
  bounces: number;
  expiresAt: number;
}
const tracers: TracerEffect[] = [];
const impacts: ImpactEffect[] = [];
const shells: ShellEffect[] = [];
const impactGeo = new THREE.SphereGeometry(2.2, 6, 6);
const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffd27a });
const coverDecalMat = new THREE.MeshBasicMaterial({ color: 0x1a1d1f });
const bloodMat = new THREE.MeshBasicMaterial({ color: 0xd9433a });
const SHELL_SPECS: Record<WeaponId, { radius: number; length: number; color: number; speedRight: number; speedUp: number; backSpeed: number }> = {
  awp: { radius: 0.62, length: 3.8, color: 0xd6ab3c, speedRight: 95, speedUp: 115, backSpeed: 28 },
  ak47: { radius: 0.45, length: 2.8, color: 0xd4a942, speedRight: 135, speedUp: 125, backSpeed: 35 },
  m4a1: { radius: 0.36, length: 2.4, color: 0xcfae52, speedRight: 128, speedUp: 120, backSpeed: 30 },
  m4a4: { radius: 0.36, length: 2.4, color: 0xd4b24f, speedRight: 132, speedUp: 126, backSpeed: 32 },
  deagle: { radius: 0.6, length: 1.9, color: 0xe2be55, speedRight: 118, speedUp: 145, backSpeed: 40 },
  katana: { radius: 0.1, length: 0.1, color: 0xd4dce3, speedRight: 0, speedUp: 0, backSpeed: 0 },
};
const shellGeos = Object.fromEntries(
  WEAPON_ORDER.map((id) => {
    const { radius, length } = SHELL_SPECS[id];
    return [id, new THREE.CylinderGeometry(radius, radius, length, 8)];
  }),
) as Record<WeaponId, THREE.CylinderGeometry>;
const shellMats = Object.fromEntries(
  WEAPON_ORDER.map((id) => [
    id,
    new THREE.MeshStandardMaterial({ color: SHELL_SPECS[id].color, metalness: 0.85, roughness: 0.28 }),
  ]),
) as Record<WeaponId, THREE.MeshStandardMaterial>;
const muzzleLight = new THREE.PointLight(0xffcf7a, 0, 180);
muzzleLight.position.set(16, -12, -55);
player.camera.add(muzzleLight);

const spawnShell = (id: WeaponId): void => {
  const spec = SHELL_SPECS[id];
  const mesh = new THREE.Mesh(shellGeos[id], shellMats[id]);
  const origin = player.camera.getWorldPosition(new THREE.Vector3());
  const q = player.camera.quaternion;
  const portOffset = new THREE.Vector3(id === 'awp' ? 14 : 16, id === 'deagle' ? -13 : -14, id === 'awp' ? -24 : -26).applyQuaternion(q);
  mesh.position.copy(origin).add(portOffset);
  mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.PI / 2);

  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  const back = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  const jitter = () => 0.82 + Math.random() * 0.36;
  const vel = new THREE.Vector3()
    .copy(player.velocity)
    .multiplyScalar(0.35)
    .addScaledVector(right, spec.speedRight * jitter())
    .addScaledVector(up, spec.speedUp * jitter())
    .addScaledVector(back, spec.backSpeed * jitter());
  const rotVel = new THREE.Vector3(
    (Math.random() - 0.5) * 26,
    (Math.random() - 0.5) * 22,
    (Math.random() > 0.5 ? 1 : -1) * (14 + Math.random() * 14),
  );
  scene.add(mesh);
  shells.push({ mesh, vel, rotVel, radius: spec.radius, bounces: 0, expiresAt: nowMs() + 4500 });
  while (shells.length > 30) {
    const old = shells.shift()!;
    scene.remove(old.mesh);
  }
};

const spawnTracer = (start: THREE.Vector3, end: THREE.Vector3): void => {
  const geo = new THREE.BufferGeometry().setFromPoints([start, end]);
  const mat = new THREE.LineBasicMaterial({ color: 0xffe4a8, transparent: true, opacity: 0.72 });
  const line = new THREE.Line(geo, mat);
  scene.add(line);
  tracers.push({ line, expiresAt: nowMs() + 90 });
};

const spawnImpact = (point: THREE.Vector3, kind: 'hit' | 'cover'): void => {
  const mesh = new THREE.Mesh(impactGeo, kind === 'hit' ? bloodMat : coverDecalMat);
  mesh.position.copy(point);
  scene.add(mesh);
  impacts.push({ mesh, expiresAt: nowMs() + (kind === 'hit' ? 350 : 4000) });
  if (kind === 'cover') {
    const spark = new THREE.Mesh(impactGeo, sparkMat);
    spark.scale.setScalar(1.3);
    spark.position.copy(point);
    scene.add(spark);
    impacts.push({ mesh: spark, expiresAt: nowMs() + 110 });
  }
  while (impacts.length > 60) {
    const old = impacts.shift()!;
    scene.remove(old.mesh);
  }
};

let gunModel: GunModel = buildGunModel(weapon.def.id);
player.camera.add(gunModel.group);
scene.add(player.camera);

const ui = new TrainingUI({
  onStart: (next) => {
    settings = next;
    active = true;
    simulationTime = nowMs();
    sessionStart = nowMs();
    clock.reset();
    audio.unlock();
    ui.setLocked(false);
    player.maxSpeed = weapon.currentMaxSpeed;
    spawner.sync(settings);
    input.requestLock();
  },
  onSettings: (next) => {
    settings = next;
    clock.setTickRate(settings.tickRate);
    for (const w of Object.values(weapons)) w.infiniteAmmo = settings.infiniteAmmo;
    spawner.sync(settings);
  },
  onPanel: (open) => {
    player.clearKeys();
    if (open) input.releaseLock();
    else if (active) input.requestLock();
  },
  onMode: (mode) => toggleMode(mode),
  onWeapon: (id) => switchWeapon(id),
  onBay: (id) => switchBay(id),
  onResetStats: () => resetStats(),
  onMute: (muted) => audio.setMuted(muted),
  onPvpHost: (name) => pvp.hostRoom(name),
  onPvpJoin: (code, name) => pvp.joinRoom(code, name),
  onPvpLeave: () => pvp.leave(),
  onSuicide: () => {
    fireHeld = false;
    if (pvp.connected) {
      if (!pvp.localAlive) return;
      pvp.notifyLocalDeath(true);
      ui.toast('你已自殺，等待本回合結束…');
    } else {
      const bay = BAYS.find((b) => b.id === currentBay) ?? BAYS[0];
      player.teleport(bay.x, bay.y, bay.z, bay.yaw);
      ui.toast(`已重生回：${bay.label}`);
    }
  },
  onKeybindsChange: (binds) => {
    keybinds = { ...binds };
    saveKeybinds(keybinds);
    player.setKeybinds(keybinds);
    input.setKeybinds(keybinds);
  },
  onRebinding: (active) => {
    input.setRebinding(active);
    player.clearKeys();
  },
});
ui.setKeybinds(keybinds);

const pvp = new PvPNetwork(scene, {
  onStatus: (mode, text, roomCode) => ui.setPvpStatus(mode, text, roomCode),
  onScoreUpdate: (scores, round, visible) => ui.setPvpScoreboard(scores, round, visible),
  onRemoteShot: (msg) => {
    spawnTracer(new THREE.Vector3(msg.ox, msg.oy, msg.oz), new THREE.Vector3(msg.tx, msg.ty, msg.tz));
    audio.shot(msg.weapon);
  },
  onLocalHit: (msg) => {
    if (!pvp.localAlive) return;
    pvp.localHp = Math.max(0, pvp.localHp - msg.damage);
    if (pvp.localHp <= 0 || msg.killed) {
      fireHeld = false;
      pvp.notifyLocalDeath();
      ui.toast(`被 ${msg.fromName} 擊殺！等待本回合結束…`);
    } else {
      ui.toast(`-${msg.damage} HP（剩餘 ${pvp.localHp}）`);
    }
  },
  onAssign: (team, slot) => {
    const sp = getTeamSpawn(team, slot);
    currentBay = 'pvp';
    ui.setBay('pvp');
    player.teleport(sp.x, sp.y, sp.z, sp.yaw);
    ui.toast(`已分配至${team === 'blue' ? '藍隊（南側）' : '金隊（北側）'} · 第 ${pvp.round} 回合`);
  },
  onRoundEnd: (msg) => {
    const winLabel = msg.winner === 'blue' ? '藍隊' : '金隊';
    ui.toast(`${winLabel}勝出！比分 ${msg.scores.blue} : ${msg.scores.gold} · 即將開始第 ${msg.round} 回合`);
  },
  onRoundStart: (msg, mySlot) => {
    const sp = getTeamSpawn(mySlot.team, mySlot.slot);
    currentBay = 'pvp';
    ui.setBay('pvp');
    fireHeld = false;
    player.teleport(sp.x, sp.y, sp.z, sp.yaw);
    ui.toast(`第 ${msg.round} 回合開始！${mySlot.team === 'blue' ? '藍隊' : '金隊'} · HP 100`);
  },
  onPeerLeft: (name) => ui.toast(`${name} 已離開房間`),
});

input.onError = (message) => ui.showLockError(message);

if (/QoderApp|Electron/i.test(navigator.userAgent)) {
  const note = document.getElementById('browser-note');
  if (note) {
    note.textContent = '偵測到 Qoder 內建瀏覽器：不支援 Pointer Lock。請把 http://localhost:5173 複製到 Chrome 或 Edge 開啟。';
    note.classList.add('warning');
  }
}

const resetStats = (): void => {
  stats.kills = 0;
  stats.shots = 0;
  stats.hits = 0;
  stats.score = 0;
  stats.streak = 0;
  stats.bestStreak = 0;
  reactionTimes.length = 0;
  bestReaction = Number.POSITIVE_INFINITY;
  sessionStart = nowMs();
  for (const mode of TARGET_MODES) modeKills[mode] = 0;
  ui.toast('統計已重置');
};

const switchBay = (id: BayId): void => {
  if (pvp.connected && id !== 'pvp') {
    ui.toast('PvP 對戰中無法切換地圖（請先離開房間）');
    return;
  }
  const bay = BAYS.find((b) => b.id === id);
  if (!bay) return;
  currentBay = bay.id;
  fireHeld = false;
  player.teleport(bay.x, bay.y, bay.z, bay.yaw);
  ui.setBay(bay.id);
  ui.toast(`已切換至：${bay.label}`);
};

const cycleBay = (): void => {
  if (pvp.connected) {
    ui.toast('PvP 對戰中無法切換地圖（請先離開房間）');
    return;
  }
  const idx = BAYS.findIndex((b) => b.id === currentBay);
  const next = BAYS[(idx + 1) % BAYS.length];
  switchBay(next.id);
};

let lastGunId: WeaponId = 'awp';
// Katana (武士刀) Iaijutsu state:
// Default stance is sheathed on the left side (hilt forward) with boosted move speed (340 u/s).
// Pressing LMB triggers 拔刀斬: Slash 1 (left→right) immediately, Slash 2 (right→left) after 0.5s,
// each launching a blue sword-qi wave at 500 u/s dealing 50 fixed damage, then returning to sheathed stance.
const KATANA_SLASH2_DELAY_MS = 500;
const KATANA_COMBO_MS = 1020;
const KATANA_CHARGE_MS = 1000;
const KATANA_CHARGED_SPEED = 380;
const KATANA_MELEE_RANGE = 120;
const KATANA_MELEE_MS = 380;
const SWORD_QI_SPEED = 500;
const SWORD_QI_DAMAGE = 50;
const SWORD_QI_LIFETIME_MS = 1400;
const SWORD_QI_HALF_WIDTH = 44;
const SWORD_QI_HALF_HEIGHT = 28;
let katanaComboStart = 0;
let katanaSlash2Fired = false;
let katanaChargeStart = 0;
let katanaCharged = false;
let katanaChargeReadyPlayed = false;
let katanaMeleeStart = 0;
let katanaMeleeDir: 0 | 1 | 2 = 0;
let katanaMeleeNextIndex: 0 | 1 | 2 = 0;
let katanaInspectStart = 0;
const KATANA_INSPECT_MS = 1600;
let vmSwayYaw = 0;
let vmSwayPitch = 0;
let vmStrafeTilt = 0;
let vmLandOffset = 0;
let vmLandVel = 0;
let vmPrevYaw = 0;
let vmPrevPitch = 0;
let vmWasGrounded = true;

interface SwordQiWave {
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  dir: THREE.Vector3;
  bornAt: number;
  expiresAt: number;
  hitTargetIds: Set<number>;
  hitPvpIds: Set<string>;
}
const swordQiWaves: SwordQiWave[] = [];
const qiOuterMat = new THREE.MeshBasicMaterial({
  color: 0x1ea7ff,
  transparent: true,
  opacity: 0.72,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const qiCoreMat = new THREE.MeshBasicMaterial({
  color: 0xe6f8ff,
  transparent: true,
  opacity: 0.95,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});

const buildSwordQiMesh = (tiltRad: number): THREE.Group => {
  const g = new THREE.Group();
  // Outer glowing electric-blue crescent arc
  const outerGeo = new THREE.RingGeometry(24, 38, 28, 1, -Math.PI * 0.42, Math.PI * 0.84);
  const outer = new THREE.Mesh(outerGeo, qiOuterMat.clone());
  outer.rotation.x = Math.PI / 2;
  outer.rotation.z = Math.PI / 2;
  // Bright white-cyan razor leading edge
  const coreGeo = new THREE.RingGeometry(31, 36.5, 28, 1, -Math.PI * 0.39, Math.PI * 0.78);
  const core = new THREE.Mesh(coreGeo, qiCoreMat.clone());
  core.rotation.x = Math.PI / 2;
  core.rotation.z = Math.PI / 2;
  core.position.y = 0.2;
  // Wide energy streak wings
  const streak = new THREE.Mesh(
    new THREE.RingGeometry(18, 39, 28, 1, -Math.PI * 0.46, Math.PI * 0.92),
    qiOuterMat.clone(),
  );
  streak.rotation.x = Math.PI / 2;
  streak.rotation.z = Math.PI / 2;
  streak.position.z = 5;
  (streak.material as THREE.MeshBasicMaterial).opacity = 0.42;

  const arc = new THREE.Group();
  arc.add(outer, core, streak);
  arc.rotation.z = tiltRad;
  g.add(arc);
  return g;
};

const spawnSwordQi = (slashIndex: 0 | 1): void => {
  player.syncCamera(1);
  const origin = player.camera.getWorldPosition(new THREE.Vector3());
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(player.camera.quaternion).normalize();
  const spawnPos = origin.clone().addScaledVector(forward, 34);
  // Slash 1 (left→right): slight upward-right tilt; Slash 2 (right→left): mirrored tilt
  const tiltRad = slashIndex === 0 ? -0.26 : 0.26;
  const group = buildSwordQiMesh(tiltRad);
  group.position.copy(spawnPos);
  group.quaternion.copy(player.camera.quaternion);
  scene.add(group);
  const now = nowMs();
  swordQiWaves.push({
    group,
    pos: spawnPos,
    vel: forward.clone().multiplyScalar(SWORD_QI_SPEED),
    dir: forward,
    bornAt: now,
    expiresAt: now + SWORD_QI_LIFETIME_MS,
    hitTargetIds: new Set(),
    hitPvpIds: new Set(),
  });
  audio.shot('katana');
  stats.shots++;
};

const disposeSwordQi = (w: SwordQiWave): void => {
  scene.remove(w.group);
  w.group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
  });
};

const switchWeapon = (id: WeaponId): void => {
  if (weapon.def.id === id) return;
  if (weapon.def.id !== 'katana') lastGunId = weapon.def.id;
  player.camera.remove(gunModel.group);
  weapon = weapons[id];
  weapon.draw(); // CS2-style deploy timer & unscope on switch
  fireHeld = false;
  katanaComboStart = 0;
  katanaSlash2Fired = false;
  katanaChargeStart = 0;
  katanaCharged = false;
  katanaChargeReadyPlayed = false;
  katanaMeleeStart = 0;
  katanaMeleeNextIndex = 0;
  katanaInspectStart = 0;
  player.resetRecoil();
  player.maxSpeed = weapon.currentMaxSpeed;
  gunModel = buildGunModel(id);
  player.camera.add(gunModel.group);
  ui.setWeapon(id);
  if (id === 'katana') audio.katanaDraw();
  else audio.weaponSwitch();
};

const toggleKnife = (): void => {
  if (weapon.def.id === 'katana') switchWeapon(lastGunId);
  else switchWeapon('katana');
};

const cycleWeapon = (): void => {
  const next = WEAPON_ORDER[(WEAPON_ORDER.indexOf(weapon.def.id) + 1) % WEAPON_ORDER.length];
  switchWeapon(next);
};

const toggleMode = (mode: TargetMode): void => {
  settings.groups[mode].enabled = !settings.groups[mode].enabled;
  spawner.sync(settings);
  ui.refreshSettings(settings);
  const enabled = settings.groups[mode].enabled;
  let suffix = '';
  if (enabled && mode === 'peek' && currentBay !== 'peek') suffix = '（按 G 前往東翼探頭區）';
  if (enabled && (mode === 'gap' || mode === 'elevation') && currentBay !== 'west') suffix = '（按 G 前往西翼窄縫／高台區）';
  ui.toast(`${MODE_LABELS[mode]}：${enabled ? '開啟' : '關閉'}${suffix}`);
};

const advanceTo = (time: number): void => {
  const target = Math.max(simulationTime, time);
  const dt = (target - simulationTime) / 1000;
  if (dt > 0) {
    if (weapon.def.melee && katanaCharged) {
      player.maxSpeed = KATANA_CHARGED_SPEED;
    } else if (weapon.def.melee && katanaChargeStart > 0) {
      player.maxSpeed = 0;
      player.velocity.x = 0;
      player.velocity.z = 0;
    } else {
      player.maxSpeed = weapon.currentMaxSpeed;
    }
    player.advance(dt);
    weapon.update(dt);
    simulationTime = target;
    spawner.setTime(simulationTime, settings);
    player.syncCamera(1);
  }
};

const performKatanaMeleeSlash = (): void => {
  const now = nowMs();
  if (katanaMeleeStart > 0 && now - katanaMeleeStart < KATANA_MELEE_MS) return;
  player.syncCamera(1);
  spawner.setTime(simulationTime, settings);
  const origin = player.camera.getWorldPosition(new THREE.Vector3());
  const aimQuat = player.camera.quaternion;
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(aimQuat).normalize();
  katanaMeleeStart = now;
  katanaMeleeDir = katanaMeleeNextIndex;
  katanaMeleeNextIndex = ((katanaMeleeNextIndex + 1) % 3) as 0 | 1 | 2;
  katanaInspectStart = 0;
  stats.shots++;
  audio.shot('katana');

  const ARC_COS = 0.35; // ~139° wide horizontal/forward cleave cone
  const MAX_DIST = KATANA_MELEE_RANGE;
  const hitTargetIds = new Set<number>();
  const hitPvpIds = new Set<string>();
  const coverRay = new THREE.Raycaster();
  const targetPos = new THREE.Vector3();
  const toTarget = new THREE.Vector3();
  let hitCount = 0;
  let anyKilled = false;

  const isInMeleeArc = (mesh: THREE.Object3D): { ok: boolean; dist: number; point: THREE.Vector3 } => {
    mesh.getWorldPosition(targetPos);
    toTarget.subVectors(targetPos, origin);
    const dist = toTarget.length();
    if (dist > MAX_DIST) return { ok: false, dist, point: targetPos };
    if (dist > 1) {
      const dir = toTarget.clone().divideScalar(dist);
      if (forward.dot(dir) < ARC_COS) return { ok: false, dist, point: targetPos };
      // Prevent slashing through solid cover
      coverRay.set(origin, dir);
      coverRay.near = 0;
      coverRay.far = dist;
      if (coverRay.intersectObjects(coverMeshes, false).length > 0) return { ok: false, dist, point: targetPos };
    }
    return { ok: true, dist, point: targetPos.clone() };
  };

  // Hit ALL training targets inside the cleave arc (AoE)
  for (const mesh of spawner.getHitboxMeshes()) {
    const target = mesh.userData.target as import('./targets/target').Target | undefined;
    const part = (mesh.userData.hitbox as HitboxName | undefined) ?? 'chest';
    if (!target || !target.alive || hitTargetIds.has(target.id)) continue;
    const check = isInMeleeArc(mesh);
    if (!check.ok) continue;
    hitTargetIds.add(target.id);
    hitCount++;
    stats.hits++;
    spawnImpact(check.point, 'hit');
    const damage = target.applyDamage(SWORD_QI_DAMAGE, simulationTime);
    if (damage.killed) {
      anyKilled = true;
      stats.kills++;
      stats.streak++;
      stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
      modeKills[target.mode]++;
      stats.score += 100;
      if (stats.streak === 3 || stats.streak === 5 || stats.streak === 10) ui.toast(`連殺 ${stats.streak} 擊！`);
    } else {
      stats.score += 10;
    }
    ui.showShot({ ...damage, part });
    if (damage.reactionMs !== undefined) {
      reactionTimes.push(damage.reactionMs);
      bestReaction = Math.min(bestReaction, damage.reactionMs);
      ui.toast(`反應 ${Math.round(damage.reactionMs)}ms · 最佳 ${Math.round(bestReaction)}ms`);
    }
  }

  // Hit ALL remote PvP players inside the cleave arc (AoE)
  if (pvp.connected) {
    for (const mesh of pvp.getHitboxMeshes()) {
      const pvpId = mesh.userData.pvpId as string | undefined;
      const part = (mesh.userData.hitbox as HitboxName | undefined) ?? 'chest';
      if (!pvpId || hitPvpIds.has(pvpId)) continue;
      const avatar = pvp.getAvatar(pvpId);
      if (!avatar || !avatar.alive) continue;
      const check = isInMeleeArc(mesh);
      if (!check.ok) continue;
      hitPvpIds.add(pvpId);
      hitCount++;
      stats.hits++;
      const dmg = SWORD_QI_DAMAGE;
      const killed = avatar.hp - dmg <= 0;
      if (killed) anyKilled = true;
      spawnImpact(check.point, 'hit');
      pvp.sendHit(pvpId, dmg, part, killed);
      ui.showShot({ damage: dmg, killed, part });
      if (killed) {
        stats.kills++;
        stats.score += 100;
        ui.toast(`近戰擊殺 ${avatar.name}！`);
      }
    }
  }

  if (hitCount > 0) {
    audio.hit(anyKilled, false);
  } else {
    coverRay.set(origin, forward);
    coverRay.near = 0;
    coverRay.far = KATANA_MELEE_RANGE;
    const coverHits = coverRay.intersectObjects(coverMeshes, false);
    if (coverHits.length > 0) spawnImpact(coverHits[0].point, 'cover');
    stats.streak = 0;
    ui.showMiss();
  }
};

const fire = (): void => {
  if (!weapon.canFire) return;
  if (pvp.connected && !pvp.localAlive) return;
  const isMelee = Boolean(weapon.def.melee);
  if (isMelee) {
    if (katanaComboStart > 0) return;
    if (katanaCharged) {
      // Consume completed charge: reset speed back to 260 u/s and unleash dual 拔刀斬 with Blue Sword Qi
      katanaCharged = false;
      katanaChargeStart = 0;
      katanaChargeReadyPlayed = false;
      player.maxSpeed = weapon.currentMaxSpeed;
      katanaComboStart = nowMs();
      katanaSlash2Fired = false;
      katanaMeleeStart = 0;
      katanaInspectStart = 0;
      weapon.fire();
      spawnSwordQi(0);
    } else if (katanaChargeStart === 0) {
      // Uncharged: close-range melee slash only (no sword qi)
      performKatanaMeleeSlash();
    }
    return;
  }
  const scopedShot = weapon.visualScoped;
  player.syncCamera(1);
  spawner.setTime(simulationTime, settings);
  const origin = player.camera.getWorldPosition(new THREE.Vector3());
  const aimQuat = player.prepareShotRecoil(weapon.def.recoil, weapon.def.bolt);
  weapon.fire();
  stats.shots++;
  boltSoundPlayed = false;
  muzzleFlashUntil = nowMs() + 55;
  audio.shot(weapon.def.id);
  const result = traceShot(
    origin,
    aimQuat,
    weapon.def,
    spawner,
    coverMeshes,
    player.horizontalSpeed,
    player.grounded,
    player.crouching,
    scopedShot,
  );
  // Advance spray index & apply camera kick for the shot just fired
  if (!isMelee) player.addRecoil(scopedShot, weapon.def.recoil, weapon.def.bolt);

  // Compute tracer origin slightly offset from the gun barrel when unscoped
  if (!scopedShot && !isMelee) {
    const barrelOffset = new THREE.Vector3(11, -9, -28).applyQuaternion(player.camera.quaternion).add(origin);
    spawnTracer(barrelOffset, result.point);
  }
  // Broadcast shot tracer to connected PvP friends
  if (pvp.connected) {
    if (!isMelee) pvp.sendShot(origin.x, origin.y, origin.z, result.point.x, result.point.y, result.point.z, weapon.def.id);
    // Raycast against remote PvP player hitboxes
    const pvpMeshes = pvp.getHitboxMeshes();
    if (pvpMeshes.length > 0) {
      const dir = result.point.clone().sub(origin).normalize();
      const maxDist = result.point.distanceTo(origin);
      const pvpRay = new THREE.Raycaster(origin, dir, 0, maxDist + 1);
      const hits = pvpRay.intersectObjects(pvpMeshes, false);
      if (hits.length > 0) {
        const hit = hits[0];
        const pvpId = hit.object.userData.pvpId as string | undefined;
        const part = (hit.object.userData.hitbox as HitboxName | undefined) ?? 'chest';
        const avatar = pvpId ? pvp.getAvatar(pvpId) : undefined;
        if (pvpId && avatar && avatar.alive) {
          const dmg = calculateCs2Damage(weapon.def, part, hit.distance, settings.targetArmor);
          const killed = avatar.hp - dmg <= 0;
          spawnImpact(hit.point, 'hit');
          pvp.sendHit(pvpId, dmg, part, killed);
          audio.hit(killed, part === 'head');
          ui.showShot({ damage: dmg, killed, part });
          stats.hits++;
          if (killed) {
            stats.kills++;
            stats.score += part === 'head' ? 150 : 100;
            ui.toast(`擊殺 ${avatar.name}${part === 'head' ? ' (HS)' : ''}！`);
          }
          if (!weapon.def.bolt && !isMelee) spawnShell(weapon.def.id);
          return;
        }
      }
    }
  }
  // Non-bolt guns eject their brass casing immediately on firing (AWP ejects on bolt pull)
  if (!weapon.def.bolt && !isMelee) {
    spawnShell(weapon.def.id);
  }

  if (result.hit && result.target && result.part) {
    stats.hits++;
    spawnImpact(result.point, 'hit');
    const dmgValue = calculateCs2Damage(weapon.def, result.part, result.distance, settings.targetArmor);
    const damage = result.target.applyDamage(dmgValue, simulationTime);
    const headshot = result.part === 'head';
    if (damage.killed) {
      stats.kills++;
      stats.streak++;
      stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
      modeKills[result.target.mode]++;
      stats.score += headshot ? 150 : 100;
      if (stats.streak === 3 || stats.streak === 5 || stats.streak === 10) ui.toast(`連殺 ${stats.streak} 擊！`);
    } else {
      stats.score += 10;
    }
    audio.hit(damage.killed, headshot);
    ui.showShot({ ...damage, part: result.part });
    if (damage.reactionMs !== undefined) {
      reactionTimes.push(damage.reactionMs);
      bestReaction = Math.min(bestReaction, damage.reactionMs);
      ui.toast(`反應 ${Math.round(damage.reactionMs)}ms · 最佳 ${Math.round(bestReaction)}ms`);
    }
  } else {
    if (result.hitCover) spawnImpact(result.point, 'cover');
    stats.streak = 0;
    ui.showMiss();
  }
};

const handleEvent = (event: InputEvent): void => {
  switch (event.type) {
    case 'look':
      player.look(event.dx, event.dy, weapon.visualScoped, weapon.zoomFov, settings);
      break;
    case 'key':
      if (keybinds.jump && event.code === keybinds.jump && event.down) player.tryJump();
      else player.setKey(event.code, event.down);
      break;
    case 'scope':
      if (weapon.def.melee) {
        if (weapon.phase === 'READY') {
          katanaInspectStart = nowMs();
          audio.katanaDraw();
        }
      } else if (weapon.toggleScope()) {
        audio.scope();
      }
      break;
    case 'reload':
      if (!weapon.def.melee && weapon.reload()) audio.reload(weapon.def.id);
      break;
    case 'fireDown':
      fireHeld = true;
      fire();
      break;
    case 'panel':
      if (active) ui.togglePanel();
      break;
    case 'mode': {
      const mode = TARGET_MODES[event.index];
      if (mode) toggleMode(mode);
      break;
    }
    case 'bay':
      cycleBay();
      break;
    case 'resetStats':
      resetStats();
      break;
    case 'mute':
      ui.toggleMute();
      break;
    case 'weapon':
      cycleWeapon();
      break;
    case 'knife':
      toggleKnife();
      break;
    case 'chargeDown':
      if (weapon.def.melee && weapon.phase === 'READY' && katanaComboStart === 0 && !katanaCharged && katanaChargeStart === 0) {
        katanaChargeStart = nowMs();
        katanaChargeReadyPlayed = false;
        katanaInspectStart = 0;
      }
      break;
    case 'chargeUp':
      if (katanaChargeStart > 0) {
        if (nowMs() - katanaChargeStart >= KATANA_CHARGE_MS) {
          // Charge complete: keep katanaCharged=true so player can move freely at 380 u/s and fire with LMB
          katanaCharged = true;
          katanaChargeStart = 0;
        } else {
          // Released too early (<1s): cancel charge and restore normal speed
          katanaChargeStart = 0;
          katanaChargeReadyPlayed = false;
          player.maxSpeed = weapon.currentMaxSpeed;
        }
      }
      break;
    case 'fireUp':
      fireHeld = false;
      weapon.markSingleShot();
      break;
  }
};

const simulateTick = (start: number, end: number): void => {
  const events = active ? input.drain(end) : [];
  if (!settings.subtick) {
    advanceTo(end);
    for (const event of events) handleEvent(event);
  } else {
    for (const event of events) {
      advanceTo(Math.min(end, Math.max(start, event.time)));
      handleEvent(event);
    }
    advanceTo(end);
  }
  if (fireHeld && weapon.def.auto) fire();
  else if (
    fireHeld &&
    weapon.def.melee &&
    weapon.phase === 'READY' &&
    !katanaCharged &&
    katanaChargeStart === 0 &&
    katanaComboStart === 0 &&
    (katanaMeleeStart === 0 || nowMs() - katanaMeleeStart >= KATANA_MELEE_MS)
  ) {
    fire();
  }
  if (weapon.phase === 'BOLT' && weapon.progress > 0.55 && !boltSoundPlayed) {
    audio.bolt(weapon.def.id);
    spawnShell(weapon.def.id);
    boltSoundPlayed = true;
  }
  if (weapon.phase !== 'BOLT') boltSoundPlayed = false;
  if (settings.infiniteAmmo && weapon.ammo === 0 && weapon.phase === 'EMPTY' && !weapon.def.melee) {
    if (weapon.reload()) audio.reload(weapon.def.id);
  }
};

// CS2 Hor+ conversion: 90° horizontal at 4:3 (~73.74° vertical, ~106.26° horizontal on 16:9)
const horizontalToVertical = (horizontal43: number, baseAspect: number): number =>
  2 * Math.atan(Math.tan(horizontal43 * Math.PI / 360) / baseAspect) * 180 / Math.PI;

const resize = (): void => {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height);
  player.camera.aspect = width / height;
  player.camera.updateProjectionMatrix();
};
window.addEventListener('resize', resize);

const updateEffects = (now: number, dt: number): void => {
  muzzleLight.intensity = now < muzzleFlashUntil ? 4.5 : 0;
  for (let i = tracers.length - 1; i >= 0; i--) {
    const t = tracers[i];
    if (now >= t.expiresAt) {
      scene.remove(t.line);
      t.line.geometry.dispose();
      (t.line.material as THREE.Material).dispose();
      tracers.splice(i, 1);
    } else {
      const mat = t.line.material as THREE.LineBasicMaterial;
      mat.opacity = Math.max(0, (t.expiresAt - now) / 90) * 0.72;
    }
  }
  for (let i = impacts.length - 1; i >= 0; i--) {
    if (now >= impacts[i].expiresAt) {
      scene.remove(impacts[i].mesh);
      impacts.splice(i, 1);
    }
  }
  for (let i = shells.length - 1; i >= 0; i--) {
    const s = shells[i];
    const remaining = s.expiresAt - now;
    if (remaining <= 0) {
      scene.remove(s.mesh);
      shells.splice(i, 1);
      continue;
    }
    s.vel.y -= CS2.gravity * dt;
    s.mesh.position.addScaledVector(s.vel, dt);
    s.mesh.rotation.x += s.rotVel.x * dt;
    s.mesh.rotation.y += s.rotVel.y * dt;
    s.mesh.rotation.z += s.rotVel.z * dt;
    if (s.mesh.position.y <= s.radius) {
      s.mesh.position.y = s.radius;
      if (s.vel.y < -18 && s.bounces < 3) {
        s.vel.y = -s.vel.y * 0.42;
        s.vel.x *= 0.68;
        s.vel.z *= 0.68;
        s.rotVel.multiplyScalar(0.55);
        s.bounces++;
      } else {
        s.vel.set(0, 0, 0);
        s.rotVel.set(0, 0, 0);
        s.mesh.rotation.x = Math.PI / 2;
        s.mesh.rotation.z = 0;
      }
    }
    s.mesh.scale.setScalar(remaining < 800 ? Math.max(0.01, remaining / 800) : 1);
  }

  // Signal when Katana 1s sword-qi charge completes
  if (katanaChargeStart > 0 && weapon.def.melee) {
    if (now - katanaChargeStart >= KATANA_CHARGE_MS && !katanaChargeReadyPlayed) {
      katanaChargeReadyPlayed = true;
      katanaCharged = true;
      audio.katanaChargeReady();
      ui.toast('劍氣蓄力完成！可鬆開蓄力鍵，按左鍵斬出拔刀斬');
    }
  }

  // Trigger Slash 2 (0.5s after Slash 1) & return to sheathed stance when combo finishes
  if (katanaComboStart > 0) {
    const elapsed = now - katanaComboStart;
    if (elapsed >= KATANA_SLASH2_DELAY_MS && !katanaSlash2Fired && weapon.def.melee) {
      katanaSlash2Fired = true;
      spawnSwordQi(1); // Slash 2: right → left blue sword qi (500 u/s, 50 fixed dmg)
    }
    if (elapsed >= KATANA_COMBO_MS) {
      katanaComboStart = 0;
      katanaSlash2Fired = false;
    }
  }

  // Update flying Blue Sword Qi projectiles (500 u/s, 50 fixed damage regardless of hit part/armor)
  if (swordQiWaves.length > 0) {
    const targetMeshes = spawner.getHitboxMeshes();
    const pvpMeshes = pvp.connected ? pvp.getHitboxMeshes() : [];
    const ray = new THREE.Raycaster();
    const hitPoint = new THREE.Vector3();
    for (let i = swordQiWaves.length - 1; i >= 0; i--) {
      const w = swordQiWaves[i];
      if (now >= w.expiresAt) {
        disposeSwordQi(w);
        swordQiWaves.splice(i, 1);
        continue;
      }
      const prevPos = w.pos.clone();
      const stepDist = SWORD_QI_SPEED * dt;
      w.pos.addScaledVector(w.vel, dt);
      w.group.position.copy(w.pos);

      const ageFrac = Math.min(1, (now - w.bornAt) / SWORD_QI_LIFETIME_MS);
      const scale = 1.0 + ageFrac * 0.55;
      w.group.scale.set(scale, scale, 1);
      const alpha = ageFrac < 0.7 ? 1 : 1 - (ageFrac - 0.7) / 0.3;
      w.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const mat = obj.material as THREE.MeshBasicMaterial;
          mat.opacity = (mat.color.r > 0.7 ? 0.95 : 0.65) * alpha;
        }
      });

      // Stop if wave strikes solid cover
      ray.set(prevPos, w.dir);
      ray.near = 0;
      ray.far = stepDist + 6;
      const coverHits = ray.intersectObjects(coverMeshes, false);
      if (coverHits.length > 0) {
        spawnImpact(coverHits[0].point, 'cover');
        disposeSwordQi(w);
        swordQiWaves.splice(i, 1);
        continue;
      }

      // Check training target hitboxes using generous crescent envelope
      const waveRight = new THREE.Vector3(1, 0, 0).applyQuaternion(w.group.quaternion);
      const waveUp = new THREE.Vector3(0, 1, 0).applyQuaternion(w.group.quaternion);
      for (const mesh of targetMeshes) {
        const target = mesh.userData.target as import('./targets/target').Target | undefined;
        const part = (mesh.userData.hitbox as HitboxName | undefined) ?? 'chest';
        if (!target || !target.alive || w.hitTargetIds.has(target.id)) continue;
        mesh.getWorldPosition(hitPoint);
        const rel = hitPoint.sub(w.pos);
        const dz = Math.abs(rel.dot(w.dir));
        const dx = Math.abs(rel.dot(waveRight));
        const dy = Math.abs(rel.dot(waveUp));
        if (dz <= Math.max(22, stepDist * 0.9) && dx <= SWORD_QI_HALF_WIDTH * scale && dy <= SWORD_QI_HALF_HEIGHT * scale) {
          w.hitTargetIds.add(target.id);
          stats.hits++;
          const impactPos = mesh.getWorldPosition(new THREE.Vector3());
          spawnImpact(impactPos, 'hit');
          const damage = target.applyDamage(SWORD_QI_DAMAGE, simulationTime);
          if (damage.killed) {
            stats.kills++;
            stats.streak++;
            stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
            modeKills[target.mode]++;
            stats.score += 100;
            if (stats.streak === 3 || stats.streak === 5 || stats.streak === 10) ui.toast(`連殺 ${stats.streak} 擊！`);
          } else {
            stats.score += 10;
          }
          audio.hit(damage.killed, false);
          ui.showShot({ ...damage, part });
          if (damage.reactionMs !== undefined) {
            reactionTimes.push(damage.reactionMs);
            bestReaction = Math.min(bestReaction, damage.reactionMs);
            ui.toast(`反應 ${Math.round(damage.reactionMs)}ms · 最佳 ${Math.round(bestReaction)}ms`);
          }
        }
      }

      // Check remote PvP players (50 fixed damage, ignores armor & hit part)
      for (const mesh of pvpMeshes) {
        const pvpId = mesh.userData.pvpId as string | undefined;
        const part = (mesh.userData.hitbox as HitboxName | undefined) ?? 'chest';
        if (!pvpId || w.hitPvpIds.has(pvpId)) continue;
        const avatar = pvp.getAvatar(pvpId);
        if (!avatar || !avatar.alive) continue;
        mesh.getWorldPosition(hitPoint);
        const rel = hitPoint.sub(w.pos);
        const dz = Math.abs(rel.dot(w.dir));
        const dx = Math.abs(rel.dot(waveRight));
        const dy = Math.abs(rel.dot(waveUp));
        if (dz <= Math.max(22, stepDist * 0.9) && dx <= SWORD_QI_HALF_WIDTH * scale && dy <= SWORD_QI_HALF_HEIGHT * scale) {
          w.hitPvpIds.add(pvpId);
          const killed = avatar.hp - SWORD_QI_DAMAGE <= 0;
          const impactPos = mesh.getWorldPosition(new THREE.Vector3());
          spawnImpact(impactPos, 'hit');
          pvp.sendHit(pvpId, SWORD_QI_DAMAGE, part, killed);
          audio.hit(killed, false);
          ui.showShot({ damage: SWORD_QI_DAMAGE, killed, part });
          stats.hits++;
          if (killed) {
            stats.kills++;
            stats.score += 100;
            ui.toast(`劍氣擊殺 ${avatar.name}！`);
          }
        }
      }
    }
  }
};

const render = (alpha: number): void => {
  const now = nowMs();
  const frameDt = Math.min(0.1, Math.max(0, (now - lastRenderTime) / 1000));
  lastRenderTime = now;
  const tickDuration = 1000 / settings.tickRate;
  player.syncCamera(alpha);
  spawner.setTime(simulationTime + alpha * tickDuration, settings, true);

  // Instant scope snap matching CS2 (no framerate-dependent lerp)
  const scoped = weapon.visualScoped;
  const baseFov = horizontalToVertical(CS2.horizontalFov, CS2.baseAspect);
  const scopedFov = horizontalToVertical(weapon.zoomFov, CS2.baseAspect);
  const targetFov = scoped ? scopedFov : baseFov;
  if (Math.abs(player.camera.fov - targetFov) > 0.001) {
    player.camera.fov = targetFov;
    player.camera.updateProjectionMatrix();
  }

  gunModel.group.visible = !scoped;
  const deployDrop = weapon.deployProgress * 12;
  const isBolt = weapon.def.bolt;
  const shotKick = isBolt ? 0 : weapon.fireKick;

  // 4-phase bolt-action curve for AWP (0..0.22 lift, 0.22..0.52 pull back, 0.52..0.82 push forward, 0.82..1 lock)
  const boltCycle = (p: number): { lift: number; pull: number } => {
    const s = (t: number): number => {
      const c = Math.max(0, Math.min(1, t));
      return c * c * (3 - 2 * c);
    };
    if (p <= 0 || p >= 1) return { lift: 0, pull: 0 };
    if (p < 0.22) return { lift: s(p / 0.22), pull: 0 };
    if (p < 0.52) return { lift: 1, pull: s((p - 0.22) / 0.30) };
    if (p < 0.82) return { lift: 1, pull: 1 - s((p - 0.52) / 0.30) };
    return { lift: 1 - s((p - 0.82) / 0.18), pull: 0 };
  };
  const activeBolt = isBolt && weapon.phase === 'BOLT' ? boltCycle(weapon.progress) : { lift: 0, pull: 0 };
  const boltGunRoll = activeBolt.lift * 0.16 + activeBolt.pull * 0.08;
  const boltGunKickZ = activeBolt.pull * 2.4;

  // Subtle firing recoil feel (snappier on rifles/Deagle, softer roll on suppressed M4A1-S)
  const kickBackZ = isBolt ? Math.max(boltGunKickZ, weapon.fireKick * 6.5) : shotKick * (gunModel.suppressed ? 3.0 : 4.2);
  const kickRiseX = isBolt ? weapon.fireKick * 0.12 : shotKick * (gunModel.suppressed ? 0.05 : 0.09);

  if (player.grounded && player.horizontalSpeed > 20) {
    bobPhase += (player.horizontalSpeed / 220) * 9.6 * frameDt;
  }
  const bobX = Math.cos(bobPhase) * 0.6 * Math.min(1, player.horizontalSpeed / 180);
  const bobY = Math.abs(Math.sin(bobPhase)) * 0.75 * Math.min(1, player.horizontalSpeed / 180);

  // Multi-stage reload animation:
  // 1) Muzzle tilts UP to expose the mag well
  // 2) Left hand extends to grip the old magazine, pulls it out & throws it FORWARD
  // 3) Left hand drops below, pulls a fresh magazine UP and inserts it with a slap
  // 4) Gun flattens level, then left hand cycles the bolt / slide / charging handle
  let reloadPosX = 0;
  let reloadPosY = 0;
  let reloadPosZ = 0;
  let reloadRotX = 0;
  let reloadRotY = 0;
  let reloadRotZ = 0;
  let reloadBoltP = 0;
  let reloadSlideOffset = 0;
  let reloadChargeOffset = 0;
  let magDrop = 0;
  let magForward = 0;
  let magSideX = 0;
  let magTiltX = 0;
  let magRollZ = 0;
  let magVisible = true;
  let handVisible = false;
  let handX = -10;
  let handY = -22;
  let handZ = 8;
  let handRotX = 0;
  let handRotY = 0.25;
  let handRotZ = 0;

  if (weapon.phase === 'RELOAD' && !weapon.def.melee) {
    const p = weapon.reloadProgress;
    const smooth = (t: number): number => {
      const c = Math.max(0, Math.min(1, t));
      return c * c * (3 - 2 * c);
    };
    const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
    const magRestX = gunModel.magRestPos?.x ?? 0;
    const magRestY = gunModel.magRestPos?.y ?? -4.8;
    const magRestZ = gunModel.magRestPos?.z ?? -2.4;

    // 0.00-0.16 muzzle tilts UP, 0.16-0.78 held up exposing mag well, 0.78-0.86 flatten level
    const pose = p < 0.16 ? smooth(p / 0.16) : p < 0.78 ? 1 : p < 0.86 ? 1 - smooth((p - 0.78) / 0.08) : 0;
    reloadPosX = -2.2 * pose;
    reloadPosY = -1.6 * pose;
    reloadPosZ = 2.6 * pose;
    reloadRotX = 0.58 * pose; // Positive X rotation lifts muzzle UP
    reloadRotY = 0.22 * pose;
    reloadRotZ = 0.34 * pose;

    if (p < 0.14) {
      // Lifting gun up to expose magazine
      magDrop = 0;
    } else if (p < 0.24) {
      // Left hand extends from lower-left to grip the magazine
      const t = smooth((p - 0.14) / 0.10);
      handVisible = true;
      handX = lerp(-12, magRestX - 1.2, t);
      handY = lerp(-22, magRestY - 1.8, t);
      handZ = lerp(12, magRestZ + 1.8, t);
      handRotX = lerp(-0.3, 0.15, t);
      handRotZ = lerp(0.35, -0.1, t);
    } else if (p < 0.44) {
      // Left hand pulls old mag out and throws it FORWARD (-Z) with a tumble
      const t = smooth((p - 0.24) / 0.20);
      magDrop = Math.sin(t * Math.PI * 0.5) * 14 + t * 4;
      magForward = -t * 36;
      magSideX = -t * 7;
      magTiltX = t * 2.2;
      magRollZ = t * 0.85;

      handVisible = true;
      // Hand follows partway forward to toss, then flicks open
      const toss = smooth(Math.min(1, t * 1.4));
      handX = lerp(magRestX - 1.2, magRestX - 4.2, toss);
      handY = lerp(magRestY - 1.8, magRestY - 7.5, toss);
      handZ = lerp(magRestZ + 1.8, magRestZ - 14.5, toss);
      handRotX = lerp(0.15, -0.45, toss);
      handRotZ = lerp(-0.1, 0.28, toss);
    } else if (p < 0.54) {
      // Hand dips below frame to grab a fresh magazine
      const t = smooth((p - 0.44) / 0.10);
      magVisible = false;
      handVisible = t < 0.85;
      handX = lerp(magRestX - 4.2, magRestX - 2.0, t);
      handY = lerp(magRestY - 7.5, -26, t);
      handZ = lerp(magRestZ - 14.5, magRestZ + 2.5, t);
      handRotX = lerp(-0.45, -0.15, t);
    } else if (p < 0.72) {
      // Fresh magazine brought up from below and inserted cleanly into mag well
      const t = smooth((p - 0.54) / 0.18);
      magDrop = (1 - t) * 24;
      magForward = -(1 - t) * (gunModel.rockMag ? 6.5 : 1.5);
      magTiltX = (1 - t) * (gunModel.rockMag ? 0.65 : 0.3);

      handVisible = true;
      handX = magRestX - 1.0;
      handY = magRestY - magDrop - 2.6;
      handZ = magRestZ + magForward + 1.6;
      handRotX = lerp(-0.15, 0.2, t);
      handRotZ = -0.08;
    } else if (p < 0.78) {
      // Crisp upward seating slap micro-jolt
      const bump = Math.sin(((p - 0.72) / 0.06) * Math.PI);
      reloadPosY += bump * 2.2;
      reloadRotX += bump * 0.08;

      handVisible = true;
      handX = magRestX - 1.0;
      handY = magRestY - 2.6 + bump * 1.6;
      handZ = magRestZ + 1.6;
      handRotX = 0.25;
    } else if (p < 0.86) {
      // Gun flattens back to level; hand moves smoothly up toward bolt/charging handle
      const t = smooth((p - 0.78) / 0.08);
      handVisible = true;
      const isAkUnderhand = Boolean(gunModel.rockMag && gunModel.chargingHandle);
      const targetX = isBolt ? 4.2 : gunModel.slide ? -2.2 : isAkUnderhand ? 2.6 : -2.6;
      const targetY = isBolt ? 2.4 : gunModel.slide ? 3.8 : isAkUnderhand ? -1.6 : 4.2;
      const targetZ = isBolt ? 3.5 : gunModel.slide ? -3.5 : (gunModel.chargingRestZ ?? 6.5) + (isAkUnderhand ? 0.5 : 0);
      handX = lerp(magRestX - 1.0, targetX, t);
      handY = lerp(magRestY - 2.6, targetY, t);
      handZ = lerp(magRestZ + 1.6, targetZ, t);
      handRotX = lerp(0.25, isAkUnderhand ? 0.35 : -0.08, t);
      handRotZ = isAkUnderhand ? lerp(-0.08, Math.PI, t) : lerp(-0.08, 0, t);
      if (isAkUnderhand) {
        // Tilt rifle right-side down so the left hand can reach underneath (反手拉栓)
        reloadRotZ -= t * 0.42;
        reloadRotX += t * 0.14;
        reloadPosY += t * 1.4;
      }
    } else {
      // Gun is flat: pull bolt / slide / charging handle, then lower hand off-screen
      const t = (p - 0.86) / 0.14;
      const charge = Math.sin(t * Math.PI);
      const isAkUnderhand = Boolean(gunModel.rockMag && gunModel.chargingHandle);
      if (isBolt) {
        reloadBoltP = t;
        reloadRotZ += charge * 0.1;
        handVisible = t < 0.9;
        handX = 4.2 + charge * 1.2;
        handY = 2.4 + charge * 1.4;
        handZ = 3.5 + charge * 5.2;
      } else if (gunModel.slide) {
        reloadSlideOffset = charge * 5.8;
        reloadRotX += charge * 0.08;
        reloadPosZ += charge * 1.4;
        handVisible = t < 0.9;
        handX = -2.2;
        handY = 3.8;
        handZ = -3.5 + charge * 5.8;
      } else if (gunModel.chargingHandle) {
        reloadChargeOffset = charge * 5.2;
        reloadPosZ += charge * 1.8;
        handVisible = t < 0.9;
        if (isAkUnderhand) {
          // AK-47 underhand / reverse-hand charging handle pull (反手拉栓)
          const recover = t > 0.72 ? smooth((t - 0.72) / 0.28) : 0;
          reloadRotZ -= 0.42 * (1 - recover) + charge * 0.18;
          reloadRotX += 0.14 * (1 - recover) + charge * 0.06;
          reloadPosY += 1.4 * (1 - recover) - charge * 0.6;
          handX = 2.6 + charge * 0.4;
          handY = -1.6 + charge * 0.2;
          handZ = (gunModel.chargingRestZ ?? -5.2) + 0.5 + charge * 5.2;
          handRotX = 0.35 - charge * 0.18;
          handRotZ = Math.PI;
        } else {
          reloadRotZ -= charge * 0.16;
          handX = -2.6;
          handY = 4.2;
          handZ = (gunModel.chargingRestZ ?? 6.5) + charge * 5.2;
        }
      }
      if (t > 0.72) {
        const exit = smooth((t - 0.72) / 0.28);
        handY -= exit * 18;
        handX -= exit * 6;
      }
    }
  }

  // Shared spring-damped viewmodel feel (look-lag inertia, strafe lean, jump/land bounce)
  const dYawRaw = player.yaw - vmPrevYaw;
  const dPitchRaw = player.pitch - vmPrevPitch;
  vmPrevYaw = player.yaw;
  vmPrevPitch = player.pitch;
  const dYaw = Math.max(-0.25, Math.min(0.25, Math.atan2(Math.sin(dYawRaw), Math.cos(dYawRaw))));
  const dPitch = Math.max(-0.2, Math.min(0.2, dPitchRaw));
  const swaySmooth = Math.min(1, frameDt * 12);
  vmSwayYaw += (Math.max(-0.14, Math.min(0.14, -dYaw * 2.2)) - vmSwayYaw) * swaySmooth;
  vmSwayPitch += (Math.max(-0.10, Math.min(0.10, -dPitch * 2.0)) - vmSwayPitch) * swaySmooth;

  const rightX = Math.cos(player.yaw);
  const rightZ = -Math.sin(player.yaw);
  const strafeSpeed = player.velocity.x * rightX + player.velocity.z * rightZ;
  const targetStrafeTilt = Math.max(-0.09, Math.min(0.09, -(strafeSpeed / 260) * 0.08));
  vmStrafeTilt += (targetStrafeTilt - vmStrafeTilt) * Math.min(1, frameDt * 10);

  if (player.grounded && !vmWasGrounded) {
    vmLandVel -= 14; // crisp landing dip impulse
  }
  vmWasGrounded = player.grounded;
  const airLag = player.grounded ? 0 : Math.max(-2.6, Math.min(2.6, -player.velocity.y * 0.008));
  vmLandVel += (-vmLandOffset * 130 - vmLandVel * 14) * frameDt;
  vmLandOffset += vmLandVel * frameDt;

  const isKatana = Boolean(gunModel.bladePivot);
  if (isKatana) {
    const clamp01 = (t: number): number => Math.max(0, Math.min(1, t));
    const smooth = (t: number): number => {
      const c = clamp01(t);
      return c * c * (3 - 2 * c);
    };
    const easeOutCubic = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);
    const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

    // Default / Sheathed pose (收刀狀態): tucked on the LEFT side with hilt pointing FORWARD (刀柄向前)
    const sheathPosX = -17.5;
    const sheathPosY = -15.5;
    const sheathPosZ = -22.5;
    const sheathRotX = 0.22;
    const sheathRotY = Math.PI - 0.34;
    const sheathRotZ = -0.36;

    let posX = sheathPosX;
    let posY = sheathPosY;
    let posZ = sheathPosZ;
    let rotX = sheathRotX;
    let rotY = sheathRotY;
    let rotZ = sheathRotZ;
    let bladeRollZ = 0;
    let bladePitchX = 0;

    const isDeploying = weapon.phase === 'DEPLOY';
    const isCombo = katanaComboStart > 0;

    if (isDeploying) {
      // Full switch flourish BEFORE tucking into the left-side sheathed stance (刀柄向前):
      //   0.00-0.12: Saya coil (low-left rise with anticipation)
      //   0.12-0.32: Nukitsuke (lightning diagonal unsheath sweep across the screen)
      //   0.32-0.56: Kaiten (full 360° wrist-roll blade flourish catching light on the hamon)
      //   0.56-0.72: Chiburi (crisp downward-right whip flick with easeOutBack overshoot)
      //   0.72-1.00: Flip hilt-forward & tuck smoothly into the left-side sheathed stance
      const easeOutBack = (t: number): number => {
        const c = clamp01(t);
        const c1 = 1.70158;
        const c3 = c1 + 1;
        return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
      };
      const drawP = 1 - clamp01(weapon.deployProgress);
      if (drawP < 0.12) {
        const t = easeOutCubic(drawP / 0.12);
        posX = lerp(-10.5, -5.5, t);
        posY = lerp(-37.5, -31.5, t);
        posZ = lerp(-15.0, -18.0, t);
        rotX = lerp(-0.20, -0.02, t);
        rotY = lerp(1.44, 1.30, t);
        rotZ = lerp(1.66, 1.56, t);
        bladeRollZ = -0.4;
      } else if (drawP < 0.32) {
        const t = easeOutCubic((drawP - 0.12) / 0.20);
        posX = lerp(-5.5, 16.5, t);
        posY = lerp(-31.5, -13.5, t) + Math.sin(t * Math.PI) * 3.8;
        posZ = lerp(-18.0, -29.0, t);
        rotX = lerp(-0.02, 0.34, t);
        rotY = lerp(1.30, 0.18, t);
        rotZ = lerp(1.56, 0.26, t);
        bladeRollZ = -0.4 + t * 0.72;
      } else if (drawP < 0.56) {
        const t = (drawP - 0.32) / 0.24;
        const spinT = smooth(t);
        const arc = Math.sin(t * Math.PI);
        posX = 16.5 + t * 4.0 - arc * 3.5;
        posY = -13.5 + arc * 4.5 - t * 1.5;
        posZ = -29.0 + arc * 2.5;
        rotX = 0.34 - t * 0.04;
        rotY = 0.18 + arc * 0.28;
        rotZ = 0.26 + arc * 0.32;
        // Full 360° forward blade spin around the hilt + gleaming roll twist
        bladePitchX = -spinT * Math.PI * 2;
        bladeRollZ = 0.32 - t * 0.12 + arc * 0.38;
      } else if (drawP < 0.72) {
        const t = (drawP - 0.56) / 0.16;
        const snap = easeOutBack(t);
        const flick = Math.sin(t * Math.PI);
        posX = lerp(20.5, 17.5, snap) + flick * 2.2;
        posY = lerp(-15.0, -17.5, snap) - flick * 2.4;
        posZ = lerp(-29.0, -26.0, snap) - flick * 1.6;
        rotX = lerp(0.30, 0.18, snap) - flick * 0.22;
        rotY = lerp(0.18, 0.22, snap) - flick * 0.18;
        rotZ = lerp(0.26, 0.34, snap) + flick * 0.26;
        bladePitchX = 0;
        bladeRollZ = 0.20 * (1 - t) - flick * 0.18;
      } else {
        const t = smooth((drawP - 0.72) / 0.28);
        const arc = Math.sin(t * Math.PI);
        posX = lerp(17.5, sheathPosX, t);
        posY = lerp(-17.5, sheathPosY, t) + arc * 3.0;
        posZ = lerp(-26.0, sheathPosZ, t) + arc * 2.0;
        rotX = lerp(0.18, sheathRotX, t);
        rotY = lerp(0.22, sheathRotY, t);
        rotZ = lerp(0.34, sheathRotZ, t);
        bladeRollZ = -arc * 0.22;
      }
    } else if (isCombo) {
      const elapsed = now - katanaComboStart;
      if (elapsed < 420) {
        // Slash 1 (左到右): draw swiftly out of left sheath & sweep across to the right
        const p = elapsed / 420;
        if (p < 0.18) {
          const t = smooth(p / 0.18);
          posX = lerp(sheathPosX, -23.0, t);
          posY = lerp(sheathPosY, -10.5, t);
          posZ = lerp(sheathPosZ, -25.0, t);
          rotX = lerp(sheathRotX, -0.10, t);
          rotY = lerp(sheathRotY, 1.55, t);
          rotZ = lerp(sheathRotZ, -1.25, t);
        } else if (p < 0.62) {
          const t = easeOutCubic((p - 0.18) / 0.44);
          posX = lerp(-23.0, 22.0, t);
          posY = lerp(-10.5, -13.5, t) + Math.sin(t * Math.PI) * 3.5;
          posZ = lerp(-25.0, -29.0, t);
          rotX = lerp(-0.10, 0.25, t);
          rotY = lerp(1.55, -1.25, t);
          rotZ = lerp(-1.25, -1.62, t);
          bladeRollZ = Math.sin(t * Math.PI) * 0.22;
        } else {
          // Hold poised on right side ready to reverse
          const t = smooth((p - 0.62) / 0.38);
          posX = lerp(22.0, 20.5, t);
          posY = lerp(-13.5, -11.5, t);
          posZ = lerp(-29.0, -25.5, t);
          rotX = lerp(0.25, 0.18, t);
          rotY = lerp(-1.25, -1.38, t);
          rotZ = lerp(-1.62, -1.42, t);
        }
      } else if (elapsed < KATANA_SLASH2_DELAY_MS) {
        // Brief coiled pause (0.42s → 0.50s) before Slash 2 fires
        const t = smooth((elapsed - 420) / (KATANA_SLASH2_DELAY_MS - 420));
        posX = lerp(20.5, 23.0, t);
        posY = lerp(-11.5, -9.5, t);
        posZ = lerp(-25.5, -24.0, t);
        rotX = lerp(0.18, 0.12, t);
        rotY = lerp(-1.38, -1.52, t);
        rotZ = lerp(-1.42, -1.28, t);
      } else if (elapsed < 820) {
        // Slash 2 (右到左, starts at exact 0.5s): reverse slash back across to the left
        const p = (elapsed - KATANA_SLASH2_DELAY_MS) / 320;
        const t = easeOutCubic(p);
        posX = lerp(23.0, -21.5, t);
        posY = lerp(-9.5, -13.0, t) + Math.sin(t * Math.PI) * 3.2;
        posZ = lerp(-24.0, -28.0, t);
        rotX = lerp(0.12, 0.28, t);
        rotY = lerp(-1.52, 1.48, t);
        rotZ = lerp(-1.28, 1.45, t);
        bladeRollZ = -Math.sin(t * Math.PI) * 0.22;
      } else {
        // Smooth flip back to hilt-forward & tuck into left-side sheathed stance (收刀狀態)
        const t = smooth((elapsed - 820) / Math.max(1, KATANA_COMBO_MS - 820));
        posX = lerp(-21.5, sheathPosX, t);
        posY = lerp(-13.0, sheathPosY, t);
        posZ = lerp(-28.0, sheathPosZ, t);
        rotX = lerp(0.28, sheathRotX, t);
        rotY = lerp(1.48, sheathRotY, t);
        rotZ = lerp(1.45, sheathRotZ, t);
      }
    } else if (katanaChargeStart > 0 || katanaCharged) {
      // Charging (E held) or charged & ready (can release E and run at 380 u/s before pressing LMB)
      const cp = katanaCharged ? 1 : clamp01((now - katanaChargeStart) / KATANA_CHARGE_MS);
      const charged = katanaCharged || cp >= 1;
      const pull = easeOutCubic(cp);
      const jitter = Math.sin(now * (charged ? 0.085 : 0.045)) * (charged ? 0.35 : 0.16 * cp);
      posX = lerp(sheathPosX, sheathPosX - 2.6, pull) + jitter;
      posY = lerp(sheathPosY, sheathPosY - 1.4, pull) + jitter * 0.6;
      posZ = lerp(sheathPosZ, sheathPosZ + 3.4, pull);
      rotX = lerp(sheathRotX, sheathRotX - 0.18, pull);
      rotY = lerp(sheathRotY, sheathRotY + 0.16, pull);
      rotZ = lerp(sheathRotZ, sheathRotZ - 0.24, pull);
      bladeRollZ = charged ? Math.sin(now * 0.028) * 0.08 : cp * -0.14;
    } else if (katanaMeleeStart > 0) {
      // Uncharged 3-hit repeating melee combo:
      //   0: Mid-Left → Mid-Right, 1: Bottom-Right → Top-Left, 2: Upside → Downside (overhead chop)
      const mp = (now - katanaMeleeStart) / KATANA_MELEE_MS;
      if (mp >= 1) {
        katanaMeleeStart = 0;
        if (!fireHeld) katanaMeleeNextIndex = 0;
      } else if (katanaMeleeDir === 0) {
        // 1st slash: 左中 → 右中 (clean horizontal mid-level slash)
        if (mp < 0.20) {
          const t = smooth(mp / 0.20);
          posX = lerp(sheathPosX, -23.0, t);
          posY = lerp(sheathPosY, -11.5, t);
          posZ = lerp(sheathPosZ, -25.5, t);
          rotX = lerp(sheathRotX, 0.0, t);
          rotY = lerp(sheathRotY, 1.52, t);
          rotZ = lerp(sheathRotZ, -1.52, t);
        } else if (mp < 0.62) {
          const t = easeOutCubic((mp - 0.20) / 0.42);
          posX = lerp(-23.0, 22.0, t);
          posY = -11.5 + Math.sin(t * Math.PI) * 0.8;
          posZ = lerp(-25.5, -28.5, t);
          rotX = lerp(0.0, 0.04, t);
          rotY = lerp(1.52, -1.48, t);
          rotZ = lerp(-1.52, -1.57, t);
          bladeRollZ = Math.sin(t * Math.PI) * 0.14;
        } else {
          const t = smooth((mp - 0.62) / 0.38);
          posX = lerp(22.0, fireHeld ? 23.0 : sheathPosX, t);
          posY = lerp(-11.5, fireHeld ? -22.5 : sheathPosY, t);
          posZ = lerp(-28.5, fireHeld ? -24.5 : sheathPosZ, t);
          rotX = lerp(0.04, fireHeld ? -0.28 : sheathRotX, t);
          rotY = lerp(-1.48, fireHeld ? -1.42 : sheathRotY, t);
          rotZ = lerp(-1.57, fireHeld ? -1.10 : sheathRotZ, t);
        }
      } else if (katanaMeleeDir === 1) {
        // 2nd slash: 右下 → 左上 (diagonal rising slash)
        if (mp < 0.20) {
          const t = smooth(mp / 0.20);
          posX = lerp(22.5, 23.5, t);
          posY = lerp(-21.5, -23.0, t);
          posZ = lerp(-24.5, -24.0, t);
          rotX = lerp(-0.26, -0.34, t);
          rotY = lerp(-1.42, -1.50, t);
          rotZ = lerp(-1.10, -1.02, t);
        } else if (mp < 0.62) {
          const t = easeOutCubic((mp - 0.20) / 0.42);
          posX = lerp(23.5, -20.5, t);
          posY = lerp(-23.0, 1.5, t) + Math.sin(t * Math.PI) * 1.8;
          posZ = lerp(-24.0, -27.5, t);
          rotX = lerp(-0.34, 0.56, t);
          rotY = lerp(-1.50, 1.38, t);
          rotZ = lerp(-1.02, 1.18, t);
          bladeRollZ = -Math.sin(t * Math.PI) * 0.18;
        } else {
          const t = smooth((mp - 0.62) / 0.38);
          posX = lerp(-20.5, fireHeld ? 2.5 : sheathPosX, t);
          posY = lerp(1.5, fireHeld ? 4.5 : sheathPosY, t);
          posZ = lerp(-27.5, fireHeld ? -22.5 : sheathPosZ, t);
          rotX = lerp(0.56, fireHeld ? 1.15 : sheathRotX, t);
          rotY = lerp(1.38, fireHeld ? -0.05 : sheathRotY, t);
          rotZ = lerp(1.18, fireHeld ? 0.04 : sheathRotZ, t);
        }
      } else {
        // 3rd slash: Upside → Downside (overhead vertical chop)
        if (mp < 0.24) {
          const t = smooth(mp / 0.24);
          posX = lerp(fireHeld ? 2.5 : sheathPosX, 2.0, t);
          posY = lerp(fireHeld ? 4.5 : sheathPosY, 6.5, t);
          posZ = lerp(fireHeld ? -22.5 : sheathPosZ, -21.5, t);
          rotX = lerp(fireHeld ? 1.15 : sheathRotX, 1.32, t);
          rotY = lerp(fireHeld ? -0.05 : sheathRotY, -0.02, t);
          rotZ = lerp(fireHeld ? 0.04 : sheathRotZ, 0.02, t);
        } else if (mp < 0.62) {
          const t = easeOutCubic((mp - 0.24) / 0.38);
          posX = lerp(2.0, 1.5, t);
          posY = lerp(6.5, -24.5, t);
          posZ = lerp(-21.5, -29.5, t) - Math.sin(t * Math.PI) * 3.0;
          rotX = lerp(1.32, -1.08, t);
          rotY = lerp(-0.02, 0.02, t);
          rotZ = lerp(0.02, -0.04, t);
          bladePitchX = -Math.sin(t * Math.PI) * 0.14;
        } else {
          const t = smooth((mp - 0.62) / 0.38);
          posX = lerp(1.5, fireHeld ? -22.5 : sheathPosX, t);
          posY = lerp(-24.5, fireHeld ? -10.5 : sheathPosY, t);
          posZ = lerp(-29.5, fireHeld ? -25.0 : sheathPosZ, t);
          rotX = lerp(-1.08, fireHeld ? -0.05 : sheathRotX, t);
          rotY = lerp(0.02, fireHeld ? 1.48 : sheathRotY, t);
          rotZ = lerp(-0.04, fireHeld ? -1.25 : sheathRotZ, t);
        }
      }
    } else if (katanaInspectStart > 0) {
      // RMB Inspect: briefly lifts sword out across center, then returns to left-side sheathed stance
      const ip = (now - katanaInspectStart) / KATANA_INSPECT_MS;
      if (ip >= 1) {
        katanaInspectStart = 0;
      } else {
        const lift = ip < 0.2 ? easeOutCubic(ip / 0.2) : ip < 0.8 ? 1 : 1 - smooth((ip - 0.8) / 0.2);
        const turn = Math.sin(clamp01((ip - 0.2) / 0.6) * Math.PI);
        posX = lerp(sheathPosX, -4.0, lift);
        posY = lerp(sheathPosY, -9.5, lift);
        posZ = lerp(sheathPosZ, -21.0, lift);
        rotX = lerp(sheathRotX, 0.05 + turn * 0.12, lift);
        rotY = lerp(sheathRotY, 1.05 - turn * 0.35, lift);
        rotZ = lerp(sheathRotZ, 0.55, lift);
      }
    }

    const moveFrac = Math.min(1, player.horizontalSpeed / 260);
    const breathY = Math.sin(now * 0.0022) * 0.4 * (1 - moveFrac * 0.5);
    const breathRotX = Math.sin(now * 0.0022 + 0.5) * 0.012;
    const fig8X = Math.cos(bobPhase) * 1.15 * moveFrac;
    const fig8Y = Math.abs(Math.sin(bobPhase)) * 1.35 * moveFrac;

    gunModel.group.position.set(
      posX + fig8X + vmSwayYaw * 14,
      posY - fig8Y + breathY + vmLandOffset + airLag * 0.4 + vmSwayPitch * 12,
      posZ,
    );
    gunModel.group.rotation.x = rotX + breathRotX + vmSwayPitch * 0.65 + player.punchPitch * 0.22;
    gunModel.group.rotation.y = rotY + vmSwayYaw * 0.85 + player.punchYaw * 0.2;
    gunModel.group.rotation.z = rotZ + vmStrafeTilt + vmSwayYaw * 0.35;

    if (gunModel.bladePivot) {
      gunModel.bladePivot.rotation.x = bladePitchX;
      gunModel.bladePivot.rotation.z = bladeRollZ;
    }
  } else {
    gunModel.group.position.set(
      20 + bobX + reloadPosX,
      -19 - deployDrop - bobY + reloadPosY,
      -32 + kickBackZ + reloadPosZ,
    );
    gunModel.group.rotation.x = kickRiseX - deployDrop * 0.032 + player.punchPitch * 0.38 + reloadRotX;
    gunModel.group.rotation.y = -0.04 + player.punchYaw * 0.32 + reloadRotY;
    gunModel.group.rotation.z = boltGunRoll + reloadRotZ;
  }

  if (gunModel.leftHand) {
    gunModel.leftHand.visible = handVisible;
    if (handVisible) {
      gunModel.leftHand.position.set(handX, handY, handZ);
      gunModel.leftHand.rotation.set(handRotX, handRotY, handRotZ);
    }
  }

  // Muzzle flash star at exact barrel tip
  if (gunModel.muzzleFlash) {
    const showFlash = now < muzzleFlashUntil && !scoped;
    gunModel.muzzleFlash.visible = showFlash;
    if (showFlash) {
      const fScale = (gunModel.suppressed ? 0.55 : 0.9) + Math.random() * 0.35;
      gunModel.muzzleFlash.scale.setScalar(fScale);
      gunModel.muzzleFlash.rotation.z = Math.random() * Math.PI * 2;
    }
  }

  if (gunModel.magazine && gunModel.magRestPos && gunModel.magRestRot) {
    gunModel.magazine.visible = magVisible;
    gunModel.magazine.position.set(
      gunModel.magRestPos.x + magSideX,
      gunModel.magRestPos.y - magDrop,
      gunModel.magRestPos.z + magForward,
    );
    gunModel.magazine.rotation.set(
      gunModel.magRestRot.x + magTiltX,
      gunModel.magRestRot.y,
      gunModel.magRestRot.z + magRollZ,
    );
  }
  if (gunModel.slide && gunModel.slideRestZ !== undefined) {
    const shotSlideOffset = shotKick * 5.8;
    gunModel.slide.position.z = gunModel.slideRestZ + Math.max(reloadSlideOffset, shotSlideOffset);
  }
  if (gunModel.hammer) {
    const hammerCock = Math.max(shotKick, reloadSlideOffset / 5.8);
    gunModel.hammer.rotation.x = hammerCock * 0.75;
  }
  if (gunModel.chargingHandle && gunModel.chargingRestZ !== undefined) {
    const shotCharge = shotKick * 3.8;
    gunModel.chargingHandle.position.z = gunModel.chargingRestZ + Math.max(reloadChargeOffset, shotCharge);
  }
  if (gunModel.bolt) {
    const rBolt = reloadBoltP > 0 ? boltCycle(reloadBoltP) : { lift: 0, pull: 0 };
    const lift = Math.max(activeBolt.lift, rBolt.lift);
    const pull = Math.max(activeBolt.pull, rBolt.pull);
    gunModel.bolt.rotation.z = lift * 0.95;
    gunModel.bolt.position.z = 2.8 + pull * 5.4;
  }

  updateEffects(now, frameDt);
  pvp.update(frameDt, now);
  pvp.sendState({
    x: player.position.x,
    y: player.position.y,
    z: player.position.z,
    yaw: player.yaw,
    pitch: player.pitch,
    crouch: player.crouching,
    weapon: weapon.def.id,
  }, now);

  const spreadDeg = computeSpreadDegrees(weapon.def, player.horizontalSpeed, player.grounded, player.crouching, scoped);
  const isAccurate = isShotAccurate(player.horizontalSpeed, player.grounded);

  // CS2-style scoped reticle blur whenever moving or airborne
  const blurPx = scoped
    ? (!player.grounded ? 4.5 : isAccurate ? 0 : Math.min(4.5, Math.max(0.5, (player.horizontalSpeed - CS2.accurateStopSpeed) / 14)))
    : 0;
  ui.setScope(scoped ? 1 : 0, blurPx);

  fpsFrames++;
  const fpsElapsed = now - fpsLastSample;
  if (fpsElapsed >= 500) {
    currentFps = Math.round((fpsFrames * 1000) / fpsElapsed);
    fpsFrames = 0;
    fpsLastSample = now;
  }

  const katanaChargeVisible = Boolean(weapon.def.melee && (katanaChargeStart > 0 || katanaCharged));
  const katanaChargeProgress = katanaCharged
    ? 1
    : katanaChargeStart > 0
      ? Math.min(1, Math.max(0, (now - katanaChargeStart) / KATANA_CHARGE_MS))
      : 0;

  ui.update({
    ammo: weapon.ammo, reserve: weapon.reserve, phase: weapon.phase, speed: player.horizontalSpeed,
    accurate: isAccurate,
    crouching: player.crouching,
    walking: player.walking,
    grounded: player.grounded,
    spreadDeg,
    label: weapon.def.label, calibre: weapon.def.calibre,
    ...stats,
    reactionLast: reactionTimes.at(-1) ?? null,
    reactionBest: Number.isFinite(bestReaction) ? bestReaction : null,
    sessionMs: active ? nowMs() - sessionStart : 0,
    boltProgress: weapon.progress,
    groups: settings.groups,
    modeKills,
    fps: currentFps,
    hp: pvp.connected ? pvp.localHp : 100,
    katanaCharge: {
      visible: katanaChargeVisible,
      progress: katanaChargeProgress,
      ready: katanaCharged,
    },
  });
  renderer.render(scene, player.camera);
};

renderer.setAnimationLoop(() => {
  const locked = input.isLocked;
  if (locked !== wasLocked) {
    wasLocked = locked;
    if (!locked) {
      player.clearKeys();
      fireHeld = false;
      katanaChargeStart = 0;
      katanaCharged = false;
      katanaChargeReadyPlayed = false;
    }
    ui.setLocked(locked);
  }
  const frame = clock.advance(simulateTick);
  render(frame.alpha);
});

renderer.domElement.addEventListener('click', () => {
  if (active && !input.isLocked && !ui.isPanelOpen) input.requestLock();
});

window.addEventListener('beforeunload', () => {
  window.removeEventListener('resize', resize);
  input.dispose();
  renderer.dispose();
});
