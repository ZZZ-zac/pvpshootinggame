# 地WP 5.0 — Cloth / Hair / Skirt / Jacket / Cape Clipping Fix

All numbers come from `node_modules/.cache/manus/clipcheck.mjs`, a Node harness that loads the real GLB (bones plus CPU-skinned vertices from `JOINTS_0/WEIGHTS_0/IBMs`) and the 34 clips, then drives the real `CharacterAnimator.update()` call that `main.ts` uses through idle, walk, run, crouch, jump, flick180, hit and stagger (180 frames each, LOD0). Units are GLB units (u). `u` is the same unit used by Phase 2 verification.

## 1. Diagnosis (which of root causes 1–6 apply)

| # | Root cause | Evidence (before fix) | Applies |
| --- | --- | --- | --- |
| 1 | Verification path ≠ gameplay path | Phase 2 measured **nodes** only. Real-path skinned **vertices** were 1.68–2.39 u inside capsules on 100 % of frames (idle 1.68, walk 2.39, run 2.38). Nearest-skin depth: cape idle 4.10 u, hair 1.91, tape 1.83, skirt 1.14. The rest/bind pose is clean (skirt 0.24, jacket 0.40), so the simulation, not the authored mesh, caused it. | **Yes** |
| 2 | Stale capsules | `footIK` ran **after** `springs.update()`, so leg capsules used the previous frame's leg pose. Calf residual (capsule vs bone) was up to **20.4 u** in walk, 22.6 u in run, 19.3 u in jump, 19.4 u in flick180 (idle 0.046). | **Yes** |
| 3 | Constraint order | `--diag` hook: post-capsule penetration was **0 on every frame**, but final node penetration was 0.06–0.51 u. The length re-projection after the capsule push pulled nodes back inside. | **Yes** |
| 4 | Coverage / radius | Thigh skin radius p50 3.4 u vs capsule 2.40; upper arm ~2.0 vs 1.75; lower arm 1.34 vs 1.45. There was no abdomen capsule (pelvis→spine_01 gap). Mesh hems extend 2.5–3.8 u past the last node with no capsule test. Panel (secondary) tips were never tested. | **Yes** |
| 5 | Own-char LOD | Own character was already LOD0 in TP and FP (DevPanel telemetry `LOD0`, `capsules: 13`). Remote tiers were 15/40/80 m. | Partial (only remote) |
| 6 | Self-clip / ground | Cape L/R ring chord collapsed 15.1 u → 1.8 u (12 %) in idle; hair L06 | R06 5.3 → 1.5 u (29 %); jacket hem ring 37–52 %; skirt ring compressed to 69 %. The cape and hair had **no weft links**. Ground penetration was 0 before and after. |

## 2. Fix diff (exact, by location)

`src/animation/springBones.ts`

- `stepVerlet()`: reordered to run, per iteration: (A) cone clamp + exact length for all chains → (B) weft → (C) `pushOutCapsules` → ground → length re-projection → **final capsule push ×2 + ground clamp last**. The comment anchors `// [clip-hook:post-capsule]` / `// [clip-hook:final]` are kept. Zero allocations: scratch `_capX/_capY/_capZ`.

- New `pushOutCapsules(nx, ny, nz, mask, margin)`: swept-segment clamp with an AABB pre-reject expanded by the margin.

- Capsules: added `abdomen` (pelvis→spine_01, r 2.90, `CAP_ABDOMEN` = 1<<12). Radii: neck 1.80, chest 3.05 (t 0.10–0.80), pelvis 2.75, thigh 3.00, calf 2.05, upper arm 1.95, lower arm 1.60. The abdomen capsule is in the cape, skirt, jacket, top and tape masks.

- New tables `GARMENT_COLLISION_MARGIN` (hair .30, bangs .20, cape .50, pifeng .40, collar .20, tape .25, skirt .40, jacket .40, top .25), `GARMENT_MARGIN_DEPTH_RAMP` (added at the last node: skirt 1.2, jacket 1.0, cape 1.6, hair 0.5, …) and `GARMENT_HEM_EXTENSION` (u: skirt 3.0, jacket 3.0, cape 2.5, hair 2.0, tape 2.0, …). `VerletChain` gained `collisionMargin`, `hemExtension`, `marginRamp`, `swingWorldQs` and `prevSwingWorldQs`.

- Weft presets raised (hair .30, cape .50, pifeng .35, collar .30, tape .20, skirt .50, jacket .55). New links: cape L1↔R1; hair MB01↔LB01, MB01↔RB01, LB01↔L06, RB01↔R06; pifeng ring.

- `writeBackChains()`: computes a world-basis swing for each segment (`swingWorldQs`, lagged copy in `prevSwingWorldQs`). Adds hem clearance for the last primary bone: it tests the tip plus `hemExtension` with margin × (1 + ramp) and re-aims the bone if the test fails.

- `writeBackSecondaries()`: blends the world-basis swing with lag and converts it to local (`restWQ⁻¹ · swingWorld · restWQ`). Adds a panel-tip capsule pass: for each depth it tests the tip and the hem-extended tip with a ramped margin, then re-aims the panel bone (`setFromUnitVectors` + basis conversion). Uses the preallocated `_v1w`.

- `REMOTE_LOD_TIERS` tightened 15/40/80 → **12/32/60 m**.

`src/animation/CharacterAnimator.ts`

- `footIK` now runs **before** `springs.update()`, so capsules are built from the current leg pose.

Dev-only QA hooks (compiled out of production via `import.meta.env.DEV`): `src/core/input.ts` `?nolock` accepts keys when the browser rejects Pointer Lock; `src/main.ts` `?tpzoom` / `?tppitch` zoom and pitch the TPV camera for close-up screenshots (default 1 / 0).

## 3. Before / after numbers (real gameplay path, LOD0, 180 frames)

Node penetration (Phase 2 style, u):

| motion | before | after |
| --- | --- | --- |
| idle | 0.14 | 0.00 |
| walk | 0.09 | 0.00 |
| run | 0.10 | 0.01 |
| crouch | 0.06 | 0.00 |
| jump | 0.38 | 0.10 |
| flick180 | 0.23 | 0.00 |
| hit | 0.39 | 0.08 |
| stagger | 0.51 | 0.00 |

Skinned vertices vs capsules: max 1.68/2.39/2.38 → 1.41/2.31/2.24 u (idle/walk/run). This metric uses the **raw** capsule radius without the garment margin, and it is dominated by hem-extension vertices between ring depths.

Cloth behind the nearest body skin (max, u):

| garment | before | after |
| --- | --- | --- |
| cape idle | 4.10 | 2.48 (worst neighbour is the Bag accessory) |
| skirt walk | 2.93 | 1.39 |
| hair idle | 1.91 | 1.74 |
| jacket idle | 1.15 | 0.61 |
| tape idle | 1.83 | 2.33 (residual, not visible in browser) |
| jacket walk | 1.42 | 3.38 (residual: a vertex 1.3 u inside the raw thigh_r capsule near the hip; not visible in the browser walk/run/crouch captures) |

Capsule freshness: 0.000 u in every motion (before: calf 19–23 u). Ground penetration: 0.00 (hem above groundY + 1.2).

Self-clip: the cape ring chord is 98–112 % in walk (before 72 %); the hair L/R chord is 71–75 % (before 29 % in idle); the jacket hem chord is 52–66 % (before 40 %); the skirt ring is 77–90 % (before 69 %).

Remote: at 20 m (LOD1) node ≤ 0.00 u and vertex ≤ 2.64 u; at 60 m (LOD2) node ≤ 0.10 u and vertex ≤ 2.87 u. Not worse than local LOD0. Freshness at remote tiers is 4.6–20.8 u, because the sim runs only on integrated frames (2nd / 4th), which is by design.

## 4. Gates

- `tsc --noEmit`: 0 errors. `npm run build`: ok (1.6 s).

- `scripts/stress_test_animator.mjs`, idle machine, ×3: avgStepMs 0.254 / 0.272 / 0.284 ms (budget 0.30; end of Phase 4 was 0.192). All PASS. The added cost is offset for remotes by the tighter LOD tiers (LOD2 0.0088 ms/frame at 4000 u). Own-char collision stays on at full quality.

- Regression harnesses all exit 0: armcheck (hand grip err 0.25–0.29 u), remotecheck, check_footik_glb, legprobe, convcheck (PASS), vmcheck (PASS).

- `public/models/asteria_winter.glb` SHA-256 = `bfcfdcd3…a544` (unchanged). `index.json` = 34 clips. No clip JSON was written by this work. 14 clip JSONs show as modified in git, but their mtime is 13:19, from earlier phase work.

- Zero allocations in `update()`: `stepVerlet`, `pushOutCapsules`, `writeBackChains` and `writeBackSecondaries` use only preallocated scratch (`_v0/_q0/_swingWQ/_capX/Y/Z`; `getWorldPosition(this._v1w)`).

## 5. Browser (in-app browser, TPV, own character)

Walk / run / crouch_walk back view (zoomed): the skirt hem stays over the thighs, with no thigh skin through the skirt; the jacket hem stays over the skirt; the hair rests on the back. 54–60 FPS; physics 0.3–0.6 ms for 34 chains (DevPanel). Physics tab: capsules 13, LOD0. The capsule wireframes envelop the torso, hips, thighs, arms and neck. Turning **Body Collisions Enabled** off visibly collapses the skirt hem inward, so the toggle is live. Remote tiers were verified numerically (LODM=20/60 m), not visually, because the Pointer Lock-less browser cannot drive the camera to a 20 m/60 m remote.
