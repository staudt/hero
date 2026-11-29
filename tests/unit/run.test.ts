import { describe, expect, it } from 'vitest';
import { emptyInput } from '../../src/core/input';
import { T } from '../../src/core/tuning';
import { BIOMES, biomeFor, computeMods, ITEMS, LAYERS, Run } from '../../src/sim/run';
import { World } from '../../src/sim/world';
import { MAT } from '../../src/terrain/field';

describe('run', () => {
  it('rolls 3 distinct, deterministic upgrade choices', () => {
    const a = new Run(5).rollChoices().map((c) => c.id);
    const b = new Run(5).rollChoices().map((c) => c.id);
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(3);
    for (const id of a) expect(ITEMS[id]).toBeDefined();
  });

  it('items stack into mods', () => {
    const r = new Run(1);
    r.pick('blast');
    r.pick('blast');
    r.pick('satchel');
    r.pick('plate');
    const m = r.mods;
    expect(m.blastRadius).toBeCloseTo(T.dynamiteRadius * 1.4);
    expect(m.dynamitePerLayer).toBe(T.dynamiteStart + 1);
    expect(m.maxHp).toBe(T.playerMaxHp + 25);
    expect(computeMods({ rotor: 1 }).spinUp).toBeLessThan(T.propSpinUp);
  });

  it('first layer is the Dirt Mines, deeper layers are the Crystal Caverns', () => {
    expect(biomeFor(0).id).toBe('mines');
    for (let i = 1; i < LAYERS; i++) expect(biomeFor(i).id).toBe('caverns');
  });

  it('layer seeds differ per layer', () => {
    const r = new Run(9);
    expect(r.layerSeed(0)).not.toBe(r.layerSeed(1));
  });
});

describe('layer carry-over', () => {
  it('carries lives, dynamite and threat into the next layer and heals half', () => {
    const w0 = new World(3, { layerIndex: 0, biome: BIOMES.mines });
    w0.player.hp = 40;
    w0.player.lives = 2;
    w0.player.dynamite = 5;
    w0.director.threat = 61;
    w0.director.level = 2;
    const run = new Run(3);
    run.pick('plate');
    const w1 = new World(4, { layerIndex: 1, biome: BIOMES.caverns, mods: run.mods, carry: w0.carry() });
    expect(w1.player.maxHp).toBe(125);
    expect(w1.player.hp).toBeCloseTo(40 + (125 - 40) / 2);
    expect(w1.player.lives).toBe(2);
    expect(w1.player.dynamite).toBe(5);
    expect(w1.director.threat).toBe(61);
    expect(w1.director.level).toBe(2);
    expect(w1.depthAt(w1.field.sizeY)).toBe(100 + 128);
  });

  it('refills dynamite up to the per-layer stock', () => {
    const w0 = new World(3);
    w0.player.dynamite = 0;
    const w1 = new World(4, { layerIndex: 1, carry: w0.carry() });
    expect(w1.player.dynamite).toBe(T.dynamiteStart);
  });

  it('biomes change the terrain: mines have more dirt than caverns', () => {
    const dirtShare = (w: World) => {
      let dirt = 0, solid = 0;
      for (let n = 0; n < w.field.d.length; n += 3) {
        if (w.field.d[n] <= 0 || w.field.m[n] === MAT.BEDROCK) continue;
        solid++;
        if (w.field.m[n] === MAT.DIRT) dirt++;
      }
      return dirt / solid;
    };
    const mines = new World(12, { layerIndex: 0, biome: BIOMES.mines });
    const caverns = new World(12, { layerIndex: 1, biome: BIOMES.caverns });
    expect(dirtShare(mines)).toBeGreaterThan(dirtShare(caverns) + 0.1);
    expect(caverns.layout.crystals.length).toBeGreaterThan(mines.layout.crystals.length);
  });

  it('Field Medic heals on rescue', () => {
    const w = new World(11, { mods: computeMods({ medic: 1 }) });
    w.enemies = [];
    w.player.hp = 50;
    const c = w.cages[0];
    w.player.pos.set(c.pos.x, c.pos.y + 1, c.pos.z);
    w.step({ ...emptyInput(), yaw: w.player.yaw }, 1 / 60);
    expect(c.freed).toBe(true);
    expect(w.player.hp).toBe(75);
  });
});
