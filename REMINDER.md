# Project Reminder — CS2 AWP Precision Lab

Comprehensive technical reference and maintenance guide for `/Users/drouby/Documents/cs2training`, covering commands, runtime flow, every module's functions/methods/constants, math formulas, arena coordinates, invariants, and manual checks.

---

## 1. Quick Commands & Environment

- **Path**: `~/Documents/cs2training` (macOS)
- **Node (nvm)**: `v24.22.2` at `/Users/drouby/.nvm/versions/node/v24.22.2/bin`
- **Browser**: **Chrome or Edge** normal window (Pointer Lock is blocked in embedded/in-app browsers such as Qoder/Electron).
- **Version control**: No `.git` repository currently initialized.

```bash
# Dev server (http://localhost:5173, strictPort: true)
cd ~/Documents/cs2training && npm run dev

# Typecheck + production build (dist/)
cd ~/Documents/cs2training && npm run build

# Preview production build (http://localhost:4173)
cd ~/Documents/cs2training && npm run preview

# Stop dev server
PID=$(lsof -ti tcp:5173 -sTCP:LISTEN); [ -n "$PID" ] && kill $PID
```

If `npm` is not on your shell `PATH`:

```bash
PATH="/Users/drouby/.nvm/versions/node/v24.22.2/bin:$PATH" npm run build
```

---

## 2. Runtime Execution Flow

```mermaid
flowchart TD
  A["renderer.setAnimationLoop() (src/main.ts)"] --> B["Check input.isLocked transition -> clearKeys / ui.setLocked"]
  B --> C["clock.advance(simulateTick) (64 or 128 Hz)"]
  C --> D["input.drain(tickEnd) -> sorted InputEvent[]"]
  D --> E{"settings.subtick?"}
  E -->|true| F["For each event: advanceTo(event.time) -> handleEvent(event), then advanceTo(tickEnd)"]
  E -->|false| G["advanceTo(tickEnd), then handleEvent() for each event"]
  F --> H["Post-tick: auto-fire, bolt sound, infinite-ammo reload"]
  G --> H
  H --> I["render(frame.alpha): syncCamera, spawner.setTime(..., renderOnly=true), FOV snap, viewmodel bob, updateEffects, ui.update, renderer.render"]
```

**Shot pipeline (`fire()` in [src/main.ts](file:///Users/drouby/Documents/cs2training/src/main.ts#L235-L295))**:
1. Guard `weapon.canFire`, capture `scopedShot = weapon.visualScoped`.
2. Sync camera (`player.syncCamera(1)`) and targets (`spawner.setTime(simulationTime, settings)`).
3. Get eye `origin` and cumulative bullet orientation `aimQuat = player.prepareShotRecoil(...)`.
4. Call `weapon.fire()`, increment `stats.shots`, set muzzle flash timer, play `audio.shot(weapon.def.id)`.
5. Call `traceShot(...)`: compute spread disk, raycast `coverMeshes` first, then `spawner.getHitboxMeshes()`, rejecting any target hit behind cover.
6. Call `player.addRecoil(...)` to advance spray index and apply recoil punch.
7. Spawn unscoped tracer line from barrel offset to impact point.
8. On hit: spawn blood dot, compute `calculateCs2Damage(...)`, call `target.applyDamage(dmgValue, simulationTime)`, update `kills`/`streak`/`modeKills`/`score` (+150 HS kill, +100 body kill, +10 non-lethal), play `audio.hit(killed, headshot)`, update HUD hitmarker & damage feed, record `reactionMs` if returned.
9. On miss: spawn cover decal + spark if `hitCover`, reset `streak = 0`, flash red crosshair (`ui.showMiss()`).

---

## 3. Complete Module & Function Reference

### [src/config.ts](file:///Users/drouby/Documents/cs2training/src/config.ts) — Constants, Types & Damage Math (Single Source of Truth)
- **`CS2`**: Physics & view constants (`tickRate: 64`, `mYaw/mPitch: 0.022`, `gravity: 800`, `jumpVelocity: 301.992889`, `friction: 5.2`, `stopSpeed: 80`, `groundAccelerate: 5.5`, `airAccelerate: 12`, `airWishSpeedCap: 30`, `eyeHeight: 64`, `crouchEyeHeight: 46`, `playerHalfWidth: 16`, `playerHeight: 72`, `crouchHeight: 54`, `stepHeight: 18`, `walkSpeedMultiplier: 0.52`, `crouchSpeedMultiplier: 0.34`, `horizontalFov: 90`, `baseAspect: 4/3`, `scopedHorizontalFov: [40, 15]`, `zoomSensitivityRatio: 1`, `viewRecoilTracking: 0.45`).
- **`HITBOX_MULTIPLIERS`**: `head: 4.0`, `chest: 1.0`, `stomach: 1.25`, `armLeft/armRight: 1.0`, `legLeft/legRight: 0.75`.
- **`calculateCs2Damage(weapon, part, distance, hasArmor): number`** (L78–92):
  - Formula: `distFalloff = rangeModifier ^ (distance / 500)`, `dmg = baseDamage * distFalloff * partMult`, multiplied by `armorPenetration` when `hasArmor && part !== 'legLeft' && part !== 'legRight'`. Returns `Math.max(1, Math.floor(dmg))`.
- **`WEAPONS`** & **`WEAPON_ORDER`** (`['awp', 'ak47', 'm4a1', 'deagle']`):
  - **AWP**: 5/10, cycle `1.455s`, reload `3.67s`, deploy `1.25s`, speed `200` (`100` scoped), `baseDamage: 115`, armor pen `0.975`, HS `4.0`, range `0.99`, unscoped inaccuracy `+4.8°`.
  - **AK-47**: 30/90, cycle `0.1s` (600 RPM), reload `2.43s`, deploy `1.0s`, speed `215`, `baseDamage: 36`, armor pen `0.775`, HS `4.0`, range `0.98`, 30-bullet CS2 cumulative recoil table.
  - **M4A1-S**: 20/60, cycle `0.1s`, reload `3.07s`, deploy `1.13s`, speed `225`, `baseDamage: 38`, armor pen `0.70`, HS `3.48`, range `0.94`, 20-bullet CS2 cumulative recoil table. *(Armored HS at 0u = `92`, unarmored = `132`.)*
  - **DEAGLE**: 7/21, cycle `0.225s`, reload `2.2s`, deploy `1.0s`, speed `230`, `baseDamage: 53`, armor pen `0.932`, HS `3.9`, range `0.85`, 7-bullet heavy recoil table.
- **`TARGET_MODES`**, **`MODE_LABELS`**, **`TargetMode`**, **`PeekStyle`** (`'mixed' | 'wide' | 'jiggle' | 'crouch'`), **`BayId`** (`'main' | 'peek' | 'west'`).
- **Map Geometry Definitions** (shared by `arena.ts` and `behaviors.ts`):
  - `BAYS`: spawn `{ id, label, x, y, z, yaw }` for `main`, `peek`, `west`.
  - `PEEK_HOLD_POS`: `{ x: 1800, z: 220 }`.
  - `PEEK_CORNERS` (6 corners: `close-left`, `close-right`, `mid-left`, `mid-right [sharedWall: true]`, `long-left`, `long-right`).
  - `MID_DOORS`: `{ centerX: -1680, gapWidth: 54, wallZ: -680, wallDepth: 24, wallHeight: 200, panelWidth: 213, targetZ: -780, holdZ: 220 }`.
  - `ELEVATION_PLATFORMS`: 3 boxes (`topY: 80`, `128`, `96`).
  - `REACTION_ZONE`: `{ minX: -180, maxX: 180, minZ: -650, maxZ: -250 }`.
  - `REACTION_VISIBLE_MS = 2000`, `FLICK_VISIBLE_MS = 1500`, `TARGET_HEAD_HEIGHT = 66`.
- **`defaultSettings(): GameSettings`** (L307–328): factory for default sensitivity (`1`), zoom ratio (`1`), `infiniteAmmo: true`, `targetArmor: true`, `subtick: true`, `moveSpeed: 100`, `moveRange: 160`, `peekStyle: 'mixed'`, and all 9 enabled target groups.

---

### [src/core/clock.ts](file:///Users/drouby/Documents/cs2training/src/core/clock.ts) — Fixed-Timestep Clock & Helpers
- `nowMs(): number` — wraps `performance.now()`.
- `clamp(value, min, max)`, `lerp(a, b, t)`, `degreesToRadians(degrees)`.
- **`class FixedClock`**:
  - `constructor(tickRate)` — sets `tickDuration = 1000 / tickRate`.
  - `reset()` — resets `previous` to `nowMs()` and `accumulator = 0`.
  - `setTickRate(tickRate)` — updates tick duration and clears accumulator.
  - `advance(callback: (tickStart, tickEnd) => void)` — clamps frame delta to `250 ms`, runs up to `12` fixed ticks per frame, returns `{ alpha, time, tick }` for render interpolation (`alpha` in `[0, 1]`).

---

### [src/core/input.ts](file:///Users/drouby/Documents/cs2training/src/core/input.ts) — Pointer Lock & Subtick Input Queue
- **`InputEvent`** discriminated union: `'look'`, `'key'`, `'fireDown'`, `'fireUp'`, `'scope'`, `'reload'`, `'panel'`, `'resetStats'`, `'mute'`, `'weapon'`, `'bay'`, `'mode'`.
- **`class InputManager`**:
  - `isLocked` getter.
  - `requestLock()` — focuses canvas and calls `requestPointerLock()`, forwarding rejections to `onError`.
  - `releaseLock()` — calls `document.exitPointerLock()`.
  - `drain(until): InputEvent[]` — partitions events `<= until`, sorts chronologically by `event.time`.
  - `clear()` — empties queue (also called automatically on `pointerlockchange`).
  - `dispose()` — removes all window/canvas/document listeners.
  - Key bindings inside `onKeyDown` (ignores `event.repeat`): `Tab` always pushes `'panel'`; when locked: `Space` (prevents scroll), `KeyR` (`'reload'`), `KeyF` (`'resetStats'`), `KeyM` (`'mute'`), `KeyQ` (`'weapon'`), `KeyG` (`'bay'`), `Digit1–9` (`'mode'` with `index = digit - 1`).
  - `onMouseMove` — uses `getCoalescedEvents()` when available for sub-frame mouse precision; falls back to raw `movementX/Y`.

---

### [src/player/movement.ts](file:///Users/drouby/Documents/cs2training/src/player/movement.ts) — Source-Style Movement & Stairs
- Types: `Collider` (`minX..maxZ`), `MotionState` (`position`, `velocity`, `grounded`, `crouching`, `walking`, `eyeHeight`).
- Helpers:
  - `currentHeight(state)` — returns `54` crouching / `72` standing.
  - `horizontalOverlap(state, box)` / `verticalOverlap(state, box, height)` — AABB overlap checks using `playerHalfWidth = 16`.
  - `canStandUp(state, colliders)` — prevents uncrouching into low ceilings.
  - `wishDirection(keys, yaw)` — normalizes `WASD` input into world-space XZ wish vector (`-sin(yaw), -cos(yaw)` forward).
  - `accelerate(state, direction, wishSpeed, acceleration, dt)` — Quake/Source dot-product acceleration (preserves air-strafe speed gains).
  - `applyFriction(state, dt)` — Source ground friction using `stopSpeed = 80` and `friction = 5.2`.
  - `hasHeadroom(state, feetY, height, colliders)` — checks no ceiling/wall occupies space above a step.
  - `tryStepUp(state, box, startFeet, height, colliders)` — steps smoothly onto obstacles with `0 < box.maxY - startFeet <= CS2.stepHeight (18)`.
  - `moveWithCollisions(state, dx, dy, dz, colliders)` — axis-separated X, Z, Y sweep; guards `dx !== 0` / `dz !== 0` before side-snapping; invokes `tryStepUp` only when `wasGrounded`; resolves floor landings (`p.y <= eyeHeight`) and box tops/ceilings.
- Exported:
  - `stepMovement(state, keys, yaw, dt, colliders, maxSpeed)` — crouch (`CtrlLeft`/`CtrlRight`/`KeyC`), walk (`ShiftLeft`/`ShiftRight`), smooth eye height lerp (`dt * 16`), speed multipliers (`0.34` crouch / `0.52` walk), ground vs. air acceleration (cap `30 u/s`), gravity (`-800`), then `moveWithCollisions`.
  - `jump(state): boolean` — sets `velocity.y = 301.992889` and `grounded = false` when grounded.

---

### [src/player/player.ts](file:///Users/drouby/Documents/cs2training/src/player/player.ts) — Camera, Sensitivity & Recoil
- Recoil tuning constants: `PITCH_LIMIT = π/2 - 0.001`, `SPRAY_HOLD_TIME = 0.13s`, `RECOIL_RESET_DECAY_RATE = 7.5`, `SPRAY_INDEX_DECAY_PER_SEC = 75`.
- **`class Player implements MotionState`**:
  - `setKey(code, down)` / `clearKeys()`.
  - `look(dx, dy, scoped, zoomFov, settings)` — applies `fovScale = scoped ? (zoomFov / 90) * zoomSensitivityRatio : 1`, `mYaw = mPitch = 0.022°/count`.
  - `tryJump()` — wraps `jump(this)` and deletes `'Space'` on jump so holding Space doesn't auto-re-jump.
  - `prepareShotRecoil(recoil, isBolt): THREE.Quaternion` — for non-bolt weapons, loads exact cumulative `(pitch[i], -yaw[i])` for bullet `i = floor(recoilIndex)` (bullet 1 = `(0, 0)`) and returns `getAimQuaternion()`.
  - `addRecoil(scoped, recoil, isBolt)` — for bolt weapons applies random yaw kick & scaled pitch kick (`0.65×` scoped); for auto/semi increments `recoilIndex` and sets next punch offset; resets `timeSinceShot = 0`.
  - `resetRecoil()` — zeros punch, index, and sets `timeSinceShot = 1`.
  - Getters: `punchPitch`, `punchYaw`, `recoilKick`, `horizontalSpeed`.
  - `advance(dt)` — saves `previousPosition`, runs `stepMovement`, and decays punch + `recoilIndex` once `timeSinceShot >= SPRAY_HOLD_TIME`.
  - `syncCamera(alpha = 1)` — lerps camera position between `previousPosition` and `position`, applies `viewRecoilTracking = 0.45` (camera shows 45% of recoil while bullets follow 100%).
  - `getAimQuaternion()` — returns `YXZ` quaternion combining `pitch/yaw` + 100% of `aimPunch`.
  - `teleport(x, y, z, yaw = 0)` — snaps position + `previousPosition`, zeroes velocity/recoil, resets stance/keys, syncs camera.
  - `reset()` — calls `teleport(0, 64, 0, 0)`.

---

### [src/player/weapon.ts](file:///Users/drouby/Documents/cs2training/src/player/weapon.ts) — Weapon State Machine
- `WeaponPhase = 'READY' | 'BOLT' | 'RELOAD' | 'DEPLOY' | 'EMPTY'`.
- **`class Weapon`**:
  - State: `ammo`, `reserve`, `zoomLevel` (`0` = hip, `1` = 40°, `2` = 15°), `cycleRemaining`, `reloadRemaining`, `deployRemaining`, `scopeBeforeCycle`, `infiniteAmmo = true`.
  - `phase` getter — priority: `DEPLOY` → `RELOAD` → `BOLT` (bolt weapons only) → `EMPTY` → `READY`.
  - `visualScoped` getter — hides scope during deploy/reload and between `0.12s..1.12s` of AWP bolt cycle (matches CS2 re-scope timing).
  - `isScoped` getter — used for `currentMaxSpeed` (`100` vs `200` on AWP).
  - `zoomFov`, `scopeAmount`, `canFire`, `progress`, `fireKick`, `deployProgress` getters.
  - `draw()` — clears zoom/reload/cycle and starts `deployRemaining = def.deployTime`.
  - `toggleScope()` — cycles `0 → 1 → 2 → 0` when ready on scoped weapons.
  - `reload()` — starts reload timer and unscopes; checks `infiniteAmmo` or `reserve > 0`.
  - `fire()` — decrements `ammo`, starts `cycleRemaining`, saves `scopeBeforeCycle` on bolt rifles.
  - `update(dt)` — decrements timers; refills `ammo` (from `infiniteAmmo` or `reserve`) when reload ends; restores `zoomLevel = 0` if unscoped before bolt cycle.

---

### [src/player/viewmodel.ts](file:///Users/drouby/Documents/cs2training/src/player/viewmodel.ts) — Procedural Gun Models
- `buildAwp()` (returns `{ group, bolt }` so `render()` animates bolt handle pull), `buildAk47()`, `buildM4a1()`, `buildDeagle()`.
- `buildGunModel(id: WeaponId): GunModel` — builds the selected model positioned at `(20, -19, -32)`, rotated `y = -0.04`.

---

### [src/combat/hitscan.ts](file:///Users/drouby/Documents/cs2training/src/combat/hitscan.ts) — Spread & Raycast
- `ShotResult`: `{ hit, hitCover, target?, part?, point, distance, spreadDegrees }`.
- `randomDisk()` — uniform disk sampling (`r = sqrt(rand)`).
- `isShotAccurate(horizontalSpeed, grounded): boolean` — `true` only when `grounded && horizontalSpeed <= CS2.accurateStopSpeed (5 u/s)`.
- `computeSpreadDegrees(weapon, horizontalSpeed, grounded, crouching, scoped): number`:
  - Base: `crouching ? inaccuracyCrouch : inaccuracyStand`.
  - Airborne: `+ inaccuracyJump`.
  - Moving (`horizontalSpeed > CS2.accurateStopSpeed`): scales against active cap (`scopedMaxSpeed` when scoped AWP, else `maxSpeed`) with `inaccuracyMove * ratio^0.75` (`7.0°–9.5°` at full speed).
  - Unscoped sniper: `+ inaccuracyUnscoped`.
- `traceShot(origin, aimQuat, weapon, spawner, coverMeshes, horizontalSpeed, grounded, crouching, scoped): ShotResult`:
  - Perturbs aim vector using `Math.tan(spreadRad)` across a uniform disk (`randomDisk()`), casts `THREE.Raycaster` (`0.1..6000`).
  - Intersects `coverMeshes` first; any target hit farther than `nearestCover.distance` is blocked and returns `{ hit: false, hitCover: true, ... }`.
  - Otherwise returns first alive target hitbox intersection with `target` and `part`.

---

### [src/world/arena.ts](file:///Users/drouby/Documents/cs2training/src/world/arena.ts) — Map Builder & Lighting
- `ArenaResult`: `{ colliders: Collider[], coverMeshes: THREE.Object3D[] }`.
- Helpers:
  - `addBox(scene, size, position, material, collider)` — creates mesh, adds shadows, returns `{ mesh, collider }` if solid.
  - `makeLabelTexture(text, width, height, bg, fg, fontSize)` — renders canvas text to `CanvasTexture`.
- **`createArena(scene): ArenaResult`** (L77–351):
  - Local builders: `pushSolid()` (registers box in both `colliders` AND `coverMeshes`), `pad()`, `floorSign()`.
  - Ground `6400×6400` at `(0, 0, -1600)` + `GridHelper(6400, 64)` + fog `(1900, 5600)`.
  - Outer perimeter walls, open side archways + overhead metal beams + wing banners.
  - 14 Main Range cover boxes (12 original + 2 long-range north boxes at `Z = -3400`).
  - Floor distance signs `200 u`–`3500 u`; wall distance signs only at `Z <= -2000`.
  - East Wing: iterates `PEEK_CORNERS` to build sandstone walls, `y = 66 u` head-height line, top cap (skipped when `sharedWall`), and vertical steel corner trim at `edgeX - dir * 2`.
  - West Wing: builds `MID_DOORS` wooden panels + lintel + vertical frame trims + head-height lines; builds `ELEVATION_PLATFORMS` with edge stripes; builds lower stairs (`stairA`: 4 steps from `Z = +44 → -100`, `16 u` rise), upper stairs (`stairB`: 2 steps from `Z = -500 → -572`, `16 u` rise), and `48 u` crate boost step next to the `y = 96` sniper box.
  - Lighting: `HemisphereLight`, shadow-casting `DirectionalLight` (`sun.position(-700, 1400, 400)`, `sun.target(0, 0, -1500)`, `2048×2048`, `bias: -0.0005`, bounds `[-2900..2900, -2800..2600]`, `near: 200, far: 5600`), plus cool `fill` light.

---

### [src/targets/model.ts](file:///Users/drouby/Documents/cs2training/src/targets/model.ts) — Target Meshes & Hitboxes
- `TargetHitbox`: `{ mesh, part }`, `TargetModel`: `{ group, hitboxes, helmet }`.
- Geometry caches: `boxGeometry(size)` deduplicates `BoxGeometry`; shared `headGeo (r=6.3)`, `headHitboxGeo (r=6.9)`, `helmetGeo (r=6.9)`, `ringGeometry (torus r=18)`.
- **`createTargetModel(mode): TargetModel`** (L48–123):
  - Picks mode-specific shirt material (`reaction` red, `moving` teal, `jumping` purple, `flick` green, `track` blue, `peek` orange, `gap` cyan, `elevation` gold, `fixed` brown).
  - Visible head scaled `(0.95, 1.08, 1.0)` at `y = 66`; helmet cap at `y = 66.5` scaled `(1.0, 1.06, 1.05)` (top `y ≈ 73.8`).
  - Invisible raycast hitboxes with `mesh.userData.hitbox = part`:
    - `head`: `headHitboxGeo` at `[0, 66.4, 0]`, scaled `[0.98, 1.07, 1.02]` (matches visible head + helmet).
    - `chest` `[28,22,16]`, `stomach` `[24,12,14]`, `armLeft/armRight` `[8,30,10]` at `x = ±18` (outer edge **`±22 u`**), `legLeft/legRight` `[11,32,14]`.
  - Adds ground glow ring for `reaction` and `flick`.

---

### [src/targets/behaviors.ts](file:///Users/drouby/Documents/cs2training/src/targets/behaviors.ts) — Target Trajectories & Peek Parallax
- `RAW_SPOTS` / filtered `SPOTS` (all verified clear of crates from `(0, 64, 0)` and `ELEVATION_PLATFORMS` from `(-1680, 64, 220)`).
- `intersectsReactionZone(x, z)`, `blocksReactionView(x, z)` (returns `false` for `z >= 0` or `z < minZ - 16`), `keepClearOfReactionZone(x, z, fallbackSign)`.
- `hash(value)` — deterministic pseudo-random `[0, 1)` used so sim and render-interpolated frames stay identical.
- `clampX(x)` (`[-1150, 1150]`), `triangleWave(time, speed, range)` (symmetric `±range/2`).
- **`getPeekRayCornerX(cornerIndex): number`** (L121–129): projects the ray from `PEEK_HOLD_POS` through `(corner.edgeX, frontZ)` onto `corner.targetZ` for exact perspective parallax.
- `spotCount(mode): number` — returns `SPOTS[mode].length`.
- **`targetPose(mode, index, time, group, spotIndex?, peekStyle?): TargetPose`** (L133–302) returning `{ x, y, z, visible, exposed }`:
  - `reaction`: random `(x, z)` inside `REACTION_ZONE`, cycle `3000ms`, visible `2000ms`, `exposed = visible`.
  - `flick`: picks from `SPOTS.flick`, cycle `2500ms`, visible `1500ms`, `exposed = visible`.
  - `peek`: cycle `2600ms` (offset `index * 1150`), picks corner `(spotIndex + cycleIndex) % 6`, hides target `8 u` behind `emergeX = rayCornerX - dir * 22` (`hiddenX`), chooses archetype (`wide` / `jiggle` / `crouch` or random when `'mixed'`), scales speed by `clamp(group.speed / 100, 0.55, 1.6)`, sets `exposed = dir * (x - emergeX) > 2`, lowers `y = -18` during `crouch`, keeps `visible: true` so the wall physically occludes it.
  - `gap`: cycle `2400ms` (offset `index * 900`), random left/right direction, crosses `±95 u` behind `MID_DOORS` at `235 * speedScale`, ~25% jump-cross (`CS2.jumpVelocity`/`gravity`), sets `exposed` when within parallax `halfVisibleGap + 20`.
  - `fixed`: static at `baseX, 0, baseZ`.
  - `elevation`: sits on `ELEVATION_HEIGHTS[slot]` (`80 / 128 / 96`), strafes clamped at least `28 u` inside owning platform's X bounds.
  - `track`: elliptical orbit; clamps `radiusX` clear of `REACTION_ZONE` when in its Z band.
  - `moving` / `jumping`: lateral triangle wave kept clear of `REACTION_ZONE`; `jumping` adds periodic jump arc (`jumpPeriod = 1.18s`).
- `globalMovement(settings, mode)` — merges `settings.moveSpeed` and `settings.moveRange` onto group settings.

---

### [src/targets/target.ts](file:///Users/drouby/Documents/cs2training/src/targets/target.ts) — Lifecycle & Reaction Timing
- `REACTION_TRACKED_MODES = Set(['reaction', 'flick', 'peek', 'gap'])`.
- **`class Target`**:
  - `constructor(scene, id, mode, index)` — builds model, links `hitbox.mesh.userData.target = this`, adds to scene.
  - `alive`, `hp` getters, `setArmor(enabled)`.
  - **`setTime(time, settings, renderOnly = false)`** (L49–81):
    - Updates helmet visibility.
    - If `dead`: calls `respawn()` **only when `!renderOnly && elapsed >= respawnDelay`**; otherwise animates falling corpse (`y` drop, `rotation.z` tip, visible while `elapsed < respawnDelay`).
    - Evaluates `targetPose(..., settings.peekStyle)`.
    - For `REACTION_TRACKED_MODES` when `!renderOnly`: sets `visibleSince = time` on `exposed` rising edge (or `justRespawned`), clears when `!exposed`, updates `simulationExposed`.
  - **`applyDamage(rawDamage, time)`** (L83–102): computes `reactionMs = time - visibleSince` if tracked, subtracts HP, and on kill sets `dead = true`, `deathAt = time`, `respawnDelay = 700..1200ms`, clears `visibleSince` and `simulationExposed = false`, disables hitboxes.
  - `respawn()` — restores HP/rotation, picks a different `spotIndex` if `count > 1`, re-enables hitboxes.
  - `dispose(scene)` — removes `this.group` from scene.

---

### [src/targets/spawner.ts](file:///Users/drouby/Documents/cs2training/src/targets/spawner.ts) — Target Pool Manager
- **`class TargetSpawner`**:
  - `sync(settings)` — compares `enabled:count` signature across `TARGET_MODES`; updates armor only if unchanged, otherwise disposes and rebuilds target instances.
  - `setTime(time, settings, renderOnly = false)` — delegates to every target.
  - `getHitboxMeshes(): THREE.Mesh[]` — returns hitbox meshes of all `alive && group.visible` targets.
  - `reset()` — hides all targets.

---

### [src/main.ts](file:///Users/drouby/Documents/cs2training/src/main.ts) — Entry Point & Game Loop
- Top-level Three.js renderer (`antialias`, DPR capped `1.5`, `PCFSoftShadowMap`, `ACESFilmicToneMapping`), scene, arena, player, 4 weapon instances, `InputManager`, `FixedClock`, `TargetSpawner`, `TrainingAudio`, `TrainingUI`, stats & `modeKills`.
- Visual effects: `spawnTracer(start, end)` (`90ms` fade), `spawnImpact(point, 'hit' | 'cover')` (max `60` active decals/sparks), `updateEffects(now)` (muzzle light + cleanup).
- Control handlers: `resetStats()`, `switchBay(id)`, `cycleBay()`, `switchWeapon(id)`, `cycleWeapon()`, `toggleMode(mode)` (shows wing toast hint when enabling `peek`/`gap`/`elevation` outside that wing), `handleEvent(event)` (ignores `Tab` while `!active`).
- Simulation & render: `advanceTo(time)`, `fire()`, `simulateTick(start, end)` (auto-fire, bolt sound, infinite-ammo reload always run after the `subtick` branch), `horizontalToVertical(h43, baseAspect)`, `resize()`, `render(alpha)` (only updates projection matrix when FOV changes; scales `bobPhase` by `frameDt * 9.6`; computes scoped reticle blur).
- Lifecycle listeners: canvas click re-requests lock when `active && !isLocked && !isPanelOpen`; `beforeunload` removes `resize`, disposes `input` and `renderer`.

---

### [src/ui/hud.ts](file:///Users/drouby/Documents/cs2training/src/ui/hud.ts) — HUD & Settings Panel Controller
- Helpers: `element<T>(id)`, `input(id)`, `formatTime(ms)`.
- **`class TrainingUI`**:
  - Constructor binds: boot start button (validates & clamps `start-sens` to `[0.01, 20]` and `start-zoom` to `[0.1, 3]`, defaulting invalid/0 input to `1`), panel open/close, reset stats, mute, weapon select, `peek-style` select, `[data-mode]` quick buttons, `[data-bay]` bay buttons, range sliders (`panel-sens`, `panel-zoom`, `panel-speed`, `panel-range`), per-mode toggles & count sliders across `TARGET_MODES`, `infinite-ammo`, `armor-toggle`, `tick-rate`, `subtick-toggle`.
  - Methods: `isPanelOpen`, `togglePanel()`, `setLocked(locked)`, `showLockError(message)`, `setScope(amount, blurPx)`, `showShot({ damage, killed, part })` (hitmarker + rising damage numbers), `showMiss()`, `update(data)` (ammo/phase/stance/stats/modeKills/dynamic crosshair `--gap`/active quick buttons), `refreshSettings(settings)`, `toggleMute()`, `setMuted(muted)`, `setWeapon(id)`, `setBay(id)`, `toast(message)`, private `setPanel(open)`.

---

### [src/audio/sounds.ts](file:///Users/drouby/Documents/cs2training/src/audio/sounds.ts) — Synthesized Web Audio
- **`class TrainingAudio`**:
  - `setMuted(muted)`, `unlock()` (creates/resumes `AudioContext` on user gesture).
  - `shot(weaponId = 'awp')` — filtered noise burst + low-end sine thump using per-weapon profiles (`awp` deep boom, `ak47` sharp crack, `m4a1` quiet muted thump, `deagle` punch).
  - `tone(frequency, duration, volume, delay = 0)` — triangle oscillator helper.
  - `hit(killed, headshot = false)` — crisp dual-high-tone "dink" (`1760 Hz` + `2480 Hz`) on headshot, plus kill chime (`1320 Hz`).
  - `bolt()`, `scope()`, `reload()`, `weaponSwitch()`.

---

## 4. Controls & Arena Coordinates Summary

| Key | Action |
| --- | --- |
| `W A S D` | Move |
| `Shift` / `Ctrl`/`C` / `Space` | Walk / Crouch / Jump |
| `LMB` / `RMB` / `R` | Fire (hold for auto) / Scope (AWP 40° → 15°) / Reload |
| `Q` / `G` | Cycle weapon / Cycle bay (`main` → `peek` → `west`) |
| `1–9` | Toggle modes (`7` Wall Peek, `8` Mid-Doors Gap, `9` Elevation) |
| `F` / `M` / `Tab` / `Esc` | Reset stats / Mute / Settings panel / Release mouse |

| Bay (`BAYS`) | Spawn `(x, y, z)` | Key Geometry |
| --- | --- | --- |
| `main` (主射擊場) | `(0, 64, 0)` | `X: [-1200, 1200]`, `Z: [-3800, 600]`, `REACTION_ZONE: X[-180..180], Z[-650..-250]`, floor markers `200–3500u`, wall signs at `Z <= -2000` |
| `peek` (東翼探頭區) | `(1800, 64, 220)` | `X: [1200, 2400]`, `Z: [-1800, 600]`, Close `Z=-280` (`1680` / `1920`), Mid pillar `Z=-680` (`1740` / `1860`), Long `Z=-1280` (`1560` / `2040`), target `Z = wallZ - 42`, head line `y = 66` |
| `west` (西翼窄縫／高台區) | `(-1680, 64, 220)` | `X: [-2400, -1200]`, `Z: [-2000, 600]`, Mid-Doors `Z=-680` (`54u` gap centered `-1680`), runner `Z=-780`, Catwalk `y=80` & `y=128` (stairs `16u` rise), east sniper ledge `y=96` |

---

## 5. Critical Invariants & Gotchas

1. **`renderOnly` safety** (`src/targets/target.ts`): Never call `respawn()` or mutate `simulationExposed` / `visibleSince` when `renderOnly === true`.
2. **Clear `simulationExposed` on kill** (`applyDamage()` in `src/targets/target.ts`): Required so reaction timers re-arm after respawn.
3. **Subtick / non-subtick parity** (`simulateTick()` in `src/main.ts`): Keep auto-fire, bolt sound, and infinite-ammo reload outside the `if (!settings.subtick)` branch.
4. **Peek parallax coupling**: `getPeekRayCornerX()` assumes the player holds from `PEEK_HOLD_POS (1800, 220)`. Moving the pad or peek walls requires re-running ray occlusion checks across all 6 corners.
5. **Stair alignment**: Lower stairs (`stairA`) must stay flush with Mid Deck at `Z = -100` (`4 × 36 u` treads from `Z = +44 → -100`, `16 u` rise < `CS2.stepHeight = 18`).
6. **Head hitbox sync** (`src/targets/model.ts`): Visible head + helmet reach `y ≈ 73.8`; keep `headHitboxGeo` (`r = 6.9`, pos `[0, 66.4, 0]`, scale `[0.98, 1.07, 1.02]`) matched if resizing visuals.
7. **Shadow frustum & fog** (`src/world/arena.ts`): If expanding the map further, update `sun.target`, `sun.shadow.camera`, and `scene.fog` together.
8. **Clear sightlines from spawn `(0, 64, 0)`**: Verify both chest (`y = 50`) and head (`y = 66`) rays whenever moving Main Range crates or target spots.
9. **Framerate-independent viewmodel bob**: Keep `bobPhase` scaled by `frameDt` (`render()` in `src/main.ts`).
10. **Scope sensitivity math**: `fovScale = (zoomFov / 90) * zoomSensitivityRatio` (recommended `0.8189` for 0% / monitor-distance match).

---

## 6. Pending In-Browser Checks & Future Ideas

**Manual checks still worth running in Chrome/Edge** (build + headless geometry/physics audit passed on 2026-12-24):
- [ ] Pointer Lock feel, `G` bay cycle, and `zoom_sensitivity_ratio` (~`0.8189`)
- [ ] Lighting, shadow crispness, and fog across `3500 u`, East Peek Gallery, and West Catwalk
- [ ] Sandstone wall contrast, `y = 66 u` head-height line, and `peek` / `gap` / `elevation` uniform readability
- [ ] Walking up/down both stair flights + crouch-jumping onto the `y = 96 u` sniper box via the `48 u` step crate
- [ ] Subtick ON vs OFF full-auto spray, bolt sound, and infinite-ammo reload
- [ ] Per-weapon audio volume balance & headshot "dink" loudness (`src/audio/sounds.ts`)
- [ ] Feel tuning: `peek` hold delay (`0.45–1.20 s`), pause duration, `jiggle` exposure (`24 u`), `MID_DOORS.gapWidth` (`54 u`)

**Next iteration ideas**:
- Persist settings in `localStorage`
- Initialize `git` repo for change history
- Timed drill mode (30s / 60s rush, 20-peek reaction benchmark) + PB storage
- Custom crosshair editor (color, size, gap, thickness, dot)
- Separate `peek` speed/hold sliders from Main Range `moveSpeed` / `moveRange`
- Optional pre-peek audio cue (footstep/cloth rustle)
- Bundle fonts locally (currently Google Fonts `@import` in `src/styles.css`, falls back offline)
