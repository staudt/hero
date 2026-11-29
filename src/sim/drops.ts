import { Vector3 } from 'three';
import { v, type PickupKind } from '../core/events';
import { T } from '../core/tuning';
import type { EnemyKind } from '../terrain/generator';
import type { World } from './world';

/** Loot on the ground: pops out of fallen creatures, bounces, then flies to the hero when close. */
export interface Drop {
  id: number;
  kind: PickupKind;
  pos: Vector3;
  vel: Vector3;
  amount: number;
  age: number;
  resting: boolean;
}

export const DROP = {
  life: 40, // seconds before it despawns
  magnetDelay: 0.35, // let it pop out before it homes in
  magnetRadius: 4.5,
  magnetAccel: 60,
  magnetMaxSpeed: 18,
  collectRadius: 1.0,
  radius: 0.15,
  healAmount: 10,
  // drop tables
  crystals: { spider: [2, 3], bat: [1, 2] } as Record<EnemyKind, [number, number]>,
  healthChance: { spider: 0.3, bat: 0.2 } as Record<EnemyKind, number>,
  dynamiteChance: { spider: 0.08, bat: 0.05 } as Record<EnemyKind, number>,
  maxDynamite: 9,
};

const n = new Vector3();
const to = new Vector3();

function spawnDrop(world: World, kind: PickupKind, at: Vector3, amount: number) {
  const rng = world.rng;
  const ang = rng.range(0, Math.PI * 2);
  const sp = rng.range(1.5, 3.5);
  const d: Drop = {
    id: world.nextId++,
    kind,
    pos: at.clone().add(new Vector3(0, 0.3, 0)),
    vel: new Vector3(Math.cos(ang) * sp, rng.range(4, 6.5), Math.sin(ang) * sp),
    amount,
    age: 0,
    resting: false,
  };
  world.drops.push(d);
  world.emit({ type: 'drop', id: d.id, kind, pos: v(d.pos) });
}

/** Roll loot for a fallen creature (deterministic via the world rng). */
export function rollDrops(world: World, kind: EnemyKind, at: { x: number; y: number; z: number }) {
  const rng = world.rng;
  const pos = new Vector3(at.x, at.y, at.z);
  const [lo, hi] = DROP.crystals[kind] ?? [1, 1];
  const shards = rng.int(lo, hi);
  for (let i = 0; i < shards; i++) spawnDrop(world, 'crystal', pos, 1);
  if (rng.chance(DROP.healthChance[kind] ?? 0)) spawnDrop(world, 'health', pos, DROP.healAmount);
  if (rng.chance(DROP.dynamiteChance[kind] ?? 0)) spawnDrop(world, 'dynamite', pos, 1);
}

function wants(world: World, d: Drop): boolean {
  const p = world.player;
  if (d.kind === 'health') return p.hp < p.maxHp;
  if (d.kind === 'dynamite') return p.dynamite < DROP.maxDynamite;
  return true;
}

export function updateDrops(world: World, dt: number) {
  const field = world.field;
  const p = world.player;
  const center = p.pos;
  const keep: Drop[] = [];
  for (const d of world.drops) {
    d.age += dt;
    if (d.age > DROP.life) continue;

    const dist = d.pos.distanceTo(center);
    const homing = p.alive && d.age > DROP.magnetDelay && dist < DROP.magnetRadius && wants(world, d);
    if (homing) {
      to.subVectors(center, d.pos).normalize();
      d.vel.addScaledVector(to, DROP.magnetAccel * dt);
      if (d.vel.length() > DROP.magnetMaxSpeed) d.vel.setLength(DROP.magnetMaxSpeed);
      d.pos.addScaledVector(d.vel, dt); // fly through terrain edges, it's magic
      d.resting = false;
    } else if (!d.resting) {
      d.vel.y -= T.gravity * dt;
      d.vel.multiplyScalar(Math.exp(-0.6 * dt));
      d.pos.addScaledVector(d.vel, dt);
      const s = field.sample(d.pos.x, d.pos.y, d.pos.z);
      if (s > -DROP.radius) {
        field.gradient(d.pos.x, d.pos.y, d.pos.z, n).multiplyScalar(-1);
        if (n.lengthSq() < 1e-8) n.set(0, 1, 0);
        n.normalize();
        d.pos.addScaledVector(n, s + DROP.radius);
        const vn = d.vel.dot(n);
        if (vn < 0) d.vel.addScaledVector(n, -1.4 * vn).multiplyScalar(0.6);
        if (d.vel.lengthSq() < 0.6 && n.y > 0.4) {
          d.resting = true;
          d.vel.set(0, 0, 0);
        }
      }
    } else if (field.sample(d.pos.x, d.pos.y - DROP.radius - 0.1, d.pos.z) < 0) {
      d.resting = false; // floor blasted away
    }

    if (p.alive && d.age > DROP.magnetDelay && d.pos.distanceTo(center) < DROP.collectRadius && wants(world, d)) {
      collect(world, d);
      continue;
    }
    keep.push(d);
  }
  world.drops = keep;
}

function collect(world: World, d: Drop) {
  const p = world.player;
  if (d.kind === 'crystal') p.crystals += d.amount;
  else if (d.kind === 'health') p.hp = Math.min(p.maxHp, p.hp + d.amount);
  else if (d.kind === 'dynamite') p.dynamite = Math.min(DROP.maxDynamite, p.dynamite + d.amount);
  world.emit({ type: 'pickup', kind: d.kind, pos: v(d.pos), amount: d.amount });
}
