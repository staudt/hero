import { Vector3 } from 'three';
import { v, type GameEvent } from '../core/events';
import type { InputFrame } from '../core/input';
import { Rng } from '../core/rng';
import { T } from '../core/tuning';
import { carveSphere } from '../terrain/carve';
import type { Field } from '../terrain/field';
import { generateLayer, type LayerLayout } from '../terrain/generator';
import { raycast } from '../terrain/query';
import { createEnemy, ThreatDirector } from './enemies';
import type { Enemy, EnemyCtx, EnemyKind } from './enemies/types';
import { Player, updatePlayer } from './player';
import { biomeFor, computeMods, type Biome, type Carry, type Mods } from './run';
import { updateDynamites, updateWeapons, type Dynamite } from './weapons';
import { rollDrops, updateDrops, type Drop } from './drops';

export type Status = 'playing' | 'won' | 'lost';

export interface WorldOptions {
  layerIndex?: number;
  biome?: Biome;
  mods?: Mods;
  carry?: Carry;
}

export interface Cage {
  index: number;
  pos: Vector3; // floor point
  freed: boolean;
}

export interface Pickup {
  id: number;
  kind: 'dynamite';
  pos: Vector3;
  taken: boolean;
}

const DOWN = new Vector3(0, -1, 0);

export class World {
  readonly field: Field;
  readonly layout: LayerLayout;
  readonly rng: Rng;
  readonly seed: number;
  readonly layerIndex: number;
  time = 0;
  tick = 0;
  status: Status = 'playing';
  godMode = false;
  nextId = 1;

  player = new Player();
  enemies: Enemy[] = [];
  dynamites: Dynamite[] = [];
  drops: Drop[] = [];
  cages: Cage[];
  pickups: Pickup[];
  lift: Vector3;
  director = new ThreatDirector();
  stats = { kills: 0, blasts: 0, shots: 0, shockwaves: 0 };

  private events: GameEvent[] = [];
  readonly enemyCtx: EnemyCtx;

  readonly biome: Biome;
  readonly mods: Mods;

  constructor(seed: number, opts: WorldOptions = {}) {
    this.seed = seed;
    const layerIndex = opts.layerIndex ?? 0;
    this.layerIndex = layerIndex;
    this.biome = opts.biome ?? biomeFor(layerIndex);
    this.mods = opts.mods ?? computeMods();
    const layer = generateLayer(seed, 100 + layerIndex * 128, this.biome, layerIndex);
    this.field = layer.field;
    this.layout = layer.layout;
    this.rng = new Rng(seed ^ 0x5eed);

    const pl = this.player;
    pl.spawnAt(this.layout.spawn);
    pl.maxHp = this.mods.maxHp;
    pl.hp = pl.maxHp;
    pl.dynamite = this.mods.dynamitePerLayer;
    const c = opts.carry;
    if (c) {
      // Patch up between layers: heal half of what's missing, refill dynamite to the per-layer stock
      pl.hp = Math.min(pl.maxHp, c.hp + (pl.maxHp - c.hp) * 0.5);
      pl.lives = c.lives;
      pl.dynamite = Math.max(c.dynamite, this.mods.dynamitePerLayer);
      pl.crystals = c.crystals;
      this.director.threat = c.threat;
      this.director.level = c.threatLevel;
    }
    // Face toward the shaft center from the spawn
    const s0 = this.layout.shaft[1]?.pos ?? this.layout.spawn;
    this.player.yaw = Math.atan2(-(s0.x - this.layout.spawn.x), -(s0.z - this.layout.spawn.z));

    this.cages = this.layout.cages.map((pos, index) => ({ index, pos: pos.clone(), freed: false }));
    this.pickups = this.layout.pickups.map((pos) => ({ id: this.nextId++, kind: 'dynamite' as const, pos: pos.clone(), taken: false }));
    this.lift = this.layout.lift.clone();

    const world = this;
    this.enemyCtx = {
      dt: 1 / T.simHz,
      time: 0,
      rng: this.rng,
      field: this.field,
      player: { pos: this.player.pos, vel: this.player.vel, alive: true, radius: T.playerRadius + 0.3 },
      damagePlayer: (amount, from) => world.damagePlayer(amount, from),
      carve: (c, r) => world.carve(c, r),
      emit: (ev) => world.emit(ev),
    };

    for (const e of this.layout.enemies) this.spawnEnemy(e.kind, e.pos, false);
  }

  emit(ev: GameEvent) {
    if (ev.type === 'enemyDie') {
      this.stats.kills++;
      rollDrops(this, ev.kind as EnemyKind, ev.pos);
    }
    if (ev.type === 'shot') this.stats.shots++;
    this.events.push(ev);
  }

  drainEvents(): GameEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  spawnEnemy(kind: EnemyKind, pos: Vector3, burrow: boolean): Enemy {
    const e = createEnemy(kind, this.nextId++, pos.clone(), burrow);
    this.enemies.push(e);
    this.emit({ type: 'enemySpawn', id: e.id, kind, pos: v(pos), burrow });
    return e;
  }

  step(input: InputFrame, dt: number) {
    if (this.status !== 'playing') {
      // Let the world settle visually but freeze gameplay
      this.time += dt;
      return;
    }
    this.time += dt;
    this.tick++;
    const ctx = this.enemyCtx;
    ctx.dt = dt;
    ctx.time = this.time;
    ctx.player.alive = this.player.alive;

    updatePlayer(this, input, dt);
    updateWeapons(this, input, dt);
    updateDynamites(this, dt);
    updateDrops(this, dt);

    for (const e of this.enemies) if (e.alive) e.update(ctx);
    this.enemies = this.enemies.filter((e) => e.alive);

    const alive = this.enemies.length;
    const res = this.director.update({
      dt,
      rng: this.rng,
      field: this.field,
      playerPos: this.player.pos,
      playerYaw: this.player.yaw,
      aliveEnemies: alive,
      layerIndex: this.layerIndex,
    });
    for (const s of res.spawns) this.spawnEnemy(s.kind, s.pos, s.burrow);
    if (res.wave !== null) this.emit({ type: 'wave', level: res.wave, count: res.spawns.length });

    this.updateObjectives();
  }

  private updateObjectives() {
    const p = this.player;
    if (!p.alive) return;
    for (const c of this.cages) {
      if (c.freed) continue;
      const dx = p.pos.x - c.pos.x, dz = p.pos.z - c.pos.z;
      const dy = p.pos.y - (c.pos.y + 1);
      if (dx * dx + dz * dz < T.rescueRadius * T.rescueRadius && Math.abs(dy) < 2.2) {
        c.freed = true;
        this.director.onRescue();
        if (this.mods.healOnRescue > 0) p.hp = Math.min(p.maxHp, p.hp + this.mods.healOnRescue);
        p.checkpoint.copy(c.pos).y += 1.1;
        this.emit({ type: 'rescue', index: c.index, pos: v(c.pos) });
      }
    }
    for (const k of this.pickups) {
      if (k.taken) continue;
      if (p.pos.distanceTo(k.pos) < T.pickupRadius + 0.5) {
        k.taken = true;
        p.dynamite = Math.min(9, p.dynamite + 1);
        this.emit({ type: 'pickup', kind: 'dynamite', pos: v(k.pos), amount: 1 });
      }
    }
    if (this.allFreed) {
      const dx = p.pos.x - this.lift.x, dz = p.pos.z - this.lift.z;
      if (dx * dx + dz * dz < T.liftRadius * T.liftRadius && Math.abs(p.pos.y - (this.lift.y + 1)) < 2.2) {
        this.status = 'won';
        this.emit({ type: 'status', status: 'won' });
      }
    }
  }

  get allFreed() {
    return this.cages.every((c) => c.freed);
  }

  get minersFreed() {
    return this.cages.filter((c) => c.freed).length;
  }

  /** Depth below surface in meters for a world y. */
  depthAt(y: number) {
    return this.layout.depthTop + (this.field.sizeY - y);
  }

  carve(center: Vector3, r: number, only?: number[]) {
    const res = carveSphere(this.field, center.x, center.y, center.z, r, { only });
    if (res.changed) {
      this.emit({ type: 'carve', min: res.min, max: res.max });
      this.resnapObjects(center, r + 2);
    }
    return res;
  }

  /** Explosion: carve terrain, damage everything nearby, raise threat. */
  detonate(pos: Vector3, r: number) {
    const res = this.carve(pos, r);
    this.stats.blasts++;
    this.director.onBlast();
    this.emit({ type: 'blast', pos: v(pos), radius: r, dirt: res.dirt, rock: res.rock });

    for (const e of this.enemies) {
      if (!e.alive) continue;
      const d = e.pos.distanceTo(pos);
      if (d < T.dynamiteEnemyRadius) {
        e.hurt(T.dynamiteEnemyDamage * (1 - d / T.dynamiteEnemyRadius) + 20, pos, this.enemyCtx);
      }
    }
    const p = this.player;
    const dp = p.pos.distanceTo(pos);
    if (p.alive && dp < T.dynamitePlayerRadius) {
      const k = 1 - dp / T.dynamitePlayerRadius;
      const push = p.pos.clone().sub(pos).normalize().multiplyScalar(12 * k);
      p.vel.add(push);
      this.damagePlayer(T.dynamitePlayerDamage * k, pos, true);
    }
    // Chain reaction
    for (const d of this.dynamites) if (d.pos.distanceTo(pos) < r) d.fuse = Math.min(d.fuse, 0.08);
  }

  private resnapObjects(center: Vector3, reach: number) {
    const snap = (p: Vector3, lift: number) => {
      if (p.distanceTo(center) > reach) return;
      const from = p.clone().add(new Vector3(0, 0.5 + lift, 0));
      if (this.field.sample(from.x, from.y, from.z) > 0) return;
      const hit = raycast(this.field, from, DOWN, 30);
      if (hit) p.copy(hit.point).y += lift;
    };
    for (const c of this.cages) snap(c.pos, 0);
    for (const k of this.pickups) if (!k.taken) snap(k.pos, 0.4);
    snap(this.lift, 0);
  }

  damagePlayer(amount: number, from: Vector3, ignoreInvuln = false) {
    const p = this.player;
    if (!p.alive || this.godMode || this.status !== 'playing') return;
    if (p.invuln > 0 && !ignoreInvuln) return;
    p.hp = Math.max(0, p.hp - amount);
    p.invuln = T.playerInvuln;
    p.hurtFlash = Math.min(1, p.hurtFlash + 0.4 + amount / 60);
    this.emit({ type: 'playerHurt', amount, from: v(from) });
    if (p.hp <= 0) this.killPlayer();
  }

  killPlayer() {
    const p = this.player;
    if (!p.alive) return;
    p.alive = false;
    p.deadT = 0;
    p.lives--;
    p.vel.set(0, 0, 0);
    this.emit({ type: 'playerDie', livesLeft: p.lives });
    if (p.lives <= 0) {
      this.status = 'lost';
      this.emit({ type: 'status', status: 'lost' });
    }
  }

  respawnPlayer() {
    const p = this.player;
    p.pos.copy(p.checkpoint);
    p.vel.set(0, 0, 0);
    p.hp = p.maxHp;
    p.alive = true;
    p.invuln = 2;
    p.rpm = 0;
    p.dynamite = Math.max(p.dynamite, 2);
    // Clear creatures camping the checkpoint
    for (const e of this.enemies) {
      if (e.alive && e.pos.distanceTo(p.pos) < 6) e.hurt(9999, p.pos, this.enemyCtx);
    }
  }

  /** State the player takes down the lift to the next layer. */
  carry(): Carry {
    const p = this.player;
    return {
      hp: p.hp,
      lives: p.lives,
      dynamite: p.dynamite,
      crystals: p.crystals,
      threat: this.director.threat,
      threatLevel: this.director.level,
    };
  }

  /** Compact deterministic snapshot hash for tests. */
  hashState(): number {
    let h = 2166136261;
    const mix = (x: number) => {
      h ^= Math.round(x * 100) | 0;
      h = Math.imul(h, 16777619);
    };
    const p = this.player;
    mix(p.pos.x); mix(p.pos.y); mix(p.pos.z); mix(p.hp); mix(p.fireCd); mix(p.dynamite); mix(p.crystals);
    for (const d of this.drops) { mix(d.pos.x); mix(d.pos.y); mix(d.pos.z); }
    mix(this.director.threat);
    for (const e of this.enemies) { mix(e.id); mix(e.pos.x); mix(e.pos.y); mix(e.pos.z); mix(e.hp); }
    for (const d of this.dynamites) { mix(d.pos.x); mix(d.pos.y); mix(d.pos.z); }
    return (h ^ this.field.hash()) >>> 0;
  }
}
