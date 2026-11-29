import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameEvent } from '../../src/core/events';
import { Sfx, distanceGain, panFor } from '../../src/audio/sfx';

const P = { x: 0, y: 0, z: 0 };
const NEAR = { x: 2, y: 0, z: -3 };
const LISTENER = { pos: P, yaw: 0 };

const ALL_EVENTS: GameEvent[] = [
  { type: 'shot', from: P, to: NEAR, hit: 'enemy' },
  { type: 'impact', pos: NEAR, normal: P, kind: 'flesh' },
  { type: 'impact', pos: NEAR, normal: P, kind: 'terrain' },
  { type: 'carve', min: [0, 0, 0], max: [1, 1, 1] },
  { type: 'blast', pos: NEAR, radius: 4, dirt: 3, rock: 1 },
  { type: 'throw', id: 1 },
  { type: 'enemySpawn', id: 1, kind: 'spider', pos: NEAR, burrow: true },
  { type: 'enemySpawn', id: 2, kind: 'bat', pos: NEAR, burrow: false },
  { type: 'enemyHurt', id: 1, pos: NEAR },
  { type: 'enemyDie', id: 1, kind: 'spider', pos: NEAR },
  { type: 'enemyDie', id: 2, kind: 'bat', pos: NEAR },
  { type: 'playerHurt', amount: 1, from: NEAR },
  { type: 'playerDie', livesLeft: 1 },
  { type: 'rescue', index: 0, pos: NEAR },
  { type: 'pickup', kind: 'crystal', pos: NEAR, amount: 1 },
  { type: 'pickup', kind: 'health', pos: NEAR, amount: 1 },
  { type: 'pickup', kind: 'dynamite', pos: NEAR, amount: 1 },
  { type: 'drop', id: 1, kind: 'crystal', pos: NEAR },
  { type: 'wave', level: 1, count: 5 },
  { type: 'shockwave', pos: P, dir: { x: 0, y: 0, z: -1 }, radius: 5, hits: 0 },
  { type: 'shockwave', pos: P, dir: { x: 0, y: 0, z: -1 }, radius: 5, hits: 2 },
  { type: 'status', status: 'won' },
  { type: 'status', status: 'lost' },
  { type: 'status', status: 'playing' },
];
const UI_KINDS = ['upgrade', 'layerStart', 'liftUnlocked', 'click', 'runWon', 'runLost'] as const;
const FRAME = { propRpm: 1, paused: false, litDynamite: [{ x: 1, y: 0, z: -2 }], listener: LISTENER };

function exerciseAll(sfx: Sfx) {
  for (const ev of ALL_EVENTS) sfx.onEvent(ev, LISTENER);
  for (const k of UI_KINDS) sfx.ui(k);
  sfx.update(0.016, FRAME);
  sfx.update(0.016, { ...FRAME, paused: true });
  sfx.update(0.016, { propRpm: 0, paused: false, litDynamite: [], listener: LISTENER });
}

// ---- minimal fake Web Audio ----------------------------------------------------------------

class FakeParam {
  value = 0;
  setValueAtTime() {}
  linearRampToValueAtTime() {}
  exponentialRampToValueAtTime() {}
  setTargetAtTime() {}
  cancelScheduledValues() {}
}
class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  Q = new FakeParam();
  pan = new FakeParam();
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  type = '';
  loop = false;
  buffer: unknown = null;
  onended: (() => void) | null = null;
  connected = true;
  started = false;
  connect() {}
  disconnect() {
    this.connected = false;
  }
  start() {
    this.started = true;
  }
  stop() {}
}
const created: FakeNode[] = [];
class FakeAudioContext {
  currentTime = 0;
  sampleRate = 8000;
  state = 'running';
  destination = new FakeNode();
  private mk(): FakeNode {
    const n = new FakeNode();
    created.push(n);
    return n;
  }
  createGain() {
    return this.mk();
  }
  createOscillator() {
    return this.mk();
  }
  createBufferSource() {
    return this.mk();
  }
  createBiquadFilter() {
    return this.mk();
  }
  createDynamicsCompressor() {
    return this.mk();
  }
  createStereoPanner() {
    return this.mk();
  }
  createBuffer(_c: number, len: number) {
    const d = new Float32Array(len);
    return { duration: len / 8000, getChannelData: () => d };
  }
  resume() {
    return Promise.resolve();
  }
}
let lastCtx: FakeAudioContext | null = null;
class TrackedCtx extends FakeAudioContext {
  constructor() {
    super();
    lastCtx = this;
  }
}
const finishAll = () => {
  for (const n of created) if (n.started && n.onended) n.onended();
};

afterEach(() => {
  vi.unstubAllGlobals();
  created.length = 0;
  lastCtx = null;
});

describe('Sfx without audio (node)', () => {
  it('never throws before unlock, whatever is called', () => {
    const sfx = new Sfx();
    expect(() => exerciseAll(sfx)).not.toThrow();
    expect(() => sfx.unlock()).not.toThrow(); // no AudioContext in node
    expect(() => exerciseAll(sfx)).not.toThrow();
    expect(sfx.activeVoices).toBe(0);
  });

  it('mute toggling persists safely with no localStorage', () => {
    vi.stubGlobal('localStorage', undefined);
    const sfx = new Sfx();
    expect(sfx.muted).toBe(false);
    expect(() => sfx.setMuted(true)).not.toThrow();
    expect(sfx.muted).toBe(true);
    sfx.toggleMute();
    expect(sfx.muted).toBe(false);
  });

  it('persists mute to localStorage and survives a throwing storage', () => {
    const store: Record<string, string> = {};
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => void (store[k] = v),
    });
    const a = new Sfx();
    a.setMuted(true);
    expect(store['hero.muted']).toBe('1');
    expect(new Sfx().muted).toBe(true);
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect(() => new Sfx().setMuted(false)).not.toThrow();
  });

  it('binds KeyM to toggle mute', () => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    vi.stubGlobal('localStorage', undefined);
    const sfx = new Sfx();
    win.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyM' }));
    expect(sfx.muted).toBe(true);
    win.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyX' }));
    expect(sfx.muted).toBe(true);
  });
});

describe('spatial helpers', () => {
  it('attenuates per spec', () => {
    expect(distanceGain(0)).toBe(1);
    expect(distanceGain(6)).toBe(1);
    expect(20 * Math.log10(distanceGain(30))).toBeCloseTo(-12, 1);
    expect(distanceGain(60)).toBe(0);
    expect(distanceGain(100)).toBe(0);
    expect(distanceGain(18)).toBeLessThan(1);
    expect(distanceGain(18)).toBeGreaterThan(distanceGain(30));
  });
  it('pans relative to yaw (yaw 0 faces -Z)', () => {
    expect(panFor({ x: 10, y: 0, z: 0 }, LISTENER)).toBeGreaterThan(0.5);
    expect(panFor({ x: -10, y: 0, z: 0 }, LISTENER)).toBeLessThan(-0.5);
    expect(Math.abs(panFor({ x: 0, y: 0, z: -10 }, LISTENER))).toBeLessThan(0.01);
    // facing -X (yaw = +90deg): the +X side is now behind, -Z is on the right
    expect(panFor({ x: 0, y: 0, z: -10 }, { pos: P, yaw: Math.PI / 2 })).toBeGreaterThan(0.5);
  });
});

describe('Sfx with a fake AudioContext', () => {
  const setup = () => {
    vi.stubGlobal('AudioContext', TrackedCtx);
    vi.stubGlobal('localStorage', undefined);
    const sfx = new Sfx();
    sfx.unlock();
    return sfx;
  };

  it('creates no nodes before unlock', () => {
    vi.stubGlobal('AudioContext', TrackedCtx);
    const sfx = new Sfx();
    exerciseAll(sfx);
    expect(created.length).toBe(0);
  });

  it('exercises every event/ui/update without throwing and cleans up', () => {
    const sfx = setup();
    expect(() => exerciseAll(sfx)).not.toThrow();
    expect(sfx.activeVoices).toBeGreaterThan(0);
    finishAll();
    expect(sfx.activeVoices).toBe(0);
  });

  it('rate limits shots fired in the same tick', () => {
    const sfx = setup();
    const ev: GameEvent = { type: 'shot', from: P, to: NEAR, hit: 'none' };
    for (let i = 0; i < 50; i++) sfx.onEvent(ev, LISTENER);
    expect(sfx.activeVoices).toBeLessThanOrEqual(2);
    expect(sfx.activeVoices).toBeGreaterThanOrEqual(1);
    // a steady 0.15s cadence all plays
    for (let i = 1; i <= 5; i++) {
      lastCtx!.currentTime += 0.15;
      sfx.onEvent(ev, LISTENER);
    }
    expect(sfx.activeVoices).toBeGreaterThanOrEqual(5);
  });

  it('ignores shots from far away and silent terrain impacts', () => {
    const sfx = setup();
    sfx.onEvent({ type: 'shot', from: { x: 50, y: 0, z: 0 }, to: P, hit: 'none' }, LISTENER);
    sfx.onEvent({ type: 'impact', pos: NEAR, normal: P, kind: 'terrain' }, LISTENER);
    expect(sfx.activeVoices).toBe(0);
  });

  it('is silent for out-of-range blasts and rate limits enemy deaths', () => {
    const sfx = setup();
    sfx.onEvent({ type: 'blast', pos: { x: 200, y: 0, z: 0 }, radius: 4, dirt: 0, rock: 0 }, LISTENER);
    expect(sfx.activeVoices).toBe(0);
    for (let i = 0; i < 20; i++) sfx.onEvent({ type: 'enemyDie', id: i, kind: 'bat', pos: NEAR }, LISTENER);
    expect(sfx.activeVoices).toBeLessThanOrEqual(2);
  });

  it('never exceeds the global voice cap', () => {
    const sfx = setup();
    for (let i = 0; i < 200; i++) {
      lastCtx!.currentTime += 0.07;
      sfx.onEvent({ type: 'blast', pos: NEAR, radius: 4, dirt: 0, rock: 0 }, LISTENER);
      sfx.onEvent({ type: 'enemyDie', id: i, kind: 'spider', pos: NEAR }, LISTENER);
      sfx.onEvent({ type: 'shot', from: P, to: NEAR, hit: 'none' }, LISTENER);
      expect(sfx.activeVoices).toBeLessThanOrEqual(16);
    }
  });

  it('muted: plays nothing', () => {
    const sfx = setup();
    sfx.setMuted(true);
    exerciseAll(sfx);
    expect(sfx.activeVoices).toBe(0);
  });

  it('tears down idle continuous voices', () => {
    const sfx = setup();
    sfx.update(0.016, FRAME);
    const before = created.filter((n) => n.connected).length;
    expect(before).toBeGreaterThan(0);
    const idle = { propRpm: 0, paused: false, litDynamite: [], listener: LISTENER };
    for (let i = 0; i < 200; i++) sfx.update(0.016, idle);
    // loop beds disposed: only the master chain (and nothing from prop/fuse) remains connected
    expect(created.filter((n) => n.connected).length).toBeLessThan(before);
  });
});
