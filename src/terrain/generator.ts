import { Vector3 } from 'three';
import { Noise3 } from '../core/noise';
import { Rng } from '../core/rng';
import { DMAX, Field, MAT } from './field';
import { raycast } from './query';

export type EnemyKind = 'spider' | 'bat';

export interface LayerLayout {
  seed: number;
  /** Depth in meters of the field top (y = sizeY) below the surface. */
  depthTop: number;
  spawn: Vector3;
  cages: Vector3[];
  lift: Vector3;
  pickups: Vector3[];
  enemies: { kind: EnemyKind; pos: Vector3 }[];
  lanterns: { pos: Vector3; normal: Vector3 }[];
  crystals: { pos: Vector3; normal: Vector3; color: 'purple' | 'amber' | 'teal'; scale: number }[];
  plugs: { pos: Vector3; radius: number }[];
  shaft: { pos: Vector3; radius: number }[];
  /** Wide open areas (combat arenas) between narrow shaft sections. */
  galleries: { center: Vector3; radius: number }[];
  solvable: boolean;
}

export interface Layer {
  field: Field;
  layout: LayerLayout;
}

export const LAYER_CELLS = { x: 48, y: 128, z: 48 } as const;
const SHELL = 2; // bedrock shell thickness in cells

type Shape = (x: number, y: number, z: number) => number; // signed distance to cavity (negative inside)

function capsule(a: Vector3, b: Vector3, ra: number, rb: number): Shape {
  const ab = new Vector3().subVectors(b, a);
  const l2 = ab.lengthSq();
  return (x, y, z) => {
    const px = x - a.x, py = y - a.y, pz = z - a.z;
    const t = Math.max(0, Math.min(1, (px * ab.x + py * ab.y + pz * ab.z) / l2));
    const dx = px - ab.x * t, dy = py - ab.y * t, dz = pz - ab.z * t;
    return Math.sqrt(dx * dx + dy * dy + dz * dz) - (ra + (rb - ra) * t);
  };
}

/** Flattened ellipsoid chamber with a flat floor at c.y - floorDrop. */
function chamber(c: Vector3, r: number, ry: number, floorDrop: number): Shape {
  return (x, y, z) => {
    const dx = (x - c.x) / r, dy = (y - c.y) / ry, dz = (z - c.z) / r;
    const e = (Math.sqrt(dx * dx + dy * dy + dz * dz) - 1) * Math.min(r, ry);
    return Math.max(e, c.y - floorDrop - y);
  };
}

/** Biome knobs the generator understands (a Biome from sim/run satisfies this). */
export interface GenParams {
  dirtThreshold: number;
  crystalCount: number;
  /** Weights for [purple, amber, teal]. */
  crystalWeights: [number, number, number];
  bats: number;
  extraSpiders: number;
}

export const DEFAULT_GEN: GenParams = {
  dirtThreshold: 0.22,
  crystalCount: 40,
  crystalWeights: [0.6, 0.15, 0.25],
  bats: 4,
  extraSpiders: 0,
};

export function generateLayer(seed: number, depthTop = 100, gen: GenParams = DEFAULT_GEN, layerIndex = 0): Layer {
  for (let attempt = 0; attempt < 8; attempt++) {
    const layer = tryGenerate(seed, attempt, depthTop, gen, layerIndex);
    if (layer.layout.solvable) return layer;
  }
  return tryGenerate(seed, 0, depthTop, gen, layerIndex);
}

function tryGenerate(seed: number, attempt: number, depthTop: number, gen: GenParams, layerIndex: number): Layer {
  const rng = new Rng(seed * 7919 + attempt * 104729 + 1);
  const noise = new Noise3(Math.floor(rng.next() * 1e9));
  const matNoise = new Noise3(Math.floor(rng.next() * 1e9));
  const { x: CX, y: CY, z: CZ } = LAYER_CELLS;
  const field = new Field(CX, CY, CZ, 1);
  const midX = CX / 2, midZ = CZ / 2;
  const lo = 12, hi = CX - 12;

  // --- Main shaft: random walk downward ---
  const shaft: { pos: Vector3; radius: number }[] = [];
  let px = midX + rng.range(-4, 4), pz = midZ + rng.range(-4, 4);
  for (let y = CY - 12; y >= 9; y -= 8) {
    shaft.push({ pos: new Vector3(px, y, pz), radius: rng.range(5, 7) });
    px = Math.max(lo, Math.min(hi, px + rng.range(-4, 4)));
    pz = Math.max(lo, Math.min(hi, pz + rng.range(-4, 4)));
  }
  const shaftAt = (y: number) => {
    let best = shaft[0];
    for (const s of shaft) if (Math.abs(s.pos.y - y) < Math.abs(best.pos.y - y)) best = s;
    return best;
  };

  const cavities: Shape[] = [];
  const detail: number[] = []; // per-cavity noise amplitude
  for (let n = 0; n < shaft.length - 1; n++) {
    cavities.push(capsule(shaft[n].pos, shaft[n + 1].pos, shaft[n].radius, shaft[n + 1].radius));
    detail.push(1.8);
  }
  // Top start chamber sits beside the shaft mouth so the hero starts on a ledge
  // looking over the drop. Pick the side with the most room.
  let topDir = new Vector3(1, 0, 0);
  let bestRoom = -Infinity;
  for (let a = 0; a < 8; a++) {
    const ang = (a / 8) * Math.PI * 2;
    const d = new Vector3(Math.cos(ang), 0, Math.sin(ang));
    const c = shaft[0].pos.clone().addScaledVector(d, 9);
    const room = Math.min(c.x, CX - c.x, c.z, CZ - c.z);
    if (room > bestRoom) {
      bestRoom = room;
      topDir = d;
    }
  }
  const top = shaft[0].pos.clone().addScaledVector(topDir, 7).add(new Vector3(0, 1, 0));
  top.x = Math.max(9, Math.min(CX - 9, top.x));
  top.z = Math.max(9, Math.min(CZ - 9, top.z));
  cavities.push(chamber(top, 7, 6, 3));
  detail.push(0.8);
  const spawnPoint = top.clone().addScaledVector(topDir, 3);
  const bottomS = shaft[shaft.length - 1];
  const bottom = new Vector3(bottomS.pos.x, 9, bottomS.pos.z);
  cavities.push(chamber(bottom, 9, 6, 4));
  detail.push(0.8);

  // --- Wide galleries: open combat arenas alternating with the narrow shaft ---
  const galleries: { center: Vector3; r: number }[] = [];
  for (const gy0 of [CY - 32, CY * 0.44]) {
    const gy = gy0 + rng.range(-2, 2);
    const s = shaftAt(gy);
    const c = new Vector3(
      s.pos.x + (midX - s.pos.x) * 0.6 + rng.range(-2, 2),
      gy,
      s.pos.z + (midZ - s.pos.z) * 0.6 + rng.range(-2, 2),
    );
    const room = Math.min(c.x, CX - c.x, c.z, CZ - c.z) - 4.5;
    const r = Math.max(11, Math.min(17, room));
    galleries.push({ center: c, r });
    cavities.push(chamber(c, r, 6, 4)); // ~10m tall, flat floor 4m below center
    detail.push(1.6);
  }
  /** A floor-level point in a gallery, preferring spots far from the shaft pit. */
  const galleryPoint = (g: { center: Vector3; r: number }, maxFrac: number, avoid: Vector3[] = [], minAvoid = 0) => {
    const s = shaftAt(g.center.y);
    let best = g.center.clone();
    let bestScore = -Infinity;
    for (let t = 0; t < 24; t++) {
      const ang = rng.range(0, Math.PI * 2);
      const d = rng.range(0.35, maxFrac) * g.r;
      const p = new Vector3(g.center.x + Math.cos(ang) * d, g.center.y, g.center.z + Math.sin(ang) * d);
      const fromShaft = Math.hypot(p.x - s.pos.x, p.z - s.pos.z) - s.radius;
      if (fromShaft < 2.5) continue;
      if (avoid.some((a) => Math.hypot(a.x - p.x, a.z - p.z) < minAvoid)) continue;
      const score = fromShaft + rng.range(0, 3);
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  };
  // A caged miner on the far side of each gallery: you have to go look for them
  const galleryCages = galleries.map((g) => galleryPoint(g, 0.68));

  // Pillars (cover) and floor mounds inside galleries
  const pillars: { x: number; z: number; y: number; r: number }[] = [];
  const mounds: { pos: Vector3; r: number }[] = [];
  galleries.forEach((g, gi) => {
    const n = rng.int(3, 5);
    for (let p = 0; p < n; p++) {
      const avoid = [galleryCages[gi], ...pillars.map((q) => new Vector3(q.x, g.center.y, q.z))];
      const pt = galleryPoint(g, 0.7, avoid, 4.5);
      if (pt.equals(g.center)) continue;
      pillars.push({ x: pt.x, z: pt.z, y: g.center.y, r: rng.range(1.2, 2.1) });
    }
    for (let m = 0; m < 3; m++) {
      const pt = galleryPoint(g, 0.7, [galleryCages[gi]], 3.5);
      mounds.push({ pos: new Vector3(pt.x, g.center.y - 4, pt.z), r: rng.range(1.4, 2.3) });
    }
  });

  // --- One side chamber, sealed behind a dirt wall, holds the last miner ---
  const sealed = 0;
  const chambers: { center: Vector3; mouth: Vector3; tunnelMid: Vector3 }[] = [];
  for (const cy0 of [26]) {
    const y = cy0 + rng.range(-3, 3);
    const s = shaftAt(y);
    let best: Vector3 | null = null;
    // Prefer the direction with most room from the shell
    for (let tries = 0; tries < 12; tries++) {
      const ang = rng.range(0, Math.PI * 2);
      const dir = new Vector3(Math.cos(ang), 0, Math.sin(ang));
      const cand = new Vector3(s.pos.x, y, s.pos.z).addScaledVector(dir, s.radius + 7);
      const room = Math.min(cand.x, CX - cand.x, cand.z, CZ - cand.z);
      if (!best || room > Math.min(best.x, CX - best.x, best.z, CZ - best.z)) best = cand;
    }
    const center = best!;
    center.x = Math.max(8, Math.min(CX - 8, center.x));
    center.z = Math.max(8, Math.min(CZ - 8, center.z));
    const mouth = new Vector3(s.pos.x, y, s.pos.z);
    cavities.push(chamber(center, 4.5, 3.4, 2));
    detail.push(0.6);
    cavities.push(capsule(mouth, center, 2.9, 2.9));
    detail.push(0.5);
    chambers.push({ center, mouth, tunnelMid: mouth.clone().lerp(center, 0.6) });
  }

  // --- Dirt plugs blocking the narrow shaft between the wide areas (must blast through) ---
  const g0Floor = galleries[0].center.y - 4, g1Ceil = galleries[1].center.y + 6, g1Floor = galleries[1].center.y - 4;
  const plugYs = [(g0Floor + g1Ceil) / 2, Math.max(36, g1Floor - 10)];
  const plugs: { pos: Vector3; radius: number; half: number }[] = plugYs.map((y) => {
    const s = shaftAt(y);
    return { pos: new Vector3(s.pos.x, s.pos.y, s.pos.z), radius: s.radius + 3.5, half: 1.6 };
  });
  const sealPlug = { pos: chambers[sealed].tunnelMid, radius: 3.3 };

  // --- Rock ledges/outcrops to perch on ---
  const ledges: { pos: Vector3; r: number }[] = [];
  for (let n = 1; n < shaft.length - 1; n++) {
    if (!rng.chance(0.55)) continue;
    const s = shaft[n];
    if (galleries.some((g) => Math.abs(s.pos.y - g.center.y) < 9)) continue;
    const ang = rng.range(0, Math.PI * 2);
    ledges.push({ pos: s.pos.clone().add(new Vector3(Math.cos(ang) * s.radius, rng.range(-2, 2), Math.sin(ang) * s.radius)), r: rng.range(2, 2.8) });
  }

  // --- Fill the field ---
  for (let k = 0; k < field.nz; k++) for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
    const id = field.idx(i, j, k);
    const x = i, y = j, z = k;
    const shell = Math.min(i, j, k, field.nx - 1 - i, field.ny - 1 - j, field.nz - 1 - k);
    if (shell < SHELL) {
      field.d[id] = DMAX;
      field.m[id] = MAT.BEDROCK;
      continue;
    }
    const n1 = noise.get(x * 0.11, y * 0.11, z * 0.11);
    const n2 = noise.get(x * 0.31 + 50, y * 0.31, z * 0.31);
    let s = DMAX;
    for (let c = 0; c < cavities.length; c++) {
      const dc = cavities[c](x, y, z) + (n1 * 0.75 + n2 * 0.25) * detail[c];
      if (dc < s) s = dc;
    }
    for (const l of ledges) {
      const dl = l.r - Math.hypot(x - l.pos.x, (y - l.pos.y) * 1.6, z - l.pos.z);
      if (dl > s) s = dl;
    }
    for (const p of pillars) {
      const dl = Math.min(p.r + n1 * 0.4 - Math.hypot(x - p.x, z - p.z), 9 - Math.abs(y - p.y));
      if (dl > s) s = dl;
    }
    for (const m of mounds) {
      const dl = m.r - Math.hypot(x - m.pos.x, (y - m.pos.y) * 1.3, z - m.pos.z);
      if (dl > s) s = dl;
    }
    let mat: number = MAT.ROCK;
    const mn = matNoise.get(x * 0.07, y * 0.07, z * 0.07);
    if (mn > gen.dirtThreshold) mat = MAT.DIRT;
    for (const p of plugs) {
      const radial = Math.hypot(x - p.pos.x, z - p.pos.z) - p.radius;
      const dp = -Math.max(radial, Math.abs(y - p.pos.y) - p.half);
      if (dp > s) s = dp;
      if (dp > -1.2) mat = MAT.DIRT;
    }
    {
      const ds = sealPlug.radius - sealPlug.pos.distanceTo(new Vector3(x, y, z));
      if (ds > s) s = ds;
      if (ds > -1.2) mat = MAT.DIRT;
    }
    // Bedrock buttresses near the shell keep the layer's silhouette
    if (shell < SHELL + 2 && n2 > 0.25) mat = MAT.BEDROCK;
    field.d[id] = Math.max(-DMAX, Math.min(DMAX, s));
    field.m[id] = mat;
  }

  // --- Place objects using rays against the finished field ---
  const down = new Vector3(0, -1, 0);
  const floorBelow = (p: Vector3, lift = 0) => {
    const hit = raycast(field, p, down, 30);
    return hit ? hit.point.clone().add(new Vector3(0, lift, 0)) : p.clone();
  };
  const spawn = floorBelow(spawnPoint, 1.0);
  // Cage order top-to-bottom: gallery 1, gallery 2, sealed side chamber
  const cages = [...galleryCages.map((p) => floorBelow(p.clone())), ...chambers.map((c) => floorBelow(c.center.clone()))];
  const lift = floorBelow(bottom.clone());

  const pickups: Vector3[] = [];
  // One pickup near spawn, one hidden in each gallery (reward for exploring the wide areas)
  pickups.push(floorBelow(top.clone().add(new Vector3(rng.range(-3, 3), 0, rng.range(-3, 3))), 0.4));
  galleries.forEach((g, gi) => pickups.push(floorBelow(galleryPoint(g, 0.7, [galleryCages[gi]], 6), 0.4)));

  const enemies: { kind: EnemyKind; pos: Vector3 }[] = [];
  const guards = gen.extraSpiders + Math.floor(layerIndex / 2); // deeper = guarded harder
  galleries.forEach((g, gi) => {
    for (let e = 0; e < 2 + gi + guards; e++) {
      enemies.push({ kind: 'spider', pos: floorBelow(galleryPoint(g, 0.7), 0.6) });
    }
    const bp = g.center.clone().add(new Vector3(rng.range(-4, 4), 2, rng.range(-4, 4)));
    enemies.push({ kind: 'bat', pos: bp });
  });
  chambers.forEach((c) => {
    for (let e = 0; e < 1 + guards; e++) {
      enemies.push({ kind: 'spider', pos: floorBelow(c.center.clone().add(new Vector3(rng.range(-2, 2), 0, rng.range(-2, 2))), 0.6) });
    }
  });
  const narrowNodes = shaft.filter((s) => !galleries.some((g) => Math.abs(s.pos.y - g.center.y) < 9));
  for (let b = 0; b < gen.bats + layerIndex; b++) {
    const s = narrowNodes[rng.int(0, narrowNodes.length - 1)] ?? shaft[2];
    enemies.push({ kind: 'bat', pos: s.pos.clone().add(new Vector3(rng.range(-2, 2), rng.range(-2, 2), rng.range(-2, 2))) });
  }

  // Lanterns and crystals on walls via rays from the shaft axis
  const lanterns: LayerLayout['lanterns'] = [];
  const crystals: LayerLayout['crystals'] = [];
  const wallHit = (from: Vector3, maxD: number) => {
    const ang = rng.range(0, Math.PI * 2);
    const dir = new Vector3(Math.cos(ang), rng.range(-0.5, 0.3), Math.sin(ang)).normalize();
    return raycast(field, from, dir, maxD);
  };
  for (let n = 0; n < shaft.length; n += 1) {
    const h = wallHit(shaft[n].pos, 14);
    if (h && n % 2 === 0) lanterns.push({ pos: h.point.clone().addScaledVector(h.normal, 0.2), normal: h.normal });
  }
  for (const c of chambers) {
    const h = wallHit(c.center.clone().add(new Vector3(0, 1, 0)), 8);
    if (h) lanterns.push({ pos: h.point.clone().addScaledVector(h.normal, 0.2), normal: h.normal });
  }
  for (const g of galleries) {
    for (let l = 0; l < 4; l++) {
      const h = wallHit(g.center.clone().add(new Vector3(0, 1, 0)), g.r + 8);
      if (h) lanterns.push({ pos: h.point.clone().addScaledVector(h.normal, 0.2), normal: h.normal });
    }
  }
  for (let n = 0; n < gen.crystalCount; n++) {
    // 60% along the shaft, 40% around the galleries
    const g = galleries[n % 2];
    const from = rng.chance(0.4)
      ? g.center.clone().add(new Vector3(0, rng.range(-2, 3), 0))
      : shaft[rng.int(0, shaft.length - 1)].pos.clone().add(new Vector3(0, rng.range(-4, 4), 0));
    const h = wallHit(from, g.r + 8);
    if (!h) continue;
    const [wp, wa, wt] = gen.crystalWeights;
    const roll = rng.next() * (wp + wa + wt);
    const color = roll < wp ? 'purple' : roll < wp + wa ? 'amber' : 'teal';
    crystals.push({ pos: h.point.clone(), normal: h.normal, color, scale: rng.range(0.6, 1.6) });
  }

  const layout: LayerLayout = {
    seed,
    depthTop,
    spawn,
    cages,
    lift,
    pickups,
    enemies,
    lanterns,
    crystals,
    plugs: [...plugs.map((p) => ({ pos: p.pos, radius: p.radius })), sealPlug],
    shaft,
    galleries: galleries.map((g) => ({ center: g.center.clone(), radius: g.r })),
    solvable: false,
  };
  // Spawn must stand on a floor (not hover above the shaft)
  const spawnFloor = field.sample(spawn.x, spawn.y - 1.3, spawn.z) > -0.4;
  layout.solvable = spawnFloor && checkSolvable(field, layout);
  return { field, layout };
}

/**
 * BFS over grid points from spawn. Passable = air with clearance, or dirt (blastable).
 * Rock and bedrock block. All cages and the lift must be reachable.
 */
export function checkSolvable(field: Field, layout: LayerLayout): boolean {
  const visited = new Uint8Array(field.nx * field.ny * field.nz);
  const pass = (i: number, j: number, k: number) => {
    if (!field.inGrid(i, j, k)) return false;
    const id = field.idx(i, j, k);
    return field.d[id] < -0.45 || field.m[id] === MAT.DIRT && field.d[id] < DMAX;
  };
  const toIdx = (p: Vector3) => [Math.round(p.x), Math.round(p.y + 0.6), Math.round(p.z)] as const;
  const [si, sj, sk] = toIdx(layout.spawn);
  if (!pass(si, sj, sk)) return false;
  const queue = new Int32Array(field.nx * field.ny * field.nz);
  let qh = 0, qt = 0;
  queue[qt++] = field.idx(si, sj, sk);
  visited[field.idx(si, sj, sk)] = 1;
  const nx = field.nx, nxy = field.nx * field.ny;
  while (qh < qt) {
    const id = queue[qh++];
    const i = id % nx, j = Math.floor(id / nx) % field.ny, k = Math.floor(id / nxy);
    const nb = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (const [a, b, c] of nb) {
      const ni = i + a, nj = j + b, nk = k + c;
      if (!pass(ni, nj, nk)) continue;
      const nid = field.idx(ni, nj, nk);
      if (visited[nid]) continue;
      visited[nid] = 1;
      queue[qt++] = nid;
    }
  }
  const reached = (p: Vector3) => {
    const [i, j, k] = toIdx(p);
    for (let dj = 0; dj <= 2; dj++) for (let di = -1; di <= 1; di++) for (let dk = -1; dk <= 1; dk++) {
      if (field.inGrid(i + di, j + dj, k + dk) && visited[field.idx(i + di, j + dj, k + dk)]) return true;
    }
    return false;
  };
  return layout.cages.every(reached) && reached(layout.lift);
}
