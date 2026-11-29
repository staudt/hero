import { hash3 } from '../core/rng';
import { T } from '../core/tuning';
import { DMAX, Field, MAT } from './field';

export interface CarveResult {
  /** Inclusive grid-point bounds that changed (for remeshing). */
  min: [number, number, number];
  max: [number, number, number];
  dirt: number;
  rock: number;
  changed: boolean;
}

export interface CarveOptions {
  /** Only affect these materials (default: dirt + rock). */
  only?: number[];
  /** Radius jitter amplitude for rough craters. */
  roughness?: number;
}

/**
 * Subtract a sphere from the solid. Hardness scales the effective radius per point,
 * so rock needs repeated blasts. Bedrock and the boundary shell never change.
 */
export function carveSphere(field: Field, x: number, y: number, z: number, r: number, opts: CarveOptions = {}): CarveResult {
  const vs = field.vs;
  const rough = opts.roughness ?? 0.35;
  const only = opts.only;
  const reach = r + 1;
  const i0 = Math.max(1, Math.floor((x - reach) / vs)), i1 = Math.min(field.nx - 2, Math.ceil((x + reach) / vs));
  const j0 = Math.max(1, Math.floor((y - reach) / vs)), j1 = Math.min(field.ny - 2, Math.ceil((y + reach) / vs));
  const k0 = Math.max(1, Math.floor((z - reach) / vs)), k1 = Math.min(field.nz - 2, Math.ceil((z + reach) / vs));
  const res: CarveResult = { min: [i1, j1, k1], max: [i0, j0, k0], dirt: 0, rock: 0, changed: false };

  for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const id = field.idx(i, j, k);
    const mat = field.m[id];
    if (mat === MAT.BEDROCK) continue;
    if (only && !only.includes(mat)) continue;
    const f = mat === MAT.ROCK ? T.carveFactor.rock : T.carveFactor.dirt;
    const dx = i * vs - x, dy = j * vs - y, dz = k * vs - z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const rr = r * f + (hash3(i, j, k, 7) - 0.5) * 2 * rough;
    const nd = Math.max(-DMAX, dist - rr);
    const old = field.d[id];
    if (nd < old) {
      if (old > 0 && nd <= 0) {
        if (mat === MAT.ROCK) res.rock++;
        else res.dirt++;
      }
      field.d[id] = nd;
      res.changed = true;
      if (i < res.min[0]) res.min[0] = i;
      if (j < res.min[1]) res.min[1] = j;
      if (k < res.min[2]) res.min[2] = k;
      if (i > res.max[0]) res.max[0] = i;
      if (j > res.max[1]) res.max[1] = j;
      if (k > res.max[2]) res.max[2] = k;
    }
  }
  return res;
}
