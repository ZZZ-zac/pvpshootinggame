# AsteriaRedOne V10 (+ V10.1) — Complete Character Technology Notes

Read-only technology extraction from the full base pack **`AsteriaRedOne_Char_V10`** plus the **`V10.1 Update Pack`** (`README_V10_Update_1223d.txt` and updated Runtime/Wardrobe paks), maintained as an architecture reference and implementation checklist for `cs2training` (`public/models/asteria_winter.glb`, `src/models/cheyanne.ts`, `src/animation/`).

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
- **Dedicated Face Motion Folder (`Animations/FaceMotion/`)**: `AS_Expression`, `AS_Blink`, `AS_Gaze`, `AS_Neutral`, `AS_Both`.
- **Mission Face Controller (`BP_MissionFace.uasset`)**: swaps/drives facial expressions based on mission/combat state.
- **Gaze-Triggered Shy / Blush System (`Stare_*`, incl. `Stare_Cheyenne.uasset`)**: looking closely at a teammate triggers a shy reply with **blush** (per-character override: *Voymastina* excluded).
- **`cs2training` status:** Auto-blink and 12 native morph target expressions (`まばたき`..`瞳小`) are **implemented** in `src/models/cheyanne.ts` using `asteria_winter.glb`. Gaze-triggered blush and camera-cone detection remain future work.

---

## 2. Full-Body Modular AnimBlueprint Pipeline (`MotionPhysics_113`)
- **Core Locomotion & Combat**: `ABP_Movement`, `ABP_Combat`, `ABP_CombatMechanical`, `ABP_Equipment`, `ABP_Held`, `ABP_ItemMechanical`, `ABP_Throw`, `ABP_Return`, `ABP_Ram`, `ABP_RamTP`
- **Dedicated Hand & Finger Rigs**: `ABP_DigitRig`, `ABP_Palm`, `AS_Grip`, `AS_FPPlacePalm`, `A_TabletCameraPalm`, plus `FingerSurface_*` per-joint curl offsets.
- **Strafe / Stance / Arm Continuity**: `AS_ArmContinuity`, `AS_RightStrafeArmsD`, `AS_SideStep`, `AS_SideStep_Stance09`, `AS_PoseVerified21`, `AS_Approved`
- **Seated / Crouch / Left-Hand Seating**: `ABP_LeftSeat`, `ABP_LeftSeatF`, `ABP_WalkSeatFinal`
- **View-Specific Split**: First-person (`ABP_FP`, `ABP_FPArms`, `BP_FPBody`/`BP_FPBodyNone`), Third-person (`ABP_PlayerTPMechanical`, `ABP_Remote`), Menu/Transit.
- **IK & Cross-Skeleton Retargeting**: `IK_RON_Source` → `RTG_RON_Asteria` → per-character `IK_<skin>`, plus `IK_Equipment`, `IK_Shoulder`.
- **`cs2training` status:** Composable pipeline (`Movement` → `spine_pre_pull` → `Tactical Stance / Weapon Offset` → `FingerSurface` curl → `FaceMotion` → `PostPhysics`), 34-clip `CharacterAnimator`, shared `WeaponAnimator`, `locomotionBlend`, `footIK`, and dual-hand `SupportHandIKSolver` (`solve` + `solveRight`) are **implemented**.

---

## 3. Cloth, Hair, Coat, Skirt & Surface-Contact Physics (`CR_*` & `PHYS_*`)
- **Cloth / Garment Layer AnimBPs**: `ABP_ClothPose`, `ABP_OwnerCloth`, `ABP_HemSpring`, `ABP_Spring`, `ABP_OriginalCoatHinge`, `ABP_OriginalHeadpiece`, `ABP_WornJacket`, `BP_TaskClothDriver`
- **Surface-Contact & Anti-Clipping Control Rigs (`CR_*`)**:
  - **Hair**: `CR_HairSurface`, `Asteria_Hair_Idle`, `Asteria_Hair_Move`
  - **Skirt & Hem**: `CR_SkirtContact`, `CR_HemContact`, `CR_HemFloor`, `CR_HemResponse`, `CR_LowerHemI`, `CR_RiseContact`, `CR_QipaoMaterial`
  - **Coat / Cape / Veil / Collar / Ribbons**: `CR_CoatShell`, `CR_Cape`, `CR_BlackCape`, `CR_Veil`, `CR_Collar`, `CR_Ribbon`, `CR_WornRibbon`, `CR_Accessory`
  - **Body/Bag/Shoulder Clearance**: `CR_BagContacts`, `CR_Shoulder`, `CR_ShoulderContacts`, `CR_CostumeClear`, `CR_OwnerSurface`, `CR_WorldChain`, `CR_WorldDrape`, `CR_GaussGravityT`
- **Collision & Bounds Physics (`PHYS_*`)**: limb capsules, `PHYS_<skin>_Bounds`, `AS_CrouchRightCloth`, `AS_ClothContacts`.
- **`cs2training` status:** Separate `HAIR_IDLE_SPRING`/`HAIR_MOVE_SPRING` profiles, damped spring chains (`src/animation/springBones.ts` & `src/models/cheyanne.ts`), floor drop clamp (`floorMaxDrop`), and thigh-contact skirt flare are **implemented**. Full limb capsule collision solvers remain optional future work.

---

## 4. Third-Person Shoulder View (`AsteriaCharThirdPerson_142`)
- `BP_ShoulderView.uasset` & `DA_ShoulderView.uasset` — main shoulder-view controller + data config
- `BP_SVKeys.uasset` — toggle/shoulder-swap keybinds
- `BP_SVLookGate.uasset` / `BP_SVTapGate.uasset` — input gating
- `BP_SVProjection.uasset` — camera-to-aim crosshair projection (fixes parallax between over-shoulder camera and muzzle)
- `WBP_SVCross.uasset`, `BP_AstBeforeDisplay.uasset`, `BP_ShadowGun.uasset`, `SG_ShoulderView.uasset`
- **`cs2training` status:** Over-shoulder TPV camera (`V` key) with wall clamping and **TPV muzzle-tip visual tracer origin** (`TP_MUZZLE_OFFSETS` in `src/main.ts`, ballistics untouched) are **implemented**. Shoulder-swap key and parallax crosshair projection remain future work.

---

## 5. Damage / Wear, Base+Fit Layering & Spine Pre-Pull (`PrimaryA` + `Runtime`)
- **Combat Wear / Damage System**: `BP_WinterDamage.uasset` & `DA_WinterDamage.uasset`
- **Base + Fit Animation Layering**: `Research/Player/FP2/<skin>/VerifiedElectricV6/` (`_Base` + `_Fit`)
- **Spine Pre-Pull**: `Research/Player/Batch/<skin>/spine_pre_pull/` (implemented in `cheyanne.ts`)
- **Dedicated TP Weapon Offset**: `BP_PlayerTPWeaponOffset.uasset` (implemented as `TP_WEAPON_OFFSETS` + right-shoulder pocket offsets)

---

## 6. Idle / Squad Chatter Director, Audio & Wardrobe (`Runtime` + `SelectorWardrobe`)
- **Idle / Banter Director**: `BP_IdleDirector`, `BP_IdleSettings`, `DA_IdlePilot`, `SG_IdlePrefs`, `WBP_IdleRow`, `BP_ChatPack`, `BP_ChatVoice`, `BP_ChatWire1`.
  - V10.1 tunable timing: pause `5–60 s`, post-fight delay `2–30 s`, resume `0.5–5 s`, start-over threshold `5–90 s`.
- **Decoupled Subtitles**: audio subtitle language independent of UI language.
- **Multiplayer Visual Sync**: `BP_AsteriaMP`, `BP_AsteriaMP_Binding`, `BP_AsteriaMP_Hold`, `BP_AsteriaMP_Voice`, `BP_FirstPaintSync`.
- **Data-Driven Wardrobe / Roster**: `BP_Asteria_Manager`, `BP_CharacterProfile`, `BP_Wardrobe`, `WBP_GroupedCharacterSelector`, `BP_DebriefPortraits`.

---

## 7. Implementation Checklist (`cs2training`)
- [x] **Composable pose pipeline** in `src/models/cheyanne.ts` (`Movement` → `Spine Pre-Pull` → `Tactical Stance / Weapon Offset Table` → `DigitRig Finger Grip` → `FaceMotion` → `PostPhysics`).
- [x] **34-clip animation system** (`CharacterAnimator`, `WeaponAnimator`, `locomotionBlend`, `footIK`, `hitReactions`, `springBones`).
- [x] **Dual-hand weapon IK** (`SupportHandIKSolver.solve()` left forend + `solveRight()` right pistol grip).
- [x] **TPV muzzle-tip tracer origin** (`TP_MUZZLE_OFFSETS` in `src/main.ts`, keeping hitscan ballistics unchanged).
- [x] **Skirt/coat floor & thigh-contact clamps** + separate `Hair_Idle` / `Hair_Move` spring damping.
- [x] **Per-weapon `FingerSurface` grip offsets** for `awp`, `ak47`, `m4a1`, `m4a4`, `deagle`.
- [x] **Auto-blink & 12 native morph expressions** in `asteria_winter.glb`.
- [ ] **Gaze-triggered blush** (`Stare_Cheyenne` pattern) for TPV/PvP proximity & camera cone.
- [ ] **TPV crosshair projection (`BP_SVProjection`)** & optional shoulder-swap key (`BP_SVKeys`).
- [ ] **Optional FPV lower body (`BP_FPBody`)** toggle.
- [ ] **Interrupt/resume idle director** for subtle idle fidgets & future voice lines.
