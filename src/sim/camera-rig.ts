import { Vector3 } from 'three';
import type { Field } from '../terrain/field';
import { raycast } from '../terrain/query';

/** Aim direction from yaw/pitch. yaw 0 looks toward -Z. */
export function aimDir(yaw: number, pitch: number, out = new Vector3()): Vector3 {
  const cp = Math.cos(pitch);
  return out.set(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
}

export function rightDir(yaw: number, out = new Vector3()): Vector3 {
  return out.set(Math.cos(yaw), 0, -Math.sin(yaw));
}

export interface Rig {
  cam: Vector3;
  dir: Vector3;
  pivot: Vector3;
}

export const RIG = {
  shoulderUp: 0.75,
  shoulderRight: 0.8,
  distance: 4.4,
};

/** Yaw/pitch so the camera (crosshair) ray passes through `target`. */
export function aimAnglesAt(field: Field, bodyPos: Vector3, target: Vector3, yaw0 = 0): { yaw: number; pitch: number } {
  let yaw = yaw0, pitch = 0;
  const rig: Rig = { cam: new Vector3(), dir: new Vector3(), pivot: new Vector3() };
  for (let i = 0; i < 6; i++) {
    cameraRig(field, bodyPos, yaw, pitch, rig);
    const d = target.clone().sub(rig.cam);
    yaw = Math.atan2(-d.x, -d.z);
    pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
  }
  return { yaw, pitch };
}

/**
 * Over-the-shoulder camera placement, shared by sim (hitscan aim) and render
 * so the crosshair always matches where bullets go.
 */
export function cameraRig(field: Field, bodyPos: Vector3, yaw: number, pitch: number, out?: Rig): Rig {
  const r = out ?? { cam: new Vector3(), dir: new Vector3(), pivot: new Vector3() };
  aimDir(yaw, pitch, r.dir);
  const right = rightDir(yaw, new Vector3());
  r.pivot.copy(bodyPos).add(new Vector3(0, RIG.shoulderUp, 0));
  // Pull the shoulder offset in if a wall is right beside us
  const sideHit = raycast(field, r.pivot, right, RIG.shoulderRight + 0.3);
  const side = sideHit ? Math.max(0, sideHit.dist - 0.3) : RIG.shoulderRight;
  r.pivot.addScaledVector(right, side);
  const back = r.dir.clone().multiplyScalar(-1);
  const hit = raycast(field, r.pivot, back, RIG.distance + 0.3);
  const dist = hit ? Math.max(0.4, hit.dist - 0.35) : RIG.distance;
  r.cam.copy(r.pivot).addScaledVector(back, dist);
  return r;
}
