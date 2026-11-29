import { Vector3 } from 'three';
import type { InputFrame } from '../core/input';
import { T } from '../core/tuning';
import type { Game } from '../game';
import { segmentClear } from '../terrain/query';
import { aimAnglesAt } from '../sim/camera-rig';

type V = { x: number; y: number; z: number };
const vec = (p: V) => new Vector3(p.x, p.y, p.z);
const plain = (p: V) => ({ x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +p.z.toFixed(3) });

/**
 * window.__hero — deterministic hooks for automated tests and debugging.
 * Enabled in dev builds and when the URL has ?test=1.
 */
export function installTestApi(game: Game) {
  const api = {
    get game() {
      return game;
    },
    get world() {
      return game.world;
    },
    loadLayer(seed: number) {
      game.newRun(seed);
      return api.getState();
    },
    pause() {
      game.loop.paused = true;
    },
    resume() {
      game.loop.paused = false;
    },
    /** Run n fixed sim steps synchronously (works while paused). */
    step(frames = 1) {
      for (let i = 0; i < frames; i++) game.step(1 / T.simHz);
      return api.getState();
    },
    /** Merge into the test-driven input frame. Disables keyboard/mouse input. */
    setInput(partial: Partial<InputFrame>) {
      game.input.enabled = false;
      Object.assign(game.testInput, partial);
      return { ...game.testInput };
    },
    /** Return control to keyboard/mouse. */
    releaseInput() {
      game.input.enabled = true;
    },
    getState() {
      const w = game.world;
      const p = w.player;
      return {
        seed: w.seed,
        tick: w.tick,
        time: +w.time.toFixed(3),
        status: w.status,
        player: {
          pos: plain(p.pos),
          vel: plain(p.vel),
          hp: p.hp,
          lives: p.lives,
          alive: p.alive,
          grounded: p.grounded,
          rpm: +p.rpm.toFixed(3),
          ammo: p.ammo,
          reserve: p.reserve,
          dynamite: p.dynamite,
          yaw: p.yaw,
          pitch: p.pitch,
        },
        threat: { value: +w.director.threat.toFixed(2), level: w.director.level, progress: +w.director.progress.toFixed(3) },
        enemies: w.enemies.map((e) => ({ id: e.id, kind: e.kind, pos: plain(e.pos), hp: e.hp, state: e.state })),
        dynamites: w.dynamites.map((d) => ({ id: d.id, pos: plain(d.pos), fuse: +d.fuse.toFixed(2) })),
        cages: w.cages.map((c) => ({ pos: plain(c.pos), freed: c.freed })),
        pickups: w.pickups.filter((k) => !k.taken).map((k) => plain(k.pos)),
        lift: plain(w.lift),
        plugs: w.layout.plugs.map((pl) => ({ pos: plain(pl.pos), radius: pl.radius })),
        stats: { ...w.stats },
        depth: Math.round(w.depthAt(p.pos.y)),
        hash: w.hashState(),
      };
    },
    teleport(p: V) {
      const pl = game.world.player;
      pl.pos.copy(vec(p));
      pl.vel.set(0, 0, 0);
      return plain(pl.pos);
    },
    spawn(kind: 'spider' | 'bat', p: V, burrow = false) {
      return game.world.spawnEnemy(kind, vec(p), burrow).id;
    },
    killAllEnemies() {
      const w = game.world;
      for (const e of w.enemies) e.hurt(99999, e.pos, w.enemyCtx);
    },
    detonate(p: V, r: number = T.dynamiteRadius) {
      game.world.detonate(vec(p), r);
    },
    sampleDensity(p: V) {
      return game.world.field.sample(p.x, p.y, p.z);
    },
    isSolid(p: V) {
      return game.world.field.sample(p.x, p.y, p.z) > 0;
    },
    rayClear(a: V, b: V, clearance = 0) {
      return segmentClear(game.world.field, vec(a), vec(b), clearance);
    },
    godMode(on = true) {
      game.world.godMode = on;
    },
    setTimeScale(s: number) {
      game.loop.timeScale = s;
    },
    /** Aim the player at a world point (sets yaw/pitch). */
    aimAt(p: V) {
      const pl = game.world.player;
      const a = aimAnglesAt(game.world.field, pl.pos, vec(p), pl.yaw);
      Object.assign(game.testInput, a);
      return a;
    },
    debugStats() {
      return game.debugStats;
    },
  };
  (window as unknown as { __hero: typeof api }).__hero = api;
  return api;
}

export type HeroTestApi = ReturnType<typeof installTestApi>;
