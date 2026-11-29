import * as THREE from 'three';
import { mat } from './materials';
import { box, cyl, ico, octa, mesh, damp } from './util';

export interface MinerModel {
  root: THREE.Group;
  update(dt: number, cheering: boolean): void;
}

/** Stranded miner, ~1.6m tall. Origin at feet, faces -Z. */
export function createMiner(): MinerModel {
  const root = new THREE.Group();
  root.name = 'miner';
  const rig = new THREE.Group(); // jumps
  rig.scale.setScalar(0.9);
  root.add(rig);

  const suit = mat('jumpsuit');
  const skin = mat('skin');
  const boot = mat('boot');
  const HIP = 0.76;

  // legs
  const legs: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(sx * 0.11, HIP, 0);
    leg.add(box(0.16, 0.7, 0.18, suit, 0, -0.35, 0));
    leg.add(box(0.17, 0.12, 0.26, boot, 0, -0.7, -0.03));
    rig.add(leg);
    legs.push(leg);
  }

  // torso
  const torso = new THREE.Group();
  torso.position.y = HIP;
  rig.add(torso);
  torso.add(box(0.4, 0.2, 0.26, suit, 0, 0.1, 0));
  torso.add(box(0.44, 0.4, 0.28, suit, 0, 0.4, 0));
  torso.add(box(0.46, 0.06, 0.3, mat('dark'), 0, 0.2, 0)); // belt
  torso.add(box(0.46, 0.05, 0.3, mat('hardHat'), 0, 0.46, 0)); // hi-vis stripes
  torso.add(box(0.46, 0.05, 0.3, mat('hardHat'), 0, 0.34, 0));
  torso.add(box(0.12, 0.12, 0.04, mat('dark'), 0.1, 0.5, -0.15)); // chest pocket

  // head + hard hat
  torso.add(ico(0.15, 0, skin, 0, 0.76, 0));
  torso.add(octa(0.025, mat('black'), -0.05, 0.78, -0.14));
  torso.add(octa(0.025, mat('black'), 0.05, 0.78, -0.14));
  torso.add(box(0.12, 0.03, 0.04, mat('woodDark'), 0, 0.71, -0.14)); // moustache
  const hatGeo = new THREE.SphereGeometry(0.18, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2);
  torso.add(mesh(hatGeo, mat('hardHat'), 0, 0.82, 0));
  torso.add(cyl(0.2, 0.2, 0.03, 8, mat('hardHat'), 0, 0.825, -0.01));
  torso.add(box(0.06, 0.05, 0.05, mat('lampGlow'), 0, 0.92, -0.17)); // lamp
  torso.add(box(0.04, 0.03, 0.34, mat('hardHat'), 0, 1.0, 0));

  // arms: pivot at shoulder, hang along -Y
  const makeArm = (sx: number) => {
    const g = new THREE.Group();
    g.position.set(sx * 0.29, 0.54, 0);
    g.add(box(0.1, 0.34, 0.1, suit, 0, -0.15, 0));
    g.add(box(0.09, 0.2, 0.09, suit, 0, -0.38, 0));
    g.add(octa(0.06, skin, 0, -0.5, 0));
    torso.add(g);
    return g;
  };
  const armR = makeArm(1);
  const armL = makeArm(-1);

  let t = Math.random() * 6;
  let cheerSm = 0;

  const update = (dt: number, cheering: boolean): void => {
    t += dt;
    cheerSm += ((cheering ? 1 : 0) - cheerSm) * damp(10, dt);
    const c = cheerSm;

    // idle: both arms up, waving alternately for help; cheer: arms straight up, fast pump
    const waveR = Math.sin(t * 7) * 0.35;
    const waveL = Math.sin(t * 7 + 2.4) * 0.35;
    armR.rotation.z = (2.65 + waveR) * (1 - c) + (2.95 + Math.sin(t * 14) * 0.2) * c;
    armL.rotation.z = -(2.65 + waveL) * (1 - c) - (2.95 + Math.sin(t * 14 + 1.5) * 0.2) * c;

    const hop = Math.abs(Math.sin(t * 6.5)) * 0.32;
    rig.position.y = c * hop + (1 - c) * Math.sin(t * 3.2) * 0.012;
    const crouch = c * (1 - hop / 0.32) * 0.4;
    legs[0].rotation.x = c * (hop > 0.05 ? -0.5 : 0) * 0.4;
    legs[1].rotation.x = c * (hop > 0.05 ? 0.5 : 0) * 0.4;
    torso.rotation.x = -crouch * 0.2;
    torso.rotation.z = (1 - c) * Math.sin(t * 7) * 0.05;
    torso.rotation.y = (1 - c) * Math.sin(t * 1.3) * 0.15 + c * Math.sin(t * 3) * 0.2;
  };

  return { root, update };
}
