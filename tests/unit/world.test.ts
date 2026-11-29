import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { emptyInput, type InputFrame } from '../../src/core/input';
import { T } from '../../src/core/tuning';
import { World } from '../../src/sim/world';
import { segmentClear } from '../../src/terrain/query';
import { aimAnglesAt } from '../../src/sim/camera-rig';
import { WEAPONS } from '../../src/sim/weapon-defs';
import { computeMods } from '../../src/sim/run';

const DT = 1 / T.simHz;

function run(w: World, input: InputFrame, seconds: number) {
  const n = Math.round(seconds * T.simHz);
  for (let i = 0; i < n; i++) w.step(input, DT);
}

function calmWorld(seed = 11) {
  const w = new World(seed);
  // Remove placed enemies so tests isolate movement/blast behavior
  w.enemies = [];
  w.godMode = true;
  return w;
}

describe('player', () => {
  it('settles on the floor at spawn', () => {
    const w = calmWorld();
    const input = { ...emptyInput(), yaw: w.player.yaw };
    run(w, input, 1.5);
    expect(w.player.grounded).toBe(true);
    expect(w.field.sample(w.player.pos.x, w.player.pos.y, w.player.pos.z)).toBeLessThan(-0.3);
  });

  it('propeller does not lift before the spin-up delay, then rises', () => {
    const w = calmWorld();
    const input = { ...emptyInput(), yaw: w.player.yaw };
    run(w, input, 1.0);
    const y0 = w.player.pos.y;
    input.prop = true;
    run(w, input, T.propSpinUp - 0.05);
    expect(w.player.pos.y).toBeLessThanOrEqual(y0 + 0.02);
    run(w, input, 0.8);
    expect(w.player.pos.y).toBeGreaterThan(y0 + 0.5);
  });

  it('a winding-down prop slows the fall compared to free fall', () => {
    const fall = (coast: boolean) => {
      const w = calmWorld();
      const input = { ...emptyInput(), yaw: w.player.yaw };
      run(w, input, 1.0);
      input.prop = true;
      run(w, input, 1.4); // climb
      input.prop = false;
      if (!coast) w.player.rpm = 0;
      const y = w.player.pos.y;
      run(w, input, 0.3);
      return y - w.player.pos.y;
    };
    expect(fall(true)).toBeLessThan(fall(false));
  });

  it('walks horizontally with input', () => {
    const w = calmWorld();
    const input = { ...emptyInput(), yaw: w.player.yaw };
    run(w, input, 1.0);
    const p0 = w.player.pos.clone();
    input.moveY = 1;
    run(w, input, 0.5);
    expect(new Vector3(w.player.pos.x - p0.x, 0, w.player.pos.z - p0.z).length()).toBeGreaterThan(0.8);
  });
});

describe('dynamite', () => {
  it('thrown dynamite explodes after the fuse, carves terrain and raises threat', () => {
    const w = calmWorld();
    const input = { ...emptyInput(), yaw: w.player.yaw, pitch: -0.6 };
    run(w, input, 1.0);
    const threat0 = w.director.threat;
    input.throwHeld = true;
    run(w, input, 0.2);
    input.throwHeld = false;
    run(w, input, DT * 2);
    expect(w.dynamites.length).toBe(1);
    expect(w.player.dynamite).toBe(T.dynamiteStart - 1);
    const events: string[] = [];
    for (let i = 0; i < (T.dynamiteFuse + 0.5) * T.simHz; i++) {
      w.step(input, DT);
      for (const e of w.drainEvents()) events.push(e.type);
    }
    expect(w.dynamites.length).toBe(0);
    expect(events).toContain('blast');
    expect(events).toContain('carve');
    expect(w.stats.blasts).toBe(1);
    expect(w.director.threat).toBeGreaterThanOrEqual(threat0 + T.threatPerBlast);
  });

  it('detonating inside a shaft plug opens the passage', () => {
    const w = calmWorld(5);
    const plug = w.layout.plugs[0];
    const a = plug.pos.clone().add(new Vector3(0, 3.5, 0));
    const b = plug.pos.clone().add(new Vector3(0, -3.5, 0));
    expect(segmentClear(w.field, a, b)).toBe(false);
    w.detonate(plug.pos.clone(), T.dynamiteRadius);
    expect(segmentClear(w.field, a, b)).toBe(true);
  });

  it('blasts hurt the player when too close (true to the original)', () => {
    const w = new World(11);
    w.enemies = [];
    const input = { ...emptyInput(), yaw: w.player.yaw };
    run(w, input, 1.0);
    w.detonate(w.player.pos.clone().add(new Vector3(1, 0, 0)), T.dynamiteRadius);
    expect(w.player.hp).toBeLessThan(T.playerMaxHp);
  });
});

describe('gun', () => {
  it('fires at a steady cadence with no reloads (Risk of Rain style)', () => {
    const w = calmWorld();
    const input = { ...emptyInput(), yaw: w.player.yaw, fire: true };
    const secs = 6;
    run(w, input, secs);
    const expected = secs / WEAPONS.pistol.interval;
    // Never pauses to reload: shot count matches the cadence over a long burst
    expect(w.stats.shots).toBeGreaterThanOrEqual(Math.floor(expected) - 1);
    expect(w.stats.shots).toBeLessThanOrEqual(Math.ceil(expected) + 1);
  });

  it('Hair Trigger raises fire rate and Hollow Points raise damage', () => {
    const m = computeMods({ trigger: 2, hollow: 1 });
    expect(m.fireRateMul).toBeCloseTo(1.3);
    expect(m.damageMul).toBeCloseTo(1.3);
    const w = new World(11, { mods: m });
    w.enemies = [];
    w.godMode = true;
    const input = { ...emptyInput(), yaw: w.player.yaw, fire: true };
    run(w, input, 3);
    expect(w.stats.shots).toBeGreaterThan(Math.floor((3 / WEAPONS.pistol.interval) * 1.2));
  });

  it('kills an enemy placed in front of the player', () => {
    const w = calmWorld();
    const input = { ...emptyInput(), yaw: w.player.yaw };
    run(w, input, 1.0);
    const p = w.player;
    const fwd = new Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
    const target = p.pos.clone().addScaledVector(fwd, 4).add(new Vector3(0, 0.6, 0));
    const e = w.spawnEnemy('bat', target, true);
    run(w, input, 0.7); // let it finish emerging
    e.pos.copy(target);
    // aim the crosshair at it
    const a = aimAnglesAt(w.field, p.pos, target, p.yaw);
    input.yaw = a.yaw;
    input.pitch = a.pitch;
    input.fire = true;
    for (let i = 0; i < 90 && e.alive; i++) {
      e.pos.copy(target);
      e.vel.set(0, 0, 0);
      w.step(input, DT);
    }
    expect(e.alive).toBe(false);
    expect(w.stats.kills).toBe(1);
  });
});

describe('objectives', () => {
  it('rescues miners on contact and wins at the lift', () => {
    const w = calmWorld();
    const input = { ...emptyInput(), yaw: w.player.yaw };
    for (const c of w.cages) {
      w.player.pos.copy(c.pos).add(new Vector3(0, 1, 0));
      w.player.vel.set(0, 0, 0);
      w.step(input, DT);
    }
    expect(w.allFreed).toBe(true);
    w.player.pos.copy(w.lift).add(new Vector3(0, 1, 0));
    w.step(input, DT);
    expect(w.status).toBe('won');
  });

  it('losing all lives ends the run', () => {
    const w = new World(11);
    w.enemies = [];
    const input = { ...emptyInput(), yaw: w.player.yaw };
    for (let l = 0; l < T.playerLives; l++) {
      w.damagePlayer(999, w.player.pos, true);
      run(w, input, 2.5);
    }
    expect(w.status).toBe('lost');
  });
});

describe('determinism', () => {
  it('same seed + same inputs => identical state hash', () => {
    const sim = () => {
      const w = new World(77);
      const input = { ...emptyInput(), yaw: w.player.yaw, pitch: -0.3 };
      for (let i = 0; i < 600; i++) {
        input.prop = i % 120 < 60;
        input.moveY = i % 200 < 100 ? 1 : 0;
        input.fire = i % 50 < 10;
        input.throwHeld = i === 100;
        w.step(input, DT);
        w.drainEvents();
      }
      return w.hashState();
    };
    expect(sim()).toBe(sim());
  });
});
