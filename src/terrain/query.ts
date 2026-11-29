import { Vector3 } from 'three';
import { Field } from './field';

export interface RayHit {
  point: Vector3;
  normal: Vector3; // points into air
  dist: number;
  material: number;
}

const tmp = new Vector3();

/** Sphere-trace the density field. Returns the first solid hit within maxDist. */
export function raycast(field: Field, origin: Vector3, dir: Vector3, maxDist: number): RayHit | null {
  let t = 0;
  let prevT = 0;
  const p = new Vector3();
  for (let n = 0; n < 512 && t <= maxDist; n++) {
    p.copy(origin).addScaledVector(dir, t);
    const s = field.sample(p.x, p.y, p.z);
    if (s > 0) {
      // Bisect between prevT (air) and t (solid)
      let lo = prevT, hi = t;
      for (let b = 0; b < 8; b++) {
        const mid = (lo + hi) * 0.5;
        p.copy(origin).addScaledVector(dir, mid);
        if (field.sample(p.x, p.y, p.z) > 0) hi = mid;
        else lo = mid;
      }
      p.copy(origin).addScaledVector(dir, hi);
      const normal = field.gradient(p.x, p.y, p.z, new Vector3()).multiplyScalar(-1);
      if (normal.lengthSq() < 1e-8) normal.copy(dir).multiplyScalar(-1);
      normal.normalize();
      return { point: p.clone(), normal, dist: hi, material: field.solidMaterialNear(p.x, p.y, p.z) };
    }
    prevT = t;
    t += Math.max(-s * 0.8, 0.12);
  }
  return null;
}

/** True when the straight segment a->b stays in air (with optional clearance). */
export function segmentClear(field: Field, a: Vector3, b: Vector3, clearance = 0): boolean {
  const len = a.distanceTo(b);
  const steps = Math.max(2, Math.ceil(len / 0.25));
  for (let s = 0; s <= steps; s++) {
    tmp.lerpVectors(a, b, s / steps);
    if (field.sample(tmp.x, tmp.y, tmp.z) > -clearance) return false;
  }
  return true;
}

export interface Contact {
  hit: boolean;
  normal: Vector3; // average push direction (into air)
}

/**
 * Resolve a sphere against the field by pushing it out along the field gradient.
 * Mutates pos. Returns the summed contact normal.
 */
export function collideSphere(field: Field, pos: Vector3, r: number, out: Contact = { hit: false, normal: new Vector3() }): Contact {
  out.hit = false;
  out.normal.set(0, 0, 0);
  const g = new Vector3();
  for (let it = 0; it < 4; it++) {
    const s = field.sample(pos.x, pos.y, pos.z);
    const pen = s + r;
    if (pen <= 0) break;
    field.gradient(pos.x, pos.y, pos.z, g);
    const len = g.length();
    if (len < 1e-6) {
      pos.y += pen; // deep inside a flat region: pop up
      out.normal.y += 1;
      out.hit = true;
      continue;
    }
    g.multiplyScalar(-1 / len);
    // Gradient magnitude ~ 1*vs for a true SDF; scale penetration accordingly
    pos.addScaledVector(g, Math.min(pen, 1.5));
    out.normal.add(g);
    out.hit = true;
  }
  if (out.hit && out.normal.lengthSq() > 0) out.normal.normalize();
  return out;
}
