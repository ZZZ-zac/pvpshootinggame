import * as THREE from 'three';
import { CS2, type RecoilTable } from '../config';
import { clamp, degreesToRadians } from '../core/clock';
import { DEFAULT_KEYBINDS, type Keybinds } from '../core/keybinds';
import { jump, stepMovement, type Collider, type MotionState } from './movement';

const PITCH_LIMIT = Math.PI / 2 - 0.001;
// Hold the exact cumulative recoil offset between 600 RPM (0.10s) shots; only decay after firing stops.
const SPRAY_HOLD_TIME = 0.13;
const RECOIL_RESET_DECAY_RATE = 7.5;
const SPRAY_INDEX_DECAY_PER_SEC = 75;

export class Player implements MotionState {
  position = new THREE.Vector3(0, CS2.eyeHeight, 0);
  velocity = new THREE.Vector3();
  grounded = true;
  crouching = false;
  walking = false;
  eyeHeight: number = CS2.eyeHeight;
  yaw = 0;
  pitch = 0;
  maxSpeed = 200;
  private aimPunchPitch = 0;
  private aimPunchYaw = 0;
  private recoilIndex = 0;
  private timeSinceShot = 1;
  readonly keys = new Set<string>();
  readonly camera: THREE.PerspectiveCamera;
  private previousPosition = this.position.clone();
  /**
   * WP 5.2: render-time interpolated player transform (set by syncCamera(alpha)). The camera has
   * always been interpolated between fixed-tick states, but the TPV character root was snapped to
   * the raw 64 Hz tick position, so the body juddered against the camera at render rate.
   */
  readonly renderPosition = this.position.clone();
  renderYaw = 0;
  private colliders: Collider[];
  private keybinds: Keybinds = { ...DEFAULT_KEYBINDS };

  constructor(aspect: number, colliders: Collider[]) {
    this.camera = new THREE.PerspectiveCamera(73.74, aspect, 0.1, 8000);
    this.camera.rotation.order = 'YXZ';
    this.colliders = colliders;
    this.syncCamera();
  }

  setKeybinds(keybinds: Keybinds): void {
    this.keybinds = { ...keybinds };
  }

  setKey(code: string, down: boolean): void {
    if (down) this.keys.add(code);
    else this.keys.delete(code);
  }

  clearKeys(): void {
    this.keys.clear();
  }

  look(
    dx: number,
    dy: number,
    scoped: boolean,
    zoomFov: number,
    settings: { sensitivity: number; zoomSensitivityRatio: number },
  ): void {
    // CS2 scales mouse sensitivity by (scopedHor43Fov / defaultHor43Fov) * zoom_sensitivity_ratio
    const fovScale = scoped ? (zoomFov / CS2.horizontalFov) * settings.zoomSensitivityRatio : 1;
    this.yaw -= dx * settings.sensitivity * CS2.mYaw * fovScale * Math.PI / 180;
    this.pitch = clamp(this.pitch - dy * settings.sensitivity * CS2.mPitch * fovScale * Math.PI / 180, -PITCH_LIMIT, PITCH_LIMIT);
  }

  tryJump(): boolean {
    const jumped = jump(this);
    if (jumped) this.keys.delete('Space');
    return jumped;
  }

  /**
   * Returns the exact cumulative CS2 bullet quaternion for the shot about to be fired.
   * Bullet 1 (recoilIndex = 0) fires directly at crosshair (0, 0).
   */
  prepareShotRecoil(recoil: RecoilTable, isBolt: boolean): THREE.Quaternion {
    if (!isBolt) {
      const i = Math.min(Math.floor(this.recoilIndex), recoil.pitch.length - 1);
      this.aimPunchPitch = degreesToRadians(recoil.pitch[i]);
      // Table yaw is +right; Three.js rotation.y is +left, so negate it.
      this.aimPunchYaw = -degreesToRadians(recoil.yaw[i]);
    }
    return this.getAimQuaternion();
  }

  /**
   * Advances the spray pattern index and applies visual recoil kick after firing.
   */
  addRecoil(scoped: boolean, recoil: RecoilTable, isBolt: boolean): void {
    if (isBolt) {
      const scale = scoped ? 0.65 : 1;
      const yawKick = (Math.random() - 0.5) * 2 * (recoil.yaw[1] ?? recoil.yaw[0] ?? 0);
      this.aimPunchPitch = degreesToRadians((recoil.pitch[1] ?? recoil.pitch[0] ?? 0) * scale);
      this.aimPunchYaw = -degreesToRadians(yawKick * scale);
      this.timeSinceShot = 0;
      return;
    }
    const nextIndex = Math.min(Math.floor(this.recoilIndex) + 1, recoil.pitch.length - 1);
    this.recoilIndex = nextIndex;
    this.aimPunchPitch = degreesToRadians(recoil.pitch[nextIndex]);
    this.aimPunchYaw = -degreesToRadians(recoil.yaw[nextIndex]);
    this.timeSinceShot = 0;
  }

  resetRecoil(): void {
    this.aimPunchPitch = 0;
    this.aimPunchYaw = 0;
    this.recoilIndex = 0;
    this.timeSinceShot = 1;
  }

  get punchPitch(): number {
    return this.aimPunchPitch;
  }

  get punchYaw(): number {
    return this.aimPunchYaw;
  }

  get recoilKick(): number {
    return Math.min(1, Math.hypot(this.aimPunchPitch, this.aimPunchYaw) / 0.12);
  }

  advance(dt: number): void {
    this.previousPosition.copy(this.position);
    stepMovement(this, this.keys, this.yaw, dt, this.colliders, this.maxSpeed, this.keybinds);
    this.timeSinceShot += dt;
    // Only decay recoil after the trigger is released (past one shot cycle + small margin)
    if (this.timeSinceShot >= SPRAY_HOLD_TIME) {
      const decay = Math.exp(-RECOIL_RESET_DECAY_RATE * dt);
      this.aimPunchPitch *= decay;
      this.aimPunchYaw *= decay;
      if (Math.abs(this.aimPunchPitch) < 0.0001) this.aimPunchPitch = 0;
      if (Math.abs(this.aimPunchYaw) < 0.0001) this.aimPunchYaw = 0;
      if (this.recoilIndex > 0) {
        this.recoilIndex = Math.max(0, this.recoilIndex - SPRAY_INDEX_DECAY_PER_SEC * dt);
      }
    }
  }

  syncCamera(alpha = 1): void {
    this.camera.position.lerpVectors(this.previousPosition, this.position, alpha);
    this.renderPosition.lerpVectors(this.previousPosition, this.position, alpha);
    this.renderYaw = this.yaw;
    // CS2 view_recoil_tracking = 0.45: camera visually kicks 45% of aimPunch while bullets follow 100%
    this.camera.rotation.y = this.yaw + this.aimPunchYaw * CS2.viewRecoilTracking;
    this.camera.rotation.x = clamp(this.pitch + this.aimPunchPitch * CS2.viewRecoilTracking, -PITCH_LIMIT, PITCH_LIMIT);
    this.camera.rotation.z = 0;
    this.camera.updateMatrixWorld(true);
  }

  getAimQuaternion(): THREE.Quaternion {
    const euler = new THREE.Euler(
      clamp(this.pitch + this.aimPunchPitch, -PITCH_LIMIT, PITCH_LIMIT),
      this.yaw + this.aimPunchYaw,
      0,
      'YXZ',
    );
    return new THREE.Quaternion().setFromEuler(euler);
  }

  get horizontalSpeed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  teleport(x: number, y: number, z: number, yaw = 0): void {
    this.position.set(x, y, z);
    this.previousPosition.copy(this.position);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = 0;
    this.crouching = false;
    this.walking = false;
    this.eyeHeight = CS2.eyeHeight;
    this.resetRecoil();
    this.grounded = true;
    this.clearKeys();
    this.syncCamera(1);
  }

  reset(): void {
    this.teleport(0, CS2.eyeHeight, 0, 0);
  }
}
