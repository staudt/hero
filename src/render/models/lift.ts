import * as THREE from 'three';
import { mat } from './materials';
import { box, cyl, mesh, segment, dodeca } from './util';

export interface LiftModel {
  root: THREE.Group;
  update(dt: number, active: boolean): void;
}

const HALF = 1.5; // platform half-size (3m square)
const POST = 1.38; // post centre offset
const FRAME_H = 5.2;

/**
 * Extraction lift: 3m square platform, 4 posts to ~5.2m, cables and a beacon
 * (red idle, pulsing green when active). Origin at floor centre. Open side is -Z.
 */
export function createLift(): LiftModel {
  const root = new THREE.Group();
  root.name = 'lift';
  const metal = mat('liftMetal');
  const hazard = mat('liftHazard');
  const grate = mat('grate');

  // platform
  root.add(box(2 * HALF, 0.16, 2 * HALF, metal, 0, 0.08, 0));
  root.add(box(2 * HALF - 0.3, 0.05, 2 * HALF - 0.3, grate, 0, 0.18, 0));
  for (let i = -2; i <= 2; i++) {
    root.add(box(2 * HALF - 0.3, 0.03, 0.05, metal, 0, 0.21, i * 0.5));
  }
  // hazard stripes around the edge
  for (const s of [-1, 1]) {
    root.add(box(2 * HALF, 0.04, 0.12, hazard, 0, 0.18, s * (HALF - 0.06)));
    root.add(box(0.12, 0.04, 2 * HALF - 0.24, hazard, s * (HALF - 0.06), 0.18, 0));
  }

  // posts + top frame
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      root.add(box(0.16, FRAME_H, 0.16, metal, sx * POST, FRAME_H / 2 + 0.16, sz * POST));
      root.add(box(0.26, 0.2, 0.26, hazard, sx * POST, 0.26, sz * POST)); // base plate
    }
  }
  const topY = FRAME_H + 0.1;
  for (const s of [-1, 1]) {
    root.add(box(2 * POST + 0.16, 0.16, 0.16, metal, 0, topY, s * POST));
    root.add(box(0.16, 0.16, 2 * POST, metal, s * POST, topY, 0));
  }
  // diagonal braces on back + sides
  const br = (a: [number, number, number], b: [number, number, number]) =>
    root.add(segment(new THREE.Vector3(...a), new THREE.Vector3(...b), 0.04, metal));
  br([-POST, 0.6, POST], [POST, 3.6, POST]);
  br([POST, 0.6, POST], [-POST, 3.6, POST]);
  br([POST, 0.6, -POST], [POST, 3.6, POST]);
  br([-POST, 0.6, POST], [-POST, 3.6, -POST]);
  // mid cross beams
  for (const s of [-1, 1]) {
    root.add(box(2 * POST, 0.1, 0.1, metal, 0, 3.7, s * POST));
    root.add(box(0.1, 0.1, 2 * POST, metal, s * POST, 3.7, 0));
  }

  // railings (3 sides; -Z side open for boarding)
  const railY = 1.0;
  const rail = (x: number, z: number, lx: number, lz: number) => {
    root.add(box(lx, 0.06, lz, hazard, x, railY, z));
    root.add(box(lx === 0.06 ? 0.04 : lx, 0.04, lz === 0.06 ? 0.04 : lz, metal, x, railY * 0.55, z));
  };
  rail(0, POST, 2 * POST, 0.06); // back
  rail(POST, 0, 0.06, 2 * POST); // right
  rail(-POST, 0, 0.06, 2 * POST); // left
  // front rails stub either side of the opening
  for (const s of [-1, 1]) {
    root.add(box(0.5, 0.06, 0.06, hazard, s * (POST - 0.25), railY, -POST));
  }
  for (const [x, z] of [
    [-0.7, POST], [0.7, POST], [POST, -0.7], [POST, 0.7], [-POST, -0.7], [-POST, 0.7],
  ] as Array<[number, number]>) {
    root.add(box(0.06, railY, 0.06, metal, x, railY / 2 + 0.16, z));
  }

  // pulley housing + cables from the corners
  const apex = new THREE.Vector3(0, FRAME_H + 1.3, 0);
  root.add(cyl(0.22, 0.22, 0.3, 8, metal, 0, apex.y + 0.05, 0));
  root.add(box(0.5, 0.12, 0.5, hazard, 0, apex.y - 0.15, 0));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      root.add(segment(new THREE.Vector3(sx * POST, topY + 0.08, sz * POST), apex, 0.035, mat('chain')));
    }
  }
  // winch drum on the top beam
  const drum = cyl(0.2, 0.2, 0.9, 8, mat('gunmetal'), 0, topY + 0.3, POST);
  drum.rotation.z = Math.PI / 2;
  root.add(drum);

  // beacon: housing + glass + halo
  root.add(cyl(0.3, 0.38, 0.22, 8, mat('gunmetal'), 0, topY + 0.4 + 0.0, 0));
  root.add(box(0.12, 0.35, 0.12, metal, 0, topY + 0.18, 0));
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff2a2a,
    emissive: 0xff2a2a,
    emissiveIntensity: 1.4,
    roughness: 0.3,
    flatShading: true,
  });
  const beacon = dodeca(0.3, beaconMat, 0, topY + 0.72, 0);
  root.add(beacon);
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0xff2a2a,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const halo = mesh(new THREE.IcosahedronGeometry(0.55, 0), haloMat, 0, topY + 0.72, 0);
  halo.castShadow = false;
  halo.receiveShadow = false;
  root.add(halo);

  // edge floor lights (share colour state)
  const stripMat = new THREE.MeshStandardMaterial({
    color: 0xff2a2a,
    emissive: 0xff2a2a,
    emissiveIntensity: 1.0,
    flatShading: true,
  });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      root.add(mesh(new THREE.OctahedronGeometry(0.1, 0), stripMat, sx * (HALF - 0.2), 0.24, sz * (HALF - 0.2)));
    }
  }

  const RED = new THREE.Color(0xff2a2a);
  const GREEN = new THREE.Color(0x3dff6a);
  const cur = new THREE.Color(0xff2a2a);
  let t = 0;
  let act = 0;

  const update = (dt: number, active: boolean): void => {
    t += dt;
    act += ((active ? 1 : 0) - act) * (1 - Math.exp(-8 * dt));
    cur.copy(RED).lerp(GREEN, act);
    const pulse = 0.5 + 0.5 * Math.sin(t * 6);
    const inactiveBlink = 0.5 + 0.5 * Math.sin(t * 2.2);
    const k = act * (1.4 + 1.6 * pulse) + (1 - act) * (0.9 + 0.5 * inactiveBlink);
    beaconMat.color.copy(cur);
    beaconMat.emissive.copy(cur);
    beaconMat.emissiveIntensity = k;
    haloMat.color.copy(cur);
    haloMat.opacity = 0.1 + 0.18 * (act * pulse + (1 - act) * 0.4);
    const hs = 1 + act * 0.2 * pulse;
    halo.scale.setScalar(hs);
    beacon.rotation.y += dt * (0.8 + act * 2);
    stripMat.color.copy(cur);
    stripMat.emissive.copy(cur);
    stripMat.emissiveIntensity = 0.6 + act * 0.8 * pulse;
  };

  return { root, update };
}
