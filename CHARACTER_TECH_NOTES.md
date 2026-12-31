# Character Technology Reference — AsteriaRedOne V10.1

Notes extracted (read-only) from **`AsteriaRedOne V10.1 Update Pack 9442 1 2026-12-23T16-57Z gnFzv1Zht`** as a design reference and implementation tracker for `cs2training` (`public/models/asteria_winter.glb`, `src/models/cheyanne.ts`, `src/animation/`).
**Source files inspected:**
- `README_V10_Update_1223d.txt`
- `AsteriaRedOne_Char_V10/KEEP_INSIDE_ASTERIA/pakchunk99-AsteriaCharRuntime_114_P.pak` (UE pak v11, ~137 MB, 901 unique `.uasset` entries)
- `AsteriaRedOne_Char_V10/KEEP_INSIDE_ASTERIA/pakchunk99-AsteriaCharSelectorWardrobe_115_P.pak` (UE pak v11, ~9.1 MB)
- `AsteriaRedOne_VoiceCN_V10/KEEP_INSIDE_ASTERIA/pakchunk99-AsteriaVoiceCNSupport_126_P.pak` (~385 MB)
- `AsteriaRedOne_VoiceJP_V10/KEEP_INSIDE_ASTERIA/pakchunk99-AsteriaVoiceJPSupport_121_P.pak` (~290 MB)

> Note: Because the assets are packed inside UE5 `.pak` v11 binary archives, this note records the verified systems from the README and `FullDirectoryIndex` asset paths/names, plus current implementation status in `cs2training`.

---

## 1. Facial Expression & Gaze-Triggered Reactions
- **Stare / Blush System (`Stare_*` — 70+ character assets, including `Stare_Cheyenne.uasset`)**:
  - Looking closely at a teammate triggers a **shy response with facial blush** (per-character override: *Voymastina* does not blush).
- **`cs2training` status:**
  - **Implemented:** 12 native facial expression morph targets driven directly in `src/models/cheyanne.ts` (`まばたき`, `ウィンク`, `笑い`, `じと目`, `怒り`, `困る`, `びっくり`, `照れ`, `あ`, `口角上げ`, `瞳小`) with auto-blink and combat/hit reaction weighting.
  - **Future work:** Proximity + camera-cone gaze-triggered blush and head/eye look-at tracking in TPV/PvP.

## 2. First-Person Arms, IK & Action Pose Layering
- **Dedicated FP Arm & Body Split**:
  - `ABP_FPArms.uasset`, `BP_FPArms.uasset`, `SK_FPArms.uasset`, `IK_FP.uasset` — separate animated FP arms rig with **IK (`IK_FP`)** driving hand placement.
  - `BP_FPBody.uasset`, `BP_FPBodyNone.uasset`, `SK_FPBody.uasset` — optional visible first-person body toggle.
  - `BP_ShadowGun.uasset` — separate proxy mesh/shadow setup.
- **Base + Fit Animation Layering (`_Base` / `_Fit`)**:
  - Pattern: author a **shared base animation** once (`_Base`), then apply a small **per-character proportion fit layer** (`_Fit`) for arm length, shoulder width, and hand grip.
- **`cs2training` status:**
  - **Implemented:** Dual-hand two-bone IK solver (`src/animation/supportHandIK.ts`: `solve()` left forend + `solveRight()` right pistol grip), shared FP/TP state machine (`src/animation/WeaponAnimator.ts`), and 34-clip `CharacterAnimator.ts`.
  - **Future work:** Optional first-person lower body (`FPBody`) toggle and `_Base`/`_Fit` layering if additional character models are added.

## 3. Third-Person Weapon Offset & Spine Pre-Pull
- **Dedicated TP Weapon Attachment Component**:
  - `BP_PlayerThirdPerson.uasset`, `BP_PlayerTPWeaponOffset.uasset`, `Research/PlayerTPWeaponComponent/`
- **Spine Pre-Pull (`Research/Player/Batch/<char>/spine_pre_pull/`)**:
  - Compensates torso/spine rotation **before** weapon/arm pose layers are applied.
- **`cs2training` status:**
  - **Implemented:** `TP_WEAPON_OFFSETS` table in `src/models/cheyanne.ts`, right-shoulder pocket mount offsets + `TP_MUZZLE_OFFSETS` in `src/main.ts`, and `spine_pre_pull` yaw compensation in `src/models/cheyanne.ts` (for `awp`, `ak47`, `m4a1`, `m4a4`, `deagle`).

## 4. Idle Director & Context-Driven Squad Chatter Timing
- **Idle / Banter Director System**: `BP_IdleDirector.uasset`, `BP_IdleSettings.uasset`, `DA_IdlePilot.uasset`, `SG_IdlePrefs.uasset`, `WBP_IdleRow.uasset`, `BP_ChatPack.uasset`, `BP_ChatVoice.uasset`, `BP_ChatWire1.uasset`.
- **Tunable Timing & Interruption State Machine (from README)**:
  - **Squad Chat Pause**: `5–60 s` (default `5–10 s`)
  - **After a Fight / Wound / Torn Clothes**: `2–30 s` (default `3–6 s`)
  - **Resume After Interruption**: `0.5–5 s` (default `0.5–1 s`)
  - **Start Over Threshold**: `5–90 s` (default `10 s`) — resume if shorter, restart if longer
  - Multiplayer rule: host's timing settings govern everyone. Toggle keybind: `]` by default.
- **`cs2training` status:** **Future work** (not yet implemented).

## 5. Damage / Torn-Clothes Awareness & Voice/Subtitle Decoupling
- **Combat State Triggers**: reactions to **a fight, a wound, or torn clothes**.
- **Subtitle Language Decoupling**: subtitles follow the Audio Subtitle Language setting (`Chinese` or `English`), independently from UI language.
- **`cs2training` status:** **Future work** (directional hit reaction animations and hit morphs are implemented; voice/subtitle system is not).

## 6. Multiplayer Visual Binding & Character/Wardrobe Architecture
- **Multiplayer Sync Assets**: `BP_AsteriaMP.uasset`, `BP_AsteriaMP_Binding.uasset`, `BP_AsteriaMP_Hold.uasset`, `BP_AsteriaMP_Voice.uasset`, `BP_FirstPaintSync.uasset`, `BPI_FirstPaint.uasset`.
- **Character Selector / Wardrobe**: `BP_Asteria_Manager`, `BP_CharacterProfile`, `BP_Wardrobe`, `BP_WardrobeMount`, `BP_WardrobeSettings`, `WBP_GroupedCharacterSelector`, `BP_DebriefPortraits`, `BP_CommanderLeadName`, `BP_CommanderSubtitleName`.
- **`cs2training` status:** **Future work** (single character `asteria_winter.glb` currently active).

## 7. Quick Implementation Checklist
- [x] **TPV Weapon Offset Table** (`BP_PlayerTPWeaponOffset` style) for `awp`, `ak47`, `m4a1`, `m4a4`, `deagle` (right-shoulder pocket + `TP_MUZZLE_OFFSETS`).
- [x] **Dual-Hand Weapon IK** (`solve()` left forend + `solveRight()` right pistol grip in `src/animation/supportHandIK.ts`).
- [x] **Spine Pre-Pull & Composable Pose Layers** in `src/models/cheyanne.ts`.
- [x] **Auto-Blink & Morph Expression Driver** (12 native morph targets in `asteria_winter.glb`).
- [ ] **Gaze-Triggered Blush / Head Look-At** (`Stare_Cheyenne` style) for TPV/PvP.
- [ ] **Base + Fit Pose Layering** (`_Base` / `_Fit` style) for additional characters.
- [ ] **Interrupt/Resume Idle & Voice Director** (pause on aim/fire, resume if short, restart if > threshold).
- [ ] **FPV Lower Body Toggle** (`BP_FPBody` / `BP_FPBodyNone` style) as an optional setting.
