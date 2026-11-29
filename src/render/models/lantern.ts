import * as THREE from 'three';
import { mat } from './materials';
import { box, cyl, cone, octa, mesh } from './util';

/**
 * Mining lantern on a wall bracket. Origin at the wall mount point; the bracket
 * extends along +Z (wall normal). The lantern hangs ~0.3m out, ~0.2m below the mount.
 */
export function createLantern(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'lantern';
  const metal = mat('lanternMetal');
  const glass = mat('lanternGlass');

  // wall plate + bracket arm
  g.add(box(0.16, 0.24, 0.03, metal, 0, -0.04, 0.015));
  g.add(box(0.04, 0.04, 0.34, metal, 0, 0, 0.19));
  const brace = box(0.03, 0.03, 0.26, metal, 0, -0.1, 0.13);
  brace.rotation.x = 0.5;
  g.add(brace);
  g.add(cyl(0.012, 0.012, 0.1, 4, metal, 0, -0.05, 0.32)); // hook

  // lantern body, centred on the hook
  const L = new THREE.Group();
  L.position.set(0, -0.27, 0.32);
  g.add(L);
  const ring = mesh(new THREE.TorusGeometry(0.04, 0.012, 4, 6), metal, 0, 0.19, 0);
  L.add(ring);
  L.add(cone(0.12, 0.09, 6, metal, 0, 0.14, 0)); // roof
  L.add(cyl(0.09, 0.09, 0.03, 6, metal, 0, 0.09, 0));
  L.add(cyl(0.085, 0.075, 0.22, 6, glass, 0, -0.03, 0)); // glass
  L.add(octa(0.045, mat('lampGlow'), 0, -0.03, 0)); // bright core
  L.add(cyl(0.085, 0.1, 0.05, 6, metal, 0, -0.17, 0)); // base
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    L.add(box(0.014, 0.23, 0.014, metal, Math.cos(a) * 0.088, -0.03, Math.sin(a) * 0.088));
  }
  return g;
}
