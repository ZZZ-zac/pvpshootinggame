import * as THREE from 'three';
import { CS2, type HitboxName, type WeaponDefinition } from '../config';
import type { Target } from '../targets/target';
import type { TargetSpawner } from '../targets/spawner';

export interface ShotResult {
  hit: boolean;
  hitCover: boolean;
  target?: Target;
  part?: HitboxName;
  point: THREE.Vector3;
  distance: number;
  spreadDegrees: number;
}

const randomDisk = (): [number, number] => {
  const angle = Math.random() * Math.PI * 2;
  const radius = Math.sqrt(Math.random());
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
};

export const isShotAccurate = (horizontalSpeed: number, grounded: boolean): boolean =>
  grounded && horizontalSpeed <= CS2.accurateStopSpeed;

export const computeSpreadDegrees = (
  weapon: WeaponDefinition,
  horizontalSpeed: number,
  grounded: boolean,
  crouching: boolean,
  scoped: boolean,
): number => {
  let spread = crouching ? weapon.inaccuracyCrouch : weapon.inaccuracyStand;
  if (!grounded) {
    spread += weapon.inaccuracyJump;
  } else if (horizontalSpeed > CS2.accurateStopSpeed) {
    // Use active movement cap so scoped AWP (100 u/s) hits full moving inaccuracy instead of ~24%
    const effectiveMaxSpeed =
      weapon.scoped && scoped && weapon.scopedMaxSpeed !== undefined ? weapon.scopedMaxSpeed : weapon.maxSpeed;
    const ratio = Math.min(
      1,
      (horizontalSpeed - CS2.accurateStopSpeed) / Math.max(1, effectiveMaxSpeed - CS2.accurateStopSpeed),
    );
    const curveExp = weapon.auto ? 1.35 : 0.75;
    spread += weapon.inaccuracyMove * Math.pow(ratio, curveExp);
  }
  if (weapon.scoped && !scoped && weapon.inaccuracyUnscoped) {
    const isStopped = isShotAccurate(horizontalSpeed, grounded);
    if (isStopped && weapon.inaccuracyUnscopedStand !== undefined) {
      spread += crouching ? weapon.inaccuracyUnscopedStand * 0.75 : weapon.inaccuracyUnscopedStand;
    } else {
      spread += weapon.inaccuracyUnscoped;
    }
  }
  return spread;
};

export const traceShot = (
  origin: THREE.Vector3,
  aimQuat: THREE.Quaternion,
  weapon: WeaponDefinition,
  spawner: TargetSpawner,
  coverMeshes: THREE.Object3D[],
  horizontalSpeed: number,
  grounded: boolean,
  crouching: boolean,
  scoped: boolean,
): ShotResult => {
  const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(aimQuat);
  const spreadDegrees = computeSpreadDegrees(weapon, horizontalSpeed, grounded, crouching, scoped);
  if (spreadDegrees > 0.0001) {
    const spread = Math.tan(spreadDegrees * Math.PI / 180);
    const [x, y] = randomDisk();
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(aimQuat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(aimQuat);
    direction.addScaledVector(right, x * spread).addScaledVector(up, y * spread).normalize();
  }

  const maxRange = weapon.maxRange ?? 6000;
  const raycaster = new THREE.Raycaster(origin, direction, 0.1, maxRange);

  // Check solid cover (walls & crates) first to block shots through geometry
  const coverHits = raycaster.intersectObjects(coverMeshes, false);
  const nearestCover = coverHits[0];

  const targetHits = raycaster.intersectObjects(spawner.getHitboxMeshes(), false);
  for (const intersection of targetHits) {
    if (nearestCover && nearestCover.distance < intersection.distance) {
      return {
        hit: false,
        hitCover: true,
        point: nearestCover.point,
        distance: nearestCover.distance,
        spreadDegrees,
      };
    }
    const target = intersection.object.userData.target as Target | undefined;
    const part = intersection.object.userData.hitbox as HitboxName | undefined;
    if (target?.alive && part) {
      return {
        hit: true,
        hitCover: false,
        target,
        part,
        point: intersection.point,
        distance: intersection.distance,
        spreadDegrees,
      };
    }
  }

  if (nearestCover) {
    return {
      hit: false,
      hitCover: true,
      point: nearestCover.point,
      distance: nearestCover.distance,
      spreadDegrees,
    };
  }

  return {
    hit: false,
    hitCover: false,
    point: origin.clone().addScaledVector(direction, maxRange),
    distance: maxRange,
    spreadDegrees,
  };
};
