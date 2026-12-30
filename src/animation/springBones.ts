import * as THREE from 'three';
import { PRIMARY_SPRING_BONES } from './clipContract';

/**
 * PHASE 6 GROUPING TABLE (36 primary drivers / 358 inherited = 394 total):
 *   Hair  : 7 primary  / 26 secondary
 *   Bangs : 5 primary  /  8 secondary
 *   Cape  : 2 primary  / 16 secondary
 *   Pifeng: 4 primary  /  0 secondary
 *   Collar: 3 primary  /  2 secondary
 *   Tape  : 1 primary  /  8 secondary
 *   Skirt : 6 primary  / 84 secondary (end chains 16,17 inherit from 15; interior interpolate)
 *   Jacket: 6 primary  / 163 secondary (end chains 17,18,19 inherit from 16; interior interpolate)
 *   Top   : 2 primary  / 51 secondary (0..3 inherit from 0_4; 13..15 inherit from 0_12; interior interpolate)
 *   TOTAL : 36 primary / 358 secondary = 394 physics-chain bones
 *
 * Chest_L / Chest_R are body bones (removed from spring chains).
 * Butt/Bag/blet/dao (34 bones within the 108 non-physics joints) are outside this list.
 */

export interface PrimarySpringConfig {
  stiffness: number;
  damping: number;
  maxAngleRad: number;
  velocityScale: number;
}

export interface SpringSystemConfig {
  cascadeLagSec: number; // 0.03 - 0.06s per hop
  defaultStiffness: number;
  defaultDamping: number;
  perGroup: Record<keyof typeof PRIMARY_SPRING_BONES, PrimarySpringConfig>;
}

export const defaultSpringConfig = (): SpringSystemConfig => ({
  cascadeLagSec: 0.045,
  defaultStiffness: 42,
  defaultDamping: 7.5,
  perGroup: {
    hair: { stiffness: 36, damping: 7.2, maxAngleRad: 0.25, velocityScale: 0.025 },
    bangs: { stiffness: 46, damping: 8.2, maxAngleRad: 0.14, velocityScale: 0.017 },
    cape: { stiffness: 30, damping: 6.4, maxAngleRad: 0.34, velocityScale: 0.032 },
    pifeng: { stiffness: 34, damping: 6.8, maxAngleRad: 0.26, velocityScale: 0.028 },
    collar: { stiffness: 52, damping: 8.8, maxAngleRad: 0.12, velocityScale: 0.014 },
    tape: { stiffness: 28, damping: 6.0, maxAngleRad: 0.28, velocityScale: 0.030 },
    skirt: { stiffness: 44, damping: 7.8, maxAngleRad: 0.24, velocityScale: 0.025 },
    jacket: { stiffness: 40, damping: 7.4, maxAngleRad: 0.20, velocityScale: 0.022 },
    top: { stiffness: 50, damping: 8.5, maxAngleRad: 0.12, velocityScale: 0.012 },
  },
});

interface PrimaryState {
  name: string;
  group: keyof typeof PRIMARY_SPRING_BONES;
  bone: THREE.Bone | null;
  restLocalQ: THREE.Quaternion;
  rx: number;
  rz: number;
  vx: number;
  vz: number;
  prevRx: number;
  prevRz: number;
}

interface SecondaryBinding {
  bone: THREE.Bone;
  restLocalQ: THREE.Quaternion;
  aIdx: number;
  bIdx: number;
  blendB: number; // 0 = pure aIdx, 1 = pure bIdx
  lagFactor: number; // damped cascade lag multiplier for end/child chains
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * 2nd-order spring-damper solver running ONLY on the 36 primary drivers.
 * The 358 secondary bones inherit via skeletal parenting / interpolation with
 * zero independent spring integration. Zero allocations in update().
 */
export class SpringBoneSystem {
  readonly config: SpringSystemConfig;
  readonly primaries: PrimaryState[] = [];
  readonly primaryCount: number;
  private readonly secondaries: SecondaryBinding[] = [];
  private readonly nameToPrimaryIdx = new Map<string, number>();

  private readonly _e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _q = new THREE.Quaternion();

  constructor(boneMap: Map<string, THREE.Bone>, config?: Partial<SpringSystemConfig>) {
    this.config = { ...defaultSpringConfig(), ...config };

    // Register exact 36 primary drivers
    (Object.keys(PRIMARY_SPRING_BONES) as Array<keyof typeof PRIMARY_SPRING_BONES>).forEach((group) => {
      for (const boneName of PRIMARY_SPRING_BONES[group]) {
        const idx = this.primaries.length;
        this.nameToPrimaryIdx.set(boneName, idx);
        const bone = boneMap.get(boneName) ?? null;
        this.primaries.push({
          name: boneName,
          group,
          bone,
          restLocalQ: bone ? bone.quaternion.clone() : new THREE.Quaternion(),
          rx: 0,
          rz: 0,
          vx: 0,
          vz: 0,
          prevRx: 0,
          prevRz: 0,
        });
      }
    });
    this.primaryCount = this.primaries.length;

    // Bind secondary radial roots according to the accepted end-of-chain rules
    this.bindCollarSecondaries(boneMap);
    this.bindSkirtSecondaries(boneMap);
    this.bindJacketSecondaries(boneMap);
    this.bindTopSecondaries(boneMap);
  }

  private addSecondary(bone: THREE.Bone | undefined, nameA: string, nameB: string, blendB: number, lagFactor = 0.35): void {
    if (!bone) return;
    const aIdx = this.nameToPrimaryIdx.get(nameA);
    const bIdx = this.nameToPrimaryIdx.get(nameB);
    if (aIdx === undefined || bIdx === undefined) return;
    this.secondaries.push({ bone, restLocalQ: bone.quaternion.clone(), aIdx, bIdx, blendB, lagFactor });
  }

  private bindCollarSecondaries(boneMap: Map<string, THREE.Bone>): void {
    this.addSecondary(boneMap.get('Cloth_LF070'), 'Cloth_L070', 'Cloth_MB070', 0.25);
    this.addSecondary(boneMap.get('Cloth_RF070'), 'Cloth_R070', 'Cloth_MB070', 0.25);
  }

  private bindSkirtSecondaries(boneMap: Map<string, THREE.Bone>): void {
    // Primaries: 0, 3, 6, 9, 12, 15. End chains 16, 17 inherit from 15.
    for (let i = 0; i <= 17; i++) {
      if (i % 3 === 0 && i <= 15) continue;
      const bone = boneMap.get(`Skirt_0_${i}`);
      if (i >= 16) {
        this.addSecondary(bone, 'Skirt_0_15', 'Skirt_0_15', 0, 0.28 + (i - 15) * 0.12);
      } else {
        const left = Math.floor(i / 3) * 3;
        const right = left + 3;
        const t = (i - left) / 3;
        this.addSecondary(bone, `Skirt_0_${left}`, `Skirt_0_${right}`, t);
      }
    }
  }

  private bindJacketSecondaries(boneMap: Map<string, THREE.Bone>): void {
    // Primaries: 1, 4, 7, 10, 13, 16. End chains 17, 18, 19 inherit from 16.
    const primaries = [1, 4, 7, 10, 13, 16];
    for (let i = 1; i <= 19; i++) {
      if (primaries.includes(i)) continue;
      const bone = boneMap.get(`Jacket_0_${i}`);
      if (i >= 17) {
        this.addSecondary(bone, 'Jacket_0_16', 'Jacket_0_16', 0, 0.28 + (i - 16) * 0.10);
      } else {
        const seg = Math.floor((i - 1) / 3);
        const left = primaries[seg];
        const right = primaries[seg + 1];
        const t = (i - left) / (right - left);
        this.addSecondary(bone, `Jacket_0_${left}`, `Jacket_0_${right}`, t);
      }
    }
  }

  private bindTopSecondaries(boneMap: Map<string, THREE.Bone>): void {
    // Primaries: 0_4 and 0_12. 0..3 inherit from 0_4; 13..15 inherit from 0_12; 5..11 interpolate.
    for (let i = 0; i <= 15; i++) {
      if (i === 4 || i === 12) continue;
      const bone = boneMap.get(`Top_0_${i}`);
      if (i <= 3) {
        this.addSecondary(bone, 'Top_0_4', 'Top_0_4', 0, 0.25 + (4 - i) * 0.08);
      } else if (i >= 13) {
        this.addSecondary(bone, 'Top_0_12', 'Top_0_12', 0, 0.25 + (i - 12) * 0.08);
      } else {
        const t = (i - 4) / 8;
        this.addSecondary(bone, 'Top_0_4', 'Top_0_12', t);
      }
    }
  }

  /**
   * Advances spring-damper simulation in character-local space:
   * - localLateralVel: +right, -left (units/sec)
   * - localForwardVel: +forward (facing dir), -backward (units/sec)
   *
   * Verified GLB bone-frame mapping (all 36 primary bones, 0 exceptions):
   *   bone local +X = char (-1,  0,  0) (left)   -> +rx swings tip (+Z) BACKWARD
   *   bone local +Y = char ( 0,  0, -1) (fwd)    -> +ry swings tip (-X) LEFT
   *   bone local +Z = char ( 0, -1,  0) (down)   -> twist only (never use for sway)
   *
   * Stored in p.rx (pitch/forward-back) and p.rz (lateral/Y-slot) to preserve API compatibility.
   */
  update(delta: number, localLateralVel: number, localForwardVel: number, timeSec: number): void {
    const dt = clamp(delta, 0.001, 1 / 30);
    const breeze = Math.sin(timeSec * 1.8) * 0.015;

    // 1) Integrate ONLY the 36 primary drivers
    for (let i = 0; i < this.primaries.length; i++) {
      const p = this.primaries[i];
      const gcfg = this.config.perGroup[p.group];
      p.prevRx = p.rx;
      p.prevRz = p.rz;

      // +localForwardVel -> +targetX (local X = char -X -> tip swings +Z BACKWARD)
      // +localLateralVel -> +targetZ (applied on local Y = char -Z -> tip swings -X LEFT)
      const targetX = clamp(localForwardVel * gcfg.velocityScale * 0.01 + breeze, -gcfg.maxAngleRad, gcfg.maxAngleRad);
      const targetZ = clamp(localLateralVel * gcfg.velocityScale * 0.01 + breeze * 0.5, -gcfg.maxAngleRad, gcfg.maxAngleRad);

      p.vx += (targetX - p.rx) * gcfg.stiffness * dt;
      p.vz += (targetZ - p.rz) * gcfg.stiffness * dt;
      const damp = Math.exp(-gcfg.damping * dt);
      p.vx *= damp;
      p.vz *= damp;
      p.rx = clamp(p.rx + p.vx * dt, -gcfg.maxAngleRad, gcfg.maxAngleRad);
      p.rz = clamp(p.rz + p.vz * dt, -gcfg.maxAngleRad, gcfg.maxAngleRad);

      if (p.bone) {
        this._e.set(p.rx, p.rz, 0, 'YXZ');
        this._q.setFromEuler(this._e);
        p.bone.quaternion.copy(p.restLocalQ).multiply(this._q);
      }
    }

    // 2) Apply interpolated / damped-cascade rotations to secondary radial roots
    for (let i = 0; i < this.secondaries.length; i++) {
      const s = this.secondaries[i];
      const a = this.primaries[s.aIdx];
      const b = this.primaries[s.bIdx];
      const lagBlend = clamp(this.config.cascadeLagSec / 0.06, 0, 1) * s.lagFactor;
      const arx = a.rx * (1 - lagBlend) + a.prevRx * lagBlend;
      const arz = a.rz * (1 - lagBlend) + a.prevRz * lagBlend;
      const brx = b.rx * (1 - lagBlend) + b.prevRx * lagBlend;
      const brz = b.rz * (1 - lagBlend) + b.prevRz * lagBlend;
      const rx = arx * (1 - s.blendB) + brx * s.blendB;
      const rz = arz * (1 - s.blendB) + brz * s.blendB;
      this._e.set(rx, rz, 0, 'YXZ');
      this._q.setFromEuler(this._e);
      s.bone.quaternion.copy(s.restLocalQ).multiply(this._q);
    }
  }
}
