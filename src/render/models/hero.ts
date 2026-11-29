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

const H = 0.92; // hip height
const PROP_Z = 0.28;

/** Chunky armored miner, ~1.8m tall (2.2m with propeller mast). Origin at feet, faces -Z. */
export function createHero(): HeroModel {
  const root = new THREE.Group();
  root.name = 'hero';

  const yellow = mat('yellow');
  const gun = mat('gunmetal');
  const dark = mat('dark');
  const boot = mat('boot');

  // ---------------------------------------------------------------- legs
  const makeLeg = (side: number) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.14, H, 0);
    hip.add(box(0.17, 0.44, 0.2, gun, 0, -0.22, 0));
    hip.add(box(0.19, 0.08, 0.22, yellow, 0, -0.04, 0));
    const knee = new THREE.Group();
    knee.position.set(0, -0.44, 0);
    knee.add(box(0.15, 0.4, 0.17, gun, 0, -0.2, 0));
    knee.add(box(0.18, 0.11, 0.07, yellow, 0, 0.0, -0.1));
    knee.add(box(0.19, 0.12, 0.29, boot, 0, -0.4, -0.04));
    knee.add(box(0.19, 0.04, 0.1, yellow, 0, -0.35, -0.12));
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
  const Y = (y: number) => y - H;

  body.add(box(0.4, 0.16, 0.27, gun, 0, Y(0.97), 0)); // pelvis
  body.add(box(0.53, 0.07, 0.35, dark, 0, Y(1.02), 0)); // belt
  body.add(box(0.07, 0.09, 0.03, yellow, 0, Y(1.02), -0.18)); // buckle
  body.add(box(0.5, 0.5, 0.32, gun, 0, Y(1.22), 0)); // torso
  body.add(box(0.42, 0.26, 0.07, yellow, 0, Y(1.29), -0.18)); // chest plate
  body.add(box(0.08, 0.2, 0.08, dark, -0.12, Y(1.29), -0.225)); // chest detail
  body.add(box(0.08, 0.2, 0.08, dark, 0.12, Y(1.29), -0.225));
  body.add(cyl(0.16, 0.19, 0.08, 6, gun, 0, Y(1.46), 0)); // collar

  // dynamite on belt
  for (let i = 0; i < 3; i++) {
    const s = cyl(0.026, 0.026, 0.21, 6, mat('dynRed'), -0.2 + i * 0.065, Y(0.92), -0.2);
    body.add(s);
    body.add(cyl(0.028, 0.028, 0.035, 6, mat('dynBand'), -0.2 + i * 0.065, Y(0.92), -0.2));
  }
  body.add(box(0.22, 0.03, 0.04, dark, -0.135, Y(0.99), -0.2));

  // head: helmet + visor + lamp
  const helmet = ico(0.21, 1, yellow, 0, Y(1.6), 0);
  helmet.scale.set(1, 0.95, 1.05);
  body.add(helmet);
  body.add(box(0.29, 0.1, 0.08, mat('visor'), 0, Y(1.6), -0.175));
  body.add(box(0.05, 0.04, 0.36, gun, 0, Y(1.8), 0)); // crest
  body.add(box(0.1, 0.07, 0.07, gun, 0, Y(1.72), -0.175));
  const lamp = cyl(0.035, 0.035, 0.04, 6, mat('lampGlow'), 0, Y(1.72), -0.225);
  lamp.rotation.x = Math.PI / 2;
  body.add(lamp);

  // backpack
  body.add(box(0.44, 0.55, 0.24, gun, 0, Y(1.22), 0.28));
  body.add(box(0.47, 0.06, 0.27, yellow, 0, Y(1.51), 0.28));
  body.add(box(0.47, 0.06, 0.27, yellow, 0, Y(0.95), 0.28));
  for (let i = 0; i < 3; i++) {
    body.add(box(0.34, 0.05, 0.02, mat('packGlow'), 0, Y(1.1 + i * 0.12), 0.405));
  }
  body.add(box(0.02, 0.38, 0.12, mat('packGlow'), 0.225, Y(1.22), 0.28));
  body.add(box(0.02, 0.38, 0.12, mat('packGlow'), -0.225, Y(1.22), 0.28));

  // mast + propeller
  body.add(cyl(0.025, 0.03, 0.62, 5, gun, 0, Y(1.83), PROP_Z));
  body.add(cyl(0.05, 0.06, 0.06, 6, yellow, 0, Y(2.14), PROP_Z));
  const prop = new THREE.Group();
  prop.position.set(0, Y(2.19), PROP_Z);
  const bladeMat = unique('propBlade');
  const b1 = box(0.64, 0.016, 0.11, bladeMat, 0.34, 0, 0);
  b1.rotation.x = 0.12;
  const b2 = box(0.64, 0.016, 0.11, bladeMat, -0.34, 0, 0);
  b2.rotation.x = -0.12;
  prop.add(b1, b2);
  prop.add(cyl(0.035, 0.035, 0.05, 6, yellow, 0, 0.01, 0));
  body.add(prop);
  const discMat = unique('propDisc');
  const discGeo = new THREE.CircleGeometry(0.66, 20);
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
  for (const sx of [-1, 1]) {
    body.add(cyl(0.05, 0.085, 0.13, 6, mat('nozzle'), sx * 0.13, Y(0.88), PROP_Z));
    const f = mesh(glowGeo, glowMat, sx * 0.13, Y(0.815), PROP_Z);
    f.castShadow = false;
    flames.push(f);
    body.add(f);
  }

  // shoulder pads
  for (const sx of [-1, 1]) {
    const pad = dodeca(0.13, yellow, sx * 0.34, Y(1.43), 0);
    pad.scale.set(1, 0.7, 1);
    body.add(pad);
  }

  // right arm + pistol (pivot at shoulder, pitches with aim)
  const armR = new THREE.Group();
  armR.position.set(0.33, Y(1.38), 0);
  const upperR = cyl(0.065, 0.06, 0.36, 6, gun, 0, 0, -0.18);
  upperR.rotation.x = Math.PI / 2;
  armR.add(upperR);
  armR.add(octa(0.07, dark, 0, 0, -0.38));
  const gunG = new THREE.Group();
  gunG.position.set(0, 0, -0.38);
  gunG.add(box(0.06, 0.09, 0.22, gun, 0, 0.0, -0.08));
  gunG.add(box(0.05, 0.12, 0.06, dark, 0, -0.09, -0.01));
  gunG.add(box(0.04, 0.03, 0.12, yellow, 0, 0.06, -0.1));
  const barrel = cyl(0.022, 0.022, 0.12, 6, dark, 0, 0.01, -0.25);
  barrel.rotation.x = Math.PI / 2;
  gunG.add(barrel);
  armR.add(gunG);
  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle';
  muzzle.position.set(0, 0.01, -0.38 - 0.33);
  armR.add(muzzle);
  const flashMat = unique('spark');
  flashMat.transparent = true;
  const flash = octa(0.1, flashMat);
  flash.scale.set(1, 1, 2.2);
  flash.castShadow = false;
  flash.visible = false;
  muzzle.add(flash);
  body.add(armR);

  // left arm (shoulder -> elbow -> hand)
  const armL = new THREE.Group();
  armL.position.set(-0.33, Y(1.38), 0);
  armL.add(cyl(0.065, 0.06, 0.3, 6, gun, 0, -0.15, 0));
  const elbow = new THREE.Group();
  elbow.position.set(0, -0.3, 0);
  elbow.add(cyl(0.06, 0.055, 0.28, 6, yellow, 0, -0.14, 0));
  elbow.add(octa(0.07, dark, 0, -0.31, 0));
  armL.add(elbow);
  const hand = new THREE.Object3D();
  hand.name = 'hand';
  hand.position.set(0, -0.33, 0);
  elbow.add(hand);
  const heldStick = new THREE.Group();
  heldStick.add(cyl(0.032, 0.032, 0.24, 6, mat('dynRed'), 0, 0.02, 0));
  heldStick.add(cyl(0.034, 0.034, 0.04, 6, mat('dynBand'), 0, 0.02, 0));
  heldStick.add(cyl(0.008, 0.008, 0.07, 4, mat('fuse'), 0, 0.17, 0));
  heldStick.add(octa(0.02, mat('spark'), 0, 0.21, 0));
  heldStick.visible = false;
  hand.add(heldStick);
  body.add(armL);

  // ---------------------------------------------------------------- animation state
  let t = 0;
  let phase = 0;
  let ampSm = 0;
  let airSm = 0; // 0 grounded .. 1 airborne
  let throwSm = 0;
  let propAngle = 0;
  let leanSm = 0;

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

    // right arm: aim pitch + recoil
    const firing = clamp(s.firing, 0, 1);
    armR.rotation.x = clamp(s.pitch, -1.2, 1.2) + firing * 0.14;
    gunG.position.z = -0.38 + firing * 0.07;
    flash.visible = firing > 0.05;
    if (flash.visible) {
      flash.scale.set(firing, firing, 2.2 * firing);
      flashMat.opacity = clamp(firing * 1.5, 0, 1);
    }

    // left arm: swing / dangle / raised holding dynamite
    const swing = -thL * 0.8 * (1 - airSm);
    const idleSwayArm = Math.sin(t * 2.2 + 0.5) * 0.03;
    armL.rotation.x = (swing + idleSwayArm + airSm * 0.3) * (1 - throwSm) + 1.9 * throwSm;
    armL.rotation.z = (-0.06 - airSm * 0.3) * (1 - throwSm);
    elbow.rotation.x = (0.15 + airSm * 0.25) * (1 - throwSm) + 0.9 * throwSm;
    heldStick.visible = throwSm > 0.3;

    // propeller
    const rpm = clamp(s.propRpm, 0, 1);
    propAngle += dt * rpm * 40;
    prop.rotation.y = propAngle;
    const fade = clamp((rpm - 0.6) / 0.2, 0, 1);
    discMat.opacity = 0.25 * fade;
    disc.visible = fade > 0.01;
    bladeMat.opacity = 1 - 0.85 * fade;

    // thrusters
    const flick = 1 + Math.sin(t * 47) * 0.08 + Math.sin(t * 31 + 2) * 0.06;
    glowMat.emissiveIntensity = (0.2 + rpm * 3.2) * flick;
    glowMat.opacity = 0.2 + rpm * 0.7;
    for (let i = 0; i < 2; i++) {
      const f = flames[i];
      f.visible = rpm > 0.03;
      f.scale.set(0.6 + rpm * 0.5, (0.15 + rpm * 1.1) * flick, 0.6 + rpm * 0.5);
    }
  };

  return { root, muzzle, hand, update };
}
