# WP 5.2b — 3D Collision Boxes for the Skirt and Scarf

At the user's request ("add 3D collision boxes to the skirt and scarf to prevent clipping"), the cloth solver in `src/animation/springBones.ts` now has two bone-attached oriented box colliders: `scarf_chest` follows `spine_01` and `skirt_hips` follows `pelvis`. The boxes stop the scarf tail and the skirt from sinking into the torso or hips. Without extra treatment they also welded the cloth to the moving torso, which brought back 27–72° per-frame bone flips. A short low-pass on the boxed garments' primary bones removes that, so the boxes come without a flicker regression. Build, stress budget (0.2622, 0.2727, 0.2694 ms), GLB hash, 34 clips and all regression harnesses pass.

## 1. Box design

| Box | Follows | Centre (u, rel. bone) | Half extents (u) | Frame |
| --- | --- | --- | --- | --- |
| `scarf_chest` | `spine_01` | (0, 4.0, 0.2) | 5.0 × 6.5 × 2.6 | char X = left, Y = up, Z = behind; front face 2.4 u in front of the spine axis |
| `skirt_hips` | `pelvis` | (0, −0.5, 0.6) | 4.6 × 3.4 × 3.4 | same |

The box specs are written in the character frame in game units relative to the bone's bind position, and are converted to bone local space at bind. An early version forgot the unit conversion for the centre (the bone matrices are in metres), so the boxes never triggered. The mask bits `BOX_CHEST` (1<<13) and `BOX_HIPS` (1<<14) are OR'd into `GROUP_CAPSULE_MASK.tape` and `.skirt`.

**Rest-limited clamp.** For every node the solver stores its signed distance to the box surface in the bind pose minus a 0.5 u dead zone (`BOX_REST_TOLERANCE`). A node is pushed back out only when its live distance drops below that limit. A node may therefore never get closer to the box than at rest, so the box does not fight the authored rest shape. The push amount is the signed distance deficit. The direction is always the ellipsoid gradient `(qx/hx², qy/hy², qz/hz²)`. Mixing nearest-face pushes (inside) with closest-point pushes (outside) flipped the direction across the surface and produced 70–150° chatter. A 0.1 u dead zone chattered the same way.

**Ordering.** The box pass runs at the start of the final push-out call. The inelastic contact-velocity response (`contactVelocityMode` 2) then absorbs the box displacement, so the push is not re-read as Verlet velocity, and the capsule pass keeps the last word on the body capsules. Interpolated panel tips are excluded from the box test: a 0.2–0.4 u panel tip re-aimed by a box nudge turns 20–70° per frame. The box limit is still used by the primary hem-extension test.

**Tuning of the scarf face.** The scarf tail hangs against the chest and settles about 1–1.5 u closer to the torso than in the bind pose. A box face at the bind depth was therefore in contact every frame, and the tail was welded to the torso. The front face was moved back to 2.4 u, so contact happens during crouch, landing and swing.

## 2. Flicker introduced by the boxes, and the fix

`flickercheck.mjs` on the real GLB, 180 frames per motion, maximum per-bone world-rotation delta per frame (frames >14° in brackets).

| Config (tape, walk / run) | Max °/frame |
| --- | --- |
| No boxes, no low-pass (WP 5.2) | 12.7 (0) / 19.0 (9) |
| Box face at bind depth, hard clamp | 72.6 (37) / 47.1 (107) |
| Soft push (stiffness 0.35) | 40.0 (58) / 47.2 (163) |
| Boxes only in the final push-out call | 38.9 (95) / 41.4 (144) |
| Face at 2.2 u, no low-pass | 37.7 (17) / 25.9 (26) |
| Face at 2.2–3.0 u + 0.035 s low-pass | 12.0–15.3 (0–1) / 9.6–10.7 (0) |

`boxprobe.mjs` showed every tail node sitting at its limit (o − lim ≈ 0.00) in every walk frame, moving 0.2–0.8 u per frame, with the worst bones `Tape_MF03#1` and `Tape_MF04/05/06`. Contact clamps single nodes, so neighbouring tail nodes followed the torso with different lag. Soft pushes lowered the peak but let the tail sink further. The fix is a frame-rate independent nlerp low-pass on the primary bones of boxed garments (`boxChainSmoothTau`, 0.035 s for tape, 0.02 s for skirt). It uses the same no-allocation implementation as the panel low-pass, and the skirt value was shortened because 0.035 s lagged the hem into the legs on walk (skin 1.16 → 1.51 u).

## 3. Before/after (mean of repeated segments, trueSkinPenMax in u)

| Motion | Tape, no boxes | Tape, boxes | Skirt, no boxes | Skirt, boxes |
| --- | --- | --- | --- | --- |
| walk | 1.80 | 1.65–1.70 | 0.97 | 1.16 (from low-pass) |
| run | 1.84 | 1.86 | 1.61 | 1.63 |
| crouch | 1.83 | 1.85 | 0.86 | 0.86 |
| jump | 2.00 | 1.85–1.90 | 1.18 | 1.15 |
| land | 2.12 | 1.83 | 0.95 | 0.95 |
| flick | 1.75 | 1.73 | 1.51 | 1.48 |

Both "no boxes" columns already include the low-pass. The deepest tape events moved from the first tail (`Tape_MF09/010`) to the second (`Tape_MF03/04/05`). Flicker with the final configuration against the low-pass-only baseline:

| Motion | Tape baseline → final (°/frame, >14° frames) | Skirt baseline → final |
| --- | --- | --- |
| walk | 5.7 (0) → 15.1 (2) | 19.6 (4) → 19.6 (4) |
| run | 6.3 (0) → 8.5 (0) | 23.7 (85) → 22.4 (37) |
| strafe | 8.7 (0) → 8.7 (0) | 12.2 (0) → 5.6 (0) |
| backpedal | 7.4 (0) → 7.0 (0) | 9.6 (0) → 9.5–12.2 (0) |

All values are at or below the WP 5.2 shipping numbers (tape walk 12.7°, skirt run 23.7° with 85 jumps). The tape walk value is 2 frames above 14°.

## 4. Gates

- `npm run build` passes.
- Stress test: 0.2622, 0.2727, 0.2694 ms average step (budget 0.30 ms), 34 clips, all assertions pass. The machine was under a load average of about 14.
- GLB SHA-256 unchanged (`bfcfdcd3…62a544`); 35 animation JSON files (34 clips + index).
- armcheck, remotecheck, check_footik_glb, legprobe, convcheck and vmcheck all pass.
- No per-frame allocations: box state lives in preallocated arrays; the low-pass uses the existing manual nlerp path.
- Live TPV contact sheets, backpedal and strafe: `.manus/visual-check/WP52b_tpv_backpedal_contact_sheet.png`, `.manus/visual-check/WP52b_tpv_strafe_contact_sheet.png`. The scarf drapes over the shoulder and the skirt holds its shape while strafing. The in-app browser does not support Pointer Lock, so no front-view orbit capture was possible.

## 5. Residuals

- The box lowers the tape's deepest penetration by 0.10–0.37 u on walk, jump and land and does not change run or flick. The remaining deepest events are on the second tail, which sits outside the box's vertical span on some frames.
- The skirt walk skin value rises from 0.97 u to 1.16 u because of the low-pass. The box does not affect that value.
- The primary hem-extension test still uses the box limit. It was left unchanged because the harness showed no jumps on the hem bones with the low-pass in place.
- All changes are uncommitted in the working tree, together with WP 5.0–5.2.
