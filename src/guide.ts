import { Vector3 } from 'three';
import type { GameEvent } from './core/events';
import { segmentClear } from './terrain/query';
import type { World } from './sim/world';
import type { HudState } from './ui/types';

type Toast = (text: string, tone?: 'info' | 'good' | 'bad') => void;

/** Human-friendly direction from `from` to `to`, relative to the camera yaw. */
export function describeDir(from: Vector3, to: Vector3, yaw: number): string {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const f = dx * -Math.sin(yaw) + dz * -Math.cos(yaw);
  const r = dx * Math.cos(yaw) + dz * -Math.sin(yaw);
  const parts: string[] = [];
  if (dy < -5) parts.push('below you');
  else if (dy > 5) parts.push('above you');
  if (Math.hypot(dx, dz) > 3) {
    const ang = (Math.atan2(r, f) * 180) / Math.PI;
    const a = Math.abs(ang);
    const side = ang > 0 ? 'right' : 'left';
    parts.push(a < 30 ? 'ahead' : a > 150 ? 'behind you' : a < 75 ? `ahead to the ${side}` : `to your ${side}`);
  }
  return parts.join(', ') || 'right here';
}

/**
 * Turns game events and state into player-facing text: what you got, what happened,
 * and every so often, where to go next.
 */
export class Guide {
  private world!: World;
  private sinceProgress = 0;
  private nudgeEvery = 22;
  private seen = new Set<string>();
  private openedPlugs = new Set<number>();
  private lowHpWarned = false;

  constructor(private toast: Toast) {}

  setWorld(w: World) {
    this.world = w;
    this.sinceProgress = 0;
    this.openedPlugs.clear();
    this.lowHpWarned = false;
    // Per-layer "first time" tips reset, but creature tips are once per run
    for (const k of [...this.seen]) if (k.startsWith('gallery')) this.seen.delete(k);
  }

  resetRun() {
    this.seen.clear();
  }

  private once(key: string, text: string, tone: 'info' | 'good' | 'bad' = 'info') {
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.toast(text, tone);
  }

  private nearestCage() {
    const w = this.world;
    let best: { pos: Vector3; d: number } | null = null;
    for (const c of w.cages) {
      if (c.freed) continue;
      const d = c.pos.distanceTo(w.player.pos);
      if (!best || d < best.d) best = { pos: c.pos, d };
    }
    return best;
  }

  onEvents(events: GameEvent[], yaw: number) {
    const w = this.world;
    const p = w.player;
    for (const ev of events) {
      switch (ev.type) {
        case 'pickup':
          if (ev.kind === 'dynamite') {
            this.toast(`+1 Dynamite — you have ${p.dynamite}. Hold Q to aim, release to throw`, 'good');
            this.sinceProgress = 0;
          } else if (ev.kind === 'crystal') {
            this.once('crystal', 'Crystal shards! Spend them at the lift to reroll your upgrade choices', 'good');
          } else if (ev.kind === 'health') {
            this.once('health', `Health shard: +${ev.amount} HP. Creatures sometimes drop them`, 'good');
          }
          break;
        case 'rescue': {
          this.sinceProgress = 0;
          const left = w.cages.length - w.minersFreed;
          const heal = w.mods.healOnRescue > 0 ? ` (+${w.mods.healOnRescue} HP)` : '';
          if (left > 0) {
            const n = this.nearestCage();
            const where = n ? ` Next one: ${Math.round(n.d)} m, ${describeDir(p.pos, n.pos, yaw)}` : '';
            this.toast(`Miner rescued${heal}! ${left} more to find.${where}`, 'good');
          } else {
            this.toast(
              `All miners free${heal}! The lift is unlocked — ${Math.round(p.pos.distanceTo(w.lift))} m, ${describeDir(p.pos, w.lift, yaw)}`,
              'good',
            );
          }
          break;
        }
        case 'wave':
          this.toast(`Threat level ${ev.level}: creatures are burrowing out! Right-click Shockwave shoves them back`, 'bad');
          break;
        case 'blast':
          w.layout.plugs.forEach((pl, i) => {
            if (this.openedPlugs.has(i)) return;
            const a = pl.pos.clone().add(new Vector3(0, 3.5, 0));
            const b = pl.pos.clone().add(new Vector3(0, -3.5, 0));
            const isSeal = i === w.layout.plugs.length - 1;
            const open = isSeal
              ? w.field.sample(pl.pos.x, pl.pos.y, pl.pos.z) < -0.6
              : segmentClear(w.field, a, b, 0.3);
            if (open && pl.pos.distanceTo(new Vector3(ev.pos.x, ev.pos.y, ev.pos.z)) < 8) {
              this.openedPlugs.add(i);
              this.toast(isSeal ? 'You blasted through the dirt wall — a miner was sealed in there!' : 'Path blasted open — the shaft continues down', 'good');
            }
          });
          break;
        case 'playerDie':
          this.lowHpWarned = false;
          break;
        case 'shockwave':
          if (ev.hits > 0) this.once('shock-hit', 'Shockwave! Creatures knocked back and stunned — recharges in 2 s', 'good');
          break;
      }
    }
  }

  /** Call every frame. */
  update(dt: number, yaw: number) {
    const w = this.world;
    const p = w.player;
    if (w.status !== 'playing' || !p.alive) return;
    this.sinceProgress += dt;

    // First encounters
    for (const e of w.enemies) {
      if (!e.alive || e.pos.distanceTo(p.pos) > 14) continue;
      if (e.kind === 'spider') this.once('spider', 'Cave spiders leap at you — keep your distance, right-click Shockwave to shove them', 'bad');
      if (e.kind === 'bat') this.once('bat', 'Bats circle and swoop — shoot them as they dive in', 'bad');
    }

    // Entering a wide gallery
    w.layout.galleries.forEach((g, i) => {
      const dx = p.pos.x - g.center.x, dz = p.pos.z - g.center.z, dy = p.pos.y - g.center.y;
      if (Math.hypot(dx, dz) < g.radius * 0.8 && dy > -5 && dy < 6) {
        const cage = w.cages[i];
        const hasMiner = cage && !cage.freed;
        this.once(`gallery${i}`, hasMiner ? 'A wide cavern — a trapped miner is somewhere in here. Search it!' : 'A wide cavern — room to fight', 'info');
      }
    });

    // Low health
    if (!this.lowHpWarned && p.hp < p.maxHp * 0.3) {
      this.lowHpWarned = true;
      this.toast('Health low! Back off and use Shockwave to make space', 'bad');
    }

    // Periodic directional nudge when nothing is happening
    if (this.sinceProgress > this.nudgeEvery) {
      this.sinceProgress = 0;
      const n = this.nearestCage();
      if (n) this.toast(`Nearest trapped miner: ${Math.round(n.d)} m, ${describeDir(p.pos, n.pos, yaw)}`, 'info');
      else if (w.allFreed) this.toast(`Extraction lift: ${Math.round(p.pos.distanceTo(w.lift))} m, ${describeDir(p.pos, w.lift, yaw)}`, 'info');
    }
  }

  /** Low-priority hint when nothing more urgent is shown. */
  fallbackHint(yaw: number): HudState['hint'] {
    const w = this.world;
    const p = w.player;
    const n = this.nearestCage();
    if (n && n.d < 4.5) return { key: '!', text: '{key} Touch the cage to free the miner' };
    if (n && n.d < 22) return { key: '!', text: `{key} Trapped miner ${Math.round(n.d)} m — ${describeDir(p.pos, n.pos, yaw)}` };
    if (p.altCd <= 0 && w.enemies.some((e) => e.alive && e.pos.distanceTo(p.pos) < 4)) {
      return { key: 'RMB', text: '{key} Shockwave — shove them back!' };
    }
    return null;
  }
}
