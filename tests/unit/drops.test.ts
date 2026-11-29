import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { emptyInput } from '../../src/core/input';
import { T } from '../../src/core/tuning';
import { World } from '../../src/sim/world';
import { DROP } from '../../src/sim/drops';

const DT = 1 / T.simHz;

function settled(seed = 11) {
  const w = new World(seed);
  w.enemies = [];
  w.godMode = true;
  const input = { ...emptyInput(), yaw: w.player.yaw };
  for (let i = 0; i < 60; i++) w.step(input, DT);
  w.drainEvents();
  return { w, input };
}

function killNear(w: World, kind: 'spider' | 'bat', offset: Vector3) {
  const e = w.spawnEnemy(kind, w.player.pos.clone().add(offset), false);
  e.hurt(9999, e.pos, w.enemyCtx);
  return e;
}

describe('enemy drops', () => {
  it('fallen creatures always drop crystal shards', () => {
    const { w } = settled();
    killNear(w, 'spider', new Vector3(6, 0.5, 0));
    const crystals = w.drops.filter((d) => d.kind === 'crystal');
    expect(crystals.length).toBeGreaterThanOrEqual(DROP.crystals.spider[0]);
    expect(w.drainEvents().filter((e) => e.type === 'drop').length).toBe(w.drops.length);
  });

  it('shards pop out, settle, and fly to the hero when close, adding to crystals', () => {
    const { w, input } = settled();
    killNear(w, 'spider', new Vector3(2.5, 0.3, 0));
    const n = w.drops.filter((d) => d.kind === 'crystal').length;
    for (let i = 0; i < 3 * T.simHz; i++) w.step(input, DT);
    expect(w.player.crystals).toBe(n);
    const picks = w.drainEvents().filter((e) => e.type === 'pickup' && e.kind === 'crystal');
    expect(picks.length).toBe(n);
  });

  it('far-away drops stay put until you come near', () => {
    const { w, input } = settled();
    killNear(w, 'bat', new Vector3(12, 1, 0));
    for (let i = 0; i < 2 * T.simHz; i++) w.step(input, DT);
    expect(w.player.crystals).toBe(0);
    expect(w.drops.length).toBeGreaterThan(0);
    expect(w.drops.every((d) => d.resting || d.vel.lengthSq() < 4)).toBe(true);
  });

  it('health shards only home in when you are hurt', () => {
    const { w, input } = settled();
    w.godMode = false;
    // Force a health drop next to the player
    w.drops.push({ id: 999, kind: 'health', pos: w.player.pos.clone().add(new Vector3(1.5, 0, 0)), vel: new Vector3(), amount: 10, age: 1, resting: true });
    for (let i = 0; i < T.simHz; i++) w.step(input, DT);
    expect(w.drops.some((d) => d.id === 999)).toBe(true); // full HP: left on the ground
    w.player.hp = 50;
    for (let i = 0; i < T.simHz; i++) w.step(input, DT);
    expect(w.drops.some((d) => d.id === 999)).toBe(false);
    expect(w.player.hp).toBe(60);
  });

  it('drops despawn after their lifetime', () => {
    const { w, input } = settled();
    killNear(w, 'bat', new Vector3(14, 1, 0));
    for (const d of w.drops) d.age = DROP.life - 0.05;
    for (let i = 0; i < 10; i++) w.step(input, DT);
    expect(w.drops.length).toBe(0);
  });

  it('crystals carry over to the next layer', () => {
    const { w } = settled();
    w.player.crystals = 23;
    const w2 = new World(12, { layerIndex: 1, carry: w.carry() });
    expect(w2.player.crystals).toBe(23);
  });

  it('drop rolls are deterministic per seed', () => {
    const roll = () => {
      const { w } = settled(5);
      for (let i = 0; i < 10; i++) killNear(w, i % 2 ? 'bat' : 'spider', new Vector3(8 + i, 1, 0));
      return w.drops.map((d) => d.kind).join(',');
    };
    expect(roll()).toBe(roll());
  });
});
