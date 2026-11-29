import type { GameEvent } from '../core/events';

/**
 * Procedural sound effects for HERO (Web Audio only: oscillators, filtered noise, envelopes).
 *
 * Design rules: restraint. Every sound is short, has a minimum interval, a little random
 * pitch/gain variation, and shares one global voice cap. Everything is a cheap no-op in Node
 * or before unlock() (no audio nodes are ever created before a user gesture).
 */

type V3 = { x: number; y: number; z: number };
export interface ListenerState {
  pos: V3;
  yaw: number;
}
export type UiKind = 'upgrade' | 'layerStart' | 'liftUnlocked' | 'click' | 'runWon' | 'runLost';
export interface SfxFrameState {
  propRpm: number;
  paused: boolean;
  litDynamite: V3[];
  listener: ListenerState;
}

const STORAGE_KEY = 'hero.muted';
const MASTER_GAIN = 0.5;
const MAX_VOICES = 16;
const STACK_WINDOW = 0.05; // never more than 2 identical sounds started within this window
const STACK_MAX = 2;
const FUSE_RANGE = 15;
const SILENT_SLEEP = 1.5; // seconds of silence before a continuous voice tears itself down

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const jitter = (amt: number) => 1 + rand(-amt, amt);
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const semis = (n: number) => Math.pow(2, n / 12);

// ---------------------------------------------------------------------------------------------
// Pure spatial helpers (exported for tests)
// ---------------------------------------------------------------------------------------------

/** Full within 6m, -12dB at 30m, silent beyond 60m. */
export function distanceGain(d: number): number {
  if (!(d > 6)) return 1;
  if (d >= 60) return 0;
  if (d <= 30) return Math.pow(10, ((-12 * (d - 6)) / 24) / 20);
  return 0.2512 * ((60 - d) / 30);
}

/** Stereo pan in [-0.8, 0.8] of a source relative to the listener (yaw 0 faces -Z, +yaw turns left). */
export function panFor(pos: V3, listener: ListenerState): number {
  const dx = pos.x - listener.pos.x;
  const dz = pos.z - listener.pos.z;
  const h = Math.hypot(dx, dz);
  if (h < 0.001) return 0;
  const rx = Math.cos(listener.yaw);
  const rz = -Math.sin(listener.yaw);
  const side = (dx * rx + dz * rz) / h;
  return clamp(side * Math.min(1, h / 4) * 0.8, -0.8, 0.8);
}

function dist3(a: V3, b: V3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

// ---------------------------------------------------------------------------------------------
// Voice: a short-lived group of nodes that disconnects itself when all its sources have ended.
// ---------------------------------------------------------------------------------------------

class Voice {
  readonly nodes: AudioNode[] = [];
  private sources: AudioScheduledSourceNode[] = [];
  private live = 0;
  closed = false;
  readonly out: GainNode;

  constructor(
    readonly ctx: AudioContext,
    private readonly noiseBuf: AudioBuffer,
    master: AudioNode,
    readonly key: string,
    readonly t0: number,
    readonly tEnd: number,
    readonly prio: number,
    gain: number,
    pan: number,
    private readonly onClose: (v: Voice) => void,
  ) {
    this.out = this.add(ctx.createGain());
    this.out.gain.value = gain;
    if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
      const p = this.add(ctx.createStereoPanner());
      p.pan.value = clamp(pan, -1, 1);
      this.out.connect(p);
      p.connect(master);
    } else {
      this.out.connect(master);
    }
  }

  add<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    return n;
  }

  gain(v = 1): GainNode {
    const g = this.add(this.ctx.createGain());
    g.gain.value = v;
    return g;
  }

  filter(type: BiquadFilterType, freq: number, q = 1): BiquadFilterNode {
    const f = this.add(this.ctx.createBiquadFilter());
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  private track(s: AudioScheduledSourceNode): void {
    this.add(s);
    this.sources.push(s);
    this.live++;
    s.onended = () => {
      if (--this.live <= 0) this.close();
    };
  }

  /** Oscillator running [t0, t1] into `dest`. Optional exponential glide to fEnd at t1. */
  tone(type: OscillatorType, f0: number, t0: number, t1: number, dest: AudioNode, fEnd?: number): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    if (fEnd !== undefined) o.frequency.exponentialRampToValueAtTime(Math.max(1, fEnd), t1);
    o.connect(dest);
    this.track(o);
    o.start(t0);
    o.stop(t1 + 0.02);
    return o;
  }

  /** White noise running [t0, t1] into `dest` (random offset into the shared buffer). */
  noise(t0: number, t1: number, dest: AudioNode): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    s.connect(dest);
    this.track(s);
    const maxOff = Math.max(0, this.noiseBuf.duration - (t1 - t0) - 0.01);
    s.start(t0, Math.random() * maxOff);
    s.stop(t1 + 0.02);
    return s;
  }

  /** Percussive envelope on a gain param. */
  env(g: GainNode, t0: number, peak: number, attack: number, decay: number): void {
    const p = g.gain;
    p.setValueAtTime(0.0001, t0);
    p.linearRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
    p.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  }

  /** A soft pitched note with its own envelope and optional lowpass, routed into `dest`. */
  note(
    type: OscillatorType,
    f: number,
    t0: number,
    dur: number,
    peak: number,
    attack: number,
    dest: AudioNode,
    fEnd?: number,
  ): void {
    const g = this.gain(0);
    this.env(g, t0, peak, attack, Math.max(0.02, dur - attack));
    g.connect(dest);
    this.tone(type, f, t0, t0 + dur, g, fEnd);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        /* already disconnected */
      }
    }
    this.onClose(this);
  }

  /** Cut the voice quickly (voice stealing). */
  kill(now: number): void {
    if (this.closed) return;
    try {
      this.out.gain.cancelScheduledValues(now);
      this.out.gain.setTargetAtTime(0, now, 0.01);
      for (const s of this.sources) s.stop(now + 0.06);
    } catch {
      this.close();
    }
    if (this.sources.length === 0) this.close();
  }
}

// ---------------------------------------------------------------------------------------------
// Continuous (looping) voices: propeller whir and shared fuse hiss.
// ---------------------------------------------------------------------------------------------

class LoopBed {
  nodes: AudioNode[] = [];
  sources: AudioScheduledSourceNode[] = [];
  silentFor = 0;
  constructor(readonly gain: GainNode) {
    this.nodes.push(gain);
  }
  add<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    return n;
  }
  src<T extends AudioScheduledSourceNode>(s: T): T {
    this.add(s);
    this.sources.push(s);
    return s;
  }
  dispose(): void {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* not started / already stopped */
      }
    }
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
  }
}

interface PropBed extends LoopBed {
  saw: OscillatorNode;
  lfo: OscillatorNode;
  noiseLp: BiquadFilterNode;
  sawLp: BiquadFilterNode;
}
interface FuseBed extends LoopBed {
  pan: StereoPannerNode | null;
  next: number;
}

// ---------------------------------------------------------------------------------------------
// Sfx
// ---------------------------------------------------------------------------------------------

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private _muted = false;

  private voices: Voice[] = [];
  private lastStart = new Map<string, number>();
  private recent = new Map<string, number[]>();

  private crystalStreak = 0;
  private lastCrystalAt = -10;

  private prop: PropBed | null = null;
  private fuse: FuseBed | null = null;

  constructor() {
    try {
      if (typeof localStorage !== 'undefined') this._muted = localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      /* storage unavailable */
    }
    try {
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('keydown', (e: KeyboardEvent) => {
          if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
          const tag = (e.target as { tagName?: string } | null)?.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA') return;
          this.toggleMute();
        });
      }
    } catch {
      /* no window */
    }
  }

  // ---- lifecycle ----------------------------------------------------------------------------

  /** Create/resume the AudioContext. Call from a user gesture. Safe to call repeatedly. */
  unlock(): void {
    try {
      if (!this.ctx) {
        const g = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
        const Ctor = g.AudioContext ?? g.webkitAudioContext;
        if (!Ctor) return;
        const ctx = new Ctor();
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 12;
        comp.ratio.value = 6;
        comp.attack.value = 0.004;
        comp.release.value = 0.2;
        const master = ctx.createGain();
        master.gain.value = this._muted ? 0 : MASTER_GAIN;
        master.connect(comp);
        comp.connect(ctx.destination);

        const len = Math.max(1, Math.floor(ctx.sampleRate * 2));
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

        this.ctx = ctx;
        this.master = master;
        this.noiseBuf = buf;
      }
      if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
        const r = this.ctx.resume() as Promise<void> | undefined;
        if (r && typeof r.catch === 'function') r.catch(() => {});
      }
    } catch {
      /* audio unavailable: stay silent */
    }
  }

  get muted(): boolean {
    return this._muted;
  }

  setMuted(m: boolean): void {
    this._muted = m;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, m ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
    try {
      if (this.ctx && this.master) {
        this.master.gain.setTargetAtTime(m ? 0 : MASTER_GAIN, this.ctx.currentTime, 0.02);
      }
    } catch {
      /* ignore */
    }
  }

  toggleMute(): void {
    this.setMuted(!this._muted);
  }

  /** Number of currently live one-shot voices (for debugging/tests). */
  get activeVoices(): number {
    return this.voices.length;
  }

  private get ready(): boolean {
    return !!this.ctx && !!this.master && !!this.noiseBuf && !this._muted && this.ctx.state === 'running';
  }

  // ---- voice management ---------------------------------------------------------------------

  /**
   * Admission control: per-key minimum interval, "max 2 identical within 50ms", and the global
   * voice cap (steals the lowest-priority/oldest voice, or drops the newcomer if it is the weakest).
   */
  private voice(key: string, minInterval: number, prio: number, dur: number, gain: number, pan = 0): Voice | null {
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    // Safety net: force-close voices whose onended never arrived.
    for (const v of this.voices.slice()) if (now > v.tEnd + 1) v.close();

    const last = this.lastStart.get(key);
    if (last !== undefined && now - last < minInterval) return null;
    const rec = (this.recent.get(key) ?? []).filter((t) => now - t < STACK_WINDOW);
    if (rec.length >= STACK_MAX) {
      this.recent.set(key, rec);
      return null;
    }

    if (this.voices.length >= MAX_VOICES) {
      let victim = this.voices[0];
      for (const v of this.voices) {
        if (v.prio < victim.prio || (v.prio === victim.prio && v.t0 < victim.t0)) victim = v;
      }
      if (victim.prio > prio) return null; // newcomer is the weakest
      victim.kill(now);
      this.voices = this.voices.filter((v) => v !== victim);
    }

    rec.push(now);
    this.recent.set(key, rec);
    this.lastStart.set(key, now);

    const v = new Voice(ctx, this.noiseBuf!, this.master!, key, now, now + dur, prio, gain, pan, (c) => {
      const i = this.voices.indexOf(c);
      if (i >= 0) this.voices.splice(i, 1);
    });
    this.voices.push(v);
    return v;
  }

  /** Distance gain + pan for a world position; null when inaudible. */
  private spatial(pos: V3, l: ListenerState): { gain: number; pan: number } | null {
    const d = dist3(pos, l.pos);
    if (!Number.isFinite(d)) return null;
    const gain = distanceGain(d);
    if (gain < 0.01) return null;
    return { gain, pan: panFor(pos, l) };
  }

  // ---- public API ---------------------------------------------------------------------------

  onEvent(ev: GameEvent, listener: ListenerState): void {
    if (!this.ready) return;
    try {
      switch (ev.type) {
        case 'shot':
          // Only the player's own shots (muzzle is near the hero).
          if (dist3(ev.from, listener.pos) < 8) this.playShot();
          break;
        case 'impact':
          if (ev.kind === 'flesh') this.playFlesh(ev.pos, listener);
          break;
        case 'blast':
          this.playBlast(ev.pos, listener);
          break;
        case 'throw':
          this.playThrow();
          break;
        case 'shockwave':
          this.playShockwave(ev.hits > 0);
          break;
        case 'enemyDie':
          this.playEnemyDie(ev.kind, ev.pos, listener);
          break;
        case 'enemySpawn':
          if (ev.burrow) this.playBurrow(ev.pos, listener);
          break;
        case 'playerHurt':
          this.playHurt();
          break;
        case 'playerDie':
          this.playDie();
          break;
        case 'rescue':
          this.playRescue();
          break;
        case 'pickup':
          this.playPickup(ev.kind);
          break;
        case 'wave':
          this.playWave();
          break;
        default:
          break; // carve, drop, enemyHurt, status (handled via ui()), ...
      }
    } catch {
      /* never let audio break the game */
    }
  }

  ui(kind: UiKind): void {
    if (!this.ready) return;
    try {
      switch (kind) {
        case 'upgrade':
          return this.playUpgrade();
        case 'layerStart':
          return this.playLayerStart();
        case 'liftUnlocked':
          return this.playLiftUnlocked();
        case 'click':
          return this.playClick();
        case 'runWon':
          return this.playRunWon();
        case 'runLost':
          return this.playRunLost();
      }
    } catch {
      /* ignore */
    }
  }

  update(dt: number, s: SfxFrameState): void {
    if (!this.ctx || !this.master) return;
    try {
      const active = this.ready && !s.paused;
      this.updateProp(dt, active ? s.propRpm : 0);
      this.updateFuse(dt, active ? s.litDynamite : [], s.listener);
    } catch {
      /* ignore */
    }
  }

  // ---- one-shots ----------------------------------------------------------------------------

  /** ~60ms soft "pft/tick". Sits ~-18dB under the blast. */
  private playShot(): void {
    const vp = jitter(0.08);
    const v = this.voice('shot', 0.05, 1, 0.1, 0.12 * jitter(0.15));
    if (!v) return;
    const t = v.t0;
    const lp = v.filter('lowpass', 2400 * vp, 0.7);
    const ng = v.gain(0);
    v.env(ng, t, 1, 0.002, 0.045);
    v.noise(t, t + 0.06, lp);
    lp.connect(ng);
    ng.connect(v.out);
    const cl = v.filter('lowpass', 1800, 0.7);
    cl.connect(v.out);
    v.note('triangle', 540 * vp, t, 0.035, 0.5, 0.001, cl, 190 * vp);
  }

  private playFlesh(pos: V3, l: ListenerState): void {
    const sp = this.spatial(pos, l);
    if (!sp) return;
    const v = this.voice('impact', 0.08, 1, 0.09, 0.13 * sp.gain * jitter(0.15), sp.pan);
    if (!v) return;
    const t = v.t0;
    const bp = v.filter('bandpass', 900 * jitter(0.15), 4);
    const g = v.gain(0);
    v.env(g, t, 1, 0.002, 0.035);
    v.noise(t, t + 0.05, bp);
    bp.connect(g);
    g.connect(v.out);
    v.note('sine', 190 * jitter(0.1), t, 0.04, 0.4, 0.001, v.out, 90);
  }

  /** The hero sound: boom + crack + rumble tail. */
  private playBlast(pos: V3, l: ListenerState): void {
    const sp = this.spatial(pos, l);
    if (!sp) return;
    const v = this.voice('blast', 0.04, 6, 1.6, sp.gain, sp.pan);
    if (!v) return;
    const t = v.t0;
    const vp = jitter(0.05);
    // boom: pitch drop 120 -> 40 over 0.4s
    const bg = v.gain(0);
    v.env(bg, t, 0.9, 0.006, 0.7);
    bg.connect(v.out);
    v.tone('sine', 120 * vp, t, t + 0.4, bg, 40 * vp);
    // add body: a quieter triangle an octave up
    const tg = v.gain(0);
    v.env(tg, t, 0.22, 0.004, 0.25);
    tg.connect(v.out);
    v.tone('triangle', 240 * vp, t, t + 0.3, tg, 80 * vp);
    // crack
    const cl = v.filter('lowpass', 5200, 0.7);
    const cg = v.gain(0);
    v.env(cg, t, 0.5, 0.002, 0.13);
    v.noise(t, t + 0.16, cl);
    cl.connect(cg);
    cg.connect(v.out);
    // rumble tail (1.2s) through a sweeping lowpass
    const rl = v.filter('lowpass', 420, 0.8);
    rl.frequency.setValueAtTime(420, t);
    rl.frequency.exponentialRampToValueAtTime(110, t + 1.3);
    const rg = v.gain(0);
    v.env(rg, t, 0.5, 0.04, 1.2);
    v.noise(t, t + 1.3, rl);
    rl.connect(rg);
    rg.connect(v.out);
  }

  private playThrow(): void {
    const v = this.voice('throw', 0.1, 3, 0.35, 0.16 * jitter(0.15));
    if (!v) return;
    const t = v.t0;
    const bp = v.filter('bandpass', 400, 1.2);
    bp.frequency.setValueAtTime(400 * jitter(0.1), t);
    bp.frequency.exponentialRampToValueAtTime(1300 * jitter(0.1), t + 0.25);
    const g = v.gain(0);
    v.env(g, t, 1, 0.07, 0.2);
    v.noise(t, t + 0.3, bp);
    bp.connect(g);
    g.connect(v.out);
  }

  /** "thoomp-whoosh": low thump + rising bandpassed noise. */
  private playShockwave(hit: boolean): void {
    const v = this.voice('shockwave', 0.2, 4, 0.55, 0.55 * jitter(0.08));
    if (!v) return;
    const t = v.t0;
    const vp = jitter(0.06);
    const tg = v.gain(0);
    v.env(tg, t, 0.75, 0.004, 0.2);
    tg.connect(v.out);
    v.tone('sine', 115 * vp, t, t + 0.18, tg, 42 * vp);

    const f0 = hit ? 650 : 450;
    const f1 = hit ? 3000 : 1900;
    const bp = v.filter('bandpass', f0 * vp, 1.6);
    bp.frequency.setValueAtTime(f0 * vp, t + 0.02);
    bp.frequency.exponentialRampToValueAtTime(f1 * vp, t + 0.38);
    const wg = v.gain(0);
    v.env(wg, t + 0.02, hit ? 0.5 : 0.36, 0.08, 0.28);
    v.noise(t + 0.02, t + 0.4, bp);
    bp.connect(wg);
    wg.connect(v.out);
    if (hit) {
      const hp = v.filter('highpass', 3500, 0.7);
      const hg = v.gain(0);
      v.env(hg, t + 0.05, 0.12, 0.01, 0.1);
      v.noise(t + 0.05, t + 0.18, hp);
      hp.connect(hg);
      hg.connect(v.out);
    }
  }

  private playEnemyDie(kind: string, pos: V3, l: ListenerState): void {
    const sp = this.spatial(pos, l);
    if (!sp) return;
    const v = this.voice('enemyDie', 0.06, 3, 0.26, 0.45 * sp.gain, sp.pan);
    if (!v) return;
    const t = v.t0;
    const base = (kind === 'spider' ? 650 : kind === 'bat' ? 1500 : 1000) * jitter(0.12);
    // crunchy crack
    const b1 = v.filter('bandpass', base * 1.5, 6);
    const g1 = v.gain(0);
    v.env(g1, t, 0.6, 0.002, 0.05);
    v.noise(t, t + 0.07, b1);
    b1.connect(g1);
    g1.connect(v.out);
    // squelch: resonant sweep downward
    const b2 = v.filter('bandpass', base, 9);
    b2.frequency.setValueAtTime(base, t + 0.015);
    b2.frequency.exponentialRampToValueAtTime(base * 0.4, t + 0.2);
    const g2 = v.gain(0);
    v.env(g2, t + 0.015, 0.5, 0.01, 0.16);
    v.noise(t + 0.015, t + 0.22, b2);
    b2.connect(g2);
    g2.connect(v.out);
  }

  /** Low gravelly crumble when something burrows out of the rock nearby. */
  private playBurrow(pos: V3, l: ListenerState): void {
    const d = dist3(pos, l.pos);
    if (!(d <= 25)) return;
    const v = this.voice('burrow', 0.25, 2, 0.7, 0.16 * (1 - d / 25) * jitter(0.2), panFor(pos, l));
    if (!v) return;
    const t = v.t0;
    const lp = v.filter('lowpass', 380 * jitter(0.15), 1.2);
    const g = v.gain(0);
    // gravelly: random stepped amplitude
    g.gain.setValueAtTime(0.0001, t);
    const steps = 14;
    for (let i = 0; i < steps; i++) {
      const ti = t + 0.02 + (i / steps) * 0.5;
      const env = Math.sin((Math.PI * (i + 0.5)) / steps);
      g.gain.setValueAtTime(Math.max(0.0002, env * rand(0.25, 1)), ti);
    }
    g.gain.setValueAtTime(0.0001, t + 0.56);
    v.noise(t, t + 0.6, lp);
    lp.connect(g);
    g.connect(v.out);
  }

  /** Dull, muffled thud. */
  private playHurt(): void {
    const v = this.voice('playerHurt', 0.3, 5, 0.35, 0.5 * jitter(0.08));
    if (!v) return;
    const t = v.t0;
    const sg = v.gain(0);
    v.env(sg, t, 0.8, 0.004, 0.2);
    sg.connect(v.out);
    v.tone('sine', 95, t, t + 0.14, sg, 52);
    const lp = v.filter('lowpass', 260, 0.7);
    const ng = v.gain(0);
    v.env(ng, t, 0.5, 0.004, 0.13);
    v.noise(t, t + 0.16, lp);
    lp.connect(ng);
    ng.connect(v.out);
  }

  /** Descending sad two-tone. */
  private playDie(): void {
    const v = this.voice('playerDie', 1, 5, 1.3, 0.3);
    if (!v) return;
    const t = v.t0;
    const lp = v.filter('lowpass', 1400, 0.7);
    lp.connect(v.out);
    v.note('triangle', 392, t, 0.4, 0.8, 0.02, lp, 380);
    v.note('triangle', 311, t + 0.32, 0.9, 0.8, 0.03, lp, 262);
    v.note('sine', 196, t + 0.32, 0.9, 0.5, 0.03, lp, 131);
  }

  /** Warm major arpeggio, gentle attack. */
  private playRescue(): void {
    const v = this.voice('rescue', 0.3, 5, 1.5, 0.22);
    if (!v) return;
    const t = v.t0;
    const lp = v.filter('lowpass', 3200, 0.5);
    lp.connect(v.out);
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((f, i) => {
      const at = t + i * 0.11;
      v.note('sine', f, at, 0.85, 0.8, 0.025, lp);
      v.note('triangle', f * 2, at, 0.6, 0.12, 0.03, lp);
    });
  }

  private playPickup(kind: 'dynamite' | 'health' | 'crystal'): void {
    if (kind === 'crystal') {
      const now = this.ctx!.currentTime;
      const v = this.voice('crystal', 0.03, 2, 0.3, 0.14 * jitter(0.1));
      if (!v) return;
      if (now - this.lastCrystalAt <= 1.5) this.crystalStreak = Math.min(12, this.crystalStreak + 1);
      else this.crystalStreak = 0;
      this.lastCrystalAt = now;
      const f = 1175 * semis(this.crystalStreak);
      const t = v.t0;
      v.note('sine', f, t, 0.22, 1, 0.001, v.out);
      v.note('sine', f * 2.76, t, 0.1, 0.35, 0.001, v.out); // inharmonic partial = glassy
      return;
    }
    if (kind === 'health') {
      const v = this.voice('health', 0.3, 3, 0.5, 0.2);
      if (!v) return;
      const t = v.t0;
      v.note('sine', 440, t, 0.25, 0.8, 0.01, v.out);
      v.note('sine', 587.33, t + 0.09, 0.32, 0.8, 0.01, v.out);
      return;
    }
    // dynamite: short metallic clack
    const v = this.voice('dynPickup', 0.1, 3, 0.15, 0.2 * jitter(0.1));
    if (!v) return;
    const t = v.t0;
    const hp = v.filter('highpass', 2500, 0.8);
    const ng = v.gain(0);
    v.env(ng, t, 0.7, 0.001, 0.025);
    v.noise(t, t + 0.04, hp);
    hp.connect(ng);
    ng.connect(v.out);
    v.note('triangle', 1900, t, 0.06, 0.4, 0.001, v.out);
    v.note('triangle', 2650, t + 0.012, 0.05, 0.3, 0.001, v.out);
    v.note('sine', 300, t, 0.04, 0.4, 0.001, v.out, 150);
  }

  /** Ominous low horn/rumble swell (~1.5s). */
  private playWave(): void {
    const v = this.voice('wave', 3, 4, 1.8, 0.3);
    if (!v) return;
    const t = v.t0;
    const lp = v.filter('lowpass', 180, 1.2);
    lp.frequency.setValueAtTime(180, t);
    lp.frequency.linearRampToValueAtTime(520, t + 0.75);
    lp.frequency.linearRampToValueAtTime(160, t + 1.6);
    const g = v.gain(0);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.8, t + 0.75);
    g.gain.linearRampToValueAtTime(0.0001, t + 1.6);
    lp.connect(g);
    g.connect(v.out);
    v.tone('sawtooth', 55, t, t + 1.6, lp, 52);
    v.tone('sawtooth', 82.8, t, t + 1.6, lp, 78); // slightly sour fifth
    const nl = v.filter('lowpass', 140, 0.7);
    const ng = v.gain(0);
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.linearRampToValueAtTime(0.5, t + 0.8);
    ng.gain.linearRampToValueAtTime(0.0001, t + 1.7);
    v.noise(t, t + 1.7, nl);
    nl.connect(ng);
    ng.connect(v.out);
  }

  // ---- UI sounds ----------------------------------------------------------------------------

  private playUpgrade(): void {
    const v = this.voice('ui:upgrade', 0.1, 4, 1, 0.24);
    if (!v) return;
    const t = v.t0;
    const lp = v.filter('lowpass', 4500, 0.5);
    lp.connect(v.out);
    v.note('sine', 880, t, 0.5, 0.8, 0.008, lp);
    v.note('sine', 1318.5, t + 0.08, 0.7, 0.8, 0.008, lp);
    v.note('triangle', 2637, t + 0.08, 0.3, 0.12, 0.005, lp);
  }

  private playLayerStart(): void {
    const v = this.voice('ui:layerStart', 0.5, 4, 1.4, 0.2);
    if (!v) return;
    const t = v.t0;
    const lp = v.filter('lowpass', 1200, 0.5);
    lp.connect(v.out);
    v.note('sine', 261.63, t, 0.8, 0.8, 0.02, lp);
    v.note('sine', 196, t + 0.32, 1, 0.8, 0.02, lp);
    v.note('triangle', 392, t, 0.5, 0.15, 0.02, lp);
  }

  private playLiftUnlocked(): void {
    const v = this.voice('ui:liftUnlocked', 0.5, 4, 1, 0.22);
    if (!v) return;
    const t = v.t0;
    const lp = v.filter('lowpass', 5000, 0.5);
    lp.connect(v.out);
    [783.99, 1046.5, 1318.5].forEach((f, i) => {
      const last = i === 2;
      v.note('triangle', f, t + i * 0.1, last ? 0.55 : 0.22, 0.8, 0.01, lp);
      v.note('sine', f * 2, t + i * 0.1, last ? 0.4 : 0.15, 0.12, 0.01, lp);
    });
  }

  private playClick(): void {
    const v = this.voice('ui:click', 0.04, 3, 0.05, 0.1 * jitter(0.1));
    if (!v) return;
    v.note('sine', 1800 * jitter(0.05), v.t0, 0.025, 1, 0.001, v.out, 1200);
  }

  private playRunWon(): void {
    const v = this.voice('ui:runWon', 1, 5, 1.6, 0.24);
    if (!v) return;
    const t = v.t0;
    const lp = v.filter('lowpass', 5000, 0.5);
    lp.connect(v.out);
    [523.25, 659.25, 783.99].forEach((f, i) => v.note('triangle', f, t + i * 0.12, 0.28, 0.8, 0.01, lp));
    // final chord
    const tc = t + 0.36;
    [1046.5, 1318.5, 1568].forEach((f) => v.note('triangle', f, tc, 0.9, 0.5, 0.015, lp));
    v.note('sine', 523.25, tc, 0.9, 0.5, 0.015, lp);
  }

  private playRunLost(): void {
    const v = this.voice('ui:runLost', 1, 5, 1.8, 0.25);
    if (!v) return;
    const t = v.t0;
    const lp = v.filter('lowpass', 700, 0.7);
    lp.connect(v.out);
    [220, 196, 165, 130.8].forEach((f, i) => {
      const last = i === 3;
      v.note('sawtooth', f, t + i * 0.3, last ? 0.8 : 0.34, 0.7, 0.03, lp, f * 0.97);
    });
  }

  // ---- continuous sounds --------------------------------------------------------------------

  private makeLoopNoise(bed: LoopBed, dest: AudioNode): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noiseBuf!;
    s.loop = true;
    s.connect(dest);
    bed.src(s);
    s.start(this.ctx!.currentTime, Math.random() * 0.5);
    return s;
  }

  private updateProp(dt: number, rpmIn: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const r = clamp(Number.isFinite(rpmIn) ? rpmIn : 0, 0, 1);
    const on = r > 0.05;

    if (!on) {
      const p = this.prop;
      if (p) {
        p.gain.gain.setTargetAtTime(0, now, 0.05);
        p.silentFor += dt;
        if (p.silentFor > SILENT_SLEEP) {
          p.dispose();
          this.prop = null;
        }
      }
      return;
    }

    let p = this.prop;
    if (!p) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(this.master!);
      const bed = new LoopBed(gain) as PropBed;
      const trem = bed.add(ctx.createGain());
      trem.gain.value = 0.8;
      trem.connect(gain);
      bed.noiseLp = bed.add(ctx.createBiquadFilter());
      bed.noiseLp.type = 'lowpass';
      bed.noiseLp.frequency.value = 500;
      bed.noiseLp.Q.value = 0.7;
      const ng = bed.add(ctx.createGain());
      ng.gain.value = 0.7;
      bed.noiseLp.connect(ng);
      ng.connect(trem);
      this.makeLoopNoise(bed, bed.noiseLp);

      bed.sawLp = bed.add(ctx.createBiquadFilter());
      bed.sawLp.type = 'lowpass';
      bed.sawLp.frequency.value = 350;
      bed.sawLp.Q.value = 0.5;
      const sg = bed.add(ctx.createGain());
      sg.gain.value = 0.35;
      bed.sawLp.connect(sg);
      sg.connect(trem);
      bed.saw = bed.src(ctx.createOscillator());
      bed.saw.type = 'sawtooth';
      bed.saw.frequency.value = 60;
      bed.saw.connect(bed.sawLp);
      bed.saw.start(now);

      // tremolo at blade rate
      bed.lfo = bed.src(ctx.createOscillator());
      bed.lfo.type = 'sine';
      bed.lfo.frequency.value = 12;
      const depth = bed.add(ctx.createGain());
      depth.gain.value = 0.2;
      bed.lfo.connect(depth);
      depth.connect(trem.gain);
      bed.lfo.start(now);
      p = bed;
      this.prop = p;
    }
    p.silentFor = 0;
    p.saw.frequency.setTargetAtTime(60 + 50 * r, now, 0.1);
    p.lfo.frequency.setTargetAtTime(8 + 14 * r, now, 0.1);
    p.noiseLp.frequency.setTargetAtTime(300 + 700 * r, now, 0.1);
    // max ~ -24 dB (0.063), gain ~ rpm^1.5
    p.gain.gain.setTargetAtTime(0.063 * Math.pow(r, 1.5), now, 0.12);
  }

  private updateFuse(dt: number, lit: V3[], l: ListenerState): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    let nearest: V3 | null = null;
    let nd = FUSE_RANGE;
    for (const d of lit) {
      const dd = dist3(d, l.pos);
      if (dd < nd) {
        nd = dd;
        nearest = d;
      }
    }

    if (!nearest) {
      const f = this.fuse;
      if (f) {
        f.gain.gain.setTargetAtTime(0, now, 0.05);
        f.silentFor += dt;
        if (f.silentFor > SILENT_SLEEP) {
          f.dispose();
          this.fuse = null;
        }
      }
      return;
    }

    let f = this.fuse;
    if (!f) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const bed = new LoopBed(gain) as FuseBed;
      bed.pan = typeof ctx.createStereoPanner === 'function' ? bed.add(ctx.createStereoPanner()) : null;
      if (bed.pan) {
        gain.connect(bed.pan);
        bed.pan.connect(this.master!);
      } else {
        gain.connect(this.master!);
      }
      const hp = bed.add(ctx.createBiquadFilter());
      hp.type = 'highpass';
      hp.frequency.value = 2800;
      const bp = bed.add(ctx.createBiquadFilter());
      bp.type = 'bandpass';
      bp.frequency.value = 5200;
      bp.Q.value = 0.6;
      hp.connect(bp);
      bp.connect(gain);
      this.makeLoopNoise(bed, hp);
      bed.next = 0;
      f = bed;
      this.fuse = f;
    }
    f.silentFor = 0;
    const base = 0.07 * Math.pow(1 - nd / FUSE_RANGE, 1.2);
    f.next -= dt;
    if (f.next <= 0) {
      f.next = rand(0.03, 0.09);
      f.gain.gain.setTargetAtTime(base * rand(0.2, 1.2), now, 0.015); // crackle
    }
    if (f.pan) f.pan.pan.setTargetAtTime(panFor(nearest, l), now, 0.05);
  }
}
