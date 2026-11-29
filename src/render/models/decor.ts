import * as THREE from 'three';
import { mat } from './materials';
import { box, cyl, mesh, segment } from './util';

function triGeo(tris: number[][][]): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const t of tris) for (const v of t) pos.push(v[0], v[1], v[2]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Red cloth banner ~1m x 2m with a white mountain emblem, hanging from a wooden pole.
 * Origin at the top mount (pole centre); cloth hangs down -Y and faces +Z; wall brackets go toward -Z.
 */
export function createBanner(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'banner';
  const wood = mat('wood');

  // pole + finials + wall brackets
  const pole = cyl(0.04, 0.04, 1.3, 6, wood, 0, 0, 0);
  pole.rotation.z = Math.PI / 2;
  g.add(pole);
  for (const s of [-1, 1]) {
    g.add(mesh(new THREE.IcosahedronGeometry(0.065, 0), wood, s * 0.67, 0, 0));
    g.add(box(0.05, 0.05, 0.16, mat('woodDark'), s * 0.5, 0, -0.08));
  }

  // cloth: swallow-tail, slightly rippled for facets
  const cloth = triGeo([
    [[-0.5, -0.04, 0.01], [0.5, -0.04, 0.0], [0.0, -1.0, 0.03]],
    [[-0.5, -0.04, 0.01], [0.0, -1.0, 0.03], [-0.5, -1.95, 0.0]],
    [[0.5, -0.04, 0.0], [0.5, -1.95, 0.02], [0.0, -1.0, 0.03]],
    [[-0.5, -1.95, 0.0], [0.0, -1.0, 0.03], [0.0, -1.7, -0.01]],
    [[0.0, -1.0, 0.03], [0.5, -1.95, 0.02], [0.0, -1.7, -0.01]],
  ]);
  g.add(mesh(cloth, mat('bannerRed')));
  // top hem + gold trim
  g.add(box(1.02, 0.08, 0.04, mat('hardHat'), 0, -0.06, 0.01));

  // mountain emblem: shaded white triangles
  const z = 0.055;
  const white = mat('white');
  const shade = mat('greyShade');
  const emblem = (m: THREE.Material, pts: number[][]) => {
    const e = mesh(triGeo([pts.map((p) => [p[0], p[1], z])]), m);
    e.castShadow = false;
    g.add(e);
  };
  // big peak: lit face + shaded face
  emblem(white, [[-0.34, -1.32], [0.08, -1.32], [-0.08, -0.62]]);
  emblem(shade, [[-0.08, -0.62], [0.08, -1.32], [0.3, -1.32]]);
  // small peak
  emblem(white, [[0.02, -1.32], [0.34, -1.32], [0.25, -0.98]]);
  // sun
  const sun = mesh(new THREE.CircleGeometry(0.1, 6), mat('hardHat'), 0.27, -0.55, z);
  sun.castShadow = false;
  g.add(sun);
  // base line
  g.add(box(0.7, 0.05, 0.02, white, 0, -1.4, z));
  return g;
}

/**
 * Wooden plank deck with support posts going down 2m and a small railing on
 * the back (+Z) and both ends; the front (-Z) edge is open. Origin at deck top centre.
 */
export function createPlankPlatform(width: number, depth: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'plankPlatform';
  const wood = mat('wood');
  const dark = mat('woodDark');

  // planks run along Z, laid side by side along X
  const pw = 0.3;
  const n = Math.max(1, Math.round(width / pw));
  const w = width / n;
  for (let i = 0; i < n; i++) {
    const j = ((i * 7) % 3) * 0.006;
    g.add(box(w - 0.025, 0.1, depth, i % 2 ? wood : dark, -width / 2 + (i + 0.5) * w, -0.05 + j * 0, 0));
  }
  // cross beams under the deck
  for (const z of [-depth / 2 + 0.3, depth / 2 - 0.3]) {
    g.add(box(width + 0.1, 0.16, 0.18, dark, 0, -0.18, z));
  }
  // support posts (2m) with bracing
  const px = width / 2 - 0.2;
  const pz = depth / 2 - 0.3;
  const postXs = width > 3 ? [-px, 0, px] : [-px, px];
  for (const x of postXs) {
    for (const z of [-pz, pz]) {
      g.add(box(0.2, 2.0, 0.2, dark, x, -1.1, z));
    }
  }
  const brace = (x: number, z: number, x2: number, z2: number) =>
    g.add(segment(new THREE.Vector3(x, -0.3, z), new THREE.Vector3(x2, -1.5, z2), 0.045, wood));
  brace(-px, -pz, -px, pz);
  brace(px, pz, px, -pz);
  brace(-px, pz, px, pz);

  // railing: back and both ends, posts every ~1m
  const railH = 0.75;
  const rail = (x: number, z: number, lx: number, lz: number) => {
    g.add(box(lx, 0.07, lz, wood, x, railH, z));
    g.add(box(lx, 0.05, lz, dark, x, railH * 0.5, z));
  };
  const back = depth / 2 - 0.05;
  const side = width / 2 - 0.05;
  rail(0, back, width - 0.1, 0.06);
  rail(-side, 0, 0.06, depth - 0.1);
  rail(side, 0, 0.06, depth - 0.1);
  const nb = Math.max(2, Math.round(width / 1.0));
  for (let i = 0; i <= nb; i++) {
    g.add(box(0.08, railH, 0.08, dark, -side + (i / nb) * 2 * side, railH / 2, back));
  }
  const ns = Math.max(1, Math.round(depth / 1.0));
  for (let i = 0; i <= ns; i++) {
    const z = back - (i / ns) * (depth - 0.1);
    for (const sx of [-1, 1]) {
      if (i === 0) continue; // corner already has a back post
      g.add(box(0.08, railH, 0.08, dark, sx * side, railH / 2, z));
    }
  }
  return g;
}
