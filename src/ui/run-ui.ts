import type { ItemDef, Items } from '../sim/run';

const CSS = `
.run-badge { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 45; pointer-events: none;
  font: 700 11px/1 "Inter","Segoe UI",system-ui,sans-serif; letter-spacing: .16em; text-transform: uppercase;
  color: rgba(255,255,255,.78); text-shadow: 0 1px 3px rgba(0,0,0,.9); display: flex; gap: 10px; align-items: center; }
.run-badge .rb-items { display: flex; gap: 4px; letter-spacing: 0; }
.run-badge .rb-item { font-size: 14px; position: relative; }
.run-badge .rb-item b { position: absolute; right: -5px; bottom: -4px; font-size: 9px; color: #ffcc00; }
.run-badge .rb-sep { opacity: .4; }

.upg { position: fixed; inset: 0; z-index: 60; display: none; place-items: center; pointer-events: auto;
  background: radial-gradient(ellipse at center, rgba(20,12,30,.72), rgba(4,2,8,.92)); backdrop-filter: blur(4px);
  font-family: "Inter","Segoe UI",system-ui,sans-serif; color: #fff; }
.upg.on { display: grid; animation: upg-in .35s ease-out; }
@keyframes upg-in { from { opacity: 0; } to { opacity: 1; } }
.upg-inner { text-align: center; max-width: 980px; padding: 24px; }
.upg-kicker { font-size: 12px; letter-spacing: .3em; text-transform: uppercase; color: #5dff9a; opacity: .9; }
.upg-title { font-size: clamp(26px, 3vw, 40px); font-weight: 900; margin: 6px 0 4px; letter-spacing: .02em; }
.upg-sub { font-size: 14px; opacity: .7; margin-bottom: 26px; }
.upg-cards { display: grid; grid-template-columns: repeat(3, minmax(180px, 260px)); gap: 18px; justify-content: center; }
.upg-card { background: linear-gradient(180deg, rgba(40,28,58,.95), rgba(18,12,28,.95)); border: 1px solid rgba(255,255,255,.12);
  border-radius: 14px; padding: 22px 18px 18px; cursor: pointer; text-align: center; color: #fff; font: inherit;
  transition: transform .12s, border-color .12s, box-shadow .12s; position: relative; }
.upg-card:hover, .upg-card:focus-visible { transform: translateY(-4px); border-color: #ffcc00; outline: none;
  box-shadow: 0 10px 30px rgba(255,180,0,.18), 0 0 0 1px rgba(255,204,0,.4) inset; }
.upg-icon { font-size: 40px; line-height: 1; margin-bottom: 12px; filter: drop-shadow(0 4px 10px rgba(0,0,0,.5)); }
.upg-name { font-size: 18px; font-weight: 800; margin-bottom: 6px; }
.upg-desc { font-size: 13px; opacity: .8; line-height: 1.35; min-height: 2.7em; }
.upg-stack { position: absolute; top: 10px; right: 12px; font-size: 11px; font-weight: 800; color: #ffcc00; }
.upg-key { display: inline-block; margin-top: 14px; font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 5px;
  background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.18); }
@media (max-width: 720px) { .upg-cards { grid-template-columns: 1fr; } }
`;

function ensureStyle() {
  if (document.getElementById('run-ui-style')) return;
  const st = document.createElement('style');
  st.id = 'run-ui-style';
  st.textContent = CSS;
  document.head.appendChild(st);
}

/** Bottom-center "LAYER 2 / 3 · CRYSTAL CAVERNS" plus collected item icons. */
export class LayerBadge {
  private el: HTMLDivElement;
  private last = '';
  constructor(parent: HTMLElement) {
    ensureStyle();
    this.el = document.createElement('div');
    this.el.className = 'run-badge';
    parent.appendChild(this.el);
  }
  update(visible: boolean, layer: number, layers: number, biomeName: string, items: Items, defs: Record<string, ItemDef>) {
    this.el.style.display = visible ? '' : 'none';
    const key = `${layer}|${biomeName}|${JSON.stringify(items)}`;
    if (key === this.last) return;
    this.last = key;
    const icons = Object.entries(items)
      .filter(([, n]) => (n ?? 0) > 0)
      .map(([id, n]) => `<span class="rb-item" title="${defs[id].name}">${defs[id].icon}${(n ?? 0) > 1 ? `<b>${n}</b>` : ''}</span>`)
      .join('');
    this.el.innerHTML = `<span>Layer ${layer + 1} / ${layers}</span><span class="rb-sep">·</span><span>${biomeName}</span>${
      icons ? `<span class="rb-sep">·</span><span class="rb-items">${icons}</span>` : ''
    }`;
  }
}

/** Lift-ride upgrade pick: 3 cards, click or press 1/2/3. */
export class UpgradeScreen {
  private el: HTMLDivElement;
  private onPick: ((id: ItemDef['id']) => void) | null = null;
  choices: ItemDef[] = [];

  constructor(parent: HTMLElement) {
    ensureStyle();
    this.el = document.createElement('div');
    this.el.className = 'upg';
    parent.appendChild(this.el);
    window.addEventListener('keydown', (e) => {
      if (!this.open) return;
      const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
      if (i >= 0 && this.choices[i]) this.pick(this.choices[i].id);
    });
  }

  get open() {
    return this.el.classList.contains('on');
  }

  show(choices: ItemDef[], next: { layer: number; layers: number; biome: string }, owned: Items, onPick: (id: ItemDef['id']) => void) {
    this.choices = choices;
    this.onPick = onPick;
    const cards = choices
      .map(
        (c, i) => `<button class="upg-card" data-id="${c.id}">
          ${(owned[c.id] ?? 0) > 0 ? `<div class="upg-stack">x${owned[c.id]} → x${(owned[c.id] ?? 0) + 1}</div>` : ''}
          <div class="upg-icon">${c.icon}</div>
          <div class="upg-name">${c.name}</div>
          <div class="upg-desc">${c.desc}</div>
          <div class="upg-key">${i + 1}</div>
        </button>`,
      )
      .join('');
    this.el.innerHTML = `<div class="upg-inner">
      <div class="upg-kicker">Layer cleared · Lift descending</div>
      <div class="upg-title">Choose an upgrade</div>
      <div class="upg-sub">Next: Layer ${next.layer + 1} / ${next.layers} — ${next.biome}</div>
      <div class="upg-cards">${cards}</div>
    </div>`;
    this.el.querySelectorAll<HTMLButtonElement>('.upg-card').forEach((b) =>
      b.addEventListener('click', () => this.pick(b.dataset.id as ItemDef['id'])),
    );
    this.el.classList.add('on');
  }

  pick(id: ItemDef['id']) {
    if (!this.open) return;
    this.el.classList.remove('on');
    const cb = this.onPick;
    this.onPick = null;
    cb?.(id);
  }

  hide() {
    this.el.classList.remove('on');
  }
}
