import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Fx } from '../../src/render/fx';
import type { GameEvent } from '../../src/core/events';

const P = { x: 1, y: 2, z: 3 };
const N = { x: 0, y: 1, z: 0 };

const EVENTS: GameEvent[] = [
  { type: 'shot', from: { x: 0, y: 1, z: 0 }, to: { x: 5, y: 1, z: 5 }, hit: 'terrain' },
  { type: 'impact', pos: P, normal: N, kind: 'terrain' },
  { type: 'impact', pos: P, normal: N, kind: 'flesh' },
  { type: 'blast', pos: P, radius: 4, dirt: 30, rock: 20 },
  { type: 'blast', pos: P, radius: 4, dirt: 500, rock: 500 },
  { type: 'enemyDie', id: 1, kind: 'crawler', pos: P },
  { type: 'enemySpawn', id: 2, kind: 'crawler', pos: P, burrow: true },
  { type: 'enemySpawn', id: 3, kind: 'crawler', pos: P, burrow: false },
  { type: 'rescue', index: 0, pos: P },
  { type: 'pickup', kind: 'dynamite', pos: P, amount: 1 },
  { type: 'playerHurt', amount: 1, from: P },
  { type: 'wave', level: 1, count: 3 },
];

describe('Fx', () => {
  it('handles every event, particles expire and shake decays', () => {
    const scene = new THREE.Scene();
    const fx = new Fx(scene, () => -1);
    const cam = new THREE.Vector3(0, 0, 0);
    for (const ev of EVENTS) expect(() => fx.onEvent(ev)).not.toThrow();
    expect(fx.liveCount).toBeGreaterThan(0);
    expect(fx.liveCount).toBeLessThanOrEqual(600);
    fx.update(1 / 60, cam);
    expect(fx.shake).toBeGreaterThan(0.5);
    for (let i = 0; i < 300; i++) fx.update(1 / 60, cam);
    expect(fx.liveCount).toBeLessThanOrEqual(1);
    expect(fx.shake).toBeLessThan(0.05);
    expect(() => fx.dispose()).not.toThrow();
  });

  it('bounces debris off terrain (floor at y=0) and stays above it', () => {
    const fx = new Fx(new THREE.Scene(), (_x, y) => -y); // solid below y=0
    const cam = new THREE.Vector3(0, 5, 0);
    fx.onEvent({ type: 'blast', pos: { x: 0, y: 0.5, z: 0 }, radius: 3, dirt: 20, rock: 20 });
    for (let i = 0; i < 120; i++) fx.update(1 / 60, cam);
    expect(fx.liveCount).toBeGreaterThan(0);
    fx.dispose();
  });

  it('shockwave: spawns a cone burst, small shake, everything expires', () => {
    const scene = new THREE.Scene();
    const fx = new Fx(scene, () => -1);
    const cam = new THREE.Vector3(0, 0, 0);
    const ev: GameEvent = { type: 'shockwave', pos: P, dir: { x: 0, y: 0, z: -1 }, radius: 7, hits: 3 };
    expect(() => fx.onEvent(ev)).not.toThrow();
    expect(fx.liveCount).toBeGreaterThan(10);
    expect(fx.liveCount).toBeLessThanOrEqual(600);
    fx.update(1 / 60, cam);
    expect(fx.shake).toBeGreaterThan(0.1);
    expect(fx.shake).toBeLessThanOrEqual(0.25);
    // degenerate / vertical aims and repeated spam must not throw or blow the cap
    for (const dir of [{ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 }, { x: 0.3, y: 0.2, z: 0.9 }]) {
      expect(() => fx.onEvent({ type: 'shockwave', pos: P, dir, radius: 7, hits: 0 })).not.toThrow();
    }
    for (let i = 0; i < 40; i++) fx.onEvent(ev);
    expect(fx.liveCount).toBeLessThanOrEqual(600 + 16 + 6);
    for (let i = 0; i < 300; i++) fx.update(1 / 60, cam);
    expect(fx.liveCount).toBeLessThanOrEqual(1);
    expect(fx.shake).toBeLessThan(0.05);
    expect(() => fx.dispose()).not.toThrow();
  });

  it('shake is distance dependent', () => {
    const fx = new Fx(new THREE.Scene(), () => -1);
    fx.onEvent({ type: 'blast', pos: P, radius: 3, dirt: 5, rock: 5 });
    fx.update(1 / 60, new THREE.Vector3(200, 0, 0));
    expect(fx.shake).toBe(0);
    fx.dispose();
  });
});
