# CS2 Training Lab (`cs2-awp-training`)

A browser-based Counter-Strike 2 aim trainer, movement sandbox, and peer-to-peer PvP arena built with **TypeScript 5.9.3**, **Vite 7.1.7**, and **Three.js 0.180.0**. Runs with Source-style movement physics, fixed-timestep simulation (`64` / `128` tick), subtick input ordering, CS2-measured recoil tables, articulated hitboxes, tactile game-feel feedback, and WebRTC multiplayer via PeerJS.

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
4. **Practice Weapons & Movement**:
   - Practice counter-strafing (`A`/`D` snap to stop) — the crosshair pulses briefly (`.snap`) the moment you transition to grounded accuracy.
   - Press **`Q`** to cycle weapons, **`X`** to quick-switch Katana, **`I`** to inspect weapons with synchronized audio, and **`R`** to reload.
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
- **6 Weapons with CS2 Recoil, Recovery, Spread & Inspect Animations**
  - **AWP** (`.338 LAPUA`): Bolt-action sniper (`5/10`), dual zoom (`40°` / `15°` 4:3 Hor+), equal scoped & unscoped movement speed (`145 u/s`), deep CS2-style synthesized blast with 4-phase metallic bolt cycle, **`3.4s` inspect** (scope presentation → bolt press-check → side roll).
  - **AK-47** (`7.62 MM`): Full-auto (`30/90`), 600 RPM auto / 500 RPM single-tap, `maxRange: 2000 u`, `inaccuracyMove: 6.2°`, CS2 1.41.9.0 30-bullet cumulative recoil table, **underhand reverse-grip reload pull (反手拉栓)**, **`2.8s` inspect** (wood tilt → banana-mag check → reverse whip → charging-handle peek).
  - **M4A1-S** (`5.56 MM`): Suppressed full-auto (`20/60`), 600 RPM auto / 500 RPM single-tap, `maxRange: 2000 u`, `inaccuracyMove: 5.0°`, CS2 1.41.9.0 20-bullet cumulative recoil table, **`2.7s` inspect** (suppressor sweep → barrel-axis roll → low showcase).
  - **M4A4** (`5.56 MM`): Full-auto (`30/120`), 667 RPM auto / 500 RPM single-tap, `maxRange: 2000 u`, `inaccuracyMove: 5.3°`, CS2 1.41.9.0 30-bullet cumulative recoil table, **`2.6s` inspect** (tactical cant → rear T-charging handle check → vertical barrel-up flip).
  - **Desert Eagle** (`.50 AE`): Heavy semi-auto (`7/21`), `inaccuracyMove: 8.5°`, heavy cumulative kick that rewards paced shots, **`2.6s` inspect** (360° trigger-finger spin → chrome glint → slide press-check).
  - **Katana (武士刀)** (`IAIJUTSU`): Full 5-phase Iaijutsu draw flourish (`1.25s` deploy: coil → unsheath sweep → 360° Kaiten spin → Chiburi flick → left-side sheathed stance with hilt forward), zero spread/recoil, infinite melee ammo:
    - **Uncharged AoE Melee (`LMB`)**: 3-hit repeating combo while holding `LMB` (`Mid-Left → Mid-Right`, `Bottom-Right → Top-Left`, `Overhead vertical chop`), `139°` cleave cone (`ARC_COS = 0.35`), `120 u` range, cover line-of-sight checks, `50` fixed damage to all targets/PvP players in the arc.
    - **Charged `拔刀斬` (`E` → `LMB`)**: Hold `E` for `1.0s` (rooted at `0 u/s` while charging). Once charged, release `E` to move at **`380 u/s`** (base Katana speed is `260 u/s`) with trailing cyan spark motes. Pressing `LMB` resets speed and unleashes a dual slash (Slash 1 immediately, Slash 2 after `500ms`), each firing a flying Blue Sword Qi wave (`500 u/s`, `50` fixed damage regardless of hit part or armor, `1400ms` lifetime).
    - **HUD Charge Progress Bar (`#katana-charge`)**: Glowing electric-blue bar below the crosshair showing live `0–100%` progress while charging (`劍氣蓄力中`), pulsing cyan-white when ready (`拔刀斬就緒 · 按 LMB`).
    - **Inspect (`RMB` or `I`)**: Brief center inspection animation (`1.6s`) with Katana draw audio.
- **Tactile Game-Feel & Juice**
  - **Brass shell floor clinks**: Ejected casings play `audio.shellClink()` on bounce, differentiated for metal skybridges vs. concrete/ground.
  - **Per-target hit-flinch & damage flash**: Non-lethal hits trigger a backward torso flinch and brief white flash (`85ms`) using a dedicated `HIT_FLASH_MAT` swap so **only the hit target** flashes (never mutating shared materials). Remote PvP avatars flinch and briefly pulse scale on hit.
  - **Micro camera roll on heavy shots**: Subtle decaying `camRoll` kick on `camera.rotation.z` (AWP ~`0.45°`, Deagle ~`0.32°`, rifles ~`0.08°`), strictly reset each frame in `Player.syncCamera()` so roll never accumulates.
  - **Katana micro-hitstop & directional slash nudge**: ~`30ms` visual freeze-frame on Katana melee and Sword Qi kills, plus subtle camera nudges matching each slash direction.
  - **Directional damage arc (PvP)**: `#damage-arc` rotates toward the attacker relative to your yaw when you take damage.
  - **Low-ammo cue & dry-fire click**: Subtle warning tick in the last 25% of magazines (`>= 5` rounds) and dry-fire click when pulling the trigger empty.
  - **Counter-strafe crosshair snap cue**: Brief `#crosshair.snap` pulse when transitioning from moving/inaccurate to grounded accuracy.
  - **Camera footfall weight & crosshair fire-bloom**: Subtle vertical camera dip synced to `bobPhase` while moving on the ground (zero aim shift), plus elastic crosshair bloom on firing.
  - **Distance-attenuated PvP shots**: Remote gunfire scales volume and low-pass cutoff by distance from the listener.
  - **Atmospheric VFX & Audio**: Dust puffs and metallic spark streaks on cover hits, muzzle light flash, kill flash vignette, low-HP pulse, killfeed, round banners, elevation badge (`F0`–`F4`), surface-aware footsteps/landing foley, and high-altitude wind ambience in PvP.
- **Viewmodel Animations (`src/player/viewmodel.ts`, `src/main.ts`)**
  - **Multi-Stage Tactical Reload**: Muzzle tilts up → left hand (`buildLeftHand()`) extends to grip and discard old magazine forward → dips to grab a fresh magazine and seats it → weapon levels and cycles bolt/slide/charging handle. **AK-47** tilts right-side down for an underhand reverse-grip pull (**反手拉栓**).
  - **Gun & Katana Inspect**: Pressing `I` plays each weapon's bespoke inspect animation with synchronized metallic foley (`audio.inspect()`), automatically cancelled if you fire, reload, scope, or switch weapons.
  - **Inertia & Sway**: Spring-damped look-lag sway, strafe lean, jump lag, landing bounce, and breathing idle motion.
- **Articulated Body Movement Animations (`src/targets/model.ts`, `src/targets/target.ts`, `src/net/pvp.ts`)**
  - Both training targets and remote PvP players use shoulder-pivoted arms, hip-pivoted legs, and a torso group with **hitboxes parented inside each pivot** so hit registration matches visual pose during movement.
  - Velocity-driven stride cycle blended with strafe side-step flare, torso twist/lean, mid-air jump tuck, landing dip, counter-swinging arms, and idle breathing.
  - Smooth death collapse animation (`rotation.z → π/2`) and automatic target respawn (`700–1200ms` randomized delay).
- **5 Training Bays & 10 Target Modes**
  - **Main Range (`main`)**: `(0, 64, 0)` — fixed, moving, jumping, reaction zone (`2000ms` window), flick (`1500ms` window), and tracking targets.
  - **Peek Bay (`peek`, East Wing)**: `(1800, 64, 220)` — 6 corner peek spots (`close-left/right`, `mid-left/right`, `long-left/right`) with selectable peek styles (`mixed`, `wide`, `jiggle`, `crouch`).
  - **West Bay (`west`, Gap & Elevation Wing)**: `(-1680, 64, 220)` — mid-door sniper gap (`54 u` opening at `Z = -680`) and 3 elevation platforms (`topY: 80, 128, 96`). The two wooden Mid Door panels keep movement collision (`colliders`) while being **bullet-penetrable** (excluded from `coverMeshes`).
  - **Battle Arena (`battle`, Battle Compound)**: `(4400, 64, 220)` — `3600 × 3600 u` symmetrical 3-lane compound with South spawn terrace, Center elevated Control Deck (`Y = 64 u`), West Killhouse CQB lanes, East Sniper Avenue with two towers (`Y = 96 u`), North Command Ridge (`Y = 80 u`), and 14 varied targets.
  - **PvP Arena (`pvp`, Skyline Citadel)**: `(7800, 64, 240)` — expanded **`3600 × 3600 u`** (`X: 6400..10000, Z: -2600..1000`) multi-layer arena with zero bots, 6 vertical elevations, smooth walkable `slopeZ` ramps, framed open shooting windows, floor callout plaques, and ballistic shields/cover on every layer:
    - **Floor 0 (`Y = 0`)**: Courtyard, Blue/Gold spawn bunkers, East Long Alley, West Lurk Alley, and N/S rear flanking rotates.
    - **Site B Deck (`Y = 72`)**: Raised tactical deck in East Long Alley with N/S ramps and crate/shield cover.
    - **Floor 1 (`Y = 144`)**: West/East balconies + Central Skybridge connected by 4 smooth ramps.
    - **Floor 2 (`Y = 288`)**: West & East sniper towers (dual N/S ramps) + Central High Bridge with crouch parapets.
    - **Floor 3 (`Y = 432`)**: 4 corner Overlook decks + North & South High Skywalk Bridges.
    - **Floor 4 (`Y = 576`)**: Central Apex Crow's Nest with 360° sightlines and perimeter cover.
- **Online WebRTC PvP (`src/net/pvp.ts`)**
  - Host or join rooms with a 6-character code (PeerJS 1.5.4 signaling + STUN servers, zero backend server required).
  - Auto-balanced **Blue vs Gold** teams with spawn slots (`TEAM_SPAWNS`), `~30 Hz` state sync (`33ms` interval), live canvas nameplates with HP bars, team-colored shirts, friendly-fire protection, round-win detection, scoreboard (`R1`, Blue vs Gold), and automatic round resets (`2500ms` delay).
  - Includes a **Suicide button** (`#suicide-button`) in the Settings panel to respawn or end/reset a round.
- **15 Customizable Keybinds (`src/core/keybinds.ts`)**
  - Click-to-rebind UI inside the `Tab` Settings panel, auto-clears conflicting bindings, and persists to `localStorage` under `cs2lab-keybinds-v1`.

---

## Controls (Default Keybinds)

| Action | Default Key | `KeybindAction` | 中文 |
| --- | --- | --- | --- |
| Move Forward | `W` | `forward` | 前進 |
| Move Backward | `S` | `backward` | 後退 |
| Move Left | `A` | `left` | 左移 |
| Move Right | `D` | `right` | 右移 |
| Crouch | `L-Ctrl` (also `R-Ctrl`/`C` when default) | `crouch` | 蹲下 |
| Walk (Quiet) | `L-Shift` (also `R-Shift` when default) | `walk` | 靜步 |
| Jump | `Space` | `jump` | 跳躍 |
| Reload | `R` | `reload` | 換彈 |
| Cycle Weapon | `Q` | `weapon` | 切換武器 |
| Quick Switch Katana | `X` | `knife` | 快速切刀（武士刀） |
| Katana Sword Qi Charge | `E` | `charge` | 劍氣蓄力（武士刀） |
| Inspect Weapon | `I` | `inspect` | 檢視武器 |
| Switch Training Bay | `G` | `bay` | 切換訓練區 |
| Reset Stats | `F` | `resetStats` | 重置統計 |
| Mute / Unmute Audio | `M` | `mute` | 靜音 |

Fixed input bindings:
- `LMB`: Fire / Melee AoE Slash / Release Charged `拔刀斬` (hold for auto rifles or 3-hit Katana combo)
- `RMB`: Toggle Scope / Cycle Zoom (AWP: `40°` → `15°` → unscoped) / Inspect Katana
- `Tab`: Open / Close Settings Panel
- `1`–`9`, `0`: Quick-jump to target modes (`fixed`, `moving`, `jumping`, `reaction`, `flick`, `track`, `peek`, `gap`, `elevation`, `battle`)
- `Esc`: Release Pointer Lock

---

## Weapon Stats

| Weapon | Calibre | Mag / Reserve | Cycle (Single) | Reload | Deploy | Inspect | Max Speed | Base Dmg | Armor Pen | HS Mult | Range Mod | Max Range | Stand / Crouch / Move / Jump Spread |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AWP | `.338 LAPUA` | `5 / 10` | `1.455s` | `3.67s` | `1.25s` | `3.4s` | `145` (scoped: `145`) | `115` | `0.975` | `4.0×` | `0.99` | `6000` | `0.03° / 0.02° / 9.5° / 12.0°` (+`7.5°` unscoped) |
| AK-47 | `7.62 MM` | `30 / 90` | `0.100s` (`0.120s`) | `2.43s` | `1.00s` | `2.8s` | `215` | `36` | `0.775` | `4.0×` | `0.98` | `2000` | `0.18° / 0.11° / 6.2° / 9.5°` |
| M4A1-S | `5.56 MM` | `20 / 60` | `0.100s` (`0.120s`) | `3.07s` | `1.13s` | `2.7s` | `225` | `38` | `0.700` | `3.48×` | `0.94` | `2000` | `0.12° / 0.08° / 5.0° / 8.5°` |
| M4A4 | `5.56 MM` | `30 / 120` | `0.090s` (`0.120s`) | `3.07s` | `1.13s` | `2.6s` | `225` | `33` | `0.700` | `4.0×` | `0.97` | `2000` | `0.15° / 0.09° / 5.3° / 9.0°` |
| Deagle | `.50 AE` | `7 / 21` | `0.225s` | `2.20s` | `1.00s` | `2.6s` | `230` | `53` | `0.932` | `3.9×` | `0.85` | `6000` | `0.22° / 0.14° / 8.5° / 10.5°` |
| Katana | `IAIJUTSU` | Melee (`∞`) | `1.050s` | — | `1.25s` | `1.6s` | `260` (charge: `0` / ready: `380`) | `50` | `1.000` | `1.0×` | `1.00` | `700` (melee: `120`) | `0° / 0° / 0° / 0°` |

Moving inaccuracy applies above `CS2.accurateStopSpeed = 5 u/s` using:
- `curveExp = weapon.auto ? 1.35 : 0.75`
- `ratio = clamp((speed - 5) / (effectiveMaxSpeed - 5), 0, 1)`
- `spread += weapon.inaccuracyMove * Math.pow(ratio, curveExp)`

---

## Hitbox Multipliers

| Hitbox | Multiplier | Notes |
| --- | --- | --- |
| `head` | `4.0×` | Overridden by weapon `headshotMultiplier` (`m4a1`: `3.48×`, `deagle`: `3.9×`, `katana`: `1.0×`) |
| `chest` | `1.0×` | Baseline body hit |
| `stomach` | `0.88×` | Higher than limbs, lower than chest |
| `armLeft` / `armRight` | `0.75×` | Matches leg multiplier |
| `legLeft` / `legRight` | `0.75×` | Matches arm multiplier |

When target armor is enabled, final damage is multiplied uniformly by `weapon.armorPenetration` so `head > chest > stomach > arm = leg` always holds.

---

## Project Structure

```text
index.html                  # Boot overlay, HUD, Katana charge bar, damage arc, PvP scoreboard, Settings panel, PeerJS
vite.config.ts              # Vite build config
src/
├── main.ts                 # Game loop, Katana Iaijutsu/Sword Qi/AoE melee, inspect/reload animations, game-feel hooks
├── config.ts               # CS2 constants, weapon defs, recoil tables, HITBOX_MULTIPLIERS, BAYS
├── styles.css              # UI styling, #katana-charge, #crosshair.snap/--bloom, #damage-arc, killfeed & round banners
├── audio/
│   └── sounds.ts           # CS2-style Web Audio shots (distance attenuation), inspect/reload/bolt foley, shell clinks, footsteps, wind
├── combat/
│   └── hitscan.ts          # Moving spread curve, random-disk raycast, cover-first hit checks
├── core/
│   ├── clock.ts            # Fixed-timestep accumulator clock (64 / 128 tick)
│   ├── input.ts            # Pointer Lock, coalesced mouse input, remappable key/inspect/charge events
│   └── keybinds.ts         # 15 keybinds persisted in localStorage (cs2lab-keybinds-v1)
├── net/
│   └── pvp.ts              # WebRTC PeerJS rooms, Blue/Gold teams, round loop, RemoteAvatar rig & hit flinch
├── player/
│   ├── movement.ts         # Source movement, friction/accel, slopes, nearest-face AABB push-out
│   ├── player.ts           # Camera sync (resets rotation.z = 0), view_recoil_tracking (0.45), cumulative recoil pattern
│   ├── viewmodel.ts        # Detailed PBR guns, buildLeftHand(), buildKatana()
│   └── weapon.ts           # Phase state machine (READY/BOLT/RELOAD/DEPLOY/EMPTY), melee infinite ammo
├── targets/
│   ├── behaviors.ts        # Pose generators for all 10 target modes & peek styles
│   ├── model.ts            # Articulated target rig with hitboxes inside shoulder/hip pivots
│   ├── spawner.ts          # Target pool lifecycle and active hitbox list
│   └── target.ts           # Health, respawn, reaction timing, articulated movement, per-target HIT_FLASH_MAT swap
├── ui/
│   └── hud.ts              # HUD stats, FPS, HP bar, crosshair snap/bloom, damage arc, elevation badge, killfeed, keybind UI
└── world/
    ├── arena.ts            # Main range, East Peek Wing, West Gap/Elevation Wing (penetrable Mid Doors)
    ├── battlemap.ts        # 3600×3600 Battle Compound (3 lanes, 14 tactical targets)
    └── pvpmap.ts           # 3600×3600 Skyline Citadel PvP Arena (6 vertical elevations, ramps, windows & ballistic shields)
```

---

## Development

```bash
npm install
npm run dev      # dev server on localhost:5173 (bound to 0.0.0.0)
npm run build    # type-check (tsc --noEmit) + production build to dist/
npm run preview  # preview dist/ on localhost:4173 (bound to 0.0.0.0)
```

---

# CS2 訓練實驗室（繁體中文遊玩指南）

基於 **TypeScript 5.9.3**、**Vite 7.1.7** 與 **Three.js 0.180.0** 打造的瀏覽器端 CS2 練槍、身法與 WebRTC 聯機 PvP 訓練工具。

## 快速上手

1. 本機執行 `npm install && npm run dev`，並使用 **Chrome / Edge** 開啟 `http://localhost:5173`（需要支援 Pointer Lock）。
2. 在開始畫面設定靈敏度與開鏡靈敏度倍率，點擊進入訓練場。
3. 按 **`G`** 切換 5 大訓練區，按 **`1`–`9` / `0`** 快速切換靶模式，按 **`Tab`** 開啟設定面板（可改鍵、調 tick rate、切換護甲與聯機 PvP）。
4. **武器檢視**：按 **`I`** 可播放每把槍的專屬檢視動畫與同步金屬音效（開火、換彈、開鏡或切槍會自動中斷）。
5. **線上 PvP**：在 `Tab` → PvP 輸入名字後建立房間取得 6 碼代碼（或輸入好友代碼加入），支援藍隊 vs 金隊自動平衡與回合制計分。

## 核心特色與更新重點

- **Source 風格移動物理與防穿模**：支援 `64` / `128 tick` 固定時間步與 subtick 輸入排序；修正斜坡跳躍瞬移與斜坡下方穿模問題。
- **6 把武器與實測彈道**：AWP、AK-47、M4A1-S、M4A4、Deagle、Katana（武士刀）。三把步槍 `maxRange: 2000 u`，AK-47 換彈為**反手拉栓**，每把武器皆有專屬檢視動畫與音效。
- **武士刀（Katana）居合玩法**：預設 **`X`** 快速切刀，**`LMB`** 三段近戰範圍揮砍（`139°` 扇形、`120 u`），按住 **`E`** 蓄力 `1.0s` 後可自由以 `380 u/s` 移動，再按 **`LMB`** 斬出二連藍色劍氣拔刀斬（固定 `50` 傷害）。
- **10 項打擊感與操作回饋**：
  - 彈殼落地金屬／混凝土地面清脆彈跳音效。
  - 靶子與 PvP 角色受擊後仰（Hit-Flinch）與白閃（使用獨立 `HIT_FLASH_MAT` 替換，修正擊中一個靶子導致全部一起變白的問題）。
  - 開槍微小鏡頭側傾（`camRoll`），並於 `syncCamera()` 每幀歸零 `rotation.z`，避免視角持續向右傾斜。
  - 武士刀近戰／劍氣擊殺 `~30ms` 微定格（Hitstop）與揮砍方向鏡頭微偏。
  - PvP 受擊方向弧線提示（`#damage-arc`）。
  - 低彈量警示音（彈匣最後 25%）與空彈扣扳機聲。
  - 急停就緒準心脈衝提示（`#crosshair.snap`）與開火準心動態擴張（Bloom）。
  - 接地移動時微幅腳步鏡頭沉降與距離衰減的遠端 PvP 槍聲。
- **多層 PvP 競技場（Skyline Citadel，3600×3600）**：包含 `F0` 庭院、`SITE B` 高台、`F1` 天橋、`F2` 狙擊塔、`F3` 高空棧道、`F4 · APEX` 頂層瞭望台，共 6 個垂直層級，每層皆配置防彈掩體與平滑斜坡。
- **15 個可自訂按鍵**：於 `Tab` 設定面板點擊改鍵，自動儲存於 `localStorage`（`cs2lab-keybinds-v1`）。
