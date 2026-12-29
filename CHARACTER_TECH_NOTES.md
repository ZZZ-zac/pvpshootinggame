# Character Technology Reference — AsteriaRedOne V10.1

Notes extracted (read-only) from **`AsteriaRedOne V10.1 Update Pack 9442 1 2026-12-23T16-57Z gnFzv1Zht`** for future character upgrades in `cs2training` (Cheyanne / TPV / FPV / PvP).
**Source files inspected:**
- `README_V10_Update_1223d.txt`
- `AsteriaRedOne_Char_V10/KEEP_INSIDE_ASTERIA/pakchunk99-AsteriaCharRuntime_114_P.pak` (UE pak v11, ~137 MB, 901 unique `.uasset` entries)
- `AsteriaRedOne_Char_V10/KEEP_INSIDE_ASTERIA/pakchunk99-AsteriaCharSelectorWardrobe_115_P.pak` (UE pak v11, ~9.1 MB)
- `AsteriaRedOne_VoiceCN_V10/KEEP_INSIDE_ASTERIA/pakchunk99-AsteriaVoiceCNSupport_126_P.pak` (~385 MB)
- `AsteriaRedOne_VoiceJP_V10/KEEP_INSIDE_ASTERIA/pakchunk99-AsteriaVoiceJPSupport_121_P.pak` (~290 MB)

> Note: Because the assets are packed inside UE5 `.pak` v11 binary archives, this note records the verified systems from the README and the `FullDirectoryIndex` asset paths/names, plus concrete reminders for adapting those patterns into our Three.js (`src/models/cheyanne.ts`) setup later.

---

## 1. Facial Expression & Gaze-Triggered Reactions
- **Stare / Blush System (`Stare_*` — 70+ character assets, including `Stare_Cheyenne.uasset`)**:
  - From README: looking closely at a teammate triggers a **shy response with facial blush** (per-character override: *Voymastina* does not blush).
  - Asset pattern: dedicated per-character `Stare_<Char>` data/response assets rather than hardcoding one behavior for everyone.
- **Future `cs2training` reminder:**
  - Add a **blush/expression overlay or material tint** driven by camera gaze angle + distance in TPV/PvP (Cheyanne's `Face` / `Emotions` materials already exist in `cheyanne.glb`).
  - Keep a per-character config table (flags like `canBlush`, gaze trigger distance/cone, cooldown) if more models are added.
  - Pair with **eye tracking (`左目`/`右目`)** + brief head turn toward the viewer when stared at.

## 2. First-Person Arms, IK & Action Pose Layering
- **Dedicated FP Arm & Body Split**:
  - `ABP_FPArms.uasset`, `BP_FPArms.uasset`, `SK_FPArms.uasset`, `IK_FP.uasset` — separate animated FP arms rig with **IK (`IK_FP`)** driving hand placement.
  - `BP_FPBody.uasset`, `BP_FPBodyNone.uasset`, `SK_FPBody.uasset` — optional visible first-person body toggle (`BP_FPBodyNone` fallback cleanly hides it).
  - `BP_ShadowGun.uasset` — separate proxy mesh/shadow setup so shadows match held gear cleanly.
- **Base + Fit Animation Layering (`_Base` / `_Fit`)**:
  - Found in `Research/Player/FP2/<skin>/VerifiedElectricV6/` (including `cheyannedefault/VerifiedElectricV6/`):
    - `AS_ElectricV6_draw_Base` / `AS_ElectricV6_draw_Fit`
    - `AS_ElectricV6_holster_Base` / `AS_ElectricV6_holster_Fit`
    - `AS_ElectricV6_valid_start/use/end_Base` / `_Fit`
    - `AS_TabletCameraSwitch_Arm_Base` / `_Fit` + `A_TabletCameraPalm`
  - Pattern: author a **shared base animation** once (`_Base`), then apply a small **per-character proportion fit layer** (`_Fit`) for arm length, shoulder width, and hand grip.
- **Future `cs2training` reminder:**
  - Keep shared locomotion/stance math in one base layer, and use small per-model/per-weapon offset profiles (`position`, `rotation`, elbow bend) rather than duplicating full pose code.
  - Optionally add a **first-person lower body (`FPBody`)** toggle in the future alongside FPV/TPV.

## 3. Third-Person Weapon Offset & Spine Pre-Pull
- **Dedicated TP Weapon Attachment Component**:
  - `BP_PlayerThirdPerson.uasset`, `BP_PlayerTPWeaponOffset.uasset`, `Research/PlayerTPWeaponComponent/`
  - Pattern: separate **TP weapon offset/alignment** from character skeleton logic so each weapon/model pair stays cleanly anchored in the hands.
- **Spine Pre-Pull (`Research/Player/Batch/<char>/spine_pre_pull/`)**:
  - Several characters (e.g., `asteria`, `clukaydefault`, `clukeyracinggirl2`, `colphne_doppelgaenger_ssr01`, `ots14ssr0102`) carry dedicated `spine_pre_pull` assets.
  - Purpose: compensate torso/spine rotation **before** weapon/arm pose layers are applied so aiming and chest twisting don't deform sleeves or pull guns off-axis.
- **Future `cs2training` reminder:**
  - Move our per-weapon TPV offsets (`awp`, `ak47`, `m4a1`, `m4a4`, `deagle`, `katana`) into a clean data table modeled after `BP_PlayerTPWeaponOffset`.
  - Keep `lowerBody` → `upperBody` → `upperBody2` pitch/yaw cleanly budgeted so the weapon stays aligned to aim with minimal Euler compensation.

## 4. Idle Director & Context-Driven Squad Chatter Timing
- **Idle / Banter Director System**:
  - `BP_IdleDirector.uasset`, `BP_IdleSettings.uasset`, `DA_IdlePilot.uasset`, `SG_IdlePrefs.uasset`, `WBP_IdleRow.uasset`
  - `BP_ChatPack.uasset`, `BP_ChatVoice.uasset`, `BP_ChatWire1.uasset`
  - Pairwise/group dialogue assets (e.g., `Alva_Asteria.uasset`, `Alva_Asteria_Koleda_Voymastina.uasset`, `Agent_Colphne.uasset`).
- **Tunable Timing & Interruption State Machine (from README)**:
  - **Squad Chat Pause** (`5–60 s`, default `5–10 s`): quiet gap between two conversations.
  - **After a Fight / Wound / Torn Clothes** (`2–30 s`, default `3–6 s`): reactive delay before commenting on combat damage or clothing wear.
  - **Resume After Interruption** (`0.5–5 s`, default `0.5–1 s`): wait time after an order, shout, or aiming interrupts a line.
  - **Start Over Threshold** (`5–90 s`, default `10 s`): if interrupted shorter than threshold, **resume where it stopped**; if longer, **restart from line 1**.
  - Multiplayer rule: host's timing settings govern everyone.
  - Toggle keybind: `]` by default, rebindable.
- **Future `cs2training` reminder:**
  - Reuse this **interrupt/resume vs. restart** timer pattern for future bot/character voice callouts or idle fidget animations (e.g., pause idle animation when aiming/shooting; resume smoothly if brief, reset if long).

## 5. Damage / Torn-Clothes Awareness & Voice/Subtitle Decoupling
- **Combat State Triggers**: README explicitly notes reactions to **a fight, a wound, or torn clothes**.
- **Subtitle Language Decoupling**:
  - Subtitles follow the **Audio Subtitle Language** setting (`Chinese` or `English`), independently from the UI/game language.
  - Separate battle voice packs (`AsteriaVoiceCNSupport_126_P.pak` vs. `AsteriaVoiceJPSupport_121_P.pak`) with filled-in English subtitle tables (398 CN lines, 7 JP lines).
- **Future `cs2training` reminder:**
  - If adding voice lines or hit reactions later, keep subtitle text decoupled from UI language and keyed by cue ID so CN/JP/EN can be swapped cleanly.

## 6. Multiplayer Visual Binding & Character/Wardrobe Architecture
- **Multiplayer Sync Assets**: `BP_AsteriaMP.uasset`, `BP_AsteriaMP_Binding.uasset`, `BP_AsteriaMP_Hold.uasset`, `BP_AsteriaMP_Voice.uasset`, `BP_FirstPaintSync.uasset`, `BPI_FirstPaint.uasset`.
  - Pattern: separate core visual state (`Binding`), temporary hold/defer states (`Hold`), and voice/first-paint sync (`FirstPaintSync`) so late-joining or freshly spawned characters render the right model/outfit on frame 1.
- **Character Selector / Wardrobe**: `BP_Asteria_Manager`, `BP_CharacterProfile`, `BP_Wardrobe`, `BP_WardrobeMount`, `BP_WardrobeSettings`, `WBP_GroupedCharacterSelector`, `BP_DebriefPortraits`, `BP_CommanderLeadName`, `BP_CommanderSubtitleName`.
  - Pattern: data-driven `DA_<skin>` profiles decoupling portrait, name localization, voice pack, and 3D model.

## 7. Quick Priority Checklist (When Ready to Implement)
- [ ] **TPV Weapon Offset Table** (`BP_PlayerTPWeaponOffset` style) for `awp`, `ak47`, `m4a1`, `m4a4`, `deagle`, `katana`.
- [ ] **Gaze-Triggered Blush / Expression** (`Stare_Cheyenne` style) using Cheyanne's `Face` / `Emotions` materials + `左目`/`右目`.
- [ ] **Base + Fit Pose Layering** (`_Base` / `_Fit` style) for any future additional characters.
- [ ] **Interrupt/Resume Idle & Voice Director** (pause on aim/fire, resume if short, restart if > threshold).
- [ ] **FPV Lower Body Toggle** (`BP_FPBody` / `BP_FPBodyNone` style) as an optional setting.
