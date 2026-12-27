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
- **Git**: `.git` and `.github` exist at project root (`origin: https://github.com/ZZZ-zac/pvpshootinggame.git`).
- **PeerJS**: Loaded globally from CDN script tag in `index.html` (`peerjs@1.5.4`); no npm package installed.
- **Unused asset on disk**: `public/audio/awp-msg.mp3` (all active weapon sounds are synthesized in `src/audio/sounds.ts`).
- **Build note**: Run `npm run build` in a local terminal where `node` is on `PATH`.

---

## 2. Module Map (`src/`)

| File | Responsibility |
| --- | --- |
| `src/config.ts` | `CS2` physics/FOV constants, `WEAPONS`, `WEAPON_ORDER`, `HITBOX_MULTIPLIERS`, `calculateCs2Damage()`, `BAYS`, `PVP_SPAWNS`, `TEAM_SPAWNS`, `PEEK_CORNERS`, `MID_DOORS`, `ELEVATION_PLATFORMS`, `defaultSettings()`. |
| `src/core/clock.ts` | `FixedClock` (64 / 128 tick accumulator, `dt` clamp `250ms`, max `12` ticks/frame), `nowMs`, `clamp`, `lerp`, `degreesToRadians`. |
| `src/core/keybinds.ts` | 14 remappable `KeybindAction` entries (including `knife: 'KeyX'` and `charge: 'KeyE'`), `DEFAULT_KEYBINDS`, `KEYBIND_LIST`, `formatKeyCode()`, `loadKeybinds()`, `saveKeybinds()` (`localStorage` key `cs2lab-keybinds-v1`). |
| `src/core/input.ts` | `InputManager` — pointer lock management, `getCoalescedEvents()` mouse sampling, time-stamped event queue (`drain(until)`), dispatches `reload`, `weapon`, `knife`, `chargeDown`/`chargeUp`, `bay`, `resetStats`, `mute`, `panel`, `mode`. |
| `src/player/movement.ts` | `Collider` (with optional `slopeZ`), `MotionState`, `wishDirection()`, `applyFriction()`, `accelerate()`, `hasHeadroom()`, `tryStepUp()`, `moveWithCollisions()`, `stepMovement()`, `jump()`. |
| `src/player/player.ts` | `Player` class — camera YXZ order, CS2 FOV-scaled look sensitivity, `prepareShotRecoil()`, `addRecoil()`, `resetRecoil()`, `viewRecoilTracking = 0.45`, crouch/stand eye height lerp (`dt * 16`). |
| `src/player/weapon.ts` | `Weapon` state machine (`READY` / `BOLT` / `RELOAD` / `DEPLOY` / `EMPTY`), `visualScoped` (unscopes briefly mid-bolt `0.12s..1.12s`), `singleCycleTime` tap penalty, `currentMaxSpeed`, melee ammo preservation (`if (!this.def.melee) this.ammo--`). |
| `src/player/viewmodel.ts` | First-person PBR gun models, `buildLeftHand()`, `buildKatana()` (`bladePivot` for flourish/sheath/slash animations). Zero Karambit references remain. |
| `src/combat/hitscan.ts` | `isShotAccurate()`, `computeSpreadDegrees()`, `traceShot()` (random disk spread, cover-first raycast intersection against `coverMeshes` before target hitboxes). |
| `src/targets/model.ts` | `createTargetModel()` — mode-colored materials, helmet mesh, `TargetAnimRig` (`torso`, `armLeft`, `armRight`, `legLeft`, `legRight`) with hitboxes nested inside shoulder/hip pivots. |
| `src/targets/target.ts` | `Target` class — HP, death collapse (`rotation.z → π/2`), randomized respawn delay (`700–1200ms`), reaction time tracking for `['reaction', 'flick', 'peek', 'gap']`, velocity-driven stride/swing/bob/lean/breath animation. |
| `src/targets/behaviors.ts` | Pose generators for all 10 `TargetMode` values and `PeekStyle` (`mixed`, `wide`, `jiggle`, `crouch`). |
| `src/targets/spawner.ts` | Target pool lifecycle and active hitbox mesh list. |
| `src/world/arena.ts` | Main Range (`main`), East Peek Wing (`peek`), and West Gap/Elevation Wing (`west`; wooden Mid Doors added only to `colliders` so bullets penetrate). |
| `src/world/battlemap.ts` | `buildBattleMap()` — 3600×3600 u compound at `BATTLE_ORIGIN (4400, -1400)` with 14 `BATTLE_TARGETS`. |
| `src/world/pvpmap.ts` | `buildPvpArena()` — 2400×2400 u Skyline Citadel (`X: 6600..9000, Z: -2000..400`) with 3 floors, framed window walls, and smooth `slopeZ` ramps. |
| `src/net/pvp.ts` | `PvPNetwork` — PeerJS WebRTC rooms (`cs2lab-<CODE>`), STUN servers, auto-balanced `blue`/`gold` teams, `~30 Hz` state sync (`33ms`), `roundEnd`/`roundStart` loop (`2500ms` reset), articulated `RemoteAvatar` with canvas nameplates & HP bars. |
| `src/audio/sounds.ts` | `TrainingAudio` — `DynamicsCompressorNode` master bus + CS2-layered `SHOT_PROFILES`, `metalClink()` (high-passed inharmonic square/sawtooth), `metalScrape()` (low-Q rail friction), per-weapon `bolt()`, multi-stage `reload()` (with `suspended` resume guard), `katanaDraw()`, `katanaChargeReady()`. |
| `src/ui/hud.ts` | DOM bindings for HUD stats, FPS, HP bar, `#katana-charge` progress bar, PvP scoreboard, mode kill counts, settings panel, and keybind rebinding UI. |
| `src/main.ts` | Loop orchestration, `SHELL_SPECS`, `lastGunId` + `toggleKnife()`, AK-47 underhand reverse-grip reload (`handRotZ = Math.PI`), Katana 5-phase flourish → left-side sheath → `E` charge → `380 u/s` boost → dual-slash `拔刀斬` with Blue Sword Qi, 3-hit AoE melee cleave (`120 u`), auto-reload audio wiring, bay switching. |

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
| `katana` | `1/0` (melee, never decrements) | `1.05s` | `0.1s` | `1.25s` | `260` | `50` | `1.0` | `1.0` | `1.0` | `700` | `0 / 0 / 0 / 0` | — |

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
- 14 actions: `forward (KeyW)`, `backward (KeyS)`, `left (KeyA)`, `right (KeyD)`, `walk (ShiftLeft)`, `crouch (ControlLeft)`, `jump (Space)`, `reload (KeyR)`, `weapon (KeyQ)`, `knife (KeyX)`, `charge (KeyE)`, `bay (KeyG)`, `resetStats (KeyF)`, `mute (KeyM)`.
- Fallback alias in `stepMovement()`: when `crouch === 'ControlLeft'`, `ControlRight` and `KeyC` also crouch; when `walk === 'ShiftLeft'`, `ShiftRight` also walks.

---

## 4. Audio Profiles (`src/audio/sounds.ts`)

Master bus: `DynamicsCompressorNode` (`threshold: -12`, `knee: 14`, `ratio: 8`, `attack: 0.002`, `release: 0.14`).
Metallic foley uses `metalClink()` (broadband highpass transient + inharmonic high-passed `square`/`sawtooth` partials `[1.0, 1.47, 2.31, 3.19]`) and `metalScrape()` (low-Q rail friction `Q: 0.95` + highpass hiss) to avoid soft water-droplet sweeps.

| Weapon | Dur / Decay | Noise Filter | Sub Sine | Body Triangle | Low-Shelf (+150 Hz) | Crack (Freq / Vol) | Echo (Dur / Vol) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `awp` | `1.05s / 0.24s` | `980 → 34 Hz` (`0.92`) | `54 → 14 Hz`, `0.78s` (`1.00`) | `122 → 24 Hz`, `0.50s` (`0.70`) | `+17 dB` | `1950 Hz` (`0.75`) | `1.15s` (`0.34`) |
| `ak47` | `0.34s / 0.068s` | `1680 → 78 Hz` (`0.58`) | `76 → 22 Hz`, `0.22s` (`0.78`) | `182 → 42 Hz`, `0.14s` (`0.44`) | `+10.5 dB` | `1650 Hz` (`0.56`) | `0.42s` (`0.20`) |
| `m4a1` | `0.19s / 0.042s` | `820 → 95 Hz` (`0.34`) | `70 → 26 Hz`, `0.14s` (`0.48`) | `142 → 48 Hz`, `0.095s` (`0.26`) | `+7 dB` | `2600 Hz` (`0.22`) | `0.14s` (`0.06`) |
| `m4a4` | `0.26s / 0.056s` | `1620 → 88 Hz` (`0.50`) | `78 → 25 Hz`, `0.18s` (`0.62`) | `194 → 46 Hz`, `0.125s` (`0.36`) | `+8.5 dB` | `2150 Hz` (`0.52`) | `0.36s` (`0.16`) |
| `deagle` | `0.52s / 0.105s` | `1850 → 62 Hz` (`0.68`) | `68 → 18 Hz`, `0.34s` (`0.88`) | `162 → 34 Hz`, `0.22s` (`0.48`) | `+12 dB` | `2450 Hz` (`0.68`) | `0.68s` (`0.26`) |
| `katana` | `0.22s` | Bandpass `900 → 3400 → 620 Hz`, `Q: 1.4` (`0.48`) + `metalClink(1600, 0.14, 0.09, 0.015)` | — | — | — | — | — |

Special cues:
- `bolt(weaponId, delay)` — weapon-specific multi-phase steel bolt/carrier/slide rack.
- `reload(weaponId)` — starts with `if (this.context.state === 'suspended') void this.context.resume();`, synced to each gun's `reloadTime` (`awp: 3.67s`, `ak47: 2.43s`, `m4a1/m4a4: 3.07s`, `deagle: 2.20s`).
- `katanaDraw()` — 4-beat unsheath (`0.04s`), 360° Kaiten spin whoosh (`0.38s`), Chiburi steel ring (`0.68s`), left-side sheath lock click (`1.04s`).
- `katanaChargeReady()` — crystalline chime signaling `1.0s` charge completion.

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
3. **Katana Melee Safety (`src/main.ts`, `src/player/weapon.ts`)**:
   - Keep `SHELL_SPECS.katana` defined and `isMelee` checks in `fire()` so melee swings never eject casings, consume ammo, or add recoil.
   - `Weapon.fire()` must keep `if (!this.def.melee) this.ammo--;` so `katana` never hits `ammo = 0` (`EMPTY`) and locks after `拔刀斬`.
   - Both manual `R` reload and `infiniteAmmo` auto-reload in `simulateTick()` must guard `!weapon.def.melee` and call `audio.reload(weapon.def.id)` whenever `weapon.reload()` returns `true`.
4. **Penetrable West Wing Mid Doors (`src/world/arena.ts`)**:
   - `leftDoor` and `rightDoor` push only `.collider` to `colliders` and are intentionally excluded from `coverMeshes` so bullets/hitscan pass through while players cannot walk through them. Keep the overhead steel lintel in `coverMeshes`.
5. **PvP State Sync & Friendly Fire (`src/net/pvp.ts`)**:
   - Peer IDs use prefix `cs2lab-`.
   - State packets throttle at `33ms` (~30 Hz); avatar positions snap (instead of lerp) when `distanceToSquared > 350 * 350`.
   - `getHitboxMeshes()` filters out teammates (`avatar.team !== this.localTeam`).
   - Host is authoritative for `checkRoundEnd()` and schedules `startRoundNow()` after `2500ms`.
6. **AWP Scope Speed**:
   - Both `maxSpeed` and `scopedMaxSpeed` are intentionally `145` (user request). Keep `computeSpreadDegrees` checking `scopedMaxSpeed` when scoped so moving accuracy stays consistent if either value changes.
7. **Multi-Stage Reload**:
   - Sequence: muzzle tilts UP → `buildLeftHand()` extends forward to pull & discard old mag → dips for fresh mag & slaps in → gun levels & cycles bolt/slide/charging handle.
   - For AK-47 (`gunModel.rockMag && gunModel.chargingHandle`), the rifle tilts right-side down and the left hand rotates `handRotZ = Math.PI` underneath (**反手拉栓**).
