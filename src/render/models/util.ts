import * as THREE from 'three';

type Mat = THREE.Material;

export function mesh(g: THREE.BufferGeometry, m: Mat, x = 0, y = 0, z = 0): THREE.Mesh {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  return o;
}
export function box(w: number, h: number, d: number, m: Mat, x = 0, y = 0, z = 0): THREE.Mesh {
  return mesh(new THREE.BoxGeometry(w, h, d), m, x, y, z);
}
export function cyl(rt: number, rb: number, h: number, seg: number, m: Mat, x = 0, y = 0, z = 0): THREE.Mesh {
  return mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m, x, y, z);
}
export function cone(r: number, h: number, seg: number, m: Mat, x = 0, y = 0, z = 0): THREE.Mesh {
  return mesh(new THREE.ConeGeometry(r, h, seg), m, x, y, z);
}
export function ico(r: number, detail: number, m: Mat, x = 0, y = 0, z = 0): THREE.Mesh {
  return mesh(new THREE.IcosahedronGeometry(r, detail), m, x, y, z);
}
export function octa(r: number, m: Mat, x = 0, y = 0, z = 0): THREE.Mesh {
  return mesh(new THREE.OctahedronGeometry(r, 0), m, x, y, z);
}
export function dodeca(r: number, m: Mat, x = 0, y = 0, z = 0): THREE.Mesh {
  return mesh(new THREE.DodecahedronGeometry(r, 0), m, x, y, z);
}

/** Thin cylinder between two points. */
export function segment(a: THREE.Vector3, b: THREE.Vector3, r: number, m: Mat, segs = 5): THREE.Mesh {
  const len = a.distanceTo(b);
  const o = cyl(r, r, len, segs, m);
  o.position.copy(a).add(b).multiplyScalar(0.5);
  o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return o;
}

/** Cylinder whose axis lies along +X starting at the origin (length L, radius r0 at the root, r1 at the tip). */
export function limbX(r0: number, r1: number, L: number, seg: number, m: Mat): THREE.Mesh {
  const g = new THREE.CylinderGeometry(r1, r0, L, seg);
  g.rotateZ(-Math.PI / 2);
  g.translate(L / 2, 0, 0);
  return mesh(g, m);
}

/** Deterministic mulberry32 PRNG. */
export function makeRng(seed: number): () => number {
  let a = (seed | 0) ^ 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Frame-rate independent damping factor. */
export const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
export const smooth = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
