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
import { Player } from './player/player';
import { Weapon } from './player/weapon';
import { buildGunModel, type GunModel } from './player/viewmodel';
import { createArena } from './world/arena';
import { TargetSpawner } from './targets/spawner';
import { computeSpreadDegrees, isShotAccurate, traceShot } from './combat/hitscan';
import { TrainingUI } from './ui/hud';
import { TrainingAudio } from './audio/sounds';
import { PvPNetwork } from './net/pvp';

const app = document.getElementById('app')!;
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const { colliders, coverMeshes } = createArena(scene);
const player = new Player(window.innerWidth / window.innerHeight, colliders);
const weapons: Record<WeaponId, Weapon> = {
  awp: new Weapon(WEAPONS.awp),
  ak47: new Weapon(WEAPONS.ak47),
  m4a1: new Weapon(WEAPONS.m4a1),
  m4a4: new Weapon(WEAPONS.m4a4),
  deagle: new Weapon(WEAPONS.deagle),
};
let weapon = weapons.awp;
let fireHeld = false;
const input = new InputManager(renderer.domElement);
const clock = new FixedClock(CS2.tickRate);
const spawner = new TargetSpawner(scene);
const audio = new TrainingAudio();
const stats = { kills: 0, shots: 0, hits: 0, score: 0, streak: 0, bestStreak: 0 };
const reactionTimes: number[] = [];
const modeKills: Record<TargetMode, number> = {
  fixed: 0,
  moving: 0,
  jumping: 0,
  reaction: 0,
  flick: 0,
  track: 0,
  peek: 0,
  gap: 0,
  elevation: 0,
  battle: 0,
};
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
};
const shellGeos: Record<WeaponId, THREE.CylinderGeometry> = {
  awp: new THREE.CylinderGeometry(SHELL_SPECS.awp.radius, SHELL_SPECS.awp.radius, SHELL_SPECS.awp.length, 8),
  ak47: new THREE.CylinderGeometry(SHELL_SPECS.ak47.radius, SHELL_SPECS.ak47.radius, SHELL_SPECS.ak47.length, 8),
  m4a1: new THREE.CylinderGeometry(SHELL_SPECS.m4a1.radius, SHELL_SPECS.m4a1.radius, SHELL_SPECS.m4a1.length, 8),
  m4a4: new THREE.CylinderGeometry(SHELL_SPECS.m4a4.radius, SHELL_SPECS.m4a4.radius, SHELL_SPECS.m4a4.length, 8),
  deagle: new THREE.CylinderGeometry(SHELL_SPECS.deagle.radius, SHELL_SPECS.deagle.radius, SHELL_SPECS.deagle.length, 8),
};
const shellMats: Record<WeaponId, THREE.MeshStandardMaterial> = {
  awp: new THREE.MeshStandardMaterial({ color: SHELL_SPECS.awp.color, metalness: 0.85, roughness: 0.28, transparent: true }),
  ak47: new THREE.MeshStandardMaterial({ color: SHELL_SPECS.ak47.color, metalness: 0.85, roughness: 0.3, transparent: true }),
  m4a1: new THREE.MeshStandardMaterial({ color: SHELL_SPECS.m4a1.color, metalness: 0.85, roughness: 0.28, transparent: true }),
  m4a4: new THREE.MeshStandardMaterial({ color: SHELL_SPECS.m4a4.color, metalness: 0.85, roughness: 0.28, transparent: true }),
  deagle: new THREE.MeshStandardMaterial({ color: SHELL_SPECS.deagle.color, metalness: 0.88, roughness: 0.24, transparent: true }),
};
const muzzleLight = new THREE.PointLight(0xffcf7a, 0, 180);
muzzleLight.position.set(16, -12, -55);
player.camera.add(muzzleLight);

const spawnShell = (id: WeaponId): void => {
  const spec = SHELL_SPECS[id];
  const mat = shellMats[id].clone();
  const mesh = new THREE.Mesh(shellGeos[id], mat);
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
  while (shells.length > 45) {
    const old = shells.shift()!;
    scene.remove(old.mesh);
    (old.mesh.material as THREE.Material).dispose();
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
});

const pvp = new PvPNetwork(scene, {
  onStatus: (mode, text, roomCode) => ui.setPvpStatus(mode, text, roomCode),
  onRemoteShot: (msg) => {
    spawnTracer(new THREE.Vector3(msg.ox, msg.oy, msg.oz), new THREE.Vector3(msg.tx, msg.ty, msg.tz));
    audio.shot(msg.weapon);
  },
  onLocalHit: (msg) => {
    if (!pvp.localAlive) return;
    pvp.localHp = Math.max(0, pvp.localHp - msg.damage);
    if (pvp.localHp <= 0 || msg.killed) {
      pvp.localAlive = false;
      pvp.pvpDeaths++;
      fireHeld = false;
      ui.toast(`被 ${msg.fromName} 擊殺！2 秒後重生`);
      window.setTimeout(() => {
        if (!pvp.connected) return;
        pvp.localHp = 100;
        pvp.localAlive = true;
        // Alternate spawns on Battle Compound so players don't spawn on top of each other
        const north = Math.random() < 0.5;
        player.teleport(4400, north ? 80 + CS2.eyeHeight : CS2.eyeHeight, north ? -2860 : 220, north ? Math.PI : 0);
        currentBay = 'battle';
        ui.setBay('battle');
        ui.toast('已重生 · HP 100');
      }, 2000);
    } else {
      ui.toast(`-${msg.damage} HP（剩餘 ${pvp.localHp}）`);
    }
  },
  onPeerJoined: (isHost) => {
    currentBay = 'battle';
    ui.setBay('battle');
    if (isHost) {
      player.teleport(4400, CS2.eyeHeight, 220, 0);
      ui.toast('朋友已加入！已傳送至戰術對戰場（南側）');
    } else {
      player.teleport(4400, 80 + CS2.eyeHeight, -2860, Math.PI);
      ui.toast('已連線！已傳送至戰術對戰場（北側高台）');
    }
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
  const bay = BAYS.find((b) => b.id === id);
  if (!bay) return;
  currentBay = bay.id;
  fireHeld = false;
  player.teleport(bay.x, bay.y, bay.z, bay.yaw);
  ui.setBay(bay.id);
  ui.toast(`已切換至：${bay.label}`);
};

const cycleBay = (): void => {
  const idx = BAYS.findIndex((b) => b.id === currentBay);
  const next = BAYS[(idx + 1) % BAYS.length];
  switchBay(next.id);
};

const switchWeapon = (id: WeaponId): void => {
  if (weapon.def.id === id) return;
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
  player.addRecoil(scopedShot, weapon.def.recoil, weapon.def.bolt);

  // Compute tracer origin slightly offset from the gun barrel when unscoped
  if (!scopedShot) {
    const barrelOffset = new THREE.Vector3(11, -9, -28).applyQuaternion(player.camera.quaternion).add(origin);
    spawnTracer(barrelOffset, result.point);
  }
  // Broadcast shot tracer to connected PvP friends
  if (pvp.connected) {
    pvp.sendShot(origin.x, origin.y, origin.z, result.point.x, result.point.y, result.point.z, weapon.def.id);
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
          if (!weapon.def.bolt) spawnShell(weapon.def.id);
          return;
        }
      }
    }
  }
  // Non-bolt guns eject their brass casing immediately on firing (AWP ejects on bolt pull)
  if (!weapon.def.bolt) {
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
      if (event.code === 'Space' && event.down) player.tryJump();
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
      (s.mesh.material as THREE.Material).dispose();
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
    const mat = s.mesh.material as THREE.MeshStandardMaterial;
    mat.opacity = remaining < 800 ? remaining / 800 : 1;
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
  const boltKick = weapon.def.bolt ? Math.sin(Math.min(1, weapon.progress) * Math.PI) : 0;
  const deployDrop = weapon.deployProgress * 12;
  const kick = boltKick + (weapon.def.bolt ? 0 : weapon.fireKick * 0.65);

  if (player.grounded && player.horizontalSpeed > 20) {
    bobPhase += (player.horizontalSpeed / 220) * 9.6 * frameDt;
  }
  const bobX = Math.cos(bobPhase) * 0.6 * Math.min(1, player.horizontalSpeed / 180);
  const bobY = Math.abs(Math.sin(bobPhase)) * 0.75 * Math.min(1, player.horizontalSpeed / 180);

  // Reload animation keyframes (0 -> 1 over weapon.def.reloadTime)
  let reloadPosX = 0;
  let reloadPosY = 0;
  let reloadPosZ = 0;
  let reloadRotX = 0;
  let reloadRotY = 0;
  let reloadRotZ = 0;
  let reloadBoltKick = 0;
  let reloadSlideOffset = 0;
  let magDrop = 0;
  let magTiltX = 0;
  let magVisible = true;

  if (weapon.phase === 'RELOAD') {
    const p = weapon.reloadProgress;
    const smooth = (t: number): number => {
      const c = Math.max(0, Math.min(1, t));
      return c * c * (3 - 2 * c);
    };
    // 0.00-0.16 tilt & dip in, 0.16-0.88 hold tilted, 0.88-1.00 return
    const pose = p < 0.16 ? smooth(p / 0.16) : p < 0.88 ? 1 : 1 - smooth((p - 0.88) / 0.12);
    reloadPosX = -2.2 * pose;
    reloadPosY = -4.2 * pose;
    reloadPosZ = 2.0 * pose;
    reloadRotX = -0.24 * pose;
    reloadRotY = 0.22 * pose;
    reloadRotZ = 0.38 * pose;

    if (p < 0.16) {
      magDrop = 0;
    } else if (p < 0.38) {
      // Mag drops out downward
      const t = smooth((p - 0.16) / 0.22);
      magDrop = t * 22;
      magTiltX = t * 0.45;
    } else if (p < 0.48) {
      // Brief pause while grabbing fresh mag
      magDrop = 22;
      magVisible = false;
    } else if (p < 0.72) {
      // Fresh mag slides up into the well
      const t = smooth((p - 0.48) / 0.24);
      magDrop = (1 - t) * 22;
      magTiltX = (1 - t) * 0.35;
    } else if (p < 0.79) {
      // Crisp seating bump
      const bump = Math.sin(((p - 0.72) / 0.07) * Math.PI);
      reloadPosY += bump * 1.6;
      reloadRotX += bump * 0.06;
    } else if (p < 0.90) {
      // Charge / rack action per weapon type
      const charge = Math.sin(((p - 0.79) / 0.11) * Math.PI);
      if (weapon.def.bolt) {
        reloadBoltKick = charge;
      } else if (gunModel.slide) {
        reloadSlideOffset = charge * 5.2;
        reloadRotX += charge * 0.06;
      } else {
        reloadPosZ += charge * 2.2;
        reloadRotZ -= charge * 0.12;
      }
    }
  }

  gunModel.group.position.set(20 + bobX + reloadPosX, -19 - deployDrop - bobY + reloadPosY, -32 + kick * 5.5 + reloadPosZ);
  gunModel.group.rotation.x = kick * 0.08 - deployDrop * 0.03 + player.punchPitch * 0.4 + reloadRotX;
  gunModel.group.rotation.y = -0.04 + player.punchYaw * 0.35 + reloadRotY;
  gunModel.group.rotation.z = reloadRotZ;

  if (gunModel.magazine && gunModel.magRestPos && gunModel.magRestRot) {
    gunModel.magazine.visible = magVisible;
    gunModel.magazine.position.set(
      gunModel.magRestPos.x,
      gunModel.magRestPos.y - magDrop,
      gunModel.magRestPos.z,
    );
    gunModel.magazine.rotation.set(
      gunModel.magRestRot.x + magTiltX,
      gunModel.magRestRot.y,
      gunModel.magRestRot.z,
    );
  }
  if (gunModel.slide && gunModel.slideRestZ !== undefined) {
    const shotSlideOffset = weapon.fireKick * 5.2;
    gunModel.slide.position.z = gunModel.slideRestZ + Math.max(reloadSlideOffset, shotSlideOffset);
  }
  if (gunModel.bolt) {
    const totalBolt = Math.max(boltKick, reloadBoltKick);
    gunModel.bolt.position.x = 4 + totalBolt * 4;
    gunModel.bolt.rotation.z = Math.PI / 2 + totalBolt * 0.8;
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
