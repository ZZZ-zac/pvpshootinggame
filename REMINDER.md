# Technical Reminder (`cs2training` / `cs2-awp-training`)

Detailed engineering reference for exact constants, module contracts, physics/combat invariants, networking, animations, and known gotchas.

---

## 1. Environment & Stack

- **Package**: `cs2-awp-training` v1.0.0 (`type: module`)
- **Runtime / Build**: TypeScript `^5.9.3`, Vite `^7.1.7`, Three.js `^0.180.0`
- **Scripts (`package.json`)**:
  - `npm run dev` → `vite --host 0.0.0.0` (default `localhost:5173`)
  - `npm run build` → `tsc --noEmit && vite build`
  - `npm run preview` → `vite preview --host 0.0.0.0` (default `localhost:4173`)
- **Git**: `.git` and `.github` exist at project root.
- **PeerJS**: Loaded globally from CDN script tag in `index.html` (`peerjs@1.5.4`); no npm package installed.
- **Unused asset on disk**: `public/audio/awp-msg.mp3` (all active weapon sounds are synthesized in `src/audio/sounds.ts`).
- **Build note**: Run `npm run build` in a local terminal where `node` is on `PATH`.

---

## 2. Module Map (`src/`)

| File | Responsibility |
| --- | --- |
| `src/config.ts` | `CS2` physics/FOV constants, `WEAPONS`, `WEAPON_ORDER`, `HITBOX_MULTIPLIERS`, `calculateCs2Damage()`, `BAYS`, `PVP_SPAWNS`, `TEAM_SPAWNS`, `PEEK_CORNERS`, `MID_DOORS`, `ELEVATION_PLATFORMS`, `defaultSettings()`. |
| `src/core/clock.ts` | `FixedClock` (64 / 128 tick accumulator, `dt` clamp `250ms`, max `12` ticks/frame), `nowMs`, `clamp`, `lerp`, `degreesToRadians`. |
| `src/core/keybinds.ts` | 13 remappable `KeybindAction` entries, `DEFAULT_KEYBINDS`, `KEYBIND_LIST`, `formatKeyCode()`, `loadKeybinds()`, `saveKeybinds()` (`localStorage` key `cs2lab-keybinds-v1`). |
| `src/core/input.ts` | `InputManager` — pointer lock management, `getCoalescedEvents()` mouse sampling, time-stamped event queue (`drain(until)`), dispatches `reload`, `weapon`, `knife`, `bay`, `resetStats`, `mute`, `panel`, `mode`. |
| `src/player/movement.ts` | `Collider` (with optional `slopeZ`), `MotionState`, `wishDirection()`, `applyFriction()`, `accelerate()`, `hasHeadroom()`, `tryStepUp()`, `moveWithCollisions()`, `stepMovement()`, `jump()`. |
| `src/player/player.ts` | `Player` class — camera YXZ order, CS2 FOV-scaled look sensitivity, `prepareShotRecoil()`, `addRecoil()`, `resetRecoil()`, `viewRecoilTracking = 0.45`, crouch/stand eye height lerp (`dt * 16`). |
| `src/player/weapon.ts` | `Weapon` state machine (`READY` / `BOLT` / `RELOAD` / `DEPLOY` / `EMPTY`), `visualScoped` (unscopes briefly mid-bolt `0.12s..1.12s`), `singleCycleTime` tap penalty, `currentMaxSpeed`. |
| `src/player/viewmodel.ts` | First-person PBR gun models, `buildLeftHand()`, Doppler Sapphire `buildKarambit()` (`makeSapphireTexture()`, curved `ExtrudeGeometry` blade, 3-groove dark-grey handle, red pivot pin, pointed pommel tang ring, `spinPivot`). |
| `src/combat/hitscan.ts` | `isShotAccurate()`, `computeSpreadDegrees()`, `traceShot()` (random disk spread, cover-first raycast intersection against `coverMeshes` before target hitboxes). |
| `src/targets/model.ts` | `createTargetModel()` — mode-colored materials, helmet mesh, `TargetAnimRig` (`torso`, `armLeft`, `armRight`, `legLeft`, `legRight`) with hitboxes nested inside shoulder/hip pivots. |
| `src/targets/target.ts` | `Target` class — HP, death collapse (`rotation.z → π/2`), randomized respawn delay (`700–1200ms`), reaction time tracking for `['reaction', 'flick', 'peek', 'gap']`, velocity-driven stride/swing/bob/lean/breath animation. |
| `src/targets/behaviors.ts` | Pose generators for all 10 `TargetMode` values and `PeekStyle` (`mixed`, `wide`, `jiggle`, `crouch`). |
| `src/targets/spawner.ts` | Target pool lifecycle and active hitbox mesh list. |
| `src/world/arena.ts` | Main Range (`main`), East Peek Wing (`peek`), and West Gap/Elevation Wing (`west`). |
| `src/world/battlemap.ts` | `buildBattleMap()` — 3600×3600 u compound at `BATTLE_ORIGIN (4400, -1400)` with 14 `BATTLE_TARGETS`. |
| `src/world/pvpmap.ts` | `buildPvpArena()` — 2400×2400 u Skyline Citadel (`X: 6600..9000, Z: -2000..400`) with 3 floors, framed window walls, and smooth `slopeZ` ramps. |
| `src/net/pvp.ts` | `PvPNetwork` — PeerJS WebRTC rooms (`cs2lab-<CODE>`), STUN servers, auto-balanced `blue`/`gold` teams, `~30 Hz` state sync (`33ms`), `roundEnd`/`roundStart` loop (`2500ms` reset), articulated `RemoteAvatar` with canvas nameplates & HP bars. |
| `src/audio/sounds.ts` | `TrainingAudio` — `DynamicsCompressorNode` master bus + procedural `SHOT_PROFILES` (filtered noise + low-shelf + sine sub-drop + triangle body), Karambit bandpass slash sweep, headshot dink, bolt/scope/reload/switch tones. |
| `src/ui/hud.ts` | DOM bindings for HUD stats, FPS, HP bar, PvP scoreboard, mode kill counts, settings panel, and keybind rebinding UI. |
| `src/main.ts` | Loop orchestration, `SHELL_SPECS` (including `karambit`), `isMelee` guards in `fire()`, `lastGunId` + `toggleKnife()`, muzzle-up left-hand reload keyframes, horizontal `spinPivot.rotation.y` Karambit spin + diagonal slash, bay switching. |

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

| ID | Mag / Res | Cycle (Single) | Reload | Deploy | Speed (Scoped) | Base Dmg | Armor Pen | HS Mult | Range Mod | Max Range | Stand / Crouch / Move / Jump | Unscoped |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `awp` | `5/10` | `1.455s` | `3.67s` | `1.25s` | `145` (`145`) | `115` | `0.975` | `4.0` | `0.99` | default `6000` | `0.03 / 0.02 / 9.5 / 12.0` | `+7.5°` |
| `ak47` | `30/90` | `0.1s` (`0.12s`) | `2.43s` | `1.0s` | `215` | `36` | `0.775` | `4.0` | `0.98` | `1500` | `0.18 / 0.11 / 6.2 / 9.5` | — |
| `m4a1` | `20/60` | `0.1s` (`0.12s`) | `3.07s` | `1.13s` | `225` | `38` | `0.70` | `3.48` | `0.94` | `1500` | `0.12 / 0.08 / 5.0 / 8.5` | — |
| `m4a4` | `30/120` | `0.09s` (`0.12s`) | `3.07s` | `1.13s` | `225` | `33` | `0.70` | `4.0` | `0.97` | `1500` | `0.15 / 0.09 / 5.3 / 9.0` | — |
| `deagle` | `7/21` | `0.225s` | `2.2s` | `1.0s` | `230` | `53` | `0.932` | `3.9` | `0.85` | default `6000` | `0.22 / 0.14 / 8.5 / 10.5` | — |
| `karambit` | `1/0` (melee) | `0.45s` | `0.1s` | `0.95s` | `250` | `55` | `0.85` | `1.85` | `1.0` | `110` | `0 / 0 / 0 / 0` | — |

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
- `if (hasArmor) dmg *= weapon.armorPenetration;` (uniformly applied so `head > chest > stomach > arm = leg` always holds)
- Returns `Math.max(1, Math.floor(dmg))`.

### Moving Spread Curve (`src/combat/hitscan.ts`)
- `effectiveMaxSpeed = weapon.scoped && scoped && weapon.scopedMaxSpeed !== undefined ? weapon.scopedMaxSpeed : weapon.maxSpeed`
- `ratio = Math.min(1, (horizontalSpeed - 5) / Math.max(1, effectiveMaxSpeed - 5))`
- `const curveExp = weapon.auto ? 1.35 : 0.75;`
- `spread += weapon.inaccuracyMove * Math.pow(ratio, curveExp);`

### Recoil Decay (`src/player/player.ts`)
- `SPRAY_HOLD_TIME = 0.13` s (holds cumulative offset between 600 RPM shots)
- `RECOIL_RESET_DECAY_RATE = 7.5`
- `SPRAY_INDEX_DECAY_PER_SEC = 75`
- Recoil table yaw is `+right`; negate to `-rotation.y` when applying in Three.js.

### World Coordinates & Bays (`src/config.ts`)
- `BAYS`:
  - `main`: `(0, 64, 0, yaw: 0)`
  - `peek`: `(1800, 64, 220, yaw: 0)` — `PEEK_CORNERS` (6 spots, `mid-right` has `sharedWall: true`)
  - `west`: `(-1680, 64, 220, yaw: 0)` — `MID_DOORS` (`gapWidth: 54`, `wallZ: -680`), `ELEVATION_PLATFORMS` (`topY: 80, 128, 96`)
  - `battle`: `(4400, 64, 220, yaw: 0)` — `BATTLE_ORIGIN (4400, -1400)`, 14 `BATTLE_TARGETS`
  - `pvp`: `(7800, 64, 240, yaw: 0)` — `PVP_SPAWNS` (4), `TEAM_SPAWNS.blue` (4 at South bunker), `TEAM_SPAWNS.gold` (4 at North bunker)
- **Constraint**: Keep `Dust II` deleted.

### Keybinds (`src/core/keybinds.ts`)
- `localStorage` key: `cs2lab-keybinds-v1`
- 13 actions: `forward (KeyW)`, `backward (KeyS)`, `left (KeyA)`, `right (KeyD)`, `walk (ShiftLeft)`, `crouch (ControlLeft)`, `jump (Space)`, `reload (KeyR)`, `weapon (KeyQ)`, `knife (KeyX)`, `bay (KeyG)`, `resetStats (KeyF)`, `mute (KeyM)`.
- Fallback alias in `stepMovement()`: when `crouch === 'ControlLeft'`, `ControlRight` and `KeyC` also crouch; when `walk === 'ShiftLeft'`, `ShiftRight` also walks.

---

## 4. Audio Profiles (`src/audio/sounds.ts`)

Master bus: `DynamicsCompressorNode` (`threshold: -12`, `knee: 14`, `ratio: 8`, `attack: 0.002`, `release: 0.14`).

| Weapon | Dur / Decay | Noise Filter | Sub Sine | Body Triangle | Low-Shelf (+150 Hz) |
| --- | --- | --- | --- | --- | --- |
| `awp` | `0.85s / 0.22s` | `680 → 38 Hz` (`0.90`) | `48 → 14 Hz`, `0.72s` (`1.00`) | `110 → 26 Hz`, `0.45s` (`0.65`) | `+16 dB` |
| `ak47` | `0.30s / 0.068s` | `1450 → 76 Hz` (`0.54`) | `70 → 22 Hz`, `0.22s` (`0.74`) | `168 → 40 Hz`, `0.15s` (`0.40`) | `+10 dB` |
| `m4a1` | `0.21s / 0.048s` | `760 → 90 Hz` (`0.32`) | `68 → 24 Hz`, `0.17s` (`0.52`) | `138 → 44 Hz`, `0.115s` (`0.28`) | `+8 dB` |
| `m4a4` | `0.25s / 0.056s` | `1380 → 86 Hz` (`0.48`) | `74 → 23 Hz`, `0.20s` (`0.66`) | `172 → 42 Hz`, `0.135s` (`0.36`) | `+9.5 dB` |
| `deagle` | `0.44s / 0.098s` | `1420 → 66 Hz` (`0.64`) | `64 → 20 Hz`, `0.32s` (`0.84`) | `152 → 35 Hz`, `0.22s` (`0.46`) | `+11 dB` |
| `karambit` | `0.16s` | Bandpass `1100 → 2900 → 750 Hz`, `Q: 1.8` (`0.45`) | — | — | — |

---

## 5. Critical Invariants & Gotchas

1. **Slope Jump Teleport Prevention (`src/player/movement.ts`)**:
   - On `dx` and `dz` sweeps, compute `penMin` and `penMax` and push out along the **nearest face** (never push blindly by velocity sign across wide slabs like PvP balconies).
   - If already overlapping on that axis (`wasOverlappingX/Z`) and moving away from the nearest face, skip push-out.
   - Guard `tryStepUp` with `if (wasGrounded && ...)`.
   - Skip horizontal AABB push-out for `box.slopeZ` colliders; handle slope footing in the Y pass (`snapDown` and `onSlopeTop`).
2. **Articulated Hitbox Sync (`src/targets/model.ts`, `src/net/pvp.ts`)**:
   - Never move visible limb meshes independently of hitbox meshes. Both must stay parented inside `torso`, `armLeft`, `armRight`, `legLeft`, and `legRight` pivots, and `group.updateMatrixWorld(true)` must run after animating targets.
   - Ignore teleport frames when computing animation speed (`instSpeed = dist < 120 ? dist / dt : 0`).
3. **Karambit Melee Safety (`src/main.ts`)**:
   - Keep `SHELL_SPECS.karambit` defined and `isMelee` checks in `fire()` so melee swings never eject casings, consume ammo, or add recoil.
   - Deploy spin rotates **horizontally** around `spinPivot.rotation.y` (never roll vertically).
4. **PvP State Sync & Friendly Fire (`src/net/pvp.ts`)**:
   - Peer IDs use prefix `cs2lab-`.
   - State packets throttle at `33ms` (~30 Hz); avatar positions snap (instead of lerp) when `distanceToSquared > 350 * 350`.
   - `getHitboxMeshes()` filters out teammates (`avatar.team !== this.localTeam`).
   - Host is authoritative for `checkRoundEnd()` and schedules `startRoundNow()` after `2500ms`.
5. **AWP Scope Speed**:
   - Both `maxSpeed` and `scopedMaxSpeed` are intentionally `145` (user request). Keep `computeSpreadDegrees` checking `scopedMaxSpeed` when scoped so moving accuracy stays consistent if either value changes.
6. **Multi-Stage Reload**:
   - Sequence: muzzle tilts UP → `buildLeftHand()` extends forward to pull & discard old mag → dips for fresh mag & slaps in → gun levels & cycles bolt/slide/charging handle.
