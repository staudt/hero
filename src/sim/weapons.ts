import { Vector3 } from 'three';
import { v } from '../core/events';
import type { InputFrame } from '../core/input';
import { T } from '../core/tuning';
import { MAT } from '../terrain/field';
import { raycast } from '../terrain/query';
import { aimDir, cameraRig, rightDir, type Rig } from './camera-rig';
import type { World } from './world';

export interface Dynamite {
  id: number;
  pos: Vector3;
  vel: Vector3;
  fuse: number;
  spin: number;
  resting: boolean;
}

const rig: Rig = { cam: new Vector3(), dir: new Vector3(), pivot: new Vector3() };

/** World position of the gun muzzle (approximate; render uses the model's). */
export function muzzlePos(world: World, out = new Vector3()): Vector3 {
  const p = world.player;
  const fwd = aimDir(p.yaw, p.pitch, new Vector3());
  const right = rightDir(p.yaw, new Vector3());
  return out.copy(p.pos).addScaledVector(right, 0.42).addScaledVector(fwd, 0.75).add(new Vector3(0, 0.25, 0));
}

export function handPos(world: World, out = new Vector3()): Vector3 {
  const p = world.player;
  const fwd = aimDir(p.yaw, 0, new Vector3());
  const right = rightDir(p.yaw, new Vector3());
  return out.copy(p.pos).addScaledVector(right, -0.35).addScaledVector(fwd, 0.35).add(new Vector3(0, 0.55, 0));
}

export function throwVelocity(world: World, out = new Vector3()): Vector3 {
  const p = world.player;
  aimDir(p.yaw, p.pitch, out).multiplyScalar(T.dynamiteThrowSpeed);
  out.y += T.dynamiteThrowUp;
  out.addScaledVector(p.vel, 0.5);
  return out;
}

export function updateWeapons(world: World, input: InputFrame, dt: number) {
  const p = world.player;
  p.fireCd = Math.max(0, p.fireCd - dt);

  if (!p.alive) {
    p.aimingThrow = false;
    p.throwHeldPrev = false;
    return;
  }

  // Reload
  if (p.reloadT > 0) {
    p.reloadT -= dt;
    if (p.reloadT <= 0) {
      const need = T.gunMag - p.ammo;
      const take = Math.min(need, p.reserve);
      p.ammo += take;
      p.reserve -= take;
      p.reloadT = 0;
    }
  } else if ((input.reload && p.ammo < T.gunMag) || p.ammo === 0) {
    if (p.reserve > 0) {
      p.reloadT = T.gunReload;
      world.emit({ type: 'reload' });
    }
  }

  // Fire (hold for semi-auto at fixed interval)
  if (input.fire && p.fireCd <= 0 && p.reloadT <= 0 && p.ammo > 0) {
    p.fireCd = T.gunFireInterval;
    p.ammo--;
    p.firingFx = 1;
    fireHitscan(world);
  }

  // Dynamite: hold to aim, release to throw
  p.aimingThrow = input.throwHeld && p.dynamite > 0;
  if (p.throwHeldPrev && !input.throwHeld && p.dynamite > 0) {
    p.dynamite--;
    const d: Dynamite = {
      id: world.nextId++,
      pos: handPos(world),
      vel: throwVelocity(world),
      fuse: T.dynamiteFuse,
      spin: 0,
      resting: false,
    };
    world.dynamites.push(d);
    world.emit({ type: 'throw', id: d.id });
  }
  p.throwHeldPrev = input.throwHeld;
}

function fireHitscan(world: World) {
  const p = world.player;
  cameraRig(world.field, p.pos, p.yaw, p.pitch, rig);
  // Start the ray at the player's depth so we never hit things behind the hero
  const start = rig.cam.clone();
  const t0 = Math.max(0, rig.pivot.clone().sub(rig.cam).dot(rig.dir));
  start.addScaledVector(rig.dir, t0);

  const range = T.gunRange;
  const tHit = raycast(world.field, start, rig.dir, range);
  let best = tHit ? tHit.dist : range;
  let target: (typeof world.enemies)[number] | null = null;
  for (const e of world.enemies) {
    if (!e.alive) continue;
    const t = raySphere(start, rig.dir, e.pos, e.radius + 0.15);
    if (t !== null && t < best) {
      best = t;
      target = e;
    }
  }
  const aimPoint = start.clone().addScaledVector(rig.dir, best);
  const from = muzzlePos(world);

  // Muzzle -> aim point may be blocked by terrain right next to the hero
  const seg = aimPoint.clone().sub(from);
  const segLen = seg.length();
  seg.normalize();
  const block = raycast(world.field, from, seg, Math.max(0, segLen - 0.2));
  if (block) {
    hitTerrain(world, from, block.point, block.normal, block.material);
    return;
  }
  if (target) {
    target.hurt(T.gunDamage, from, world.enemyCtx);
    p.hitMarker = 0.15;
    world.emit({ type: 'shot', from: v(from), to: v(aimPoint), hit: 'enemy' });
    world.emit({ type: 'impact', pos: v(aimPoint), normal: v(seg.clone().multiplyScalar(-1)), kind: 'flesh' });
  } else if (tHit) {
    hitTerrain(world, from, tHit.point, tHit.normal, tHit.material);
  } else {
    world.emit({ type: 'shot', from: v(from), to: v(aimPoint), hit: 'none' });
  }
}

function hitTerrain(world: World, from: Vector3, point: Vector3, normal: Vector3, material: number) {
  world.emit({ type: 'shot', from: v(from), to: v(point), hit: 'terrain' });
  world.emit({ type: 'impact', pos: v(point), normal: v(normal), kind: 'terrain' });
  if (material === MAT.DIRT) {
    world.carve(point.clone().addScaledVector(normal, -0.35), T.gunChipRadius, [MAT.DIRT]);
  }
}

export function raySphere(o: Vector3, d: Vector3, c: Vector3, r: number): number | null {
  const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const cc = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - cc;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  return t >= 0 ? t : cc < 0 ? 0 : null;
}

const n = new Vector3();
const DYN_R = 0.18;

export function updateDynamites(world: World, dt: number) {
  const field = world.field;
  for (const d of world.dynamites) {
    d.fuse -= dt;
    if (!d.resting) {
      d.vel.y -= T.gravity * dt;
      d.pos.addScaledVector(d.vel, dt);
      d.spin += dt * d.vel.length() * 2;
      const s = field.sample(d.pos.x, d.pos.y, d.pos.z);
      if (s > -DYN_R) {
        field.gradient(d.pos.x, d.pos.y, d.pos.z, n).multiplyScalar(-1);
        if (n.lengthSq() < 1e-8) n.set(0, 1, 0);
        n.normalize();
        d.pos.addScaledVector(n, s + DYN_R);
        const vn = d.vel.dot(n);
        if (vn < 0) {
          d.vel.addScaledVector(n, -(1 + T.dynamiteRestitution) * vn);
          // friction on the tangential part
          const vn2 = d.vel.dot(n);
          const tang = d.vel.clone().addScaledVector(n, -vn2).multiplyScalar(0.6);
          d.vel.copy(tang).addScaledVector(n, vn2);
        }
        if (d.vel.lengthSq() < 0.5 && n.y > 0.5) {
          d.resting = true;
          d.vel.set(0, 0, 0);
        }
      }
    } else if (field.sample(d.pos.x, d.pos.y - DYN_R - 0.1, d.pos.z) < 0) {
      d.resting = false; // floor was blasted away
    }
  }
  const boom = world.dynamites.filter((d) => d.fuse <= 0);
  if (boom.length) {
    world.dynamites = world.dynamites.filter((d) => d.fuse > 0);
    for (const d of boom) world.detonate(d.pos, T.dynamiteRadius);
  }
}
