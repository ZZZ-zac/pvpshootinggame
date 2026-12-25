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
  karambit: { radius: 0.1, length: 0.1, color: 0x1a6be0, speedRight: 0, speedUp: 0, backSpeed: 0 },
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

const switchWeapon = (id: WeaponId): void => {
  if (weapon.def.id === id) return;
  if (weapon.def.id !== 'karambit') lastGunId = weapon.def.id;
  player.camera.remove(gunModel.group);
  weapon = weapons[id];
  weapon.draw(); // CS2-style deploy timer & unscope on switch
  fireHeld = false;
  player.resetRecoil();
  player.maxSpeed = weapon.currentMaxSpeed;
  gunModel = buildGunModel(id);
  player.camera.add(gunModel.group);
  ui.setWeapon(id);
  audio.weaponSwitch();
};

const toggleKnife = (): void => {
  if (weapon.def.id === 'karambit') switchWeapon(lastGunId);
  else switchWeapon('karambit');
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
    player.maxSpeed = weapon.currentMaxSpeed;
    player.advance(dt);
    weapon.update(dt);
    simulationTime = target;
    spawner.setTime(simulationTime, settings);
    player.syncCamera(1);
  }
};

const fire = (): void => {
  if (!weapon.canFire) return;
  if (pvp.connected && !pvp.localAlive) return;
  const isMelee = Boolean(weapon.def.melee);
  const scopedShot = weapon.visualScoped;
  player.syncCamera(1);
  spawner.setTime(simulationTime, settings);
  const origin = player.camera.getWorldPosition(new THREE.Vector3());
  const aimQuat = player.prepareShotRecoil(weapon.def.recoil, weapon.def.bolt);
  weapon.fire();
  stats.shots++;
  boltSoundPlayed = false;
  if (!isMelee) muzzleFlashUntil = nowMs() + 55;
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
      if (weapon.toggleScope()) audio.scope();
      break;
    case 'reload':
      if (weapon.reload()) audio.reload();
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
  if (weapon.phase === 'BOLT' && weapon.progress > 0.55 && !boltSoundPlayed) {
    audio.bolt();
    spawnShell(weapon.def.id);
    boltSoundPlayed = true;
  }
  if (weapon.phase !== 'BOLT') boltSoundPlayed = false;
  if (settings.infiniteAmmo && weapon.ammo === 0 && weapon.phase === 'EMPTY') weapon.reload();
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
      const targetX = isBolt ? 4.2 : gunModel.slide ? -2.2 : -2.6;
      const targetY = isBolt ? 2.4 : gunModel.slide ? 3.8 : 4.2;
      const targetZ = isBolt ? 3.5 : gunModel.slide ? -3.5 : (gunModel.chargingRestZ ?? 6.5);
      handX = lerp(magRestX - 1.0, targetX, t);
      handY = lerp(magRestY - 2.6, targetY, t);
      handZ = lerp(magRestZ + 1.6, targetZ, t);
      handRotX = lerp(0.25, -0.08, t);
    } else {
      // Gun is flat: pull bolt / slide / charging handle, then lower hand off-screen
      const t = (p - 0.86) / 0.14;
      const charge = Math.sin(t * Math.PI);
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
        reloadRotZ -= charge * 0.16;
        reloadPosZ += charge * 1.8;
        handVisible = t < 0.9;
        handX = -2.6;
        handY = 4.2;
        handZ = (gunModel.chargingRestZ ?? 6.5) + charge * 5.2;
      }
      if (t > 0.72) {
        const exit = smooth((t - 0.72) / 0.28);
        handY -= exit * 18;
        handX -= exit * 6;
      }
    }
  }

  const isKarambit = Boolean(gunModel.spinPivot);
  const spinP = isKarambit ? weapon.deployProgress : 0;
  const slashP = isKarambit ? Math.max(0, Math.min(1, shotKick)) : 0;
  const slashWave = Math.sin(slashP * Math.PI);

  if (isKarambit) {
    // Crisp diagonal slash sweep on attack + close-in grip resting pose showing curved Sapphire silhouette
    gunModel.group.position.set(
      14 + bobX - slashWave * 15,
      -21 - deployDrop * 0.45 - bobY - slashWave * 4.5,
      -28 - slashWave * 4.0,
    );
    gunModel.group.rotation.x = 0.08 - deployDrop * 0.015 + player.punchPitch * 0.25 + slashWave * 0.34;
    gunModel.group.rotation.y = 0.42 + player.punchYaw * 0.22 + slashWave * 0.9;
    gunModel.group.rotation.z = -0.18 + slashWave * 0.65;
    if (gunModel.spinPivot) {
      // Smooth horizontal spin around the finger ring (Y axis) on deploy
      gunModel.spinPivot.rotation.x = 0;
      gunModel.spinPivot.rotation.y = Math.pow(spinP, 1.1) * Math.PI * 4.0;
      gunModel.spinPivot.rotation.z = Math.sin(spinP * Math.PI) * 0.14;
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
