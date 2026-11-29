import * as THREE from 'three';
import { mat, crystalMat } from './materials';
import { makeRng, mesh, dodeca } from './util';

export type CrystalColor = 'purple' | 'amber' | 'teal';

/**
 * Cluster of 3-7 faceted crystals growing along +Y from a small rock base.
 * Origin at base. Deterministic from `seed`. Uses shared emissive materials.
 */
export function createCrystalCluster(seed: number, color: CrystalColor, scale = 1): THREE.Group {
  const rng = makeRng(seed);
  const g = new THREE.Group();
  g.name = 'crystalCluster';
  const m = crystalMat(color);

  const rock = dodeca(0.22, mat('rock'), 0, 0.02, 0);
  rock.scale.set(1.1, 0.4, 1);
  rock.rotation.y = rng() * 6;
  g.add(rock);

  const n = 3 + Math.floor(rng() * 5); // 3..7
  for (let i = 0; i < n; i++) {
    const main = i === 0;
    const r = main ? 0.11 + rng() * 0.05 : 0.05 + rng() * 0.07;
    const h = main ? 1.0 + rng() * 0.5 : 0.35 + rng() * 0.7;
    const tip = r * (1.8 + rng() * 1.2);
    const seg = rng() < 0.5 ? 5 : 6;

    const c = new THREE.Group();
    const ang = rng() * Math.PI * 2;
    const dist = main ? rng() * 0.05 : 0.08 + rng() * 0.2;
    c.position.set(Math.cos(ang) * dist, 0.0, Math.sin(ang) * dist);
    // lean outward from the cluster centre
    const tilt = main ? rng() * 0.15 : 0.15 + rng() * 0.45;
    c.rotation.set(Math.sin(ang) * tilt, 0, -Math.cos(ang) * tilt);

    const shaft = mesh(new THREE.CylinderGeometry(r * 0.8, r, h, seg), m, 0, h / 2, 0);
    const point = mesh(new THREE.ConeGeometry(r * 0.8, tip, seg), m, 0, h + tip / 2, 0);
    c.add(shaft, point);
    g.add(c);
  }
  g.scale.setScalar(scale);
  return g;
}
