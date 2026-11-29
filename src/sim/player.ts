import { Vector3 } from 'three';
import type { InputFrame } from '../core/input';
import { T } from '../core/tuning';
import { collideSphere, type Contact } from '../terrain/query';
import type { WeaponId } from './weapon-defs';
import type { World } from './world';

export class Player {
  pos = new Vector3();
  vel = new Vector3();
  yaw = 0;
  pitch = 0;
  maxHp: number = T.playerMaxHp;
  hp: number = T.playerMaxHp;
  lives: number = T.playerLives;
  invuln = 0;
  alive = true;
  deadT = 0;
  checkpoint = new Vector3();

  /** Propeller spin 0..1. Lift only happens at 1 while held. */
  rpm = 0;
  propHeld = false;
  grounded = false;
  groundT = 0; // seconds continuously grounded
  airT = 0;

  // Weapons
  weapon: WeaponId = 'pistol';
  fireCd = 0;
  dynamite: number = T.dynamiteStart;
  throwHeldPrev = false;
  aimingThrow = false;
  firingFx = 0;
  hitMarker = 0;
  hurtFlash = 0;

  readonly radius = T.playerRadius;

  spawnAt(p: Vector3) {
    this.pos.copy(p);
    this.vel.set(0, 0, 0);
    this.checkpoint.copy(p);
  }
}

const lower = new Vector3();
const upper = new Vector3();
const moved = new Vector3();
const contactL: Contact = { hit: false, normal: new Vector3() };
const contactU: Contact = { hit: false, normal: new Vector3() };
const wish = new Vector3();

export function updatePlayer(world: World, input: InputFrame, dt: number) {
  const p = world.player;
  p.yaw = input.yaw;
  p.pitch = input.pitch;
  p.invuln = Math.max(0, p.invuln - dt);
  p.firingFx = Math.max(0, p.firingFx - dt * 6);
  p.hitMarker = Math.max(0, p.hitMarker - dt);
  p.hurtFlash = Math.max(0, p.hurtFlash - dt * 2.5);

  if (!p.alive) {
    p.deadT += dt;
    p.rpm = Math.max(0, p.rpm - dt / T.propSpinDown);
    if (p.deadT > 2 && p.lives > 0) world.respawnPlayer();
    return;
  }

  // --- Propeller ---
  const mods = world.mods;
  p.propHeld = input.prop;
  if (input.prop) p.rpm = Math.min(1, p.rpm + dt / mods.spinUp);
  else p.rpm = Math.max(0, p.rpm - dt / T.propSpinDown);

  let thrust = 0;
  if (input.prop) {
    if (p.rpm >= 1) thrust = mods.thrust;
  } else if (p.rpm > 0 && !p.grounded) {
    // Winding-down prop still bites the air: slow, controllable descent.
    thrust = T.gravity * T.propCoastThrust * p.rpm;
  }

  // --- Horizontal movement relative to view yaw ---
  const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
  const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
  wish.set(fx * input.moveY + rx * input.moveX, 0, fz * input.moveY + rz * input.moveX);
  if (wish.lengthSq() > 1) wish.normalize();
  const speed = (p.grounded ? T.groundSpeed : T.airSpeed) * mods.moveMul;
  const accel = p.grounded ? T.groundAccel : T.airAccel;
  const tx = wish.x * speed, tz = wish.z * speed;
  p.vel.x = approach(p.vel.x, tx, accel * dt);
  p.vel.z = approach(p.vel.z, tz, accel * dt);

  // --- Vertical ---
  p.vel.y += (thrust - T.gravity) * dt;
  if (p.vel.y > T.maxRise) p.vel.y = Math.max(T.maxRise, p.vel.y - 40 * dt);
  if (p.vel.y < -T.maxFall) p.vel.y = -T.maxFall;

  // --- Integrate with collision (2 substeps, capsule ~ two spheres) ---
  const field = world.field;
  let groundedNow = false;
  const sub = 2;
  for (let s = 0; s < sub; s++) {
    p.pos.addScaledVector(p.vel, dt / sub);
    for (let it = 0; it < 2; it++) {
      lower.copy(p.pos).y -= T.playerHalfHeight;
      upper.copy(p.pos).y += T.playerHalfHeight;
      moved.copy(lower);
      collideSphere(field, lower, p.radius, contactL);
      if (contactL.hit) {
        p.pos.add(lower.sub(moved));
        clipVelocity(p.vel, contactL.normal);
        if (contactL.normal.y > 0.55) groundedNow = true;
      }
      upper.copy(p.pos).y += T.playerHalfHeight;
      moved.copy(upper);
      collideSphere(field, upper, p.radius, contactU);
      if (contactU.hit) {
        p.pos.add(upper.sub(moved));
        clipVelocity(p.vel, contactU.normal);
      }
      if (!contactL.hit && !contactU.hit) break;
    }
  }
  // Ground probe: stick to floor when walking down slopes
  if (!groundedNow && p.vel.y <= 0.5 && !(input.prop && p.rpm >= 1)) {
    const below = field.sample(p.pos.x, p.pos.y - T.playerHalfHeight - p.radius - 0.08, p.pos.z);
    if (below > 0) groundedNow = true;
  }
  p.grounded = groundedNow;
  if (p.grounded) {
    p.groundT += dt;
    p.airT = 0;
  } else {
    p.groundT = 0;
    p.airT += dt;
  }

  // Fell out of the world (shouldn't happen; shell is bedrock)
  if (p.pos.y < -4 || field.sample(p.pos.x, p.pos.y, p.pos.z) > 1.5) world.killPlayer();
}

function clipVelocity(v: Vector3, n: Vector3) {
  const d = v.dot(n);
  if (d < 0) v.addScaledVector(n, -d);
}

function approach(v: number, target: number, maxDelta: number) {
  if (v < target) return Math.min(target, v + maxDelta);
  return Math.max(target, v - maxDelta);
}
