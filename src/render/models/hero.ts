import * as THREE from 'three';
import { mat, unique } from './materials';
import { box, cyl, ico, octa, dodeca, mesh, clamp, damp } from './util';

export interface HeroUpdate {
  /** 0..1 propeller power. Blades spin at propRpm * 40 rad/s. */
  propRpm: number;
  /** Horizontal speed in m/s. */
  speed: number;
  airborne: boolean;
  /** Aim pitch in radians, + = up. */
  pitch: number;
  /** 0..1 recoil / muzzle flash amount (caller decays it). */
  firing: number;
  aimingThrow: boolean;
}

export interface HeroModel {
  root: THREE.Group;
  /** At the gun tip, -Z is the firing direction. */
  muzzle: THREE.Object3D;
  /** At the left hand (dynamite throw origin). */
  hand: THREE.Object3D;
  update(dt: number, s: HeroUpdate): void;
}

const H = 0.86; // hip height
const HB = 0.92; // upper-body layout reference height (body parts are laid out against this)
const PROP_Z = 0.31; // backpack centre (z, behind the torso)
const HC = 1.595; // helmet centre height
const SHOULDER_X = 0.375;
const SHOULDER_Y = 1.4;
const UPPER_LEN = 0.29;
const FORE_LEN = 0.285;
const HALF_PI = Math.PI / 2;

/**
 * Box with chamfered edges: an octagonal profile extruded along `axis`.
 * (w, h, d) are the overall extents along x, y, z; `c` is the chamfer size.
 */
function bev(
  w: number,
  h: number,
  d: number,
  c: number,
  m: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  axis: 'x' | 'y' | 'z' = 'y'
): THREE.Mesh {
  let a: number;
  let b: number;
  let len: number;
  if (axis === 'y') {
    a = w;
    b = d;
    len = h;
  } else if (axis === 'z') {
    a = w;
    b = h;
    len = d;
  } else {
    a = d;
    b = h;
    len = w;
  }
  const hw = a / 2;
  const hh = b / 2;
  const k = Math.min(c, hw * 0.9, hh * 0.9);
  const sh = new THREE.Shape();
  sh.moveTo(-hw + k, -hh);
  sh.lineTo(hw - k, -hh);
  sh.lineTo(hw, -hh + k);
  sh.lineTo(hw, hh - k);
  sh.lineTo(hw - k, hh);
  sh.lineTo(-hw + k, hh);
  sh.lineTo(-hw, hh - k);
  sh.lineTo(-hw, -hh + k);
  sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: len, bevelEnabled: false, steps: 1 });
  g.translate(0, 0, -len / 2);
  if (axis === 'y') g.rotateX(-HALF_PI);
  else if (axis === 'x') g.rotateY(HALF_PI);
  return mesh(g, m, x, y, z);
}

/** Open-ended ring (no caps) - cheap band around a limb. */
function ring(rt: number, rb: number, h: number, seg: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  return mesh(new THREE.CylinderGeometry(rt, rb, h, seg, 1, true), m, x, y, z);
}

/** Cylinder whose axis lies along X. */
function cylX(rt: number, rb: number, len: number, seg: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const o = cyl(rt, rb, len, seg, m, x, y, z);
  o.rotation.z = HALF_PI;
  return o;
}
/** Cylinder whose axis lies along Z. */
function cylZ(rt: number, rb: number, len: number, seg: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const o = cyl(rt, rb, len, seg, m, x, y, z);
  o.rotation.x = HALF_PI;
  return o;
}

/** Chunky armored miner, ~1.8m tall (2.2m with propeller mast). Origin at feet, faces -Z. */
export function createHero(): HeroModel {
  const root = new THREE.Group();
  root.name = 'hero';

  const yellow = mat('yellow');
  const trim = mat('trimOrange');
  const gun = mat('gunmetal');
  const dark = mat('dark');
  const grey = mat('armorGrey');
  const boot = mat('boot');
  const black = mat('gunBlack');
  const glove = mat('glove');
  const steel = mat('chain');
  const lampMat = unique('lampGlow'); // softer than the shared lamp so bloom keeps the lens shapes
  lampMat.emissiveIntensity = 1.4;
  const packGlow = unique('packGlow'); // tamer than the shared one so the vent slots keep their shape under bloom
  packGlow.emissiveIntensity = 0.8;

  // ---------------------------------------------------------------- legs
  const makeLeg = (side: number) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.14, H, 0);
    hip.add(bev(0.225, 0.4, 0.25, 0.055, gun, 0, -0.2, 0)); // thigh
    hip.add(box(0.245, 0.07, 0.27, yellow, 0, -0.06, 0)); // upper thigh band
    hip.add(box(0.16, 0.19, 0.05, grey, 0, -0.23, -0.14)); // front thigh plate
    hip.add(box(0.03, 0.24, 0.18, dark, side * 0.125, -0.22, 0.0)); // outer side plate
    const knee = new THREE.Group();
    knee.position.set(0, -0.4, 0);
    knee.add(cylX(0.08, 0.08, 0.2, 8, dark, 0, 0, 0)); // knee joint
    knee.add(bev(0.2, 0.15, 0.1, 0.045, yellow, 0, 0.0, -0.13, 'z')); // knee pad
    knee.add(box(0.16, 0.04, 0.06, dark, 0, -0.085, -0.14)); // pad lower lip
    knee.add(bev(0.185, 0.29, 0.2, 0.05, gun, 0, -0.16, 0.0)); // shin
    knee.add(box(0.14, 0.21, 0.045, grey, 0, -0.16, -0.115)); // shin guard
    knee.add(box(0.215, 0.05, 0.225, yellow, 0, -0.275, 0)); // ankle cuff
    knee.add(bev(0.235, 0.17, 0.33, 0.055, boot, 0, -0.345, -0.055)); // boot upper
    knee.add(bev(0.225, 0.095, 0.11, 0.045, yellow, 0, -0.38, -0.2, 'z')); // toe cap
    knee.add(bev(0.265, 0.05, 0.37, 0.055, black, 0, -0.435, -0.065)); // sole
    knee.add(box(0.21, 0.05, 0.05, dark, 0, -0.4, 0.115)); // heel
    hip.add(knee);
    root.add(hip);
    return { hip, knee };
  };
  const legR = makeLeg(1);
  const legL = makeLeg(-1);

  // ---------------------------------------------------------------- body (pivots at hips)
  const body = new THREE.Group();
  body.position.y = H;
  root.add(body);
  const Y = (y: number) => y - HB;

  body.add(box(0.42, 0.14, 0.28, gun, 0, Y(0.95), 0)); // pelvis
  body.add(box(0.5, 0.07, 0.32, dark, 0, Y(1.03), 0)); // belt
  body.add(box(0.09, 0.08, 0.03, yellow, 0, Y(1.03), -0.168)); // buckle
  body.add(bev(0.46, 0.17, 0.28, 0.05, dark, 0, Y(1.14), 0)); // abdomen
  body.add(box(0.36, 0.045, 0.04, grey, 0, Y(1.09), -0.16)); // abdomen slats
  body.add(box(0.34, 0.045, 0.04, grey, 0, Y(1.17), -0.16));
  body.add(bev(0.58, 0.3, 0.34, 0.07, gun, 0, Y(1.35), 0)); // chest
  body.add(bev(0.42, 0.2, 0.07, 0.03, grey, 0, Y(1.36), -0.19, 'z')); // chest plate
  body.add(box(0.5, 0.045, 0.06, yellow, 0, Y(1.485), -0.14)); // upper chest trim
  body.add(box(0.045, 0.2, 0.03, yellow, 0, Y(1.36), -0.235)); // centre stripe
  body.add(box(0.09, 0.14, 0.03, dark, -0.15, Y(1.36), -0.235)); // chest vents
  body.add(box(0.09, 0.14, 0.03, dark, 0.15, Y(1.36), -0.235));
  for (const sx of [-1, 1]) {
    body.add(box(0.04, 0.2, 0.2, trim, sx * 0.295, Y(1.35), -0.03)); // side trim
    // belt pouch + flap
    body.add(box(0.12, 0.11, 0.08, dark, sx * 0.17, Y(0.985), -0.185));
    body.add(box(0.125, 0.03, 0.09, yellow, sx * 0.17, Y(1.025), -0.185));
    // hip dynamite bundle in a holder
    body.add(box(0.1, 0.05, 0.17, dark, sx * 0.265, Y(0.9), 0.0));
    for (let i = 0; i < 2; i++) {
      const z = -0.04 + i * 0.08;
      body.add(cyl(0.034, 0.034, 0.22, 6, mat('dynRed'), sx * 0.265, Y(0.99), z));
      body.add(ring(0.036, 0.036, 0.035, 6, mat('dynBand'), sx * 0.265, Y(1.03), z));
    }
    body.add(box(0.09, 0.03, 0.16, dark, sx * 0.265, Y(1.065), 0.0)); // strap
  }
  body.add(box(0.66, 0.08, 0.3, dark, 0, Y(1.49), 0)); // shoulder yoke
  body.add(cyl(0.15, 0.19, 0.09, 8, gun, 0, Y(1.51), 0)); // neck collar
  body.add(ring(0.165, 0.165, 0.025, 8, yellow, 0, Y(1.555), 0)); // collar trim

  // ---------------------------------------------------------------- head
  const helmet = ico(0.28, 1, yellow, 0, Y(HC), 0);
  helmet.scale.set(1.02, 0.95, 1.05);
  body.add(helmet);
  body.add(box(0.07, 0.05, 0.45, gun, 0, Y(HC + 0.25), 0.0)); // crest
  body.add(box(0.05, 0.04, 0.3, dark, -0.1, Y(HC + 0.19), 0.0)); // side ridges
  body.add(box(0.05, 0.04, 0.3, dark, 0.1, Y(HC + 0.19), 0.0));
  body.add(ring(0.215, 0.225, 0.04, 10, gun, 0, Y(HC - 0.15), 0.02)); // lower rim
  body.add(bev(0.36, 0.18, 0.1, 0.05, gun, 0, Y(HC - 0.005), -0.232, 'z')); // visor frame
  body.add(bev(0.32, 0.13, 0.04, 0.045, mat('visor'), 0, Y(HC - 0.005), -0.285, 'z')); // visor lens
  body.add(box(0.28, 0.07, 0.13, gun, 0, Y(HC - 0.16), -0.14)); // chin guard
  body.add(box(0.12, 0.06, 0.08, gun, 0, Y(HC + 0.155), -0.215)); // brow lamp housing
  const lamp = cylZ(0.03, 0.03, 0.04, 6, lampMat, 0, Y(HC + 0.155), -0.262);
  body.add(lamp);
  for (const sx of [-1, 1]) {
    body.add(cylX(0.068, 0.068, 0.05, 6, gun, sx * 0.247, Y(HC - 0.01), -0.07)); // porthole ring
    body.add(cylX(0.045, 0.045, 0.058, 6, lampMat, sx * 0.249, Y(HC - 0.01), -0.07)); // lens
  }

  // ---------------------------------------------------------------- backpack
  body.add(bev(0.45, 0.54, 0.28, 0.07, grey, 0, Y(1.225), PROP_Z)); // main housing
  body.add(bev(0.47, 0.07, 0.3, 0.07, dark, 0, Y(1.51), PROP_Z)); // top lid
  body.add(bev(0.47, 0.07, 0.3, 0.07, dark, 0, Y(0.96), PROP_Z)); // base
  body.add(box(0.36, 0.09, 0.03, gun, 0, Y(1.42), PROP_Z + 0.145)); // upper back panel
  body.add(box(0.36, 0.09, 0.03, gun, 0, Y(1.03), PROP_Z + 0.145)); // lower back panel
  body.add(bev(0.33, 0.23, 0.04, 0.03, dark, 0, Y(1.225), PROP_Z + 0.15, 'z')); // vent frame
  body.add(box(0.26, 0.045, 0.025, packGlow, 0, Y(1.28), PROP_Z + 0.172)); // vent slots
  body.add(box(0.26, 0.045, 0.025, packGlow, 0, Y(1.17), PROP_Z + 0.172));
  body.add(box(0.4, 0.03, 0.03, yellow, 0, Y(1.465), PROP_Z + 0.15)); // top accent stripe
  for (const sx of [-1, 1]) {
    body.add(box(0.08, 0.33, 0.22, gun, sx * 0.255, Y(1.2), PROP_Z)); // side module
    body.add(box(0.045, 0.2, 0.02, packGlow, sx * 0.255, Y(1.2), PROP_Z + 0.115));
    body.add(cyl(0.048, 0.048, 0.3, 6, gun, sx * 0.325, Y(1.2), PROP_Z + 0.02)); // canister
    body.add(ring(0.052, 0.052, 0.04, 8, yellow, sx * 0.325, Y(1.31), PROP_Z + 0.02));
    body.add(ring(0.052, 0.052, 0.04, 8, yellow, sx * 0.325, Y(1.09), PROP_Z + 0.02));
    body.add(cyl(0.03, 0.04, 0.04, 6, dark, sx * 0.325, Y(1.37), PROP_Z + 0.02)); // canister cap
  }
  body.add(cyl(0.04, 0.04, 0.16, 6, mat('dynRed'), 0.0, Y(1.07), PROP_Z + 0.2)); // red coolant cell

  // mast + propeller
  body.add(cyl(0.075, 0.095, 0.06, 8, gun, 0, Y(1.58), PROP_Z));
  body.add(cyl(0.025, 0.03, 0.56, 6, dark, 0, Y(1.86), PROP_Z));
  body.add(cyl(0.032, 0.032, 0.06, 6, yellow, 0, Y(1.78), PROP_Z));
  body.add(cyl(0.08, 0.08, 0.06, 8, gun, 0, Y(2.15), PROP_Z));
  const prop = new THREE.Group();
  prop.position.set(0, Y(2.19), PROP_Z);
  const bladeMat = unique('propBlade');
  const tipMat = unique('trimOrange');
  tipMat.transparent = true;
  const b1 = box(0.62, 0.016, 0.11, bladeMat, 0.34, 0, 0);
  b1.rotation.x = 0.12;
  const b2 = box(0.62, 0.016, 0.11, bladeMat, -0.34, 0, 0);
  b2.rotation.x = -0.12;
  const t1 = box(0.14, 0.018, 0.112, tipMat, 0.6, 0, 0);
  t1.rotation.x = 0.12;
  const t2 = box(0.14, 0.018, 0.112, tipMat, -0.6, 0, 0);
  t2.rotation.x = -0.12;
  prop.add(b1, b2, t1, t2);
  prop.add(cyl(0.045, 0.05, 0.05, 8, yellow, 0, 0.01, 0));
  body.add(prop);
  const discMat = unique('propDisc');
  const discGeo = new THREE.CircleGeometry(0.68, 20);
  discGeo.rotateX(-Math.PI / 2);
  const disc = mesh(discGeo, discMat, 0, Y(2.19), PROP_Z);
  disc.castShadow = false;
  disc.visible = false;
  body.add(disc);

  // thrusters (under the pack)
  const glowMat = unique('thrusterGlow');
  const glowGeo = new THREE.ConeGeometry(0.065, 0.32, 6);
  glowGeo.rotateX(Math.PI);
  glowGeo.translate(0, -0.16, 0);
  const flames: THREE.Mesh[] = [];
  const cores: THREE.Mesh[] = [];
  for (const sx of [-1, 1]) {
    body.add(box(0.15, 0.08, 0.2, dark, sx * 0.14, Y(0.915), PROP_Z));
    body.add(cyl(0.055, 0.088, 0.13, 8, mat('nozzle'), sx * 0.14, Y(0.85), PROP_Z));
    const core = cyl(0.06, 0.06, 0.012, 6, glowMat, sx * 0.14, Y(0.786), PROP_Z);
    core.castShadow = false;
    cores.push(core);
    body.add(core);
    const f = mesh(glowGeo, glowMat, sx * 0.14, Y(0.78), PROP_Z);
    f.castShadow = false;
    flames.push(f);
    body.add(f);
  }

  // ---------------------------------------------------------------- arms
  /** Builds an armored arm hanging along -Y: shoulder ball, upper arm, elbow, forearm guard, wrist. */
  const buildArm = (pivot: THREE.Group) => {
    const upper = new THREE.Group();
    pivot.add(upper);
    upper.add(ico(0.095, 0, dark)); // shoulder joint
    upper.add(bev(0.145, 0.27, 0.155, 0.045, gun, 0, -0.15, 0)); // upper arm
    upper.add(box(0.175, 0.05, 0.185, yellow, 0, -0.1, 0)); // upper arm band
    upper.add(box(0.05, 0.14, 0.04, grey, 0, -0.18, -0.09)); // armour strip
    const elbow = new THREE.Group();
    elbow.position.set(0, -UPPER_LEN, 0);
    upper.add(elbow);
    elbow.add(cylX(0.078, 0.078, 0.18, 8, dark, 0, 0, 0)); // elbow joint
    elbow.add(box(0.13, 0.11, 0.07, yellow, 0, 0.0, 0.095)); // elbow cap
    elbow.add(bev(0.13, 0.27, 0.13, 0.04, dark, 0, -0.14, 0)); // forearm sleeve
    elbow.add(bev(0.175, 0.17, 0.175, 0.055, yellow, 0, -0.115, 0)); // forearm guard
    elbow.add(box(0.185, 0.03, 0.185, dark, 0, -0.045, 0)); // guard rim (top)
    elbow.add(box(0.15, 0.035, 0.05, gun, 0, -0.16, -0.095)); // guard ridge
    elbow.add(ring(0.09, 0.08, 0.055, 8, gun, 0, -0.255, 0)); // wrist cuff
    const wrist = new THREE.Group();
    wrist.position.set(0, -FORE_LEN, 0);
    elbow.add(wrist);
    return { upper, elbow, wrist };
  };

  // shoulder pauldrons (follow the arm a little)
  const makePauldron = (sx: number) => {
    const g = new THREE.Group();
    g.position.set(sx * (SHOULDER_X + 0.02), Y(SHOULDER_Y + 0.055), 0);
    g.rotation.z = -sx * 0.22;
    const dome = dodeca(0.155, yellow, 0, 0, 0);
    dome.scale.set(1.12, 0.72, 1.12);
    g.add(dome);
    g.add(ring(0.15, 0.16, 0.045, 8, dark, 0, -0.085, 0)); // lower rim
    g.add(box(0.07, 0.035, 0.27, gun, 0, 0.1, 0)); // ridge plate
    g.add(box(0.2, 0.035, 0.05, trim, 0, 0.0, -0.14)); // front trim
    g.add(box(0.2, 0.035, 0.05, trim, 0, 0.0, 0.14)); // rear trim
    body.add(g);
    return g;
  };
  const padR = makePauldron(1);
  const padL = makePauldron(-1);

  // right arm + pistol: pivot at the shoulder pitches with aim
  const armR = new THREE.Group();
  armR.position.set(SHOULDER_X, Y(SHOULDER_Y), 0);
  body.add(armR);
  const rArm = buildArm(armR);
  const handR = rArm.wrist; // rotated each frame to stay aligned with the aim direction

  // right hand (gripping the pistol), built in an aim-aligned frame: -Z forward, +Y up
  const gunG = new THREE.Group();
  gunG.scale.setScalar(1.15);
  handR.add(gunG);
  gunG.add(bev(0.12, 0.125, 0.105, 0.04, glove, 0, -0.025, 0.045)); // back of hand
  gunG.add(box(0.1, 0.035, 0.085, gun, 0, 0.045, 0.05)); // knuckle plate
  for (let i = 0; i < 4; i++) {
    gunG.add(box(0.11 - i * 0.008, 0.032, 0.06, glove, 0, 0.0 - i * 0.034, -0.045)); // curled fingers
  }
  const thumb = bev(0.04, 0.045, 0.115, 0.014, glove, -0.058, 0.025, -0.075, 'z');
  thumb.rotation.y = -0.18;
  gunG.add(thumb);
  gunG.add(bev(0.038, 0.036, 0.1, 0.012, glove, 0.05, -0.005, -0.1, 'z')); // trigger finger
  // pistol: grip, frame, trigger guard, slide, barrel
  const grip = box(0.052, 0.14, 0.075, black, 0, -0.075, 0.0);
  grip.rotation.x = 0.2;
  gunG.add(grip);
  gunG.add(box(0.058, 0.02, 0.085, steel, 0, -0.152, 0.015)); // magazine base
  gunG.add(box(0.056, 0.05, 0.22, black, 0, 0.005, -0.1)); // frame
  gunG.add(box(0.05, 0.04, 0.1, dark, 0, -0.04, -0.17)); // tac-light body
  gunG.add(cylZ(0.015, 0.015, 0.02, 6, lampMat, 0, -0.04, -0.222)); // tac-light lens
  gunG.add(box(0.016, 0.016, 0.075, black, 0, -0.04, -0.06)); // trigger guard bottom
  gunG.add(box(0.016, 0.05, 0.016, black, 0, -0.018, -0.1)); // trigger guard front
  gunG.add(box(0.012, 0.03, 0.014, steel, 0, -0.02, -0.04)); // trigger
  const slideG = new THREE.Group();
  gunG.add(slideG);
  slideG.add(bev(0.064, 0.062, 0.26, 0.016, steel, 0, 0.055, -0.1, 'z')); // slide
  for (let i = 0; i < 3; i++) slideG.add(box(0.068, 0.05, 0.012, black, 0, 0.055, 0.0 - i * 0.025)); // serrations
  slideG.add(box(0.012, 0.03, 0.08, black, 0.034, 0.06, -0.1)); // ejection port
  slideG.add(box(0.014, 0.022, 0.02, black, 0, 0.098, -0.215)); // front sight
  slideG.add(box(0.04, 0.022, 0.02, black, 0, 0.098, 0.01)); // rear sight
  gunG.add(cylZ(0.02, 0.02, 0.075, 6, black, 0, 0.055, -0.268)); // barrel
  gunG.add(cylZ(0.027, 0.027, 0.03, 6, steel, 0, 0.055, -0.302)); // muzzle ring
  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle';
  muzzle.position.set(0, 0.055, -0.32);
  gunG.add(muzzle);
  const flashMat = unique('spark');
  flashMat.transparent = true;
  const flash = octa(0.1, flashMat);
  flash.scale.set(1, 1, 2.2);
  flash.castShadow = false;
  flash.visible = false;
  muzzle.add(flash);
  const flash2 = octa(0.1, flashMat);
  flash2.rotation.z = Math.PI / 4;
  flash2.castShadow = false;
  flash.add(flash2);

  // left arm (shoulder -> elbow -> hand)
  const armL = new THREE.Group();
  armL.position.set(-SHOULDER_X, Y(SHOULDER_Y), 0);
  body.add(armL);
  const lArm = buildArm(armL);
  const handL = lArm.wrist;
  handL.add(bev(0.125, 0.12, 0.115, 0.04, glove, 0, -0.065, 0)); // palm
  handL.add(box(0.115, 0.07, 0.055, glove, 0, -0.1, -0.075)); // curled fingers
  handL.add(box(0.11, 0.05, 0.055, glove, 0, -0.075, 0.075)); // knuckle side
  const thumbL = bev(0.045, 0.085, 0.05, 0.016, glove, 0.075, -0.045, -0.04);
  thumbL.rotation.z = -0.25;
  handL.add(thumbL);
  handL.add(box(0.1, 0.03, 0.09, gun, 0, -0.01, 0)); // back-of-hand plate
  const hand = new THREE.Object3D();
  hand.name = 'hand';
  hand.position.set(0, -0.075, 0);
  handL.add(hand);
  const heldStick = new THREE.Group();
  const sparkMat = unique('spark');
  heldStick.add(cyl(0.036, 0.036, 0.26, 8, mat('dynRed'), 0, 0.07, 0));
  heldStick.add(cyl(0.039, 0.039, 0.035, 8, mat('dynBand'), 0, 0.1, 0));
  heldStick.add(cyl(0.039, 0.039, 0.035, 8, mat('dynBand'), 0, -0.02, 0));
  heldStick.add(cyl(0.02, 0.02, 0.02, 6, dark, 0, 0.205, 0));
  const fuse = cyl(0.008, 0.008, 0.08, 4, mat('fuse'), 0.012, 0.25, 0);
  fuse.rotation.z = -0.25;
  heldStick.add(fuse);
  const spark = octa(0.026, sparkMat, 0.024, 0.292, 0);
  spark.castShadow = false;
  heldStick.add(spark);
  const spark2 = octa(0.018, sparkMat, 0, 0, 0);
  spark2.rotation.set(0.7, 0.7, 0);
  spark2.castShadow = false;
  spark.add(spark2);
  heldStick.rotation.x = -2.3; // keeps the stick pointing up while the arm is raised
  heldStick.visible = false;
  hand.add(heldStick);

  // ---------------------------------------------------------------- animation state
  let t = 0;
  let phase = 0;
  let ampSm = 0;
  let airSm = 0; // 0 grounded .. 1 airborne
  let throwSm = 0;
  let propAngle = 0;
  let leanSm = 0;
  let fireSm = 0;

  const update = (dt: number, s: HeroUpdate): void => {
    t += dt;
    const k = damp(14, dt);
    const walking = !s.airborne && s.speed > 0.5;
    if (walking) phase += dt * s.speed * 2.4;
    const ampT = walking ? clamp(0.4 + s.speed * 0.1, 0.4, 0.95) : 0;
    ampSm += (ampT - ampSm) * k;
    airSm += ((s.airborne ? 1 : 0) - airSm) * damp(10, dt);
    throwSm += ((s.aimingThrow ? 1 : 0) - throwSm) * damp(12, dt);

    // legs
    const sR = Math.sin(phase);
    const sL = Math.sin(phase + Math.PI);
    const cR = Math.cos(phase);
    const cL = -cR;
    const dangleR = 0.12 + Math.sin(t * 2.6) * 0.07;
    const dangleL = 0.4 + Math.sin(t * 2.2 + 1) * 0.07;
    const thR = (1 - airSm) * sR * 0.75 * ampSm + airSm * dangleR;
    const thL = (1 - airSm) * sL * 0.75 * ampSm + airSm * dangleL;
    const knR = -((1 - airSm) * (0.12 + Math.max(0, cR) * 1.0) * ampSm + airSm * 0.7);
    const knL = -((1 - airSm) * (0.12 + Math.max(0, cL) * 1.0) * ampSm + airSm * 0.9);
    legR.hip.rotation.x = thR;
    legL.hip.rotation.x = thL;
    legR.knee.rotation.x = knR;
    legL.knee.rotation.x = knL;

    // body bob / lean
    const bob =
      (1 - airSm) * (Math.sin(t * 2.2) * 0.012 + Math.abs(sR) * 0.04 * ampSm) + airSm * Math.sin(t * 3.1) * 0.03;
    body.position.y = H + bob - airSm * 0.04;
    const leanT = -(ampSm * 0.09 + airSm * 0.08 + clamp(s.speed, 0, 6) * airSm * 0.015);
    leanSm += (leanT - leanSm) * damp(8, dt);
    body.rotation.x = leanSm;

    // right arm: aim pitch, slightly bent elbow, recoil kicks forearm + gun back and up
    const firing = clamp(s.firing, 0, 1);
    fireSm += (firing - fireSm) * damp(40, dt);
    const aim = clamp(s.pitch, -1.2, 1.2);
    armR.rotation.x = aim + fireSm * 0.05;
    armR.position.z = fireSm * 0.035;
    rArm.upper.rotation.x = HALF_PI - 0.35 - fireSm * 0.07;
    rArm.elbow.rotation.x = 0.45 + fireSm * 0.32;
    handR.rotation.x = -(HALF_PI + 0.1); // aligns the gun frame with the aim direction (+ recoil climb)
    gunG.position.z = fireSm * 0.03;
    slideG.position.z = fireSm * 0.045;
    padR.rotation.x = aim * 0.3;
    flash.visible = firing > 0.05;
    if (flash.visible) {
      flash.scale.set(firing, firing, 2.2 * firing);
      flashMat.opacity = clamp(firing * 1.5, 0, 1);
    }

    // left arm: swing / dangle / raised holding lit dynamite
    const swing = -thL * 0.8 * (1 - airSm);
    const idleSwayArm = Math.sin(t * 2.2 + 0.5) * 0.03;
    const hangX = swing + idleSwayArm + airSm * 0.3;
    armL.rotation.x = hangX * (1 - throwSm);
    lArm.upper.rotation.x = 1.1 * throwSm;
    armL.rotation.z = (-0.07 - airSm * 0.3) * (1 - throwSm) + 0.22 * throwSm;
    lArm.elbow.rotation.x =
      (0.15 + airSm * 0.25 + Math.max(0, -swing) * 0.9) * (1 - throwSm) + 1.25 * throwSm;
    handL.rotation.x = -0.1 * throwSm;
    padL.rotation.x = (hangX * 0.35) * (1 - throwSm) + 0.3 * throwSm;
    heldStick.visible = throwSm > 0.3;
    if (heldStick.visible) {
      const fl = Math.sin(t * 61) * 0.5 + Math.sin(t * 37 + 1) * 0.3 + Math.sin(t * 97) * 0.2;
      sparkMat.emissiveIntensity = 3 + fl * 1.8;
      const sc = 1 + fl * 0.45;
      spark.scale.set(sc, sc * (1 + Math.sin(t * 83) * 0.2), sc);
      spark.rotation.y = t * 9;
      spark.position.x = 0.024 + Math.sin(t * 71) * 0.006;
      spark2.rotation.x = t * 13;
    }

    // propeller
    const rpm = clamp(s.propRpm, 0, 1);
    propAngle += dt * rpm * 40;
    prop.rotation.y = propAngle;
    const fade = clamp((rpm - 0.6) / 0.2, 0, 1);
    discMat.opacity = 0.25 * fade;
    disc.visible = fade > 0.01;
    bladeMat.opacity = 1 - 0.85 * fade;
    tipMat.opacity = 1 - 0.7 * fade;

    // thrusters
    const flick = 1 + Math.sin(t * 47) * 0.08 + Math.sin(t * 31 + 2) * 0.06;
    glowMat.emissiveIntensity = (0.2 + rpm * 3.2) * flick;
    glowMat.opacity = 0.2 + rpm * 0.7;
    for (let i = 0; i < 2; i++) {
      const f = flames[i];
      f.visible = rpm > 0.03;
      f.scale.set(0.6 + rpm * 0.5, (0.15 + rpm * 1.1) * flick, 0.6 + rpm * 0.5);
      cores[i].scale.setScalar(0.8 + rpm * 0.3);
    }
  };

  return { root, muzzle, hand, update };
}
