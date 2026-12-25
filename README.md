# CS2 AWP Precision Lab / CS2 AWP 精準實驗室

A browser-based CS2 aim trainer built with TypeScript, Vite, and Three.js — featuring CS2 sensitivity, Source-style movement physics, subtick input, **AWP / AK-47 / M4A1-S / Desert Eagle** drills, **4 training bays** (including the 3600×3600 u **Battle Compound**), and **free online peer-to-peer PvP** over WebRTC (no LAN or dedicated server required).

瀏覽器版 CS2 瞄準訓練器（TypeScript + Vite + Three.js）—— 採用 CS2 靈敏度、Source 移動物理與 subtick 輸入，提供 **AWP / AK-47 / M4A1-S / Desert Eagle** 訓練、**4 大訓練區**（含 3600×3600 u **戰術對戰場**），以及免區網、免架設伺服器的 **WebRTC 線上 PvP 對戰**。

---

## English

> **Platform Notice (macOS vs. Windows):**
> - **macOS (Terminal):** Follow the **Start (macOS)**, **Stop (macOS)**, **Restart (macOS)**, and **Build & Preview** sections below.
> - **Windows (PowerShell):** Skip the macOS Terminal sections and jump directly to **[Windows (PowerShell)](#windows-powershell)**.
> - **Both macOS & Windows:** **Requirements**, **In the Trainer**, **Online PvP (WebRTC)**, **Controls**, **Training Bays & Modes**, and **Weapons & Settings** apply to both operating systems.

### Requirements

- Node.js **20.19+** or **22.12+** (tested on v24) — verify with `node -v`
- **Chrome or Edge** (required for pointer lock; embedded/in-app browsers cannot lock the mouse)

The macOS commands below assume the project is at `~/Documents/cs2training`; Windows commands assume `%USERPROFILE%\Documents\cs2training`. Adjust the path if you moved the folder.

### Start (macOS — Terminal)

```bash
cd ~/Documents/cs2training && npm install && npm run dev
```

Open **http://localhost:5173/** in Chrome or Edge. Keep Terminal open while playing; closing it stops the dev server.

### Stop (macOS — Terminal)

Press **Ctrl+C** in the Terminal window running the server, or run:

```bash
PID=$(lsof -ti tcp:5173 -sTCP:LISTEN); if [ -n "$PID" ]; then kill $PID && echo "CS2 trainer stopped."; else echo "CS2 trainer is not running."; fi
```

### Restart (macOS — Terminal)

```bash
PID=$(lsof -ti tcp:5173 -sTCP:LISTEN); [ -n "$PID" ] && kill $PID && sleep 1; cd ~/Documents/cs2training && npm run dev
```

### Windows (PowerShell)

```powershell
# Start (http://localhost:5173)
cd "$env:USERPROFILE\Documents\cs2training"
npm install
npm run dev
```

Stop with **Ctrl+C**, or run:

```powershell
# Stop server on port 5173
Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

```powershell
# Restart
Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
Start-Sleep -Seconds 1
cd "$env:USERPROFILE\Documents\cs2training"
npm run dev
```

Tip: disable Windows **Enhance pointer precision** (mouse acceleration) for a 1:1 CS2 feel.

### Build & Preview

```bash
# macOS
cd ~/Documents/cs2training && npm run build && npm run preview
```

```powershell
# Windows (PowerShell)
cd "$env:USERPROFILE\Documents\cs2training"; npm run build; npm run preview
```

Opens the production build at **http://localhost:4173/**. Press **Ctrl+C** to stop.

### In the Trainer

1. Enter your **CS2 靈敏度** (sensitivity) and **開鏡靈敏度比** (zoom sensitivity ratio).
2. Click **開始訓練** (Start Training).
3. Click the 3D viewport to lock the mouse. Press **Esc** to release it.

### Online PvP (WebRTC — No LAN Required)

Play 1v1 or small rooms with friends directly over the internet using PeerJS (`unpkg.com/peerjs@1.5.4`) and public STUN servers (`stun.l.google.com:19302`, `global.stun.twilio.com:3478`).

1. Open **`Tab`** → **線上 PvP 對戰（免區網 · WebRTC）**.
2. Enter your nickname.
3. **Host:** Click **建立房間** to generate a 6-character room code and share it with friends.
4. **Join:** Enter the code and click **加入房間**.

When a peer joins, both players automatically teleport to opposite spawns in the **Battle Compound** (host on the south spawn, client on the north ridge). Hits use full CS2 hitbox multipliers (`head`, `chest`, `stomach`, `arm`, `leg`) with armor penetration, remote gunshot audio/tracers, floating nameplate + HP bar sprites, death fall-over animations, and a 2-second auto-respawn at alternating spawns.

> **Hosting note:** WebRTC requires both players to load the web app. To play with friends outside your network, deploy the static `dist/` folder to a free host (GitHub Pages, Cloudflare Pages, Vercel, or Netlify) or share a temporary tunnel URL. Very strict/symmetric NATs or corporate firewalls may occasionally block direct P2P connections without a TURN relay.

### Controls

| Key | Action |
| --- | --- |
| `W A S D` | Move |
| `Shift` | Walk (silent) |
| `Ctrl` / `C` | Crouch |
| `Space` | Jump |
| `RMB` | Scope / cycle zoom on AWP (40° → 15°, black `+` cross reticle) |
| `LMB` | Fire (hold for full-auto on rifles) |
| `R` | Reload |
| `Q` | Cycle weapon (`AWP` → `AK-47` → `M4A1-S` → `Desert Eagle`) |
| `G` | Cycle training bay (`Main Range` → `East Peek` → `West Doors & Catwalk` → `Battle Compound`) |
| `1`–`9`, `0` | Toggle training modes (see table below) |
| `F` | Reset stats |
| `M` | Mute |
| `Tab` | Open settings & PvP room panel |
| `Esc` | Release mouse |

### Training Bays & Modes

- **Main Range (`主射擊場`)**: Unobstructed range extended to **3500 u** with floor/wall distance markers and a dedicated **Reaction Zone** (`2.0 s` window).
- **East Wing — Wall-Peek Gallery (`探頭區（東翼）`)**: Three staggered sandstone peek tiers (`close` ~540 u, `mid` pillar ~940 u, `long` ~1540 u) with vertical corner trim and painted `y = 66 u` head-height crosshair placement lines.
- **West Wing — Mid-Doors & Catwalk (`窄縫／高台區（西翼）`)**: A **54 u** Mid-Doors vertical gap for crossing shots plus walkable stairs leading to elevated decks (`y = 80 u`, `y = 128 u`) and an east-side sniper box (`y = 96 u`).
- **Battle Compound (`戰術對戰場`)**: Large **3600 × 3600 u** 3-lane combat compound (`X: 2600..6200`, `Z: -3200..400`) built for 14 varied combat targets and online PvP duels.

| Key | Mode | Behavior |
| --- | --- | --- |
| `1` | Fixed | Static precision targets across Main Range |
| `2` | Moving | Lateral strafing targets kept clear of Reaction Zone |
| `3` | Jumping | Targets behind spawn (`z > 0`) with CS2 jump arcs |
| `4` | Reaction | Random spawns inside Reaction Zone (`2.0 s` window) |
| `5` | Flick | Random wide/long targets (`1.5 s` window) |
| `6` | Track | Elliptical orbit tracking targets |
| `7` | Wall Peek | East Wing corner peeks (`mixed` / `wide` / `jiggle` / `crouch` in `Tab`) |
| `8` | Mid-Doors Gap | West Wing runners crossing the `54 u` gap (with occasional jump-crosses) |
| `9` | Elevation | Targets strafing on elevated West Wing platforms |
| `0` | Battle Compound | 14 varied combat targets (`sniper`, `strafe`, `peek`, `jump`, `runner`) |

### Weapons & Mechanics

- **`AWP`**: Pure black `+` cross scope (`40°` / `15°`), movement blur, bolt cycle, and **immediate unscope when out of ammo** (`0` rounds left).
- **`AK-47` & `M4A1-S`**: CS2 recoil tables, **600 RPM** full-auto (`cycleTime: 0.1 s`), and **500 RPM** single-shot tapping cooldown (`0.12 s`).
- **`Desert Eagle`**: High-damage semi-auto with slide blowback/rack after each shot and heavy spam recoil recovery.
- **Animations & Audio**: Multi-stage reload animations for all 4 weapons, ejected shell casings with gravity/bounce/fade, and synthesized weapon sounds including a headshot "dink".
- **Settings (`Tab`)**: Bay teleport buttons, WebRTC PvP room controls, weapon selector, CS2 sensitivity & zoom ratio (`0.8189` suggested for monitor-distance match), per-mode toggles/counts/kill counters, peek style selector, `64 / 128` tick rate, **Subtick** toggle, infinite ammo, and target helmet armor.

### Troubleshooting

| Issue | Fix |
| --- | --- |
| `no such file or directory: .../cs2training` | Type `cd ` (with a space), drag the project folder into Terminal, press Enter, then run `npm install && npm run dev`. |
| `Port 5173 is already in use` | The server is already running. Open http://localhost:5173/ or use the **Restart** command. |
| `command not found: npm` | Install Node.js from https://nodejs.org and open a new Terminal/PowerShell window. |
| Mouse won't lock | Use Chrome or Edge in a regular window, click **開始訓練**, then click the 3D view. |
| PvP stuck connecting | Verify both players have internet access to `unpkg.com` and STUN. Strict/symmetric NATs may require a TURN server. |

---

## 中文

> **平台說明（macOS 與 Windows）：**
> - **macOS（終端機）：** 請依照下方的 **啟動（macOS）**、**停止（macOS）**、**重新啟動（macOS）** 與 **建置與預覽** 操作。
> - **Windows（PowerShell）：** 請略過 macOS 終端機步驟，直接跳至 **[Windows（PowerShell）](#windowspowershell)**。
> - **macOS 與 Windows 通用：** **環境需求**、**進入訓練器後**、**線上 PvP（WebRTC）**、**操作按鍵**、**訓練區與模式** 及 **武器與機制** 兩者皆適用。

### 環境需求

- Node.js **20.19+** 或 **22.12+**（已在 v24 測試）—— 可用 `node -v` 檢查
- **Chrome 或 Edge**（滑鼠鎖定需要；內建／內嵌瀏覽器無法鎖定滑鼠）

以下 macOS 指令假設專案位於 `~/Documents/cs2training`，Windows 指令假設位於 `%USERPROFILE%\Documents\cs2training`。若已移動資料夾，請自行修改路徑。

### 啟動（macOS — 終端機）

```bash
cd ~/Documents/cs2training && npm install && npm run dev
```

用 Chrome 或 Edge 開啟 **http://localhost:5173/**。遊玩期間請保持終端機開啟，關閉終端機會停止伺服器。

### 停止（macOS — 終端機）

在執行伺服器的終端機按 **Ctrl+C**，或執行：

```bash
PID=$(lsof -ti tcp:5173 -sTCP:LISTEN); if [ -n "$PID" ]; then kill $PID && echo "CS2 trainer stopped."; else echo "CS2 trainer is not running."; fi
```

### 重新啟動（macOS — 終端機）

```bash
PID=$(lsof -ti tcp:5173 -sTCP:LISTEN); [ -n "$PID" ] && kill $PID && sleep 1; cd ~/Documents/cs2training && npm run dev
```

### Windows（PowerShell）

```powershell
# 啟動（http://localhost:5173）
cd "$env:USERPROFILE\Documents\cs2training"
npm install
npm run dev
```

按 **Ctrl+C** 停止伺服器，或執行：

```powershell
# 停止 5173 連接埠上的伺服器
Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

```powershell
# 重新啟動
Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
Start-Sleep -Seconds 1
cd "$env:USERPROFILE\Documents\cs2training"
npm run dev
```

提示：建議關閉 Windows 的「**提高指標精確度**」（滑鼠加速），以獲得與 CS2 一致的手感。

### 建置與預覽

```bash
# macOS
cd ~/Documents/cs2training && npm run build && npm run preview
```

```powershell
# Windows (PowerShell)
cd "$env:USERPROFILE\Documents\cs2training"; npm run build; npm run preview
```

開啟正式版預覽 **http://localhost:4173/**，按 **Ctrl+C** 停止。

### 進入訓練器後

1. 輸入 **CS2 靈敏度** 與 **開鏡靈敏度比**。
2. 點擊 **開始訓練**。
3. 點一下 3D 畫面鎖定滑鼠，按 **Esc** 釋放。

### 線上 PvP（WebRTC — 免區網）

透過 PeerJS（`unpkg.com/peerjs@1.5.4`）與公開 STUN 伺服器（`stun.l.google.com:19302`、`global.stun.twilio.com:3478`），無需架設後端伺服器即可跨網路與朋友 P2P 對戰。

1. 按 **`Tab`** 開啟設定面板，找到 **線上 PvP 對戰（免區網 · WebRTC）**。
2. 輸入暱稱。
3. **房主：** 點擊 **建立房間** 產生 6 碼房間代碼並傳給朋友。
4. **加入：** 輸入代碼後點擊 **加入房間**。

玩家加入後會自動傳送至 **戰術對戰場** 兩端出生點（房主在南端、朋友在北端高地）。對戰支援 CS2 完整部位判定（頭、胸、腹、手臂、腿部）與護甲穿透、遠端槍聲與曳光彈、頭頂名稱／血條顯示、擊殺倒地動畫與 2 秒自動重生。

> **部署提示：** WebRTC 仍需雙方載入網頁。若朋友不在同一個區網，請將 `dist/` 靜態檔案部署到免費平台（GitHub Pages、Cloudflare Pages、Vercel、Netlify），或透過臨時通道分享網址。部分嚴格 NAT 或公司防火牆可能會阻擋 P2P 直連，此時需額外設定 TURN 中繼伺服器。

### 操作按鍵

| 按鍵 | 功能 |
| --- | --- |
| `W A S D` | 移動 |
| `Shift` | 靜步 |
| `Ctrl` / `C` | 蹲下 |
| `Space` | 跳躍 |
| `RMB` | 開鏡／切換倍率（AWP 40° → 15°，黑色 `+` 十字準星） |
| `LMB` | 射擊（步槍按住可連發） |
| `R` | 換彈 |
| `Q` | 循環切換武器（`AWP` → `AK-47` → `M4A1-S` → `Desert Eagle`） |
| `G` | 循環切換訓練區（主射擊場 → 東翼探頭區 → 西翼窄縫／高台區 → 戰術對戰場） |
| `1`–`9`、`0` | 開關訓練模式（見下表） |
| `F` | 重置統計 |
| `M` | 靜音 |
| `Tab` | 開啟設定與 PvP 房間面板 |
| `Esc` | 釋放滑鼠 |

### 訓練區與模式

- **主射擊場**（預設）：延伸至 **3500 u** 的長距離無遮擋靶場，含距離標記與限定 **反應區**（`2.0 s`）。
- **探頭區（東翼）**：三層交錯砂岩探頭牆（近 ~540 u、中柱 ~940 u、遠 ~1540 u），附垂直邊框與 **`y = 66 u` 爆頭線** 標記。
- **窄縫／高台區（西翼）**：**54 u** 中門窄縫橫穿狙擊道、可步行樓梯與雙層高台（`y = 80 u`、`y = 128 u`），另有東側狙擊箱（`y = 96 u`）。
- **戰術對戰場**：**3600 × 3600 u** 大型三線作戰場（`X: 2600..6200`、`Z: -3200..400`），內建 14 個多型態作戰目標，亦為線上 PvP 預設對戰地圖。

| 按鍵 | 模式 | 說明 |
| --- | --- | --- |
| `1` | 正面固定 | 主射擊場靜態精準靶 |
| `2` | 兩側橫移 | 左右平移靶（避開反應區視線） |
| `3` | 背後跳躍 | 位於出生點後方（`z > 0`）的 CS2 拋物線跳躍靶 |
| `4` | 反應區 | 限定區內隨機出現（`2.0 s`） |
| `5` | 甩槍 | 遠點與兩側隨機出現（`1.5 s`） |
| `6` | 跟槍 | 橢圓環繞移動靶 |
| `7` | 牆角探頭 | 東翼探頭牆：支援 `混合` / `拉大身位` / `抖肩假探` / `蹲拉探頭` |
| `8` | 窄縫狙擊 | 西翼中門：高速橫穿 `54 u` 門縫（偶爾跳過） |
| `9` | 高低差 | 西翼高台平台上的高低差橫移靶 |
| `0` | 戰術靶場 | 14 個多型態目標（狙擊、橫移、探頭、跳躍、奔跑） |

### 武器與機制

- **`AWP`**：純黑 `+` 十字開鏡（`40°` / `15°`）、移動模糊、拉栓循環，以及 **彈匣歸零時自動立即關鏡**。
- **`AK-47` 與 `M4A1-S`**：實測 CS2 彈道後座力表，全自動射速 **600 RPM**（`0.1 s`），單發點射冷卻 **500 RPM**（`0.12 s`）。
- **`Desert Eagle`**：高傷害半自動手槍，每槍附滑套後座複位動畫。
- **動畫與音效**：4 把武器皆具多階段換彈動畫與拋殼物理（重力、彈跳、淡出），並搭載獨立合成槍聲與爆頭提示音。
- **設定面板（`Tab`）**：訓練區傳送、WebRTC PvP 房間控制、武器切換、靈敏度與開鏡比（建議等距值 `0.8189`）、各模式開關／數量／擊殺數、探頭類型、`64 / 128` tick、**Subtick** 開關、無限備彈與頭盔護甲。

### 疑難排解

| 問題 | 解決方法 |
| --- | --- |
| `no such file or directory: .../cs2training` | 輸入 `cd `（後面加空格），從 Finder 把專案資料夾拖進終端機按 Enter，再執行 `npm install && npm run dev`。 |
| `Port 5173 is already in use` | 伺服器已在執行。直接開啟 http://localhost:5173/ 或使用「**重新啟動**」指令。 |
| `command not found: npm` | 請先到 https://nodejs.org 安裝 Node.js，並開啟新的終端機／PowerShell。 |
| 滑鼠無法鎖定 | 請使用 Chrome 或 Edge 一般視窗，點擊「**開始訓練**」後再點 3D 畫面。 |
| PvP 無法連線 | 確認雙方網路可連線至 `unpkg.com` 與 STUN 伺服器；嚴格 NAT 或防火牆環境可能需要 TURN 中繼。 |
