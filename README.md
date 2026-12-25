# CS2 Training Lab

A browser-based Counter-Strike 2 aim trainer and movement sandbox built with TypeScript, Vite, and Three.js.

## Features

- **6 Weapons** with CS2-inspired recoil, recovery, movement speed, and damage models:
  - **AWP** — bolt-action sniper rifle (`5/10`), equal scoped and unscoped movement speed (`145`), deep synthesized audio.
  - **AK-47** — high-damage automatic rifle (`30/90`), `6.2°` moving inaccuracy.
  - **M4A1-S** — accurate suppressed rifle (`20/60`), `5.0°` moving inaccuracy.
  - **M4A4** — fast automatic rifle (`30/120`), `5.3°` moving inaccuracy.
  - **Desert Eagle** — heavy pistol (`7/21`), `8.5°` moving inaccuracy.
  - **Karambit (Doppler Sapphire)** — melee knife with curved marbled blue-violet blade, dark-grey 3-groove handle with red pivot pin, pointed pommel tang ring, horizontal Y-axis deploy spin, and diagonal slash animation.
- **5 Training Bays**:
  - **Main Range** (`main`): standard firing range and recoil practice.
  - **Peek Bay** (`peek`): corner peeking and counter-strafe drills.
  - **West Bay** (`west`): extended lane practice.
  - **Battle Arena** (`battle`): combat arena with cover and elevation.
  - **PvP Arena** (`pvp`): peer-to-peer WebRTC multiplayer duel bay.
- **Articulated Body Animations**: Training targets and remote PvP players animate leg strides, arm swings, torso bob, strafe lean, and idle breathing driven by velocity, with hitboxes synced to body pivots.
- **Multi-Stage Tactical Reload**: Muzzle tilts up, left hand grips and discards the old magazine forward, dips for a fresh magazine and seats it, then levels the weapon and cycles the bolt/slide/charging handle.
- **Slope & Jump Physics**: Nearest-face minimum-penetration push-out with moving-away separation guard and grounded-only step-up prevents teleporting when jumping on ramps and slopes.
- **Hitbox Damage Hierarchy**: `Head (4.0×) > Chest (1.0×) > Stomach (0.88×) > Arms (0.75×) = Legs (0.75×)`, with uniform armor penetration scaling when armor is active.
- **Customizable Keybinds**: 13 remappable actions persisted in `localStorage` (`cs2lab-keybinds-v1`), including a dedicated quick-switch knife toggle (`X`).

## Controls (Default Keybinds)

| Action | Default Key | 中文 |
| --- | --- | --- |
| Move Forward | `W` | 前进 |
| Move Backward | `S` | 后退 |
| Move Left | `A` | 左移 |
| Move Right | `D` | 右移 |
| Walk (Quiet) | `Left Shift` | 静步 |
| Crouch | `Left Ctrl` | 下蹲 |
| Jump | `Space` | 跳跃 |
| Reload | `R` | 换弹 |
| Quick Switch (Previous) | `Q` | 快速切枪 |
| Quick Switch Knife | `X` | 快速切刀 |
| Drop / Action | `G` | 丢弃/操作 |
| Inspect | `F` | 检视 |
| Mute / Audio | `M` | 静音 |

## Weapon Stats

| Weapon | Magazine / Reserve | Cycle Time | Reload | Deploy | Max Speed | Base Damage | Armor Pen | Moving Spread |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AWP | 5 / 10 | 1.455s | 3.67s | 1.25s | 145 (scoped: 145) | 115 | 97.5% | 7.5° (unscoped) |
| AK-47 | 30 / 90 | 0.100s | 2.43s | — | 215 | 36 | 77.5% | 6.2° |
| M4A1-S | 20 / 60 | 0.100s | 3.07s | — | 225 | 38 | 70.0% | 5.0° |
| M4A4 | 30 / 120 | 0.090s | 3.07s | — | 225 | 33 | 70.0% | 5.3° |
| Desert Eagle | 7 / 21 | 0.225s | 2.20s | — | 230 | 53 | 93.2% | 8.5° |
| Karambit | Melee | 0.450s | — | 0.95s | 250 | 55 | 85.0% | 0° |

- Auto-rifle moving spread uses exponent `1.35` (`curveExp = weapon.auto ? 1.35 : 0.75`).
- Rifles use `maxRange: 1500`; Karambit uses `maxRange: 110`.

## Hitbox Multipliers

| Hitbox | Multiplier |
| --- | --- |
| Head | `4.0×` (weapon-specific: M4A1-S `3.48×`, Deagle `3.9×`, Karambit `1.85×`) |
| Chest | `1.0×` |
| Stomach | `0.88×` |
| Arm (Left / Right) | `0.75×` |
| Leg (Left / Right) | `0.75×` |

When the target wears armor, damage is multiplied uniformly by `weapon.armorPenetration` so `head > chest > stomach > arm = leg` always holds.

## Development

```bash
npm install
npm run dev      # local dev server (localhost:5173)
npm run build    # production build to dist/
npm run preview  # preview production build (localhost:4173)
```

## Tech Stack

- **TypeScript** 5.9.3
- **Vite** 7.1.7
- **Three.js** 0.180.0
- **WebRTC** for peer-to-peer PvP mode

---

# CS2 训练实验室（中文说明）

基于 TypeScript、Vite 与 Three.js 的浏览器端 CS2 练枪与身法训练工具。

## 主要功能

- **6 把武器**：
  - **AWP**：开镜与不开镜移动速度一致（均为 `145`），超低频合成枪声。
  - **AK-47**：移动/未停稳散布 `6.2°`，`maxRange: 1500`。
  - **M4A1-S**：移动/未停稳散布 `5.0°`，`maxRange: 1500`。
  - **M4A4**：移动/未停稳散布 `5.3°`，`maxRange: 1500`。
  - **Desert Eagle**：移动散布 `8.5°`。
  - **Karambit（蓝宝石多普勒爪子刀）**：弯曲蓝紫云纹刀刃、三指槽深灰握柄、红色转轴铆钉、尖尾环；切刀采用 **水平 Y 轴旋转**，左键斜斩。
- **5 个训练区域**：主靶场 (`main`)、Peek 练习区 (`peek`)、西侧通道 (`west`)、战斗区 (`battle`)、WebRTC 联机 PvP 区 (`pvp`)。
- **角色与靶子身体移动动画**：根据速度驱动腿部迈步、手臂摆动、躯干起伏、左右倾身与呼吸待机，命中盒随骨骼 pivot 同步更新。
- **多阶段换弹动画**：枪口抬起 → 左手向前拔出并甩掉旧弹匣 → 下探抓取新弹匣并拍入 → 放平枪身拉栓/拉机柄。
- **斜坡跳跃防瞬移修复**：最近面最小穿透推出 (`penMin` vs `penMax`) + 远离方向分离保护 + 仅接地时触发 `tryStepUp`。
- **命中部位伤害层级**：`头部 (4.0×) > 胸部 (1.0×) > 腹部 (0.88×) > 手臂 (0.75×) = 腿部 (0.75×)`，有甲时统一乘以护甲穿透系数。
- **自定义按键**：共 13 个可改键动作，保存在 `localStorage`（`cs2lab-keybinds-v1`），默认 `X` 键快速切刀。
