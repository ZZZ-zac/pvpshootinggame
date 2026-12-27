# CS2 Training Lab (`cs2-awp-training`)

A browser-based Counter-Strike 2 aim trainer, movement sandbox, and peer-to-peer PvP arena built with **TypeScript 5.9.3**, **Vite 7.1.7**, and **Three.js 0.180.0**. Runs with Source-style movement physics, fixed-timestep simulation (`64` / `128` tick), subtick input ordering, CS2-measured recoil tables, articulated hitboxes, and WebRTC multiplayer via PeerJS.

---

## Features

- **Source-Style Movement Physics (`src/player/movement.ts`)**
  - Fixed-timestep simulation (`FixedClock`, default `64` tick, toggleable to `128` tick) with `dt` clamping up to `250ms` and up to `12` catch-up ticks per frame.
  - Authentic CS2 constants: `gravity = 800`, `jumpVelocity = 301.992889`, `friction = 5.2`, `stopSpeed = 80`, `groundAccelerate = 5.5`, `airAccelerate = 12`, `airWishSpeedCap = 30`, `stepHeight = 18`.
  - Smooth crouch/stand eye interpolation (`64 u` standing, `46 u` crouching, hitbox height `72 u` / `54 u`, half-width `16 u`), headroom check before uncrouching, and quiet walk multiplier (`0.52×`) / crouch multiplier (`0.34×`).
  - **Slope & Jump Anti-Teleport Collision**: Resolves horizontal AABB overlaps using nearest-face minimum penetration (`penMin` vs `penMax`), skips push-out when separating (`wasOverlappingX/Z` moving-away guard), and runs `tryStepUp` only while grounded so jumping on ramps never snaps or teleports the player across slabs.
- **6 Weapons with CS2 Recoil, Recovery & Spread**
  - **AWP** (`.338 LAPUA`): Bolt-action sniper (`5/10`), dual zoom (`40°` / `15°` 4:3 Hor+), equal scoped & unscoped movement speed (`145 u/s`), deep CS2-style synthesized blast with 4-phase metallic bolt cycle.
  - **AK-47** (`7.62 MM`): Full-auto (`30/90`), 600 RPM auto / 500 RPM single-tap, `maxRange: 1500 u`, `inaccuracyMove: 6.2°`, CS2 1.41.9.0 30-bullet cumulative recoil table, **underhand reverse-grip reload pull (反手拉栓)**.
  - **M4A1-S** (`5.56 MM`): Suppressed full-auto (`20/60`), 600 RPM auto / 500 RPM single-tap, `maxRange: 1500 u`, `inaccuracyMove: 5.0°`, CS2 1.41.9.0 20-bullet cumulative recoil table.
  - **M4A4** (`5.56 MM`): Full-auto (`30/120`), 667 RPM auto / 500 RPM single-tap, `maxRange: 1500 u`, `inaccuracyMove: 5.3°`, CS2 1.41.9.0 30-bullet cumulative recoil table.
  - **Desert Eagle** (`.50 AE`): Heavy semi-auto (`7/21`), `inaccuracyMove: 8.5°`, heavy cumulative kick that rewards paced shots.
  - **Katana (武士刀)** (`IAIJUTSU`): Full 5-phase Iaijutsu draw flourish (`1.25s` deploy: coil → unsheath sweep → 360° Kaiten spin → Chiburi flick → left-side sheathed stance with hilt forward), zero spread/recoil, infinite melee ammo (`Weapon.fire()` does not decrement ammo for melee):
    - **Uncharged AoE Melee (`LMB`)**: 3-hit repeating combo while holding `LMB` (`Mid-Left → Mid-Right`, `Bottom-Right → Top-Left`, `Overhead vertical chop`), `139°` cleave cone (`ARC_COS = 0.35`), `120 u` range, cover line-of-sight checks, `50` fixed damage to all targets/PvP players in the arc.
    - **Charged `拔刀斬` (`E` → `LMB`)**: Hold dedicated charge key (`charge`, default `KeyE`, remappable) for `1.0s`. Movement is rooted (`0 u/s`) while charging and boosted to `380 u/s` once charged (release `E` to keep the boost). Base Katana speed is `260 u/s`. Pressing `LMB` resets speed to `260 u/s` and unleashes a dual slash (Slash 1 immediately, Slash 2 after `500ms`), each firing a flying Blue Sword Qi wave (`500 u/s`, `50` fixed damage regardless of hit part or armor, `1400ms` lifetime).
    - **HUD Charge Progress Bar (`#katana-charge`)**: Glowing electric-blue bar below the crosshair showing live `0–100%` progress while charging (`劍氣蓄力中`), pulsing cyan-white when ready (`拔刀斬就緒 · 按 LMB`).
    - **Inspect (`RMB`)**: Brief center inspection animation with Katana draw audio.
- **Viewmodel Animations (`src/player/viewmodel.ts`, `src/main.ts`)**
  - **Multi-Stage Tactical Reload**: Muzzle tilts up → left hand (`buildLeftHand()`) extends to grip and discard old magazine forward → dips to grab a fresh magazine and seats it → weapon levels and cycles bolt/slide/charging handle. **AK-47** tilts right-side down so the left hand reaches underneath (`handRotZ = Math.PI`) for an underhand reverse-grip pull (**反手拉栓**).
  - **Katana Flourish & Sheath**: 5-phase switch flourish before tucking into the left-side sheathed stance, charged pull-back jitter, dual-slash `拔刀斬`, and 3-hit repeating melee combo.
  - **Shell Ejection**: Configured per weapon (`SHELL_SPECS`, safely guarded for melee).
- **Articulated Body Moving Animations (`src/targets/model.ts`, `src/targets/target.ts`, `src/net/pvp.ts`)**
  - Both training targets and remote PvP players use shoulder-pivoted arms, hip-pivoted legs, and a torso group with **hitboxes parented inside each pivot** so hit registration matches visual pose during movement.
  - Velocity-driven stride cycle, counter-swinging arms (PvP right gun arm swings dampened to `0.25×` for aim stability), torso bob, subtle strafe lean, and idle breathing when stationary.
  - Smooth death collapse animation (`rotation.z → π/2`) and automatic target respawn (`700–1200ms` randomized delay).
- **5 Training Bays & 10 Target Modes**
  - **Main Range (`main`)**: `(0, 64, 0)` — fixed, moving, jumping, reaction zone (`2000ms` window), flick (`1500ms` window), and tracking targets (plus long-range sightline).
  - **Peek Bay (`peek`, East Wing)**: `(1800, 64, 220)` — 6 corner peek spots (`close-left/right`, `mid-left/right`, `long-left/right`) with selectable peek styles (`mixed`, `wide`, `jiggle`, `crouch`).
  - **West Bay (`west`, Gap & Elevation Wing)**: `(-1680, 64, 220)` — mid-door sniper gap (`54 u` opening at `Z = -680`) and 3 elevation platforms (`topY: 80, 128, 96`). The two wooden Mid Door panels keep movement collision (`colliders`) while being **bullet-penetrable** (excluded from `coverMeshes`); the overhead steel lintel remains solid.
  - **Battle Arena (`battle`, Battle Compound)**: `(4400, 64, 220)` — `3600 × 3600 u` symmetrical 3-lane compound with South spawn terrace, Center elevated Control Deck (`Y = 64 u`) + 4 shipping containers, West Killhouse CQB lanes, East Sniper Avenue with two towers (`Y = 96 u`), North Command Ridge (`Y = 80 u`), and 14 varied targets (`sniper`, `strafe`, `peek`, `jump`, `runner`).
  - **PvP Arena (`pvp`, Skyline Citadel)**: `(7800, 64, 240)` — dedicated `2400 × 2400 u` multi-floor arena (`X: 6600..9000, Z: -2000..400`) with zero bots:
    - **Floor 0 (`Y = 0`)**: North/South spawn bunkers with framed doorways & windows, steel pillars, jersey crouch barriers (`44 u`), L-shaped tactical barriers (`92 u`), and crate stacks.
    - **Floor 1 (`Y = 144`)**: West/East balconies + Central Skybridge connected by 4 smooth walkable ramps (`slopeZ`).
    - **Floor 2 (`Y = 288`)**: West & East sniper towers with wide framed windows connected by ramps from Floor 1.
- **Online WebRTC PvP (`src/net/pvp.ts`)**
  - Host or join rooms with a 6-character code (PeerJS 1.5.4 signaling + STUN servers, zero backend server required).
  - Auto-balanced **Blue vs Gold** teams with spawn slots (`TEAM_SPAWNS`), `~30 Hz` state sync (`33ms` interval), live canvas nameplates with HP bars, team-colored shirts, round-win detection, scoreboard (`R1`, Blue vs Gold), and automatic round resets (`2500ms` delay).
  - Includes a **Suicide button** (`#suicide-button`) in the Settings panel to respawn or end/reset a round.
- **Hitbox Damage Hierarchy & Armor Math (`src/config.ts`)**
  - `head (4.0×, weapon-overridden) > chest (1.0×) > stomach (0.88×) > armLeft/armRight (0.75×) = legLeft/legRight (0.75×)`.
  - Uniform armor penetration: when target armor is enabled, final damage is multiplied by `weapon.armorPenetration` uniformly across all body parts so the hierarchy always holds.
  - Distance falloff: `Math.pow(weapon.rangeModifier, distance / 500)`.
- **HUD, Stats & CS2-Style Metallic Audio (`src/ui/hud.ts`, `src/audio/sounds.ts`)**
  - Live FPS counter, session timer, score, streak, kills, shots, accuracy, reaction time, best reaction time, per-mode kill counters inside the Settings panel, HP bar, Katana charge bar (`#katana-charge`), crosshair, hitmarker, damage feed, and scope overlay.
  - Web Audio procedural synthesis routed through a `DynamicsCompressorNode` (`-12 dB` threshold, `8:1` ratio) with layered per-weapon shot profiles (muzzle blast + low-shelf boom + supersonic crack + sub-bass drop + low-mid body + mechanical action clack + arena echo tail), steel-on-steel `metalClink()` & gritty `metalScrape()` foley (eliminating soft water-droplet sweeps), per-weapon `bolt()` / `reload()` sequences, headshot "dink", auto-reload audio synced when `infiniteAmmo` empties a mag, `AudioContext.resume()` guard inside `reload()`, 4-beat `katanaDraw()`, and `katanaChargeReady()` chime.
- **14 Customizable Keybinds (`src/core/keybinds.ts`)**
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

| Weapon | Calibre | Mag / Reserve | Cycle (Single) | Reload | Deploy | Max Speed | Base Dmg | Armor Pen | HS Mult | Range Mod | Max Range | Stand / Crouch / Move / Jump Spread |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AWP | `.338 LAPUA` | `5 / 10` | `1.455s` | `3.67s` | `1.25s` | `145` (scoped: `145`) | `115` | `0.975` | `4.0×` | `0.99` | `6000` | `0.03° / 0.02° / 9.5° / 12.0°` (+`7.5°` unscoped) |
| AK-47 | `7.62 MM` | `30 / 90` | `0.100s` (`0.120s`) | `2.43s` | `1.00s` | `215` | `36` | `0.775` | `4.0×` | `0.98` | `1500` | `0.18° / 0.11° / 6.2° / 9.5°` |
| M4A1-S | `5.56 MM` | `20 / 60` | `0.100s` (`0.120s`) | `3.07s` | `1.13s` | `225` | `38` | `0.700` | `3.48×` | `0.94` | `1500` | `0.12° / 0.08° / 5.0° / 8.5°` |
| M4A4 | `5.56 MM` | `30 / 120` | `0.090s` (`0.120s`) | `3.07s` | `1.13s` | `225` | `33` | `0.700` | `4.0×` | `0.97` | `1500` | `0.15° / 0.09° / 5.3° / 9.0°` |
| Deagle | `.50 AE` | `7 / 21` | `0.225s` | `2.20s` | `1.00s` | `230` | `53` | `0.932` | `3.9×` | `0.85` | `6000` | `0.22° / 0.14° / 8.5° / 10.5°` |
| Katana | `IAIJUTSU` | Melee (`∞`) | `1.050s` | — | `1.25s` | `260` (charge: `0` / ready: `380`) | `50` | `1.000` | `1.0×` | `1.00` | `700` (melee: `120`) | `0° / 0° / 0° / 0°` |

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

---

## Project Structure

```text
index.html                  # Boot overlay, HUD, Katana charge bar, PvP scoreboard, Settings panel, PeerJS
vite.config.ts              # Vite build config
src/
├── main.ts                 # Game loop, Katana Iaijutsu/Sword Qi/AoE melee, AK underhand reload, audio sync
├── config.ts               # CS2 constants, weapon defs, recoil tables, HITBOX_MULTIPLIERS, BAYS
├── styles.css              # UI styling including glowing electric-blue #katana-charge bar
├── audio/
│   └── sounds.ts           # CS2-style Web Audio shots, metallic clink/scrape bolt/reload, Katana foley
├── combat/
│   └── hitscan.ts          # Moving spread curve, random-disk raycast, cover-first hit checks
├── core/
│   ├── clock.ts            # Fixed-timestep accumulator clock (64 / 128 tick)
│   ├── input.ts            # Pointer Lock, coalesced mouse input, remappable key & charge events
│   └── keybinds.ts         # 14 keybinds persisted in localStorage (cs2lab-keybinds-v1)
├── net/
│   └── pvp.ts              # WebRTC PeerJS rooms, Blue/Gold teams, round loop, RemoteAvatar rig
├── player/
│   ├── movement.ts         # Source movement, friction/accel, slopes, nearest-face AABB push-out
│   ├── player.ts           # Camera sync, view_recoil_tracking (0.45), cumulative recoil pattern
│   ├── viewmodel.ts        # Detailed PBR guns, buildLeftHand(), buildKatana()
│   └── weapon.ts           # Phase state machine (READY/BOLT/RELOAD/DEPLOY/EMPTY), melee infinite ammo
├── targets/
│   ├── behaviors.ts        # Pose generators for all 10 target modes & peek styles
│   ├── model.ts            # Articulated target rig with hitboxes inside shoulder/hip pivots
│   ├── spawner.ts          # Target lifecycle and active hitbox list
│   └── target.ts           # Health, respawn, reaction timing, velocity-driven body animation
├── ui/
│   └── hud.ts              # HUD updates, Katana charge bar state, settings bindings, keybind rebind UI
└── world/
    ├── arena.ts            # Main range, East Peek Wing, West Gap/Elevation Wing (penetrable Mid Doors)
    ├── battlemap.ts        # 3600×3600 Battle Compound (3 lanes, 14 tactical targets)
    └── pvpmap.ts           # 2400×2400 multi-floor Skyline Citadel PvP Arena (ramps & windows)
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

# CS2 訓練實驗室（繁體中文詳細說明）

基於 **TypeScript 5.9.3**、**Vite 7.1.7** 與 **Three.js 0.180.0** 打造的瀏覽器端 CS2 練槍、身法與 WebRTC 聯機 PvP 訓練工具。

## 核心特色

- **Source 風格移動物理**：支援 `64` / `128 tick` 固定時間步與 subtick 輸入排序；完整實作摩擦（`5.2`）、急停速度（`80`）、地面加速（`5.5`）、空中加速（`12`）、靜步（`0.52×`）、蹲下（`0.34×`）與平滑蹲起視角（`64 u ↔ 46 u`）。
- **斜坡跳躍防瞬移修復**：採用最近面最小穿透推出（`penMin` vs `penMax`）、遠離方向分離保護（`wasOverlappingX/Z`），以及僅在接地時執行 `tryStepUp`，徹底解決斜坡起跳瞬移問題。
- **6 把武器與實測彈道**：
  - **AWP**：開鏡與未開鏡移動速度一致（皆為 `145 u/s`），雙倍率縮放（`40°` / `15°`），CS2 風格超低頻合成槍聲與四段金屬拉栓音效。
  - **AK-47 / M4A1-S / M4A4**：內建 CS2 1.41.9.0 實測累積後座力表、`maxRange: 1500 u`，移動/未停穩散布分別為 `6.2°` / `5.0°` / `5.3°`，自動步槍過渡曲線指數 `curveExp = 1.35`；**AK-47 換彈採用反手拉栓動作**。
  - **Desert Eagle**：半自動高威力手槍，移動散布 `8.5°`。
  - **Katana（武士刀）**：取代爪子刀，預設 `X` 鍵快速切換；切刀包含五段居合展開（360° 旋刀＋振血）後收刀至左側（刀柄向前，`deployTime: 1.25s`）。
    - **近戰範圍揮砍（未蓄力 `LMB`）**：按住左鍵循環三段揮砍（左中→右中、右下→左上、由上往下劈斬），前方約 `139°` 扇形、`120 u` 範圍傷害（AoE，含掩體阻擋判定），固定 `50` 傷害。
    - **蓄力拔刀斬（`E` 蓄力 `1.0s` → `LMB`）**：蓄力期間定身（`0 u/s`），完成後可鬆開 `E` 並獲得 `380 u/s` 高速移動（基礎持刀 `260 u/s`）；按下 `LMB` 重置移速並斬出二連拔刀斬，各發射一道藍色劍氣（`500 u/s`，無視部位與護甲固定 `50` 傷害）。
    - **HUD 蓄力進度條（`#katana-charge`）**：位於準心下方，顯示藍光漸層 `0–100%` 進度與就緒脈衝狀態。
    - 修復拔刀斬後武士刀因彈藥歸零鎖死的問題（`Weapon.fire()` 對近戰武器不扣彈藥）。
- **多階段換彈與 CS2 金屬音效**：槍口抬起 → 左手向前拔出並丟棄舊彈匣 → 下探抓取新彈匣並拍入 → 放平槍身拉栓/拉機柄（AK-47 為反手拉栓）。`src/audio/sounds.ts` 使用高通非諧波金屬碰撞（`metalClink()`）與低 Q 摩擦雜訊（`metalScrape()`）取代水滴感掃頻，並修復 `infiniteAmmo` 自動換彈無聲與 `AudioContext` 暫停問題。
- **西翼中門可穿牆射擊**：兩扇木門保留移動碰撞（`colliders`），但移出 `coverMeshes`，子彈可穿透木門擊中門後窄縫狙擊靶（上方金屬門楣維持阻擋）。
- **角色與靶子身體移動動畫**：靶子與 PvP 遠端角色皆採用肩/髖關節 pivot 骨架，並將命中盒綁定在各關節內，確保視覺與命中判定完全同步。
- **5 大訓練區與 10 種靶模式**：主射擊場（`main`）、東翼探頭區（`peek`）、西翼窄縫／高台區（`west`）、3600×3600 戰術對戰場（`battle`，14 個多型態靶子）、2400×2400 多層 PvP 競技場（`pvp`，含三層樓層、平滑斜坡與開放射擊窗）。
- **WebRTC 線上 PvP（免區網）**：輸入 6 碼房間代碼即可進行藍隊 vs 金隊跨網路對戰，支援自動分隊、30 Hz 位置同步、頭頂血條名牌、回合勝負計分與自動重開回合；設定面板亦提供「自殺（重開回合／回起點）」按鈕。
- **命中部位傷害層級**：`頭部 (4.0×) > 胸部 (1.0×) > 腹部 (0.88×) > 手臂 (0.75×) = 腿部 (0.75×)`；目標穿甲時統一乘以武器 `armorPenetration`。
- **14 個可自訂按鍵**：於 `Tab` 設定面板點擊改鍵，自動儲存於 `localStorage`（`cs2lab-keybinds-v1`），預設 `X` 鍵快速切刀、`E` 鍵武士刀劍氣蓄力。
