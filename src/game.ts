import * as THREE from 'three';
import { BrowserInput, emptyInput, type InputFrame } from './core/input';
import { FixedLoop } from './core/loop';
import { T } from './core/tuning';
import { GameRenderer } from './render/renderer';
import { MAT } from './terrain/field';
import { raycast } from './terrain/query';
import { aimDir } from './sim/camera-rig';
import { World } from './sim/world';
import { Hud } from './ui/hud';
import type { HudState, ScreenStats } from './ui/types';

export interface GameOptions {
  seed: number;
  test: boolean;
}

/** Wires World (sim) + GameRenderer + Hud + input + fixed loop. */
export class Game {
  world!: World;
  readonly renderer: GameRenderer;
  readonly hud: Hud;
  readonly input: BrowserInput;
  readonly loop: FixedLoop;
  readonly test: boolean;
  /** Input used when the test API drives the game. */
  testInput: InputFrame = emptyInput();
  seed: number;
  started = false;

  private prevPos = new THREE.Vector3();
  private renderPos = new THREE.Vector3();
  private hint: HudState['hint'] = null;
  private hintT = 0;
  private everFlew = false;
  private lastStatus = 'playing';
  private fps = 60;

  constructor(container: HTMLElement, hudRoot: HTMLElement, opts: GameOptions) {
    this.test = opts.test;
    this.seed = opts.seed;
    this.renderer = new GameRenderer(container);
    this.input = new BrowserInput(this.renderer.renderer.domElement);
    this.hud = new Hud(hudRoot, {
      onStart: () => this.start(),
      onRestart: () => {
        this.newRun(this.test ? this.seed : (Math.random() * 1e6) | 0);
        this.start();
      },
      onResume: () => this.start(),
    });
    this.loop = new FixedLoop(T.simHz, (dt) => this.step(dt), (a, fdt) => this.frame(a, fdt));
    this.newRun(this.seed);

    document.addEventListener('pointerlockchange', () => {
      if (this.test) return;
      if (this.input.locked) {
        this.loop.paused = false;
        this.hud.showScreen('none');
      } else if (this.started && this.world.status === 'playing') {
        this.loop.paused = true;
        this.hud.showScreen('paused');
      }
    });

    document.addEventListener('pointerlockerror', () => {
      // Pointer lock refused (embedded preview, etc.): play without it.
      this.input.unlockedAim = true;
      this.loop.paused = false;
      this.hud.showScreen('none');
    });

    if (this.test) {
      this.input.enabled = false;
      this.started = true;
      this.hud.showScreen('none');
    } else {
      this.loop.paused = true;
      this.hud.showScreen('title');
    }
    this.loop.start();
  }

  newRun(seed: number) {
    this.seed = seed;
    this.world = new World(seed);
    this.renderer.setWorld(this.world);
    this.prevPos.copy(this.world.player.pos);
    this.renderPos.copy(this.world.player.pos);
    const f = this.input.frame;
    f.yaw = this.world.player.yaw;
    f.pitch = -0.15;
    this.testInput = { ...emptyInput(), yaw: this.world.player.yaw, pitch: -0.15 };
    this.everFlew = false;
    this.lastStatus = 'playing';
    this.world.drainEvents();
  }

  start() {
    this.started = true;
    if (this.test) {
      this.loop.paused = false;
      this.hud.showScreen('none');
      return;
    }
    this.input.requestLock();
  }

  get currentInput(): InputFrame {
    return this.test || !this.input.enabled ? this.testInput : this.input.poll();
  }

  /** One fixed simulation step. Public so the test API can single-step. */
  step(dt: number) {
    const w = this.world;
    this.prevPos.copy(w.player.pos);
    const input = this.currentInput;
    w.step(input, dt);
    if (input.prop) this.everFlew = true;
    this.handleEvents();
  }

  private handleEvents() {
    const events = this.world.drainEvents();
    this.renderer.onEvents(events);
    for (const ev of events) {
      switch (ev.type) {
        case 'rescue':
          this.hud.toast(this.world.allFreed ? 'All miners free — get to the extraction lift!' : 'Miner rescued!', 'good');
          break;
        case 'wave':
          this.hud.toast("Threat rising — they're burrowing out!", 'bad');
          break;
        case 'pickup':
          this.hud.toast('+1 Dynamite', 'good');
          break;
        case 'playerDie':
          if (ev.livesLeft > 0) this.hud.toast(`You went down! ${ev.livesLeft} ${ev.livesLeft === 1 ? 'life' : 'lives'} left`, 'bad');
          break;
      }
    }
    const st = this.world.status;
    if (st !== this.lastStatus) {
      this.lastStatus = st;
      if (st === 'won' || st === 'lost') {
        setTimeout(() => {
          if (!this.test) document.exitPointerLock?.();
          this.hud.showScreen(st, this.screenStats());
        }, st === 'lost' ? 1200 : 600);
      }
    }
  }

  screenStats(): ScreenStats {
    const w = this.world;
    return {
      time: w.time,
      minersFreed: w.minersFreed,
      minersTotal: w.cages.length,
      kills: w.stats.kills,
      blasts: w.stats.blasts,
      depth: Math.round(w.depthAt(w.player.pos.y)),
      seed: w.seed,
    };
  }

  private frame(alpha: number, frameDt: number) {
    this.fps = this.fps * 0.95 + (1 / Math.max(frameDt, 1e-3)) * 0.05;
    const p = this.world.player;
    this.renderPos.lerpVectors(this.prevPos, p.pos, this.loop.paused ? 1 : alpha);
    if (this.renderPos.distanceToSquared(p.pos) > 25) this.renderPos.copy(p.pos);
    const inp = this.test ? this.testInput : this.input.frame;
    this.renderer.render(frameDt, this.renderPos, inp.yaw, inp.pitch);
    this.hud.update(this.hudState(frameDt));
  }

  private hudState(dt: number): HudState {
    const w = this.world;
    const p = w.player;
    const d = w.director;
    this.hintT -= dt;
    if (this.hintT <= 0) {
      this.hintT = 0.25;
      this.hint = this.computeHint();
    }
    return {
      hp: Math.ceil(p.hp),
      maxHp: T.playerMaxHp,
      lives: p.lives,
      maxLives: T.playerLives,
      depth: Math.round(w.depthAt(p.pos.y)),
      depthProgress: 1 - p.pos.y / w.field.sizeY,
      ammo: p.ammo,
      reserve: p.reserve,
      reloading: p.reloadT > 0,
      reloadT: p.reloadT > 0 ? 1 - p.reloadT / T.gunReload : 0,
      dynamite: p.dynamite,
      threat: d.threat,
      threatLevel: d.level,
      threatProgress: d.progress,
      minersFreed: w.minersFreed,
      minersTotal: w.cages.length,
      allFreed: w.allFreed,
      hint: this.hint,
      aimingThrow: p.aimingThrow,
      hitMarker: p.hitMarker,
      hurtFlash: p.hurtFlash,
      propRpm: p.rpm,
      time: w.time,
    };
  }

  private computeHint(): HudState['hint'] {
    const w = this.world;
    const p = w.player;
    if (!p.alive) return null;
    if (!this.everFlew && w.time < 30) return { key: 'Space', text: 'Hold {key} to Fly — the prop needs a moment to spin up' };
    if (w.allFreed) return { key: '▼', text: '{key} Get to the extraction lift' };
    // Dirt blocking the way (below or ahead)?
    const dirs = [new THREE.Vector3(0, -1, 0), aimDir(p.yaw, 0)];
    for (const dir of dirs) {
      const h = raycast(w.field, p.pos, dir, 5);
      if (h && h.material === MAT.DIRT && p.dynamite > 0) return { key: 'RMB', text: 'Hold {key} to aim dynamite, release to blast the dirt' };
    }
    if (!p.grounded && p.vel.y < -7) return { key: 'Space', text: 'Tap {key} to Descend Slowly' };
    return null;
  }

  get debugStats() {
    return { fps: Math.round(this.fps), ...this.renderer.stats };
  }
}
