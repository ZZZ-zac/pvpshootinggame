import * as THREE from 'three';
import {
  ELEVATION_PLATFORMS,
  MID_DOORS,
  PEEK_CORNERS,
  PEEK_HOLD_POS,
  REACTION_ZONE,
  TARGET_HEAD_HEIGHT,
} from '../config';
import type { Collider } from '../player/movement';
import { buildBattleMap } from './battlemap';
import { buildPvpArena } from './pvpmap';

export interface ArenaResult {
  colliders: Collider[];
  coverMeshes: THREE.Object3D[];
}

const concrete = new THREE.MeshStandardMaterial({ color: 0x8a8f8a, roughness: 0.94, metalness: 0 });
const concreteDark = new THREE.MeshStandardMaterial({ color: 0x454d4a, roughness: 0.95 });
const crate = new THREE.MeshStandardMaterial({ color: 0x856b47, roughness: 0.86 });
const metal = new THREE.MeshStandardMaterial({ color: 0x2f3739, roughness: 0.68, metalness: 0.3 });
const stripe = new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.78 });
const sandstone = new THREE.MeshStandardMaterial({ color: 0xc8b594, roughness: 0.9, metalness: 0 });
const doorWood = new THREE.MeshStandardMaterial({ color: 0x6b4f34, roughness: 0.84, metalness: 0.05 });
const headLineMat = new THREE.MeshBasicMaterial({ color: 0xd95342 });
const trimMat = new THREE.MeshStandardMaterial({ color: 0x1e2427, roughness: 0.6, metalness: 0.35 });
const deckMat = new THREE.MeshStandardMaterial({ color: 0x6d746e, roughness: 0.9, metalness: 0.05 });
const stepMat = new THREE.MeshStandardMaterial({ color: 0x5d645f, roughness: 0.92, metalness: 0 });

const addBox = (
  scene: THREE.Scene,
  size: [number, number, number],
  position: [number, number, number],
  material: THREE.Material,
  collider = false,
): { collider: Collider; mesh: THREE.Mesh } | null => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  mesh.receiveShadow = true;
  mesh.castShadow = collider;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  scene.add(mesh);
  if (!collider) return null;
  return {
    mesh,
    collider: {
      minX: position[0] - size[0] / 2,
      maxX: position[0] + size[0] / 2,
      minY: position[1] - size[1] / 2,
      maxY: position[1] + size[1] / 2,
      minZ: position[2] - size[2] / 2,
      maxZ: position[2] + size[2] / 2,
    },
  };
};

const makeLabelTexture = (
  text: string,
  width: number,
  height: number,
  bg: string,
  fg: string,
  fontSize = 32,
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

export const createArena = (scene: THREE.Scene): ArenaResult => {
  scene.background = new THREE.Color(0xa6b3b2);
  scene.fog = new THREE.Fog(0xa6b3b2, 1900, 5600);
  const colliders: Collider[] = [];
  const coverMeshes: THREE.Object3D[] = [];

  const pushSolid = (entry: { collider: Collider; mesh: THREE.Mesh } | null): void => {
    if (!entry) return;
    colliders.push(entry.collider);
    coverMeshes.push(entry.mesh);
  };

  // Expanded ground covering Main Range (extended to Z=-3800), East Peek Wing, and West Doors/Catwalk Wing
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(6400, 6400), concrete);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0, -1600);
  ground.receiveShadow = true;
  ground.matrixAutoUpdate = false;
  ground.updateMatrix();
  scene.add(ground);
  coverMeshes.push(ground);

  const grid = new THREE.GridHelper(6400, 64, 0x676f6a, 0x828b85);
  grid.position.set(0, 0.2, -1600);
  const gridMaterial = grid.material as THREE.Material;
  gridMaterial.transparent = true;
  gridMaterial.opacity = 0.16;
  scene.add(grid);

  const pad = (size: [number, number], position: [number, number], color: number, opacity: number): void => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(...size),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(position[0], 0.35, position[1]);
    scene.add(mesh);
  };

  const floorSign = (
    text: string,
    x: number,
    z: number,
    w: number,
    h: number,
    bg: string,
    fg: string,
    fontSize = 30,
  ): void => {
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        map: makeLabelTexture(text, 512, 96, bg, fg, fontSize),
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      }),
    );
    sign.rotation.x = -Math.PI / 2;
    sign.position.set(x, 0.6, z);
    scene.add(sign);
  };

  // Main Range floor pads & spawn ring
  pad([220, 90], [0, -150], 0xd9a441, 0.16);
  pad([90, 220], [-300, 0], 0x4f8f9d, 0.16);
  pad([90, 220], [300, 0], 0x4f8f9d, 0.16);
  pad([220, 90], [0, 150], 0x7a6fa8, 0.18);

  const spawnRing = new THREE.Mesh(
    new THREE.RingGeometry(108, 112, 64),
    new THREE.MeshBasicMaterial({ color: 0xc94f3d, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }),
  );
  spawnRing.rotation.x = -Math.PI / 2;
  spawnRing.position.y = 0.4;
  scene.add(spawnRing);

  // Reaction zone floor markings
  const zoneWidth = REACTION_ZONE.maxX - REACTION_ZONE.minX;
  const zoneDepth = REACTION_ZONE.maxZ - REACTION_ZONE.minZ;
  const zoneCenterX = (REACTION_ZONE.minX + REACTION_ZONE.maxX) / 2;
  const zoneCenterZ = (REACTION_ZONE.minZ + REACTION_ZONE.maxZ) / 2;
  pad([zoneWidth, zoneDepth], [zoneCenterX, zoneCenterZ], 0xc94f3d, 0.1);
  const zoneBorder = new THREE.MeshBasicMaterial({ color: 0xe06a50, transparent: true, opacity: 0.55 });
  addBox(scene, [zoneWidth, 2, 4], [zoneCenterX, 1, REACTION_ZONE.minZ], zoneBorder);
  addBox(scene, [zoneWidth, 2, 4], [zoneCenterX, 1, REACTION_ZONE.maxZ], zoneBorder);
  addBox(scene, [4, 2, zoneDepth], [REACTION_ZONE.minX, 1, zoneCenterZ], zoneBorder);
  addBox(scene, [4, 2, zoneDepth], [REACTION_ZONE.maxX, 1, zoneCenterZ], zoneBorder);
  floorSign('REACTION · 2s', zoneCenterX, zoneCenterZ, 260, 49, '#2a1512', '#f0a08a', 34);

  // ---- Outer perimeter walls ----
  // South wall spanning all three wings (Z = +600)
  pushSolid(addBox(scene, [4824, 500, 24], [0, 250, 600], concreteDark, true));
  // Main Range far North wall extended to Z = -3800
  pushSolid(addBox(scene, [2424, 500, 24], [0, 250, -3800], concreteDark, true));
  // Main Range upper side walls (beyond wings)
  pushSolid(addBox(scene, [24, 500, 1800], [-1200, 250, -2900], concreteDark, true));
  pushSolid(addBox(scene, [24, 500, 2000], [1200, 250, -2800], concreteDark, true));
  // Short south divider stubs framing open archways
  pushSolid(addBox(scene, [24, 500, 200], [-1200, 250, 500], concreteDark, true));
  pushSolid(addBox(scene, [24, 500, 200], [1200, 250, 500], concreteDark, true));

  // East Wing outer perimeter (X: 1200..2400, Z: -1800..600)
  pushSolid(addBox(scene, [24, 500, 2424], [2400, 250, -600], concreteDark, true));
  pushSolid(addBox(scene, [1224, 500, 24], [1800, 250, -1800], concreteDark, true));

  // West Wing outer perimeter (X: -2400..-1200, Z: -2000..600)
  pushSolid(addBox(scene, [24, 500, 2624], [-2400, 250, -700], concreteDark, true));
  pushSolid(addBox(scene, [1224, 500, 24], [-1800, 250, -2000], concreteDark, true));

  // Overhead archway beams & wing signage
  addBox(scene, [28, 60, 2200], [1200, 290, -700], metal);
  const eastBanner = new THREE.Mesh(
    new THREE.PlaneGeometry(520, 96),
    new THREE.MeshBasicMaterial({ map: makeLabelTexture('PEEK WING · 探頭區  [G]', 640, 118, '#1e2427', '#f1c46b', 38) }),
  );
  eastBanner.position.set(1184, 290, -200);
  eastBanner.rotation.y = -Math.PI / 2;
  scene.add(eastBanner);

  addBox(scene, [28, 60, 2400], [-1200, 290, -800], metal);
  const westBanner = new THREE.Mesh(
    new THREE.PlaneGeometry(580, 96),
    new THREE.MeshBasicMaterial({ map: makeLabelTexture('DOORS & CATWALK · 窄縫／高台區  [G]', 720, 118, '#1e2427', '#7ed4e0', 34) }),
  );
  westBanner.position.set(-1184, 290, -200);
  westBanner.rotation.y = Math.PI / 2;
  scene.add(westBanner);

  // ---- Main Range cover (unchanged positions + long-range back bay cover) ----
  const mainCover: Array<[[number, number, number], [number, number, number], THREE.Material]> = [
    [[180, 100, 90], [-280, 50, -180], crate],
    [[180, 100, 90], [300, 50, -320], crate],
    [[150, 72, 72], [-330, 36, -650], crate],
    [[150, 72, 72], [350, 36, -780], crate],
    [[260, 112, 100], [0, 56, -1060], concreteDark],
    [[160, 64, 64], [-480, 32, -1050], metal],
    [[160, 64, 64], [480, 32, -1050], metal],
    [[200, 120, 120], [-900, 60, -2200], crate],
    [[200, 120, 120], [900, 60, -2200], crate],
    [[160, 100, 100], [-600, 50, -2600], metal],
    [[160, 100, 100], [750, 50, -2600], metal],
    [[300, 140, 120], [0, 70, -2900], concreteDark],
    // Extended north long-AWP cover (kept clear of centerline)
    [[180, 120, 100], [-550, 60, -3400], concreteDark],
    [[180, 120, 100], [550, 60, -3400], concreteDark],
  ];
  for (const [size, position, material] of mainCover) pushSolid(addBox(scene, size, position, material, true));

  // Spawn lane stripes & Main Range archway leading guide strips
  for (let i = 0; i < 14; i++) {
    const x = -1040 + i * 160;
    addBox(scene, [90, 2, 3], [x, 2, 20], stripe);
    addBox(scene, [3, 2, 70], [x, 2, 55], stripe);
  }
  pad([120, 12], [1160, 120], 0xd9a441, 0.35);
  pad([120, 12], [-1160, 120], 0x4fb3c2, 0.35);

  // Distance markers (floor decals where side walls are open; wall signs along solid north wall)
  for (const z of [-200, -500, -900, -1400, -2000, -2600, -3000, -3500]) {
    floorSign(`${Math.abs(z)} u`, -1080, z, 150, 36, '#343b39', '#e0e5df', 34);
    if (z <= -2000) {
      const sign = new THREE.Mesh(
        new THREE.PlaneGeometry(140, 35),
        new THREE.MeshBasicMaterial({ map: makeLabelTexture(`${Math.abs(z)} u`, 256, 64, '#343b39', '#e0e5df', 28) }),
      );
      sign.position.set(-1184, 100, z);
      sign.rotation.y = Math.PI / 2;
      scene.add(sign);
    }
  }

  // ---- East Wing: Wall-Peek Gallery (single source of truth from PEEK_CORNERS) ----
  pad([220, 120], [PEEK_HOLD_POS.x, PEEK_HOLD_POS.z], 0xe67e4d, 0.24);
  floorSign('PEEK HOLD · 探頭架槍位', PEEK_HOLD_POS.x, PEEK_HOLD_POS.z + 90, 300, 48, '#2b1b14', '#f2b179', 30);

  for (const corner of PEEK_CORNERS) {
    const frontZ = corner.wallZ + corner.wallDepth / 2 + 0.5;
    if (!corner.sharedWall) {
      pushSolid(
        addBox(
          scene,
          [corner.wallWidth, corner.wallHeight, corner.wallDepth],
          [corner.wallCenterX, corner.wallHeight / 2, corner.wallZ],
          sandstone,
          true,
        ),
      );
      // Horizontal head-height crosshair placement reference line (y = 66 u)
      addBox(scene, [corner.wallWidth, 1.8, 0.9], [corner.wallCenterX, TARGET_HEAD_HEIGHT, frontZ], headLineMat);
      // Subtle top cap for crisp CS2 silhouette
      addBox(scene, [corner.wallWidth + 4, 6, corner.wallDepth + 4], [corner.wallCenterX, corner.wallHeight + 3, corner.wallZ], trimMat);
    }
    // Vertical steel trim highlighting exact peek corner edge
    const trimX = corner.edgeX - corner.dir * 2;
    addBox(scene, [4, corner.wallHeight, corner.wallDepth + 2], [trimX, corner.wallHeight / 2, corner.wallZ], trimMat);
  }
  floorSign('CLOSE · 540u', 1800, -180, 220, 38, '#24292c', '#e6d8be', 28);
  floorSign('MID · 940u', 1800, -580, 220, 38, '#24292c', '#e6d8be', 28);
  floorSign('LONG · 1540u', 1800, -1180, 240, 38, '#24292c', '#e6d8be', 28);

  // ---- West Wing: Mid-Doors Gap & Elevation Catwalk ----
  pad([220, 120], [MID_DOORS.centerX, MID_DOORS.holdZ], 0x4fb3c2, 0.24);
  floorSign('MID DOORS · 窄縫架槍位', MID_DOORS.centerX, MID_DOORS.holdZ + 90, 320, 48, '#142529', '#8be0ec', 30);

  const halfGap = MID_DOORS.gapWidth / 2;
  const leftDoorCenterX = MID_DOORS.centerX - halfGap - MID_DOORS.panelWidth / 2;
  const rightDoorCenterX = MID_DOORS.centerX + halfGap + MID_DOORS.panelWidth / 2;
  // Wooden Mid Doors are solid for movement (colliders) but penetrable by bullets (excluded from coverMeshes)
  const leftDoor = addBox(scene, [MID_DOORS.panelWidth, MID_DOORS.wallHeight, MID_DOORS.wallDepth], [leftDoorCenterX, MID_DOORS.wallHeight / 2, MID_DOORS.wallZ], doorWood, true);
  const rightDoor = addBox(scene, [MID_DOORS.panelWidth, MID_DOORS.wallHeight, MID_DOORS.wallDepth], [rightDoorCenterX, MID_DOORS.wallHeight / 2, MID_DOORS.wallZ], doorWood, true);
  if (leftDoor) colliders.push(leftDoor.collider);
  if (rightDoor) colliders.push(rightDoor.collider);
  // Overhead door lintel spanning the 54u gap
  pushSolid(addBox(scene, [MID_DOORS.gapWidth + 8, 40, MID_DOORS.wallDepth + 4], [MID_DOORS.centerX, 180, MID_DOORS.wallZ], trimMat, true));
  // Vertical frame strips defining exact gap edges
  addBox(scene, [4, 160, MID_DOORS.wallDepth + 3], [MID_DOORS.centerX - halfGap - 2, 80, MID_DOORS.wallZ], trimMat);
  addBox(scene, [4, 160, MID_DOORS.wallDepth + 3], [MID_DOORS.centerX + halfGap + 2, 80, MID_DOORS.wallZ], trimMat);
  // Head-height reference line across both door panels
  const doorFrontZ = MID_DOORS.wallZ + MID_DOORS.wallDepth / 2 + 0.5;
  addBox(scene, [MID_DOORS.panelWidth, 1.8, 0.9], [leftDoorCenterX, TARGET_HEAD_HEIGHT, doorFrontZ], headLineMat);
  addBox(scene, [MID_DOORS.panelWidth, 1.8, 0.9], [rightDoorCenterX, TARGET_HEAD_HEIGHT, doorFrontZ], headLineMat);
  floorSign('GAP · 54u', MID_DOORS.centerX, -580, 200, 38, '#142529', '#8be0ec', 28);

  // Elevated Catwalk Decks (shared with ELEVATION_PLATFORMS)
  for (const plat of ELEVATION_PLATFORMS) {
    const w = plat.maxX - plat.minX;
    const d = plat.maxZ - plat.minZ;
    const cx = (plat.minX + plat.maxX) / 2;
    const cz = (plat.minZ + plat.maxZ) / 2;
    pushSolid(addBox(scene, [w, plat.topY, d], [cx, plat.topY / 2, cz], deckMat, true));
    // Crisp top-edge stripe so height changes read immediately
    addBox(scene, [w + 2, 4, 4], [cx, plat.topY - 2, plat.maxZ - 2], stripe);
    addBox(scene, [4, 4, d], [plat.maxX - 2, plat.topY - 2, cz], stripe);
  }

  // Walkable stairs: Ground (0) -> Mid Deck (80): 4 steps of 16u rise flush with Mid Deck at Z = -100
  const stairX = -2234;
  const stairW = 160;
  for (let i = 0; i < 4; i++) {
    const topY = (i + 1) * 16;
    const zMax = 44 - i * 36;
    const zMin = zMax - 36;
    pushSolid(addBox(scene, [stairW, topY, 36], [stairX, topY / 2, (zMin + zMax) / 2], stepMat, true));
  }
  // Walkable stairs: Mid Deck (80) -> Upper Balcony (128): 2 steps of 16u rise
  for (let i = 0; i < 2; i++) {
    const topY = 80 + (i + 1) * 16;
    const zMax = -500 - i * 36;
    const zMin = zMax - 36;
    pushSolid(addBox(scene, [stairW, topY, 36], [stairX, topY / 2, (zMin + zMax) / 2], stepMat, true));
  }
  // Boost step box next to the east-side sniper platform (Y=96)
  pushSolid(addBox(scene, [90, 48, 80], [-1340, 24, -200], crate, true));

  // ---- Large Battle Compound right next to the East Peek Wing ----
  buildBattleMap(scene, colliders, coverMeshes);
  const battleBanner = new THREE.Mesh(
    new THREE.PlaneGeometry(580, 96),
    new THREE.MeshBasicMaterial({ map: makeLabelTexture('BATTLE MAP · 戰術對戰場  →  [G]', 680, 118, '#1e2427', '#f2cf7e', 34) }),
  );
  battleBanner.position.set(2384, 290, 220);
  battleBanner.rotation.y = -Math.PI / 2;
  scene.add(battleBanner);

  // ---- Dedicated Multi-Floor PvP Arena (X: 6600..9000, Z: -2000..400) ----
  buildPvpArena(scene, colliders, coverMeshes);

  // ---- Lighting & recalibrated shadow frustum ----
  const hemisphere = new THREE.HemisphereLight(0xe4eeef, 0x5c635d, 2.3);
  scene.add(hemisphere);

  const sun = new THREE.DirectionalLight(0xfff1d2, 3.3);
  sun.position.set(1200, 1600, 600);
  sun.target.position.set(1800, 0, -1400);
  scene.add(sun.target);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 2.0;
  sun.shadow.radius = 1;
  sun.shadow.camera.left = -5200;
  sun.shadow.camera.right = 5400;
  sun.shadow.camera.top = 3400;
  sun.shadow.camera.bottom = -3400;
  sun.shadow.camera.near = 200;
  sun.shadow.camera.far = 7600;
  scene.add(sun);

  const fill = new THREE.DirectionalLight(0xbfd9ff, 0.75);
  fill.position.set(800, 520, -1600);
  scene.add(fill);

  return { colliders, coverMeshes };
};
