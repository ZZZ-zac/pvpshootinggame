# CS2 Training Lab — Work Summary

## Scope

This summary records the review, implementation phases, and regression work completed in this project through Phase 5.2. The work focused on making the Asteria character motion more natural, improving weapon posing and aiming, strengthening cloth simulation, improving rendering, and fixing the regressions visible in the user's December 31, 2026 videos.

## Initial review and work plan

The project was reviewed with the Asteria character resource as the focal point. The improvement plan was organized into staged work packages so animation ownership, pose correctness, procedural motion, rendering, and cloth simulation could be updated and checked incrementally. Work proceeded through Phases 1–4, then Phase 5.0 cloth clipping work, Phase 5.1 fixes for skirt clipping while moving backward and body spin while airborne, and Phase 5.2 fixes for third-person clothing flicker and stuttery movement.

## Phase 1 — animation pipeline and pose foundations

Established a single-owner animation pipeline for the character pose and addressed axis and vertical-aim foundations. These constraints were kept in place throughout later phases: the root-facing convention, camera-roll assignments, and weapon pose ownership were not replaced by competing pose writers.

## Phase 2 — secondary motion foundation

Built the spring/Verlet foundation for garment and hair chains. The later Phase 5.0 measurements showed why node-only checks were inadequate: the bone-tip simulation could look acceptable while the skinned garment vertices still passed into the body. Phase 5.0 therefore moved validation onto the real character update path and the actual skinned mesh.

## Phase 3 — foot placement, weapon IK, motion clips, and remote avatars

**Foot IK (WP 3.1):** Reworked foot placement around an analytic two-bone solve using the character's captured leg lengths. Added planted-foot world locking, reach-based release, airborne/jump release, knee-pole handling, and ground-normal alignment for ramps. On the real GLB, the flat-ground pelvis offset was 0, no knee inversion was observed, and ramp alignment produced a +10.7° forward foot elevation versus −18.8° with alignment disabled in the first measured ramp check. A later clip check measured +9.3° versus −18.9°.

**Weapon pose and arm IK (WP 3.2):** Added a decoupled shoulder-relative weapon mount, weapon-specific pocket offsets, TP recoil/sway, and exact two-bone arm aiming. Kept the dual-hand order: place the weapon, solve the right grip, then solve the left forend with reach clamping and post-bend hand refresh. The real-GLB arm check measured right-hand grip error of about 0.26–0.29 u. `traceShot()` and `TP_MUZZLE_OFFSETS` remained unchanged.

**Motion clips and remote animation (WP 3.3):** Updated procedural motion for stance and knee absorption, heel strike and toe-off, arm lag, counter-strafe braking, pelvis motion, and asymmetric jump/land poses. Restored and retained the full 34-entry clip index after procedural generation. Clip loop seams were measured at no more than 0.18°. Migrated remote avatars to the character animator and added distance-based animation LOD tiers at 12/32/60 m. Remote checks reported no NaNs; grip error was generally 0.16–0.37 u, with one single-frame landing outlier.

## Phase 4 — character rendering, shadows, aiming, and viewmodel ownership

**Character rendering (WP 4.1):** Extracted the character's material maps and added normal/AO/RMO-based shading, cel-specular response, a hair highlight ring, and an optional GF2 ramp. Added a ground contact shadow and live Render controls to the development panel. Fixed the shader injection point so the added lighting code runs before the final toon material output. Browser checks reported 12 of 12 character materials bound, no GL errors, and a visible contact shadow.

**Third-person aiming and reticle (WP 4.2):** Added eased TP weapon aim convergence toward the current shot direction and a projected third-person reticle. The convergence harness measured settled muzzle error of about 0.03–0.05° with convergence, compared with 15–17.6° without it; a 40° flick returned below 0.05° within 30 frames.

**First-person viewmodel ownership:** Made `applyViewmodelWeaponPose()` the single owner of the viewmodel group transform. Removed competing transform writes and retained animation-specific weapon parts and effects in their existing ownership path. The viewmodel regression harness passed 7 of 7 checks.

## Phase 5.0 — cloth, hair, skirt, jacket, and cape clipping

Replaced node-only confidence with a real-path harness that loads the protected GLB, skins actual vertices, and drives the real animator through idle, locomotion, crouch, jump, hit, stagger, and flick motions.

The diagnosis found several interacting issues: foot IK updated after cloth, capsule pushes could be undone by length projection, the body capsule set lacked abdomen coverage and undersized some radii, garment hems extended past tested bone tips, and some garment chains lacked cross-links. The fix moved foot IK before cloth, re-ordered capsule and ground constraints, added an abdomen capsule and adjusted coverage/radii, added garment margins and hem extension checks, connected additional cross-links, added interpolated panel-tip tests, and tightened remote LOD tiers.

Measured node penetration fell to at most 0.10 u in the tested motions; capsule freshness went from up to 19–23 u to 0. Ground penetration stayed at 0. Skirt walk nearest-skin depth improved from 2.93 u to 1.39 u, cape idle from 4.10 u to 2.48 u, and jacket idle from 1.15 u to 0.61 u. Cape, hair, and jacket ring dimensions also improved. Residual raw nearest-surface values remained for some non-capsule or accessory-adjacent points, including jacket walk and tape idle.

The Phase 5.0 report records the complete diagnosis, implementation details, and per-motion measurements: [WP5.0_CLOTH_CLIPPING_REPORT.md](WP5.0_CLOTH_CLIPPING_REPORT.md).

## Phase 5.1 — fixes for the user's video regressions

The supplied video showed rear skirt clipping during backpedal and torso spinning/tilting while airborne. Both bugs were diagnosed before changing production code.

**Backpedal skirt:** The secondary-panel pass treated every panel bone as though its parent were the pelvis. Only the root panel has that parent; deeper skirt panels are chained to the previous panel bone. This incorrect rest basis also put the collision test point about 1.9 u away from the actual bone head. The fix tracks the panel-parent world quaternion through the chain, advances by the real child-bone offset, and aims the panel's own rest direction at any pushed tip. A trial rear leg-rise force was rejected because it barely improved penetration and stretched the skirt ring seam; it was reverted.

On the real GLB full-skin backpedal harness, skirt capsule penetration fell from 2.04 u to 0.39 u and penetrating skirt vertices from 3,873 to 131. Backpedal-run penetration fell from 1.98 u to 0.60 u and vertices from 5,029 to 368. Ring stretch remained 0.205 and ground penetration remained 0. The six-motion regression retained skirt capsule values at or below 0.5 u.

**Airborne body spin:** Three.js r180 `PropertyMixer.apply()` skipped updating a bone when a constant animation track produced the same buffer as the prior frame. Procedural and weapon-additive rotations then accumulated on stale torso bones until the changing landing animation snapped them back. The fix wraps each quaternion/vector mixer binding once so it writes the current clip pose on every mixer pass. Wrappers are installed when bindings appear; the update loop adds no per-frame allocations.

The production-path harness measured maximum airborne spine yaw at 13.72°, compared with a harness maximum of 178.2° before the fix. Late airborne yaw remained about 14.08° and landing about 14.11°, with no accumulation or snap. Root heading stayed fixed, and the Foot IK takeoff/airborne/landing weights remained 0.819/0/0.181. The stable residual torso yaw matches the upper-body additive pose.

The detailed regression report includes toggle isolation, per-motion data, preserved invariants, live-browser screenshots, and remaining raw-surface values: [WP5.1_REGRESSION_FIX_REPORT.md](WP5.1_REGRESSION_FIX_REPORT.md).

## Phase 5.2 — third-person clothing flicker and stutter

The recording showed the coat back, skirt hem (white hip flashes) and red scarf flickering in third-person view, and the body stepping relative to a smooth camera.

**Cloth flicker:** The jacket coat chain collided with the arm capsules, and arm swing (or the pre-IK animation arms in TPV) swept through the coat back every stride, pumping the center back at 25–60° per frame. The jacket mask dropped the arm capsules (sleeves are skinned to the arms). The scarf sat exactly on the spine capsule boundary and flipped in clusters, so the spine capsule was removed from its mask. A new per-group rest-skip policy stops capsule pushes on pairs authored resting against the collider (collar, pifeng and cape fully; skirt only within 0.6 u of the surface so crouch thighs keep the full push-out). A 0.015 s nlerp low-pass on the 358 interpolated panel bones removes hard panel re-aims, and the hair, pifeng and scarf presets got more damping and less wind. The TPV weapon mount and dual-hand IK now run in a `postPoseHook` before `springs.update`, so capsules see the IK'd arms.

Jacket single-frame flips fell from 124.1° to 38.9° (walk), 118.5° to 28.8° (run) and 123.1° to 18.3° (backpedal); hair from 66–129° to 9–17°; pifeng from 39.6–88.8° to 6–10°; skirt jumps >14° in walk from 65 to 4. Jacket true-skin depth fell from 2.86 u to 1.73 u (walk) while the skirt held its WP 5.1 values (crouch 0.86 u), and ring stretch fell in every motion.

**Stutter:** `syncCamera(alpha)` interpolated only the camera; the TPV root used the raw 64 Hz tick position. The player now exposes `renderPosition` / `renderYaw` from the same interpolation, and the TPV body, muzzle and weapon mount use them.

The detailed report includes diagnosis, fix diffs, before/after tables, a live TPV contact sheet, gates and residuals: [WP5.2_CLOTH_FLICKER_STUTTER_FIX_REPORT.md](WP5.2_CLOTH_FLICKER_STUTTER_FIX_REPORT.md).

## Phase 5.2b — skirt and scarf 3D collision boxes

At the user's request, two bone-attached oriented boxes (OBBs) were added to the cloth solver. `scarf_chest` follows `spine_01` (half extents 5.0 × 6.5 × 2.6 u, front face 2.4 u in front of the spine axis, centre 0.2 u behind it) and `skirt_hips` follows `pelvis` (4.6 × 3.4 × 3.4 u). Each node's bind-pose signed distance to its box minus a 0.5 u dead zone is the limit; nodes are pushed out along one smooth ellipsoid-gradient direction. Boxes run in the final push-out call so the contact-velocity response covers them, and the capsule pass keeps the last word. Interpolated panel tips stay out of the box test because a 0.2–0.4 u panel tip re-aims 20–70° per frame.

Box contact clamps individual tail nodes, so neighbouring nodes followed the torso with different lag (Tape_MF03–06 jumped 27–72° per frame). The scarf tail bones get a 0.035 s nlerp low-pass and the skirt primaries 0.02 s. With that in place, single-frame flips stayed at or below the WP 5.2 values: tape 15.1° (walk, 2 frames >14°), 8.5° (run), 8.7° (strafe), 7.0° (backpedal); skirt 19.6° (walk), 22.4° (run, jumps >14° down from 85 to 37), 5.6° (strafe), 12.2° (backpedal). Mean tape true-skin depth fell from 1.80/2.00/2.12 u to 1.65/1.85/1.75 u (walk/jump/land) and skirt jump from 0.98 u to 0.85 u; the skirt walk value rose from 0.97 u to 1.16 u because of the low-pass, not the box.

The box report includes the design, tuning sweep and before/after tables: [WP5.2B_SKIRT_SCARF_BOX_COLLIDERS_REPORT.md](WP5.2B_SKIRT_SCARF_BOX_COLLIDERS_REPORT.md).

## Validation and preserved constraints

- `npm run build` passed after the fixes.
- Stress-test runs passed their assertions and the 0.30 ms average-step budget. Phase 5.2's final three runs measured 0.2415, 0.2480 and 0.2918 ms. An earlier version of the fix added a redundant full skeleton matrix update that pushed runs to 0.36–0.40 ms; it was removed. Phase 5.2b's three runs measured 0.2622, 0.2727 and 0.2694 ms (the machine was under a load average of about 14).
- The protected model `public/models/asteria_winter.glb` retained SHA-256 `bfcfdcd3d3af73db4a5bfacb92ea70a691ed632b8de6ad09e65f1bcaf662a544`.
- All 34 clip JSON files parsed and remained available to the loader. Phase 3.3 clip improvements remain in the working tree; they were not overwritten during Phase 5.1.
- Phase 1–4 regression harnesses passed: right-hand arm/grip, remote animation, leg probe, foot IK, TPV convergence, and viewmodel checks.
- Preserved the right-grip then left-forend IK order; the post-bend hand refresh; `traceShot()` and `TP_MUZZLE_OFFSETS`; `idleClipFor()` returning `sniper_idle` / `rifle_idle`; camera-roll assignments; and per-target material swapping instead of mutating shared materials.
- Preserved asymmetric jump/land poses and the `stagger_heavy` hit-amplitude multiplier `6.5 * 0.65`.
- The cloth and torso fixes use scratch state and did not introduce per-frame allocations.

## Remaining limitations and residuals

- The in-app browser does not support Pointer Lock. Keyboard movement was enabled through the development-only `?nolock` flag, but mouse-look was not verified.
- The built-in TPV camera follows close behind the character while running. In still screenshots the lower body is partly below the frame, so the skirt improvement is primarily supported by full-skin harness measurements rather than a skirt close-up in those screenshots.
- The run jacket's raw nearest-surface value rose from 1.94 u to 2.59 u near bag mesh `Bag_MB01`, which is outside the capsule set. Jump and land jacket values were 2.25 u and 2.18 u. These are raw distances for non-capsule geometry, not capsule penetration measurements.
- Hair raw nearest-surface values were unchanged in the Phase 5.1 regression suite.
- The changes and reports are in the local working tree. No commit or push was made.
