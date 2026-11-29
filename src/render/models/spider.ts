import * as THREE from 'three';
import { mat } from './materials';
import { cone, ico, octa, limbX, clamp, damp, smooth } from './util';

export interface SpiderUpdate {
  /** 'idle' | 'chase' | 'windup' | 'leap' | 'bite' | 'stagger' | 'burrow' | 'dead' */
  state: string;
  /** Seconds since the state began. */
  stateT: number;
  /** Horizontal speed m/s (scales walk cycle). */
  speed: number;
}

export interface SpiderModel {
  root: THREE.Group;
  update(dt: number, s: SpiderUpdate): void;
}

interface Leg {
  yaw: THREE.Group;
  lift: THREE.Group;
  knee: THREE.Group;
  baseYaw: number;
  phaseOff: number;
}

const UPPER = 0.55;
const LOWER = 1.1;
const BASE_LIFT = 1.0;
const BASE_KNEE = -2.2;

/**
 * Cave spider. Origin at body centre, front (head) toward -Z.
 * Feet rest ~0.57m below the origin when standing.
 */
export function createSpider(): SpiderModel {
  const root = new THREE.Group();
  root.name = 'spider';
  const rig = new THREE.Group(); // animated (scale / flip) so root stays free for the caller
  root.add(rig);
  const body = new THREE.Group();
  rig.add(body);

  const carapace = mat('carapace');
  const abdomen = ico(0.46, 1, carapace, 0, 0.02, 0.17);
  abdomen.scale.set(0.95, 0.85, 1.2);
  body.add(abdomen);
  const head = ico(0.26, 0, carapace, 0, -0.02, -0.46);
  head.scale.set(1, 0.85, 1);
  body.add(head);
  // armor ridge along the back
  const ridge = ico(0.2, 0, mat('bone'), 0, 0.23, -0.08);
  ridge.scale.set(1.1, 0.5, 1.4);
  body.add(ridge);

  // crystals on the back
  const crystalSpec: Array<[number, number, number, number, number, number]> = [
    // x, y, z, height, tiltX, tiltZ
    [0, 0.45, 0.05, 0.5, 0.25, 0],
    [0.17, 0.4, 0.3, 0.38, 0.45, -0.3],
    [-0.17, 0.4, 0.32, 0.4, 0.45, 0.3],
    [0.08, 0.3, 0.55, 0.3, 0.8, -0.15],
    [-0.1, 0.31, -0.18, 0.26, -0.2, 0.2],
  ];
  for (const [x, y, z, h, tx, tz] of crystalSpec) {
    const c = cone(h * 0.2, h, 5, mat('crystalPurple'), 0, h / 2 - 0.05, 0);
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.set(tx, 0, tz);
    g.add(c);
    body.add(g);
  }

  // eyes (4)
  const eyeMat = mat('eye');
  const eyeSpec: Array<[number, number, number, number]> = [
    [-0.09, 0.07, -0.69, 0.055],
    [0.09, 0.07, -0.69, 0.055],
    [-0.16, 0.0, -0.64, 0.04],
    [0.16, 0.0, -0.64, 0.04],
  ];
  for (const [x, y, z, r] of eyeSpec) body.add(octa(r, eyeMat, x, y, z));

  // fangs
  const fangs: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const g = new THREE.Group();
    g.position.set(sx * 0.1, -0.12, -0.68);
    const f = cone(0.045, 0.24, 4, mat('bone'), 0, -0.1, 0);
    g.add(f);
    body.add(g);
    fangs.push(g);
  }

  // legs: 4 per side. Right side built directly; left side = mirrored group (scale.x = -1)
  const legs: Leg[] = [];
  const baseYaws = [0.95, 0.4, -0.25, -0.8];
  const zs = [-0.32, -0.12, 0.08, 0.3];
  for (const side of [1, -1]) {
    const sideG = new THREE.Group();
    sideG.scale.x = side;
    body.add(sideG);
    for (let i = 0; i < 4; i++) {
      const yaw = new THREE.Group();
      yaw.position.set(0.22, 0.02, zs[i]);
      const lift = new THREE.Group();
      lift.rotation.z = BASE_LIFT;
      const knee = new THREE.Group();
      knee.position.x = UPPER;
      knee.rotation.z = BASE_KNEE;
      lift.add(limbX(0.07, 0.05, UPPER, 5, carapace));
      knee.add(limbX(0.05, 0.02, LOWER, 5, mat('bone')));
      lift.add(knee);
      yaw.add(lift);
      sideG.add(yaw);
      legs.push({
        yaw,
        lift,
        knee,
        baseYaw: baseYaws[i],
        // alternating tetrapod gait
        phaseOff: ((i + (side > 0 ? 0 : 1)) % 2) * Math.PI,
      });
    }
  }

  // ------------------------------------------------------------ animation
  let t = 0;
  let walkPhase = 0;
  let amp = 0;
  // smoothed pose parameters
  let crouch = 0;
  let lunge = 0;
  let ext = 0; // legs extended forward (leap)
  let curl = 0; // legs curled (dead)
  let flip = 0;
  let pitch = 0;
  let shake = 0;

  const update = (dt: number, s: SpiderUpdate): void => {
    t += dt;
    const st = s.state;
    const k = damp(12, dt);

    let ampT = 0;
    let crouchT = 0;
    let lungeT = 0;
    let extT = 0;
    let curlT = 0;
    let flipT = 0;
    let pitchT = 0;
    let shakeT = 0;
    let freq = s.speed;

    switch (st) {
      case 'chase':
        ampT = 1;
        if (freq < 1.5) freq = 3;
        break;
      case 'windup':
        crouchT = 0.2;
        shakeT = 1;
        ampT = 0;
        break;
      case 'leap':
        extT = 1;
        pitchT = 0.35;
        break;
      case 'bite':
        lungeT = 0.15;
        crouchT = 0.04;
        break;
      case 'stagger':
        // Shoved by a shockwave: legs splay out, body rears back and shudders.
        extT = 0.8;
        pitchT = -0.3;
        shakeT = 0.7;
        break;
      case 'burrow':
        ampT = 0.6;
        freq = 2;
        shakeT = 0.5;
        break;
      case 'dead':
        curlT = 1;
        flipT = 1;
        break;
      default:
        ampT = clamp(s.speed / 3, 0, 0.8);
        break;
    }

    amp += (ampT - amp) * k;
    crouch += (crouchT - crouch) * k;
    lunge += (lungeT - lunge) * k;
    ext += (extT - ext) * damp(16, dt);
    curl += (curlT - curl) * damp(10, dt);
    flip += (flipT - flip) * damp(8, dt);
    pitch += (pitchT - pitch) * k;
    shake += (shakeT - shake) * k;
    walkPhase += dt * freq * 4.2;

    // legs
    for (let i = 0; i < 8; i++) {
      const L = legs[i];
      const ph = walkPhase + L.phaseOff;
      const sw = Math.sin(ph);
      const swingYaw = sw * 0.38 * amp;
      const liftUp = Math.max(0, Math.cos(ph)) * 0.55 * amp;
      const idleTwitch = Math.sin(t * 1.7 + i * 1.3) * 0.03;
      const shiver = Math.sin(t * 55 + i * 2.1) * 0.06 * shake;
      const front = i % 4 === 0 || i % 4 === 1 ? 1 : 0;
      L.yaw.rotation.y =
        L.baseYaw + swingYaw + idleTwitch + shiver + ext * (0.35 + 0.2 * front) - curl * 0.4;
      L.lift.rotation.z =
        BASE_LIFT + liftUp + crouch * 1.4 + ext * (0.1 - 0.15 * front) + curl * 0.9 + shiver * 0.5;
      L.knee.rotation.z =
        BASE_KNEE - liftUp * 0.6 + crouch * 0.9 + ext * (1.0 + 0.4 * front) - curl * 1.2;
    }

    // fangs: open/close fast while biting
    const bitePulse = st === 'bite' ? 0.5 + 0.5 * Math.sin(s.stateT * 28) : st === 'leap' ? 0.8 : 0;
    for (let i = 0; i < 2; i++) {
      const sx = i === 0 ? -1 : 1;
      fangs[i].rotation.z = sx * (0.1 + bitePulse * 0.6);
      fangs[i].rotation.x = -bitePulse * 0.25;
    }

    // body pose
    const bobIdle = Math.sin(t * 2 + 0.5) * 0.015 + Math.abs(Math.sin(walkPhase)) * 0.03 * amp;
    body.position.set(
      Math.sin(t * 61) * 0.025 * shake,
      bobIdle - crouch * 0.8,
      -lunge * 1 + Math.cos(t * 47) * 0.02 * shake
    );
    body.rotation.x = pitch + Math.sin(t * 1.3) * 0.01;
    abdomen.scale.y = 0.85 + Math.sin(t * 2.4) * 0.015;

    // rig: emerge scale / flip when dead
    let sc = 1;
    let sink = 0;
    if (st === 'burrow') {
      const u = smooth(s.stateT / 0.8);
      sc = 0.3 + 0.7 * u;
      sink = (1 - u) * 0.35;
    }
    rig.scale.setScalar(sc);
    rig.position.y = -sink - flip * 0.1;
    rig.rotation.z = flip * Math.PI;
  };

  return { root, update };
}
