# Technical Reminder (`cs2training`)

Internal architecture and constants reference for keeping gameplay, physics, rendering, and documentation aligned.

## Project Layout

- `index.html` — UI overlay and `#weapon-select` (includes `karambit`).
- `src/config.ts` — weapon definitions, `BAYS`, `HITBOX_MULTIPLIERS`, and `calculateCs2Damage()`.
- `src/core/keybinds.ts` — 13 remappable actions persisted in `localStorage` under `cs2lab-keybinds-v1`.
- `src/core/input.ts` — keyboard/mouse dispatch including `knife` event on `kb.knife`.
- `src/combat/hitscan.ts` — hitscan raycasting and moving-spread curve (`curveExp`).
- `src/player/movement.ts` — movement physics, AABB collision resolution, slope handling, and step-up.
- `src/player/viewmodel.ts` — PBR first-person weapon models, `buildLeftHand()`, and Doppler Sapphire `buildKarambit()` with `spinPivot`.
- `src/targets/model.ts` & `src/targets/target.ts` — articulated training target rig with synced hitboxes and velocity-driven animations.
- `src/net/pvp.ts` — WebRTC PvP networking and articulated `RemoteAvatar` rig.
- `src/audio/sounds.ts` — synthesized weapon audio (deep AWP synth, metallic Karambit slash).
- `src/main.ts` — game loop, `SHELL_SPECS`, `isMelee` guards, `lastGunId` / `toggleKnife()`, reload keyframes, Karambit horizontal spin & diagonal slash.
- Unused asset on disk: `public/audio/awp-msg.mp3`.

## Current Constants (`src/config.ts`)

### Weapons

| ID | Mag / Reserve | Cycle | Reload | Deploy | Max Speed | Scoped Speed | Base Dmg | Armor Pen | HS Mult | Range Mod | Max Range | Move Spread |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `awp` | 5 / 10 | 1.455s | 3.67s | 1.25s | 145 | 145 | 115 | 0.975 | 4.0 | 0.99 | — | 7.5° (unscoped) |
| `ak47` | 30 / 90 | 0.1s | 2.43s | — | 215 | — | 36 | 0.775 | 4.0 | 0.98 | 1500 | 6.2° |
| `m4a1` | 20 / 60 | 0.1s | 3.07s | — | 225 | — | 38 | 0.70 | 3.48 | 0.94 | 1500 | 5.0° |
| `m4a4` | 30 / 120 | 0.09s | 3.07s | — | 225 | — | 33 | 0.70 | 4.0 | 0.97 | 1500 | 5.3° |
| `deagle` | 7 / 21 | 0.225s | 2.2s | — | 230 | — | 53 | 0.932 | 3.9 | 0.85 | — | 8.5° |
| `karambit` | melee | 0.45s | — | 0.95s | 250 | — | 55 | 0.85 | 1.85 | — | 110 | 0° |

### Hitbox Multipliers & Armor Math

- `head`: `4.0` (overridden by weapon `headshotMultiplier` where applicable)
- `chest`: `1.0`
- `stomach`: `0.88`
- `armLeft` / `armRight`: `0.75`
- `legLeft` / `legRight`: `0.75`
- In `calculateCs2Damage`: when `hasArmor` is true, apply `dmg *= weapon.armorPenetration` uniformly across body parts so `head > chest > stomach > arm = leg` always holds.

### Moving Spread (`src/combat/hitscan.ts`)

- `const curveExp = weapon.auto ? 1.35 : 0.75;`
- Auto rifles use a gentler transition curve (`1.35`) paired with the calibrated `inaccuracyMove` angles (`ak47: 6.2`, `m4a1: 5.0`, `m4a4: 5.3`).

### Bays (`BAYS`)

- `main`: `(0, 64, 0)`
- `peek`: `(1800, 64, 220)`
- `west`: `(-1680, 64, 220)`
- `battle`: `(4400, 64, 220)`
- `pvp`: `(7800, 64, 240)`

Keep `Dust II` deleted.

### Keybinds (`DEFAULT_KEYBINDS` in `src/core/keybinds.ts`)

13 remappable actions persisted to `localStorage` (`cs2lab-keybinds-v1`):
`KeyW`, `KeyS`, `KeyA`, `KeyD`, `ShiftLeft`, `ControlLeft`, `Space`, `KeyR`, `KeyQ`, `KeyX` (`knife` — toggles `karambit` ↔ `lastGunId`), `KeyG`, `KeyF`, `KeyM`.

## Key Subsystems & Invariants

### Karambit Viewmodel & Animation
- **Model (`src/player/viewmodel.ts`)**: `makeSapphireTexture()` marbled blue-violet-cyan finish, `ExtrudeGeometry` curved blade, 3-groove dark-grey handle with red pivot pin, pointed pommel tang ring.
- **Spin (`src/main.ts`)**: Deploy spin rotates horizontally around the Y-axis (`spinPivot.rotation.y`).
- **Guards (`src/main.ts`)**: Keep `SHELL_SPECS.karambit` defined and `isMelee` checks in `fire()` so melee swings never eject casings, consume ammo, or trigger gun recoil/spread.

### Multi-Stage Reload Animation
1. Muzzle tilts up.
2. Left hand (`buildLeftHand()`) extends to grip and discard old mag forward.
3. Left hand dips to grab fresh mag and slaps it into the mag well.
4. Weapon levels and cycles bolt/slide/charging handle.

### Articulated Body Moving Animations
- **Targets (`src/targets/model.ts`, `src/targets/target.ts`)**: `anim: { torso, armLeft, armRight, legLeft, legRight }` pivots with hitboxes nested inside pivots so raycasts match visual pose.
- **Remote PvP Players (`src/net/pvp.ts`)**: Matching `RemoteAvatar` pivot rig driven by velocity; right gun arm stays steadier while aiming.

### Slope Jump Teleport Fix (`src/player/movement.ts`)
- Resolve overlaps using nearest-face minimum penetration (`penMin` vs `penMax`) rather than velocity-only push-out.
- Apply moving-away separation guard so separating contacts do not snap the player backward.
- Run `tryStepUp` **only when grounded** so jumping near a slope/step never snaps the player to a fixed offset.

### Audio (`src/audio/sounds.ts`)
- AWP uses an ultra-deep synth (`48→14 Hz`, `+16 dB` low-shelf).
- Karambit uses a metallic slash synth.

## Repository Notes
- `.git` and `.github` are present in the project root.
- Always run `npm run build` locally (Node is not guaranteed to be on the assistant's default shell `PATH`).
