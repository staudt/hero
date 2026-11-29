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
import { Waypoints, type Waypoint } from './ui/waypoints';
import { CrystalCounter, LayerBadge, UpgradeScreen } from './ui/run-ui';
import { Sfx } from './audio/sfx';
import { Guide } from './guide';
import { biomeFor, ITEMS, LAYERS, Run, type Carry, type ItemId } from './sim/run';
import { COOLDOWN_RING_MIN, WEAPONS } from './sim/weapon-defs';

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
  private readonly waypoints: Waypoints;
  private wpList: Waypoint[] = [];
  private readonly badge: LayerBadge;
  private readonly upgrade: UpgradeScreen;
  run!: Run;
  readonly guide: Guide;
  readonly sfx: Sfx;
  private readonly crystals: CrystalCounter;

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
    this.waypoints = new Waypoints(hudRoot);
    this.badge = new LayerBadge(hudRoot);
    this.upgrade = new UpgradeScreen(hudRoot);
    this.guide = new Guide((text, tone) => this.hud.toast(text, tone));
    this.crystals = new CrystalCounter(hudRoot);
    this.sfx = new Sfx();
    // Browsers only allow audio after a user gesture
    const unlock = () => this.sfx.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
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

  /** Start a fresh dive at layer 1. */
  newRun(seed: number) {
    this.seed = seed;
    this.run = new Run(seed);
    this.guide.resetRun();
    this.upgrade?.hide();
    this.everFlew = false;
    this.loadLayer(0);
  }

  /** Build the World for a layer of the current run, optionally carrying the player over. */
  loadLayer(index: number, carry?: Carry) {
    const run = this.run;
    run.layerIndex = index;
    this.world = new World(run.layerSeed(index), { layerIndex: index, biome: run.biome, mods: run.mods, carry });
    this.renderer.setWorld(this.world);
    this.prevPos.copy(this.world.player.pos);
    this.renderPos.copy(this.world.player.pos);
    const f = this.input.frame;
    f.yaw = this.world.player.yaw;
    f.pitch = -0.15;
    this.testInput = { ...emptyInput(), yaw: this.world.player.yaw, pitch: -0.15 };
    this.lastStatus = 'playing';
    this.world.drainEvents();
    this.guide.setWorld(this.world);
    if (index > 0) this.sfx?.ui('layerStart');
    this.hud.toast(`Layer ${index + 1} / ${LAYERS} — ${run.biome.name}: find ${this.world.cages.length} trapped miners (follow the ! markers)`, 'info');
  }

  /** Choices offered on the current lift ride (empty when not choosing). */
  get pendingChoices() {
    return this.upgrade.open ? this.upgrade.choices : [];
  }

  /** Apply an upgrade and ride the lift down to the next layer. */
  chooseUpgrade(id: ItemId) {
    if (this.upgrade.open) {
      this.upgrade.pick(id); // routes back here via the screen callback
      return;
    }
    const w = this.world;
    this.run.addLayerStats({ time: w.time, kills: w.stats.kills, blasts: w.stats.blasts, rescued: w.minersFreed });
    this.run.pick(id);
    this.loadLayer(this.run.layerIndex + 1, w.carry());
    this.hud.toast(`${ITEMS[id].icon} ${ITEMS[id].name} — ${ITEMS[id].desc}`, 'good');
    this.sfx.ui('upgrade');
    this.start();
  }

  private beginLiftRide() {
    const run = this.run;
    if (!this.test) document.exitPointerLock?.();
    this.loop.paused = !this.test;
    this.rerolls = 0;
    this.showChoices();
  }

  private rerolls = 0;
  private frameCount = 0;
  /** Crystal cost of the next reroll on this lift ride (gets pricier each time). */
  get rerollCost() {
    return 10 + 5 * this.rerolls;
  }

  private showChoices() {
    const run = this.run;
    const choices = run.rollChoices();
    const nextBiome = biomeFor(run.layerIndex + 1);
    this.upgrade.show(
      choices,
      { layer: run.layerIndex + 1, layers: LAYERS, biome: nextBiome.name },
      run.items,
      (id) => this.chooseUpgrade(id),
      { cost: this.rerollCost, crystals: this.world.player.crystals, onReroll: () => this.rerollUpgrade() },
    );
  }

  /** Spend crystals to re-roll the 3 upgrade choices on the lift. Returns false if you can't afford it. */
  rerollUpgrade(): boolean {
    const p = this.world.player;
    if (!this.upgrade.open && this.pendingChoices.length === 0 && !this.test) return false;
    if (p.crystals < this.rerollCost) return false;
    p.crystals -= this.rerollCost;
    this.rerolls++;
    this.sfx.ui('click');
    this.showChoices();
    return true;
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
    this.guide.onEvents(events, this.currentYaw);
    const listener = { pos: this.world.player.pos, yaw: this.currentYaw };
    for (const ev of events) {
      this.sfx.onEvent(ev, listener);
      if (ev.type === 'rescue' && this.world.allFreed) this.sfx.ui('liftUnlocked');
      if (ev.type === 'status' && ev.status === 'lost') this.sfx.ui('runLost');
      if (ev.type === 'status' && ev.status === 'won' && this.run.isFinal) this.sfx.ui('runWon');
      switch (ev.type) {
        case 'playerDie':
          if (ev.livesLeft > 0) this.hud.toast(`You went down! ${ev.livesLeft} ${ev.livesLeft === 1 ? 'life' : 'lives'} left`, 'bad');
          break;
      }
    }
    const st = this.world.status;
    if (st !== this.lastStatus) {
      this.lastStatus = st;
      if (st === 'won' && !this.run.isFinal) {
        // Layer cleared: ride the lift down and pick an upgrade
        this.hud.toast('Layer cleared — lift descending…', 'good');
        if (this.test) this.beginLiftRide();
        else setTimeout(() => this.beginLiftRide(), 700);
      } else if (st === 'won' || st === 'lost') {
        setTimeout(() => {
          if (!this.test) document.exitPointerLock?.();
          this.hud.showScreen(st, this.screenStats());
        }, st === 'lost' ? 1200 : 600);
      }
    }
  }

  screenStats(): ScreenStats {
    const w = this.world;
    const r = this.run.stats;
    return {
      time: r.time + w.time,
      minersFreed: r.rescued + w.minersFreed,
      minersTotal: LAYERS * w.cages.length,
      kills: r.kills + w.stats.kills,
      blasts: r.blasts + w.stats.blasts,
      depth: Math.round(w.depthAt(w.player.pos.y)),
      seed: this.run.seed,
    };
  }

  private frame(alpha: number, frameDt: number) {
    this.fps = this.fps * 0.95 + (1 / Math.max(frameDt, 1e-3)) * 0.05;
    const p = this.world.player;
    if (!this.loop.paused && this.started && this.hud.screen === 'none') this.guide.update(frameDt, this.currentYaw);
    this.sfx.update(frameDt, {
      propRpm: p.alive ? p.rpm : 0,
      paused: this.loop.paused || this.hud.screen !== 'none',
      litDynamite: this.world.dynamites.map((d) => d.pos),
      listener: { pos: p.pos, yaw: this.currentYaw },
    });
    const scr = this.hud.screen;
    if ((this.frameCount++ & 31) === 0) this.crystals.anchorTo(document.querySelector('.hud-pips'));
    this.crystals.update(scr === 'none' || scr === 'paused' || this.upgrade.open, p.crystals);
    this.renderPos.lerpVectors(this.prevPos, p.pos, this.loop.paused ? 1 : alpha);
    if (this.renderPos.distanceToSquared(p.pos) > 25) this.renderPos.copy(p.pos);
    const inp = this.test ? this.testInput : this.input.frame;
    this.renderer.render(frameDt, this.renderPos, inp.yaw, inp.pitch);
    this.hud.update(this.hudState(frameDt));
    this.updateWaypoints();
    const s = this.hud.screen;
    this.badge.update(
      (s === 'none' || s === 'paused') && !this.upgrade.open,
      this.run.layerIndex,
      LAYERS,
      this.run.biome.name,
      this.run.items,
      ITEMS,
    );
  }

  private updateWaypoints() {
    const w = this.world;
    const list = this.wpList;
    list.length = 0;
    for (const c of w.cages) {
      if (c.freed) continue;
      list.push({ id: `cage${c.index}`, kind: 'cage', world: new THREE.Vector3(c.pos.x, c.pos.y + 3, c.pos.z), active: true });
    }
    list.push({ id: 'lift', kind: 'lift', world: new THREE.Vector3(w.lift.x, w.lift.y + 3.5, w.lift.z), active: w.allFreed });
    const s = this.hud.screen;
    this.waypoints.visible = s === 'none' || s === 'paused';
    this.waypoints.update(this.renderer.camera, list, w.player.pos);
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
      maxHp: p.maxHp,
      lives: p.lives,
      maxLives: T.playerLives,
      depth: Math.round(w.depthAt(p.pos.y)),
      depthProgress: 1 - p.pos.y / w.field.sizeY,
      weaponName: WEAPONS[p.weapon].name,
      weaponCooldown: WEAPONS[p.weapon].interval >= COOLDOWN_RING_MIN ? p.fireCd / (WEAPONS[p.weapon].interval / w.mods.fireRateMul) : 0,
      altName: 'Shockwave',
      altCooldown: Math.max(0, p.altCd / T.shockCooldown),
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
    const left = w.cages.length - w.minersFreed;
    if (p.pos.distanceTo(w.lift) < 9) {
      return { key: '!', text: `{key} Lift locked — free ${left} more trapped miner${left === 1 ? '' : 's'} first` };
    }
    // Dirt blocking the way (below or ahead)?
    const dirs = [new THREE.Vector3(0, -1, 0), aimDir(p.yaw, 0)];
    for (const dir of dirs) {
      const h = raycast(w.field, p.pos, dir, 5);
      if (h && h.material === MAT.DIRT && p.dynamite > 0) return { key: 'Q', text: 'Hold {key} to aim dynamite, release to blast the dirt' };
    }
    if (!p.grounded && p.vel.y < -7) return { key: 'Space', text: 'Tap {key} to Descend Slowly' };
    return this.guide.fallbackHint(this.currentYaw);
  }

  private get currentYaw() {
    return (this.test ? this.testInput : this.input.frame).yaw;
  }

  get debugStats() {
    return { fps: Math.round(this.fps), ...this.renderer.stats };
  }
}
