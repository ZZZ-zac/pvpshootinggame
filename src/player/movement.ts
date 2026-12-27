import { CS2 } from '../config';
import { DEFAULT_KEYBINDS, type Keybinds } from '../core/keybinds';

export interface Collider {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  slopeZ?: { z0: number; y0: number; z1: number; y1: number };
}

const colliderTopAt = (box: Collider, z: number): number => {
  if (!box.slopeZ) return box.maxY;
  const { z0, y0, z1, y1 } = box.slopeZ;
  const t = Math.max(0, Math.min(1, (z - z0) / (z1 - z0)));
  return y0 + (y1 - y0) * t;
};

const colliderBottomAt = (box: Collider, z: number): number => {
  if (!box.slopeZ) return box.minY;
  const top = colliderTopAt(box, z);
  const run = Math.abs(box.slopeZ.z1 - box.slopeZ.z0);
  const rise = Math.abs(box.slopeZ.y1 - box.slopeZ.y0);
  const cosAngle = run / Math.max(1, Math.hypot(run, rise));
  const slabThick = 12; // matches pvpmap ramp thickness (10) with small safety margin
  return Math.max(box.minY, top - slabThick / cosAngle);
};

export interface MotionState {
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  grounded: boolean;
  crouching: boolean;
  walking: boolean;
  eyeHeight: number;
}

const currentHeight = (state: MotionState): number => (state.crouching ? CS2.crouchHeight : CS2.playerHeight);

const horizontalOverlap = (state: MotionState, box: Collider): boolean => {
  const p = state.position;
  return p.x + CS2.playerHalfWidth > box.minX && p.x - CS2.playerHalfWidth < box.maxX && p.z + CS2.playerHalfWidth > box.minZ && p.z - CS2.playerHalfWidth < box.maxZ;
};

const verticalOverlap = (state: MotionState, box: Collider, height = currentHeight(state)): boolean => {
  const feet = state.position.y - state.eyeHeight;
  const top = colliderTopAt(box, state.position.z);
  const bottom = colliderBottomAt(box, state.position.z);
  return feet < top - 0.01 && feet + height > bottom + 0.01;
};

const canStandUp = (state: MotionState, colliders: Collider[]): boolean => {
  for (const box of colliders) {
    if (horizontalOverlap(state, box) && verticalOverlap(state, box, CS2.playerHeight)) return false;
  }
  return true;
};

export const wishDirection = (keys: Set<string>, yaw: number, keybinds: Keybinds = DEFAULT_KEYBINDS): { x: number; y: number; z: number } => {
  let forward = 0;
  let right = 0;
  if (keybinds.forward && keys.has(keybinds.forward)) forward += 1;
  if (keybinds.backward && keys.has(keybinds.backward)) forward -= 1;
  if (keybinds.right && keys.has(keybinds.right)) right += 1;
  if (keybinds.left && keys.has(keybinds.left)) right -= 1;
  const length = Math.hypot(forward, right) || 1;
  forward /= length;
  right /= length;
  return {
    x: -Math.sin(yaw) * forward + Math.cos(yaw) * right,
    y: 0,
    z: -Math.cos(yaw) * forward - Math.sin(yaw) * right,
  };
};

const accelerate = (state: MotionState, direction: { x: number; y: number; z: number }, wishSpeed: number, acceleration: number, dt: number): void => {
  const current = state.velocity.x * direction.x + state.velocity.z * direction.z;
  const addSpeed = wishSpeed - current;
  if (addSpeed <= 0) return;
  const accelSpeed = Math.min(acceleration * dt * wishSpeed, addSpeed);
  state.velocity.x += accelSpeed * direction.x;
  state.velocity.z += accelSpeed * direction.z;
};

const applyFriction = (state: MotionState, dt: number): void => {
  const speed = Math.hypot(state.velocity.x, state.velocity.z);
  if (speed < 0.1) return;
  const control = speed < CS2.stopSpeed ? CS2.stopSpeed : speed;
  const newSpeed = Math.max(0, speed - control * CS2.friction * dt);
  state.velocity.x *= newSpeed / speed;
  state.velocity.z *= newSpeed / speed;
};

const hasHeadroom = (state: MotionState, feetY: number, height: number, colliders: Collider[]): boolean => {
  for (const other of colliders) {
    if (!horizontalOverlap(state, other)) continue;
    const top = colliderTopAt(other, state.position.z);
    const bottom = colliderBottomAt(other, state.position.z);
    if (feetY < top - 0.01 && feetY + height > bottom + 0.01) return false;
  }
  return true;
};

const tryStepUp = (state: MotionState, box: Collider, startFeet: number, height: number, colliders: Collider[]): boolean => {
  const targetTop = colliderTopAt(box, state.position.z);
  const stepRise = targetTop - startFeet;
  if (stepRise <= 0 || stepRise > CS2.stepHeight) return false;
  if (!hasHeadroom(state, targetTop, height, colliders)) return false;
  state.position.y = Math.max(state.position.y, targetTop + state.eyeHeight);
  return true;
};

const moveWithCollisions = (state: MotionState, dx: number, dy: number, dz: number, colliders: Collider[]): void => {
  const p = state.position;
  const height = currentHeight(state);
  const startFeet = p.y - state.eyeHeight;
  const wasGrounded = state.grounded;
  const hw = CS2.playerHalfWidth;

  if (dx !== 0) {
    const prevX = p.x;
    p.x += dx;
    for (const box of colliders) {
      if (!horizontalOverlap(state, box) || !verticalOverlap(state, box, height)) continue;
      if (wasGrounded && tryStepUp(state, box, startFeet, height, colliders)) continue;
      if (box.slopeZ) {
        // Allow walking smoothly onto/along the top surface; block clipping underneath
        const topAtZ = colliderTopAt(box, p.z);
        if (startFeet >= topAtZ - CS2.stepHeight) continue;
        p.x = prevX;
        state.velocity.x = 0;
        continue;
      }
      // Push out along the nearest X face (prevents teleporting across wide slabs when overlapping)
      const penMin = (p.x + hw) - box.minX;
      const penMax = box.maxX - (p.x - hw);
      const wasOverlappingX = prevX + hw > box.minX && prevX - hw < box.maxX;
      if (wasOverlappingX) {
        if (penMin <= penMax && dx < 0) continue; // moving away from minX
        if (penMax < penMin && dx > 0) continue;  // moving away from maxX
      }
      p.x = penMin <= penMax ? box.minX - hw : box.maxX + hw;
      state.velocity.x = 0;
    }
  }
  if (dz !== 0) {
    const prevZ = p.z;
    p.z += dz;
    for (const box of colliders) {
      if (!horizontalOverlap(state, box) || !verticalOverlap(state, box, height)) continue;
      if (wasGrounded && tryStepUp(state, box, startFeet, height, colliders)) continue;
      if (box.slopeZ) {
        // Allow walking smoothly onto/along the top surface; block clipping underneath
        const topAtZ = colliderTopAt(box, p.z);
        if (startFeet >= topAtZ - CS2.stepHeight) continue;
        p.z = prevZ;
        state.velocity.z = 0;
        continue;
      }
      // Push out along the nearest Z face (prevents teleporting from Z=115 to Z=-1716 across balcony slabs!)
      const penMin = (p.z + hw) - box.minZ;
      const penMax = box.maxZ - (p.z - hw);
      const wasOverlappingZ = prevZ + hw > box.minZ && prevZ - hw < box.maxZ;
      if (wasOverlappingZ) {
        if (penMin <= penMax && dz < 0) continue; // moving away from minZ
        if (penMax < penMin && dz > 0) continue;  // moving away from maxZ
      }
      p.z = penMin <= penMax ? box.minZ - hw : box.maxZ + hw;
      state.velocity.z = 0;
    }
  }
  p.y += dy;
  state.grounded = false;
  for (const box of colliders) {
    if (!horizontalOverlap(state, box)) continue;
    const top = colliderTopAt(box, p.z);
    const bottom = colliderBottomAt(box, p.z);
    const feet = p.y - state.eyeHeight;
    const head = feet + height;
    const snapDown = box.slopeZ && wasGrounded && dy <= 0 && feet > top && feet - top <= CS2.stepHeight;
    const onSlopeTop = !box.slopeZ || startFeet >= top - CS2.stepHeight;
    if ((dy <= 0 && feet <= top && head > bottom && onSlopeTop) || snapDown) {
      p.y = top + state.eyeHeight;
      state.velocity.y = 0;
      state.grounded = true;
    } else if (dy > 0 && head >= bottom && feet < bottom && startFeet < bottom) {
      p.y = bottom - height + state.eyeHeight;
      state.velocity.y = 0;
    }
  }
  if (p.y <= state.eyeHeight) {
    p.y = state.eyeHeight;
    state.velocity.y = 0;
    state.grounded = true;
  }
};

export const stepMovement = (state: MotionState, keys: Set<string>, yaw: number, dt: number, colliders: Collider[], maxSpeed: number, keybinds: Keybinds = DEFAULT_KEYBINDS): void => {
  const wantsCrouch =
    (keybinds.crouch && keys.has(keybinds.crouch)) ||
    (keybinds.crouch === 'ControlLeft' && (keys.has('ControlRight') || keys.has('KeyC')));
  state.walking =
    Boolean(keybinds.walk && keys.has(keybinds.walk)) ||
    (keybinds.walk === 'ShiftLeft' && keys.has('ShiftRight'));

  if (wantsCrouch) {
    state.crouching = true;
  } else if (state.crouching && canStandUp(state, colliders)) {
    state.crouching = false;
  }

  const targetEye = state.crouching ? CS2.crouchEyeHeight : CS2.eyeHeight;
  const feet = state.position.y - state.eyeHeight;
  const eyeDiff = targetEye - state.eyeHeight;
  state.eyeHeight += eyeDiff * Math.min(1, dt * 16);
  state.position.y = feet + state.eyeHeight;

  let effectiveMaxSpeed = maxSpeed;
  if (state.crouching) effectiveMaxSpeed *= CS2.crouchSpeedMultiplier;
  else if (state.walking) effectiveMaxSpeed *= CS2.walkSpeedMultiplier;

  const direction = wishDirection(keys, yaw, keybinds);
  if (state.grounded) {
    applyFriction(state, dt);
    accelerate(state, direction, effectiveMaxSpeed, CS2.groundAccelerate, dt);
  } else {
    accelerate(state, direction, Math.min(CS2.airWishSpeedCap, effectiveMaxSpeed), CS2.airAccelerate, dt);
  }
  state.velocity.y -= CS2.gravity * dt;
  moveWithCollisions(state, state.velocity.x * dt, state.velocity.y * dt, state.velocity.z * dt, colliders);
};

export const jump = (state: MotionState): boolean => {
  if (!state.grounded) return false;
  state.velocity.y = CS2.jumpVelocity;
  state.grounded = false;
  return true;
};
