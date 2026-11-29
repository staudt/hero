import * as THREE from 'three';
import type { GameEvent } from '../../core/events';

/**
 * Visual effects module. All particles live in a handful of InstancedMesh pools
 * (struct-of-arrays state in one Float32Array per pool, swap-remove on death),
 * so update() allocates nothing. Terrain collision for debris uses the supplied
 * signed-distance sampler (positive = inside rock).
 */

const GRAV = 22;
const MAX_LIVE = 600;
const TWO_PI = Math.PI * 2;

// ---- per-particle field layout -------------------------------------------------
const PX = 0, PY = 1, PZ = 2;
const VX = 3, VY = 4, VZ = 5;
const RX = 6, RY = 7, RZ = 8;
const WX = 9, WY = 10, WZ = 11;
const S0 = 12, S1 = 13;
const AGE = 14, LIFE = 15;
const C0 = 16; // 16..18 start rgb
const C1 = 19; // 19..21 end rgb
const A0 = 22;
const SET = 23; // settled flag
const GM = 24; // gravity multiplier
const DRAG = 25;
const STRIDE = 26;

interface Budget { n: number }
type V = { x: number; y: number; z: number };

interface PoolOpts {
  cap: number;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  collide?: boolean;
  randRot?: boolean;
  easeOut?: boolean;
  /** alpha = a0 * (1 - t^fadeExp); only used by alpha pools */
  fadeExp?: number;
  /** seconds at end of life over which scale shrinks to 0 */
  shrink?: number;
  /** seconds of alpha fade-in */
  fadeIn?: number;
}

/** Patch a basic/lambert material so it reads a per-instance alpha attribute. */
function addInstanceAlpha(mat: THREE.Material): void {
  mat.onBeforeCompile = (sh: { vertexShader: string; fragmentShader: string }) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float instAlpha;\nvarying float vInstAlpha;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvInstAlpha = instAlpha;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vInstAlpha;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vInstAlpha;');
  };
  mat.customProgramCacheKey = () => 'fx-instance-alpha';
}

const dummy = new THREE.Object3D();

class Pool {
  readonly mesh: THREE.InstancedMesh;
  readonly d: Float32Array;
  n = 0;
  private readonly cap: number;
  private readonly colors: Float32Array;
  private readonly alphas: Float32Array | null;
  private readonly alphaAttr: THREE.InstancedBufferAttribute | null;
  private readonly collide: boolean;
  private readonly randRot: boolean;
  private readonly easeOut: boolean;
  private readonly fadeExp: number;
  private readonly shrink: number;
  private readonly fadeIn: number;

  constructor(opts: PoolOpts, private readonly budget: Budget, alpha: boolean) {
    this.cap = opts.cap;
    this.collide = !!opts.collide;
    this.randRot = !!opts.randRot;
    this.easeOut = !!opts.easeOut;
    this.fadeExp = opts.fadeExp ?? 1;
    this.shrink = opts.shrink ?? 0;
    this.fadeIn = opts.fadeIn ?? 0;
    this.d = new Float32Array(opts.cap * STRIDE);
    this.colors = new Float32Array(opts.cap * 3);
    const geo = opts.geometry;
    if (alpha) {
      this.alphas = new Float32Array(opts.cap);
      this.alphaAttr = new THREE.InstancedBufferAttribute(this.alphas, 1);
      this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('instAlpha', this.alphaAttr);
      addInstanceAlpha(opts.material);
    } else {
      this.alphas = null;
      this.alphaAttr = null;
    }
    this.mesh = new THREE.InstancedMesh(geo, opts.material, opts.cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(this.colors, 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  /** Allocate a particle; returns its offset into `d`, or -1 when full / over budget. */
  add(px: number, py: number, pz: number, vx: number, vy: number, vz: number, s0: number, s1: number, life: number): number {
    if (this.n >= this.cap || this.budget.n >= MAX_LIVE) return -1;
    const o = this.n * STRIDE;
    this.n++;
    this.budget.n++;
    const d = this.d;
    d[o + PX] = px; d[o + PY] = py; d[o + PZ] = pz;
    d[o + VX] = vx; d[o + VY] = vy; d[o + VZ] = vz;
    if (this.randRot) {
      d[o + RX] = Math.random() * TWO_PI; d[o + RY] = Math.random() * TWO_PI; d[o + RZ] = Math.random() * TWO_PI;
    } else {
      d[o + RX] = 0; d[o + RY] = 0; d[o + RZ] = 0;
    }
    d[o + WX] = 0; d[o + WY] = 0; d[o + WZ] = 0;
    d[o + S0] = s0; d[o + S1] = s1;
    d[o + AGE] = 0; d[o + LIFE] = life;
    d[o + C0] = 1; d[o + C0 + 1] = 1; d[o + C0 + 2] = 1;
    d[o + C1] = 1; d[o + C1 + 1] = 1; d[o + C1 + 2] = 1;
    d[o + A0] = 1;
    d[o + SET] = 0;
    d[o + GM] = 1;
    d[o + DRAG] = 0;
    return o;
  }

  color(o: number, r0: number, g0: number, b0: number, r1 = r0, g1 = g0, b1 = b0): void {
    if (o < 0) return;
    const d = this.d;
    d[o + C0] = r0; d[o + C0 + 1] = g0; d[o + C0 + 2] = b0;
    d[o + C1] = r1; d[o + C1 + 1] = g1; d[o + C1 + 2] = b1;
  }
  alpha(o: number, a0: number): void { if (o >= 0) this.d[o + A0] = a0; }
  dyn(o: number, gm: number, drag: number): void { if (o >= 0) { this.d[o + GM] = gm; this.d[o + DRAG] = drag; } }
  delay(o: number, sec: number): void { if (o >= 0) this.d[o + AGE] = -sec; }
  spin(o: number, amt: number): void {
    if (o < 0) return;
    const d = this.d;
    d[o + WX] = (Math.random() - 0.5) * 2 * amt;
    d[o + WY] = (Math.random() - 0.5) * 2 * amt;
    d[o + WZ] = (Math.random() - 0.5) * 2 * amt;
  }

  private remove(i: number): void {
    const last = this.n - 1;
    if (i !== last) this.d.copyWithin(i * STRIDE, last * STRIDE, last * STRIDE + STRIDE);
    this.n = last;
    this.budget.n--;
  }

  clear(): void {
    this.budget.n -= this.n;
    this.n = 0;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  update(dt: number, sample: (x: number, y: number, z: number) => number): void {
    const d = this.d;
    const mats = this.mesh.instanceMatrix.array as Float32Array;
    for (let i = 0; i < this.n;) {
      const o = i * STRIDE;
      const age = d[o + AGE] + dt;
      d[o + AGE] = age;
      const life = d[o + LIFE];
      if (age >= life) { this.remove(i); continue; }

      const ci = i * 3;
      if (age <= 0) {
        // delayed: invisible
        dummy.position.set(d[o + PX], d[o + PY], d[o + PZ]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1e-5);
        dummy.updateMatrix();
        dummy.matrix.toArray(mats, i * 16);
        if (this.alphas) this.alphas[i] = 0;
        this.colors[ci] = 0; this.colors[ci + 1] = 0; this.colors[ci + 2] = 0;
        i++;
        continue;
      }

      let s0 = d[o + S0];
      if (d[o + SET] === 0) {
        let vx = d[o + VX], vy = d[o + VY], vz = d[o + VZ];
        vy -= GRAV * d[o + GM] * dt;
        const drag = d[o + DRAG];
        if (drag > 0) {
          const f = Math.max(0, 1 - drag * dt);
          vx *= f; vy *= f; vz *= f;
        }
        let px = d[o + PX] + vx * dt;
        let py = d[o + PY] + vy * dt;
        let pz = d[o + PZ] + vz * dt;
        d[o + RX] += d[o + WX] * dt;
        d[o + RY] += d[o + WY] * dt;
        d[o + RZ] += d[o + WZ] * dt;

        if (this.collide) {
          const rad = s0 * 0.6;
          const sd = sample(px, py, pz) + rad;
          if (sd > 0) {
            const e = 0.2;
            let nx = sample(px - e, py, pz) - sample(px + e, py, pz);
            let ny = sample(px, py - e, pz) - sample(px, py + e, pz);
            let nz = sample(px, py, pz - e) - sample(px, py, pz + e);
            let nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
            if (nl < 1e-6) { nx = 0; ny = 1; nz = 0; nl = 1; }
            nx /= nl; ny /= nl; nz /= nl; // outward normal (away from rock)
            const push = Math.min(sd + 0.02, 0.5);
            px += nx * push; py += ny * push; pz += nz * push;
            const vn = vx * nx + vy * ny + vz * nz;
            if (vn < 0) {
              const tx = vx - vn * nx, ty = vy - vn * ny, tz = vz - vn * nz;
              vx = tx * 0.75 - 0.3 * vn * nx;
              vy = ty * 0.75 - 0.3 * vn * ny;
              vz = tz * 0.75 - 0.3 * vn * nz;
              d[o + WX] *= 0.6; d[o + WY] *= 0.6; d[o + WZ] *= 0.6;
            }
            const sp2 = vx * vx + vy * vy + vz * vz;
            if (sp2 < 0.36 || (sp2 < 2.25 && ny > 0.5)) {
              vx = 0; vy = 0; vz = 0;
              d[o + WX] = 0; d[o + WY] = 0; d[o + WZ] = 0;
              d[o + SET] = 1;
            }
          }
        }
        d[o + VX] = vx; d[o + VY] = vy; d[o + VZ] = vz;
        d[o + PX] = px; d[o + PY] = py; d[o + PZ] = pz;
      }

      const t = age / life;
      const te = this.easeOut ? 1 - (1 - t) * (1 - t) : t;
      let s = s0 + (d[o + S1] - s0) * te;
      if (this.shrink > 0) {
        const rem = life - age;
        if (rem < this.shrink) s *= rem / this.shrink;
      }
      dummy.position.set(d[o + PX], d[o + PY], d[o + PZ]);
      dummy.rotation.set(d[o + RX], d[o + RY], d[o + RZ]);
      dummy.scale.setScalar(s > 1e-5 ? s : 1e-5);
      dummy.updateMatrix();
      dummy.matrix.toArray(mats, i * 16);

      const col = this.colors;
      col[ci] = d[o + C0] + (d[o + C1] - d[o + C0]) * t;
      col[ci + 1] = d[o + C0 + 1] + (d[o + C1 + 1] - d[o + C0 + 1]) * t;
      col[ci + 2] = d[o + C0 + 2] + (d[o + C1 + 2] - d[o + C0 + 2]) * t;

      if (this.alphas) {
        let a = d[o + A0] * (1 - Math.pow(t, this.fadeExp));
        if (this.fadeIn > 0 && age < this.fadeIn) a *= age / this.fadeIn;
        this.alphas[i] = a;
      }
      i++;
    }
    const m = this.mesh;
    m.count = this.n;
    m.visible = this.n > 0;
    if (this.n > 0) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      if (this.alphaAttr) this.alphaAttr.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

// ---- geometry helpers ------------------------------------------------------------

function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

/** Irregular low-poly rock chunk (radius ~1, flat shaded, non-indexed). */
function makeRockGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const h = hash3(Math.round(x * 100), Math.round(y * 100), Math.round(z * 100));
    const k = 0.65 + 0.5 * h;
    p.setXYZ(i, x * k * (0.85 + 0.3 * hash3(y, z, 1)), y * k, z * k * (0.85 + 0.3 * hash3(x, y, 2)));
  }
  g.computeVertexNormals();
  return g;
}

/** Two crossed 4-point stars (reads as a flash from any angle). */
function makeStarGeometry(): THREE.BufferGeometry {
  const pts = 4;
  const outer = 1, inner = 0.28;
  const pos: number[] = [];
  for (let plane = 0; plane < 2; plane++) {
    for (let i = 0; i < pts * 2; i++) {
      const a0 = (i * Math.PI) / pts, a1 = ((i + 1) * Math.PI) / pts;
      const r0 = i % 2 === 0 ? outer : inner;
      const r1 = i % 2 === 0 ? inner : outer;
      const x0 = Math.cos(a0) * r0, y0 = Math.sin(a0) * r0;
      const x1 = Math.cos(a1) * r1, y1 = Math.sin(a1) * r1;
      if (plane === 0) pos.push(0, 0, 0, x0, y0, 0, x1, y1, 0);
      else pos.push(0, 0, 0, 0, y0, x0, 0, y1, x1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

function additive(side: THREE.Side = THREE.FrontSide): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side,
  });
}

function rnd(a: number, b: number): number { return a + Math.random() * (b - a); }
function clamp(v: number, a: number, b: number): number { return v < a ? a : v > b ? b : v; }

// ---- tracers ---------------------------------------------------------------------

const TRACER_LIFE = 0.07;
interface Tracer { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; active: boolean; len: number }

// ---- shockwave shells --------------------------------------------------------------

const SW_HALF_ANGLE = (70 * Math.PI) / 180;
const SW_LIFE = 0.2;
const SW_SHELLS = 6;
interface Shell { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; radius: number; peak: number; active: boolean }

// ---- Fx ----------------------------------------------------------------------------

const MOTES = 120;
const MOTE_BOX = 10; // half-extent
const PENDING_MAX = 16;

export class Fx {
  private _shake = 0;
  private readonly budget: Budget = { n: 0 };

  private readonly debris: Pool;
  private readonly smoke: Pool;
  private readonly glow: Pool;
  private readonly shards: Pool;
  private readonly fire: Pool;
  private readonly rings: Pool;
  private readonly flash: Pool;
  private readonly pools: Pool[];

  private readonly tracers: Tracer[] = [];
  private tracerCursor = 0;
  private readonly tracerGeo: THREE.BoxGeometry;

  private readonly shells: Shell[] = [];
  private shellCursor = 0;
  private readonly shellGeo: THREE.BufferGeometry;

  private readonly muzzleLight: THREE.PointLight;
  private muzzleT = 0;
  private readonly blastLight: THREE.PointLight;
  private blastT = 0;

  private readonly motes: THREE.InstancedMesh;
  private readonly moteData: Float32Array; // px,py,pz,vx,vy,vz,scale,phase
  private moteInit = false;
  private time = 0;

  private readonly pend = new Float32Array(PENDING_MAX * 4); // x,y,z,strength
  private pendN = 0;

  constructor(private readonly scene: THREE.Scene, private readonly sample: (x: number, y: number, z: number) => number) {
    const b = this.budget;

    this.debris = new Pool({
      cap: 170,
      geometry: makeRockGeometry(),
      material: new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.95, metalness: 0 }),
      collide: true,
      randRot: true,
      shrink: 0.7,
    }, b, false);

    this.smoke = new Pool({
      cap: 130,
      geometry: new THREE.IcosahedronGeometry(1, 0),
      material: new THREE.MeshLambertMaterial({
        flatShading: true, transparent: true, depthWrite: false, emissive: new THREE.Color(0x1c1612),
      }),
      randRot: true,
      easeOut: true,
      fadeExp: 1.6,
      fadeIn: 0.06,
    }, b, true);

    this.glow = new Pool({
      cap: 200,
      geometry: new THREE.TetrahedronGeometry(1, 0),
      material: additive(),
      randRot: true,
      fadeExp: 1.3,
    }, b, true);

    this.shards = new Pool({
      cap: 80,
      geometry: new THREE.ConeGeometry(0.5, 1.6, 4, 1),
      material: additive(),
      randRot: true,
      fadeExp: 1.5,
    }, b, true);

    this.fire = new Pool({
      cap: 16,
      geometry: new THREE.IcosahedronGeometry(1, 1),
      material: additive(),
      randRot: true,
      easeOut: true,
      fadeExp: 1.4,
    }, b, true);

    this.rings = new Pool({
      cap: 12,
      geometry: new THREE.RingGeometry(0.82, 1, 28).rotateX(-Math.PI / 2),
      material: additive(THREE.DoubleSide),
      easeOut: true,
      fadeExp: 1.2,
    }, b, true);

    this.flash = new Pool({
      cap: 12,
      geometry: makeStarGeometry(),
      material: additive(THREE.DoubleSide),
      randRot: true,
      fadeExp: 1,
    }, b, true);

    this.pools = [this.debris, this.smoke, this.glow, this.shards, this.fire, this.rings, this.flash];
    for (const p of this.pools) scene.add(p.mesh);
    // Draw glows after smoke
    this.smoke.mesh.renderOrder = 1;
    for (const p of [this.glow, this.shards, this.fire, this.rings, this.flash]) p.mesh.renderOrder = 2;

    // tracers
    this.tracerGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(3.2, 2.1, 0.7),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.tracerGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      scene.add(mesh);
      this.tracers.push({ mesh, mat, age: 0, active: false, len: 1 });
    }

    // shockwave shells: spherical caps (70 deg half-angle) opening along +Z, re-aimed per event
    this.shellGeo = new THREE.SphereGeometry(1, 28, 10, 0, TWO_PI, 0, SW_HALF_ANGLE).rotateX(Math.PI / 2);
    for (let i = 0; i < SW_SHELLS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.7, 2.2, 2.8),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.shellGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      scene.add(mesh);
      this.shells.push({ mesh, mat, age: 0, radius: 1, peak: 0.5, active: false });
    }

    // lights (always present so the shader light count never changes)
    this.muzzleLight = new THREE.PointLight(0xffa040, 0, 12);
    this.blastLight = new THREE.PointLight(0xff9a3c, 0, 25);
    scene.add(this.muzzleLight, this.blastLight);

    // ambient motes
    this.moteData = new Float32Array(MOTES * 8);
    const moteMat = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.motes = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1, 0), moteMat, MOTES);
    this.motes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.motes.frustumCulled = false;
    this.motes.renderOrder = 2;
    const col = new THREE.Color();
    for (let i = 0; i < MOTES; i++) {
      if (i % 3 === 0) col.setRGB(0.5, 0.25, 0.95); else col.setRGB(0.12, 0.65, 0.7);
      this.motes.setColorAt(i, col);
      const o = i * 8;
      this.moteData[o + 3] = rnd(-0.25, 0.25);
      this.moteData[o + 4] = rnd(-0.08, 0.2);
      this.moteData[o + 5] = rnd(-0.25, 0.25);
      this.moteData[o + 6] = rnd(0.035, 0.085);
      this.moteData[o + 7] = Math.random() * TWO_PI;
    }
    scene.add(this.motes);
  }

  get shake(): number { return this._shake; }

  /** Number of live transient particles (excludes ambient motes). */
  get liveCount(): number {
    let n = this.budget.n;
    for (const t of this.tracers) if (t.active) n++;
    for (const sh of this.shells) if (sh.active) n++;
    return n;
  }

  // ---- events ----------------------------------------------------------------------

  onEvent(ev: GameEvent): void {
    switch (ev.type) {
      case 'shot': this.shot(ev.from, ev.to); break;
      case 'impact':
        if (ev.kind === 'terrain') this.impactTerrain(ev.pos, ev.normal);
        else this.impactFlesh(ev.pos, ev.normal);
        break;
      case 'blast': this.blast(ev.pos, ev.radius, ev.dirt, ev.rock); break;
      case 'shockwave': this.shockwave(ev.pos, ev.dir, ev.radius, ev.hits); break;
      case 'enemyDie': this.enemyDie(ev.pos); break;
      case 'enemySpawn': if (ev.burrow) this.burrow(ev.pos); break;
      case 'rescue': this.rescue(ev.pos); break;
      case 'pickup': this.pickup(ev.pos); break;
      case 'playerHurt': this._shake = Math.max(this._shake, 0.25); break;
      default: break;
    }
  }

  private queueShake(p: V, k: number): void {
    const i = Math.min(this.pendN, PENDING_MAX - 1);
    const o = i * 4;
    this.pend[o] = p.x; this.pend[o + 1] = p.y; this.pend[o + 2] = p.z; this.pend[o + 3] = k;
    if (this.pendN < PENDING_MAX) this.pendN++;
  }

  private shot(from: V, to: V): void {
    // tracer
    const t = this.tracers[this.tracerCursor];
    this.tracerCursor = (this.tracerCursor + 1) % this.tracers.length;
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len > 1e-4) {
      t.mesh.position.set(from.x, from.y, from.z);
      t.mesh.lookAt(to.x, to.y, to.z);
      t.len = len;
      t.mesh.scale.set(0.035, 0.035, len);
      t.mat.opacity = 1;
      t.age = 0;
      t.active = true;
      t.mesh.visible = true;
    }
    // muzzle flash
    const o = this.flash.add(from.x, from.y, from.z, 0, 0, 0, 0.42, 0.28, 0.05);
    this.flash.color(o, 3.4, 2.4, 0.9, 2.5, 1.2, 0.3);
    this.flash.dyn(o, 0, 0);
    this.muzzleLight.position.set(from.x, from.y, from.z);
    this.muzzleLight.intensity = 14;
    this.muzzleT = 0.05;
  }

  private impactTerrain(p: V, n: V): void {
    let nx = n.x, ny = n.y, nz = n.z;
    const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    const puffs = 3 + ((Math.random() * 3) | 0);
    for (let i = 0; i < puffs; i++) {
      const sp = rnd(0.5, 1.6);
      const o = this.smoke.add(
        p.x + nx * 0.05, p.y + ny * 0.05, p.z + nz * 0.05,
        nx * sp + rnd(-0.5, 0.5), ny * sp + rnd(-0.2, 0.6), nz * sp + rnd(-0.5, 0.5),
        rnd(0.06, 0.12), rnd(0.35, 0.55), rnd(0.45, 0.8));
      this.smoke.color(o, 0.5, 0.42, 0.35, 0.34, 0.3, 0.27);
      this.smoke.alpha(o, 0.55);
      this.smoke.dyn(o, 0, 3);
    }
    const chips = 3 + ((Math.random() * 4) | 0);
    for (let i = 0; i < chips; i++) {
      const sp = rnd(3, 6.5);
      const s = rnd(0.04, 0.085);
      const o = this.debris.add(
        p.x + nx * 0.05, p.y + ny * 0.05, p.z + nz * 0.05,
        nx * sp + rnd(-2, 2), ny * sp + rnd(-1, 2.5), nz * sp + rnd(-2, 2),
        s, s, rnd(1.0, 1.8));
      this.debris.spin(o, 14);
      if (Math.random() < 0.6) this.debris.color(o, 0.54, 0.35, 0.24);
      else this.debris.color(o, 0.43, 0.29, 0.37);
    }
  }

  private impactFlesh(p: V, n: V): void {
    let nx = n.x, ny = n.y, nz = n.z;
    const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    const cnt = 6 + ((Math.random() * 4) | 0);
    for (let i = 0; i < cnt; i++) {
      const sp = rnd(2, 5.5);
      const s = rnd(0.05, 0.1);
      const o = this.glow.add(p.x, p.y, p.z,
        nx * sp + rnd(-2, 2), ny * sp + rnd(-1, 2.5), nz * sp + rnd(-2, 2),
        s, s * 0.4, rnd(0.35, 0.65));
      this.glow.color(o, 1.0, 0.55, 1.7, 0.5, 0.2, 1.0);
      this.glow.dyn(o, 0.9, 0.3);
      this.glow.spin(o, 10);
    }
  }

  private blast(p: V, radius: number, dirt: number, rock: number): void {
    const r = Math.max(radius, 1);
    // light
    this.blastLight.position.set(p.x, p.y, p.z);
    this.blastLight.intensity = 60;
    this.blastT = 0.35;

    // fireball: outer shell, second lobe, white-hot core
    let o = this.fire.add(p.x, p.y, p.z, 0, 0, 0, r * 0.3, r * 0.95, 0.4);
    this.fire.color(o, 3.0, 2.0, 0.7, 1.6, 0.22, 0.04); this.fire.alpha(o, 0.95); this.fire.dyn(o, 0, 0);
    o = this.fire.add(p.x + rnd(-0.2, 0.2) * r, p.y + rnd(0, 0.25) * r, p.z + rnd(-0.2, 0.2) * r,
      0, 0.5, 0, r * 0.2, r * 0.75, 0.33);
    this.fire.color(o, 3.0, 2.5, 1.5, 1.8, 0.5, 0.1); this.fire.alpha(o, 0.9); this.fire.dyn(o, 0, 0);
    o = this.fire.add(p.x, p.y, p.z, 0, 0, 0, r * 0.15, r * 0.5, 0.18);
    this.fire.color(o, 4.0, 4.0, 3.2, 3.0, 1.5, 0.5); this.fire.alpha(o, 1); this.fire.dyn(o, 0, 0);

    // shockwave
    o = this.rings.add(p.x, p.y + 0.1, p.z, 0, 0, 0, r * 0.2, r * 1.5, 0.3);
    this.rings.color(o, 2.6, 1.8, 1.0, 1.0, 0.5, 0.2); this.rings.alpha(o, 0.9); this.rings.dyn(o, 0, 0);

    // smoke
    const smokeN = 6 + ((Math.random() * 5) | 0);
    for (let i = 0; i < smokeN; i++) {
      const a = Math.random() * TWO_PI;
      const rad = rnd(0.1, 0.55) * r;
      const out = rnd(0.5, 2.0);
      const s = r * rnd(0.22, 0.38);
      o = this.smoke.add(
        p.x + Math.cos(a) * rad, p.y + rnd(-0.2, 0.5) * r, p.z + Math.sin(a) * rad,
        Math.cos(a) * out, rnd(1.2, 3.2), Math.sin(a) * out,
        s, s * rnd(2.0, 2.8), rnd(1.5, 2.1));
      this.smoke.color(o, 0.2, 0.17, 0.15, 0.09, 0.09, 0.1);
      this.smoke.alpha(o, 0.8);
      this.smoke.dyn(o, 0, 1.1);
    }

    // debris
    const total = Math.max(1, dirt + rock);
    const dirtShare = dirt / total;
    const n = clamp(dirt + rock, 12, 60) | 0;
    for (let i = 0; i < n; i++) {
      this.spawnChunk(p, rnd(6, 14), rnd(0.15, 0.45), Math.random() < dirtShare);
    }

    // embers
    const emb = 14 + ((Math.random() * 7) | 0);
    for (let i = 0; i < emb; i++) {
      const dir = this.randDir();
      const sp = rnd(5, 13);
      const s = rnd(0.07, 0.14);
      o = this.glow.add(p.x, p.y, p.z, dir.x * sp, Math.abs(dir.y) * sp * 0.8 + 2, dir.z * sp, s, 0, rnd(0.5, 0.8));
      this.glow.color(o, 3.2, 1.6, 0.4, 1.2, 0.18, 0.02);
      this.glow.dyn(o, 0.9, 0.5);
      this.glow.spin(o, 12);
    }

    this.queueShake(p, 1);
  }

  private tmpDir = { x: 0, y: 0, z: 0 };
  private randDir(): { x: number; y: number; z: number } {
    const d = this.tmpDir;
    const z = Math.random() * 2 - 1;
    const a = Math.random() * TWO_PI;
    const rr = Math.sqrt(1 - z * z);
    d.x = rr * Math.cos(a); d.y = z; d.z = rr * Math.sin(a);
    return d;
  }

  private spawnChunk(p: V, speed: number, size: number, isDirt: boolean): void {
    const d = this.randDir();
    // bias upward
    let dx = d.x, dy = Math.abs(d.y) * 0.6 + 0.4, dz = d.z;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= l; dy /= l; dz /= l;
    const rad = size * 0.5;
    const o = this.debris.add(p.x, p.y, p.z, dx * speed, dy * speed, dz * speed, rad, rad, rnd(3.0, 4.4));
    this.debris.spin(o, 9);
    const j = rnd(0.85, 1.15);
    if (isDirt) this.debris.color(o, 0.54 * j, 0.353 * j, 0.235 * j); // #8a5a3c
    else this.debris.color(o, 0.431 * j, 0.29 * j, 0.369 * j); // #6e4a5e
  }

  private startShell(p: V, d: V, radius: number, peak: number, delay: number, scale: number): void {
    const sh = this.shells[this.shellCursor];
    this.shellCursor = (this.shellCursor + 1) % this.shells.length;
    sh.mesh.position.set(p.x, p.y, p.z);
    sh.mesh.lookAt(p.x + d.x, p.y + d.y, p.z + d.z);
    sh.mesh.scale.setScalar(1e-3);
    sh.mat.opacity = 0;
    sh.radius = radius * scale;
    sh.peak = peak;
    sh.age = -delay;
    sh.active = true;
    sh.mesh.visible = false; // shown once its delay has elapsed
  }

  /** Forward repulse burst: expanding cap shell, flash, ground ripple and air-dust streaks along the cone. */
  private shockwave(p: V, dir: V, radius: number, hits: number): void {
    let dx = dir.x, dy = dir.y, dz = dir.z;
    let dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (!(dl > 1e-6)) { dx = 0; dy = 0; dz = -1; dl = 1; }
    dx /= dl; dy /= dl; dz /= dl;
    const r = Math.max(radius, 1);
    const d = this.tmpAim;
    d.x = dx; d.y = dy; d.z = dz;

    // two nested shells (the second trails) -> a front with a thick bright edge
    const peak = hits > 0 ? 0.75 : 0.55;
    this.startShell(p, d, r, peak, 0, 1);
    this.startShell(p, d, r, peak * 0.6, 0.035, 0.8);

    // bright short flash at the hero's chest
    let o = this.flash.add(p.x + dx * 0.3, p.y + dy * 0.3, p.z + dz * 0.3, 0, 0, 0, 1.1, 0.4, 0.12);
    this.flash.color(o, 1.6, 3.2, 3.6, 0.6, 1.4, 2.0); this.flash.dyn(o, 0, 0);
    // small ground-plane ripple around the hero
    o = this.rings.add(p.x, p.y - 0.6, p.z, 0, 0, 0, 0.4, r * 0.55, 0.25);
    this.rings.color(o, 0.9, 2.4, 2.8, 0.3, 1.0, 1.4); this.rings.alpha(o, 0.6); this.rings.dyn(o, 0, 0);

    // orthonormal basis around dir for cone sampling
    let ux: number, uy: number, uz: number;
    if (Math.abs(dy) < 0.95) { ux = dz; uy = 0; uz = -dx; } else { ux = 0; uy = -dz; uz = dy; }
    const ul = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
    ux /= ul; uy /= ul; uz /= ul;
    const wx = dy * uz - dz * uy, wy = dz * ux - dx * uz, wz = dx * uy - dy * ux;

    // air-dust streaks flung outward along the cone (decelerating, reach ~radius)
    const n = 26 + ((Math.random() * 8) | 0);
    for (let i = 0; i < n; i++) {
      const th = SW_HALF_ANGLE * 0.92 * Math.pow(Math.random(), 0.7);
      const ph = Math.random() * TWO_PI;
      const st = Math.sin(th), ct = Math.cos(th);
      const cx = Math.cos(ph) * st, cy = Math.sin(ph) * st;
      const vx = dx * ct + ux * cx + wx * cy;
      const vy = dy * ct + uy * cx + wy * cy;
      const vz = dz * ct + uz * cx + wz * cy;
      const sp = r * rnd(2.6, 4.2);
      const s = rnd(0.04, 0.09);
      o = this.glow.add(p.x + dx * 0.4, p.y + dy * 0.4, p.z + dz * 0.4, vx * sp, vy * sp, vz * sp, s, s * 0.3, rnd(0.18, 0.36));
      if (i % 3 === 0) this.glow.color(o, 1.6, 2.6, 3.0, 0.4, 0.9, 1.2);
      else this.glow.color(o, 1.2, 1.5, 1.7, 0.35, 0.4, 0.45);
      this.glow.dyn(o, 0, 4.5);
      this.glow.spin(o, 6);
    }
    // a few soft dust puffs kicked up along the front
    for (let i = 0; i < 5; i++) {
      const th = SW_HALF_ANGLE * 0.8 * Math.sqrt(Math.random());
      const ph = Math.random() * TWO_PI;
      const st = Math.sin(th), ct = Math.cos(th);
      const cx = Math.cos(ph) * st, cy = Math.sin(ph) * st;
      const sp = r * rnd(1.4, 2.4);
      o = this.smoke.add(p.x + dx, p.y + dy, p.z + dz,
        (dx * ct + ux * cx + wx * cy) * sp, (dy * ct + uy * cx + wy * cy) * sp, (dz * ct + uz * cx + wz * cy) * sp,
        rnd(0.15, 0.25), rnd(0.5, 0.8), rnd(0.35, 0.55));
      this.smoke.color(o, 0.55, 0.52, 0.5, 0.3, 0.3, 0.32);
      this.smoke.alpha(o, 0.35);
      this.smoke.dyn(o, 0, 4);
    }

    this._shake = Math.max(this._shake, 0.2);
  }

  private tmpAim = { x: 0, y: 0, z: -1 };

  private enemyDie(p: V): void {
    const n = 10 + ((Math.random() * 7) | 0);
    for (let i = 0; i < n; i++) {
      const d = this.randDir();
      const sp = rnd(3, 8);
      const s = rnd(0.12, 0.24);
      const o = this.shards.add(p.x, p.y, p.z, d.x * sp, d.y * sp + 2.5, d.z * sp, s, s * 0.25, rnd(0.7, 1.2));
      this.shards.color(o, 1.3, 0.76, 1.85, 0.5, 0.2, 0.95);
      this.shards.dyn(o, 0.8, 0.4);
      this.shards.spin(o, 12);
    }
    // quick purple flash
    let o = this.fire.add(p.x, p.y, p.z, 0, 0, 0, 0.3, 1.2, 0.22);
    this.fire.color(o, 1.6, 0.8, 2.4, 0.4, 0.1, 0.8); this.fire.alpha(o, 0.8); this.fire.dyn(o, 0, 0);
    // small dark puff
    for (let i = 0; i < 2; i++) {
      o = this.smoke.add(p.x + rnd(-0.15, 0.15), p.y + rnd(0, 0.2), p.z + rnd(-0.15, 0.15),
        rnd(-0.4, 0.4), rnd(0.5, 1.2), rnd(-0.4, 0.4), 0.3, rnd(0.9, 1.2), rnd(0.8, 1.1));
      this.smoke.color(o, 0.16, 0.09, 0.22, 0.08, 0.05, 0.1);
      this.smoke.alpha(o, 0.7);
      this.smoke.dyn(o, 0, 1.5);
    }
  }

  private burrow(p: V): void {
    const n = 8 + ((Math.random() * 5) | 0);
    for (let i = 0; i < n; i++) this.spawnChunk(p, rnd(3, 8), rnd(0.12, 0.35), Math.random() < 0.6);
    const puffs = 4 + ((Math.random() * 2) | 0);
    for (let i = 0; i < puffs; i++) {
      const a = Math.random() * TWO_PI;
      const out = rnd(0.5, 1.6);
      const o = this.smoke.add(p.x, p.y + 0.1, p.z, Math.cos(a) * out, rnd(0.6, 1.6), Math.sin(a) * out,
        rnd(0.25, 0.4), rnd(0.9, 1.4), rnd(0.9, 1.4));
      this.smoke.color(o, 0.5, 0.42, 0.35, 0.3, 0.27, 0.25);
      this.smoke.alpha(o, 0.6);
      this.smoke.dyn(o, 0, 1.6);
    }
    this.queueShake(p, 0.4);
  }

  private rescue(p: V): void {
    for (let i = 0; i < 28; i++) {
      const a = Math.random() * TWO_PI;
      const rad = Math.sqrt(Math.random()) * 0.55;
      const s = rnd(0.06, 0.12);
      const o = this.glow.add(p.x + Math.cos(a) * rad, p.y + rnd(0, 0.4), p.z + Math.sin(a) * rad,
        rnd(-0.15, 0.15), rnd(1.6, 3.4), rnd(-0.15, 0.15), s, 0, rnd(1.0, 1.4));
      if (i % 2 === 0) this.glow.color(o, 3.0, 2.2, 0.5, 1.4, 0.8, 0.1);
      else this.glow.color(o, 0.6, 2.8, 1.0, 0.2, 1.2, 0.5);
      this.glow.dyn(o, 0, 0);
      this.glow.delay(o, Math.random() * 0.6);
      this.glow.spin(o, 6);
    }
    const o = this.rings.add(p.x, p.y + 0.1, p.z, 0, 0, 0, 0.2, 1.6, 0.6);
    this.rings.color(o, 2.4, 2.2, 0.6, 0.6, 1.4, 0.5); this.rings.alpha(o, 0.8); this.rings.dyn(o, 0, 0);
  }

  private pickup(p: V): void {
    const n = 12;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TWO_PI;
      const sp = 1.8;
      const o = this.glow.add(p.x, p.y, p.z, Math.cos(a) * sp, rnd(0.2, 0.9), Math.sin(a) * sp, 0.08, 0, 0.55);
      this.glow.color(o, 3.2, 2.7, 0.5, 1.5, 1.0, 0.1);
      this.glow.dyn(o, 0, 2.2);
      this.glow.spin(o, 8);
    }
    const o = this.rings.add(p.x, p.y, p.z, 0, 0, 0, 0.15, 1.0, 0.35);
    this.rings.color(o, 2.8, 2.4, 0.5, 1.2, 0.8, 0.1); this.rings.alpha(o, 0.8); this.rings.dyn(o, 0, 0);
  }

  // ---- update ------------------------------------------------------------------------

  update(dt: number, cameraPos: THREE.Vector3): void {
    dt = clamp(dt, 0, 0.05);
    this.time += dt;

    // shake: decay, then apply pending blasts relative to camera
    this._shake *= Math.exp(-2.6 * dt);
    if (this._shake < 0.001) this._shake = 0;
    for (let i = 0; i < this.pendN; i++) {
      const o = i * 4;
      const dx = this.pend[o] - cameraPos.x, dy = this.pend[o + 1] - cameraPos.y, dz = this.pend[o + 2] - cameraPos.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const s = this.pend[o + 3] * clamp(1.2 - dist / 18, 0, 1);
      if (s > this._shake) this._shake = s;
    }
    this.pendN = 0;

    // lights
    if (this.muzzleT > 0) {
      this.muzzleT -= dt;
      this.muzzleLight.intensity = this.muzzleT > 0 ? 14 * (this.muzzleT / 0.05) : 0;
    }
    if (this.blastT > 0) {
      this.blastT -= dt;
      const k = this.blastT > 0 ? this.blastT / 0.35 : 0;
      this.blastLight.intensity = 60 * k * k;
    }

    // particles
    for (const p of this.pools) p.update(dt, this.sample);

    // shockwave shells
    for (const sh of this.shells) {
      if (!sh.active) continue;
      sh.age += dt;
      if (sh.age >= SW_LIFE) {
        sh.active = false;
        sh.mesh.visible = false;
        sh.mat.opacity = 0;
        continue;
      }
      if (sh.age < 0) continue;
      const t = sh.age / SW_LIFE;
      const e = 1 - (1 - t) * (1 - t) * (1 - t);
      sh.mesh.visible = true;
      sh.mesh.scale.setScalar(Math.max(sh.radius * e, 1e-3));
      // Fade faster as it grows so the expanding cap reads as a wavefront, not a screen-filling wash
      sh.mat.opacity = sh.peak * 0.45 * (1 - t) * (1 - t) * Math.min(1, t * 12);
    }

    // tracers
    for (const t of this.tracers) {
      if (!t.active) continue;
      t.age += dt;
      if (t.age >= TRACER_LIFE) {
        t.active = false;
        t.mesh.visible = false;
        continue;
      }
      const k = 1 - t.age / TRACER_LIFE;
      t.mat.opacity = k;
      const w = 0.035 * (0.4 + 0.6 * k);
      t.mesh.scale.set(w, w, t.len);
    }

    this.updateMotes(dt, cameraPos);
  }

  private updateMotes(dt: number, cam: THREE.Vector3): void {
    const d = this.moteData;
    const mats = this.motes.instanceMatrix.array as Float32Array;
    const B = MOTE_BOX, W = B * 2;
    if (!this.moteInit) {
      this.moteInit = true;
      for (let i = 0; i < MOTES; i++) {
        const o = i * 8;
        d[o] = cam.x + rnd(-B, B); d[o + 1] = cam.y + rnd(-B, B); d[o + 2] = cam.z + rnd(-B, B);
      }
    }
    const tm = this.time;
    for (let i = 0; i < MOTES; i++) {
      const o = i * 8;
      const ph = d[o + 7];
      let x = d[o] + (d[o + 3] + Math.sin(tm * 0.5 + ph) * 0.12) * dt;
      let y = d[o + 1] + (d[o + 4] + Math.sin(tm * 0.7 + ph * 1.7) * 0.1) * dt;
      let z = d[o + 2] + (d[o + 5] + Math.cos(tm * 0.45 + ph * 0.6) * 0.12) * dt;
      let rx = x - cam.x, ry = y - cam.y, rz = z - cam.z;
      rx = ((((rx + B) % W) + W) % W) - B;
      ry = ((((ry + B) % W) + W) % W) - B;
      rz = ((((rz + B) % W) + W) % W) - B;
      x = cam.x + rx; y = cam.y + ry; z = cam.z + rz;
      d[o] = x; d[o + 1] = y; d[o + 2] = z;
      // fade out toward box edges by shrinking
      const m = Math.max(Math.abs(rx), Math.abs(ry), Math.abs(rz)) / B;
      const edge = clamp((1 - m) * 4, 0, 1);
      const s = d[o + 6] * edge * (0.75 + 0.25 * Math.sin(tm * 2 + ph * 3)) + 1e-5;
      const mo = i * 16;
      mats[mo] = s; mats[mo + 1] = 0; mats[mo + 2] = 0; mats[mo + 3] = 0;
      mats[mo + 4] = 0; mats[mo + 5] = s; mats[mo + 6] = 0; mats[mo + 7] = 0;
      mats[mo + 8] = 0; mats[mo + 9] = 0; mats[mo + 10] = s; mats[mo + 11] = 0;
      mats[mo + 12] = x; mats[mo + 13] = y; mats[mo + 14] = z; mats[mo + 15] = 1;
    }
    this.motes.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const p of this.pools) {
      this.scene.remove(p.mesh);
      p.clear();
      p.dispose();
    }
    for (const t of this.tracers) {
      this.scene.remove(t.mesh);
      t.mat.dispose();
    }
    this.tracerGeo.dispose();
    for (const sh of this.shells) {
      this.scene.remove(sh.mesh);
      sh.mat.dispose();
    }
    this.shellGeo.dispose();
    this.scene.remove(this.muzzleLight, this.blastLight);
    this.muzzleLight.dispose();
    this.blastLight.dispose();
    this.scene.remove(this.motes);
    this.motes.geometry.dispose();
    (this.motes.material as THREE.Material).dispose();
    this.motes.dispose();
  }
}
