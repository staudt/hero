import { Rng } from './rng';

/** Seeded 3D gradient (Perlin) noise. Output roughly in [-1, 1]. */
export class Noise3 {
  private perm = new Uint8Array(512);
  private static G = [
    [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
    [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
    [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
  ];

  constructor(seed: number) {
    const rng = new Rng(seed);
    const p = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      [p[i], p[j]] = [p[j], p[i]];
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
  }

  private grad(h: number, x: number, y: number, z: number): number {
    const g = Noise3.G[h % 12];
    return g[0] * x + g[1] * y + g[2] * z;
  }

  get(x: number, y: number, z: number): number {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    const xf = x - X, yf = y - Y, zf = z - Z;
    const xi = X & 255, yi = Y & 255, zi = Z & 255;
    const u = fade(xf), v = fade(yf), w = fade(zf);
    const p = this.perm;
    const a = p[xi] + yi, aa = p[a] + zi, ab = p[a + 1] + zi;
    const b = p[xi + 1] + yi, ba = p[b] + zi, bb = p[b + 1] + zi;
    const x1 = lerp(this.grad(p[aa], xf, yf, zf), this.grad(p[ba], xf - 1, yf, zf), u);
    const x2 = lerp(this.grad(p[ab], xf, yf - 1, zf), this.grad(p[bb], xf - 1, yf - 1, zf), u);
    const y1 = lerp(x1, x2, v);
    const x3 = lerp(this.grad(p[aa + 1], xf, yf, zf - 1), this.grad(p[ba + 1], xf - 1, yf, zf - 1), u);
    const x4 = lerp(this.grad(p[ab + 1], xf, yf - 1, zf - 1), this.grad(p[bb + 1], xf - 1, yf - 1, zf - 1), u);
    const y2 = lerp(x3, x4, v);
    return lerp(y1, y2, w);
  }
}

function fade(t: number) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}
function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}
