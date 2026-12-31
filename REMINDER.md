# Technical Reminder (`cs2training` / `cs2-awp-training`)

Detailed engineering reference for exact constants, module contracts, animation/IK invariants, physics/combat rules, networking, performance pools, and known gotchas.

---

## 1. Environment & Stack

- **Package**: `cs2-awp-training` v1.0.0 (`type: module`)
- **Runtime / Build**: TypeScript `^5.9.3`, Vite `^7.1.7`, Three.js `^0.180.0` (`@types/three ^0.180.0`)
- **Scripts (`package.json`)**:
  - `npm run dev` → `vite --host 0.0.0.0` (default `localhost:5173`)
  - `npm run build` → `tsc --noEmit && vite build`
  - `npm run preview` → `vite preview --host 0.0.0.0` (default `localhost:4173`)
- **Animation stress test**: `node scripts/stress_test_animator.mjs` (34 real clips)
- **Git**: `.git` and `.github` exist at project root (`origin: https://github.com/ZZZ-zac/pvpshootinggame.git`, branch `main`).
- **Workflow rule**: Do **NOT** append GitHub push commands or reminders after code updates unless the user explicitly asks to push.
- **PeerJS**: Loaded globally from CDN script tag in `index.html` (`peerjs@1.5.4`); no npm package installed.
- **Character asset**: `public/models/asteria_winter.glb` (504 joints, height `1.7848m`, `ASTERIA_SCALE = 40`, SHA-256: `bfcfdcd3d3af73db4a5bfacb92ea70a691ed632b8de6ad09e65f1bcaf662a544`). **Do NOT modify.**
- **Build note**: Run `npm run build` and `node scripts/stress_test_animator.mjs` in a local terminal where `node`/`npm` are on `PATH`. Never fabricate PASS results if `node`/`npm` are unavailable.

---

## 2. Module Map (`src/`)

| File / Directory | Responsibility |
| --- | --- |
| `src/config.ts` | `CS2` physics/FOV constants, `WEAPONS`, `WEAPON_ORDER` (`['awp','ak47','m4a1','m4a4','deagle']`), `HITBOX_MULTIPLIERS`, `calculateCs2Damage()`, `BAYS`, `PVP_SPAWNS`, `TEAM_SPAWNS`, `PEEK_CORNERS`, `MID_DOORS`, `ELEVATION_PLATFORMS`, `defaultSettings()`. |
| `src/core/clock.ts` | `FixedClock` (64 / 128 tick accumulator, `dt` clamp `250ms`, max `12` ticks/frame), `nowMs`, `clamp`, `lerp`, `degreesToRadians`. |
| `src/core/keybinds.ts` | `KeybindAction` definitions, `DEFAULT_KEYBINDS`, `KEYBIND_LIST`, `formatKeyCode()`, `loadKeybinds()`, `saveKeybinds()` (`localStorage` key `cs2lab-keybinds-v1`). Note: `knife`/`charge` slots remain in the type table, though Katana is removed from `WEAPON_ORDER` and `main.ts`. |
| `src/core/input.ts` | `InputManager` — pointer lock management, `getCoalescedEvents()` mouse sampling, time-stamped event queue (`drain(until)`). |
| `src/player/movement.ts` | `Collider` (with optional `slopeZ`), `MotionState`, `wishDirection()`, `applyFriction()`, `accelerate()`, `hasHeadroom()`, `tryStepUp()`, `moveWithCollisions()`, `stepMovement()`, `jump()`. |
| `src/player/player.ts` | `Player` class — camera YXZ order, CS2 FOV-scaled look sensitivity, `prepareShotRecoil()`, `addRecoil()`, `resetRecoil()`, `viewRecoilTracking = 0.45`, crouch/stand eye height lerp, and `camera.rotation.z = 0` reset inside `syncCamera()`. |
| `src/player/weapon.ts` | `Weapon` state machine (`READY` / `BOLT` / `RELOAD` / `DEPLOY` / `EMPTY`), `visualScoped`, `singleCycleTime` tap penalty, `currentMaxSpeed`, empty-mag AWP bolt skip (`if (this.ammo === 0 && this.def.bolt) this.cycleRemaining = 0`). |
| `src/player/viewmodel.ts` | First-person PBR gun models, `buildLeftHand()`, `buildRightHand()`, `applyViewmodelWeaponPose()` synced to `WeaponAnimatorOutput` (locks `ads = 0` during sniper `BOLTING` or `RELOADING`). |
| `src/animation/CharacterAnimator.ts` | Main 34-clip character animation controller with additive upper-body weapon blending. |
| `src/animation/WeaponAnimator.ts` | Shared single-source-of-truth FP/TP weapon state machine (`sniper` / `rifle`); `idleClipFor()` uses `sniper_idle` / `rifle_idle` (matches `*_reload` chest height); `enterState('RELOADING')` snaps `adsBlend = 0` and clears `recoilOffset`. |
| `src/animation/supportHandIK.ts` | Zero-allocation two-bone arm IK solver: `solve()` (left hand -> forend, `elbowSign = -1`) and `solveRight()` (right hand -> pistol grip, `elbowSign = 1`), refreshing post-bend `hand` world position before aiming `upperarm`. |
| `src/animation/footIK.ts` | Grounded foot placement IK. |
| `src/animation/locomotionBlend.ts` | 2D directional strafe & locomotion blending. |
| `src/animation/hitReactions.ts` | Directional hit flinch, heavy stagger, knockdown/get-up state handling. |
| `src/animation/springBones.ts` | Secondary spring-damper physics for cloth/hair/scarf chains. |
| `src/animation/proceduralLayer.ts` | Procedural additive motion layer. |
| `src/animation/cameraCoupling.ts` | Camera pitch/yaw coupling helpers. |
| `src/animation/stateMachine.ts` | Character animation state machine. |
| `src/animation/clipContract.ts` | 34-clip contract definitions and `METERS_TO_UNITS`. |
| `src/animation/clipLoader.ts` | Runtime JSON clip loader reading `public/assets/animations/index.json`. |
| `src/animation/devPanel.ts` | In-game TPV animation overlay panel toggled with `V`. |
| `src/models/cheyanne.ts` | `asteria_winter.glb` loader (`ASTERIA_SCALE = 40`, `cloned.rotation.y = Math.PI`), composable pose pipeline, `TP_WEAPON_OFFSETS`, `FINGER_SURFACE_OFFSETS`, 12 native morph target facial expressions, cloth/hair spring chains, and 5 TP weapon meshes. |
| `src/hitboxes/characterHitboxSpec.ts` | Character hitbox specs. |
| `src/hitboxes/characterHitboxes.ts` | Character hitbox rig builder. |
| `src/effects/pools.ts` | `FixedObjectPool` and `POOL_SIZES` for tracers, decals, dust puffs, shells, muzzle, and damage indicators. |
| `src/combat/hitscan.ts` | `isShotAccurate()`, `computeSpreadDegrees()`, `traceShot()` (random disk spread, cover-first raycast intersection). |
| `src/targets/model.ts` | Articulated target rig (`torso`, `armLeft/Right`, `legLeft/Right`) with hitboxes inside pivots. |
| `src/targets/target.ts` | HP, death collapse, respawn (`700–1200ms`), reaction timing, `hitFlinch`, per-target `HIT_FLASH_MAT` swap (`restoreFlash()`). |
| `src/targets/behaviors.ts` | Pose generators for all 10 `TargetMode` values and `PeekStyle`. |
| `src/targets/spawner.ts` | Target pool lifecycle and active hitbox mesh list. |
| `src/world/arena.ts` | Main Range (`main`), East Peek Wing (`peek`), West Gap/Elevation Wing (`west`; penetrable Mid Doors). |
| `src/world/battlemap.ts` | `buildBattleMap()` — 3600×3600 u compound at `BATTLE_ORIGIN (4400, -1400)` with 14 `BATTLE_TARGETS`. |
| `src/world/pvpmap.ts` | `buildPvpArena()` — 3600×3600 u Skyline Citadel (`F0`, `Site B`, `F1`–`F4`), smooth `slopeZ` ramps, framed windows, callout plaques, ballistic shields. |
| `src/net/pvp.ts` | `PvPNetwork` — PeerJS WebRTC rooms (`cs2lab-<CODE>`), Blue/Gold teams, `~30 Hz` sync (`33ms`), LOD culling (`getLodStats`), round loop (`2500ms`), `RemoteAvatar`. |
| `src/audio/sounds.ts` | `TrainingAudio` — Web Audio compressor bus, distance-attenuated `shot()`, `shellClink()`, `lowAmmo()`, `dryFire()`, `inspect()` / `cancelInspect()`, `bolt()`, `reload()`, `footstep()`, `land()`, `updateWind()`, `hit()`, `multiKill()`. |
| `src/ui/hud.ts` | HUD stats, FPS, HP bar, `#crosshair` (`.snap` & `--bloom`), `#damage-arc`, `#elevation-badge`, `#killfeed`, `#round-banner`, PvP scoreboard, settings panel, keybind UI. |
| `src/ui/profilerHud.ts` | Dev-mode Profiler HUD (`P` key) displaying FPS, frame times, draw calls, triangles, animators, `avgStepMs`, LOD stats, and pool usage. |
| `src/main.ts` | Loop orchestration, FPV/TPV (`V`), `WeaponAnimator` + `CharacterAnimator` lockstep, right-shoulder rifle pocket anchor + dual-hand IK (`solveRight` + `solve`), `TP_MUZZLE_OFFSETS` tracer origin, stationary `testBot` (`(0, 0, -260)`), object pools, and Profiler HUD wiring. |

---

## 3. Authoritative Constants

### `CS2` Physics & Camera (`src/config.ts`)
- `tickRate: 64` (runtime toggleable to `128`)
- `mYaw: 0.022`, `mPitch: 0.022`
- `gravity: 800`, `jumpVelocity: 301.992889`
- `friction: 5.2`, `stopSpeed: 80`
- `groundAccelerate: 5.5`, `airAccelerate: 12`, `airWishSpeedCap: 30`
- `eyeHeight: 64`, `crouchEyeHeight: 46`
- `playerHalfWidth: 16`, `playerHeight: 72`, `crouchHeight: 54`
- `stepHeight: 18`
- `walkSpeedMultiplier: 0.52`, `crouchSpeedMultiplier: 0.34`
- `accurateStopSpeed: 5` u/s
- `horizontalFov: 90` (`4:3` Hor+), `scopedHorizontalFov: [40, 15]`
- `zoomSensitivityRatio: 1`, `viewRecoilTracking: 0.45`

### `WEAPONS` (`src/config.ts`)
`WEAPON_ORDER = ['awp', 'ak47', 'm4a1', 'm4a4', 'deagle']` (Katana removed).

| ID | Mag / Res | Cycle (Single) | Reload | Deploy | Inspect | Speed (Scoped) | Base Dmg | Armor Pen | HS Mult | Range Mod | Max Range | Stand / Crouch / Move / Jump | Unscoped |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `awp` | `5/10` | `1.455s` | `3.67s` | `1.25s` | `3.4s` | `145` (`145`) | `115` | `0.975` | `4.0` | `0.99` | default `6000` | `0.03 / 0.02 / 9.5 / 12.0` | `+7.5°` |
| `ak47` | `30/90` | `0.1s` (`0.12s`) | `2.43s` | `1.0s` | `2.8s` | `215` | `36` | `0.775` | `4.0` | `0.98` | `2000` | `0.18 / 0.11 / 6.2 / 9.5` | — |
| `m4a1` | `20/60` | `0.1s` (`0.12s`) | `3.07s` | `1.13s` | `2.7s` | `225` | `38` | `0.70` | `3.48` | `0.94` | `2000` | `0.12 / 0.08 / 5.0 / 8.5` | — |
| `m4a4` | `30/120` | `0.09s` (`0.12s`) | `3.07s` | `1.13s` | `2.6s` | `225` | `33` | `0.70` | `4.0` | `0.97` | `2000` | `0.15 / 0.09 / 5.3 / 9.0` | — |
| `deagle` | `7/21` | `0.225s` | `2.2s` | `1.0s` | `2.6s` | `230` | `53` | `0.932` | `3.9` | `0.85` | default `6000` | `0.22 / 0.14 / 8.5 / 10.5` | — |

### Coordinate Conventions & TPV Weapon Offsets (`src/main.ts`, `src/models/cheyanne.ts`)
- **Unrotated GLB (`asteria_winter.glb`, meters)**: `-X` = right, `+Y` = up, `+Z` = forward.
- **`localCheyanne.root` (`cloned.rotation.y = Math.PI`, `ASTERIA_SCALE = 40`)**: `+X` = right, `+Y` = up, `-Z` = forward.
- **Right-shoulder pocket offset** (relative to pre-IK `_waHandRPos`):
  - `awp`: `(+4.2, +3.0, +0.5)` | `rifles`: `(+4.8, +3.0, +0.5)` | `deagle`: `(0.0, +1.6, +0.5)`
- **Pistol grip IK targets** (`solveRight`, weapon-local):
  - `awp`: `(0, -2.1, -0.5)`, `ak47`: `(0, -2.2, -0.5)`, `m4a1`: `(0, -1.9, -0.4)`, `m4a4`: `(0, -2.0, -0.4)`, `deagle`: `(0, -1.8, -0.5)`
- **Forend support IK targets** (`solve`, weapon-local):
  - `awp`: `(-0.2, -0.5, -18.0)`, `deagle`: `(-0.5, -1.2, -1.5)`, `rifles`: `(-0.2, -0.4, -15.5)`
- **`TP_MUZZLE_OFFSETS`** (visual TPV tracer start only; `traceShot()` untouched):
  - `awp`: `[0, 2.1, -53.6]`, `ak47`: `[0, 1.7, -38.0]`, `m4a1`: `[0, 1.6, -40.75]`, `m4a4`: `[0, 1.6, -36.25]`, `deagle`: `[0, 2.4, -13.25]`

### Damage Formula & Hitbox Multipliers (`src/config.ts`)
```ts
HITBOX_MULTIPLIERS = { head: 4.0, chest: 1.0, stomach: 0.88, armLeft: 0.75, armRight: 0.75, legLeft: 0.75, legRight: 0.75 }
```
- `distFalloff = Math.pow(weapon.rangeModifier, distance / 500)`
- `partMult = part === 'head' ? weapon.headshotMultiplier : HITBOX_MULTIPLIERS[part]`
- `dmg = weapon.baseDamage * distFalloff * partMult` (`*= weapon.armorPenetration` when armored), `Math.max(1, Math.floor(dmg))`.

---

## 4. Critical Invariants & Gotchas

1. **34-Clip `public/assets/animations/index.json` Guard**:
   - `tools/generate_procedural_clips.mjs` **overwrites `index.json` with only 19 procedural clips**, causing `clipLoader.ts` to register empty placeholders for all 15 manual clips (`sniper_*`, `rifle_*`, `knockdown`, `get_up`). Do **NOT** re-run `generate_procedural_clips.mjs` without restoring the full 34-entry `index.json`.
2. **Dual-Hand Weapon IK Ordering (`src/main.ts`, `src/animation/supportHandIK.ts`)**:
   - Capture pre-IK `_waHandRPos` / `_botHandRPos` right after `animator.update(...)`, position `tpRifle` in the right shoulder pocket, call `tpRifle.updateMatrixWorld(true)`, then run `solveRight()` (right hand -> pistol grip) and `solve()` (left hand -> forend).
   - Never skip the post-bend `lowerarm.updateWorldMatrix(true, true)` + `hand.getWorldPosition()` refresh inside `solveArm()`.
3. **TPV Tracer vs. Ballistics Separation (`src/main.ts`)**:
   - Only `spawnTracer()` uses `TP_MUZZLE_OFFSETS` in TPV. `traceShot(origin, aimQuat, ...)` and `result.point` must remain strictly unchanged.
4. **AWP Empty-Mag Scoped Reload (`src/player/weapon.ts`, `src/animation/WeaponAnimator.ts`, `src/player/viewmodel.ts`)**:
   - `Weapon.fire()` sets `this.cycleRemaining = 0` when `this.ammo === 0 && this.def.bolt` so `phase` goes straight to `'EMPTY'` and triggers `triggerReload()` on the same tick.
   - `WeaponAnimator.enterState('RELOADING')` snaps `this.adsBlend = 0` and clears `this.recoilOffset`; `WeaponAnimator.update()` keeps `adsBlend = 0` while `RELOADING`.
   - `applyViewmodelWeaponPose()` forces `ads = 0` when `wid === 'sniper' && (anim.state === 'BOLTING' || anim.state === 'RELOADING')`.
5. **Idle Weapon Height (`src/animation/WeaponAnimator.ts`)**:
   - `idleClipFor()` must return `'sniper_idle'` / `'rifle_idle'` (not `*_ads`) so idle chest height matches `*_reload`.
6. **Camera Roll Reset (`src/player/player.ts`, `src/main.ts`)**:
   - `Player.syncCamera()` MUST set `this.camera.rotation.z = 0;`; `render()` MUST assign `player.camera.rotation.z = camRoll;` (never `+=`).
7. **Never Mutate Shared Target Materials (`src/targets/target.ts`, `src/targets/model.ts`)**:
   - Always swap the hit target's visible meshes to dedicated `HIT_FLASH_MAT` and restore in `restoreFlash()`.
8. **Slope Collision (`src/player/movement.ts`)**:
   - Push out along nearest face, skip when moving away (`wasOverlappingX/Z`), guard `tryStepUp` with `wasGrounded`, and handle `box.slopeZ` in the Y pass.
9. **Penetrable West Wing Mid Doors (`src/world/arena.ts`)**:
   - `leftDoor` and `rightDoor` push only `.collider` to `colliders` and are excluded from `coverMeshes`.
10. **PvP State Sync & Friendly Fire (`src/net/pvp.ts`)**:
    - Peer IDs use prefix `cs2lab-`. State packets throttle at `33ms` (~30 Hz). `getHitboxMeshes()` filters out teammates.
11. **Do Not Touch `asteria_winter.glb`**:
    - Keep `public/models/asteria_winter.glb` SHA-256 unchanged (`bfcfdcd3d3af73db4a5bfacb92ea70a691ed632b8de6ad09e65f1bcaf662a544`).
