import { hash3 } from '../core/rng';
import { Field, MAT } from './field';

export interface ChunkMesh {
  positions: Float32Array;
  colors: Float32Array;
  triCount: number;
}

/** Base colors (linear-ish sRGB 0..1) per material: [top, side] tints. */
const PALETTE: Record<number, [number, number, number]> = {
  [MAT.DIRT]: [0.62, 0.38, 0.24],
  [MAT.ROCK]: [0.47, 0.31, 0.40],
  [MAT.BEDROCK]: [0.24, 0.20, 0.33],
};

const EDGES: [number, number][] = [
  [0, 1], [2, 3], [4, 5], [6, 7], // x edges
  [0, 2], [1, 3], [4, 6], [5, 7], // y edges
  [0, 4], [1, 5], [2, 6], [3, 7], // z edges
];

/**
 * Naive surface nets over cells [c0, c0+size) of `field`.
 * Emits a non-indexed, flat-shadable triangle soup with per-face vertex colors.
 * Each sign-changing grid edge is owned by the chunk containing its start point,
 * so adjacent chunks never duplicate faces.
 */
export type Palette = Record<number, [number, number, number]>;

export function meshChunk(field: Field, ci0: number, cj0: number, ck0: number, size: number, palette: Palette = PALETTE): ChunkMesh {
  const vs = field.vs;
  // Cell-vertex cache covers cells [c0-1, c0+size)
  const n = size + 1;
  const cellPos = new Float32Array(n * n * n * 3);
  const cellHas = new Uint8Array(n * n * n);
  const cIdx = (a: number, b: number, c: number) => a + n * (b + n * c);

  const corner = new Float32Array(8);
  for (let c = 0; c < n; c++) for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
    const i = ci0 - 1 + a, j = cj0 - 1 + b, k = ck0 - 1 + c;
    if (i < 0 || j < 0 || k < 0 || i >= field.cx || j >= field.cy || k >= field.cz) continue;
    let mask = 0;
    for (let q = 0; q < 8; q++) {
      const dv = field.get(i + (q & 1), j + ((q >> 1) & 1), k + ((q >> 2) & 1));
      corner[q] = dv;
      if (dv > 0) mask |= 1 << q;
    }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    for (const [e0, e1] of EDGES) {
      const d0 = corner[e0], d1 = corner[e1];
      if ((d0 > 0) === (d1 > 0)) continue;
      const t = d0 / (d0 - d1);
      sx += (e0 & 1) + (((e1 & 1) - (e0 & 1)) * t);
      sy += ((e0 >> 1) & 1) + ((((e1 >> 1) & 1) - ((e0 >> 1) & 1)) * t);
      sz += ((e0 >> 2) & 1) + ((((e1 >> 2) & 1) - ((e0 >> 2) & 1)) * t);
      cnt++;
    }
    const id = cIdx(a, b, c);
    cellHas[id] = 1;
    cellPos[id * 3] = (i + sx / cnt) * vs;
    cellPos[id * 3 + 1] = (j + sy / cnt) * vs;
    cellPos[id * 3 + 2] = (k + sz / cnt) * vs;
  }

  const pos: number[] = [];
  const col: number[] = [];

  const emitQuad = (q: number[], flip: boolean, mat: number, gi: number, gj: number, gk: number) => {
    for (const id of q) if (!cellHas[id]) return;
    const order = flip ? [q[0], q[3], q[2], q[0], q[2], q[1]] : [q[0], q[1], q[2], q[0], q[2], q[3]];
    const base = palette[mat] ?? palette[MAT.ROCK] ?? PALETTE[MAT.ROCK];
    // Two triangles, each with its own color jitter for a faceted look.
    for (let t = 0; t < 2; t++) {
      const jit = 0.82 + hash3(gi * 2 + t, gj, gk, mat) * 0.3;
      // Depth tint: deeper -> cooler/purpler
      const depthT = 1 - gj / field.cy;
      const r = base[0] * jit * (1 - depthT * 0.15);
      const g = base[1] * jit * (1 - depthT * 0.1);
      const b = base[2] * jit * (1 + depthT * 0.12);
      for (let v = 0; v < 3; v++) {
        const id = order[t * 3 + v];
        pos.push(cellPos[id * 3], cellPos[id * 3 + 1], cellPos[id * 3 + 2]);
        col.push(r, g, b);
      }
    }
  };

  for (let c = 1; c < n; c++) for (let b = 1; b < n; b++) for (let a = 1; a < n; a++) {
    const i = ci0 - 1 + a, j = cj0 - 1 + b, k = ck0 - 1 + c;
    if (i >= field.nx || j >= field.ny || k >= field.nz) continue;
    const d0 = field.get(i, j, k);
    const s0 = d0 > 0;
    // +x edge: quad of cells (a, b-1..b, c-1..c)
    if (i + 1 < field.nx) {
      const s1 = field.get(i + 1, j, k) > 0;
      if (s0 !== s1) {
        const mat = s0 ? field.mat(i, j, k) : field.mat(i + 1, j, k);
        emitQuad([cIdx(a, b - 1, c - 1), cIdx(a, b, c - 1), cIdx(a, b, c), cIdx(a, b - 1, c)], !s0, mat, i, j, k);
      }
    }
    if (j + 1 < field.ny) {
      const s1 = field.get(i, j + 1, k) > 0;
      if (s0 !== s1) {
        const mat = s0 ? field.mat(i, j, k) : field.mat(i, j + 1, k);
        emitQuad([cIdx(a - 1, b, c - 1), cIdx(a - 1, b, c), cIdx(a, b, c), cIdx(a, b, c - 1)], !s0, mat, i, j, k);
      }
    }
    if (k + 1 < field.nz) {
      const s1 = field.get(i, j, k + 1) > 0;
      if (s0 !== s1) {
        const mat = s0 ? field.mat(i, j, k) : field.mat(i, j, k + 1);
        emitQuad([cIdx(a - 1, b - 1, c), cIdx(a, b - 1, c), cIdx(a, b, c), cIdx(a - 1, b, c)], !s0, mat, i, j, k);
      }
    }
  }

  return { positions: new Float32Array(pos), colors: new Float32Array(col), triCount: pos.length / 9 };
}
