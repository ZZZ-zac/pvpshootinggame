# AsteriaRedOne V10 (+ V10.1) — Complete Character Technology Notes

Read-only technology extraction from the full base pack **`AsteriaRedOne_Char_V10`** plus the **`V10.1 Update Pack`** (`README_V10_Update_1223d.txt` and updated Runtime/Wardrobe paks), recorded as reminders for future upgrades in `cs2training` (Cheyanne / FPV / TPV / PvP).
**No game source code was modified.**

## 0. Pack Architecture Overview (`KEEP_INSIDE_ASTERIA/`)
| Pak Chunk | Size | Unique `.uasset` | Role |
|---|---:|---:|---|
| `AsteriaCharAppearancePrimaryA_110_P.pak` | ~1.46 GB | 6,228 | Primary character meshes, materials (`MI_*`), visual BPs (`BP_cheyannedefault_Visual`), `BP_MissionFace`, `BP_TaskClothDriver`, `BP_WinterDamage`, `FingerSurface_*` |
| `AsteriaCharAppearancePrimaryB_111_P.pak` | ~400 MB | 1,094 | Additional character skins, eyes/eyelid/eyeshadow/hair/cloth materials |
| `AsteriaCharAppearanceExpansion_112_P.pak` | ~1.37 GB | 2,623 | High-res textures (`*_d`, `*_da`, `*_rmo` PBR/uber cloth & hair maps) |
| `AsteriaCharMotionPhysics_113_P.pak` | ~119 MB | 620 | **Core animation, face motion, Control Rigs (`CR_*`), IK (`IK_*`), Physics (`PHYS_*`), retargeting (`RTG_*`)** |
| `AsteriaCharRuntime_114_P.pak` *(patched by V10.1)* | ~133.5 MB *(137 MB in V10.1)* | 901 | FP arms/IK, `Stare_*` blush system, `IdleDirector` / squad chat, `BP_PlayerTPWeaponOffset`, `spine_pre_pull`, MP sync |
| `AsteriaCharSelectorWardrobe_115_P.pak` *(patched by V10.1)* | ~9.1 MB | — | Character selector, wardrobe, debrief portraits, subtitle/name localization |
| `AsteriaCharThirdPerson_142_P.pak` | ~479 KB | 13 | **Shoulder-view Third-Person (`BP_ShoulderView`) camera, look/tap gates, projection & crosshair** |
| `AsteriaGear_150_P.pak` | ~19.5 MB | 114 | Tactical gadgets, helmets/vests (`SK_GearHelmet*`, `SK_GearVest`), scanners, VFX materials |

> Note: All archives are Unreal Engine pak v11 binaries. Findings below come strictly from the `FullDirectoryIndex` asset paths/names and `README_V10_Update_1223d.txt`.

---

## 1. Facial Expression, Gaze, Blink & Blush
- **Dedicated Face Motion Folder (`Animations/FaceMotion/`)**:
  - `AS_Expression.uasset` — facial expression animation driver
  - `AS_Blink.uasset` — automatic eye-blink sequence
  - `AS_Gaze.uasset` — eye gaze / look-at animation
  - `AS_Neutral.uasset` — clean resting neutral baseline
  - `AS_Both.uasset` — combined blink + expression blend
- **Mission Face Controller (`BP_MissionFace.uasset`)** in `PrimaryA`: swaps/drives facial expressions based on mission/combat state.
- **Gaze-Triggered Shy / Blush System (`Stare_*`, incl. `Stare_Cheyenne.uasset`)** in `Runtime`:
  - README (V10.1): looking closely at a teammate triggers a shy reply with **blush** (per-character override: *Voymastina* excluded).
- **Future `cs2training` reminders:**
  - Add an auto-blink timer on Cheyanne's eyelids/bones alongside eye micro-saccades (`左目`/`右目`).
  - Keep a clean `neutral` → `combat` → `hit/flinch` → `shy/blush` expression state layer (using `Face` / `Emotions` materials already in `cheyanne.glb`).
  - Add proximity + camera-cone gaze detection in TPV/PvP with a per-character config flag (`canBlush`).

---

## 2. Full-Body Modular AnimBlueprint Pipeline (`MotionPhysics_113`)
Instead of one giant monolithic animation file, Asteria splits body motion into **stacked, single-purpose AnimBP layers**:
- **Core Locomotion & Combat**: `ABP_Movement`, `ABP_Combat`, `ABP_CombatMechanical`, `ABP_Equipment`, `ABP_Held`, `ABP_ItemMechanical`, `ABP_Throw`, `ABP_Return`, `ABP_Ram`, `ABP_RamTP`
- **Dedicated Hand & Finger Rigs**:
  - `ABP_DigitRig`, `ABP_Palm`, `AS_Grip`, `AS_FPPlacePalm`, `A_TabletCameraPalm`
  - **Per-joint finger contact curves** in `PrimaryA`: `FingerSurface_index_01_r_X/Y/Z`, `FingerSurface_middle_02_r_X/Y/Z`, `FingerSurface_ring_01_r_X/Y/Z`, `FingerSurface_pinky_01_r_X/Y/Z` (fine-tunes exact grip without clipping the gun!).
- **Strafe / Stance / Arm Continuity**:
  - `AS_ArmContinuity`, `AS_RightStrafeArmsD`, `AS_SideStep`, `AS_SideStep_Stance09`, `AS_PoseVerified21`, `AS_Approved`
- **Seated / Crouch / Left-Hand Seating**:
  - `ABP_LeftSeat`, `ABP_LeftSeatF`, `ABP_WalkSeatFinal`
- **View-Specific Split**:
  - First-person: `ABP_FP`, `ABP_FPArms`, `ABP_FPArmsMechanical`, `BP_FPBody` / `BP_FPBodyNone`
  - Third-person: `ABP_PlayerTPMechanical`, `ABP_Remote`
  - Menu / Transit: `ABP_Menu`, `ABP_MenuMechanical`, `ABP_Transit`, `ABP_TransitMechanical`, `ABP_Asteria_Display`
- **IK & Cross-Skeleton Retargeting**:
  - `IK_RON_Source` → `RTG_RON_Asteria` → per-character `IK_<skin>` (including `IK_cheyannedefault.uasset`, `IK_cheyannessr0101.uasset`), plus `IK_Equipment`, `IK_Shoulder`, `IK_Asteria_Display`.
- **Future `cs2training` reminders:**
  - Keep **locomotion (`legL/R`, pelvis)**, **stance/upper-body (`upperBody`, `upperBody2`, `arms`)**, **finger grip (`DigitRig`)**, **face/gaze**, and **secondary cloth/hair (`PostPhysics`)** cleanly separated as composable layers in `src/models/cheyanne.ts`.
  - Add per-weapon fine-tune `FingerSurface`-style finger curl offsets so Deagle, AWP, rifles, and Katana each grip cleanly.
  - Keep a dedicated **strafe/side-step stance blend** (`AS_SideStep_Stance09` idea) and **arm-continuity smoothing** across weapon switches.

---

## 3. Cloth, Hair, Coat, Skirt & Surface-Contact Physics (`CR_*` & `PHYS_*`)
Asteria uses **Control Rigs (`CR_*`) + Physics Assets (`PHYS_*`) + a Post-Physics AnimBP (`ABP_PostPhysics`)** specifically to stop anime clothes/hair from clipping through the body, legs, ground, or weapons!
- **Cloth / Garment Layer AnimBPs**:
  - `ABP_ClothPose`, `ABP_OwnerCloth`, `ABP_HemSpring`, `ABP_Spring`, `ABP_OriginalCoatHinge`, `ABP_OriginalHeadpiece`, `ABP_WornJacket`, `BP_TaskClothDriver`
- **Surface-Contact & Anti-Clipping Control Rigs (`CR_*`)**:
  - **Hair**: `CR_HairSurface`, `Asteria_Hair_Idle`, `Asteria_Hair_Move`
  - **Skirt & Hem**: `CR_SkirtContact`, `CR_HemContact`, `CR_HemFloor`, `CR_HemResponse`, `CR_LowerHemI`, `CR_RiseContact`, `CR_QipaoMaterial`
  - **Coat / Cape / Veil / Collar / Ribbons**: `CR_CoatShell`, `CR_Cape`, `CR_BlackCape`, `CR_Veil`, `CR_Collar`, `CR_Ribbon`, `CR_WornRibbon`, `CR_Accessory`
  - **Body/Bag/Shoulder Clearance**: `CR_BagContacts`, `CR_Shoulder`, `CR_ShoulderContacts`, `CR_CostumeClear`, `CR_OwnerSurface`, `CR_WorldChain`, `CR_WorldDrape`, `CR_GaussGravityT`
- **Collision & Bounds Physics (`PHYS_*`)**:
  - Limb capsules for cloth collision: `PHYS_cloth_hips`, `PHYS_cloth_arm_l/r`, `PHYS_cloth_lowerarm_l/r`, `PHYS_cloth_hand_l/r`, `PHYS_cloth_leg_l/r`, `PHYS_cloth_calf_l/r`, `PHYS_cloth_foot_l/r`
  - Per-character bounds: `PHYS_<skin>_Bounds` (incl. `PHYS_cheyannedefault_Bounds.uasset`, `PHYS_cheyannessr0101_Bounds.uasset`)
  - Garment rigs: `PHYS_ClothSkirt`, `PHYS_WornSkirt`, `PHYS_WornJacket`, `PHYS_OriginalCoatHinge`, `PHYS_OriginalHeadpiece`, `PHYS_MaidApronRibbons`, `PHYS_MaidFittedLegs`, `PHYS_Tails`, `PHYS_FrostUpperContact`, `PA_ClothContacts`
  - Crouch cloth fix: `AS_CrouchRightCloth.uasset` & `AS_ClothContacts.uasset`
- **Future `cs2training` reminders:**
  - Add simple **capsule/plane clamp limits** on Cheyanne's `Skirt_0_0..17`, `Coat_LF01`/`Coat_RB01`, and `HairA/C/D` bones:
    - **Floor clamp** (`CR_HemFloor` idea) so crouched skirt/coat never sinks below `y = 0`.
    - **Thigh-contact push** (`CR_SkirtContact` / `AS_CrouchRightCloth` idea) so knees push the front skirt outward cleanly when crouching or sprinting.
    - **Separate `Hair_Idle` vs. `Hair_Move` damping** (gentle sway when idle, stiffer drag when sprinting/turning).
    - **Coat/shoulder clearance** (`CR_ShoulderContacts` idea) so arms never clip into wide waist coat flaps.

---

## 4. Third-Person Shoulder View (`AsteriaCharThirdPerson_142`)
A tiny (479 KB), super-clean standalone module for **over-the-shoulder TPV**!
- `BP_ShoulderView.uasset` & `DA_ShoulderView.uasset` — main shoulder-view controller + data config
- `BP_SVKeys.uasset` — toggle/shoulder-swap keybinds
- `BP_SVLookGate.uasset` — look-input gating when switching/aiming
- `BP_SVTapGate.uasset` — tap vs. hold gating
- `BP_SVProjection.uasset` — camera-to-aim crosshair projection (fixes parallax between over-shoulder camera and gun muzzle!)
- `WBP_SVCross.uasset` — TPV crosshair widget
- `BP_AstBeforeDisplay.uasset` — pre-display sync hook
- `BP_ShadowGun.uasset` — shadow proxy gun
- `SG_ShoulderView.uasset` — saved user preferences
- `M_SVBack.uasset`, `M_SVPortrait.uasset`, `M_SVPressure.uasset` — TPV UI/effect materials
- **Future `cs2training` reminders:**
  - Add **TPV shoulder-swap key** and **aim-projection crosshair correction (`BP_SVProjection`)** so shots visually land where the TPV crosshair points even at close range.
  - Keep `DA_ShoulderView`-style tunable config (`dist`, `rightOffset`, `upOffset`, `minWallDist`).

---

## 5. Damage / Wear, Base+Fit Layering & Spine Pre-Pull (`PrimaryA` + `Runtime`)
- **Combat Wear / Damage System**: `BP_WinterDamage.uasset` & `DA_WinterDamage.uasset` (plus V10.1 README reactions to **fight, wound, or torn clothes**).
- **Base + Fit Animation Layering**: `Research/Player/FP2/<skin>/VerifiedElectricV6/` (incl. `cheyannedefault/VerifiedElectricV6/`) with shared `_Base` clips + per-skin `_Fit` adjustments.
- **Spine Pre-Pull**: `Research/Player/Batch/<skin>/spine_pre_pull/` compensates torso twist *before* arm/weapon poses.
- **Dedicated TP Weapon Offset**: `BP_PlayerTPWeaponOffset.uasset` decouples weapon anchor offsets per weapon/character.

---

## 6. Idle / Squad Chatter Director, Audio & Wardrobe (`Runtime` + `SelectorWardrobe`)
- **Idle / Banter Director**: `BP_IdleDirector`, `BP_IdleSettings`, `DA_IdlePilot`, `SG_IdlePrefs`, `WBP_IdleRow`, `BP_ChatPack`, `BP_ChatVoice`, `BP_ChatWire1`.
  - V10.1 tunable timing:
    - Pause between talks: `5–60 s` (default `5–10 s`)
    - Delay after fight / wound / torn clothes: `2–30 s` (default `3–6 s`)
    - Resume after interruption (order/shout/aim): `0.5–5 s` (default `0.5–1 s`)
    - Start-over threshold: `5–90 s` (default `10 s`) — resume if shorter, restart if longer
- **Decoupled Subtitles**: driven by audio subtitle language (`Chinese` / `English`), independent of UI language.
- **Multiplayer Visual Sync**: `BP_AsteriaMP`, `BP_AsteriaMP_Binding`, `BP_AsteriaMP_Hold`, `BP_AsteriaMP_Voice`, `BP_FirstPaintSync`.
- **Data-Driven Wardrobe / Roster**: `BP_Asteria_Manager`, `BP_CharacterProfile`, `BP_Wardrobe`, `BP_WardrobeMount`, `WBP_GroupedCharacterSelector`, `BP_DebriefPortraits`, `BP_CommanderLeadName`, `BP_CommanderSubtitleName`.

---

## 7. Priority Checklist for Future `cs2training` Work
- [ ] **Composable pose pipeline** in `cheyanne.ts`: `Movement` → `Spine Pre-Pull` → `Tactical Stance / Weapon Offset Table` → `DigitRig Finger Grip` → `FaceMotion (Blink + Gaze + Blush)` → `PostPhysics (Hair/Skirt/Coat with floor & thigh clamps)`.
- [ ] **TPV crosshair projection (`BP_SVProjection`)** & optional shoulder-swap key (`BP_SVKeys`).
- [ ] **Auto-blink + gaze-triggered blush** (`AS_Blink` + `Stare_Cheyenne` pattern).
- [ ] **Skirt/coat floor & thigh-contact clamps** (`CR_HemFloor` + `CR_SkirtContact` + `AS_CrouchRightCloth` pattern).
- [ ] **Per-weapon `FingerSurface` grip offsets** for `awp`, `ak47`, `m4a1`, `m4a4`, `deagle`, `katana`.
- [ ] **Optional FPV lower body (`BP_FPBody`)** toggle.
- [ ] **Interrupt/resume idle director** for subtle idle animations & future voice lines.
