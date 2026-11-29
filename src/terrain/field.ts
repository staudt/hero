import type { Vector3 } from 'three';

/** Material ids stored per grid point. */
export const MAT = { AIR: 0, DIRT: 1, ROCK: 2, BEDROCK: 3 } as const;
export type Mat = (typeof MAT)[keyof typeof MAT];

/** Clamp range for stored signed distances (meters). */
export const DMAX = 4;

/**
 * Voxel density field. `d` is an approximate signed distance in meters:
 * positive = inside solid, negative = air, surface at 0.
 * Grid points are at world (i, j, k) * vs, from the origin.
 */
export class Field {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly d: Float32Array;
  readonly m: Uint8Array;

  constructor(
    readonly cx: number, // cells per axis
    readonly cy: number,
    readonly cz: number,
    readonly vs = 1,
  ) {
    this.nx = cx + 1;
    this.ny = cy + 1;
    this.nz = cz + 1;
    const n = this.nx * this.ny * this.nz;
    this.d = new Float32Array(n).fill(DMAX);
    this.m = new Uint8Array(n).fill(MAT.ROCK);
  }

  get sizeX() { return this.cx * this.vs; }
  get sizeY() { return this.cy * this.vs; }
  get sizeZ() { return this.cz * this.vs; }

  idx(i: number, j: number, k: number): number {
    return i + this.nx * (j + this.ny * k);
  }

  inGrid(i: number, j: number, k: number): boolean {
    return i >= 0 && j >= 0 && k >= 0 && i < this.nx && j < this.ny && k < this.nz;
  }

  /** Density at grid point; outside the grid counts as solid. */
  get(i: number, j: number, k: number): number {
    if (!this.inGrid(i, j, k)) return DMAX;
    return this.d[this.idx(i, j, k)];
  }

  mat(i: number, j: number, k: number): number {
    if (!this.inGrid(i, j, k)) return MAT.BEDROCK;
    return this.m[this.idx(i, j, k)];
  }

  /** Trilinear sample at world position. */
  sample(x: number, y: number, z: number): number {
    const vs = this.vs;
    const fx = x / vs, fy = y / vs, fz = z / vs;
    const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
    const tx = fx - i, ty = fy - j, tz = fz - k;
    if (i < 0 || j < 0 || k < 0 || i >= this.nx - 1 || j >= this.ny - 1 || k >= this.nz - 1) {
      return this.sampleSlow(i, j, k, tx, ty, tz);
    }
    const d = this.d;
    const sx = 1, sy = this.nx, sz = this.nx * this.ny;
    const b = i + sy * j + sz * k;
    const c00 = d[b] + (d[b + sx] - d[b]) * tx;
    const c10 = d[b + sy] + (d[b + sy + sx] - d[b + sy]) * tx;
    const c01 = d[b + sz] + (d[b + sz + sx] - d[b + sz]) * tx;
    const c11 = d[b + sz + sy] + (d[b + sz + sy + sx] - d[b + sz + sy]) * tx;
    const c0 = c00 + (c10 - c00) * ty;
    const c1 = c01 + (c11 - c01) * ty;
    return c0 + (c1 - c0) * tz;
  }

  private sampleSlow(i: number, j: number, k: number, tx: number, ty: number, tz: number): number {
    const g = (a: number, b: number, c: number) => this.get(a, b, c);
    const c00 = g(i, j, k) + (g(i + 1, j, k) - g(i, j, k)) * tx;
    const c10 = g(i, j + 1, k) + (g(i + 1, j + 1, k) - g(i, j + 1, k)) * tx;
    const c01 = g(i, j, k + 1) + (g(i + 1, j, k + 1) - g(i, j, k + 1)) * tx;
    const c11 = g(i, j + 1, k + 1) + (g(i + 1, j + 1, k + 1) - g(i, j + 1, k + 1)) * tx;
    const c0 = c00 + (c10 - c00) * ty;
    const c1 = c01 + (c11 - c01) * ty;
    return c0 + (c1 - c0) * tz;
  }

  /** Gradient (points toward solid). Writes into out and returns it. */
  gradient(x: number, y: number, z: number, out: Vector3): Vector3 {
    const h = this.vs * 0.5;
    out.x = this.sample(x + h, y, z) - this.sample(x - h, y, z);
    out.y = this.sample(x, y + h, z) - this.sample(x, y - h, z);
    out.z = this.sample(x, y, z + h) - this.sample(x, y, z - h);
    return out;
  }

  /** Material of the nearest grid point. */
  materialAt(x: number, y: number, z: number): number {
    return this.mat(Math.round(x / this.vs), Math.round(y / this.vs), Math.round(z / this.vs));
  }

  /** Material of the most solid grid point in the cell around (x,y,z). */
  solidMaterialNear(x: number, y: number, z: number): number {
    const i0 = Math.floor(x / this.vs), j0 = Math.floor(y / this.vs), k0 = Math.floor(z / this.vs);
    let best = -Infinity, mat: number = MAT.ROCK;
    for (let a = 0; a <= 1; a++) for (let b = 0; b <= 1; b++) for (let c = 0; c <= 1; c++) {
      const dd = this.get(i0 + a, j0 + b, k0 + c);
      if (dd > best) { best = dd; mat = this.mat(i0 + a, j0 + b, k0 + c); }
    }
    return mat;
  }

  /** Simple content hash for determinism tests. */
  hash(): number {
    let h = 2166136261;
    for (let n = 0; n < this.d.length; n += 7) {
      h ^= Math.round(this.d[n] * 1000) + this.m[n] * 31;
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
}
