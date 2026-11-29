import * as THREE from 'three';
import { mat } from './materials';
import { box, cone, ico, octa, mesh, clamp, damp, smooth } from './util';

export interface BatUpdate {
  /** 'idle' | 'chase' | 'swoop' | 'retreat' | 'stagger' | 'burrow' | 'dead' */
  state: string;
  /** Seconds since the state began. */
  stateT: number;
}

export interface BatModel {
  root: THREE.Group;
  update(dt: number, s: BatUpdate): void;
}

/** Flat faceted triangle soup (non-indexed so flatShading gives crisp facets). */
function triGeo(tris: number[][][]): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const t of tris) for (const v of t) pos.push(v[0], v[1], v[2]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// Wing control points, relative to the shoulder, wing extends along +X (right wing).
// Inner membrane (shoulder -> wrist -> body) and outer membrane (wrist -> tip), pivoting at the wrist.
const S = [0, 0, -0.04];
const W = [0.34, 0.02, -0.2];
const T = [0.7, -0.02, -0.06];
const A = [0.56, -0.04, 0.2];
const B = [0.3, -0.05, 0.24];
const C = [0.0, 0, 0.26];
const rel = (p: number[], o: number[]) => [p[0] - o[0], p[1] - o[1], p[2] - o[2]];

/** Bat: wingspan ~1.6m, origin at body centre, faces -Z. */
export function createBat(): BatModel {
  const root = new THREE.Group();
  root.name = 'bat';
  const rig = new THREE.Group();
  root.add(rig);
  const body = new THREE.Group();
  rig.add(body);

  const bodyMat = mat('batBody');
  const torso = ico(0.2, 0, bodyMat);
  torso.scale.set(0.85, 0.8, 1.25);
  body.add(torso);
  const head = ico(0.13, 0, bodyMat, 0, 0.04, -0.28);
  body.add(head);
  body.add(cone(0.05, 0.16, 4, bodyMat, -0.08, 0.17, -0.27));
  body.add(cone(0.05, 0.16, 4, bodyMat, 0.08, 0.17, -0.27));
  const nose = cone(0.05, 0.1, 4, mat('bone'), 0, 0.0, -0.4);
  nose.rotation.x = -Math.PI / 2;
  body.add(nose);
  body.add(octa(0.03, mat('eye'), -0.065, 0.07, -0.38));
  body.add(octa(0.03, mat('eye'), 0.065, 0.07, -0.38));
  // head crystal
  const crys = cone(0.035, 0.2, 5, mat('crystalPurple'), 0, 0.21, -0.2);
  crys.rotation.x = 0.35;
  body.add(crys);
  // tail
  const tail = cone(0.05, 0.22, 4, bodyMat, 0, -0.02, 0.32);
  tail.rotation.x = Math.PI / 2;
  body.add(tail);

  const innerGeo = triGeo([
    [S, W, B],
    [S, B, C],
  ]);
  const outerGeo = triGeo([
    [rel(W, W), rel(T, W), rel(A, W)],
    [rel(W, W), rel(A, W), rel(B, W)],
  ]);
  const boneMat = mat('bone');
  const wingMat = mat('batWing');

  interface Wing {
    shoulder: THREE.Group; // flap (rotation.z) + sweep (rotation.y)
    wrist: THREE.Group; // outer wing flex
  }
  const wings: Wing[] = [];
  for (const side of [1, -1]) {
    const wrap = new THREE.Group();
    wrap.scale.x = side;
    wrap.position.set(side * 0.1, 0.04, -0.02);
    const shoulder = new THREE.Group();
    shoulder.add(mesh(innerGeo, wingMat));
    // arm bone
    const arm = box(0.36, 0.035, 0.035, boneMat, 0.17, 0.01, -0.12);
    arm.rotation.y = 0.5;
    shoulder.add(arm);
    const wrist = new THREE.Group();
    wrist.position.set(W[0], W[1], W[2]);
    wrist.add(mesh(outerGeo, wingMat));
    const f1 = box(0.4, 0.025, 0.025, boneMat, 0.18, 0, 0.0);
    f1.rotation.y = -0.1;
    wrist.add(f1);
    const f2 = box(0.3, 0.02, 0.02, boneMat, 0.12, -0.02, 0.12);
    f2.rotation.y = -0.9;
    wrist.add(f2);
    shoulder.add(wrist);
    wrap.add(shoulder);
    body.add(wrap);
    wings.push({ shoulder, wrist });
  }

  // ------------------------------------------------------------ animation
  let t = 0;
  let flapPhase = 0;
  let omega = 9;
  let amp = 0.5;
  let fold = 0;
  let droop = 0;
  let pitch = 0;
  let curlDead = 0;
  let tumble = 0;

  const update = (dt: number, s: BatUpdate): void => {
    t += dt;
    const st = s.state;
    let omegaT = 9;
    let ampT = 0.55;
    let foldT = 0;
    let droopT = 0;
    let pitchT = 0;
    let tumbleT = 0;
    switch (st) {
      case 'chase':
        omegaT = 19;
        ampT = 0.75;
        pitchT = -0.15;
        break;
      case 'swoop':
        omegaT = 13;
        ampT = 0.12;
        foldT = 1;
        pitchT = -0.55;
        break;
      case 'retreat':
        omegaT = 16;
        ampT = 0.7;
        pitchT = 0.2;
        break;
      case 'stagger':
        // Thrown off balance: frantic flapping, nose-up tumble.
        omegaT = 26;
        ampT = 0.95;
        pitchT = 0.7;
        tumbleT = 1;
        break;
      case 'burrow':
        omegaT = 12;
        ampT = 0.6;
        break;
      case 'dead':
        omegaT = 0;
        ampT = 0;
        droopT = 1;
        pitchT = -0.9;
        break;
      default:
        break;
    }
    const k = damp(8, dt);
    omega += (omegaT - omega) * k;
    amp += (ampT - amp) * k;
    fold += (foldT - fold) * damp(12, dt);
    droop += (droopT - droop) * damp(9, dt);
    pitch += (pitchT - pitch) * k;
    curlDead += (droopT - curlDead) * damp(6, dt);
    tumble += (tumbleT - tumble) * damp(14, dt);
    flapPhase += dt * omega;

    const flap = Math.sin(flapPhase) * amp;
    const lag = Math.sin(flapPhase - 1.0) * amp;
    for (const w of wings) {
      w.shoulder.rotation.z = flap + 0.15 - droop * 1.35;
      w.shoulder.rotation.y = -fold * 1.0 - droop * 0.5;
      w.wrist.rotation.z = lag * 0.7 - droop * 0.9;
      w.wrist.rotation.y = -fold * 1.25;
    }

    body.position.y = Math.cos(flapPhase) * 0.05 * (1 - droop) - droop * 0.1;
    body.rotation.x = pitch;
    body.rotation.z = Math.sin(t * 1.3) * 0.05 * (1 - droop) + curlDead * 0.5 + Math.sin(t * 17) * 0.55 * tumble;

    // emerge from burrow
    if (st === 'burrow') {
      const u = smooth(clamp(s.stateT / 0.8, 0, 1));
      rig.scale.setScalar(0.3 + 0.7 * u);
    } else {
      rig.scale.setScalar(1);
    }
  };

  return { root, update };
}
