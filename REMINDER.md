# Technical Reminder (`cs2training` / `cs2-awp-training`)

Detailed engineering reference for exact constants, module contracts, physics/combat invariants, networking, animations, game-feel hooks, and known gotchas.

---

## 1. Environment & Stack

- **Package**: `cs2-awp-training` v1.0.0 (`type: module`)
- **Runtime / Build**: TypeScript `^5.9.3`, Vite `^7.1.7`, Three.js `^0.180.0`
- **Scripts (`package.json`)**:
  - `npm run dev` → `vite --host 0.0.0.0` (default `localhost:5173`)
  - `npm run build` → `tsc --noEmit && vite build`
  - `npm run preview` → `vite preview --host 0.0.0.0` (default `localhost:4173`)
- **Git**: `.git` and `.github` exist at project root (`origin: https://github.com/ZZZ-zac/pvpshootinggame.git`).
- **Workflow rule**: Always include the copy-pasteable `git add ... && git commit -m "..." && git push origin main` command after code updates (never execute `git push` via tool).
- **PeerJS**: Loaded globally from CDN script tag in `index.html` (`peerjs@1.5.4`); no npm package installed.
- **Unused asset on disk**: `public/audio/awp-msg.mp3` (all active weapon sounds are synthesized in `src/audio/sounds.ts`).
- **Build note**: Run `npm run build` in a local terminal where `node` is on `PATH`.

---

## 2. Module Map (`src/`)

| File | Responsibility |
| --- | --- |
| `src/config.ts` | `CS2` physics/FOV constants, `WEAPONS`, `WEAPON_ORDER`, `HITBOX_MULTIPLIERS`, `calculateCs2Damage()`, `BAYS`, `PVP_SPAWNS`, `TEAM_SPAWNS`, `PEEK_CORNERS`, `MID_DOORS`, `ELEVATION_PLATFORMS`, `defaultSettings()`. |
| `src/core/clock.ts` | `FixedClock` (64 / 128 tick accumulator, `dt` clamp `250ms`, max `12` ticks/frame), `nowMs`, `clamp`, `lerp`, `degreesToRadians`. |
| `src/core/keybinds.ts` | 15 remappable `KeybindAction` entries (including `knife: 'KeyX'`, `charge: 'KeyE'`, `inspect: 'KeyI'`), `DEFAULT_KEYBINDS`, `KEYBIND_LIST`, `formatKeyCode()`, `loadKeybinds()`, `saveKeybinds()` (`localStorage` key `cs2lab-keybinds-v1`). |
| `src/core/input.ts` | `InputManager` — pointer lock management, `getCoalescedEvents()` mouse sampling, time-stamped event queue (`drain(until)`), dispatches `reload`, `weapon`, `knife`, `inspect`, `chargeDown`/`chargeUp`, `bay`, `resetStats`, `mute`, `panel`, `mode`. |
| `src/player/movement.ts` | `Collider` (with optional `slopeZ`), `MotionState`, `wishDirection()`, `applyFriction()`, `accelerate()`, `hasHeadroom()`, `tryStepUp()`, `moveWithCollisions()`, `stepMovement()`, `jump()`. |
| `src/player/player.ts` | `Player` class — camera YXZ order, CS2 FOV-scaled look sensitivity, `prepareShotRecoil()`, `addRecoil()`, `resetRecoil()`, `viewRecoilTracking = 0.45`, crouch/stand eye height lerp, and `camera.rotation.z = 0` reset inside `syncCamera()`. |
| `src/player/weapon.ts` | `Weapon` state machine (`READY` / `BOLT` / `RELOAD` / `DEPLOY` / `EMPTY`), `visualScoped` (unscopes briefly mid-bolt `0.12s..1.12s`), `singleCycleTime` tap penalty, `currentMaxSpeed`, melee ammo preservation (`if (!this.def.melee) this.ammo--`). |
| `src/player/viewmodel.ts` | First-person PBR gun models, `buildLeftHand()`, `buildKatana()` (`bladePivot` for flourish/sheath/slash animations). Zero Karambit references remain. |
| `src/combat/hitscan.ts` | `isShotAccurate()`, `computeSpreadDegrees()`, `traceShot()` (random disk spread, cover-first raycast intersection against `coverMeshes` before target hitboxes). |
| `src/targets/model.ts` | `createTargetModel()` — shared mode-colored materials, helmet mesh, `TargetAnimRig` (`torso`, `armLeft`, `armRight`, `legLeft`, `legRight`) with hitboxes nested inside shoulder/hip pivots. |
| `src/targets/target.ts` | `Target` class — HP, death collapse (`rotation.z → π/2`), randomized respawn delay (`700–1200ms`), reaction timing, articulated movement animation, non-lethal `hitFlinch`, and per-target `HIT_FLASH_MAT` material swap (`restoreFlash()`). |
| `src/targets/behaviors.ts` | Pose generators for all 10 `TargetMode` values and `PeekStyle` (`mixed`, `wide`, `jiggle`, `crouch`). |
| `src/targets/spawner.ts` | Target pool lifecycle and active hitbox mesh list. |
| `src/world/arena.ts` | Main Range (`main`), East Peek Wing (`peek`), and West Gap/Elevation Wing (`west`; wooden Mid Doors added only to `colliders` so bullets penetrate). |
| `src/world/battlemap.ts` | `buildBattleMap()` — 3600×3600 u compound at `BATTLE_ORIGIN (4400, -1400)` with 14 `BATTLE_TARGETS`. |
| `src/world/pvpmap.ts` | `buildPvpArena()` — expanded 3600×3600 u Skyline Citadel (`X: 6400..10000, Z: -2600..1000`) with 6 vertical elevations (`F0`, `Site B`, `F1`–`F4`), smooth `slopeZ` ramps, framed window walls, callout plaques, and ballistic shields on all layers. |
| `src/net/pvp.ts` | `PvPNetwork` — PeerJS WebRTC rooms (`cs2lab-<CODE>`), STUN servers, auto-balanced `blue`/`gold` teams, `~30 Hz` state sync (`33ms`), `roundEnd`/`roundStart` loop (`2500ms` reset), articulated `RemoteAvatar` with canvas nameplates, HP bars, `hitFlinch`, and `hitFlashUntil` scale pulse. |
| `src/audio/sounds.ts` | `TrainingAudio` — `DynamicsCompressorNode` master bus + CS2-layered `SHOT_PROFILES`, distance-attenuated `shot(weaponId, volumeScale, lowpassHz)`, `metalClink()`, `metalScrape()`, `bolt()`, `reload()`, `inspect()` / `cancelInspect()`, `shellClink(metal, intensity)`, `lowAmmo()`, `dryFire()`, `footstep()`, `land()`, `updateWind()`, `multiKill()`, `katanaDraw()`, `katanaChargeReady()`. |
| `src/ui/hud.ts` | DOM bindings for HUD stats, FPS, HP bar, `#katana-charge`, `#crosshair` (`.snap` counter-strafe pulse & `--bloom`), `#damage-arc`, `#elevation-badge`, `#killfeed`, `#round-banner`, PvP scoreboard, mode kill counts, settings panel, and keybind rebinding UI. |
| `src/main.ts` | Loop orchestration, `SHELL_SPECS`, `lastGunId` + `toggleKnife()`, AK-47 underhand reverse-grip reload, per-weapon inspect (`GUN_INSPECT_DURATIONS`), Katana 5-phase flourish → left-side sheath → `E` charge → `380 u/s` boost → dual-slash `拔刀斬`, 3-hit AoE melee cleave (`120 u`), all 10 tactile game-feel hooks (`camRoll`, `crosshairBloom`, `hitstopUntil`, `slashNudgeX/Y`, footfall dip, shell clinks, distance-attenuated remote shots, directional damage arc, low-ammo & dry-fire cues). |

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
- `horizontalFov: 90` (`4:3` Hor+, ~`73.74°` vertical / ~`106.26°` horizontal on `16:9`)
- `scopedHorizontalFov: [40, 15]`
- `zoomSensitivityRatio: 1`
- `viewRecoilTracking: 0.45` (camera shows 45% of aimPunch; bullets follow 100%)

### `WEAPONS` (`src/config.ts`)

| ID | Mag / Res | Cycle (Single) | Reload | Deploy | Inspect | Speed (Scoped) | Base Dmg | Armor Pen | HS Mult | Range Mod | Max Range | Stand / Crouch / Move / Jump | Unscoped |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `awp` | `5/10` | `1.455s` | `3.67s` | `1.25s` | `3.4s` | `145` (`145`) | `115` | `0.975` | `4.0` | `0.99` | default `6000` | `0.03 / 0.02 / 9.5 / 12.0` | `+7.5°` |
| `ak47` | `30/90` | `0.1s` (`0.12s`) | `2.43s` | `1.0s` | `2.8s` | `215` | `36` | `0.775` | `4.0` | `0.98` | `2000` | `0.18 / 0.11 / 6.2 / 9.5` | — |
| `m4a1` | `20/60` | `0.1s` (`0.12s`) | `3.07s` | `1.13s` | `2.7s` | `225` | `38` | `0.70` | `3.48` | `0.94` | `2000` | `0.12 / 0.08 / 5.0 / 8.5` | — |
| `m4a4` | `30/120` | `0.09s` (`0.12s`) | `3.07s` | `1.13s` | `2.6s` | `225` | `33` | `0.70` | `4.0` | `0.97` | `2000` | `0.15 / 0.09 / 5.3 / 9.0` | — |
| `deagle` | `7/21` | `0.225s` | `2.2s` | `1.0s` | `2.6s` | `230` | `53` | `0.932` | `3.9` | `0.85` | default `6000` | `0.22 / 0.14 / 8.5 / 10.5` | — |
| `katana` | `1/0` (melee, never decrements) | `1.05s` | `0.1s` | `1.25s` | `1.6s` | `260` | `50` | `1.0` | `1.0` | `1.0` | `700` | `0 / 0 / 0 / 0` | — |

Note: `WeaponDefinition` uses **`magazine`** (NOT `magazineSize`).

### Katana Iaijutsu Constants (`src/main.ts`)
- `KATANA_SLASH2_DELAY_MS = 500`
- `KATANA_COMBO_MS = 1020`
- `KATANA_CHARGE_MS = 1000`
- `KATANA_CHARGED_SPEED = 380` (base `260`, rooted at `0` during charge)
- `KATANA_MELEE_RANGE = 120` (`MAX_DIST = KATANA_MELEE_RANGE`, `ARC_COS = 0.35` ~139° cleave cone)
- `KATANA_MELEE_MS = 380`
- `KATANA_INSPECT_MS = 1600`
- `SWORD_QI_SPEED = 500`, `SWORD_QI_DAMAGE = 50`, `SWORD_QI_LIFETIME_MS = 1400`, `SWORD_QI_HALF_WIDTH = 44`, `SWORD_QI_HALF_HEIGHT = 28`

### Damage Formula & Hitbox Multipliers (`src/config.ts`)
```ts
HITBOX_MULTIPLIERS = {
  head: 4.0,
  chest: 1.0,
  stomach: 0.88,
  armLeft: 0.75,
  armRight: 0.75,
  legLeft: 0.75,
  legRight: 0.75,
}
```
- `distFalloff = Math.pow(weapon.rangeModifier, distance / 500)`
- `partMult = part === 'head' ? weapon.headshotMultiplier : HITBOX_MULTIPLIERS[part]`
- `dmg = weapon.baseDamage * distFalloff * partMult`
- `if (hasArmor) dmg *= weapon.armorPenetration;`
- Returns `Math.max(1, Math.floor(dmg))`.

### World Coordinates & Bays (`src/config.ts` & `src/world/pvpmap.ts`)
- `main`: `(0, 64, 0, yaw: 0)`
- `peek`: `(1800, 64, 220, yaw: 0)` — `PEEK_CORNERS` (6 spots, `mid-right` has `sharedWall: true`)
- `west`: `(-1680, 64, 220, yaw: 0)` — `MID_DOORS` (`gapWidth: 54`, `wallZ: -680`), `ELEVATION_PLATFORMS` (`topY: 80, 128, 96`)
- `battle`: `(4400, 64, 220, yaw: 0)` — `BATTLE_ORIGIN (4400, -1400)`, 14 `BATTLE_TARGETS`
- `pvp`: `(7800, 64, 240, yaw: 0)` — Skyline Citadel `3600 × 3600 u` (`X: 6400..10000, Z: -2600..1000`):
  - `F0 = 0`, `Site B = 72`, `F1 = 144`, `F2 = 288`, `F3 = 432`, `F4 = 576`.
  - Extra ballistic shields (`addShield()`) placed across every elevation.
- **Constraint**: Keep `Dust II` deleted.

### Keybinds (`src/core/keybinds.ts`)
- `localStorage` key: `cs2lab-keybinds-v1`
- 15 actions: `forward (KeyW)`, `backward (KeyS)`, `left (KeyA)`, `right (KeyD)`, `walk (ShiftLeft)`, `crouch (ControlLeft)`, `jump (Space)`, `reload (KeyR)`, `weapon (KeyQ)`, `knife (KeyX)`, `charge (KeyE)`, `inspect (KeyI)`, `bay (KeyG)`, `resetStats (KeyF)`, `mute (KeyM)`.

---

## 4. Audio System (`src/audio/sounds.ts`)

Master bus: `DynamicsCompressorNode` (`threshold: -12`, `knee: 14`, `ratio: 8`, `attack: 0.002`, `release: 0.14`).
- `shot(weaponId = 'awp', volumeScale = 1, lowpassHz?: number)` — layered CS2-style shot synthesis routed through distance-attenuation gain/low-pass chain for remote PvP shots.
- `shellClink(metal: boolean, intensity = 1)` — brass casing bounce clink (metal skybridge vs. ground).
- `lowAmmo()` — subtle warning tick when `weapon.def.magazine >= 5` and remaining ammo is in bottom 25%.
- `dryFire()` — empty-chamber click when pressing fire on `!weapon.def.melee && weapon.ammo === 0 && weapon.phase === 'EMPTY'`.
- `inspect(weaponId)` / `cancelInspect()` — per-weapon metallic foley synced to `GUN_INSPECT_DURATIONS`; cancelled on fire/reload/scope/switch/unlock.
- `footstep(metal, intensity)` / `land(metal, intensity)` / `updateWind(level)` — surface-aware movement audio and high-altitude PvP wind.
- `bolt(weaponId, delay)`, `reload(weaponId)` (with `suspended` resume guard), `katanaDraw()`, `katanaChargeReady()`, `hit()`, `multiKill()`.

---

## 5. Critical Invariants & Gotchas

1. **Camera Roll Reset (`src/player/player.ts`, `src/main.ts`)**:
   - `Player.syncCamera()` **MUST** set `this.camera.rotation.z = 0;`.
   - `render()` **MUST** assign `player.camera.rotation.z = camRoll;` (NEVER `+=`), or the camera permanently tilts sideways after firing.
2. **Never Mutate Shared Target Materials (`src/targets/target.ts`, `src/targets/model.ts`)**:
   - Targets share module-level `MeshStandardMaterial` instances. Mutating `mat.emissive` on hit turns **every** target sharing that material white simultaneously.
   - Always swap the hit target's visible meshes to dedicated `HIT_FLASH_MAT` and restore original references in `restoreFlash()` (on expiry, kill, and respawn).
3. **Slope Jump Teleport & Under-Ramp Clipping (`src/player/movement.ts`)**:
   - On `dx` and `dz` sweeps, push out along the **nearest face** (`penMin` vs `penMax`) and skip push-out when already overlapping and moving away (`wasOverlappingX/Z`).
   - Guard `tryStepUp` with `if (wasGrounded && ...)`.
   - Skip horizontal AABB push-out for `box.slopeZ` colliders; handle slope footing in the Y pass (`snapDown` and `onSlopeTop`).
4. **Articulated Hitbox Sync (`src/targets/model.ts`, `src/net/pvp.ts`)**:
   - Keep both visible limb meshes and hitboxes parented inside `torso`, `armLeft`, `armRight`, `legLeft`, and `legRight` pivots, and call `group.updateMatrixWorld(true)` after animating targets.
5. **Katana Melee Safety (`src/main.ts`, `src/player/weapon.ts`)**:
   - Keep `SHELL_SPECS.katana` defined and `isMelee` checks in `fire()` so melee swings never eject casings, consume ammo, or add recoil.
   - `Weapon.fire()` must keep `if (!this.def.melee) this.ammo--;`.
6. **Penetrable West Wing Mid Doors (`src/world/arena.ts`)**:
   - `leftDoor` and `rightDoor` push only `.collider` to `colliders` and are excluded from `coverMeshes` so bullets pass through.
7. **PvP State Sync & Friendly Fire (`src/net/pvp.ts`)**:
   - Peer IDs use prefix `cs2lab-`. State packets throttle at `33ms` (~30 Hz); snap when `distanceToSquared > 350 * 350`.
   - `getHitboxMeshes()` filters out teammates (`avatar.team !== this.localTeam`).
   - Host is authoritative for `checkRoundEnd()` and schedules `startRoundNow()` after `2500ms`.
8. **Node/npm Availability**:
   - Node/npm is not available in this sandbox shell; never claim `npm run build` passed. Ask the user to verify locally with `npm run dev` / `npm run build`.
