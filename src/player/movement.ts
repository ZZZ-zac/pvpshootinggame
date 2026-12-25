import { CS2 } from '../config';

export interface Collider {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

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
  return feet < box.maxY - 0.01 && feet + height > box.minY + 0.01;
};

const canStandUp = (state: MotionState, colliders: Collider[]): boolean => {
  for (const box of colliders) {
    if (horizontalOverlap(state, box) && verticalOverlap(state, box, CS2.playerHeight)) return false;
  }
  return true;
};

export const wishDirection = (keys: Set<string>, yaw: number): { x: number; y: number; z: number } => {
  let forward = 0;
  let right = 0;
  if (keys.has('KeyW')) forward += 1;
  if (keys.has('KeyS')) forward -= 1;
  if (keys.has('KeyD')) right += 1;
  if (keys.has('KeyA')) right -= 1;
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
    if (feetY < other.maxY - 0.01 && feetY + height > other.minY + 0.01) return false;
  }
  return true;
};

const tryStepUp = (state: MotionState, box: Collider, startFeet: number, height: number, colliders: Collider[]): boolean => {
  const stepRise = box.maxY - startFeet;
  if (stepRise <= 0 || stepRise > CS2.stepHeight) return false;
  if (!hasHeadroom(state, box.maxY, height, colliders)) return false;
  state.position.y = Math.max(state.position.y, box.maxY + state.eyeHeight);
  return true;
};

const moveWithCollisions = (state: MotionState, dx: number, dy: number, dz: number, colliders: Collider[]): void => {
  const p = state.position;
  const height = currentHeight(state);
  const startFeet = p.y - state.eyeHeight;
  const wasGrounded = state.grounded;
  if (dx !== 0) {
    p.x += dx;
    for (const box of colliders) {
      if (!horizontalOverlap(state, box) || !verticalOverlap(state, box, height)) continue;
      if (wasGrounded && tryStepUp(state, box, startFeet, height, colliders)) continue;
      p.x = dx > 0 ? box.minX - CS2.playerHalfWidth : box.maxX + CS2.playerHalfWidth;
      state.velocity.x = 0;
    }
  }
  if (dz !== 0) {
    p.z += dz;
    for (const box of colliders) {
      if (!horizontalOverlap(state, box) || !verticalOverlap(state, box, height)) continue;
      if (wasGrounded && tryStepUp(state, box, startFeet, height, colliders)) continue;
      p.z = dz > 0 ? box.minZ - CS2.playerHalfWidth : box.maxZ + CS2.playerHalfWidth;
      state.velocity.z = 0;
    }
  }
  p.y += dy;
  state.grounded = false;
  for (const box of colliders) {
    if (!horizontalOverlap(state, box)) continue;
    const feet = p.y - state.eyeHeight;
    const head = feet + height;
    if (dy <= 0 && feet <= box.maxY && head > box.minY) {
      p.y = box.maxY + state.eyeHeight;
      state.velocity.y = 0;
      state.grounded = true;
    } else if (dy > 0 && head >= box.minY && feet < box.minY) {
      p.y = box.minY - height + state.eyeHeight;
      state.velocity.y = 0;
    }
  }
  if (p.y <= state.eyeHeight) {
    p.y = state.eyeHeight;
    state.velocity.y = 0;
    state.grounded = true;
  }
};

export const stepMovement = (state: MotionState, keys: Set<string>, yaw: number, dt: number, colliders: Collider[], maxSpeed: number): void => {
  const wantsCrouch = keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('KeyC');
  state.walking = keys.has('ShiftLeft') || keys.has('ShiftRight');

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

  const direction = wishDirection(keys, yaw);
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
