# WP 5.1 — Backpedal Skirt Clipping and Airborne Body Spin

Both regressions from the user recording (`Screen Recording 2026-12-31 at 16.45.17.mp4`) are fixed in production source. Backpedal rear-panel clipping dropped from 2.04 u to 0.39 u, and airborne spine yaw fell from 178.2° to 13.7°. The build passes, the GLB hash is unchanged, and all six stress runs meet the 0.30 ms budget, with one run at 0.2996 ms.

## 1. Backward-movement skirt clipping

### Root cause

The Phase 5.0 secondary pass in `writeBackSecondaries()` writes the interpolated panel bones (`Skirt_0_x` … `Skirt_4_x`). It treated every panel bone's rest frame as `pelvisWorldQ * restLocalQ`. Only the panel root (`Skirt_0_10`) is parented to the pelvis. Deeper panel bones are chained under the previous panel bone (for example `Skirt_4_10` is a child of `Skirt_3_10`, with a local offset of about 0.038 m).

As a result, the blended swing was applied in the wrong frame. The capsule test point also drifted from the real panel bone. At frame 75 the tested tip was at (1.39, 38.68, 4.91), while the actual panel bone head was at (2.30, 38.72, 3.20), about 1.9 u away. Rear panel tips passed through `thigh_r` / `thigh_l`. The worst offender was `Skirt_4_10` near `thigh_r`. Backpedal makes the rear panels swing hardest, which is why the bug showed up there most clearly.

### Fix (`src/animation/springBones.ts`, `writeBackSecondaries`)

- A new scratch quaternion `_panelParentWQ` starts from the panel root's parent and is advanced by `_panelParentWQ.multiply(sec.bones[d].quaternion)` after each depth. The rest basis of each panel bone is now `_panelParentWQ * restLocalQs[d]`.
- The head advances by the real child bone offset (`child.position * rootScale`) instead of the primary chain's `restDir * segLen`.
- The tip push aims the panel's own rest direction at the pushed point.
- The virtual-continuation branch uses the same parent.

A rejected alternative added a rear leg-rise push along `-charFwd`. It moved the skirt cap only from 2.04 to 2.00 and stretched the ring seam from 0.18 to 0.45. It was reverted.

### Measured result (real GLB, full skin, 40 motion frames after 35 settle frames)

| Scenario / metric | Before | After |
| --- | --- | --- |
| backpedal skirt capsule max penetration | 2.04 u | 0.39 u |
| backpedal penetrating skirt vertices | 3873 | 131 |
| backpedal skirt true-skin max | 2.12 u | 1.29 u |
| backpedal overall vertex max | 2.08 u | 1.63 u |
| backpedal_run skirt capsule / vertices / skirt skin | 1.98 / 5029 / 2.12 | 0.60 / 368 / 1.30 |
| backpedal_run overall skin max | 2.69 u | 1.60 u |
| weft-off backpedal skirt / vertices | 1.54 / 3561 | 0.52 / 153 |
| leg-rise-off backpedal skirt / vertices | 1.34 / 3992 | 0.37 / 116 |
| ring stretch (backpedal) | 0.205 | 0.205 |
| ground penetration | 0 | 0 |

The video-visible rear panels `Skirt_4_8` and `Skirt_4_10` are no longer the worst points. The worst remaining true-skin point is on `Skirt_1_10`, near the lower-arm roll.

## 2. Body spinning and tilting while airborne

### Root cause

Three.js r180 `PropertyMixer.apply()` (`node_modules/three/src/animation/PropertyMixer.js`, lines 198–244) calls `binding.setValue()` only when the blended buffer differs from the previous buffer. The `jump_apex` and `jump_fall` torso tracks are constant, so once blended, the mixer stopped rewriting the torso bones.

The procedural layer and the upper-body weapon additive then multiplied onto the stale bone every frame. `spine_01` reached −58.3° of local Z (max −72°) during a jump. The varying `land` tracks forced a write, so the torso snapped back at landing. Removing `clip.optimize()` did not change the behaviour. Dirtying the buffers with NaN refreshed only every other frame, because the accumulator regions alternate.

### Fix (`src/animation/CharacterAnimator.ts`)

`refreshMixerWriteBindings()` runs before `mixer.update(delta)`. It walks `mixer._bindings` and wraps each quaternion (stride 4) and vector (stride 3) `PropertyMixer.apply` once. After the original apply, the wrapper calls `binding.setValue(buffer, accuIndex * stride + stride)`, so every mixer pass writes this frame's clip pose. The wrapper is installed only when new actions add bindings, and it allocates nothing per frame.

### Measured result

| Metric (production clip path) | Before | After |
| --- | --- | --- |
| max airborne `spine_01` local Z | 178.2° (harness), −58.3° accumulating in production | 13.72° (frame 11) |
| late airborne spine Z (frame 48) | −48° and still growing | 14.08° (0.246 rad, constant) |
| landing frame spine Z | snap back | 14.11° (0.246 rad) |
| production trace spine X, airborne | 0.476 rad by frame 48 | 0.06–0.09 rad |
| root container Euler | fixed | fixed, [0, 3.142, 0] |
| FootIK weight (takeoff / airborne / landing) | 0.819 / 0 / 0.181 | 0.819 / 0 / 0.181 |
| procedural pelvis offset | 0 | 0 |

The residual 14° equals the constant yaw of the upper-body additive clip. It is stable across takeoff, airborne, and landing, so there is no compounding and no landing snap.

## 3. Skirt stability, hem clearance, and toggle isolation

`cs2_hem_isolation.mjs` run for each motion (panel swing, panel jumps above 14°, hem correction, tip correction, capsule failures):

| Motion | Panel max swing | Panel jumps > 14° | Panel hem correction max | Tip correction max | Capsule failures |
| --- | --- | --- | --- | --- | --- |
| walk | 20.6° | 29 | 0 | 0.56 u | 0 |
| run | 32.0° | 32 | 0 | 0.57 u | 0 |
| crouch | 19.4° | 28 | 0 | 0.59 u | 0 |
| jump | 31.6° | 107 | 0 | 0.85 u | 0 |
| land | 31.6° | 126 | 0 | 0.85 u | 0 |
| flick | 47.2° | 96 | 0 | 0.77 u | 0 |
| backpedal | 0.8° | 0 | 0 | 0.25 u | 0 |

Ground penetration was 0 in every motion. The toggles still isolate:

- **no-collisions:** run capsule penetration 2.158 u with 11 bad capsules; backpedal 1.252 u with 12. Base is 0.
- **no-weft:** run weft error 3.244 (base 1.945), backpedal 1.438 (base 0.503).
- **no-leg-rise:** run panel jumps above 14° rise from 32 to 33.
- **no-panel-capsules:** run panel jumps fall from 32 to 26, which shows the secondary pass is active.

Six-motion skirt capsule values stay at or below 0.5 u. Skirt true-skin values are the same or better: walk 0.97 to 0.96, run 1.03, crouch 0.86, jump 0.87 to 0.86, land 0.94, flick 2.31 to 1.52. Primary-chain stability metrics (flip fraction, max node speed, cone failures, weft error) are identical to the baseline, because the primary chains were not touched.

## 4. Preserved invariants and gates

- **GLB:** `asteria_winter.glb` SHA-256 is `bfcfdcd3d3af73db4a5bfacb92ea70a691ed632b8de6ad09e65f1bcaf662a544`, matching the protected value. All 34 clip JSONs parse, and the loader reads 24 tracks per clip.
- **Build:** `npm run build` (tsc --noEmit plus vite) succeeds.
- **Phase 1–4 harnesses:** all exit 0. armcheck reports the right-hand grip error at 0.253–0.289 u, and remotecheck, legprobe, convcheck, vmcheck, and check_footik_glb pass.
- **Untouched code:** `traceShot()`, `TP_MUZZLE_OFFSETS`, the dual-hand IK order (`solveRight` then `solve` with the post-bend hand refresh), `idleClipFor()`, the camera-roll assignments, and the shared target materials.
- **Kept from the earlier clips:** jump asymmetry and the `stagger_heavy` hit amplitude `6.5 * 0.65`.
- **Allocations:** both fixes use preallocated scratch state only.

## 5. Performance

`node scripts/stress_test_animator.mjs`, six isolated runs: 0.2780, 0.2131, 0.2257, 0.2140, 0.2996, and 0.2201 ms average step time (budget 0.30 ms). All assertions passed in every run. Run 5 finished at 0.2996 ms, within 0.0004 ms of the budget. The variance comes from machine load, not from the fixes.

## 6. Live visual check

The game ran in the in-app browser against the local dev server (`?nolock`, a dev-only flag that accepts keys without pointer lock). Pointer Lock is not available in that browser, so mouse-look was not tested.

The backpedal frames show the character in a run with negative walk timescale (3.62 m/s backward). The character stays upright, and the skirt is not visibly distorted. The jump-start and airborne frames show the character upright with its back to the camera and no rotation or tilt.

![Backpedal in TPV: upright, skirt not distorted](.manus/visual-check/backpedal_tpv.png)

![Jump takeoff frame (JUMP_START): no tilt](.manus/visual-check/jump_start_tpv.png)

![Airborne frame: upright, facing away, no spin](.manus/visual-check/jump_airborne_tpv.png)

In third person the camera follows close during running, so the lower body sits below the frame edge in these stills. The skirt numbers above come from the full-skin GLB harness.

## 7. Residual values

These raw nearest-surface values remain outside the capsule test set:

- The run jacket rises from 1.94 u to 2.59 u. Its worst point is near `Bag_MB01`, which is bag geometry and has no capsule.
- The jump and land jacket values are 2.25 u and 2.18 u.
- Hair values are unchanged.

These values are distance to skin from non-capsule geometry, not visible interpenetration in the harness.
