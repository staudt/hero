import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { emptyInput } from '../../src/core/input';
import { T } from '../../src/core/tuning';
import { World } from '../../src/sim/world';
import { DMAX, MAT } from '../../src/terrain/field';
import { generateLayer } from '../../src/terrain/generator';
import { describeDir } from '../../src/guide';

const DT = 1 / T.simHz;

function settled(seed = 11) {
  const w = new World(seed);
  w.enemies = [];
  w.godMode = true;
  const input = { ...emptyInput(), yaw: w.player.yaw };
  for (let i = 0; i < 60; i++) w.step(input, DT);
  return { w, input };
}

describe('shockwave (RMB)', () => {
  it('shoves creatures in front back, stuns them, and has a 2 s cooldown', () => {
    const { w, input } = settled();
    const p = w.player;
    const fwd = new Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
    const e = w.spawnEnemy('spider', p.pos.clone().addScaledVector(fwd, 2).add(new Vector3(0, 0.2, 0)), false);
    const d0 = e.pos.distanceTo(p.pos);
    input.alt = true;
    w.step(input, DT);
    input.alt = false;
    const evs = w.drainEvents().filter((x) => x.type === 'shockwave');
    expect(evs).toHaveLength(1);
    expect(evs[0].type === 'shockwave' && evs[0].hits).toBe(1);
    expect(e.state).toBe('stagger');
    for (let i = 0; i < 30; i++) w.step(input, DT);
    expect(e.pos.distanceTo(p.pos)).toBeGreaterThan(d0 + 2.5);
    // Cooldown: pressing again immediately does nothing
    input.alt = true;
    w.step(input, DT);
    expect(w.drainEvents().some((x) => x.type === 'shockwave')).toBe(false);
    expect(w.player.altCd).toBeGreaterThan(0);
    for (let i = 0; i < T.shockCooldown * T.simHz; i++) w.step(input, DT);
    expect(w.stats.shockwaves).toBe(2);
  });

  it('ignores creatures behind you unless they are very close', () => {
    const { w, input } = settled();
    const p = w.player;
    const fwd = new Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
    const behindFar = w.spawnEnemy('bat', p.pos.clone().addScaledVector(fwd, -5).add(new Vector3(0, 1, 0)), false);
    const behindClose = w.spawnEnemy('bat', p.pos.clone().addScaledVector(fwd, -1.5).add(new Vector3(0, 0.5, 0)), false);
    input.alt = true;
    w.step(input, DT);
    expect(behindFar.state).not.toBe('stagger');
    expect(behindClose.state).toBe('stagger');
  });

  it('Q throws dynamite and RMB no longer does', () => {
    const { w, input } = settled();
    input.alt = true;
    for (let i = 0; i < 10; i++) w.step(input, DT);
    input.alt = false;
    w.step(input, DT);
    expect(w.dynamites).toHaveLength(0);
    input.throwHeld = true;
    w.step(input, DT);
    input.throwHeld = false;
    w.step(input, DT);
    expect(w.dynamites).toHaveLength(1);
  });
});

describe('narrow openings', () => {
  /** A solid slab with a round hole; returns whether a hero flying up from below gets through. */
  function flyThroughHole(holeRadius: number, offset: number) {
    const w = new World(11);
    w.enemies = [];
    w.godMode = true;
    const f = w.field;
    const cx = 24, cz = 24, slabY = 60;
    // Carve a big empty box, then add a 2m slab with a hole
    for (let k = 4; k < 44; k++) for (let j = 40; j < 80; j++) for (let i = 4; i < 44; i++) {
      const id = f.idx(i, j, k);
      const inSlab = Math.abs(j - slabY) - 1;
      const hole = holeRadius - Math.hypot(i - cx, k - cz);
      const solid = Math.min(-inSlab, -hole); // slab minus hole (positive = solid)
      const room = Math.min(i - 4, 43 - i, k - 4, 43 - k, j - 40, 79 - j); // walls
      f.d[id] = Math.max(-DMAX, Math.min(DMAX, Math.max(solid, -room)));
      f.m[id] = MAT.ROCK;
    }
    w.player.pos.set(cx + offset, slabY - 4, cz);
    w.player.vel.set(0, 0, 0);
    const input = { ...emptyInput(), prop: true };
    for (let i = 0; i < 4 * T.simHz; i++) w.step(input, DT);
    return w.player.pos.y > slabY + 1.5;
  }

  it('passes straight up through a 1.2 m radius hole', () => {
    expect(flyThroughHole(1.2, 0)).toBe(true);
  });

  it('squeeze assist centers into an off-axis hole instead of getting stuck under the rim', () => {
    expect(flyThroughHole(1.2, 1.1)).toBe(true);
  });
});

describe('wide galleries', () => {
  it('every layer has two wide galleries, each holding a caged miner', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const { layout, field } = generateLayer(seed);
      expect(layout.galleries).toHaveLength(2);
      for (const [i, g] of layout.galleries.entries()) {
        expect(g.radius).toBeGreaterThanOrEqual(11);
        // Open space: a ring of points ~half the radius out at chest height is mostly air
        let air = 0;
        for (let a = 0; a < 16; a++) {
          const ang = (a / 16) * Math.PI * 2;
          const p = g.center.clone().add(new Vector3(Math.cos(ang) * g.radius * 0.5, -2, Math.sin(ang) * g.radius * 0.5));
          if (field.sample(p.x, p.y, p.z) < 0) air++;
        }
        expect(air).toBeGreaterThanOrEqual(11);
        const cage = layout.cages[i];
        expect(Math.hypot(cage.x - g.center.x, cage.z - g.center.z)).toBeLessThan(g.radius);
      }
    }
  });
});

describe('guide directions', () => {
  it('describes targets relative to where you look', () => {
    const at = new Vector3(0, 0, 0);
    // yaw 0 looks toward -Z
    expect(describeDir(at, new Vector3(0, 0, -10), 0)).toBe('ahead');
    expect(describeDir(at, new Vector3(0, 0, 10), 0)).toBe('behind you');
    expect(describeDir(at, new Vector3(10, 0, 0), 0)).toBe('to your right');
    expect(describeDir(at, new Vector3(-10, -20, -1), 0)).toBe('below you, to your left');
  });
});
