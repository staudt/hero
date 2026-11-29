import { Vector3 } from 'three';
import { T } from '../../core/tuning';
import { raycast } from '../../terrain/query';
import type { DirectorCtx, EnemyKind, SpawnRequest } from './types';

const MAX_ALIVE = 14;
const MAX_TRIES = 40;
/** Tries before the view-cone / floor-preference constraints are relaxed. */
const STRICT_TRIES = 28;
const COS_70 = Math.cos((70 * Math.PI) / 180);

/** The "Threat Clock": accumulates threat over time and spawns waves of burrowing creatures. */
export class ThreatDirector {
  threat = 0;
  level = 0;

  /** 0..1 toward the next wave threshold. */
  get progress(): number {
    const p = (this.threat - this.level * T.threatWaveEvery) / T.threatWaveEvery;
    return p < 0 ? 0 : p > 1 ? 1 : p;
  }

  onBlast(): void {
    this.threat += T.threatPerBlast;
  }

  onRescue(): void {
    this.threat = Math.max(this.level * T.threatWaveEvery, this.threat + T.threatPerRescue);
  }

  update(ctx: DirectorCtx): { spawns: SpawnRequest[]; wave: number | null } {
    this.threat += T.threatBaseRate * (1 + 0.25 * ctx.layerIndex) * ctx.dt;
    if (this.threat < (this.level + 1) * T.threatWaveEvery) return { spawns: [], wave: null };

    this.level++;
    const size = Math.min(8, 2 + this.level);
    const count = Math.max(0, Math.min(size, MAX_ALIVE - ctx.aliveEnemies));
    const batFrac = Math.min(0.6, 0.2 + 0.1 * this.level);
    const nBats = Math.round(count * batFrac);

    const kinds: EnemyKind[] = [];
    for (let i = 0; i < count; i++) kinds.push(i < nBats ? 'bat' : 'spider');

    const spawns: SpawnRequest[] = [];
    for (const kind of kinds) {
      const pos = this.findSpawn(ctx, kind, spawns);
      if (pos) spawns.push({ kind, pos, burrow: true });
    }
    return { spawns, wave: this.level };
  }

  private findSpawn(ctx: DirectorCtx, kind: EnemyKind, taken: SpawnRequest[]): Vector3 | null {
    const fx = -Math.sin(ctx.playerYaw);
    const fz = -Math.cos(ctx.playerYaw);
    const dir = new Vector3();
    for (let t = 0; t < MAX_TRIES; t++) {
      const strict = t < STRICT_TRIES;
      const a = ctx.rng.range(0, Math.PI * 2);
      const y = ctx.rng.range(-0.8, 0.8);
      const h = Math.sqrt(1 - y * y);
      dir.set(Math.cos(a) * h, y, Math.sin(a) * h);

      if (strict) {
        // Prefer directions outside +-70 degrees of the view direction.
        const hl = Math.hypot(dir.x, dir.z);
        if (hl > 1e-4 && (dir.x * fx + dir.z * fz) / hl >= COS_70) continue;
      }

      const hit = raycast(ctx.field, ctx.playerPos, dir, 22);
      if (!hit || hit.dist < 7 || hit.dist > 22) continue;
      if (strict && kind === 'spider' && hit.normal.y <= -0.2) continue;

      const spawn = hit.point.clone().addScaledVector(hit.normal, 0.7);
      if (ctx.field.sample(spawn.x, spawn.y, spawn.z) >= -0.3) continue;
      let near = false;
      for (const s of taken) {
        if (s.pos.distanceTo(spawn) < 3) { near = true; break; }
      }
      if (near) continue;
      return spawn;
    }
    return null;
  }
}
