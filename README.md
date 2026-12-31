# CS2 Training Lab (`cs2-awp-training`)

A browser-based Counter-Strike 2 aim trainer, movement sandbox, third-person character animation showcase, and peer-to-peer PvP arena built with **TypeScript 5.9.3**, **Vite 7.1.7**, and **Three.js 0.180.0**. Runs with Source-style movement physics, fixed-timestep simulation (`64` / `128` tick), subtick input ordering, CS2-measured recoil tables, articulated hitboxes, a 34-clip Asteria Winter animation system, dual-hand weapon IK, spring-bone cloth physics, tactile game-feel feedback, and WebRTC multiplayer via PeerJS.

---

## Quick Start Guide

1. **Install & launch locally**:
   ```bash
   npm install
   npm run dev
   ```
   Open `http://localhost:5173` in **Chrome** or **Edge** (Pointer Lock is required for FPS mouse look).
2. **Configure sensitivity & click Start**:
   - Adjust initial **Sensitivity** and **Zoom Sensitivity Ratio** on the boot overlay.
   - Click inside the canvas at any time to re-lock the mouse if you pressed `Esc`.
3. **Choose a Training Bay (`G`) or PvP Room (`Tab`)**:
   - Press **`G`** to cycle between the 5 bays (`main` → `peek` → `west` → `battle` → `pvp`).
   - Toggle individual target modes with **`1`–`9` / `0`** or inside the **`Tab`** Settings panel.
4. **Practice Weapons, Movement & Third-Person View**:
   - Practice counter-strafing (`A`/`D` snap to stop) — the crosshair pulses briefly (`.snap`) the moment you transition to grounded accuracy.
   - Press **`Q`** to cycle weapons, **`I`** to inspect weapons with synchronized audio, **`R`** to reload, **`V`** to toggle First-Person / Third-Person View (TPV), and **`P`** (dev builds) to toggle the Profiler HUD.
5. **Play Online PvP (Zero Server Setup)**:
   - Open **`Tab` → PvP**, enter a player name, and click **Host** to generate a 6-character room code (or enter a friend's code and click **Join**).
   - Teams auto-balance **Blue (South)** vs **Gold (North)** and spawn inside the multi-floor Skyline Citadel arena with automatic round loops.

---

## Features

- **Source-Style Movement Physics (`src/player/movement.ts`)**
  - Fixed-timestep simulation (`FixedClock`, default `64` tick, toggleable to `128` tick) with `dt` clamping up to `250ms` and up to `12` catch-up ticks per frame.
  - Authentic CS2 constants: `gravity = 800`, `jumpVelocity = 301.992889`, `friction = 5.2`, `stopSpeed = 80`, `groundAccelerate = 5.5`, `airAccelerate = 12`, `airWishSpeedCap = 30`, `stepHeight = 18`.
  - Smooth crouch/stand eye interpolation (`64 u` standing, `46 u` crouching, hitbox height `72 u` / `54 u`, half-width `16 u`), headroom check before uncrouching, and quiet walk multiplier (`0.52×`) / crouch multiplier (`0.34×`).
  - **Slope & Under-Ramp Collision Fixes**: Resolves horizontal AABB overlaps using nearest-face minimum penetration (`penMin` vs `penMax`), skips push-out when separating, runs `tryStepUp` only while grounded, and handles `slopeZ` ramps cleanly without teleporting or clipping underneath.
- **5 Firearms with CS2 Recoil, Recovery, Spread & Inspect Animations** *(Katana removed from active `WEAPON_ORDER`)*
  - **AWP** (`.338 LAPUA`): Bolt-action sniper (`5/10`), dual zoom (`40°` / `15°` 4:3 Hor+), equal scoped & unscoped movement speed (`145 u/s`), deep CS2-style synthesized blast with 4-phase metallic bolt cycle, **instant empty-mag scoped reload** (skips empty bolt cycle and snaps `adsBlend = 0` so the weapon enters reload directly), **`3.4s` inspect**.
  - **AK-47** (`7.62 MM`): Full-auto (`30/90`), 600 RPM auto / 500 RPM single-tap, `maxRange: 2000 u`, `inaccuracyMove: 6.2°`, CS2 1.41.9.0 30-bullet cumulative recoil table, **underhand reverse-grip reload pull (反手拉栓)**, **`2.8s` inspect**.
  - **M4A1-S** (`5.56 MM`): Suppressed full-auto (`20/60`), 600 RPM auto / 500 RPM single-tap, `maxRange: 2000 u`, `inaccuracyMove: 5.0°`, CS2 1.41.9.0 20-bullet cumulative recoil table, **`2.7s` inspect**.
  - **M4A4** (`5.56 MM`): Full-auto (`30/120`), 667 RPM auto / 500 RPM single-tap, `maxRange: 2000 u`, `inaccuracyMove: 5.3°`, CS2 1.41.9.0 30-bullet cumulative recoil table, **`2.6s` inspect**.
  - **Desert Eagle** (`.50 AE`): Heavy semi-auto (`7/21`), `inaccuracyMove: 8.5°`, heavy cumulative kick that rewards paced shots, **`2.6s` inspect**.
- **Third-Person Character & 34-Clip Animation System (`src/models/cheyanne.ts`, `src/animation/`)**
  - Uses **`public/models/asteria_winter.glb`** (504 joints, height `1.7848m`, `ASTERIA_SCALE = 40`, rotated `π` to face `-Z`) with 12 native facial expression morph targets (`まばたき`, `笑い`, `じと目`, `怒り`, `困る`, `びっくり`, `照れ`, `あ`, etc.).
  - **34 Animation Clips** (`public/assets/animations/index.json`): 14 locomotion + 7 hit reactions + 7 sniper + 6 rifle.
  - **Shared FP/TP Weapon State Machine (`WeaponAnimator.ts`)**: Runs ahead of `CharacterAnimator` every frame to keep FP viewmodel and TP character poses locked in step.
  - **Dual-Hand Weapon IK (`supportHandIK.ts`)**: Two-bone IK solver with elbow-bend clamps seats the **right hand** onto the pistol grip (`solveRight()`) and the **left hand** onto the forend (`solve()`), with weapons anchored in the right shoulder pocket.
  - **TPV Muzzle Tracer Origin**: In third-person mode, visual bullet tracers start at the 3D weapon muzzle tip (`TP_MUZZLE_OFFSETS`) without changing hitscan ballistics or hit detection.
  - **Secondary Cloth & Hair Physics (`springBones.ts`, `cheyanne.ts`)**: Damped spring chains for hair, bangs, scarf/cape tails, cloak, collar, ribbon, skirt, jacket, top, and chest with floor/thigh clearance clamps.
  - **Foot IK, Locomotion Blending, Hit Reactions & Dev Overlay**: 2D directional strafe blending, foot placement IK, directional hit reactions (`HIT_LIGHT`, `HIT_HEAVY`, `HIT_KNOCKDOWN`, `GET_UP`), stationary test bot in the `main` bay for live hit-reaction testing, and an in-game animation dev panel toggled with `V`.
- **Performance Optimizations & Profiler HUD (`src/effects/pools.ts`, `src/ui/profilerHud.ts`)**
  - Fixed-size object pools for tracers, decals, and dust puffs, plus distance/LOD culling in PvP.
  - Dev-mode **Profiler HUD (`P` key)** showing FPS, frame times, draw calls, triangles, active animators, `avgStepMs`, LOD counts, and pool usage.
- **Tactile Game-Feel & Juice**
  - Brass shell floor clinks differentiated for metal skybridges vs. concrete/ground.
  - Per-target hit-flinch & white damage flash via dedicated `HIT_FLASH_MAT` swap (never mutating shared materials).
  - Micro camera roll on heavy shots (`camRoll`, reset each frame in `Player.syncCamera()`).
  - Directional damage arc (`#damage-arc`), low-ammo cue, dry-fire click, counter-strafe crosshair `.snap` pulse, fire-bloom, camera footfall dip, distance-attenuated remote PvP gunfire, kill flash, killfeed, round banners, elevation badge (`F0`–`F4`), and high-altitude wind ambience.
- **Viewmodel Animations (`src/player/viewmodel.ts`, `src/main.ts`)**
  - Multi-stage tactical reloads (including AK-47 **反手拉栓**), per-weapon inspect animations synced with `audio.inspect()`, spring-damped look-lag sway, strafe lean, and breathing idle motion.
- **5 Training Bays & 10 Target Modes**
  - **Main Range (`main`)**: `(0, 64, 0)` — fixed, moving, jumping, reaction (`2000ms`), flick (`1500ms`), tracking targets, plus the stationary test bot (`(0, 0, -260)`).
  - **Peek Bay (`peek`, East Wing)**: `(1800, 64, 220)` — 6 corner peek spots (`mixed`, `wide`, `jiggle`, `crouch`).
  - **West Bay (`west`, Gap & Elevation Wing)**: `(-1680, 64, 220)` — mid-door sniper gap (`54 u`, bullet-penetrable wooden doors) and 3 elevation platforms (`topY: 80, 128, 96`).
  - **Battle Arena (`battle`, Battle Compound)**: `(4400, 64, 220)` — `3600 × 3600 u` symmetrical 3-lane compound with 14 tactical targets.
  - **PvP Arena (`pvp`, Skyline Citadel)**: `(7800, 64, 240)` — `3600 × 3600 u` multi-layer arena with 6 vertical elevations (`F0`, `Site B`, `F1`–`F4`), smooth `slopeZ` ramps, framed windows, callout plaques, and ballistic shields.
- **Online WebRTC PvP (`src/net/pvp.ts`)**
  - Host or join rooms with a 6-character code (PeerJS 1.5.4 signaling + STUN servers, zero backend required).
  - Auto-balanced **Blue vs Gold** teams, `~30 Hz` state sync (`33ms`), canvas nameplates with HP bars, friendly-fire protection, round-win detection, scoreboard, and automatic round resets (`2500ms` delay).
- **Customizable Keybinds (`src/core/keybinds.ts`)**
  - Click-to-rebind UI inside the `Tab` Settings panel, persisted to `localStorage` under `cs2lab-keybinds-v1`.

---

## Controls (Default Keybinds)

| Action | Default Key | Binding / Handler | 中文 |
| --- | --- | --- | --- |
| Move Forward | `W` | `forward` | 前進 |
| Move Backward | `S` | `backward` | 後退 |
| Move Left | `A` | `left` | 左移 |
| Move Right | `D` | `right` | 右移 |
| Crouch | `L-Ctrl` | `crouch` | 蹲下 |
| Walk (Quiet) | `L-Shift` | `walk` | 靜步 |
| Jump | `Space` | `jump` | 跳躍 |
| Reload | `R` | `reload` | 換彈 |
| Cycle Weapon | `Q` | `weapon` | 切換武器 |
| Inspect Weapon | `I` | `inspect` | 檢視武器 |
| Switch Training Bay | `G` | `bay` | 切換訓練區 |
| Reset Stats | `F` | `resetStats` | 重置統計 |
| Mute / Unmute Audio | `M` | `mute` | 靜音 |
| Toggle Third-Person View | `V` | fixed (`main.ts`) | 切換第三人稱視角 (TPV) |
| Toggle Profiler HUD (dev) | `P` | fixed (`main.ts`) | 切換效能監控面板 |

Fixed input bindings:
- `LMB`: Fire (hold for auto rifles)
- `RMB`: Toggle Scope / Cycle Zoom (AWP: `40°` → `15°` → unscoped)
- `Tab`: Open / Close Settings Panel
- `1`–`9`, `0`: Quick-jump to target modes (`fixed`, `moving`, `jumping`, `reaction`, `flick`, `track`, `peek`, `gap`, `elevation`, `battle`)
- `Esc`: Release Pointer Lock

*(Note: `knife` (`KeyX`) and `charge` (`KeyE`) remain defined in `src/core/keybinds.ts` as legacy slots, though Katana handlers are currently removed in `src/main.ts`.)*

---

## Weapon Stats

| Weapon | Calibre | Mag / Reserve | Cycle (Single) | Reload | Deploy | Inspect | Max Speed | Base Dmg | Armor Pen | HS Mult | Range Mod | Max Range | Stand / Crouch / Move / Jump Spread |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AWP | `.338 LAPUA` | `5 / 10` | `1.455s` | `3.67s` | `1.25s` | `3.4s` | `145` (scoped: `145`) | `115` | `0.975` | `4.0×` | `0.99` | `6000` | `0.03° / 0.02° / 9.5° / 12.0°` (+`7.5°` unscoped) |
| AK-47 | `7.62 MM` | `30 / 90` | `0.100s` (`0.120s`) | `2.43s` | `1.00s` | `2.8s` | `215` | `36` | `0.775` | `4.0×` | `0.98` | `2000` | `0.18° / 0.11° / 6.2° / 9.5°` |
| M4A1-S | `5.56 MM` | `20 / 60` | `0.100s` (`0.120s`) | `3.07s` | `1.13s` | `2.7s` | `225` | `38` | `0.700` | `3.48×` | `0.94` | `2000` | `0.12° / 0.08° / 5.0° / 8.5°` |
| M4A4 | `5.56 MM` | `30 / 120` | `0.090s` (`0.120s`) | `3.07s` | `1.13s` | `2.6s` | `225` | `33` | `0.700` | `4.0×` | `0.97` | `2000` | `0.15° / 0.09° / 5.3° / 9.0°` |
| Deagle | `.50 AE` | `7 / 21` | `0.225s` | `2.20s` | `1.00s` | `2.6s` | `230` | `53` | `0.932` | `3.9×` | `0.85` | `6000` | `0.22° / 0.14° / 8.5° / 10.5°` |

Moving inaccuracy applies above `CS2.accurateStopSpeed = 5 u/s` using:
- `curveExp = weapon.auto ? 1.35 : 0.75`
- `ratio = clamp((speed - 5) / (effectiveMaxSpeed - 5), 0, 1)`
- `spread += weapon.inaccuracyMove * Math.pow(ratio, curveExp)`

---

## Hitbox Multipliers

| Hitbox | Multiplier | Notes |
| --- | --- | --- |
| `head` | `4.0×` | Overridden by weapon `headshotMultiplier` (`m4a1`: `3.48×`, `deagle`: `3.9×`) |
| `chest` | `1.0×` | Baseline body hit |
| `stomach` | `0.88×` | Higher than limbs, lower than chest |
| `armLeft` / `armRight` | `0.75×` | Matches leg multiplier |
| `legLeft` / `legRight` | `0.75×` | Matches arm multiplier |

When target armor is enabled, final damage is multiplied uniformly by `weapon.armorPenetration` so `head > chest > stomach > arm = leg` always holds.

---

## Project Structure

```text
index.html                         # Boot overlay, HUD, damage arc, PvP scoreboard, Settings panel, PeerJS
vite.config.ts                     # Vite build config
public/
├── models/asteria_winter.glb      # Asteria Winter rigged character (504 joints, height 1.7848m)
└── assets/animations/             # 34 clip JSONs + index.json manifest
scripts/
└── stress_test_animator.mjs       # Node stress test for CharacterAnimator (34 real clips)
tools/
├── generate_procedural_clips.mjs  # Procedural clip generator (19 locomotion & hit clips)
├── generate_manual_clips.mjs      # Manual pose clip generator (sniper/rifle/knockdown/get_up)
└── manual_poses.json              # Authored manual pose definitions
src/
├── main.ts                        # Game loop, FPV/TPV switching, dual-hand IK wiring, TPV muzzle tracers, test bot
├── config.ts                      # CS2 constants, 5 weapons, recoil tables, HITBOX_MULTIPLIERS, BAYS
├── styles.css                     # UI styling, #crosshair.snap/--bloom, #damage-arc, killfeed & round banners
├── animation/
│   ├── CharacterAnimator.ts       # Main character animation controller & additive upper-body blending
│   ├── WeaponAnimator.ts          # Shared FP/TP weapon state machine & recoil/sway outputs
│   ├── supportHandIK.ts           # Dual-hand two-bone IK (solve: left forend, solveRight: right pistol grip)
│   ├── footIK.ts                  # Grounded foot placement IK
│   ├── locomotionBlend.ts         # 2D directional strafe & locomotion blending
│   ├── hitReactions.ts            # Directional hit flinch, heavy stagger, knockdown/get-up
│   ├── springBones.ts             # Secondary spring-damper physics for hair/scarf/cloth
│   ├── proceduralLayer.ts         # Procedural additive motion layer
│   ├── cameraCoupling.ts          # Camera pitch/yaw coupling helpers
│   ├── stateMachine.ts            # Animation state machine
│   ├── clipContract.ts            # 34-clip contract definitions & unit constants
│   ├── clipLoader.ts              # Runtime JSON clip loader reading index.json
│   ├── devPanel.ts                # In-game TPV animation overlay panel
│   └── index.ts                   # Barrel exports
├── audio/
│   └── sounds.ts                  # CS2-style Web Audio shots, inspect/reload/bolt foley, shell clinks, footsteps, wind
├── combat/
│   └── hitscan.ts                 # Moving spread curve, random-disk raycast, cover-first hit checks
├── core/
│   ├── clock.ts                   # Fixed-timestep accumulator clock (64 / 128 tick)
│   ├── input.ts                   # Pointer Lock, coalesced mouse input, remappable key events
│   └── keybinds.ts                # Keybinds persisted in localStorage (cs2lab-keybinds-v1)
├── effects/
│   └── pools.ts                   # Fixed-size object pools (tracers, decals, dust puffs)
├── hitboxes/
│   ├── characterHitboxSpec.ts     # Character hitbox definitions
│   └── characterHitboxes.ts       # Hitbox rig builder
├── models/
│   └── cheyanne.ts                # Asteria Winter loader, composable pose pipeline, TP weapon meshes, morph expressions
├── net/
│   └── pvp.ts                     # WebRTC PeerJS rooms, Blue/Gold teams, round loop, LOD culling, RemoteAvatar
├── player/
│   ├── movement.ts                # Source movement, friction/accel, slopes, nearest-face AABB push-out
│   ├── player.ts                  # Camera sync (resets rotation.z = 0), view_recoil_tracking (0.45), cumulative recoil
│   ├── viewmodel.ts               # Detailed PBR guns, buildLeftHand()/buildRightHand(), applyViewmodelWeaponPose()
│   └── weapon.ts                  # Phase state machine (READY/BOLT/RELOAD/DEPLOY/EMPTY), empty-mag AWP bolt skip
├── targets/
│   ├── behaviors.ts               # Pose generators for all 10 target modes & peek styles
│   ├── model.ts                   # Articulated target rig with hitboxes inside shoulder/hip pivots
│   ├── spawner.ts                 # Target pool lifecycle and active hitbox list
│   └── target.ts                  # Health, respawn, reaction timing, articulated movement, per-target HIT_FLASH_MAT swap
├── ui/
│   ├── hud.ts                     # HUD stats, FPS, HP bar, crosshair snap/bloom, damage arc, elevation badge, killfeed
│   └── profilerHud.ts             # Dev-mode Profiler HUD (P key)
└── world/
    ├── arena.ts                   # Main range, East Peek Wing, West Gap/Elevation Wing (penetrable Mid Doors)
    ├── battlemap.ts               # 3600×3600 Battle Compound (3 lanes, 14 tactical targets)
    └── pvpmap.ts                  # 3600×3600 Skyline Citadel PvP Arena (6 vertical elevations, ramps, windows & shields)
```

---

## Development & Verification

```bash
npm install
npm run dev                            # dev server on localhost:5173 (bound to 0.0.0.0)
npm run build                          # type-check (tsc --noEmit) + production build to dist/
npm run preview                        # preview dist/ on localhost:4173 (bound to 0.0.0.0)
node scripts/stress_test_animator.mjs  # verify 34-clip CharacterAnimator stress test
```

---

# CS2 訓練實驗室（繁體中文遊玩指南）

基於 **TypeScript 5.9.3**、**Vite 7.1.7** 與 **Three.js 0.180.0** 打造的瀏覽器端 CS2 練槍、身法、第三人稱角色動畫展示與 WebRTC 聯機 PvP 訓練工具。

## 快速上手

1. 本機執行 `npm install && npm run dev`，並使用 **Chrome / Edge** 開啟 `http://localhost:5173`（需要支援 Pointer Lock）。
2. 在開始畫面設定靈敏度與開鏡靈敏度倍率，點擊進入訓練場。
3. 按 **`G`** 切換 5 大訓練區，按 **`1`–`9` / `0`** 快速切換靶模式，按 **`Tab`** 開啟設定面板（可改鍵、調 tick rate、切換護甲與聯機 PvP）。
4. **第三人稱與監控**：按 **`V`** 切換第三人稱視角（TPV，同時開啟角色動畫除錯面板），開發模式下按 **`P`** 切換效能監控 HUD。
5. **武器檢視**：按 **`I`** 可播放每把槍的專屬檢視動畫與同步金屬音效（開火、換彈、開鏡或切槍會自動中斷）。
6. **線上 PvP**：在 `Tab` → PvP 輸入名字後建立房間取得 6 碼代碼（或輸入好友代碼加入），支援藍隊 vs 金隊自動平衡與回合制計分。

## 核心特色

- **Source 風格移動物理與防穿模**：支援 `64` / `128 tick` 固定時間步與 subtick 輸入排序；修正斜坡跳躍瞬移與斜坡下方穿模問題。
- **5 把實測彈道槍械**（已移除武士刀）：AWP、AK-47、M4A1-S、M4A4、Deagle。AWP 開鏡打空最後一發會跳過空倉拉栓直接進入換彈；AK-47 換彈為**反手拉栓**。
- **Asteria Winter 第三人稱與 34 動作系統**：載入 `public/models/asteria_winter.glb`（504 骨骼、12 組原生表情 morph），具備共享 FP/TP `WeaponAnimator`、雙手 IK（左手托護木／右手握握把）、布料與頭髮彈簧物理、受擊方向反應與 `main` 區固定測試機器人。
- **第三人稱槍口彈道線**：TPV 模式下視覺彈道線從 3D 槍口射出，不改變 hitscan 彈道與命中判定。
- **效能優化**：固定大小物件池（彈道線、彈孔、煙塵）、PvP LOD 剔除與 `P` 鍵 Profiler HUD。
- **多層 PvP 競技場（Skyline Citadel，3600×3600）**：包含 `F0` 庭院、`SITE B` 高台、`F1` 天橋、`F2` 狙擊塔、`F3` 高空棧道、`F4 · APEX` 頂層瞭望台，共 6 個垂直層級與平滑斜坡。
