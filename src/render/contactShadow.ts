import * as THREE from 'three';

/**
 * WP 4.1 — soft dynamic ground contact shadow decal under every character.
 * A radial-gradient blob is raycast onto the ground/cover beneath the character,
 * aligned to the hit face normal (floors, ramps, boxes) and faded with air height.
 */

export const contactShadowState = {
  enabled: true,
  /** Share one gradient texture across all characters. */
  raycasts: 0,
};

let blobTex: THREE.DataTexture | null = null;
const getBlobTexture = (): THREE.DataTexture => {
  if (blobTex) return blobTex;
  // Canvas-free radial gradient so the Node animation stress harness can build it too.
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  const c = (size - 1) / 2;
  const stops: Array<[number, number]> = [
    [0.1, 0.85],
    [0.45, 0.55],
    [0.75, 0.18],
    [1.0, 0.0],
  ];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.min(1, Math.hypot(x - c, y - c) / (size * 0.5));
      let a = 0;
      for (let i = 0; i < stops.length - 1; i++) {
        const [t0, a0] = stops[i];
        const [t1, a1] = stops[i + 1];
        if (r <= t1) {
          const k = r <= t0 ? 0 : (r - t0) / (t1 - t0);
          a = a0 + (a1 - a0) * k;
          break;
        }
      }
      const o = (y * size + x) * 4;
      data[o] = 0;
      data[o + 1] = 0;
      data[o + 2] = 0;
      data[o + 3] = Math.round(a * 255);
    }
  }
  blobTex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  blobTex.colorSpace = THREE.SRGBColorSpace;
  blobTex.magFilter = THREE.LinearFilter;
  blobTex.minFilter = THREE.LinearFilter;
  blobTex.generateMipmaps = false;
  blobTex.needsUpdate = true;
  return blobTex;
};

let sharedGeo: THREE.PlaneGeometry | null = null;
let sharedMat: THREE.MeshBasicMaterial | null = null;

export interface ContactShadowUpdate {
  airborne: boolean;
  crouch: boolean;
  /** Skip the raycast (far LOD) and use fallbackGroundY. */
  skipRaycast: boolean;
}

const _up = new THREE.Vector3(0, 1, 0);
const _planeQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
const _qWorld = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _down = new THREE.Vector3(0, -1, 0);
const _ground = new THREE.Vector3();
const _n = new THREE.Vector3();
const _s = new THREE.Vector3();

export class ContactShadow {
  readonly mesh: THREE.Mesh;
  private readonly raycaster = new THREE.Raycaster();
  private opacity = 0.5;

  constructor(parent: THREE.Object3D) {
    sharedGeo ??= new THREE.PlaneGeometry(1, 1);
    if (!sharedMat) {
      sharedMat = new THREE.MeshBasicMaterial({
        map: getBlobTexture(),
        color: 0xffffff,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -4,
        fog: true,
      });
    }
    this.mesh = new THREE.Mesh(sharedGeo, sharedMat);
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
    this.mesh.userData.skipToon = true;
    this.mesh.matrixAutoUpdate = true;
    parent.add(this.mesh);
  }

  update(parent: THREE.Object3D, colliders: readonly THREE.Object3D[], fallbackGroundY: number, opts: ContactShadowUpdate): void {
    if (!contactShadowState.enabled) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    parent.updateWorldMatrix(true, false);
    parent.getWorldPosition(_p);
    let groundY = fallbackGroundY;
    _n.set(0, 1, 0);
    if (!opts.skipRaycast && colliders.length > 0) {
      _origin.set(_p.x, _p.y + 30, _p.z);
      this.raycaster.set(_origin, _down);
      this.raycaster.far = 400;
      const hits = this.raycaster.intersectObjects(colliders as THREE.Object3D[], false);
      contactShadowState.raycasts++;
      if (hits.length > 0) {
        groundY = hits[0].point.y;
        const face = hits[0].face;
        if (face) {
          _n.copy(face.normal).transformDirection(hits[0].object.matrixWorld);
          if (_n.y < 0.55) _n.set(0, 1, 0); // ignore near-vertical faces
        }
      }
    }
    const height = Math.max(0, _p.y - groundY);
    const airFade = Math.max(0.18, 1 - height / 170);
    const target = (opts.airborne ? 0.34 : 0.52) * airFade * (opts.crouch ? 1.08 : 1);
    this.opacity += (target - this.opacity) * 0.35;
    _ground.set(_p.x, groundY + 0.6, _p.z).addScaledVector(_n, 0.8);
    parent.worldToLocal(_ground);
    this.mesh.position.copy(_ground);
    _qWorld.setFromUnitVectors(_up, _n).multiply(_planeQ);
    parent.getWorldQuaternion(_qParentInv).invert();
    this.mesh.quaternion.copy(_qParentInv).multiply(_qWorld);
    parent.getWorldScale(_s);
    const inv = 1 / Math.max(1e-4, _s.x);
    const size = (opts.crouch ? 62 : 54) * (1 + height / 320) * inv;
    this.mesh.scale.set(size, size, inv);
    (this.mesh.material as THREE.MeshBasicMaterial).opacity = this.opacity;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    // shared geometry/material/texture are module-level and intentionally kept
  }
}
