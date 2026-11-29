import './hud.css';
import type { HudState, ScreenKind, ScreenStats } from './types';

export interface HudHandlers {
  onStart(): void;
  onRestart(): void;
  onResume(): void;
}

type ToastTone = 'info' | 'good' | 'bad';

/* ───────── inline SVG icons ───────── */

const SVG_PLUS = `<svg class="hud-plus" viewBox="0 0 32 32"><path d="M12 3h8a2 2 0 0 1 2 2v7h7a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-7v7a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-7H3a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h7V5a2 2 0 0 1 2-2z" fill="#fff" stroke="#14101a" stroke-width="2" stroke-linejoin="round"/></svg>`;

const SVG_WARN = `<svg class="hud-obj-icon" viewBox="0 0 24 24"><path d="M12 1.6 22.4 12 12 22.4 1.6 12z" fill="#ffc21a" stroke="#6b4a00" stroke-width="1.2" stroke-linejoin="round"/><rect x="10.8" y="6" width="2.4" height="7.4" rx="1.1" fill="#2a1d00"/><circle cx="12" cy="16.4" r="1.4" fill="#2a1d00"/></svg>`;

const SVG_CHECK = `<svg viewBox="0 0 20 20"><path d="M4.5 10.5 8.3 14.3 15.5 6" fill="none" stroke="#52e07a" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const SVG_PISTOL = `<svg class="hud-pistol" viewBox="0 0 64 40" fill="currentColor"><rect x="3" y="6" width="54" height="12" rx="2.5"/><rect x="50" y="3" width="4" height="3" rx="1"/><rect x="5" y="3" width="3" height="3" rx="1"/><path d="M14 18h20l-1.5 6H29l-2.5 14.5a2 2 0 0 1-2 1.5h-7.6a2 2 0 0 1-2-2.4L17.6 24H14z"/><path d="M36 18v5.5a4 4 0 0 1-4 4h-1.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><rect x="14" y="9" width="18" height="2" rx="1" fill="#14101a" opacity=".35"/></svg>`;

function dynamiteSvg(cls: string): string {
  return `<svg class="${cls}" viewBox="0 0 48 48"><g transform="rotate(35 24 26)"><rect x="16" y="13" width="16" height="30" rx="3.5" fill="#d92d22" stroke="#5a0f0a" stroke-width="1.6"/><rect x="16" y="20" width="16" height="4" fill="#f0e3c2"/><rect x="16" y="32" width="16" height="4" fill="#f0e3c2"/><rect x="19" y="14.5" width="3" height="27" rx="1.5" fill="#ff7b6e" opacity=".55"/><rect x="21" y="9" width="6" height="5" rx="1" fill="#8d8a92"/><path d="M24 9c0-4 3-4.5 4.5-7.5" fill="none" stroke="#c9a56a" stroke-width="2" stroke-linecap="round"/></g><g transform="translate(35.5 6)"><path d="M0-5.5 1.4-1.4 5.5 0 1.4 1.4 0 5.5-1.4 1.4-5.5 0-1.4-1.4z" fill="#ffd84a"/><circle r="1.6" fill="#fff"/></g></svg>`;
}

const SVG_SHOCK = `<svg class="hud-alt-icon" viewBox="0 0 48 48" fill="none" stroke="#5fe1ff" stroke-linecap="round"><circle cx="9" cy="24" r="3.4" fill="#5fe1ff" stroke="none"/><path d="M17 15.5a11 11 0 0 1 0 17" stroke-width="3"/><path d="M25 9.5a19 19 0 0 1 0 29" stroke-width="3" opacity=".8"/><path d="M33 4.5a27 27 0 0 1 0 39" stroke-width="3" opacity=".55"/><path d="M40.5 1.5a33 33 0 0 1 0 45" stroke-width="2.4" opacity=".3"/></svg>`;

const SVG_HINT = `<svg class="hud-hint-icon" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h26"/><path d="M8 8c1.5-3.5 5-4.5 8-4.5S22.5 4.5 24 8"/><path d="M16 12v15"/><path d="M10.5 21.5 16 27l5.5-5.5"/></svg>`;

/* ───────── helpers ───────── */

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function q<T extends Element = HTMLElement>(root: ParentNode, sel: string): T {
  const e = root.querySelector<T>(sel);
  if (!e) throw new Error(`Hud: missing element ${sel}`);
  return e;
}

const MINUS = '−';

function fmtTime(sec: number): string {
  const t = Math.max(0, Math.floor(sec));
  const m = Math.floor(t / 60);
  const s = t % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function fmtDepth(d: number): string {
  return `${MINUS}${Math.round(Math.abs(d))} m`;
}

/** Threat colour ramp: teal → yellow → orange → red by wave level. */
const THREAT_STOPS: Array<[number, [number, number, number]]> = [
  [0, [46, 230, 200]],
  [2, [244, 214, 48]],
  [4, [255, 150, 40]],
  [6, [255, 59, 48]],
];

function threatColor(level: number): string {
  const l = Math.max(0, level);
  let i = 0;
  while (i < THREAT_STOPS.length - 1 && l > THREAT_STOPS[i + 1][0]) i++;
  const [l0, c0] = THREAT_STOPS[i];
  const [l1, c1] = THREAT_STOPS[Math.min(i + 1, THREAT_STOPS.length - 1)];
  const t = l1 === l0 ? 1 : Math.min(1, Math.max(0, (l - l0) / (l1 - l0)));
  const c = c0.map((v, k) => Math.round(v + (c1[k] - v) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

/* ───────── Hud ───────── */

export class Hud {
  private readonly root: HTMLElement;
  private readonly handlers: HudHandlers;
  private _screen: ScreenKind = 'none';
  private readonly cache = new Map<string, unknown>();
  private lastThreatLevel: number | null = null;
  private maxLivesBuilt = -1;

  // element refs
  private readonly game: HTMLElement;
  private readonly hpBox: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly hpChip: HTMLElement;
  private readonly hpText: HTMLElement;
  private readonly pips: HTMLElement;
  private readonly depthValue: HTMLElement;
  private readonly rulerMarker: HTMLElement;
  private readonly threat: HTMLElement;
  private readonly threatLevel: HTMLElement;
  private readonly threatFill: HTMLElement;
  private readonly objRowMiners: HTMLElement;
  private readonly objMinersText: HTMLElement;
  private readonly crossHit: HTMLElement;
  private readonly crossReload: HTMLElement;
  private readonly crossReloadArc: SVGCircleElement;
  private readonly crossDyn: HTMLElement;
  private readonly ammoBox: HTMLElement;
  private readonly ammoCount: HTMLElement;
  private readonly ammoReserve: HTMLElement;
  private readonly altBox: HTMLElement;
  private readonly altName: HTMLElement;
  private readonly altCool: HTMLElement;
  private readonly altBar: HTMLElement;
  private altWasCooling = false;
  private readonly dynBox: HTMLElement;
  private readonly dynCount: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly hintText: HTMLElement;
  private readonly vignette: HTMLElement;
  private readonly toasts: HTMLElement;
  private readonly screenHost: HTMLElement;

  constructor(root: HTMLElement, handlers: HudHandlers) {
    this.root = root;
    this.handlers = handlers;
    root.classList.add('hero-hud');
    root.innerHTML = '';

    const RELOAD_C = 2 * Math.PI * 21;
    const CROSS_C = 2 * Math.PI * 12;
    root.innerHTML = `
      <div class="hud-game">
        <div class="hud-vignette"></div>

        <div class="hud-tl">
          <div class="hud-hp-row">
            ${SVG_PLUS}
            <div class="hud-hp">
              <div class="hud-hp-chip"></div>
              <div class="hud-hp-fill"></div>
              <div class="hud-hp-text"></div>
            </div>
          </div>
          <div class="hud-pips"></div>
          <div class="hud-panel hud-depth">
            <div class="hud-label">Depth</div>
            <div class="hud-depth-value"></div>
            <div class="hud-ruler-wrap">
              <div class="hud-ruler">
                <div class="hud-ruler-track">
                  <div class="hud-ruler-line"></div>
                  <div class="hud-ruler-ticks"></div>
                  <div class="hud-ruler-marker"></div>
                </div>
                <div class="hud-ruler-arrow"></div>
              </div>
            </div>
          </div>
        </div>

        <div class="hud-panel hud-threat">
          <div class="hud-threat-head">
            <span class="hud-threat-title">THREAT</span>
            <span class="hud-threat-level"></span>
          </div>
          <div class="hud-threat-bar">
            <div class="hud-threat-track"></div>
            <div class="hud-threat-fill"></div>
          </div>
        </div>
        <div class="hud-toasts"></div>

        <div class="hud-panel hud-obj">
          <div class="hud-obj-head">
            ${SVG_WARN}
            <div class="hud-obj-title">Rescue Trapped Workers</div>
          </div>
          <div class="hud-obj-row hud-obj-miners">
            <span class="hud-check">${SVG_CHECK}</span>
            <span class="hud-obj-text"></span>
          </div>
          <div class="hud-obj-row hud-obj-lift">
            <span class="hud-check">${SVG_CHECK}</span>
            <span class="hud-obj-text">Reach the extraction lift</span>
          </div>
        </div>

        <div class="hud-cross">
          <svg viewBox="-24 -24 48 48">
            <g fill="none" stroke-linecap="round">
              <circle r="12" stroke="rgba(0,0,0,0.55)" stroke-width="3.6" stroke-dasharray="${(CROSS_C / 4 - 6).toFixed(3)} 6" stroke-dashoffset="-3"/>
              <circle r="12" stroke="#fff" stroke-width="1.6" stroke-dasharray="${(CROSS_C / 4 - 6).toFixed(3)} 6" stroke-dashoffset="-3"/>
            </g>
            <circle r="2.1" fill="rgba(0,0,0,0.55)"/>
            <circle r="1.2" fill="#fff"/>
            <g class="hud-cross-hit" fill="none" stroke-linecap="round">
              <path d="M-9-9-4-4M9-9 4-4M-9 9-4 4M9 9 4 4" stroke="rgba(0,0,0,0.6)" stroke-width="4"/>
              <path d="M-9-9-4-4M9-9 4-4M-9 9-4 4M9 9 4 4" stroke="#fff" stroke-width="2"/>
            </g>
            <g class="hud-cross-reload" fill="none" transform="rotate(-90)">
              <circle r="21" stroke="rgba(0,0,0,0.45)" stroke-width="3"/>
              <circle class="hud-cross-reload-arc" r="21" stroke="#ffc21a" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="${RELOAD_C.toFixed(3)}" stroke-dashoffset="${RELOAD_C.toFixed(3)}"/>
            </g>
          </svg>
          ${dynamiteSvg('hud-cross-dyn')}
        </div>

        <div class="hud-bl">
          <div class="hud-panel hud-ammo">
            <div class="hud-ammo-reload">RELOADING</div>
            ${SVG_PISTOL}
            <div class="hud-ammo-nums">
              <span class="hud-ammo-count"></span>
              <span class="hud-ammo-reserve"></span>
            </div>
          </div>
          <div class="hud-panel hud-alt">
            <div class="hud-alt-cool"></div>
            ${SVG_SHOCK}
            <div class="hud-alt-name"></div>
            <span class="hud-key hud-key--sm">RMB</span>
            <div class="hud-alt-bar"><div class="hud-alt-bar-fill"></div></div>
          </div>
          <div class="hud-panel hud-dyn">
            ${dynamiteSvg('hud-dyn-icon')}
            <div class="hud-dyn-count"></div>
            <span class="hud-key hud-key--sm">Q</span>
          </div>
        </div>

        <div class="hud-panel hud-hint">
          ${SVG_HINT}
          <div class="hud-hint-text"></div>
        </div>
      </div>
      <div class="hud-screen-host"></div>
    `;

    this.game = q(root, '.hud-game');
    this.hpBox = q(root, '.hud-hp');
    this.hpFill = q(root, '.hud-hp-fill');
    this.hpChip = q(root, '.hud-hp-chip');
    this.hpText = q(root, '.hud-hp-text');
    this.pips = q(root, '.hud-pips');
    this.depthValue = q(root, '.hud-depth-value');
    this.rulerMarker = q(root, '.hud-ruler-marker');
    this.threat = q(root, '.hud-threat');
    this.threatLevel = q(root, '.hud-threat-level');
    this.threatFill = q(root, '.hud-threat-fill');
    this.objRowMiners = q(root, '.hud-obj-miners');
    this.objMinersText = q(this.objRowMiners, '.hud-obj-text');
    this.crossHit = q(root, '.hud-cross-hit');
    this.crossReload = q(root, '.hud-cross-reload');
    this.crossReloadArc = q<SVGCircleElement>(root, '.hud-cross-reload-arc');
    this.crossDyn = q(root, '.hud-cross-dyn');
    this.ammoBox = q(root, '.hud-ammo');
    this.ammoCount = q(root, '.hud-ammo-count');
    this.ammoReserve = q(root, '.hud-ammo-reserve');
    this.altBox = q(root, '.hud-alt');
    this.altName = q(root, '.hud-alt-name');
    this.altCool = q(root, '.hud-alt-cool');
    this.altBar = q(root, '.hud-alt-bar-fill');
    this.dynBox = q(root, '.hud-dyn');
    this.dynCount = q(root, '.hud-dyn-count');
    this.hint = q(root, '.hud-hint');
    this.hintText = q(root, '.hud-hint-text');
    this.vignette = q(root, '.hud-vignette');
    this.toasts = q(root, '.hud-toasts');
    this.screenHost = q(root, '.hud-screen-host');

    // The lift objective is never completed during play.
    this.objRowMiners.classList.remove('done');
    this.hint.classList.remove('on');
  }

  get screen(): ScreenKind {
    return this._screen;
  }

  /* ───────── per-frame update ───────── */

  /** True (and remembers the value) when `value` differs from the last one stored under `key`. */
  private changed(key: string, value: unknown): boolean {
    if (this.cache.get(key) === value) return false;
    this.cache.set(key, value);
    return true;
  }

  update(s: HudState): void {
    // Health
    const maxHp = Math.max(1, s.maxHp);
    const hpFrac = Math.min(1, Math.max(0, s.hp / maxHp));
    const hpQ = Math.round(hpFrac * 1000) / 1000;
    if (this.changed('hpFrac', hpQ)) {
      const prev = (this.cache.get('hpFracPrev') as number | undefined) ?? hpQ;
      this.hpFill.style.transform = `scaleX(${hpQ})`;
      if (hpQ >= prev) {
        // healing (or first frame): chip follows immediately
        this.hpChip.classList.add('snap');
        this.hpChip.style.transform = `scaleX(${hpQ})`;
      } else {
        this.hpChip.classList.remove('snap');
        this.hpChip.style.transform = `scaleX(${hpQ})`;
      }
      this.cache.set('hpFracPrev', hpQ);
      const state = hpQ < 0.25 ? 'hp--low' : hpQ < 0.5 ? 'hp--warn' : 'hp--ok';
      if (this.changed('hpState', state)) {
        this.hpBox.classList.remove('hp--ok', 'hp--warn', 'hp--low');
        this.hpBox.classList.add(state);
      }
    }
    const hpLabel = `${Math.ceil(s.hp)} / ${Math.round(s.maxHp)}`;
    if (this.changed('hpLabel', hpLabel)) this.hpText.textContent = hpLabel;

    // Lives
    if (this.maxLivesBuilt !== s.maxLives) {
      this.maxLivesBuilt = s.maxLives;
      this.pips.textContent = '';
      for (let i = 0; i < s.maxLives; i++) this.pips.appendChild(el('span', 'hud-pip'));
      this.cache.delete('lives');
    }
    if (this.changed('lives', s.lives)) {
      const kids = this.pips.children;
      for (let i = 0; i < kids.length; i++) kids[i].classList.toggle('on', i < s.lives);
    }

    // Depth
    const depthStr = fmtDepth(s.depth);
    if (this.changed('depth', depthStr)) this.depthValue.textContent = depthStr;
    const dp = Math.round(Math.min(1, Math.max(0, s.depthProgress)) * 500) / 5;
    if (this.changed('depthP', dp)) this.rulerMarker.style.top = `${dp}%`;

    // Threat
    if (this.changed('threatLevel', s.threatLevel)) {
      this.threatLevel.textContent = `LV ${s.threatLevel}`;
      this.threat.style.setProperty('--threat', threatColor(s.threatLevel));
      if (this.lastThreatLevel !== null && s.threatLevel > this.lastThreatLevel) {
        this.threat.classList.remove('pulse');
        void this.threat.offsetWidth;
        this.threat.classList.add('pulse');
      }
      this.lastThreatLevel = s.threatLevel;
    }
    const tp = Math.round(Math.min(1, Math.max(0, s.threatProgress)) * 1000) / 1000;
    if (this.changed('threatP', tp)) this.threatFill.style.transform = `scaleX(${tp})`;

    // Objectives
    const minersStr = `Free trapped miners (${s.minersFreed} / ${s.minersTotal})`;
    if (this.changed('miners', minersStr)) this.objMinersText.textContent = minersStr;
    if (this.changed('allFreed', s.allFreed)) {
      this.objRowMiners.classList.toggle('done', s.allFreed);
    }

    // Crosshair
    const hit = s.hitMarker > 0;
    if (this.changed('hit', hit)) this.crossHit.classList.toggle('on', hit);
    const cooling = s.weaponCooldown > 0;
    if (this.changed('cooling', cooling)) this.crossReload.classList.toggle('on', cooling);
    if (cooling) {
      const rt = Math.round((1 - Math.min(1, Math.max(0, s.weaponCooldown))) * 200) / 200;
      if (this.changed('cooldownT', rt)) {
        const C = 2 * Math.PI * 21;
        this.crossReloadArc.style.strokeDashoffset = String(C * (1 - rt));
      }
    }
    if (this.changed('aimThrow', s.aimingThrow)) this.crossDyn.classList.toggle('on', s.aimingThrow);

    // Ammo / dynamite
    if (this.changed('weapon', s.weaponName)) {
      this.ammoCount.textContent = s.weaponName.toUpperCase();
      this.ammoCount.classList.add('hud-weapon-name');
      this.ammoReserve.textContent = '∞';
    }
    if (this.changed('dyn', s.dynamite)) {
      this.dynCount.textContent = '';
      this.dynCount.appendChild(el('i', undefined, '×'));
      this.dynCount.appendChild(document.createTextNode(String(s.dynamite)));
      this.dynBox.classList.toggle('empty', s.dynamite <= 0);
    }

    // Alt ability (Shockwave)
    if (this.changed('altName', s.altName)) this.altName.textContent = s.altName.toUpperCase();
    const ac = Math.round(Math.min(1, Math.max(0, s.altCooldown)) * 100) / 100;
    if (this.changed('altCd', ac)) {
      this.altCool.style.transform = `scaleX(${ac})`;
      this.altBar.style.transform = `scaleX(${1 - ac})`;
      const cooling = ac > 0;
      this.altBox.classList.toggle('cooling', cooling);
      if (!cooling && this.altWasCooling) {
        this.altBox.classList.remove('flash');
        void this.altBox.offsetWidth;
        this.altBox.classList.add('flash');
      }
      this.altWasCooling = cooling;
    }

    // Hint
    const hintKey = s.hint ? `${s.hint.key}\u0000${s.hint.text}` : '';
    if (this.changed('hint', hintKey)) {
      if (s.hint) {
        this.renderHint(s.hint.key, s.hint.text);
        this.hint.classList.add('on');
      } else {
        this.hint.classList.remove('on');
      }
    }

    // Damage vignette
    const hv = Math.round(Math.min(1, Math.max(0, s.hurtFlash)) * 100) / 100;
    if (this.changed('hurt', hv)) this.vignette.style.opacity = String(hv);
  }

  private renderHint(key: string, text: string): void {
    this.hintText.textContent = '';
    const chip = () => el('span', 'hud-key', key);
    const idx = text.indexOf('{key}');
    if (idx < 0) {
      this.hintText.appendChild(chip());
      this.hintText.appendChild(document.createTextNode(text.trim()));
      return;
    }
    const before = text.slice(0, idx).trim();
    const after = text.slice(idx + 5).trim();
    if (before) this.hintText.appendChild(document.createTextNode(before));
    this.hintText.appendChild(chip());
    if (after) this.hintText.appendChild(document.createTextNode(after));
  }

  /* ───────── toasts ───────── */

  toast(text: string, tone: ToastTone = 'info'): void {
    const t = el('div', `hud-toast hud-toast--${tone}`, text);
    this.toasts.appendChild(t);
    while (this.toasts.children.length > 3) this.toasts.firstElementChild?.remove();
    const kill = () => t.remove();
    t.addEventListener('animationend', kill);
    window.setTimeout(kill, 2600);
  }

  /* ───────── screens ───────── */

  showScreen(kind: ScreenKind, stats?: ScreenStats): void {
    this._screen = kind;
    this.root.classList.toggle('hud--title', kind === 'title');
    this.screenHost.textContent = '';
    if (kind === 'none') {
      const a = document.activeElement;
      if (a instanceof HTMLElement && this.root.contains(a)) a.blur();
      return;
    }

    const screen = el('div', `hud-screen hud-screen--${kind}`);
    const inner = el('div', 'hud-screen-inner');
    screen.appendChild(inner);

    const button = (label: string, cls: string, fn: () => void): HTMLButtonElement => {
      const b = el('button', `hud-btn ${cls}`, label);
      b.type = 'button';
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        // Don't keep focus: Space (propeller) must never re-trigger the button.
        b.blur();
        fn();
      });
      return b;
    };

    switch (kind) {
      case 'title': {
        inner.appendChild(el('h1', 'hud-logo', 'HERO'));
        inner.appendChild(el('div', 'hud-subtitle', 'Descend. Blast. Rescue.'));
        inner.appendChild(button('Click to Descend', 'hud-btn--primary', () => this.handlers.onStart()));
        inner.appendChild(this.buildControls());
        inner.appendChild(el('div', 'hud-credits', 'Built with Claude by Sansao · Concept by JoaoCEP'));
        break;
      }
      case 'paused': {
        inner.appendChild(el('h2', 'hud-screen-title hud-screen-title--paused', 'Paused'));
        inner.appendChild(button('Resume', 'hud-btn--primary', () => this.handlers.onResume()));
        inner.appendChild(button('Restart', 'hud-btn--ghost', () => this.handlers.onRestart()));
        break;
      }
      case 'won':
      case 'lost': {
        const won = kind === 'won';
        inner.appendChild(
          el('h2', `hud-screen-title hud-screen-title--${kind}`, won ? 'Workers Rescued!' : 'Lost in the Deep'),
        );
        inner.appendChild(this.buildStats(stats));
        inner.appendChild(
          button(won ? 'Dive Again' : 'Try Again', 'hud-btn--primary', () => this.handlers.onRestart()),
        );
        break;
      }
    }

    this.screenHost.appendChild(screen);
  }

  private buildControls(): HTMLElement {
    const rows: Array<{ keys: string[]; sep?: string; desc: string; sub?: string }> = [
      { keys: ['W', 'A', 'S', 'D'], desc: 'Move' },
      { keys: ['Mouse'], desc: 'Aim' },
      { keys: ['LMB'], desc: 'Shoot' },
      { keys: ['RMB'], desc: 'Shockwave', sub: 'push creatures back, 2s cooldown' },
      { keys: ['Q'], desc: 'Dynamite', sub: 'hold to aim, release to throw' },
      { keys: ['Space'], desc: 'Propeller', sub: 'hold — spins up before lift' },
      { keys: ['Esc'], desc: 'Pause' },
    ];
    const grid = el('div', 'hud-panel hud-controls');
    for (const r of rows) {
      const row = el('div', 'hud-ctl');
      const keys = el('div', 'hud-ctl-keys');
      r.keys.forEach((k, i) => {
        if (i > 0 && r.sep) keys.appendChild(el('span', 'sep', r.sep));
        keys.appendChild(el('span', 'hud-key', k));
      });
      const desc = el('div', 'hud-ctl-desc', r.desc);
      if (r.sub) desc.appendChild(el('small', undefined, r.sub));
      row.append(keys, desc);
      grid.appendChild(row);
    }
    return grid;
  }

  private buildStats(stats?: ScreenStats): HTMLElement {
    const st: ScreenStats = stats ?? {
      time: 0,
      minersFreed: 0,
      minersTotal: 0,
      kills: 0,
      blasts: 0,
      depth: 0,
      seed: 0,
    };
    const items: Array<[string, string]> = [
      ['Time', fmtTime(st.time)],
      ['Miners', `${st.minersFreed} / ${st.minersTotal}`],
      ['Kills', String(st.kills)],
      ['Blasts', String(st.blasts)],
      ['Depth', fmtDepth(st.depth)],
      ['Seed', String(st.seed)],
    ];
    const grid = el('div', 'hud-panel hud-stats');
    for (const [label, value] of items) {
      const c = el('div', 'hud-stat');
      c.appendChild(el('div', 'hud-stat-label', label));
      c.appendChild(el('div', 'hud-stat-value', value));
      grid.appendChild(c);
    }
    return grid;
  }
}
