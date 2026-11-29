import * as THREE from 'three';
import { mat, unique } from './materials';
import { box, cyl, mesh, segment, smooth, clamp } from './util';
import { createMiner } from './miner';

export interface CageModel {
  root: THREE.Group;
  /** Drops the bars into the ground over ~0.6s, hides the icon, miners cheer. */
  open(): void;
  readonly isOpen: boolean;
  update(dt: number): void;
}

const W = 1.8; // outer width / depth of the base
const H = 2.2; // total height
const BASE_H = 0.15;
const TOP_H = 0.15;
const OPEN_TIME = 0.6;

/** Rescue cage with two miners inside. Origin at floor centre. */
export function createCage(): CageModel {
  const root = new THREE.Group();
  root.name = 'cage';
  const wood = mat('wood');
  const woodDark = mat('woodDark');
  const bar = mat('metalBar');

  // base + top slabs
  root.add(box(W, BASE_H, W, wood, 0, BASE_H / 2, 0));
  root.add(box(W + 0.1, TOP_H, W + 0.1, wood, 0, H - TOP_H / 2, 0));
  // plank lines on base/top
  for (const z of [-0.45, 0.45]) {
    root.add(box(W + 0.02, 0.02, 0.04, woodDark, 0, BASE_H + 0.005, z));
  }
  // corner posts (stay in place)
  const inner = W / 2 - 0.09;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      root.add(box(0.14, H - BASE_H - TOP_H, 0.14, woodDark, sx * inner, (H + BASE_H - TOP_H) / 2, sz * inner));
    }
  }

  // bars (drop into the ground on open)
  const bars = new THREE.Group();
  root.add(bars);
  const barBottom = BASE_H;
  const barTop = H - TOP_H;
  const barH = barTop - barBottom;
  const nBars = 6;
  for (let side = 0; side < 4; side++) {
    const face = new THREE.Group();
    face.rotation.y = (side * Math.PI) / 2;
    for (let i = 0; i < nBars; i++) {
      const x = -inner + 0.14 + ((i + 0.5) / nBars) * (2 * inner - 0.28);
      face.add(cyl(0.025, 0.025, barH, 5, bar, x, barBottom + barH / 2, inner));
    }
    // rails
    face.add(box(2 * inner, 0.05, 0.05, bar, 0, barBottom + 0.35, inner));
    face.add(box(2 * inner, 0.05, 0.05, bar, 0, barTop - 0.3, inner));
    bars.add(face);
  }

  // hanging chains (V sling from the four top corners to a ring)
  const ringY = H + 1.1;
  const ringP = new THREE.Vector3(0, ringY, 0);
  const chainMat = mat('chain');
  const linkGeoA = new THREE.BoxGeometry(0.05, 0.14, 0.025);
  const linkGeoB = new THREE.BoxGeometry(0.025, 0.14, 0.05);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const a = new THREE.Vector3(sx * 0.8, H, sz * 0.8);
      const dir = ringP.clone().sub(a);
      const n = 11;
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      for (let i = 0; i < n; i++) {
        const l = mesh(i % 2 ? linkGeoA : linkGeoB, chainMat);
        l.position.copy(a).addScaledVector(dir, (i + 0.5) / n);
        l.quaternion.copy(q);
        root.add(l);
      }
    }
  }
  const ring = mesh(new THREE.TorusGeometry(0.14, 0.035, 4, 8), chainMat, 0, ringY + 0.1, 0);
  root.add(ring);
  root.add(segment(new THREE.Vector3(0, ringY + 0.2, 0), new THREE.Vector3(0, ringY + 0.9, 0), 0.025, chainMat));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      root.add(cyl(0.05, 0.05, 0.12, 5, chainMat, sx * 0.8, H + 0.08, sz * 0.8)); // eyebolts
    }
  }

  // miners
  const m1 = createMiner();
  m1.root.position.set(-0.4, BASE_H, 0.12);
  m1.root.rotation.y = 0.5;
  const m2 = createMiner();
  m2.root.position.set(0.4, BASE_H, -0.1);
  m2.root.rotation.y = -0.4;
  root.add(m1.root, m2.root);

  // warning icon: yellow diamond + black "!" (both faces)
  const iconMat = unique('warn');
  const icon = new THREE.Group();
  icon.position.y = H + 0.55;
  const border = box(0.4, 0.4, 0.05, mat('black'));
  border.rotation.z = Math.PI / 4;
  const fill = box(0.32, 0.32, 0.07, iconMat);
  fill.rotation.z = Math.PI / 4;
  icon.add(border, fill);
  const markMat = mat('black');
  for (const sz of [-1, 1]) {
    icon.add(box(0.05, 0.13, 0.02, markMat, 0, 0.045, sz * 0.045));
    icon.add(box(0.05, 0.05, 0.02, markMat, 0, -0.08, sz * 0.045));
  }
  root.add(icon);

  let opened = false;
  let openT = 0;
  let t = 0;
  let iconScale = 1;

  const update = (dt: number): void => {
    t += dt;
    if (opened && openT < 1) openT = clamp(openT + dt / OPEN_TIME, 0, 1);
    const e = smooth(openT);
    bars.position.y = -(H + 0.2) * e;
    bars.visible = openT < 1;

    iconScale += ((opened ? 0 : 1) - iconScale) * (1 - Math.exp(-14 * dt));
    icon.visible = iconScale > 0.02;
    icon.scale.setScalar(iconScale);
    icon.position.y = H + 0.55 + Math.sin(t * 2.2) * 0.07;
    icon.rotation.y += dt * 0.7;
    iconMat.emissiveIntensity = 1.0 + 0.4 * Math.sin(t * 4);

    m1.update(dt, opened);
    m2.update(dt, opened);
  };

  return {
    root,
    open() {
      opened = true;
    },
    get isOpen() {
      return opened;
    },
    update,
  };
}
