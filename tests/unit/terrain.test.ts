import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Field, MAT } from '../../src/terrain/field';
import { meshChunk } from '../../src/terrain/surface-nets';
import { carveSphere } from '../../src/terrain/carve';
import { raycast, segmentClear, collideSphere } from '../../src/terrain/query';
import { generateLayer } from '../../src/terrain/generator';

function sphereField(): Field {
  const f = new Field(16, 16, 16, 1);
  for (let k = 0; k < f.nz; k++) for (let j = 0; j < f.ny; j++) for (let i = 0; i < f.nx; i++) {
    f.d[f.idx(i, j, k)] = 5 - Math.hypot(i - 8, j - 8, k - 8); // solid ball r=5
    f.m[f.idx(i, j, k)] = MAT.ROCK;
  }
  return f;
}

describe('surface nets', () => {
  it('produces a closed mesh for a sphere (every edge shared by exactly 2 triangles)', () => {
    const f = sphereField();
    const m = meshChunk(f, 0, 0, 0, 16);
    expect(m.triCount).toBeGreaterThan(100);
    const key = (a: number) => `${m.positions[a].toFixed(4)},${m.positions[a + 1].toFixed(4)},${m.positions[a + 2].toFixed(4)}`;
    const edges = new Map<string, number>();
    for (let t = 0; t < m.triCount; t++) {
      const v = [key(t * 9), key(t * 9 + 3), key(t * 9 + 6)];
      for (let e = 0; e < 3; e++) {
        const a = v[e], b = v[(e + 1) % 3];
        const k = a < b ? `${a}|${b}` : `${b}|${a}`;
        edges.set(k, (edges.get(k) ?? 0) + 1);
      }
    }
    for (const c of edges.values()) expect(c).toBe(2);
  });

  it('faces point outward (away from solid)', () => {
    const f = sphereField();
    const m = meshChunk(f, 0, 0, 0, 16);
    const p = m.positions;
    let outward = 0;
    for (let t = 0; t < m.triCount; t++) {
      const a = new Vector3(p[t * 9], p[t * 9 + 1], p[t * 9 + 2]);
      const b = new Vector3(p[t * 9 + 3], p[t * 9 + 4], p[t * 9 + 5]);
      const c = new Vector3(p[t * 9 + 6], p[t * 9 + 7], p[t * 9 + 8]);
      const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a));
      const centroid = a.add(b).add(c).divideScalar(3).sub(new Vector3(8, 8, 8));
      if (n.dot(centroid) > 0) outward++;
    }
    expect(outward / m.triCount).toBeGreaterThan(0.98);
  });

  it('chunked meshing equals whole meshing in triangle count', () => {
    const f = sphereField();
    const whole = meshChunk(f, 0, 0, 0, 16).triCount;
    let parts = 0;
    for (const a of [0, 8]) for (const b of [0, 8]) for (const c of [0, 8]) parts += meshChunk(f, a, b, c, 8).triCount;
    expect(parts).toBe(whole);
  });
});

describe('carving', () => {
  it('carves dirt fully, rock partially, bedrock never', () => {
    const f = new Field(20, 20, 20, 1);
    const center = 10;
    for (const [mat, label] of [[MAT.DIRT, 'dirt'], [MAT.ROCK, 'rock'], [MAT.BEDROCK, 'bedrock']] as const) {
      f.d.fill(4);
      f.m.fill(mat);
      carveSphere(f, center, center, center, 3, { roughness: 0 });
      const at2 = f.get(center + 2, center, center);
      if (label === 'dirt') expect(at2).toBeLessThan(0);
      if (label === 'rock') expect(at2).toBeGreaterThan(0); // 3*0.6 = 1.8 < 2
      if (label === 'bedrock') expect(at2).toBe(4);
    }
  });

  it('a second blast digs rock further', () => {
    const f = new Field(20, 20, 20, 1);
    f.m.fill(MAT.ROCK);
    carveSphere(f, 10, 10, 10, 3, { roughness: 0 });
    const before = f.get(10, 10, 12);
    carveSphere(f, 10, 10, 11.5, 3, { roughness: 0 });
    expect(f.get(10, 10, 12)).toBeLessThan(before);
  });
});

describe('queries', () => {
  it('raycast hits the sphere surface near r=5', () => {
    const f = sphereField();
    const hit = raycast(f, new Vector3(8, 8, 0.5), new Vector3(0, 0, 1), 20)!;
    expect(hit).not.toBeNull();
    expect(hit.point.z).toBeCloseTo(3, 0);
    expect(hit.normal.z).toBeLessThan(-0.8);
  });

  it('collideSphere pushes out of solid', () => {
    const f = sphereField();
    const p = new Vector3(8, 8 + 5.1, 8);
    const c = collideSphere(f, p, 0.5);
    expect(c.hit).toBe(true);
    expect(p.y).toBeGreaterThan(8 + 5.3);
    expect(c.normal.y).toBeGreaterThan(0.9);
  });
});

describe('generator', () => {
  it('is deterministic per seed', () => {
    const a = generateLayer(42), b = generateLayer(42);
    expect(a.field.hash()).toBe(b.field.hash());
    expect(a.layout.spawn.toArray()).toEqual(b.layout.spawn.toArray());
  });

  it('generates solvable layers for 50 seeds', () => {
    let ok = 0;
    for (let s = 1; s <= 50; s++) if (generateLayer(s).layout.solvable) ok++;
    expect(ok).toBe(50);
  }, 120000);

  it('blocks the shaft with dirt plugs that dynamite can open', () => {
    const { field, layout } = generateLayer(7);
    const plug = layout.plugs[0];
    const above = plug.pos.clone().add(new Vector3(0, 3.5, 0));
    const below = plug.pos.clone().add(new Vector3(0, -3.5, 0));
    expect(segmentClear(field, above, below)).toBe(false);
    carveSphere(field, plug.pos.x, plug.pos.y, plug.pos.z, 3.4);
    expect(segmentClear(field, above, below)).toBe(true);
  });

  it('places spawn, cages and lift in air above a floor', () => {
    const { field, layout } = generateLayer(3);
    const feet = [layout.spawn.clone().add(new Vector3(0, -1, 0)), ...layout.cages, layout.lift];
    for (const p of feet) {
      expect(field.sample(p.x, p.y + 0.8, p.z)).toBeLessThan(0);
      expect(field.sample(p.x, p.y - 0.6, p.z)).toBeGreaterThan(-0.3);
    }
  });
});
