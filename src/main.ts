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
import { applyViewmodelWeaponPose, buildGunModel, type GunModel, type ViewmodelAdditivePose } from './player/viewmodel';
import { createArena } from './world/arena';
import { TargetSpawner } from './targets/spawner';
import { computeSpreadDegrees, isShotAccurate, traceShot } from './combat/hitscan';
import { TrainingUI } from './ui/hud';
import { ProfilerHUD } from './ui/profilerHud';
import { FixedObjectPool, POOL_SIZES } from './effects/pools';
import { TrainingAudio } from './audio/sounds';
import { PvPNetwork, getTeamSpawn } from './net/pvp';
import { applyToonToObject } from './render/toon';
import { ensureCheyanneLoaded, instantiateCheyanne, onCheyanneReady, type CheyanneInstance } from './models/cheyanne';
import { AnimationDevPanel } from './animation/devPanel';
import { WeaponAnimator, type WeaponAnimId, type WeaponAnimatorOutput } from './animation/WeaponAnimator';
import { SupportHandIKSolver } from './animation/supportHandIK';
import { applyWeaponDualHandIK, WeaponMountSolver } from './animation/weaponMount';
import { METERS_TO_UNITS } from './animation/clipContract';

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
applyToonToObject(scene, 4);
void ensureCheyanneLoaded();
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
let lastStepIndex = 0;
let prevVelY = 0;
let fovBump = 0;
let muzzleFlashUntil = 0;
let camRoll = 0;
let crosshairBloom = 0;
let hitstopUntil = 0;
let slashNudgeX = 0;
let slashNudgeY = 0;
let fpsFrames = 0;
let fpsLastSample = nowMs();
let currentFps = 0;
let lastHudUpdateAt = 0;
const _camWorldPos = new THREE.Vector3();
const _camWorldDir = new THREE.Vector3();
const _tpvRay = new THREE.Raycaster();
const _tpvBack = new THREE.Vector3();
const _tpvRight = new THREE.Vector3();
const _tpvTarget = new THREE.Vector3();
const _tpvDir = new THREE.Vector3();

// Third-Person View (TPV) mode state — FPV remains default & untouched
let thirdPerson = false;
/** Dev-only QA camera zoom (?tpzoom=0.45); always 1 in production builds. */
const TPV_QA_ZOOM = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get('tpzoom')) || 1 : 1;
const TPV_QA_PITCH = import.meta.env.DEV ? (Number(new URLSearchParams(location.search).get('tppitch')) || 0) * (Math.PI / 180) : 0;
/**
 * Dev-only QA frame capture (?capsheet=N): press F8 to record the next N rendered frames (as they
 * hit the WebGL canvas, after presentation) into one labelled contact-sheet overlay, F8 again to
 * clear. Used to inspect frame-to-frame cloth flicker and body judder in the third-person view.
 */
const QA_CAPSHEET = import.meta.env.DEV ? Math.min(48, Number(new URLSearchParams(location.search).get('capsheet')) || 0) : 0;
/** ?capsheet=N&capafter=MS: auto-capture N frames once MS have elapsed since page load AND the player moves. */
const QA_CAP_AFTER = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get('capafter')) || 0 : 0;
/** ?capcrop=cx,cy,w,h (fractions of the canvas) crops each captured frame around the character. */
const qaCropRaw = (new URLSearchParams(location.search).get('capcrop') ?? '').split(',').map(Number);
const qaCrop = qaCropRaw.length === 4 && qaCropRaw.every(Number.isFinite) && qaCropRaw[2] > 0 && qaCropRaw[3] > 0
  ? { cx: qaCropRaw[0], cy: qaCropRaw[1], w: qaCropRaw[2], h: qaCropRaw[3] }
  : null;
const qaCap = {
  armed: false,
  index: 0,
  sheet: null as HTMLCanvasElement | null,
  img: null as HTMLImageElement | null,
  tileW: 560,
  tileH: 350,
  cols: 3,
};
if (qaCrop) {
  qaCap.cols = 3;
  qaCap.tileW = Math.round(960 / qaCap.cols);
  qaCap.tileH = Math.round(qaCap.tileW * (qaCrop.h * renderer.domElement.clientHeight) / (qaCrop.w * renderer.domElement.clientWidth));
}
const qaCaptureFrame = (): void => {
  if (!qaCap.armed) return;
  const src = renderer.domElement;
  if (!qaCap.sheet) {
    const rows = Math.ceil(QA_CAPSHEET / qaCap.cols);
    qaCap.sheet = document.createElement('canvas');
    qaCap.sheet.width = qaCap.cols * qaCap.tileW;
    qaCap.sheet.height = rows * qaCap.tileH;
    qaCap.sheet.style.background = '#000';
  }
  const ctx = qaCap.sheet.getContext('2d');
  if (!ctx) return;
  const c = qaCap.index % qaCap.cols;
  const r = Math.floor(qaCap.index / qaCap.cols);
  if (qaCrop) {
    const sw = qaCrop.w * src.width;
    const sh = qaCrop.h * src.height;
    ctx.drawImage(src, qaCrop.cx * src.width - sw / 2, qaCrop.cy * src.height - sh / 2, sw, sh, c * qaCap.tileW, r * qaCap.tileH, qaCap.tileW, qaCap.tileH);
  } else {
    ctx.drawImage(src, c * qaCap.tileW, r * qaCap.tileH, qaCap.tileW, qaCap.tileH);
  }
  ctx.fillStyle = '#ff0';
  ctx.font = 'bold 22px monospace';
  ctx.fillText(`#${qaCap.index} ${performance.now().toFixed(0)}ms`, c * qaCap.tileW + 8, r * qaCap.tileH + 28);
  qaCap.index++;
  if (qaCap.index >= QA_CAPSHEET) {
    qaCap.armed = false;
    qaCap.img?.remove();
    qaCap.img = document.createElement('img');
    qaCap.img.src = qaCap.sheet.toDataURL('image/jpeg', 0.9);
    qaCap.img.style.cssText =
      'position:fixed;inset:0;width:100vw;height:100vh;object-fit:contain;background:#000;z-index:2147483647';
    document.body.appendChild(qaCap.img);
  }
};
let localCheyanne: CheyanneInstance | null = null;
let localAnimDevPanel: AnimationDevPanel | null = null;
const toWeaponAnimId = (id: WeaponId): WeaponAnimId =>
  id === 'awp' ? 'sniper' : 'rifle';
const weaponAnimator = new WeaponAnimator();
const supportHandIK = new SupportHandIKSolver();
const localWeaponMount = new WeaponMountSolver();
const botWeaponMount = new WeaponMountSolver();
weaponAnimator.equip(toWeaponAnimId('awp'));
let waFirePressed = false;
let waReloadPressed = false;
let waPrevYaw = 0;
let waPrevPitch = 0;
const _tpvMuzzlePos = new THREE.Vector3();
const TP_MUZZLE_OFFSETS: Record<WeaponId, readonly [number, number, number]> = {
  awp: [0, 2.1, -53.6],
  ak47: [0, 1.7, -38.0],
  m4a1: [0, 1.6, -40.75],
  m4a4: [0, 1.6, -36.25],
  deagle: [0, 2.4, -13.25],
};
// Stationary test bot enemy (BLOCKING 5) — fires m4a1 straight along +Z every 1s
let localPlayerHp = 100;
let testBot: CheyanneInstance | null = null;
const testBotWeaponAnim = new WeaponAnimator();
testBotWeaponAnim.equip('rifle');
let testBotFireTimer = 0;
const TEST_BOT_POS = new THREE.Vector3(0, 0, -260);
const TEST_BOT_FIRE_INTERVAL = 1.0;
const _botMuzzlePos = new THREE.Vector3();
const _botEndPos = new THREE.Vector3();
const _botConverge = new THREE.Vector3();
// WP 4.2: TPV aim convergence — the TP muzzle slerps onto the camera aim ray at this
// smoothed distance (adapted from the last shot's hit distance). traceShot() untouched.
const _tpvCamDir = new THREE.Vector3();
const _tpvConverge = new THREE.Vector3();
const _tpReticleMuzzle = new THREE.Vector3();
const _tpReticleDir = new THREE.Vector3();
const _tpReticleQ = new THREE.Quaternion();
const _tpReticleP = new THREE.Vector3();
let tpConvergeDist = 3000;
let tpConvergeTarget = 3000;
// WP 5.2: TPV weapon mount + dual-hand IK are executed inside CharacterAnimator.update() via
// postPoseHook, AFTER the body pose + foot IK but BEFORE the spring-bone cloth solver, so the arm
// capsules the cloth collides against match the arms actually rendered (previously the cloth saw
// the raw animation arm swing, which pumped the coat/hair every stride in TPV).
let _tpvFrameDt = 0;
let _tpvWaOutput: WeaponAnimatorOutput | null = null;
const tpvWeaponPoseBeforeCloth = (): void => {
  const waOutput = _tpvWaOutput;
  if (!localCheyanne || !waOutput) return;
  // 1) Phase 3 (WP 3.2): decoupled right-shoulder mount. Seated from the animated shoulder + bind
  // hand-shoulder gap + pocket, oriented by the player's aim with TP recoil kick and FP sway.
  const tpHandR = localCheyanne.bones.handR;
  const tpRifle = localCheyanne.rifle;
  // WP 4.2: converge distance eases toward the last shot's hit distance; the converge point sits on
  // the camera aim ray so the muzzle points where traceShot() actually aims.
  tpConvergeDist += (tpConvergeTarget - tpConvergeDist) * Math.min(1, _tpvFrameDt * 6);
  player.camera.getWorldDirection(_tpvCamDir);
  _tpvConverge.copy(player.camera.position).addScaledVector(_tpvCamDir, tpConvergeDist);
  if (tpRifle && tpRifle.visible) {
    localWeaponMount.update(
      localCheyanne.root,
      {
        clavicleR: localCheyanne.bones.clavicleR,
        upperarmR: localCheyanne.bones.upperarmR,
        handR: tpHandR,
      },
      tpRifle,
      {
        weaponId: weapon.def.id,
        yawRad: player.yaw,
        pitchRad: player.pitch,
        recoil: waOutput.recoilOffset,
        sway: waOutput.sway,
        delta: _tpvFrameDt,
        weight: waOutput.supportHandIKWeight,
        converge: { point: _tpvConverge, weight: waOutput.supportHandIKWeight },
      },
    );
  }
  // 2) Dual-hand IK: right hand -> pistol grip, left hand -> reach-clamped forend
  if (waOutput.weaponId && waOutput.supportHandIKWeight > 0.001 && tpRifle && tpRifle.visible) {
    applyWeaponDualHandIK(
      supportHandIK,
      {
        upperarmR: localCheyanne.bones.upperarmR,
        lowerarmR: localCheyanne.bones.lowerarmR,
        handR: tpHandR,
        upperarmL: localCheyanne.bones.upperarmL,
        lowerarmL: localCheyanne.bones.lowerarmL,
        handL: localCheyanne.bones.handL,
      },
      tpRifle,
      weapon.def.id,
      waOutput.supportHandIKWeight,
    );
  }
};
let tpReticleShown = false;
let localWasAirborne = false;
let localPrevAirVelY = 0;
const TPV_DIST = 118;
const TPV_RIGHT = 18;
const TPV_UP = 10;

onCheyanneReady(() => {
  if (localCheyanne) return;
  const inst = instantiateCheyanne();
  if (!inst) return;
  inst.root.visible = false;
  scene.add(inst.root);
  localCheyanne = inst;
  if (inst.animator) {
    localAnimDevPanel = new AnimationDevPanel(inst.animator);
    localAnimDevPanel.toggle(thirdPerson);
  }
  if (!testBot) {
    const bot = instantiateCheyanne();
    if (bot) {
      bot.root.position.copy(TEST_BOT_POS);
      bot.root.rotation.y = Math.PI; // face +Z toward player spawn (0, 64, 0)
      bot.root.visible = currentBay === 'main';
      scene.add(bot.root);
      testBot = bot;
    }
  }
});

// Visual bullet tracers, cover/target impact markers & ejected brass shell casings
interface TracerEffect { line: THREE.Line; poolIndex: number; expiresAt: number }
interface ImpactEffect { mesh: THREE.Mesh; poolIndex: number; expiresAt: number }
interface DustPuffEffect { mesh: THREE.Mesh; poolIndex: number; vel: THREE.Vector3; bornAt: number; lifeMs: number; startScale: number; grow: number }
interface SparkStreakEffect { line: THREE.Line; vel: THREE.Vector3; bornAt: number; lifeMs: number }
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
const dustPuffs: DustPuffEffect[] = [];
const sparkStreaks: SparkStreakEffect[] = [];
const shells: ShellEffect[] = [];
const impactGeo = new THREE.SphereGeometry(2.2, 6, 6);
const dustGeo = new THREE.SphereGeometry(3.2, 6, 6);
const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffd27a });
const coverDecalMat = new THREE.MeshBasicMaterial({ color: 0x1a1d1f });
const bloodMat = new THREE.MeshBasicMaterial({ color: 0xd9433a });
const tracerPool = new FixedObjectPool<THREE.Line>(POOL_SIZES.tracers, () => {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  const mat = new THREE.LineBasicMaterial({ color: 0xffe4a8, transparent: true, opacity: 0.72 });
  const line = new THREE.Line(geo, mat);
  line.visible = false;
  line.frustumCulled = false;
  scene.add(line);
  return line;
});
const decalPool = new FixedObjectPool<THREE.Mesh>(POOL_SIZES.decals, () => {
  const mesh = new THREE.Mesh(impactGeo, coverDecalMat);
  mesh.visible = false;
  scene.add(mesh);
  return mesh;
});
const dustPool = new FixedObjectPool<THREE.Mesh>(POOL_SIZES.dust, () => {
  const mat = new THREE.MeshBasicMaterial({ color: 0xcfc9bc, transparent: true, opacity: 0.42, depthWrite: false });
  const mesh = new THREE.Mesh(dustGeo, mat);
  mesh.visible = false;
  scene.add(mesh);
  return mesh;
});
let shellPeak = 0;
let muzzlePeak = 0;
const profilerHud = import.meta.env.DEV ? new ProfilerHUD(false) : null;
let latestAnimStepMs = 0;
if (profilerHud) {
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyP' || e.repeat) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    profilerHud.toggle();
  });
}
const SHELL_SPECS: Record<WeaponId, { radius: number; length: number; color: number; speedRight: number; speedUp: number; backSpeed: number }> = {
  awp: { radius: 0.62, length: 3.8, color: 0xd6ab3c, speedRight: 95, speedUp: 115, backSpeed: 28 },
  ak47: { radius: 0.45, length: 2.8, color: 0xd4a942, speedRight: 135, speedUp: 125, backSpeed: 35 },
  m4a1: { radius: 0.36, length: 2.4, color: 0xcfae52, speedRight: 128, speedUp: 120, backSpeed: 30 },
  m4a4: { radius: 0.36, length: 2.4, color: 0xd4b24f, speedRight: 132, speedUp: 126, backSpeed: 32 },
  deagle: { radius: 0.6, length: 1.9, color: 0xe2be55, speedRight: 118, speedUp: 145, backSpeed: 40 },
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
  const slot = tracerPool.acquire();
  if (!slot) return;
  const line = slot.item;
  const posAttr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
  posAttr.setXYZ(0, start.x, start.y, start.z);
  posAttr.setXYZ(1, end.x, end.y, end.z);
  posAttr.needsUpdate = true;
  (line.material as THREE.LineBasicMaterial).opacity = 0.72;
  line.visible = true;
  tracers.push({ line, poolIndex: slot.index, expiresAt: nowMs() + 90 });
};

const spawnImpact = (point: THREE.Vector3, kind: 'hit' | 'cover'): void => {
  const now = nowMs();
  const slot = decalPool.acquire();
  if (slot) {
    const mesh = slot.item;
    mesh.material = kind === 'hit' ? bloodMat : coverDecalMat;
    mesh.scale.setScalar(1);
    mesh.position.copy(point);
    mesh.visible = true;
    impacts.push({ mesh, poolIndex: slot.index, expiresAt: now + (kind === 'hit' ? 350 : 9000) });
  }
  if (kind === 'cover') {
    const sparkSlot = decalPool.acquire();
    if (sparkSlot) {
      const spark = sparkSlot.item;
      spark.material = sparkMat;
      spark.scale.setScalar(1.3);
      spark.position.copy(point);
      spark.visible = true;
      impacts.push({ mesh: spark, poolIndex: sparkSlot.index, expiresAt: now + 110 });
    }

    // Brief pooled dust puffs on cover/concrete/shield hits
    for (let i = 0; i < 3; i++) {
      const dustSlot = dustPool.acquire();
      if (!dustSlot) break;
      const puff = dustSlot.item;
      (puff.material as THREE.MeshBasicMaterial).opacity = 0.42;
      puff.position.set(
        point.x + (Math.random() - 0.5) * 3,
        point.y + (Math.random() - 0.5) * 3,
        point.z + (Math.random() - 0.5) * 3,
      );
      puff.visible = true;
      dustPuffs.push({
        mesh: puff,
        poolIndex: dustSlot.index,
        vel: new THREE.Vector3((Math.random() - 0.5) * 28, 12 + Math.random() * 24, (Math.random() - 0.5) * 28),
        bornAt: now,
        lifeMs: 320 + Math.random() * 180,
        startScale: 0.55 + Math.random() * 0.35,
        grow: 1.9 + Math.random() * 0.9,
      });
    }

    // Tiny metallic spark streaks bursting outward
    for (let i = 0; i < 5; i++) {
      const dir = new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.4, (Math.random() - 0.5) * 2).normalize();
      const segGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), dir.clone().multiplyScalar(6 + Math.random() * 5)]);
      const segMat = new THREE.LineBasicMaterial({ color: i % 2 === 0 ? 0xffe49e : 0xffaa44, transparent: true, opacity: 0.95 });
      const streak = new THREE.Line(segGeo, segMat);
      streak.position.copy(point);
      scene.add(streak);
      sparkStreaks.push({
        line: streak,
        vel: dir.multiplyScalar(140 + Math.random() * 140),
        bornAt: now,
        lifeMs: 110 + Math.random() * 75,
      });
    }
  }
  while (impacts.length > 85) {
    const old = impacts.shift()!;
    scene.remove(old.mesh);
  }
  while (dustPuffs.length > 48) {
    const old = dustPuffs.shift()!;
    scene.remove(old.mesh);
    (old.mesh.material as THREE.Material).dispose();
  }
  while (sparkStreaks.length > 48) {
    const old = sparkStreaks.shift()!;
    scene.remove(old.line);
    old.line.geometry.dispose();
    (old.line.material as THREE.Material).dispose();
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
  onToggleView: () => toggleThirdPerson(),
  onPvpHost: (name) => pvp.hostRoom(name),
  onPvpJoin: (code, name) => pvp.joinRoom(code, name),
  onPvpLeave: () => pvp.leave(),
  onSuicide: () => {
    fireHeld = false;
    if (pvp.connected) {
      if (!pvp.localAlive) return;
      pvp.notifyLocalDeath(true);
      ui.toast('你已重生，等待本回合結束…');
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
    const listenerPos = player.camera.getWorldPosition(new THREE.Vector3());
    const dist = listenerPos.distanceTo(new THREE.Vector3(msg.ox, msg.oy, msg.oz));
    const vol = Math.max(0.08, Math.min(1, 1 - dist / 2800));
    const lp = Math.max(480, 7200 - dist * 2.2);
    audio.shot(msg.weapon, vol, lp);
  },
  onLocalHit: (msg) => {
    if (!pvp.localAlive) return;
    pvp.localHp = Math.max(0, pvp.localHp - msg.damage);
    if (pvp.localHp <= 0 || msg.killed) {
      fireHeld = false;
      pvp.notifyLocalDeath();
      ui.pushKillFeed(msg.fromName, 'PvP', 'You', msg.part === 'head');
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
    ui.showRoundBanner(`${winLabel}勝出！`, `比分 ${msg.scores.blue} : ${msg.scores.gold} · 即將開始第 ${msg.round} 回合`, msg.winner);
    ui.toast(`${winLabel}勝出！比分 ${msg.scores.blue} : ${msg.scores.gold} · 即將開始第 ${msg.round} 回合`);
  },
  onRoundStart: (msg, mySlot) => {
    const sp = getTeamSpawn(mySlot.team, mySlot.slot);
    currentBay = 'pvp';
    ui.setBay('pvp');
    fireHeld = false;
    player.teleport(sp.x, sp.y, sp.z, sp.yaw);
    ui.showRoundBanner(`ROUND ${msg.round}`, `${mySlot.team === 'blue' ? '藍隊 · 南側' : '金隊 · 北側'} · HP 100`, mySlot.team);
    ui.toast(`第 ${msg.round} 回合開始！${mySlot.team === 'blue' ? '藍隊' : '金隊'} · HP 100`);
  },
  onPeerLeft: (name) => ui.toast(`${name} 已離開房間`),
});
pvp.setGroundColliders(coverMeshes);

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

let gunInspectStart = 0;
const GUN_INSPECT_DURATIONS: Partial<Record<WeaponId, number>> = {
  awp: 3400,
  ak47: 2800,
  m4a1: 2700,
  m4a4: 2600,
  deagle: 2600,
};
let vmStrafeTilt = 0;
let vmWasGrounded = true;
/** WP 4.2: legacy hip-fire authored offsets, consumed by applyViewmodelWeaponPose(). */
const vmLegacyAdd: ViewmodelAdditivePose = { pos: [0, 0, 0], rot: [0, 0, 0] };


const switchWeapon = (id: WeaponId): void => {
  if (weapon.def.id === id) return;
  player.camera.remove(gunModel.group);
  weapon = weapons[id];
  weapon.draw(); // CS2-style deploy timer & unscope on switch
  fireHeld = false;
  gunInspectStart = 0;
  audio.cancelInspect();
  player.resetRecoil();
  player.maxSpeed = weapon.currentMaxSpeed;
  gunModel = buildGunModel(id);
  player.camera.add(gunModel.group);
  const nextAnimId = toWeaponAnimId(id);
  const sameClass = weaponAnimator.weaponId === nextAnimId;
  weaponAnimator.equip(nextAnimId, { fast: sameClass });
  ui.setWeapon(id);
  audio.weaponSwitch();
};

const toggleThirdPerson = (): void => {
  thirdPerson = !thirdPerson;
  ui.setThirdPerson(thirdPerson);
  if (!thirdPerson && localCheyanne) localCheyanne.root.visible = false;
  localAnimDevPanel?.toggle(thirdPerson);
  ui.toast(thirdPerson ? '已切換：第三人稱視角 (TPV)' : '已切換：第一人稱視角 (FPV)');
};

window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyV' || e.repeat) return;
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (active && !ui.isPanelOpen) toggleThirdPerson();
});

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


const triggerReload = (): boolean => {
  if (weapon.reload()) {
    waReloadPressed = true;
    gunInspectStart = 0;
    audio.cancelInspect();
    audio.reload(weapon.def.id);
    return true;
  }
  return false;
};

const fire = (): void => {
  if (!weapon.canFire) {
    if (weapon.ammo === 0 && weapon.phase === 'EMPTY') {
      audio.dryFire();
    }
    return;
  }
  if (pvp.connected && !pvp.localAlive) return;
  const scopedShot = weapon.visualScoped;
  gunInspectStart = 0;
  audio.cancelInspect();
  player.syncCamera(1);
  spawner.setTime(simulationTime, settings);
  const origin = player.camera.getWorldPosition(new THREE.Vector3());
  const aimQuat = player.prepareShotRecoil(weapon.def.recoil, weapon.def.bolt);
  weapon.fire();
  waFirePressed = true;
  stats.shots++;
  boltSoundPlayed = false;
  muzzleFlashUntil = nowMs() + 55;
  fovBump += weapon.def.id === 'awp' ? 1.8 : 0.35;
  camRoll += (Math.random() > 0.5 ? 1 : -1) * (weapon.def.id === 'awp' ? 0.0078 : weapon.def.id === 'deagle' ? 0.0056 : 0.0014);
  crosshairBloom = Math.min(12, crosshairBloom + (weapon.def.id === 'awp' ? 6.5 : weapon.def.id === 'deagle' ? 4.5 : 2.2));
  audio.shot(weapon.def.id);
  if (weapon.def.magazine >= 5 && weapon.ammo > 0 && weapon.ammo <= Math.ceil(weapon.def.magazine * 0.25)) {
    audio.lowAmmo();
  }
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

  // WP 4.2: retarget the TP muzzle convergence distance to the shot's hit distance
  // (read-only use of result.point; traceShot() itself is untouched).
  if (thirdPerson) {
    tpConvergeTarget = Math.max(350, Math.min(6000, result.point.distanceTo(origin)));
  }

  // Compute visual tracer origin without altering traceShot() ballistics/trajectory:
  // - TPV: start from the actual 3D TP rifle muzzle tip in world space
  // - FPV: keep the existing camera-relative barrel offset
  if (!scopedShot) {
    if (thirdPerson && localCheyanne?.rifle && localCheyanne.rifle.visible) {
      const [mx, my, mz] = TP_MUZZLE_OFFSETS[weapon.def.id];
      localCheyanne.rifle.updateMatrixWorld(true);
      _tpvMuzzlePos.set(mx, my, mz);
      localCheyanne.rifle.localToWorld(_tpvMuzzlePos);
      spawnTracer(_tpvMuzzlePos, result.point);
    } else {
      const barrelOffset = new THREE.Vector3(11, -9, -28).applyQuaternion(player.camera.quaternion).add(origin);
      spawnTracer(barrelOffset, result.point);
    }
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
            stats.streak++;
            stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
            stats.score += part === 'head' ? 150 : 100;
            ui.pushKillFeed('You', weapon.def.label, avatar.name, part === 'head');
            if (stats.streak >= 2) audio.multiKill(stats.streak);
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
      ui.pushKillFeed('You', weapon.def.label, 'Bot', headshot);
      if (stats.streak >= 2) audio.multiKill(stats.streak);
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
      if (weapon.toggleScope()) {
        gunInspectStart = 0;
        audio.cancelInspect();
        audio.scope();
      }
      break;
    case 'reload':
      triggerReload();
      break;
    case 'fireDown':
      fireHeld = true;
      waFirePressed = true;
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
    case 'chargeDown':
    case 'chargeUp':
      break;
    case 'inspect':
      if (weapon.phase === 'READY' && !weapon.visualScoped) {
        gunInspectStart = nowMs();
        audio.inspect(weapon.def.id);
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
  if (weapon.phase === 'BOLT' && weapon.progress > 0.55 && !boltSoundPlayed) {
    audio.bolt(weapon.def.id);
    spawnShell(weapon.def.id);
    boltSoundPlayed = true;
  }
  if (weapon.phase !== 'BOLT') boltSoundPlayed = false;
  if (settings.infiniteAmmo && weapon.ammo === 0 && weapon.phase === 'EMPTY') {
    triggerReload();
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
      t.line.visible = false;
      tracerPool.release(t.poolIndex);
      tracers.splice(i, 1);
    } else {
      const mat = t.line.material as THREE.LineBasicMaterial;
      mat.opacity = Math.max(0, (t.expiresAt - now) / 90) * 0.72;
    }
  }
  for (let i = impacts.length - 1; i >= 0; i--) {
    if (now >= impacts[i].expiresAt) {
      impacts[i].mesh.visible = false;
      decalPool.release(impacts[i].poolIndex);
      impacts.splice(i, 1);
    }
  }
  for (let i = dustPuffs.length - 1; i >= 0; i--) {
    const d = dustPuffs[i];
    const age = (now - d.bornAt) / d.lifeMs;
    if (age >= 1) {
      d.mesh.visible = false;
      dustPool.release(d.poolIndex);
      dustPuffs.splice(i, 1);
      continue;
    }
    d.mesh.position.addScaledVector(d.vel, dt);
    d.vel.multiplyScalar(Math.max(0, 1 - dt * 2.8));
    d.mesh.scale.setScalar(d.startScale + age * d.grow);
    (d.mesh.material as THREE.MeshBasicMaterial).opacity = 0.42 * (1 - age);
  }
  for (let i = sparkStreaks.length - 1; i >= 0; i--) {
    const sp = sparkStreaks[i];
    const age = (now - sp.bornAt) / sp.lifeMs;
    if (age >= 1) {
      scene.remove(sp.line);
      sp.line.geometry.dispose();
      (sp.line.material as THREE.Material).dispose();
      sparkStreaks.splice(i, 1);
      continue;
    }
    sp.vel.y -= CS2.gravity * 0.45 * dt;
    sp.line.position.addScaledVector(sp.vel, dt);
    (sp.line.material as THREE.LineBasicMaterial).opacity = 0.95 * (1 - age);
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
        audio.shellClink(currentBay === 'pvp' && s.mesh.position.y >= 136, Math.min(1.1, Math.abs(s.vel.y) / 160));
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
  const inHitstop = now < hitstopUntil;
  player.syncCamera(alpha);
  if (!inHitstop) {
    player.camera.getWorldPosition(_camWorldPos);
    player.camera.getWorldDirection(_camWorldDir);
    spawner.setTime(simulationTime + alpha * tickDuration, settings, true, _camWorldPos, _camWorldDir);
  }
  const decay = Math.min(1, frameDt * 14);
  camRoll += (0 - camRoll) * decay;
  if (Math.abs(camRoll) < 0.0001) camRoll = 0;
  crosshairBloom += (0 - crosshairBloom) * Math.min(1, frameDt * 16);
  if (crosshairBloom < 0.05) crosshairBloom = 0;
  slashNudgeX += (0 - slashNudgeX) * decay;
  slashNudgeY += (0 - slashNudgeY) * decay;
  if (Math.abs(slashNudgeX) < 0.01) slashNudgeX = 0;
  if (Math.abs(slashNudgeY) < 0.01) slashNudgeY = 0;
  const camMoveFrac = player.grounded ? Math.min(1, player.horizontalSpeed / 220) : 0;
  const footfallDip = Math.abs(Math.sin(bobPhase)) * -0.45 * camMoveFrac;
  player.camera.position.x += slashNudgeX;
  player.camera.position.y += footfallDip + slashNudgeY;
  player.camera.rotation.z = camRoll;

  // Instant scope snap matching CS2 (no framerate-dependent lerp) + subtle unscoped FOV micro-bump
  fovBump += (0 - fovBump) * Math.min(1, frameDt * 12);
  if (Math.abs(fovBump) < 0.01) fovBump = 0;
  const scoped = weapon.visualScoped;
  const baseFov = horizontalToVertical(CS2.horizontalFov, CS2.baseAspect);
  const scopedFov = horizontalToVertical(weapon.zoomFov, CS2.baseAspect);
  const targetFov = scoped ? scopedFov : baseFov + fovBump;
  if (Math.abs(player.camera.fov - targetFov) > 0.001) {
    player.camera.fov = targetFov;
    player.camera.updateProjectionMatrix();
  }

  gunModel.group.visible = !scoped && !thirdPerson;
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
  // (firing recoil kick is owned by the shared WeaponAnimator recoilOffset)

  const isMetalFloor = currentBay === 'pvp' && player.position.y >= 136;
  if (player.grounded && player.horizontalSpeed > 20) {
    bobPhase += (player.horizontalSpeed / 220) * 9.6 * frameDt;
    const stepIndex = Math.floor(bobPhase / Math.PI);
    if (stepIndex !== lastStepIndex) {
      lastStepIndex = stepIndex;
      if (active && player.horizontalSpeed > 45 && !player.walking) {
        audio.footstep(isMetalFloor, Math.min(1.1, player.horizontalSpeed / 250));
      }
    }
  } else {
    lastStepIndex = Math.floor(bobPhase / Math.PI);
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

  if (weapon.phase === 'RELOAD') {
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

  // WP 4.2: look-lag inertia, breath and landing dip are owned by the shared
  // WeaponAnimator sway (applyViewmodelWeaponPose). Only the strafe lean stays here.
  const rightX = Math.cos(player.yaw);
  const rightZ = -Math.sin(player.yaw);
  const strafeSpeed = player.velocity.x * rightX + player.velocity.z * rightZ;
  const targetStrafeTilt = Math.max(-0.09, Math.min(0.09, -(strafeSpeed / 260) * 0.08));
  vmStrafeTilt += (targetStrafeTilt - vmStrafeTilt) * Math.min(1, frameDt * 10);

  if (player.grounded && !vmWasGrounded) {
    const impactSpeed = Math.max(0, -prevVelY);
    if (active && impactSpeed > 120) {
      audio.land(isMetalFloor, Math.min(1.3, Math.max(0.28, impactSpeed / 420)));
      fovBump -= Math.min(1.8, Math.max(0.5, impactSpeed / 290));
    }
  }
  vmWasGrounded = player.grounded;
  prevVelY = player.velocity.y;

    let inspX = 0;
    let inspY = 0;
    let inspZ = 0;
    let inspRotX = 0;
    let inspRotY = 0;
    let inspRotZ = 0;
    if (gunInspectStart > 0 && weapon.phase === 'READY' && !scoped) {
      const dur = GUN_INSPECT_DURATIONS[weapon.def.id] ?? 2600;
      const ip = (now - gunInspectStart) / dur;
      if (ip >= 1) {
        gunInspectStart = 0;
      } else {
        const clamp = (t: number): number => Math.max(0, Math.min(1, t));
        const s = (t: number): number => {
          const c = clamp(t);
          return c * c * (3 - 2 * c);
        };
        const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
        const magRestX = gunModel.magRestPos?.x ?? 0;
        const magRestY = gunModel.magRestPos?.y ?? -4.8;
        const magRestZ = gunModel.magRestPos?.z ?? -2.4;

        if (weapon.def.id === 'awp') {
          // AWP (3.4s): Heavy scope presentation → bolt press-check (chamber peek) → roll rifle on its side
          if (ip < 0.22) {
            const t = s(ip / 0.22);
            inspX = lerp(0, -6.8, t);
            inspY = lerp(0, 2.2, t);
            inspZ = lerp(0, -2.5, t);
            inspRotX = lerp(0, 0.08, t);
            inspRotY = lerp(0, 0.48, t);
            inspRotZ = lerp(0, 0.20, t);
          } else if (ip < 0.62) {
            // Level out & slowly cycle the bolt open to inspect the .338 chamber
            const bp = (ip - 0.22) / 0.40;
            const settle = s(Math.min(1, bp / 0.18));
            inspX = lerp(-6.8, -5.0, settle);
            inspY = lerp(2.2, 2.8, settle);
            inspZ = lerp(-2.5, 2.0, settle);
            inspRotX = lerp(0.08, -0.04, settle);
            inspRotY = lerp(0.48, 0.18, settle);
            inspRotZ = lerp(0.20, 0.26 + Math.sin(bp * Math.PI) * 0.14, settle);
            reloadBoltP = bp;
            handVisible = bp > 0.08 && bp < 0.92;
            const pull = Math.sin(bp * Math.PI);
            handX = 4.2 + pull * 1.1;
            handY = 2.4 + pull * 1.2;
            handZ = 3.5 + pull * 4.8;
            handRotX = 0.08;
            handRotZ = -0.1;
          } else if (ip < 0.86) {
            // Dramatic side-roll to show the olive chassis, bipod & ejection port
            const t = s((ip - 0.62) / 0.24);
            const hold = ip < 0.78 ? t : 1;
            inspX = lerp(-5.0, -9.2, hold);
            inspY = lerp(2.8, 4.8, hold);
            inspZ = lerp(2.0, 3.8, hold);
            inspRotX = lerp(-0.04, 0.16, hold);
            inspRotY = lerp(0.18, -0.34, hold);
            inspRotZ = lerp(0.26, -1.18, hold);
          } else {
            const t = s((ip - 0.86) / 0.14);
            inspX = lerp(-9.2, 0, t);
            inspY = lerp(4.8, 0, t);
            inspZ = lerp(3.8, 0, t);
            inspRotX = lerp(0.16, 0, t);
            inspRotY = lerp(-0.34, 0, t);
            inspRotZ = lerp(-1.18, 0, t);
          }
        } else if (weapon.def.id === 'deagle') {
          // Deagle (2.6s): Full 360° trigger-finger vertical spin → chrome glint → slide press-check
          if (ip < 0.34) {
            const t = ip / 0.34;
            const spinT = s(t);
            const lift = Math.sin(t * Math.PI);
            inspX = lerp(0, -6.2, s(Math.min(1, t * 1.5)));
            inspY = lerp(0, 5.2, s(Math.min(1, t * 1.5))) + lift * 2.2;
            inspZ = lerp(0, 7.8, s(Math.min(1, t * 1.5)));
            inspRotX = -spinT * Math.PI * 2;
            inspRotY = lerp(0, 0.42, s(t));
            inspRotZ = lift * 0.28;
          } else if (ip < 0.56) {
            // Catch sideways so the brushed-chrome slide fills the frame
            const t = s((ip - 0.34) / 0.22);
            inspX = lerp(-6.2, -5.0, t);
            inspY = lerp(5.2, 4.0, t);
            inspZ = lerp(7.8, 8.8, t);
            inspRotX = lerp(0, 0.12, t);
            inspRotY = lerp(0.42, 1.12, t);
            inspRotZ = lerp(0, 0.18, t);
          } else if (ip < 0.80) {
            // Quick slide press-check with left hand pinching rear serrations
            const sp = (ip - 0.56) / 0.24;
            const check = Math.sin(sp * Math.PI);
            inspX = -5.0;
            inspY = 4.0 - check * 0.6;
            inspZ = 8.8 + check * 0.8;
            inspRotX = 0.12 + check * 0.08;
            inspRotY = lerp(1.12, 0.72, s(sp));
            inspRotZ = 0.18 - check * 0.10;
            reloadSlideOffset = check * 3.0;
            handVisible = sp > 0.08 && sp < 0.92;
            handX = -2.2;
            handY = 3.6;
            handZ = -3.4 + check * 3.0;
            handRotX = 0.1;
            handRotZ = -0.15;
          } else {
            const t = s((ip - 0.80) / 0.20);
            inspX = lerp(-5.0, 0, t);
            inspY = lerp(4.0, 0, t);
            inspZ = lerp(8.8, 0, t);
            inspRotX = lerp(0.12, 0, t);
            inspRotY = lerp(0.72, 0, t);
            inspRotZ = lerp(0.18, 0, t);
          }
        } else if (weapon.def.id === 'ak47') {
          // AK-47 (2.8s): High wood-tilt → quick banana-mag check → reverse whip → side charging-handle peek
          if (ip < 0.18) {
            const t = s(ip / 0.18);
            inspX = lerp(0, -4.5, t);
            inspY = lerp(0, 4.2, t);
            inspZ = lerp(0, 5.8, t);
            inspRotX = lerp(0, 0.42, t);
            inspRotY = lerp(0, 0.24, t);
            inspRotZ = lerp(0, 0.56, t);
          } else if (ip < 0.44) {
            // Pull curved magazine down slightly & rock it back in with a firm tap
            const mp = (ip - 0.18) / 0.26;
            const dip = Math.sin(mp * Math.PI);
            inspX = -4.5;
            inspY = 4.2 + (mp > 0.78 ? Math.sin(((mp - 0.78) / 0.22) * Math.PI) * 1.4 : 0);
            inspZ = 5.8;
            inspRotX = 0.42 + dip * 0.08;
            inspRotY = 0.24;
            inspRotZ = 0.56;
            magDrop = dip * 4.4;
            magTiltX = dip * 0.24;
            handVisible = mp > 0.06 && mp < 0.94;
            handX = magRestX - 1.0;
            handY = magRestY - magDrop - 2.6;
            handZ = magRestZ + 1.6;
            handRotX = 0.2;
            handRotZ = -0.08;
          } else if (ip < 0.66) {
            // Iconic AK reverse whip across to expose right-side charging handle & selector
            const t = s((ip - 0.44) / 0.22);
            inspX = lerp(-4.5, -10.2, t);
            inspY = lerp(4.2, 2.2, t);
            inspZ = lerp(5.8, 3.4, t);
            inspRotX = lerp(0.42, -0.06, t);
            inspRotY = lerp(0.24, -1.04, t);
            inspRotZ = lerp(0.56, -0.68, t);
          } else if (ip < 0.84) {
            // Quick dust-cover chamber peek on the right-side charging handle
            const cp = (ip - 0.66) / 0.18;
            const rack = Math.sin(cp * Math.PI);
            inspX = -10.2;
            inspY = 2.2;
            inspZ = 3.4 + rack * 0.8;
            inspRotX = -0.06 + rack * 0.06;
            inspRotY = -1.04;
            inspRotZ = -0.68 - rack * 0.08;
            reloadChargeOffset = rack * 2.8;
          } else {
            const t = s((ip - 0.84) / 0.16);
            inspX = lerp(-10.2, 0, t);
            inspY = lerp(2.2, 0, t);
            inspZ = lerp(3.4, 0, t);
            inspRotX = lerp(-0.06, 0, t);
            inspRotY = lerp(-1.04, 0, t);
            inspRotZ = lerp(-0.68, 0, t);
          }
        } else if (weapon.def.id === 'm4a1') {
          // M4A1-S (2.7s): Extended suppressor sweep → smooth barrel-axis roll → sleek low showcase
          if (ip < 0.30) {
            const t = s(ip / 0.30);
            inspX = lerp(0, -4.2, t);
            inspY = lerp(0, -1.6, t);
            inspZ = lerp(0, -5.8, t);
            inspRotX = lerp(0, -0.08, t);
            inspRotY = lerp(0, 0.94, t);
            inspRotZ = lerp(0, 0.82, t);
          } else if (ip < 0.62) {
            // Continuous smooth roll along the barrel axis highlighting the suppressor & carry handle
            const t = s((ip - 0.30) / 0.32);
            inspX = lerp(-4.2, -7.4, t);
            inspY = lerp(-1.6, 2.2, t);
            inspZ = lerp(-5.8, 2.2, t);
            inspRotX = lerp(-0.08, -0.22, t);
            inspRotY = lerp(0.94, -0.58, t);
            inspRotZ = lerp(0.82, -0.82, t);
          } else if (ip < 0.84) {
            // Steady low-diagonal hold with left hand lightly supporting beneath suppressor collar
            const hp = (ip - 0.62) / 0.22;
            const pulse = Math.sin(hp * Math.PI);
            inspX = -7.4;
            inspY = 2.2 + pulse * 0.6;
            inspZ = 2.2;
            inspRotX = -0.22;
            inspRotY = -0.58;
            inspRotZ = lerp(-0.82, -0.44, s(hp));
            handVisible = hp > 0.12 && hp < 0.88;
            handX = -1.6;
            handY = -2.2 + pulse * 0.8;
            handZ = -18.5;
            handRotX = 0.12;
            handRotZ = 0.2;
          } else {
            const t = s((ip - 0.84) / 0.16);
            inspX = lerp(-7.4, 0, t);
            inspY = lerp(2.2, 0, t);
            inspZ = lerp(2.2, 0, t);
            inspRotX = lerp(-0.22, 0, t);
            inspRotY = lerp(-0.58, 0, t);
            inspRotZ = lerp(-0.44, 0, t);
          }
        } else {
          // M4A4 (2.6s): Tactical cant → rear T-charging handle press check → steep barrel-up flip
          if (ip < 0.18) {
            const t = s(ip / 0.18);
            inspX = lerp(0, -3.5, t);
            inspY = lerp(0, 3.8, t);
            inspZ = lerp(0, 5.0, t);
            inspRotX = lerp(0, 0.18, t);
            inspRotY = lerp(0, 0.14, t);
            inspRotZ = lerp(0, 0.38, t);
          } else if (ip < 0.48) {
            // Pull rear T-charging handle halfway back to press-check chamber
            const cp = (ip - 0.18) / 0.30;
            const pull = Math.sin(cp * Math.PI);
            inspX = -3.5;
            inspY = 3.8 - pull * 0.4;
            inspZ = 5.0 + pull * 1.6;
            inspRotX = 0.18;
            inspRotY = 0.14;
            inspRotZ = 0.38 - pull * 0.14;
            reloadChargeOffset = pull * 3.8;
            handVisible = cp > 0.08 && cp < 0.92;
            handX = -2.4;
            handY = 4.2;
            handZ = (gunModel.chargingRestZ ?? 8.8) + pull * 3.8;
            handRotX = -0.06;
            handRotZ = 0;
          } else if (ip < 0.78) {
            // Steep vertical barrel-up flip showcasing quad-rail & flash hider
            const t = s((ip - 0.48) / 0.30);
            const settle = ip < 0.66 ? t : 1;
            inspX = lerp(-3.5, -8.2, settle);
            inspY = lerp(3.8, 1.4, settle);
            inspZ = lerp(5.0, 2.8, settle);
            inspRotX = lerp(0.18, 0.88, settle);
            inspRotY = lerp(0.14, -0.44, settle);
            inspRotZ = lerp(0.38, -0.92, settle);
          } else {
            const t = s((ip - 0.78) / 0.22);
            inspX = lerp(-8.2, 0, t);
            inspY = lerp(1.4, 0, t);
            inspZ = lerp(2.8, 0, t);
            inspRotX = lerp(0.88, 0, t);
            inspRotY = lerp(-0.44, 0, t);
            inspRotZ = lerp(-0.92, 0, t);
          }
        }
      }
    }

  // WP 4.2 single-owner FP viewmodel: the group transform is written ONLY by
  // applyViewmodelWeaponPose() (shared WeaponAnimator). The authored hip-fire
  // bob / reload / inspect / bolt-roll / strafe offsets below are handed to it as
  // an additive pose instead of being written and immediately overwritten.
  // Recoil kick is owned by the WeaponAnimator (recoilOffset); it is not added here.
  vmLegacyAdd.pos[0] = bobX + reloadPosX + inspX;
  vmLegacyAdd.pos[1] = -deployDrop - bobY + reloadPosY + inspY;
  vmLegacyAdd.pos[2] = boltGunKickZ + reloadPosZ + inspZ;
  vmLegacyAdd.rot[0] = -deployDrop * 0.032 + reloadRotX + inspRotX;
  vmLegacyAdd.rot[1] = reloadRotY + inspRotY;
  vmLegacyAdd.rot[2] = boltGunRoll + reloadRotZ + inspRotZ + vmStrafeTilt * 0.5;

  if (gunModel.leftHand) {
    if (handVisible) {
      gunModel.leftHand.visible = true;
      gunModel.leftHand.position.set(handX, handY, handZ);
      gunModel.leftHand.rotation.set(handRotX, handRotY, handRotZ);
    } else if (gunModel.leftHandRest) {
      gunModel.leftHand.visible = true;
      gunModel.leftHand.position.set(...gunModel.leftHandRest.pos);
      gunModel.leftHand.rotation.set(...gunModel.leftHandRest.rot);
    } else {
      gunModel.leftHand.visible = false;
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

  if (!inHitstop) {
    updateEffects(now, frameDt);
    pvp.setLodOrigin(player.position.x, player.position.y, player.position.z);
    pvp.update(frameDt, now);
  }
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
  ui.setCrosshairBloom(crosshairBloom);

  fpsFrames++;
  const fpsElapsed = now - fpsLastSample;
  if (fpsElapsed >= 500) {
    currentFps = Math.round((fpsFrames * 1000) / fpsElapsed);
    fpsFrames = 0;
    fpsLastSample = now;
  }

  const windLevel = active && currentBay === 'pvp' ? Math.max(0, Math.min(1, (player.position.y - 120) / 480)) : 0;
  audio.updateWind(windLevel);
  if (currentBay === 'pvp') {
    const py = player.position.y;
    const [tier, label]: [string, string] =
      py >= 540 ? ['F4', 'F4 · APEX'] :
      py >= 396 ? ['F3', 'F3 · SKYWALK'] :
      py >= 252 ? ['F2', 'F2 · TOWER'] :
      py >= 120 ? ['F1', 'F1 · SKYBRIDGE'] :
      (py >= 56 && player.position.x >= 9200) ? ['B', 'SITE B'] :
      ['F0', 'F0 · COURTYARD'];
    ui.setElevation(tier, label);
  } else {
    ui.setElevation(null);
  }

  if (pvp.connected) {
    const tc = pvp.getTeamCounts();
    ui.setPvpAlive(tc.blueAlive, tc.blueTotal, tc.goldAlive, tc.goldTotal);
    ui.setSpectating(!pvp.localAlive);
  } else {
    ui.setSpectating(false);
  }

  const phaseProgress =
    weapon.phase === 'RELOAD' ? weapon.reloadProgress :
    weapon.phase === 'DEPLOY' ? weapon.progress :
    weapon.phase === 'BOLT' ? weapon.progress : 0;

  // Shared WeaponAnimator update (runs BEFORE CharacterAnimator every frame for FP + TP lockstep)
  let waDeltaYaw = player.yaw - waPrevYaw;
  while (waDeltaYaw > Math.PI) waDeltaYaw -= Math.PI * 2;
  while (waDeltaYaw < -Math.PI) waDeltaYaw += Math.PI * 2;
  const waDeltaPitch = player.pitch - waPrevPitch;
  waPrevYaw = player.yaw;
  waPrevPitch = player.pitch;
  const waJustLanded = localWasAirborne && player.grounded;
  const waOutput = weaponAnimator.update(Math.min(frameDt, 1 / 30), {
    requestedWeapon: toWeaponAnimId(weapon.def.id),
    fireInput: fireHeld,
    firePressed: waFirePressed,
    adsOrBlockInput: weapon.visualScoped,
    reloadPressed: waReloadPressed,
    characterState: localCheyanne?.animator?.state,
    planarSpeedMps: Math.hypot(player.velocity.x, player.velocity.z) / METERS_TO_UNITS,
    lookDeltaYaw: waDeltaYaw,
    lookDeltaPitch: waDeltaPitch,
    justLanded: waJustLanded,
    onPlayFullBody: (clipName, fadeSec) => {
      localCheyanne?.animator?.play(clipName, { fadeSec, loop: false, clampWhenFinished: true });
    },
  });
  _tpvWaOutput = waOutput;
  _tpvFrameDt = frameDt;
  waFirePressed = false;
  waReloadPressed = false;

  const waRecoilEv = weaponAnimator.consumeRecoilEvent();
  if (waRecoilEv) {
    fovBump = Math.max(fovBump, waRecoilEv.fovPunchDeg);
  }

  // Keep FP viewmodel synchronized with shared WeaponAnimator output
  if (!thirdPerson && !scoped) {
    applyViewmodelWeaponPose(gunModel, waOutput, vmLegacyAdd);
  }

  // Third-person character animation & wall-safe over-shoulder camera (zero cost & untouched when in FPV)
  if (thirdPerson && !scoped) {
    if (localCheyanne) {
      // Use exact lerped player.eyeHeight so bodyY equals true physical feet with zero crouch-toggle pop
      // WP 5.2: place the TPV body at the SAME interpolated transform the camera renders with
      // (player.renderPosition/renderYaw from syncCamera(alpha)); using the raw 64 Hz tick position
      // made the body judder against the smoothly-interpolated camera at render rate.
      const bodyX = player.renderPosition.x;
      const bodyY = player.renderPosition.y - player.eyeHeight;
      const bodyZ = player.renderPosition.z;
      localCheyanne.root.visible = true;
      localCheyanne.root.position.set(bodyX, bodyY, bodyZ);
      localCheyanne.root.rotation.y = player.renderYaw;

      const instSpeed = Math.hypot(player.velocity.x, player.velocity.z);
      const airborne = !player.grounded;
      const justJumped = !localWasAirborne && airborne;
      const justLanded = localWasAirborne && !airborne;
      const landingSpeedUnits = justLanded ? Math.abs(localPrevAirVelY) : 0;
      if (airborne) {
        localPrevAirVelY = Math.min(localPrevAirVelY, player.velocity.y);
      } else {
        localPrevAirVelY = 0;
      }
      localWasAirborne = airborne;

      if (localCheyanne.animator) {
        weaponAnimator.applyScabbardVisibility(localCheyanne.animator.root);
        const animSnap = localCheyanne.animator.update({
          rawDelta: Math.min(frameDt, 1 / 30),
          velXUnits: player.velocity.x,
          velZUnits: player.velocity.z,
          verticalVelocityUnits: player.velocity.y,
          airborne,
          crouching: player.crouching,
          justJumped,
          justLanded,
          desiredHeadingRad: player.yaw,
          aimPitchRad: player.pitch,
          landingSpeedUnits,
          aiming: waOutput.aiming,
          weaponAdditiveContext: {
            aiming: waOutput.aiming,
            activeClipName: waOutput.activeClipName,
            blendWeights: waOutput.blendWeights,
            clipRestartToken: waOutput.clipRestartToken,
            supportHandIKWeight: waOutput.supportHandIKWeight,
            advanceTime:
              waOutput.advanceTime &&
              localCheyanne.animator.state !== 'HIT_KNOCKDOWN' &&
              localCheyanne.animator.state !== 'GET_UP' &&
              localCheyanne.animator.state !== 'LAND',
          },
          groundColliders: coverMeshes,
          fallbackGroundY: bodyY,
          postPoseHook: tpvWeaponPoseBeforeCloth,
        });
        const hitFlinch = localCheyanne.animator.hitReactions.phase !== 'NONE' ? 1 : 0;
        localCheyanne.updateAnimatorDetails({
          timeMs: now,
          dt: frameDt,
          moveFactor: Math.min(1, instSpeed / 220),
          airborne,
          hitFlinch,
          aimPitch: player.pitch,
          holdingGun: true,
          weaponId: weapon.def.id,
          fireKick: weapon.fireKick,
          weaponPoseExternallyDriven: true,
          phaseOffset: 0,
        });
        // Weapon mount + dual-hand IK already ran inside animator.update (postPoseHook) so the
        // cloth solver collided against the final IK arm pose.
        latestAnimStepMs = animSnap.updateCostMs;
        localAnimDevPanel?.updateOverlay(animSnap);
      }
    }

    // Pull camera smoothly behind & over right shoulder, clamping against cover walls
    _tpvBack.set(0, 0, 1).applyQuaternion(player.camera.quaternion).normalize();
    _tpvRight.set(1, 0, 0).applyQuaternion(player.camera.quaternion).normalize();
    _tpvTarget.copy(player.camera.position)
      .addScaledVector(_tpvBack, TPV_DIST * TPV_QA_ZOOM)
      .addScaledVector(_tpvRight, TPV_RIGHT * TPV_QA_ZOOM);
    _tpvTarget.y += TPV_UP * TPV_QA_ZOOM;
    _tpvDir.subVectors(_tpvTarget, player.camera.position);
    const fullDist = _tpvDir.length();
    if (fullDist > 1) {
      _tpvDir.divideScalar(fullDist);
      _tpvRay.set(player.camera.position, _tpvDir);
      _tpvRay.near = 2;
      _tpvRay.far = fullDist;
      const wallHits = _tpvRay.intersectObjects(coverMeshes, false);
      const safeDist = wallHits.length > 0 ? Math.max(12, wallHits[0].distance - 8) : fullDist;
      player.camera.position.addScaledVector(_tpvDir, safeDist);
    }
    if (TPV_QA_PITCH) player.camera.rotation.x = Math.max(-1.396, Math.min(1.396, player.camera.rotation.x - TPV_QA_PITCH));
    player.camera.updateMatrixWorld(true);

    // WP 4.2: projected reticle. Draws a ring at the screen position of the TP
    // muzzle's forward ray evaluated at the camera aim distance, so the player can
    // read where the weapon is actually pointing while it converges (flick lag,
    // recoil kick) instead of trusting the fixed centre crosshair.
    if (localCheyanne?.rifle && localCheyanne.rifle.visible) {
      const tpRifleVis = localCheyanne.rifle;
      const [rmx, rmy, rmz] = TP_MUZZLE_OFFSETS[weapon.def.id];
      _tpReticleMuzzle.set(rmx, rmy, rmz);
      tpRifleVis.localToWorld(_tpReticleMuzzle);
      tpRifleVis.getWorldQuaternion(_tpReticleQ);
      _tpReticleDir.set(0, 0, -1).applyQuaternion(_tpReticleQ);
      const cosA = _tpReticleDir.dot(_tpvCamDir);
      if (cosA > 0.2) {
        _tpReticleP.copy(_tpReticleMuzzle).addScaledVector(_tpReticleDir, tpConvergeDist / cosA);
        player.camera.matrixWorldInverse.copy(player.camera.matrixWorld).invert();
        _tpReticleP.project(player.camera);
        if (_tpReticleP.z < 1 && Math.abs(_tpReticleP.x) < 1.08 && Math.abs(_tpReticleP.y) < 1.08) {
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          // Ring fades/brightens with muzzle-aim mismatch: dim while converging.
          const mismatch = Math.min(1, (1 - cosA) / 0.12);
          ui.setProjectedReticle(
            (_tpReticleP.x * 0.5 + 0.5) * vw,
            (-_tpReticleP.y * 0.5 + 0.5) * vh,
            true,
            0.35 + 0.55 * (1 - mismatch),
          );
          tpReticleShown = true;
        }
      }
    }
  } else if (localCheyanne && localCheyanne.root.visible) {
    localCheyanne.root.visible = false;
  }
  if (!tpReticleShown) ui.setProjectedReticle(0, 0, false);
  tpReticleShown = false;

  // Stationary test bot update (BLOCKING 5): fires m4a1 straight along +Z every 1s
  if (testBot) {
    const showBot = currentBay === 'main';
    testBot.root.visible = showBot;
    if (showBot && active) {
      const botDt = Math.min(frameDt, 1 / 30);
      testBotFireTimer += botDt;
      let botFirePressed = false;
      if (testBotFireTimer >= TEST_BOT_FIRE_INTERVAL) {
        testBotFireTimer -= TEST_BOT_FIRE_INTERVAL;
        botFirePressed = true;
      }
      const botWaOut = testBotWeaponAnim.update(botDt, {
        requestedWeapon: 'rifle',
        fireInput: false,
        firePressed: botFirePressed,
        adsOrBlockInput: false,
        reloadPressed: false,
        characterState: testBot.animator?.state,
        planarSpeedMps: 0,
        lookDeltaYaw: 0,
        lookDeltaPitch: 0,
        justLanded: false,
      });
      if (testBot.animator) {
        testBot.animator.update({
          rawDelta: botDt,
          velXUnits: 0,
          velZUnits: 0,
          verticalVelocityUnits: 0,
          airborne: false,
          crouching: false,
          justJumped: false,
          justLanded: false,
          desiredHeadingRad: Math.PI,
          aimPitchRad: 0,
          aiming: false,
          weaponAdditiveContext: {
            aiming: false,
            activeClipName: botWaOut.activeClipName,
            blendWeights: botWaOut.blendWeights,
            supportHandIKWeight: botWaOut.supportHandIKWeight,
            advanceTime: botWaOut.advanceTime,
          },
          groundColliders: coverMeshes,
          fallbackGroundY: TEST_BOT_POS.y,
        });
        testBot.updateAnimatorDetails({
          timeMs: now,
          dt: botDt,
          moveFactor: 0,
          airborne: false,
          hitFlinch: testBot.animator.hitReactions.phase !== 'NONE' ? 1 : 0,
          aimPitch: 0,
          holdingGun: true,
          weaponId: 'm4a1',
          fireKick: botFirePressed ? 1 : 0,
          phaseOffset: 0.5,
        });
        const botHandR = testBot.bones.handR;
        const botRifle = testBot.rifle;
        _botConverge.set(TEST_BOT_POS.x, TEST_BOT_POS.y + 52, TEST_BOT_POS.z + 400);
        if (botHandR && botRifle && botRifle.visible) {
          botWeaponMount.update(
            testBot.root,
            {
              clavicleR: testBot.bones.clavicleR,
              upperarmR: testBot.bones.upperarmR,
              handR: botHandR,
            },
            botRifle,
            {
              weaponId: 'm4a1',
              yawRad: Math.PI,
              pitchRad: 0,
              recoil: botWaOut.recoilOffset,
              sway: botWaOut.sway,
              delta: botDt,
              weight: botWaOut.supportHandIKWeight,
              converge: { point: _botConverge, weight: botWaOut.supportHandIKWeight },
            },
          );
          if (botWaOut.supportHandIKWeight > 0.001) {
            applyWeaponDualHandIK(
              supportHandIK,
              {
                upperarmR: testBot.bones.upperarmR,
                lowerarmR: testBot.bones.lowerarmR,
                handR: botHandR,
                upperarmL: testBot.bones.upperarmL,
                lowerarmL: testBot.bones.lowerarmL,
                handL: testBot.bones.handL,
              },
              botRifle,
              'm4a1',
              botWaOut.supportHandIKWeight,
            );
          }
        }
      }
      if (botFirePressed) {
        _botMuzzlePos.set(TEST_BOT_POS.x, TEST_BOT_POS.y + 52, TEST_BOT_POS.z + 18);
        _botEndPos.set(TEST_BOT_POS.x, TEST_BOT_POS.y + 52, TEST_BOT_POS.z + 1800);
        spawnTracer(_botMuzzlePos, _botEndPos);
        audio.shot('m4a1');
        // Check hit against player (straight +Z line, no aiming logic)
        const pz = player.position.z;
        const px = player.position.x;
        const py = player.position.y;
        const footY = py - player.eyeHeight;
        if (
          pz > _botMuzzlePos.z &&
          pz < _botEndPos.z &&
          Math.abs(px - _botMuzzlePos.x) <= 24 &&
          _botMuzzlePos.y >= footY - 4 &&
          _botMuzzlePos.y <= py + 8
        ) {
          const dmg = 5 + Math.floor(Math.random() * 6); // 5-10 HP
          localPlayerHp = Math.max(0, localPlayerHp - dmg);
          if (localPlayerHp <= 0) {
            localPlayerHp = 100;
            ui.toast(`Test Bot 擊倒！HP 已重置為 100`);
          } else {
            ui.toast(`Test Bot -${dmg} HP（剩餘 ${localPlayerHp}）`);
          }
          // Vector from player -> bot projected into player local space (yaw=0 faces -Z)
          const hitDx = TEST_BOT_POS.x - px;
          const hitDz = TEST_BOT_POS.z - pz;
          const hitLen = Math.hypot(hitDx, hitDz) || 1;
          const nhx = hitDx / hitLen;
          const nhz = hitDz / hitLen;
          const cosY = Math.cos(player.yaw);
          const sinY = Math.sin(player.yaw);
          const localDirZ = nhx * (-sinY) + nhz * (-cosY); // +1 = front, -1 = back
          const localDirX = nhx * cosY + nhz * (-sinY);    // +1 = right, -1 = left
          localCheyanne?.animator?.triggerHit({
            kind: dmg >= 9 ? 'heavy' : 'light',
            localDirX,
            localDirZ,
          });
        }
      }
    }
  }

  // Keep player animator hit reaction ticking in FPV so weapon freeze/unfreeze works without TPV
  if ((!thirdPerson || scoped) && localCheyanne?.animator) {
    localCheyanne.animator.update({
      rawDelta: Math.min(frameDt, 1 / 30),
      velXUnits: player.velocity.x,
      velZUnits: player.velocity.z,
      verticalVelocityUnits: player.velocity.y,
      airborne: !player.grounded,
      crouching: player.crouching,
      justJumped: false,
      justLanded: false,
      desiredHeadingRad: player.yaw,
      aimPitchRad: player.pitch,
      aiming: false,
      fallbackGroundY: player.position.y - player.eyeHeight,
    });
  }

  if (now - lastHudUpdateAt >= 33) {
    lastHudUpdateAt = now;
    ui.update({
    weaponId: weapon.def.id,
    magSize: weapon.def.magazine,
    isMelee: false,
    scoped,
    phaseProgress,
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
    reactionHistory: reactionTimes.slice(-10),
    sessionMs: active ? nowMs() - sessionStart : 0,
    boltProgress: weapon.progress,
    groups: settings.groups,
    modeKills,
    fps: currentFps,
    hp: pvp.connected ? pvp.localHp : localPlayerHp,
  });
  }
  renderer.render(scene, player.camera);
  if (profilerHud) {
    if (shells.length > shellPeak) shellPeak = shells.length;
    const muzzleUsed = now < muzzleFlashUntil ? 1 : 0;
    if (muzzleUsed > muzzlePeak) muzzlePeak = muzzleUsed;
    const frameStats = profilerHud.recordFrame(frameDt * 1000);
    const activeAnimators = (localCheyanne?.animator ? 1 : 0) + (testBot?.animator && testBot.root.visible ? 1 : 0);
    profilerHud.update({
      fps: currentFps,
      avgFrameMs: frameStats.avgFrameMs,
      maxFrameMs: frameStats.maxFrameMs,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      activeAnimators,
      avgStepMs: latestAnimStepMs,
      lod: pvp.getLodStats(player.position.x, player.position.y, player.position.z),
      pools: {
        tracers: tracerPool.getStats(),
        muzzle: { used: muzzleUsed, peak: muzzlePeak, size: POOL_SIZES.muzzle },
        decals: decalPool.getStats(),
        shells: { used: shells.length, peak: shellPeak, size: POOL_SIZES.shells },
        damage: { used: 0, peak: 0, size: POOL_SIZES.damage },
        dust: dustPool.getStats(),
      },
    }, now);
  }
};

const qaLoadTime = performance.now();
if (QA_CAPSHEET > 0) {
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'F8' || e.repeat) return;
    if (qaCap.armed) return;
    if (qaCap.img && qaCap.index >= QA_CAPSHEET) {
      // Second press after a finished sheet clears it and re-arms.
      qaCap.img.remove();
      qaCap.img = null;
      qaCap.sheet = null;
      qaCap.index = 0;
      qaCap.armed = true;
      return;
    }
    qaCap.img?.remove();
    qaCap.img = null;
    qaCap.sheet = null;
    qaCap.index = 0;
    qaCap.armed = true;
  });
}
renderer.setAnimationLoop(() => {
  const locked = input.isLocked;
  if (locked !== wasLocked) {
    wasLocked = locked;
    if (!locked) {
      player.clearKeys();
      fireHeld = false;
      gunInspectStart = 0;
      audio.cancelInspect();
    }
    ui.setLocked(locked);
  }
  const frame = clock.advance(simulateTick);
  render(frame.alpha);
  if (QA_CAPSHEET > 0) {
    if (QA_CAP_AFTER > 0 && !qaCap.armed && !qaCap.img && performance.now() - qaLoadTime > QA_CAP_AFTER && player.horizontalSpeed > 60) {
      qaCap.sheet = null;
      qaCap.index = 0;
      qaCap.armed = true;
    }
    qaCaptureFrame();
  }
});

renderer.domElement.addEventListener('click', () => {
  if (active && !input.isLocked && !ui.isPanelOpen) input.requestLock();
});

window.addEventListener('beforeunload', () => {
  window.removeEventListener('resize', resize);
  input.dispose();
  renderer.dispose();
});
