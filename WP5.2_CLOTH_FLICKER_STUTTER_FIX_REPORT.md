# WP 5.2 — TPV Clothing Flicker and Stuttery Movement

The clothing clipping/flickering and the stuttery body motion from the user recording (`Screen Recording 2026-12-31 at 19.32.06.mp4`, 374x980, 30 fps, 12 s, third-person over-shoulder walk) are fixed in production source. The worst garment in every upright motion, the jacket, went from 118–124° single-frame bone flips to 18–39° (backpedal 123.1° → 18.3°), hair from 57–129° to 9–17°, and the shoulder cloak (pifeng) from 39.6–88.8° to 6–10°. The stutter came from the body being drawn at the raw 64 Hz tick while the camera was interpolated; the body now renders from the same interpolated transform. The build passes, the GLB hash is unchanged, all 34 clips load, and every stress run meets the 0.30 ms budget (0.2415, 0.2480, 0.2918 ms).

## 1. Diagnosis

The frame-by-frame look at the recording found three distinct symptoms: a white patch flashing at the left hip under the plaid skirt (skirt lining / thigh showing through), the red scarf tail snapping between horizontal and vertical positions, and the body visibly stepping relative to a smooth camera.

| Symptom in the recording | Root cause | Measurement (real GLB, flickercheck) |
| --- | --- | --- |
| Coat back flickers every stride | Jacket coat chain collided against the arm capsules. Arm swing swept the arms through the coat back; in TPV the capsules used the pre-IK animation arms, which differ from the IK'd aim pose. | walk jacket max 124.1°/frame, 2574 jumps >14° in 180 frames; without arm capsules 38.9° |
| White flashes at the hip under the skirt | Skirt hem nodes rest on the thigh capsule surface (rest clearance < push radius + margin). The capsule pushed them out every substep, length re-projection pulled them back: limit-cycle chatter. | skirt walk 22.0°/frame, 65 jumps >14°; panel re-aim p95 22–38° |
| Red scarf tail horizontal, snapping | Every scarf node sat exactly on the spine capsule boundary (r 3.05 + 0.25 margin), flipping in clusters. | tape up to 77°/frame with 20–60° cluster flips |
| Interpolated cloth panels re-aim abruptly | Secondary panel bones are re-aimed by the capsule pass at contact boundaries with no temporal continuity. | panel re-aim hook p95: skirt 22°, jacket 45°, collar 35° |
| Hair / shoulder cloak whips | Light, underdamped presets with high wind response. | hair walk 66.4°/frame, pifeng walk 88.8°/frame |
| Stuttery body movement | `Player.syncCamera(alpha)` interpolated only the camera; the TPV root used `player.position/yaw` directly, so the body advanced in 64 Hz tick steps while the camera was smooth at render rate. | code inspection (main.ts TPV block vs player.syncCamera) |

## 2. Fixes by location

### `src/animation/springBones.ts`

- **Jacket capsule mask**: removed `UARM_L/R` and `LARM_L/R` from `GROUP_CAPSULE_MASK.jacket` (now `SPINE | ABDOMEN | PELVIS | THIGH_L | THIGH_R`). The sleeves are skinned to the arms, so the coat body no longer collides with its own arms. Thighs are kept (they pump 38.9° but protect the coat in crouch; without them walk was 16.6°).
- **Scarf capsule mask**: `tape` is now `NECK | ABDOMEN` (spine removed), so the tail drapes down the back instead of sitting on the spine boundary and flipping.
- **Per-group rest-skip masks** (`REST_SKIP_MODE`, `computeRestCapsuleLimits`, `pushOutCapsules`): node–capsule pairs authored resting against or inside the collider are skipped instead of being pushed every substep. The policy was measured with both harnesses: `collar`, `pifeng`, `cape` skip all such pairs (`full`); the skirt skips only pairs within 0.6 u of the surface (`boundary`), so the crouch thighs keep the full push-out (a blanket skip raised crouch skirt true-skin depth from 0.86 u to 2.25 u); jacket, tape, hair, bangs and top use the plain push-out. Arrays are preallocated `Uint8Array`s built once at bind.
- **Panel low-pass** (`secondaryPanelTau` = 0.015 s, `lowPassPanelBone`, `smoothQs`): frame-rate independent exponential blend on the 358 interpolated panel bones, applied before each bone's head is advanced so the chained panels stay consistent. The implementation is a manual nlerp with sign flip, a near-static snap (dot > 0.99999) and no allocation; measured cost is within run-to-run noise of the previous state.
- **Presets**: hair damping 6.0, cone 0.38, velocity 1.20, wind 1.20; pifeng damping 7.2, cone 0.26, velocity 1.00, wind 0.60; tape stiffness 20, damping 8.6, cone 0.42, velocity 1.40, gravity 0.45, wind 1.10.
- **Contact velocity** (`contactVelocityMode`, default 2): inelastic position update plus removal of the outward normal velocity at capsule contact.

### `src/animation/CharacterAnimator.ts`

- `AnimatorUpdateInput.postPoseHook` runs after `footIK.update` and before `springs.update`, so the cloth solver reads the IK'd arm pose. The hook deliberately does **not** call `root.updateMatrixWorld(true)`: weapon mount and support-hand IK refresh their bones with targeted `updateWorldMatrix` calls, and the solver's `ANCHOR_ORDER` refresh (root → pelvis → spine → clavicle → upperarm → lowerarm → hand) rebuilds the arm matrices. A full update here added 0.25–0.29 ms per step and pushed the stress test to 0.36–0.40 ms; removing it brought the run back to 0.24–0.29 ms.

### `src/main.ts`

- The TPV weapon mount and dual-hand IK moved out of the post-animator block into the module-level `tpvWeaponPoseBeforeCloth()` hook (same order: mount, then right grip, then left forend). `_tpvWaOutput` and `_tpvFrameDt` are captured right after `weaponAnimator.update`. `updateAnimatorDetails` (fingers/face) stays after `animator.update`.
- The TPV root now uses `player.renderPosition` / `player.renderYaw`.
- Dev-only QA capture `?capsheet=N&capafter=MS&capcrop=cx,cy,w,h` (also F8) overlays the last N rendered frames as a contact sheet.

### `src/player/player.ts`

- `renderPosition` (lerp of `previousPosition` → `position` by alpha) and `renderYaw` are set inside `syncCamera(alpha)`. The TPV body, muzzle and weapon mount now use exactly the same interpolated transform as the camera, removing the 64 Hz body judder.

## 3. Flicker before/after

`flickercheck.mjs` on the real GLB, 180 frames per motion, per-bone world-rotation delta. "Before" restores the pre-WP5.2 state in-process (`JACKET_ARMS RESTCLEAR=0 CONTACT=0 TAU=0 OLDPRESETS`).

| Motion | Group | Before max °/frame (jumps >14°) | After max °/frame (jumps >14°) |
| --- | --- | --- | --- |
| walk | jacket | 124.1 (2574) | 38.9 (119) |
| walk | skirt | 22.0 (65) | 19.6 (4) |
| walk | hair | 66.4 (76) | 9.1 (0) |
| walk | pifeng | 88.8 (54) | 8.1 (0) |
| walk | tape | 11.3 (0) | 11.4 (0) |
| run | jacket | 118.5 (3553) | 28.8 (114) |
| run | skirt | 30.0 (154) | 17.7 (30) |
| run | hair | 57.2 (103) | 10.9 (0) |
| run | pifeng | 39.6 (99) | 10.3 (0) |
| run | tape | 23.6 (43) | 18.0 (3) |
| strafe | jacket | 39.5 (91) | 14.7 (3) |
| strafe | tape | 28.8 (40) | 21.0 (22) |
| backpedal | jacket | 123.1 (2405) | 18.3 (9) |
| backpedal | hair | 129.3 (22) | 16.9 (1) |
| backpedal | tape | 23.1 (7) | 18.6 (4) |
| crouch | jacket | 55.7 (799) | 60.7 (653) |
| crouch | skirt | 33.1 (125) | 29.1 (75) |
| crouch | hair | 61.1 (34) | 25.5 (6) |
| crouch | pifeng | 17.9 (2) | 10.1 (0) |

Cape (13–35°), bangs (8–26°) and collar (2–7.5°) were essentially unchanged; collar and bangs counts are small (0–2 jumps >14° outside crouch).

## 4. Clipping regression

`clipcheck.mjs` (real skinned vertices, body-skin grid) with `WP52BEFORE` restoring the pre-WP5.2 solver in-process. True-skin max = cloth vertex depth behind the nearest body surface, lower is better.

| Motion | Group | Skin before → after (u) | Capsule vertices before → after |
| --- | --- | --- | --- |
| walk | jacket | 2.86 → 1.73 | 514 → 40 |
| run | jacket | 2.59 → 1.76 | 968 → 13 |
| land | jacket | 2.18 → 1.77 | 2147 → 473 |
| walk | skirt | 0.96 → 0.97 | 57 → 106 |
| crouch | skirt | 0.86 → 0.86 | 2 → 65 |
| land | skirt | 0.94 → 0.95 | 520 → 616 |
| walk | collar | 0.75 → 0 | 6288 → 2966 |
| run | cape | 1.94 → 1.57 | 10 → 0 |
| land | pifeng | 1.36 → 1.32 | 17449 → 9916 |
| jump | hair | 2.64 → 1.84 | 262 → 249 |
| walk | tape | 1.46 → 1.80 | 1882 → 0 |

Skirt capsule node counts are higher after only because boundary-resting hem nodes are now skipped by design (they are measured as "inside" the collider but keep their authored rest position). Ring stretch fell in every motion (walk 0.356 → 0.303, run 0.384 → 0.320, jump 0.349 → 0.314, flick 0.331 → 0.307). Ground penetration stayed 0 and capsule freshness stayed 0 in all modes.

The scarf's true-skin depth rose because the tail now hangs naturally against the coat's back instead of being held off the body by the spine capsule; those nodes sit between the body and the coat, under the jacket mesh.

## 5. Performance

`node scripts/stress_test_animator.mjs`: final three runs 0.2415, 0.2480, 0.2918 ms average step time (budget 0.30 ms), all assertions passed. HEAD (without any WP 5.0–5.2 work) measured 0.1317–0.3176 ms across repeated interleaved runs; the host was heavily loaded during this session (load average ~14), so absolute numbers swing by ~0.1 ms. The low-pass adds no measurable time after the nlerp/snap change (TAU on 0.248 min vs TAU off 0.263 min, interleaved). The largest cost found during tuning was the redundant full `updateMatrixWorld(true)` in the post-pose hook, now removed.

## 6. Gates

- `npx tsc --noEmit`: clean.
- `npm run build`: passes (1.34 s).
- `public/models/asteria_winter.glb` SHA-256 `bfcfdcd3d3af73db4a5bfacb92ea70a691ed632b8de6ad09e65f1bcaf662a544`: unchanged.
- 34 clips load (stress asserts `animator.clips.size === 34`); `index.json` is the 35th JSON file.
- clipcheck, armcheck, remotecheck, check_footik_glb, legprobe, convcheck (PASS), vmcheck (PASS): all exit 0. armcheck right-hand grip error 0.253–0.289 u, identical to WP 5.1; remotecheck: no NaNs, LOD tiers OK.
- Preserved: `traceShot()`, `TP_MUZZLE_OFFSETS`, the dual-hand IK order (mount, right grip, left forend, post-bend hand refresh), `idleClipFor()`, camera-roll assignments. No per-frame allocations were added (scratch quaternions, preallocated skip masks).

## 7. Live capture

Backpedal in TPV, 12 rendered frames (6.29–6.48 s) cropped over the shoulders and back: the red scarf tail hangs down the back on the character's right, the coat back and plaid skirt hem are stable, no white flashes or per-frame cloth flips.

![TPV backpedal contact sheet](.manus/visual-check/WP52_tpv_backpedal_contact_sheet.png)

## 8. Remaining limitations

- **Crouch jacket** (55.7° → 60.7°): the crouch thigh rotation sweeps through the coat hem. A boundary rest-skip for the jacket changed nothing (no boundary-resting pairs), and removing the thigh capsules would let the legs poke through the coat. Not visible in the user's upright walking recording.
- **Cape flicker** (13–35°) is unchanged; it is driven by the cape's own 9-link wave presets, not by a capsule fight.
- **Tape skin depth** is higher (see section 4) because the scarf rests against the back under the coat.
- The in-app browser does not support Pointer Lock; movement was driven with `?nolock` keyboard input and mouse-look was not verified.
- Harness scripts used for this work (`flickercheck.mjs`, `clipcheck.mjs`, `clipcheck_wp52.mjs`, `scripts/.stress_toggle.mjs`) live outside the production build; the temporary toggle copy in `scripts/` is removed.
- The changes and reports are in the local working tree. No commit or push was made.
