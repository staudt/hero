import { Hud } from './hud';
import type { HudState, ScreenKind } from './types';

const root = document.getElementById('hud-root') as HTMLElement;
const qa = document.getElementById('qa') as HTMLElement;

const hud = new Hud(root, {
  onStart: () => hud.showScreen('none'),
  onRestart: () => {
    hud.showScreen('none');
    t0 = performance.now();
  },
  onResume: () => hud.showScreen('none'),
});

let t0 = performance.now();
let hitUntil = 0;
let lastToastLevel = 0;

const hints: Array<HudState['hint']> = [
  { key: 'Space', text: 'Hold {key} to Descend Slowly' },
  { key: 'E', text: 'Press {key} to Free Miner' },
  { key: 'Q', text: 'Hold {key} to aim dynamite' },
  null,
];

function fake(now: number): HudState {
  const t = (now - t0) / 1000;
  const hp = 50 + 50 * Math.sin(t * 0.7);
  const threatRaw = t / 6;
  const threatLevel = Math.floor(threatRaw) % 9;
  const reloadCycle = t % 8;
  const reloading = reloadCycle > 6.2;
  if (Math.floor(t * 2) % 5 === 0) hitUntil = now + 150;
  return {
    hp,
    maxHp: 100,
    lives: 2 + (Math.floor(t / 5) % 2),
    maxLives: 3,
    depth: 40 + (t * 12) % 300,
    depthProgress: ((t * 12) % 300) / 300,
    weaponName: reloading ? 'Rock Cannon' : 'Pistol',
    weaponCooldown: reloading ? 1 - (reloadCycle - 6.2) / 1.8 : 0,
    altName: 'Shockwave',
    altCooldown: t % 5 < 2 ? 1 - (t % 5) / 2 : 0,
    dynamite: Math.floor(t / 4) % 4,
    threat: threatRaw,
    threatLevel,
    threatProgress: threatRaw - Math.floor(threatRaw),
    minersFreed: Math.min(3, Math.floor(t / 10)),
    minersTotal: 3,
    allFreed: t / 10 >= 3,
    hint: hints[Math.floor(t / 4) % hints.length],
    aimingThrow: Math.floor(t / 3) % 2 === 1,
    hitMarker: now < hitUntil ? 0.1 : 0,
    hurtFlash: Math.max(0, Math.sin(t * 0.7 - 1.6) * -0.9),
    propRpm: 0.5 + 0.5 * Math.sin(t),
    time: t,
  };
}

function frame(now: number): void {
  const s = fake(now);
  if (s.threatLevel !== lastToastLevel) {
    if (s.threatLevel > lastToastLevel) hud.toast("Threat rising — they're burrowing!", 'bad');
    lastToastLevel = s.threatLevel;
  }
  hud.update(s);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

const stats = { time: 372, minersFreed: 3, minersTotal: 3, kills: 41, blasts: 7, depth: 126, seed: 1337 };
const screens: ScreenKind[] = ['none', 'title', 'paused', 'won', 'lost'];
for (const k of screens) {
  const b = document.createElement('button');
  b.textContent = k;
  b.onclick = () => hud.showScreen(k, stats);
  qa.appendChild(b);
}
const toasts: Array<[string, 'info' | 'good' | 'bad']> = [
  ['Miner rescued!', 'good'],
  ['Ammo low', 'info'],
  ['Ouch!', 'bad'],
];
for (const [txt, tone] of toasts) {
  const b = document.createElement('button');
  b.textContent = `toast: ${tone}`;
  b.onclick = () => hud.toast(txt, tone);
  qa.appendChild(b);
}
hud.showScreen('none');
