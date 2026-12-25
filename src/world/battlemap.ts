import * as THREE from 'three';
import type { Collider } from '../player/movement';

/**
 * Large 3-lane symmetrical Tactical Battle Compound (3600 x 3600 u)
 * Inspired by Aim Botz sightlines, Killhouse CQB cover, and Freight Yard shipping containers.
 * Placed cleanly east of the East Peek Wing (X: 2600..6200, Z: -3200..400).
 */
export const BATTLE_ORIGIN = { x: 4400, z: -1400 } as const;

export const BATTLE_SPAWN = {
  x: 4400,
  y: 0,
  z: 220,
} as const;

export type BattleTargetArchetype = 'sniper' | 'strafe' | 'peek' | 'jump' | 'runner';

export interface BattleTargetSpot {
  x: number;
  y: number;
  z: number;
  archetype: BattleTargetArchetype;
  /** Movement range in X (units) */
  range: number;
  /** Speed multiplier */
  speed: number;
  /** +1 peeks/moves east, -1 peeks/moves west */
  dir: 1 | -1;
}

// Single source of truth for the 14 varied combat targets inside the Battle Compound
export const BATTLE_TARGETS: readonly BattleTargetSpot[] = [
  // Elevated Tower & Ridge Snipers (static / micro-strafe high ground)
  { x: 4400, y: 80, z: -2860, archetype: 'sniper', range: 0, speed: 0, dir: 1 },
  { x: 3250, y: 80, z: -2880, archetype: 'sniper', range: 60, speed: 45, dir: 1 },
  { x: 5580, y: 96, z: -2720, archetype: 'sniper', range: 0, speed: 0, dir: -1 },
  { x: 5820, y: 96, z: -1480, archetype: 'sniper', range: 50, speed: 50, dir: -1 },

  // Center Container Hub Strafers
  { x: 4400, y: 64, z: -1400, archetype: 'strafe', range: 260, speed: 120, dir: 1 },
  { x: 4400, y: 0, z: -840, archetype: 'strafe', range: 420, speed: 135, dir: -1 },
  { x: 4400, y: 0, z: -2140, archetype: 'strafe', range: 440, speed: 145, dir: 1 },

  // West Killhouse Close-Quarters Peekers
  { x: 3120, y: 0, z: -560, archetype: 'peek', range: 72, speed: 215, dir: 1 },
  { x: 3320, y: 0, z: -1240, archetype: 'peek', range: 72, speed: 225, dir: -1 },
  { x: 3060, y: 0, z: -1920, archetype: 'peek', range: 72, speed: 210, dir: 1 },

  // Mid & Flank Jumpers
  { x: 3920, y: 0, z: -1120, archetype: 'jump', range: 140, speed: 95, dir: 1 },
  { x: 4880, y: 0, z: -1720, archetype: 'jump', range: 140, speed: 105, dir: -1 },

  // East Sniper Avenue Fast Runners
  { x: 5580, y: 0, z: -980, archetype: 'runner', range: 520, speed: 220, dir: 1 },
  { x: 5580, y: 0, z: -2220, archetype: 'runner', range: 540, speed: 235, dir: -1 },
] as const;

const asphalt = new THREE.MeshStandardMaterial({ color: 0x5c6266, roughness: 0.94, metalness: 0.04 });
const wallConcrete = new THREE.MeshStandardMaterial({ color: 0x8e928d, roughness: 0.9, metalness: 0 });
const wallDark = new THREE.MeshStandardMaterial({ color: 0x3b4246, roughness: 0.92, metalness: 0.08 });
const deckMat = new THREE.MeshStandardMaterial({ color: 0x6f7572, roughness: 0.88, metalness: 0.08 });
const stripeYellow = new THREE.MeshStandardMaterial({ color: 0xdfa83c, roughness: 0.78 });
const containerBlue = new THREE.MeshStandardMaterial({ color: 0x315f87, roughness: 0.65, metalness: 0.3 });
const containerRust = new THREE.MeshStandardMaterial({ color: 0x9c4632, roughness: 0.72, metalness: 0.25 });
const containerOlive = new THREE.MeshStandardMaterial({ color: 0x4c5e41, roughness: 0.76, metalness: 0.2 });
const containerTan = new THREE.MeshStandardMaterial({ color: 0xb69766, roughness: 0.8, metalness: 0.12 });
const barrierMat = new THREE.MeshStandardMaterial({ color: 0xa2a5a0, roughness: 0.93, metalness: 0 });
const crateMat = new THREE.MeshStandardMaterial({ color: 0x7e623f, roughness: 0.86, metalness: 0 });

const makeLabelTexture = (
  text: string,
  width: number,
  height: number,
  bg: string,
  fg: string,
  fontSize = 36,
): THREE.CanvasTexture => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = fg;
  ctx.font = `700 ${fontSize}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, height / 2);
  return new THREE.CanvasTexture(canvas);
};

export const buildBattleMap = (
  scene: THREE.Scene,
  colliders: Collider[],
  coverMeshes: THREE.Object3D[],
): void => {
  const ox = BATTLE_ORIGIN.x;
  const oz = BATTLE_ORIGIN.z;

  const pushBox = (
    w: number,
    h: number,
    d: number,
    wx: number,
    baseY: number,
    wz: number,
    material: THREE.Material,
    solid = true,
  ): void => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(wx, baseY + h / 2, wz);
    mesh.receiveShadow = true;
    mesh.castShadow = solid;
    scene.add(mesh);
    if (!solid) return;
    coverMeshes.push(mesh);
    colliders.push({
      minX: wx - w / 2,
      maxX: wx + w / 2,
      minY: baseY,
      maxY: baseY + h,
      minZ: wz - d / 2,
      maxZ: wz + d / 2,
    });
  };

  const floorSign = (
    text: string,
    wx: number,
    wz: number,
    w: number,
    h: number,
    bg: string,
    fg: string,
    fontSize = 36,
    floorY = 0,
  ): void => {
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        map: makeLabelTexture(text, 512, 128, bg, fg, fontSize),
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }),
    );
    sign.rotation.x = -Math.PI / 2;
    sign.position.set(wx, floorY + 0.85, wz);
    scene.add(sign);
  };

  const addStairsZ = (
    wx: number,
    w: number,
    zStart: number,
    zEnd: number,
    yLow: number,
    yHigh: number,
  ): void => {
    const steps = Math.max(1, Math.ceil(Math.abs(yHigh - yLow) / 16));
    const dz = (zEnd - zStart) / steps;
    const dy = (yHigh - yLow) / steps;
    for (let i = 0; i < steps; i++) {
      const cz = zStart + (i + 0.5) * dz;
      pushBox(w, yLow + (i + 1) * dy, Math.abs(dz), wx, 0, cz, deckMat, true);
    }
  };

  const addStairsX = (
    wz: number,
    d: number,
    xStart: number,
    xEnd: number,
    yLow: number,
    yHigh: number,
  ): void => {
    const steps = Math.max(1, Math.ceil(Math.abs(yHigh - yLow) / 16));
    const dx = (xEnd - xStart) / steps;
    const dy = (yHigh - yLow) / steps;
    for (let i = 0; i < steps; i++) {
      const cx = xStart + (i + 0.5) * dx;
      pushBox(Math.abs(dx), yLow + (i + 1) * dy, d, cx, 0, wz, deckMat, true);
    }
  };

  // ---- Large asphalt compound ground (3600 x 3600 u) ----
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(3640, 3640), asphalt);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(ox, 0.25, oz);
  floor.receiveShadow = true;
  scene.add(floor);
  coverMeshes.push(floor);

  const grid = new THREE.GridHelper(3600, 36, 0x7b8388, 0x6b7277);
  grid.position.set(ox, 0.45, oz);
  const gridMat = grid.material as THREE.Material;
  gridMat.transparent = true;
  gridMat.opacity = 0.16;
  scene.add(grid);

  // ---- Perimeter walls (X: 2600..6200, Z: -3200..400) ----
  const WH = 320;
  pushBox(3640, WH, 36, ox, 0, 400, wallDark);
  pushBox(3640, WH, 36, ox, 0, -3200, wallDark);
  pushBox(36, WH, 3640, 2600, 0, oz, wallDark);
  pushBox(36, WH, 3640, 6200, 0, oz, wallDark);

  // ---- South Spawn Terrace (player starts at 4400, 64, 220 facing north) ----
  floorSign('BATTLE COMPOUND · 戰術對戰場', ox, 280, 560, 96, '#1f262a', '#f2cf7e', 34);
  floorSign('← KILLHOUSE (PEEK)', ox - 900, 120, 380, 68, '#26201a', '#f2b179', 32);
  floorSign('CONTAINER HUB ↑', ox, 60, 340, 68, '#1a272d', '#8be0ec', 34);
  floorSign('SNIPER LANE →', ox + 900, 120, 380, 68, '#1f281f', '#a7e08f', 32);

  // Spawn jersey barriers giving immediate peek cover
  pushBox(180, 46, 30, ox - 360, 0, -80, barrierMat);
  pushBox(180, 46, 30, ox + 360, 0, -80, barrierMat);

  // ---- Center Hub: Elevated Control Deck (Y = 64 u) & 4 Shipping Containers ----
  pushBox(680, 64, 420, ox, 0, -1400, deckMat);
  addStairsZ(ox, 200, -1040, -1190, 0, 64); // South stairs up
  addStairsZ(ox, 200, -1760, -1610, 0, 64); // North stairs up
  // Crisp yellow edge trim on central deck
  pushBox(684, 5, 6, ox, 61, -1192, stripeYellow, false);
  pushBox(684, 5, 6, ox, 61, -1608, stripeYellow, false);

  // 4 symmetric shipping containers framing mid hub
  pushBox(110, 112, 260, ox - 560, 0, -1120, containerBlue);
  pushBox(110, 112, 260, ox + 560, 0, -1120, containerRust);
  pushBox(110, 112, 260, ox - 560, 0, -1720, containerOlive);
  pushBox(110, 112, 260, ox + 560, 0, -1720, containerTan);

  // Low tactical cover flanking mid hub
  pushBox(140, 48, 32, ox - 240, 0, -640, barrierMat);
  pushBox(140, 48, 32, ox + 240, 0, -640, barrierMat);
  pushBox(140, 48, 32, ox - 240, 0, -2340, barrierMat);
  pushBox(140, 48, 32, ox + 240, 0, -2340, barrierMat);
  floorSign('CENTER HUB', ox, -1400, 320, 64, '#1b2226', '#f2cf7e', 38, 64);

  // ---- West Lane: Close-Quarters Killhouse (X: 2660..3650) ----
  // Tall peek divider walls & crates creating clean angle checks
  pushBox(340, 148, 28, 3000, 0, -560, wallConcrete);
  pushBox(280, 148, 28, 3440, 0, -1240, wallConcrete);
  pushBox(340, 148, 28, 2940, 0, -1920, wallConcrete);
  pushBox(90, 90, 90, 2840, 0, -960, crateMat);
  pushBox(90, 90, 90, 3480, 0, -1680, crateMat);
  pushBox(120, 56, 36, 3220, 0, -2280, barrierMat);
  floorSign('WEST KILLHOUSE', 3160, -240, 360, 64, '#2a1d17', '#f2b179', 34);

  // ---- East Lane: Long Sniper Avenue & Two Sniper Towers (Y = 96 u) ----
  // Staggered low bunkers keeping long sightline open for AWP & rifle duels
  pushBox(200, 52, 34, 5400, 0, -760, barrierMat);
  pushBox(200, 52, 34, 5780, 0, -1180, barrierMat);
  pushBox(200, 52, 34, 5400, 0, -1820, barrierMat);
  pushBox(200, 52, 34, 5780, 0, -2240, barrierMat);

  // Mid-East Sniper Tower (Y = 96 u)
  pushBox(280, 96, 260, 5820, 0, -1480, deckMat);
  addStairsX(-1480, 140, 5500, 5680, 0, 96);
  pushBox(280, 42, 16, 5820, 96, -1358, wallConcrete); // Waist parapet

  // North-East Corner Sniper Tower (Y = 96 u)
  pushBox(360, 96, 300, 5580, 0, -2720, deckMat);
  addStairsZ(5580, 150, -2360, -2570, 0, 96);
  pushBox(360, 42, 16, 5580, 96, -2578, wallConcrete);

  floorSign('EAST SNIPER LANE', 5580, -340, 380, 64, '#1b261d', '#a7e08f', 32);

  // ---- North High Ridge / Command Balcony (Y = 80 u across the backline) ----
  pushBox(2560, 80, 380, 4000, 0, -2880, deckMat);
  addStairsZ(3180, 180, -2490, -2690, 0, 80); // West ridge stairs
  addStairsZ(4820, 180, -2490, -2690, 0, 80); // East ridge stairs
  pushBox(2560, 8, 8, 4000, 76, -2694, stripeYellow, false);
  // Ridge defensive crates
  pushBox(104, 68, 80, 3560, 80, -2760, crateMat);
  pushBox(104, 68, 80, 4400, 80, -2760, containerBlue);
  pushBox(104, 68, 80, 5020, 80, -2760, crateMat);
  floorSign('NORTH COMMAND RIDGE', 4400, -2960, 460, 68, '#261f14', '#f2cf7e', 34, 80);

  // Big target-zone banner on the north perimeter wall
  const northBanner = new THREE.Mesh(
    new THREE.PlaneGeometry(980, 150),
    new THREE.MeshBasicMaterial({ map: makeLabelTexture('BATTLE COMPOUND · 多目標戰術對戰場', 1024, 160, '#1e2427', '#f5dca2', 44) }),
  );
  northBanner.position.set(ox, 200, -3180);
  scene.add(northBanner);
};
