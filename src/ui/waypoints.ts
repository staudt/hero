import * as THREE from 'three';

export interface Waypoint {
  id: string;
  kind: 'cage' | 'lift';
  world: THREE.Vector3;
  /** For the lift: true once all miners are free. */
  active: boolean;
}

const CSS = `
.wp-layer { position: fixed; inset: 0; pointer-events: none; z-index: 40; overflow: hidden; }
.wp { position: absolute; left: 0; top: 0; display: flex; flex-direction: column; align-items: center;
  transform: translate(-50%, -50%); font: 700 12px/1.1 "Inter","Segoe UI",system-ui,sans-serif;
  color: #fff; text-shadow: 0 1px 3px rgba(0,0,0,.85); transition: opacity .25s; will-change: transform; }
.wp-icon { width: 26px; height: 26px; display: grid; place-items: center; }
.wp-icon svg { width: 26px; height: 26px; filter: drop-shadow(0 0 6px rgba(0,0,0,.6)); }
.wp-dist { margin-top: 2px; font-size: 11px; opacity: .9; letter-spacing: .02em; }
.wp-label { margin-top: 1px; font-size: 10px; font-weight: 600; opacity: .75; text-transform: uppercase; letter-spacing: .08em; }
.wp.cage .wp-icon svg { filter: drop-shadow(0 0 8px rgba(255,200,0,.55)); }
.wp.lift.on .wp-icon svg { filter: drop-shadow(0 0 10px rgba(80,255,140,.7)); animation: wp-pulse 1.1s ease-in-out infinite; }
.wp.lift.off { opacity: .55; }
.wp.edge .wp-dist, .wp.edge .wp-label { display: none; }
.wp-arrow { position: absolute; width: 0; height: 0; border-left: 6px solid transparent; border-right: 6px solid transparent;
  border-bottom: 9px solid currentColor; top: 50%; left: 50%; margin: -4px 0 0 -6px; display: none; }
.wp.edge .wp-arrow { display: block; }
.wp.cage { color: #ffcc00; }
.wp.lift.on { color: #5dff9a; }
.wp.lift.off { color: #ff6a5a; }
@keyframes wp-pulse { 0%,100% { transform: scale(1); } 50% { transform: scale(1.15); } }
`;

const SVG_CAGE = `<svg viewBox="0 0 32 32"><path d="M16 2 30 16 16 30 2 16Z" fill="#ffcc00" stroke="#1a1206" stroke-width="2"/><rect x="14.4" y="8.5" width="3.2" height="10" rx="1.2" fill="#1a1206"/><circle cx="16" cy="22.5" r="2" fill="#1a1206"/></svg>`;
const SVG_LIFT_ON = `<svg viewBox="0 0 32 32"><rect x="4" y="4" width="24" height="24" rx="5" fill="#173d26" stroke="#5dff9a" stroke-width="2.4"/><path d="M16 9v13M10.5 17 16 22.5 21.5 17" stroke="#5dff9a" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const SVG_LIFT_OFF = `<svg viewBox="0 0 32 32"><rect x="4" y="4" width="24" height="24" rx="5" fill="#3a1714" stroke="#ff6a5a" stroke-width="2.4"/><rect x="10.5" y="15" width="11" height="8.5" rx="1.5" fill="#ff6a5a"/><path d="M12.8 15v-2.6a3.2 3.2 0 0 1 6.4 0V15" stroke="#ff6a5a" stroke-width="2.4" fill="none"/></svg>`;

interface El {
  root: HTMLDivElement;
  dist: HTMLDivElement;
  label: HTMLDivElement;
  icon: HTMLDivElement;
  arrow: HTMLDivElement;
  state: string;
}

const ndc = new THREE.Vector3();
const toP = new THREE.Vector3();
const camFwd = new THREE.Vector3();

/** Screen-space objective markers, clamped to the screen edge when off-screen. */
export class Waypoints {
  private layer: HTMLDivElement;
  private els = new Map<string, El>();
  visible = true;

  constructor(parent: HTMLElement) {
    if (!document.getElementById('wp-style')) {
      const st = document.createElement('style');
      st.id = 'wp-style';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    this.layer = document.createElement('div');
    this.layer.className = 'wp-layer';
    parent.appendChild(this.layer);
  }

  private el(id: string): El {
    let e = this.els.get(id);
    if (!e) {
      const root = document.createElement('div');
      root.className = 'wp';
      const icon = document.createElement('div');
      icon.className = 'wp-icon';
      const arrow = document.createElement('div');
      arrow.className = 'wp-arrow';
      const dist = document.createElement('div');
      dist.className = 'wp-dist';
      const label = document.createElement('div');
      label.className = 'wp-label';
      root.append(arrow, icon, dist, label);
      this.layer.appendChild(root);
      e = { root, dist, label, icon, arrow, state: '' };
      this.els.set(id, e);
    }
    return e;
  }

  update(camera: THREE.PerspectiveCamera, points: Waypoint[], playerPos: THREE.Vector3) {
    this.layer.style.display = this.visible ? '' : 'none';
    const seen = new Set<string>();
    if (!this.visible) return;
    const w = window.innerWidth, h = window.innerHeight;
    const margin = 46;
    camera.getWorldDirection(camFwd);
    const placed: { x: number; y: number }[] = [];

    for (const p of points) {
      seen.add(p.id);
      const e = this.el(p.id);
      const state = `${p.kind}:${p.active}`;
      if (state !== e.state) {
        e.state = state;
        e.root.className = `wp ${p.kind} ${p.kind === 'lift' ? (p.active ? 'on' : 'off') : ''}`;
        e.icon.innerHTML = p.kind === 'cage' ? SVG_CAGE : p.active ? SVG_LIFT_ON : SVG_LIFT_OFF;
        e.label.textContent = p.kind === 'cage' ? 'Miner' : p.active ? 'Extraction' : 'Lift locked';
      }
      const d = playerPos.distanceTo(p.world);
      e.dist.textContent = `${Math.round(d)} m`;

      toP.copy(p.world).sub(camera.position);
      const behind = toP.dot(camFwd) < 0;
      ndc.copy(p.world).project(camera);
      let x = (ndc.x * 0.5 + 0.5) * w;
      let y = (-ndc.y * 0.5 + 0.5) * h;
      if (behind) {
        x = w - x;
        y = h - y;
      }
      const onScreen = !behind && x > margin && x < w - margin && y > margin && y < h - margin;
      let angle = 0;
      if (!onScreen) {
        // Push to the screen border along the direction from center
        const cx = w / 2, cy = h / 2;
        let dx = x - cx, dy = y - cy;
        if (behind && Math.abs(dy) < 1e-3) dy = 1;
        const sx = (w / 2 - margin) / Math.max(Math.abs(dx), 1e-3);
        // Bottom edge sits higher to clear the layer badge
        const sy = (h / 2 - (dy > 0 ? margin + 34 : margin)) / Math.max(Math.abs(dy), 1e-3);
        const s = Math.min(sx, sy);
        x = cx + dx * s;
        y = cy + dy * s;
        angle = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
      }
      // Declutter: nudge sideways away from markers already placed this frame
      for (let tries = 0; tries < 6; tries++) {
        const hit = placed.find((q) => Math.abs(q.x - x) < 40 && Math.abs(q.y - y) < 44);
        if (!hit) break;
        x = hit.x + (x >= hit.x ? 44 : -44);
      }
      placed.push({ x, y });
      e.root.classList.toggle('edge', !onScreen);
      e.arrow.style.transform = `rotate(${angle}deg) translateY(-22px)`;
      // Fade markers that are very close (you're already there)
      e.root.style.opacity = d < 3 ? '0.25' : '';
      e.root.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    }
    for (const [id, e] of this.els) {
      if (!seen.has(id)) {
        e.root.remove();
        this.els.delete(id);
      }
    }
  }
}
