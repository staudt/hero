import * as THREE from 'three';
import { mat } from './materials';
import { box, cyl, octa, segment, clamp } from './util';

const STICK_LEN = 0.35;

/** Adds one dynamite stick (red cylinder + paper band + cap) to `parent`. */
function addStick(parent: THREE.Object3D, x: number, y: number, z: number, len = STICK_LEN): void {
  parent.add(cyl(0.034, 0.034, len, 6, mat('dynRed'), x, y, z));
  parent.add(cyl(0.036, 0.036, len * 0.28, 6, mat('dynBand'), x, y, z));
  parent.add(cyl(0.02, 0.02, 0.012, 6, mat('dark'), x, y + len / 2, z));
}

/**
 * Bundle of 3 red dynamite sticks (~0.35m) with a fuse.
 * Origin at centre. Child named 'spark' is the emissive fuse tip.
 */
export function createDynamite(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'dynamite';
  const r = 0.036;
  addStick(g, -r, 0, r * 0.6);
  addStick(g, r, 0, r * 0.6);
  addStick(g, 0, 0, -r * 1.0);
  // binding straps
  g.add(box(0.16, 0.03, 0.14, mat('dark'), 0, 0.09, 0.0));
  g.add(box(0.16, 0.03, 0.14, mat('dark'), 0, -0.09, 0.0));
  // fuse: two angled segments from the top of the bundle
  const fuseMat = mat('fuse');
  const p0 = new THREE.Vector3(0, STICK_LEN / 2, 0);
  const p1 = new THREE.Vector3(0.02, STICK_LEN / 2 + 0.07, 0);
  const p2 = new THREE.Vector3(0.07, STICK_LEN / 2 + 0.11, 0.01);
  g.add(segment(p0, p1, 0.007, fuseMat, 4));
  g.add(segment(p1, p2, 0.007, fuseMat, 4));
  const spark = octa(0.03, mat('spark'), p2.x + 0.01, p2.y + 0.01, p2.z);
  spark.name = 'spark';
  spark.castShadow = false;
  g.add(spark);
  return g;
}

export interface DynamitePickupModel {
  root: THREE.Group;
  update(dt: number): void;
}

/** Floating wooden crate (~0.6m) with 3 dynamite sticks poking out. Origin at centre. */
export function createDynamitePickup(): DynamitePickupModel {
  const root = new THREE.Group();
  root.name = 'dynamitePickup';
  const inner = new THREE.Group();
  root.add(inner);

  const wood = mat('wood');
  const dark = mat('woodDark');
  inner.add(box(0.6, 0.36, 0.4, wood, 0, -0.06, 0));
  // plank bands + corner battens
  inner.add(box(0.62, 0.05, 0.42, dark, 0, 0.08, 0));
  inner.add(box(0.62, 0.05, 0.42, dark, 0, -0.2, 0));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      inner.add(box(0.06, 0.38, 0.06, dark, sx * 0.29, -0.06, sz * 0.19));
    }
  }
  // sticks poking out of the top
  for (let i = -1; i <= 1; i++) {
    const g = new THREE.Group();
    g.position.set(i * 0.12, 0.2, 0);
    g.rotation.z = -i * 0.18;
    g.rotation.x = i === 0 ? 0 : 0.08;
    addStick(g, 0, 0, 0, 0.36);
    inner.add(g);
  }

  // faint outline / glow (back-face hull)
  const glow = new THREE.Mesh(
    new THREE.BoxGeometry(0.6, 0.36, 0.4),
    new THREE.MeshBasicMaterial({
      color: 0xffb347,
      side: THREE.BackSide,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  glow.position.y = -0.06;
  glow.scale.set(1.16, 1.28, 1.2);
  inner.add(glow);

  let t = 0;
  const update = (dt: number): void => {
    t += dt;
    inner.position.y = Math.sin(t * 2.0) * 0.07;
    inner.rotation.y += dt * 0.8;
    inner.rotation.z = Math.sin(t * 1.3) * 0.05;
    (glow.material as THREE.MeshBasicMaterial).opacity = clamp(0.22 + 0.08 * Math.sin(t * 3), 0, 1);
  };

  return { root, update };
}
