import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Field, MAT } from '../../src/terrain/field';
import { Rng } from '../../src/core/rng';
import type { GameEvent } from '../../src/core/events';
import { T } from '../../src/core/tuning';
import { createEnemy, ThreatDirector } from '../../src/sim/enemies';
import type { Enemy, EnemyCtx, DirectorCtx } from '../../src/sim/enemies/types';

/** Hollow box room: air inside grid [3..29]x[3..21]x[3..29], rock elsewhere. */
function arena(): Field {
  const f = new Field(32, 24, 32, 1);
  for (let k = 0; k < f.nz; k++) for (let j = 0; j < f.ny; j++) for (let i = 0; i < f.nx; i++) {
    const dx = Math.max(2.5 - i, i - 29.5);
    const dy = Math.max(2.5 - j, j - 21.5);
    const dz = Math.max(2.5 - k, k - 29.5);
    f.d[f.idx(i, j, k)] = Math.max(-4, Math.min(4, Math.max(dx, dy, dz)));
    f.m[f.idx(i, j, k)] = MAT.ROCK;
  }
  return f;
}

function makeCtx(field: Field, player: Vector3, seed = 1) {
  const damage: { amount: number; from: Vector3 }[] = [];
  const events: GameEvent[] = [];
  const carves: { center: Vector3; radius: number }[] = [];
  const ctx: EnemyCtx = {
    dt: 1 / 60,
    time: 0,
    rng: new Rng(seed),
    field,
    player: { pos: player, vel: new Vector3(), alive: true, radius: T.playerRadius },
    damagePlayer: (amount, from) => damage.push({ amount, from: from.clone() }),
    carve: (center, radius) => carves.push({ center: center.clone(), radius }),
    emit: (ev) => events.push(ev),
  };
  return { ctx, damage, events, carves };
}

function step(e: Enemy, ctx: EnemyCtx, n: number, each?: (i: number) => void): void {
  for (let i = 0; i < n; i++) {
    ctx.time += ctx.dt;
    e.update(ctx);
    each?.(i);
  }
}

describe('spider', () => {
  it('chases and damages a nearby player within 6 seconds', () => {
    const f = arena();
    const { ctx, damage } = makeCtx(f, new Vector3(18, 3.5, 10));
    const s = createEnemy('spider', 1, new Vector3(10, 3.2, 10), false);
    step(s, ctx, 360);
    expect(damage.length).toBeGreaterThan(0);
    expect(damage.every((d) => d.amount > 0)).toBe(true);
  });

  it('falls to the floor and stays there (does not sink)', () => {
    const f = arena();
    const { ctx } = makeCtx(f, new Vector3(28, 3.5, 28)); // far away: stays idle
    const s = createEnemy('spider', 1, new Vector3(10, 9, 10), false);
    step(s, ctx, 180);
    expect(f.sample(s.pos.x, s.pos.y, s.pos.z)).toBeLessThan(-s.radius * 0.5);
    expect(s.pos.y).toBeLessThan(4);
    step(s, ctx, 300);
    expect(f.sample(s.pos.x, s.pos.y, s.pos.z)).toBeLessThan(-s.radius * 0.5);
    expect(s.pos.y).toBeGreaterThan(2.9);
  });

  it('does not sink or escape the room while chasing for a long time', () => {
    const f = arena();
    const player = new Vector3(20, 3.5, 20);
    const { ctx } = makeCtx(f, player);
    const s = createEnemy('spider', 1, new Vector3(8, 3.2, 8), false);
    step(s, ctx, 900, (i) => {
      player.set(16 + Math.cos(i / 40) * 8, 3.5, 16 + Math.sin(i / 40) * 8);
      expect(Number.isFinite(s.pos.x + s.pos.y + s.pos.z)).toBe(true);
      expect(f.sample(s.pos.x, s.pos.y, s.pos.z)).toBeLessThan(0);
    });
  });

  it('climbs a steep wall to reach a player on a ledge', () => {
    const f = arena();
    // Solid step: x >= 14, y <= 8.5 (positive inside solid; union = max).
    for (let k = 0; k < f.nz; k++) for (let j = 0; j < f.ny; j++) for (let i = 0; i < f.nx; i++) {
      const stepD = Math.max(-4, Math.min(4, Math.min(i - 14, 8.5 - j)));
      const idx = f.idx(i, j, k);
      f.d[idx] = Math.max(f.d[idx], stepD);
    }
    const { ctx } = makeCtx(f, new Vector3(20, 9.6, 16));
    const s = createEnemy('spider', 1, new Vector3(8, 3.2, 16), false);
    s.hurt(1, new Vector3(0, 3, 16), ctx); // provoked: aggro without line of sight
    step(s, ctx, 600);
    expect(s.pos.y).toBeGreaterThan(8.5);
    expect(f.sample(s.pos.x, s.pos.y, s.pos.z)).toBeLessThan(0);
  });
});

describe('bat', () => {
  it('never ends up inside rock over 10s of chasing', () => {
    const f = arena();
    const player = new Vector3(15, 5, 15);
    const { ctx, damage } = makeCtx(f, player);
    const b = createEnemy('bat', 2, new Vector3(8, 10, 8), false);
    step(b, ctx, 600, (i) => {
      // Player strafes near walls to stress avoidance.
      player.set(15 + Math.cos(i / 50) * 11, 4 + Math.sin(i / 30), 15 + Math.sin(i / 50) * 11);
      expect(Number.isFinite(b.pos.x + b.pos.y + b.pos.z)).toBe(true);
      expect(f.sample(b.pos.x, b.pos.y, b.pos.z)).toBeLessThanOrEqual(0);
    });
    expect(['chase', 'swoop', 'retreat']).toContain(b.state);
    expect(damage.length).toBeGreaterThanOrEqual(0);
  });

  it('swoops and damages a stationary player', () => {
    const f = arena();
    const { ctx, damage } = makeCtx(f, new Vector3(15, 6, 15));
    const b = createEnemy('bat', 2, new Vector3(10, 9, 10), true);
    const seen = new Set<string>();
    step(b, ctx, 900, () => seen.add(b.state));
    expect(seen.has('swoop')).toBe(true);
    expect(seen.has('retreat')).toBe(true);
    expect(damage.some((d) => d.amount === 8)).toBe(true);
  });
});

describe.each(['spider', 'bat'] as const)('%s health', (kind) => {
  it('hurt to 0 emits enemyDie exactly once', () => {
    const f = arena();
    const { ctx, events } = makeCtx(f, new Vector3(20, 4, 20));
    const e = createEnemy(kind, 7, new Vector3(10, 5, 10), false);
    step(e, ctx, 5);
    e.hurt(1, new Vector3(0, 5, 10), ctx);
    expect(e.alive).toBe(true);
    expect(events.filter((x) => x.type === 'enemyHurt').length).toBe(1);
    e.hurt(1000, new Vector3(0, 5, 10), ctx);
    e.hurt(1000, new Vector3(0, 5, 10), ctx);
    const dies = events.filter((x) => x.type === 'enemyDie');
    expect(dies.length).toBe(1);
    const d = dies[0] as Extract<GameEvent, { type: 'enemyDie' }>;
    expect(d.id).toBe(7);
    expect(d.kind).toBe(kind);
    expect(d.pos).not.toBeInstanceOf(Vector3);
    expect(e.alive).toBe(false);
    expect(e.state).toBe('dead');
    step(e, ctx, 10);
    expect(e.state).toBe('dead');
  });

  it('is invulnerable while emerging from a burrow', () => {
    const f = arena();
    const { ctx, events, carves } = makeCtx(f, new Vector3(20, 4, 20));
    const e = createEnemy(kind, 3, new Vector3(5, 8, 5), true);
    expect(e.state).toBe('burrow');
    const startPos = e.pos.clone();
    step(e, ctx, 30); // 0.5s
    e.hurt(500, new Vector3(0, 8, 5), ctx);
    expect(e.hp).toBe(e.maxHp);
    expect(e.alive).toBe(true);
    expect(events.length).toBe(0);
    expect(e.pos.distanceTo(startPos)).toBeLessThan(1e-9);
    expect(carves.length).toBe(1);
    expect(carves[0].radius).toBeCloseTo(1.3);
    step(e, ctx, 40); // past emergence
    expect(e.state).not.toBe('burrow');
    e.hurt(5, new Vector3(0, 8, 5), ctx);
    expect(e.hp).toBe(e.maxHp - 5);
    expect(carves.length).toBe(1);
  });
});

describe('knockback', () => {
  it('spider: shoved >= 3m in 1s, deals no damage while stunned, then resumes chasing', () => {
    const f = arena();
    const player = new Vector3(15, 3.5, 15);
    const { ctx, damage } = makeCtx(f, player);
    const s = createEnemy('spider', 1, new Vector3(16, 3.2, 15), false);
    step(s, ctx, 30);
    expect(s.state).toBe('bite'); // adjacent and attacking
    const start = s.pos.clone();
    damage.length = 0;
    s.knockback(new Vector3(12, 0, 0), 0.6);
    expect(s.state).toBe('stagger');
    let maxDist = 0;
    let stunFrames = 0;
    step(s, ctx, 60, () => {
      maxDist = Math.max(maxDist, s.pos.distanceTo(start));
      if (s.state === 'stagger') { stunFrames++; expect(damage.length).toBe(0); }
    });
    expect(stunFrames).toBeGreaterThan(30);
    expect(maxDist).toBeGreaterThanOrEqual(3);
    expect(f.sample(s.pos.x, s.pos.y, s.pos.z)).toBeLessThan(0);
    // After the stun it chases the player again and attacks.
    expect(s.state).not.toBe('stagger');
    step(s, ctx, 240);
    expect(damage.length).toBeGreaterThan(0);
  });

  it('spider: a leaping spider that is shoved does not land the leap hit', () => {
    const f = arena();
    const player = new Vector3(15, 3.5, 15);
    const { ctx, damage } = makeCtx(f, player);
    const s = createEnemy('spider', 1, new Vector3(20, 3.2, 15), false);
    for (let i = 0; i < 600 && s.state !== 'leap'; i++) step(s, ctx, 1);
    expect(s.state).toBe('leap');
    damage.length = 0;
    s.knockback(new Vector3(10, 4, 0), 0.5);
    step(s, ctx, 30);
    expect(damage.length).toBe(0);
  });

  it('bat: a swooping bat that is shoved deals no swoop damage and backs off', () => {
    const f = arena();
    const player = new Vector3(15, 6, 15);
    const { ctx, damage } = makeCtx(f, player);
    const b = createEnemy('bat', 2, new Vector3(10, 9, 10), true);
    for (let i = 0; i < 900 && b.state !== 'swoop'; i++) step(b, ctx, 1);
    expect(b.state).toBe('swoop');
    // Let it close in until the hit is imminent.
    for (let i = 0; i < 120 && b.pos.distanceTo(player) > 1.6; i++) step(b, ctx, 1);
    expect(b.state).toBe('swoop');
    damage.length = 0;
    const away = b.pos.clone().sub(player).normalize().multiplyScalar(12);
    const d0 = b.pos.distanceTo(player);
    b.knockback(away, 0.5);
    expect(b.state).toBe('stagger');
    step(b, ctx, 28); // < 0.5s
    expect(b.state).toBe('stagger');
    expect(damage.length).toBe(0);
    expect(b.pos.distanceTo(player)).toBeGreaterThan(d0 + 0.5);
    step(b, ctx, 20);
    expect(['retreat', 'chase']).toContain(b.state);
    expect(damage.length).toBe(0);
    expect(Number.isFinite(b.pos.x + b.pos.y + b.pos.z)).toBe(true);
  });

  it('bat: velocity is clamped and drag brings it to a near stop', () => {
    const f = arena();
    const { ctx } = makeCtx(f, new Vector3(28, 4, 28));
    const b = createEnemy('bat', 2, new Vector3(15, 12, 15), false);
    b.knockback(new Vector3(100, 0, 0), 0.8);
    expect(b.vel.length()).toBeLessThanOrEqual(20 + 1e-9);
    step(b, ctx, 30);
    expect(b.vel.length()).toBeLessThan(2);
  });

  describe.each(['spider', 'bat'] as const)('%s', (kind) => {
    it('is ignored during burrow emergence and while dead', () => {
      const f = arena();
      const { ctx } = makeCtx(f, new Vector3(20, 4, 20));
      const e = createEnemy(kind, 3, new Vector3(5, 8, 5), true);
      step(e, ctx, 10);
      expect(e.state).toBe('burrow');
      const p0 = e.pos.clone();
      e.knockback(new Vector3(10, 0, 0), 1);
      expect(e.state).toBe('burrow');
      expect(e.vel.length()).toBe(0);
      step(e, ctx, 10);
      expect(e.pos.distanceTo(p0)).toBeLessThan(1e-9);

      const d = createEnemy(kind, 4, new Vector3(10, 5, 10), false);
      d.hurt(1000, new Vector3(0, 5, 10), ctx);
      d.knockback(new Vector3(10, 0, 0), 1);
      expect(d.state).toBe('dead');
      expect(d.vel.length()).toBe(0);
    });

    it('is deterministic with knockback', () => {
      const run = () => {
        const f = arena();
        const { ctx } = makeCtx(f, new Vector3(18, 4, 18), 5);
        const e = createEnemy(kind, 1, new Vector3(10, 5, 10), false);
        step(e, ctx, 20);
        e.knockback(new Vector3(-8, 3, 4), 0.5);
        step(e, ctx, 120);
        return [e.pos.x, e.pos.y, e.pos.z];
      };
      expect(run()).toEqual(run());
    });
  });
});

function dctx(f: Field, seed: number, over: Partial<DirectorCtx> = {}): DirectorCtx {
  return {
    dt: 0.1,
    rng: new Rng(seed),
    field: f,
    playerPos: new Vector3(16, 10, 16),
    playerYaw: 0,
    aliveEnemies: 0,
    layerIndex: 0,
    ...over,
  };
}

describe('ThreatDirector', () => {
  it('triggers no wave before the threshold and one after enough time', () => {
    const f = arena();
    const d = new ThreatDirector();
    const c = dctx(f, 1);
    let waves = 0;
    for (let i = 0; i < 400; i++) { // 40s -> threat 22 < 25
      const r = d.update(c);
      if (r.wave !== null) waves++;
    }
    expect(waves).toBe(0);
    expect(d.level).toBe(0);
    expect(d.progress).toBeGreaterThan(0.8);
    let res: ReturnType<ThreatDirector['update']> | null = null;
    for (let i = 0; i < 200 && !res; i++) {
      const r = d.update(c);
      if (r.wave !== null) res = r;
    }
    expect(res).not.toBeNull();
    expect(res!.wave).toBe(1);
    expect(d.level).toBe(1);
    expect(res!.spawns.length).toBe(3);
    expect(res!.spawns.every((s) => s.burrow)).toBe(true);
    expect(d.progress).toBeLessThan(0.1);
  });

  it('onBlast accelerates the wave', () => {
    const f = arena();
    const timeToWave = (blasts: number) => {
      const d = new ThreatDirector();
      for (let i = 0; i < blasts; i++) d.onBlast();
      const c = dctx(f, 3);
      for (let i = 1; i < 2000; i++) if (d.update(c).wave !== null) return i;
      return Infinity;
    };
    const base = timeToWave(0);
    const fast = timeToWave(1);
    expect(fast).toBeLessThan(base);
    expect(base - fast).toBeGreaterThan(200); // ~15/0.55s = 27s = 270 steps
  });

  it('onRescue never decreases level or un-triggers a wave', () => {
    const f = arena();
    const d = new ThreatDirector();
    d.threat = T.threatWaveEvery - 0.01;
    d.update(dctx(f, 4));
    expect(d.level).toBe(1);
    for (let i = 0; i < 10; i++) d.onRescue();
    expect(d.level).toBe(1);
    expect(d.threat).toBeGreaterThanOrEqual(T.threatWaveEvery);
    expect(d.progress).toBe(0);
    d.threat = 40;
    d.onRescue();
    expect(d.threat).toBe(Math.max(T.threatWaveEvery, 40 + T.threatPerRescue));
  });

  it('spawn points are in air, 7-22m away, spaced, with a mix of kinds', () => {
    const f = arena();
    for (let seed = 1; seed <= 20; seed++) {
      const d = new ThreatDirector();
      d.level = 5;
      d.threat = 6 * T.threatWaveEvery;
      const c = dctx(f, seed, { dt: 0.01, playerYaw: seed * 0.7 });
      const r = d.update(c);
      expect(r.wave).toBe(6);
      expect(r.spawns.length).toBeGreaterThan(0);
      expect(r.spawns.length).toBeLessThanOrEqual(8);
      for (const s of r.spawns) {
        expect(f.sample(s.pos.x, s.pos.y, s.pos.z)).toBeLessThan(-0.3);
        // Hit distance is 7-22m; spawn sits 0.7m off the surface toward the player side.
        const dist = s.pos.distanceTo(c.playerPos);
        expect(dist).toBeGreaterThanOrEqual(7 - 0.7 - 1e-6);
        expect(dist).toBeLessThanOrEqual(22 + 0.7 + 1e-6);
      }
      for (let i = 0; i < r.spawns.length; i++) {
        for (let j = i + 1; j < r.spawns.length; j++) {
          expect(r.spawns[i].pos.distanceTo(r.spawns[j].pos)).toBeGreaterThanOrEqual(3);
        }
      }
      expect(r.spawns.some((s) => s.kind === 'bat')).toBe(true);
      expect(r.spawns.some((s) => s.kind === 'spider')).toBe(true);
    }
  });

  it('respects the alive-enemy cap of 14', () => {
    const f = arena();
    const d = new ThreatDirector();
    d.level = 4;
    d.threat = 5 * T.threatWaveEvery;
    const r = d.update(dctx(f, 2, { aliveEnemies: 13 }));
    expect(r.wave).toBe(5);
    expect(r.spawns.length).toBe(1);
    const d2 = new ThreatDirector();
    d2.threat = T.threatWaveEvery;
    const r2 = d2.update(dctx(f, 2, { aliveEnemies: 14 }));
    expect(r2.wave).toBe(1);
    expect(r2.spawns.length).toBe(0);
  });

  it('threat accrues faster on deeper layers', () => {
    const f = arena();
    const a = new ThreatDirector();
    const b = new ThreatDirector();
    a.update(dctx(f, 1, { layerIndex: 0 }));
    b.update(dctx(f, 1, { layerIndex: 4 }));
    expect(b.threat).toBeGreaterThan(a.threat);
  });
});

describe('determinism', () => {
  function run(seed: number): number[] {
    const f = arena();
    const player = new Vector3(18, 4, 18);
    const { ctx } = makeCtx(f, player, seed);
    const list = [
      createEnemy('spider', 1, new Vector3(8, 4, 8), false),
      createEnemy('bat', 2, new Vector3(20, 12, 8), false),
      createEnemy('spider', 3, new Vector3(5, 4, 25), true),
      createEnemy('bat', 4, new Vector3(25, 10, 25), true),
    ];
    for (let i = 0; i < 300; i++) {
      ctx.time += ctx.dt;
      player.set(18 + Math.sin(i / 20) * 3, 4, 18 + Math.cos(i / 25) * 3);
      for (const e of list) e.update(ctx);
    }
    return list.flatMap((e) => [e.pos.x, e.pos.y, e.pos.z, e.yaw]);
  }

  it('same seed gives identical positions after 300 steps', () => {
    expect(run(42)).toEqual(run(42));
  });

  it('director is deterministic too', () => {
    const f = arena();
    const go = () => {
      const d = new ThreatDirector();
      d.threat = T.threatWaveEvery;
      return d.update(dctx(f, 9)).spawns.map((s) => [s.kind, s.pos.x, s.pos.y, s.pos.z]);
    };
    expect(go()).toEqual(go());
  });
});
