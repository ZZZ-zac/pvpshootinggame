import * as THREE from 'three';
import type { Collider } from '../player/movement';

const floorMat = new THREE.MeshStandardMaterial({ color: 0x6f7572, roughness: 0.93, metalness: 0 });
const upperFloorMat = new THREE.MeshStandardMaterial({ color: 0x5d6464, roughness: 0.88, metalness: 0.08 });
const towerFloorMat = new THREE.MeshStandardMaterial({ color: 0x4b5356, roughness: 0.82, metalness: 0.14 });
const wallMat = new THREE.MeshStandardMaterial({ color: 0xc2b59f, roughness: 0.9, metalness: 0 });
const wallDarkMat = new THREE.MeshStandardMaterial({ color: 0x3b4347, roughness: 0.86, metalness: 0.15 });
const bunkerMat = new THREE.MeshStandardMaterial({ color: 0x525a5d, roughness: 0.9, metalness: 0.06 });
const barrierMat = new THREE.MeshStandardMaterial({ color: 0x8d928e, roughness: 0.92, metalness: 0 });
const crateMat = new THREE.MeshStandardMaterial({ color: 0x8c6c45, roughness: 0.85, metalness: 0 });
const darkCrateMat = new THREE.MeshStandardMaterial({ color: 0x5a4a3a, roughness: 0.88, metalness: 0 });
const steelMat = new THREE.MeshStandardMaterial({ color: 0x262d31, roughness: 0.58, metalness: 0.45 });
const accentGold = new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.72, metalness: 0.1 });
const accentBlue = new THREE.MeshStandardMaterial({ color: 0x4a8db7, roughness: 0.72, metalness: 0.1 });
const stepMat = new THREE.MeshStandardMaterial({ color: 0x545b5e, roughness: 0.9, metalness: 0.05 });

const makeBannerTexture = (text: string, bg: string, fg: string): THREE.CanvasTexture => {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 112;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = fg;
  ctx.font = '700 38px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  return new THREE.CanvasTexture(canvas);
};

/**
 * Dedicated multi-floor PvP arena ("Skyline Citadel") — 3600 x 3600 u (X: 6400..10000, Z: -2600..1000).
 * Zero bot targets spawn here. Features 6 playable vertical elevations:
 * - Floor 0 (y = 0): courtyard, spawn bunkers, East Long Alley, West Lurk Alley, N/S rotates
 * - Site B Deck (y = 72): raised tactical deck in East Long Alley with N/S ramps
 * - Floor 1 (y = 144): West/East balconies + Central Skybridge with open framed windows
 * - Floor 2 (y = 288): West & East sniper towers (dual N/S ramps) + Central High Bridge
 * - Floor 3 (y = 432): N/S Overlook decks + dual High Skywalk Bridges
 * - Floor 4 (y = 576): Central Apex Crow's Nest with 360° sightlines
 */
export const buildPvpArena = (
  scene: THREE.Scene,
  colliders: Collider[],
  coverMeshes: THREE.Object3D[],
): void => {
  const minX = 6600;
  const maxX = 9000;
  const minZ = -2000;
  const maxZ = 400;
  const cx = (minX + maxX) / 2; // 7800
  const cz = (minZ + maxZ) / 2; // -800

  const addBox = (
    size: [number, number, number],
    pos: [number, number, number],
    mat: THREE.Material,
    solid = true,
    castShadow = false,
  ): void => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
    mesh.position.set(...pos);
    mesh.receiveShadow = true;
    mesh.castShadow = castShadow;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    scene.add(mesh);
    if (solid) {
      colliders.push({
        minX: pos[0] - size[0] / 2,
        maxX: pos[0] + size[0] / 2,
        minY: pos[1] - size[1] / 2,
        maxY: pos[1] + size[1] / 2,
        minZ: pos[2] - size[2] / 2,
        maxZ: pos[2] + size[2] / 2,
      });
      coverMeshes.push(mesh);
    }
  };

  /** Wall running along the X axis with real open shooting windows (bullets pass through). */
  const addWindowWallX = (
    x0: number,
    x1: number,
    z: number,
    baseY: number,
    height: number,
    thickness: number,
    windows: Array<{ cx: number; w: number; sill: number; top: number }>,
    mat: THREE.Material,
  ): void => {
    const sorted = [...windows].sort((a, b) => a.cx - b.cx);
    let cursor = x0;
    for (const win of sorted) {
      const wl = win.cx - win.w / 2;
      const wr = win.cx + win.w / 2;
      if (wl > cursor) {
        const segW = wl - cursor;
        addBox([segW, height, thickness], [cursor + segW / 2, baseY + height / 2, z], mat, true, false);
      }
      if (win.sill > 0) {
        addBox([win.w, win.sill, thickness], [win.cx, baseY + win.sill / 2, z], mat, true, false);
        addBox([win.w + 4, 4, thickness + 6], [win.cx, baseY + win.sill, z], steelMat, false, false);
      }
      if (win.top < height) {
        const lintelH = height - win.top;
        addBox([win.w, lintelH, thickness], [win.cx, baseY + win.top + lintelH / 2, z], mat, true, false);
      }
      // Crisp frame trim
      addBox([4, win.top - win.sill, thickness + 4], [wl, baseY + (win.sill + win.top) / 2, z], steelMat, false, false);
      addBox([4, win.top - win.sill, thickness + 4], [wr, baseY + (win.sill + win.top) / 2, z], steelMat, false, false);
      cursor = wr;
    }
    if (cursor < x1) {
      const segW = x1 - cursor;
      addBox([segW, height, thickness], [cursor + segW / 2, baseY + height / 2, z], mat, true, false);
    }
  };

  /** Wall running along the Z axis with real open shooting windows (bullets pass through). */
  const addWindowWallZ = (
    z0: number,
    z1: number,
    x: number,
    baseY: number,
    height: number,
    thickness: number,
    windows: Array<{ cz: number; w: number; sill: number; top: number }>,
    mat: THREE.Material,
  ): void => {
    const sorted = [...windows].sort((a, b) => a.cz - b.cz);
    let cursor = z0;
    for (const win of sorted) {
      const wz0 = win.cz - win.w / 2;
      const wz1 = win.cz + win.w / 2;
      if (wz0 > cursor) {
        const segD = wz0 - cursor;
        addBox([thickness, height, segD], [x, baseY + height / 2, cursor + segD / 2], mat, true, false);
      }
      if (win.sill > 0) {
        addBox([thickness, win.sill, win.w], [x, baseY + win.sill / 2, win.cz], mat, true, false);
        addBox([thickness + 6, 4, win.w + 4], [x, baseY + win.sill, win.cz], steelMat, false, false);
      }
      if (win.top < height) {
        const lintelH = height - win.top;
        addBox([thickness, lintelH, win.w], [x, baseY + win.top + lintelH / 2, win.cz], mat, true, false);
      }
      addBox([thickness + 4, win.top - win.sill, 4], [x, baseY + (win.sill + win.top) / 2, wz0], steelMat, false, false);
      addBox([thickness + 4, win.top - win.sill, 4], [x, baseY + (win.sill + win.top) / 2, wz1], steelMat, false, false);
      cursor = wz1;
    }
    if (cursor < z1) {
      const segD = z1 - cursor;
      addBox([thickness, height, segD], [x, baseY + height / 2, cursor + segD / 2], mat, true, false);
    }
  };

  /** Smooth walkable sloped ramp along Z (replaces stepped stairs). */
  const addRampZ = (
    x: number,
    rampW: number,
    baseY: number,
    topY: number,
    zTop: number,
    dirToBottom: 1 | -1,
    run = 256,
  ): void => {
    const rise = topY - baseY;
    const zBottom = zTop + dirToBottom * run;
    const midZ = (zTop + zBottom) / 2;
    const midY = (baseY + topY) / 2;
    const len = Math.hypot(run, rise);
    const thick = 10;
    const angle = dirToBottom * Math.atan2(rise, run);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(rampW, thick, len), stepMat);
    mesh.position.set(x, midY - (thick / 2) * Math.cos(angle), midZ - (thick / 2) * Math.sin(angle));
    mesh.rotation.x = angle;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    scene.add(mesh);
    coverMeshes.push(mesh);
    colliders.push({
      minX: x - rampW / 2,
      maxX: x + rampW / 2,
      minY: baseY,
      maxY: topY,
      minZ: Math.min(zTop, zBottom),
      maxZ: Math.max(zTop, zBottom),
      slopeZ: { z0: zBottom, y0: baseY, z1: zTop, y1: topY },
    });
  };

  // Expanded floor slab & outer perimeter: 3600 x 3600 u (X: 6400..10000, Z: -2600..1000)
  // Inspired by CS2 competitive map design: East Long Alley + Site B deck, North/South rear rotates, West lurk alley
  const extMinX = 6400;
  const extMaxX = 10000;
  const extMinZ = -2600;
  const extMaxZ = 1000;
  const extCx = (extMinX + extMaxX) / 2; // 8200
  const extCz = (extMinZ + extMaxZ) / 2; // -800
  const extW = extMaxX - extMinX; // 3600
  const extD = extMaxZ - extMinZ; // 3600

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(extW, extD), floorMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(extCx, 0, extCz);
  ground.receiveShadow = true;
  ground.matrixAutoUpdate = false;
  ground.updateMatrix();
  scene.add(ground);
  coverMeshes.push(ground);

  const perimH = 820;
  // Outer perimeter enclosing the expanded 3600 x 3600 arena (raised for Floor 3 & Floor 4)
  addBox([extW + 24, perimH, 24], [extCx, perimH / 2, extMaxZ], wallDarkMat, true, false);
  addBox([extW + 24, perimH, 24], [extCx, perimH / 2, extMinZ], wallDarkMat, true, false);
  addBox([24, perimH, extD + 24], [extMinX, perimH / 2, extCz], wallDarkMat, true, false);
  addBox([24, perimH, extD + 24], [extMaxX, perimH / 2, extCz], wallDarkMat, true, false);

  // Inner courtyard divider walls punched with wide open archways for seamless flanking & rotates
  addWindowWallX(minX, maxX, maxZ, 0, 180, 24, [
    { cx: 6950, w: 220, sill: 0, top: 120 },
    { cx: 7800, w: 280, sill: 0, top: 124 },
    { cx: 8650, w: 220, sill: 0, top: 120 },
  ], wallDarkMat);
  addWindowWallX(minX, maxX, minZ, 0, 180, 24, [
    { cx: 6950, w: 220, sill: 0, top: 120 },
    { cx: 7800, w: 280, sill: 0, top: 124 },
    { cx: 8650, w: 220, sill: 0, top: 120 },
  ], wallDarkMat);
  addWindowWallZ(minZ, maxZ, minX, 0, 180, 24, [
    { cz: -1400, w: 220, sill: 0, top: 120 },
    { cz: -800, w: 260, sill: 0, top: 124 },
    { cz: -200, w: 220, sill: 0, top: 120 },
  ], wallDarkMat);
  addWindowWallZ(minZ, maxZ, maxX, 0, 180, 24, [
    { cz: -1600, w: 240, sill: 0, top: 120 },
    { cz: -800, w: 300, sill: 0, top: 124 },
    { cz: 0, w: 240, sill: 0, top: 120 },
  ], wallDarkMat);

  // ---- East Long Alley & Raised Site B Deck (X: 9000..10000, Z: -2600..1000) ----
  const siteBTop = 72;
  addBox([640, siteBTop, 720], [9520, siteBTop / 2, -800], towerFloorMat, true, false);
  // Smooth ramps onto Site B from North & South Long
  addRampZ(9520, 180, 0, siteBTop, -440, 1, 180);
  addRampZ(9520, 180, 0, siteBTop, -1160, -1, 180);
  // Site B tactical cover: double crate stack & head-glitch barrier
  addBox([96, 68, 96], [9520, siteBTop + 34, -800], darkCrateMat, true, true);
  addBox([64, 52, 64], [9520, siteBTop + 94, -800], crateMat, true, true);
  addBox([180, 44, 26], [9520, siteBTop + 22, -520], barrierMat, true, true);
  addBox([180, 44, 26], [9520, siteBTop + 22, -1080], barrierMat, true, true);
  // Long Alley shipping containers & sniper cover blocks
  addBox([180, 112, 340], [9320, 56, 200], bunkerMat, true, true);
  addBox([180, 112, 340], [9320, 56, -1800], bunkerMat, true, true);
  addBox([140, 44, 28], [9720, 22, 420], barrierMat, true, true);
  addBox([140, 44, 28], [9720, 22, -2020], barrierMat, true, true);
  addBox([92, 68, 92], [9740, 34, -120], crateMat, true, true);
  addBox([92, 68, 92], [9740, 34, -1480], crateMat, true, true);
  // Market archway connector pillar separating inner courtyard & East Long
  addBox([44, 150, 220], [9120, 75, -800], wallMat, true, true);

  // ---- North & South Rear Flanking Rotates (Z: 400..1000 and Z: -2600..-2000) ----
  const rotatePillars: Array<[number, number]> = [
    [7100, 700], [7800, 700], [8500, 700],
    [7100, -2300], [7800, -2300], [8500, -2300],
  ];
  for (const [px, pz] of rotatePillars) {
    addBox([64, 140, 64], [px, 70, pz], steelMat, true, true);
  }
  addBox([180, 44, 26], [7450, 22, 640], barrierMat, true, true);
  addBox([180, 44, 26], [8150, 22, 640], barrierMat, true, true);
  addBox([180, 44, 26], [7450, 22, -2240], barrierMat, true, true);
  addBox([180, 44, 26], [8150, 22, -2240], barrierMat, true, true);
  // Angled corner crates guiding flankers
  addBox([88, 62, 88], [9460, 31, 740], darkCrateMat, true, true);
  addBox([88, 62, 88], [9460, 31, -2340], darkCrateMat, true, true);
  // West Lurk Alley cover (X: 6400..6600)
  addBox([72, 46, 56], [6500, 23, -800], crateMat, true, true);
  addBox([72, 46, 56], [6500, 23, 180], crateMat, true, true);
  addBox([72, 46, 56], [6500, 23, -1780], crateMat, true, true);

  // Subtle floor stripes marking team sides
  addBox([460, 1.5, 6], [cx, 0.8, 220], accentBlue, false, false);
  addBox([460, 1.5, 6], [cx, 0.8, -1820], accentGold, false, false);

  // ---- Floor 0: Spawn Bunkers (doorway + two side windows each) ----
  // South Bunker front wall at Z = 40
  addWindowWallX(7360, 8240, 40, 0, 128, 24, [
    { cx: 7530, w: 120, sill: 44, top: 102 },
    { cx: 7800, w: 170, sill: 0, top: 104 }, // center doorway
    { cx: 8070, w: 120, sill: 44, top: 102 },
  ], bunkerMat);
  // North Bunker front wall at Z = -1640
  addWindowWallX(7360, 8240, -1640, 0, 128, 24, [
    { cx: 7530, w: 120, sill: 44, top: 102 },
    { cx: 7800, w: 170, sill: 0, top: 104 }, // center doorway
    { cx: 8070, w: 120, sill: 44, top: 102 },
  ], bunkerMat);

  // Interior crouch/head-glitch crates inside spawn bunkers
  addBox([84, 46, 52], [7620, 23, 180], crateMat, true, true);
  addBox([84, 46, 52], [7980, 23, 180], crateMat, true, true);
  addBox([84, 46, 52], [7620, 23, -1780], crateMat, true, true);
  addBox([84, 46, 52], [7980, 23, -1780], crateMat, true, true);

  // ---- Floor 0: Courtyard Cover Variety (掩體) ----
  // 4 Structural Steel Pillars supporting the central Skybridge
  for (const px of [7280, 8320]) {
    for (const pz of [-960, -640]) {
      addBox([40, 128, 40], [px, 64, pz], steelMat, true, true);
    }
  }
  // Low jersey / crouch barriers (44 u tall) across mid & side lanes
  const crouchBarriers: Array<[number, number, number, number]> = [
    [7800, -400, 180, 26],
    [7800, -1200, 180, 26],
    [7480, -800, 28, 160],
    [8120, -800, 28, 160],
    [7480, -240, 140, 24],
    [8120, -1360, 140, 24],
  ];
  for (const [bx, bz, bw, bd] of crouchBarriers) {
    addBox([bw, 44, bd], [bx, 22, bz], barrierMat, true, true);
    addBox([bw + 2, 4, bd + 2], [bx, 44, bz], steelMat, false, false);
  }

  // L-shaped tactical concrete barriers (92 u tall)
  const addLBarrier = (x: number, z: number, sx: 1 | -1, sz: 1 | -1): void => {
    addBox([150, 92, 24], [x + sx * 63, 46, z], wallMat, true, true);
    addBox([24, 92, 130], [x, 46, z + sz * 53], wallMat, true, true);
    addBox([154, 4, 28], [x + sx * 63, 94, z], steelMat, false, false);
    addBox([28, 4, 134], [x, 94, z + sz * 53], steelMat, false, false);
  };
  addLBarrier(7420, -460, 1, -1);
  addLBarrier(8180, -460, -1, -1);
  addLBarrier(7420, -1140, 1, 1);
  addLBarrier(8180, -1140, -1, 1);

  // Stacked wooden crates & head-glitch boxes
  const crateStacks: Array<[[number, number, number], [number, number, number], THREE.Material]> = [
    [[72, 72, 72], [7800, 36, -800], darkCrateMat],
    [[54, 52, 54], [7800, 98, -800], crateMat], // double stack center pillar
    [[76, 52, 64], [7610, 26, -540], crateMat],
    [[76, 52, 64], [7990, 26, -1060], crateMat],
    [[88, 88, 68], [7380, 44, -180], darkCrateMat],
    [[88, 88, 68], [8220, 44, -180], darkCrateMat],
    [[88, 88, 68], [7380, 44, -1420], darkCrateMat],
    [[88, 88, 68], [8220, 44, -1420], darkCrateMat],
    // Under-balcony flank crates
    [[84, 52, 64], [7040, 26, -420], crateMat],
    [[84, 52, 64], [7040, 26, -1180], crateMat],
    [[84, 52, 64], [8560, 26, -420], crateMat],
    [[84, 52, 64], [8560, 26, -1180], crateMat],
  ];
  for (const [sz, pos, mat] of crateStacks) addBox(sz, pos, mat, true, true);

  // ---- Floor 1 (y = 144): West/East Balconies + Central Skybridge ----
  const f1Top = 144;
  const f1Thick = 16;
  const f1CenterY = f1Top - f1Thick / 2; // 136

  // West Balcony (X: 6624..7260, Z: -1700..100)
  addBox([636, f1Thick, 1800], [6942, f1CenterY, -800], upperFloorMat, true, false);
  // East Balcony (X: 8340..8976, Z: -1700..100)
  addBox([636, f1Thick, 1800], [8658, f1CenterY, -800], upperFloorMat, true, false);
  // Central Skybridge (X: 7260..8340, Z: -980..-620)
  addBox([1080, f1Thick, 360], [cx, f1CenterY, cz], upperFloorMat, true, false);

  // 4 symmetric smooth ramps: Ground (0) -> Floor 1 (144)
  addRampZ(6830, 140, 0, f1Top, 100, 1, 256); // SW
  addRampZ(6830, 140, 0, f1Top, -1700, -1, 256); // NW
  addRampZ(8770, 140, 0, f1Top, 100, 1, 256); // SE
  addRampZ(8770, 140, 0, f1Top, -1700, -1, 256); // NE

  // Floor 1 windowed walls overlooking courtyard (West & East balconies)
  const balconyWindows = [
    { cz: -1460, w: 180, sill: 42, top: 108 },
    { cz: -1160, w: 180, sill: 42, top: 108 },
    { cz: -440, w: 180, sill: 42, top: 108 },
    { cz: -140, w: 180, sill: 42, top: 108 },
  ];
  addWindowWallZ(-1700, 100, 7248, f1Top, 128, 22, [
    ...balconyWindows,
    { cz: -800, w: 280, sill: 0, top: 112 }, // open archway onto central skybridge
  ], wallMat);
  addWindowWallZ(-1700, 100, 8352, f1Top, 128, 22, [
    ...balconyWindows,
    { cz: -800, w: 280, sill: 0, top: 112 }, // open archway onto central skybridge
  ], wallMat);

  // Skybridge North & South windowed walls overlooking courtyard & spawn bunkers
  const bridgeWindows = [
    { cx: 7480, w: 160, sill: 40, top: 108 },
    { cx: 7800, w: 200, sill: 40, top: 112 },
    { cx: 8120, w: 160, sill: 40, top: 108 },
  ];
  addWindowWallX(7260, 8340, -632, f1Top, 124, 20, bridgeWindows, bunkerMat);
  addWindowWallX(7260, 8340, -968, f1Top, 124, 20, bridgeWindows, bunkerMat);

  // Floor 1 cover: crouch barriers & crate stacks inside balconies & skybridge
  addBox([26, 46, 130], [7040, f1Top + 23, -1300], barrierMat, true, false);
  addBox([26, 46, 130], [7040, f1Top + 23, -300], barrierMat, true, false);
  addBox([26, 46, 130], [8560, f1Top + 23, -1300], barrierMat, true, false);
  addBox([26, 46, 130], [8560, f1Top + 23, -300], barrierMat, true, false);
  addBox([72, 62, 68], [7620, f1Top + 31, -800], crateMat, true, false);
  addBox([72, 62, 68], [7980, f1Top + 31, -800], crateMat, true, false);
  addBox([80, 48, 56], [7120, f1Top + 24, -800], darkCrateMat, true, false);
  addBox([80, 48, 56], [8480, f1Top + 24, -800], darkCrateMat, true, false);

  // ---- Floor 2 (y = 288): West & East Upper Sniper Towers + Central High Bridge ----
  const f2Top = 288;
  const f2Thick = 16;
  const f2CenterY = f2Top - f2Thick / 2;

  // West Tower Deck (X: 6624..7180, Z: -1020..-580)
  addBox([556, f2Thick, 440], [6902, f2CenterY, -800], towerFloorMat, true, false);
  // East Tower Deck (X: 8420..8976, Z: -1020..-580)
  addBox([556, f2Thick, 440], [8698, f2CenterY, -800], towerFloorMat, true, false);
  // Central High Bridge connecting both sniper towers (X: 7180..8420, Z: -890..-710)
  addBox([1240, f2Thick, 180], [cx, f2CenterY, cz], towerFloorMat, true, false);
  // Low tactical crouch parapets along Central High Bridge with center peeking gaps
  addBox([360, 38, 14], [7420, f2Top + 19, -717], steelMat, true, false);
  addBox([360, 38, 14], [8180, f2Top + 19, -717], steelMat, true, false);
  addBox([360, 38, 14], [7420, f2Top + 19, -883], steelMat, true, false);
  addBox([360, 38, 14], [8180, f2Top + 19, -883], steelMat, true, false);
  addBox([56, 48, 56], [cx, f2Top + 24, cz], darkCrateMat, true, false);

  // Dual symmetric smooth ramps from Floor 1 (144) -> Floor 2 (288) on South & North sides
  addRampZ(6730, 128, f1Top, f2Top, -580, 1, 256); // West tower S ramp
  addRampZ(6730, 128, f1Top, f2Top, -1020, -1, 256); // West tower N ramp
  addRampZ(8870, 128, f1Top, f2Top, -580, 1, 256); // East tower S ramp
  addRampZ(8870, 128, f1Top, f2Top, -1020, -1, 256); // East tower N ramp

  // West Tower inner doorway onto Central High Bridge + N/S ramp doorways
  addWindowWallZ(-1020, -580, 7168, f2Top, 118, 20, [
    { cz: -800, w: 200, sill: 0, top: 108 },
  ], wallMat);
  addWindowWallX(6624, 7180, -1010, f2Top, 118, 20, [
    { cx: 6730, w: 150, sill: 0, top: 108 }, // F1->F2 N ramp entry
    { cx: 7040, w: 150, sill: 0, top: 108 }, // F2->F3 N ramp exit
  ], wallMat);
  addWindowWallX(6624, 7180, -590, f2Top, 118, 20, [
    { cx: 6730, w: 150, sill: 0, top: 108 }, // F1->F2 S ramp entry
    { cx: 7040, w: 150, sill: 0, top: 108 }, // F2->F3 S ramp exit
  ], wallMat);

  // East Tower inner doorway onto Central High Bridge + N/S ramp doorways
  addWindowWallZ(-1020, -580, 8432, f2Top, 118, 20, [
    { cz: -800, w: 200, sill: 0, top: 108 },
  ], wallMat);
  addWindowWallX(8420, 8976, -1010, f2Top, 118, 20, [
    { cx: 8560, w: 150, sill: 0, top: 108 }, // F2->F3 N ramp exit
    { cx: 8870, w: 150, sill: 0, top: 108 }, // F1->F2 N ramp entry
  ], wallMat);
  addWindowWallX(8420, 8976, -590, f2Top, 118, 20, [
    { cx: 8560, w: 150, sill: 0, top: 108 }, // F2->F3 S ramp exit
    { cx: 8870, w: 150, sill: 0, top: 108 }, // F1->F2 S ramp entry
  ], wallMat);

  // Interior cover crates inside Floor 2 sniper towers
  addBox([64, 48, 64], [7040, f2Top + 24, -800], crateMat, true, false);
  addBox([64, 48, 64], [8560, f2Top + 24, -800], crateMat, true, false);

  // ---- Floor 3 (y = 432): N/S Overlook Decks & Dual High Skywalk Bridges ----
  const f3Top = 432;
  const f3Thick = 16;
  const f3CenterY = f3Top - f3Thick / 2;

  // 4 symmetric corner Overlook Decks (X: 6624..7220 & 8380..8976)
  addBox([596, f3Thick, 344], [6922, f3CenterY, -1448], upperFloorMat, true, false); // NW
  addBox([596, f3Thick, 344], [8678, f3CenterY, -1448], upperFloorMat, true, false); // NE
  addBox([596, f3Thick, 344], [6922, f3CenterY, -152], upperFloorMat, true, false); // SW
  addBox([596, f3Thick, 344], [8678, f3CenterY, -152], upperFloorMat, true, false); // SE

  // North & South High Skywalk Bridges spanning across the courtyard
  addBox([1160, f3Thick, 160], [cx, f3CenterY, -1450], towerFloorMat, true, false); // North bridge
  addBox([1160, f3Thick, 160], [cx, f3CenterY, -150], towerFloorMat, true, false); // South bridge

  // 4 smooth ramps from Floor 2 (288) -> Floor 3 (432)
  addRampZ(7040, 124, f2Top, f3Top, -1276, 1, 256); // West tower -> NW deck
  addRampZ(8560, 124, f2Top, f3Top, -1276, 1, 256); // East tower -> NE deck
  addRampZ(7040, 124, f2Top, f3Top, -324, -1, 256); // West tower -> SW deck
  addRampZ(8560, 124, f2Top, f3Top, -324, -1, 256); // East tower -> SE deck

  // Floor 3 low crouch barriers & cover crates along bridges and decks
  addBox([260, 40, 16], [7480, f3Top + 20, -1378], barrierMat, true, false);
  addBox([260, 40, 16], [8120, f3Top + 20, -1378], barrierMat, true, false);
  addBox([260, 40, 16], [7480, f3Top + 20, -222], barrierMat, true, false);
  addBox([260, 40, 16], [8120, f3Top + 20, -222], barrierMat, true, false);
  addBox([64, 48, 64], [7040, f3Top + 24, -1450], crateMat, true, false);
  addBox([64, 48, 64], [8560, f3Top + 24, -1450], crateMat, true, false);
  addBox([64, 48, 64], [7040, f3Top + 24, -150], crateMat, true, false);
  addBox([64, 48, 64], [8560, f3Top + 24, -150], crateMat, true, false);
  // Corner structural columns supporting Floor 3 decks
  for (const px of [7180, 8420]) {
    for (const pz of [-1580, -1310, -290, -20]) {
      addBox([28, f3Top - f1Top, 28], [px, f1Top + (f3Top - f1Top) / 2, pz], steelMat, true, false);
    }
  }

  // ---- Floor 4 (y = 576): Central Apex Crow's Nest ----
  const f4Top = 576;
  const f4Thick = 16;
  const f4CenterY = f4Top - f4Thick / 2;

  // Apex Deck centered over the arena (X: 7560..8040, Z: -1114..-486)
  addBox([480, f4Thick, 628], [cx, f4CenterY, cz], towerFloorMat, true, false);

  // Dual smooth ramps from Floor 3 Skywalk Bridges (432) -> Floor 4 Apex (576)
  addRampZ(cx, 150, f3Top, f4Top, -1114, -1, 256); // From North Skywalk (Z: -1370 -> -1114)
  addRampZ(cx, 150, f3Top, f4Top, -486, 1, 256); // From South Skywalk (Z: -230 -> -486)

  // Low perimeter crouch walls with open sniper sightlines around the Crow's Nest
  addBox([16, 42, 180], [7568, f4Top + 21, -960], steelMat, true, false);
  addBox([16, 42, 180], [7568, f4Top + 21, -640], steelMat, true, false);
  addBox([16, 42, 180], [8032, f4Top + 21, -960], steelMat, true, false);
  addBox([16, 42, 180], [8032, f4Top + 21, -640], steelMat, true, false);
  addBox([120, 42, 16], [7620, f4Top + 21, -1106], steelMat, true, false);
  addBox([120, 42, 16], [7980, f4Top + 21, -1106], steelMat, true, false);
  addBox([120, 42, 16], [7620, f4Top + 21, -494], steelMat, true, false);
  addBox([120, 42, 16], [7980, f4Top + 21, -494], steelMat, true, false);
  // Center dual-stack sniper cover inside Apex
  addBox([64, 52, 64], [cx, f4Top + 26, cz], darkCrateMat, true, false);
  // Slender steel support pillars down to the Floor 2 Central High Bridge
  for (const px of [7580, 8020]) {
    for (const pz of [-870, -730]) {
      addBox([22, f4Top - f2Top, 22], [px, f2Top + (f4Top - f2Top) / 2, pz], steelMat, true, false);
    }
  }

  // ---- Extra Ballistic Shields & Tactical Cover (All Layers) ----
  const addShield = (
    x: number,
    z: number,
    baseY: number,
    w: number,
    d: number,
    h = 46,
    mat: THREE.Material = barrierMat,
  ): void => {
    addBox([w, h, d], [x, baseY + h / 2, z], mat, true, false);
    addBox([w + 4, 4, d + 4], [x, baseY + h, z], steelMat, false, false);
  };

  // Floor 0 courtyard, East Long Alley, West Lurk Alley & N/S rear rotates
  const f0Shields: Array<[number, number, number, number, number?]> = [
    // Mid courtyard peek shields
    [7640, -260, 100, 24], [7960, -260, 100, 24],
    [7640, -1340, 100, 24], [7960, -1340, 100, 24],
    // Under-bridge cross-fire shields
    [7800, -600, 120, 22, 44], [7800, -1000, 120, 22, 44],
    // East Long Alley & duel shields
    [9220, -480, 110, 24], [9220, -1120, 110, 24],
    [9780, -320, 110, 24], [9780, -1280, 110, 24],
    [9520, 260, 140, 24], [9520, -1860, 140, 24],
    // West Lurk Alley cross-shields
    [6500, -420, 88, 22], [6500, -1180, 88, 22],
    // N/S Rear Rotate shields
    [7800, 620, 140, 24], [7800, -2220, 140, 24],
    [9020, 680, 120, 24], [9020, -2280, 120, 24],
  ];
  for (const [x, z, w, d, h] of f0Shields) addShield(x, z, 0, w, d, h);

  // Site B Deck (y = 72) flank & diagonal shields
  addShield(9300, -800, siteBTop, 24, 150, 48);
  addShield(9740, -800, siteBTop, 24, 150, 48);
  addShield(9360, -620, siteBTop, 96, 22, 46);
  addShield(9680, -980, siteBTop, 96, 22, 46);

  // Floor 1 (y = 144) West/East balconies & Central Skybridge shields
  const f1Shields: Array<[number, number, number, number]> = [
    [7060, -1040, 110, 24], [7060, -560, 110, 24],
    [8540, -1040, 110, 24], [8540, -560, 110, 24],
    [7060, -1520, 96, 24], [7060, -80, 96, 24],
    [8540, -1520, 96, 24], [8540, -80, 96, 24],
    [7420, -800, 24, 110], [8180, -800, 24, 110],
    [7800, -700, 120, 22], [7800, -900, 120, 22],
  ];
  for (const [x, z, w, d] of f1Shields) addShield(x, z, f1Top, w, d, 46);

  // Floor 2 (y = 288) sniper towers & Central High Bridge shields
  const f2Shields: Array<[number, number, number, number]> = [
    [6880, -910, 92, 22], [6880, -690, 92, 22],
    [8720, -910, 92, 22], [8720, -690, 92, 22],
    [7520, -800, 24, 84], [8080, -800, 24, 84],
  ];
  for (const [x, z, w, d] of f2Shields) addShield(x, z, f2Top, w, d, 46, bunkerMat);

  // Floor 3 (y = 432) corner overlook decks & N/S High Skywalk shields
  const f3Shields: Array<[number, number, number, number]> = [
    [6760, -1450, 96, 24], [6760, -150, 96, 24],
    [8840, -1450, 96, 24], [8840, -150, 96, 24],
    [7480, -1518, 120, 20], [8120, -1518, 120, 20],
    [7480, -82, 120, 20], [8120, -82, 120, 20],
    [7340, -1450, 22, 86], [8260, -1450, 22, 86],
    [7340, -150, 22, 86], [8260, -150, 22, 86],
  ];
  for (const [x, z, w, d] of f3Shields) addShield(x, z, f3Top, w, d, 46);

  // Floor 4 (y = 576) Apex Crow's Nest side & ramp-entry shields
  const f4Shields: Array<[number, number, number, number]> = [
    [7690, -960, 22, 110], [7910, -960, 22, 110],
    [7690, -640, 22, 110], [7910, -640, 22, 110],
    [7800, -980, 96, 20], [7800, -620, 96, 20],
  ];
  for (const [x, z, w, d] of f4Shields) addShield(x, z, f4Top, w, d, 46, bunkerMat);

  // ---- Atmosphere & Vertical Signposting (Non-solid visual polish) ----
  const stripBlueMat = new THREE.MeshBasicMaterial({ color: 0x4ca8ff });
  const stripGoldMat = new THREE.MeshBasicMaterial({ color: 0xf5c45e });
  const stripCyanMat = new THREE.MeshBasicMaterial({ color: 0x5be0f0 });

  const makeFloorTagTexture = (label: string, accent: string): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 96;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'rgba(18, 24, 29, 0.88)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, canvas.width - 6, canvas.height - 6);
    ctx.fillStyle = accent;
    ctx.font = '700 44px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, canvas.width / 2, canvas.height / 2 + 2);
    return new THREE.CanvasTexture(canvas);
  };

  const addFloorTag = (label: string, accent: string, x: number, y: number, z: number, rotY = 0): void => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(78, 30),
      new THREE.MeshBasicMaterial({ map: makeFloorTagTexture(label, accent), side: THREE.DoubleSide }),
    );
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    scene.add(mesh);
  };

  // Team-side illuminated edge strips (Blue South / Gold North)
  addBox([880, 4, 4], [cx, 132, 54], stripBlueMat, false, false);
  addBox([880, 4, 4], [cx, 132, -1654], stripGoldMat, false, false);
  addBox([360, 3, 4], [cx, 2, 380], stripBlueMat, false, false);
  addBox([360, 3, 4], [cx, 2, -1980], stripGoldMat, false, false);
  // Subtle cyan edge trim highlighting the high-altitude bridges & Apex Crow's Nest
  addBox([1240, 3, 4], [cx, f2Top + 2, -711], stripCyanMat, false, false);
  addBox([1240, 3, 4], [cx, f2Top + 2, -889], stripCyanMat, false, false);
  addBox([480, 3, 4], [cx, f4Top + 2, -1112], stripCyanMat, false, false);
  addBox([480, 3, 4], [cx, f4Top + 2, -488], stripCyanMat, false, false);

  // Layer callout plaques across all elevations
  addFloorTag('F0', '#9ab2be', 7800, 114, 54, 0);
  addFloorTag('F0', '#9ab2be', 7800, 114, -1654, Math.PI);
  addFloorTag('SITE B', '#f2c15a', 9520, siteBTop + 76, -800, -Math.PI / 2);
  addFloorTag('F1', '#7ed4e0', 7800, f1Top + 132, -622, 0);
  addFloorTag('F1', '#7ed4e0', 7800, f1Top + 132, -978, Math.PI);
  addFloorTag('F2', '#7ed4e0', 7156, f2Top + 124, -800, Math.PI / 2);
  addFloorTag('F2', '#7ed4e0', 8444, f2Top + 124, -800, -Math.PI / 2);
  addFloorTag('F3', '#8be8ff', 7800, f3Top + 34, -1370, 0);
  addFloorTag('F3', '#8be8ff', 7800, f3Top + 34, -230, Math.PI);
  addFloorTag('F4 · APEX', '#f5ce78', 7800, f4Top + 76, -800, 0);

  // Overhead sign banner marking the arena
  const banner = new THREE.Mesh(
    new THREE.PlaneGeometry(580, 102),
    new THREE.MeshBasicMaterial({ map: makeBannerTexture('PVP ARENA · 多層競技場  [G]', '#1c2226', '#7ed4e0') }),
  );
  banner.position.set(cx, 320, maxZ - 14);
  banner.rotation.y = Math.PI;
  banner.matrixAutoUpdate = false;
  banner.updateMatrix();
  scene.add(banner);
};
