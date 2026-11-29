import * as THREE from 'three';
import type { Field } from '../terrain/field';
import { meshChunk, type Palette } from '../terrain/surface-nets';

export const CHUNK = 16;

/** Renders the density field as chunked flat-shaded meshes; remeshes dirty chunks under a time budget. */
export class TerrainView {
  readonly group = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
  private meshes: (THREE.Mesh | null)[] = [];
  private dirty = new Set<number>();
  private ncx: number;
  private ncy: number;
  private ncz: number;

  constructor(
    private field: Field,
    private palette?: Palette,
  ) {
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.93,
      metalness: 0.0,
    });
    this.ncx = Math.ceil(field.cx / CHUNK);
    this.ncy = Math.ceil(field.cy / CHUNK);
    this.ncz = Math.ceil(field.cz / CHUNK);
    this.meshes = new Array(this.ncx * this.ncy * this.ncz).fill(null);
    for (let i = 0; i < this.meshes.length; i++) this.rebuild(i);
  }

  private ci(a: number, b: number, c: number) {
    return a + this.ncx * (b + this.ncy * c);
  }

  /** Mark chunks touched by a grid-point AABB as dirty. */
  markDirty(min: [number, number, number], max: [number, number, number]) {
    const lo = (v: number) => Math.max(0, Math.floor((v - 2) / CHUNK));
    const a0 = lo(min[0]), b0 = lo(min[1]), c0 = lo(min[2]);
    const a1 = Math.min(this.ncx - 1, Math.floor((max[0] + 1) / CHUNK));
    const b1 = Math.min(this.ncy - 1, Math.floor((max[1] + 1) / CHUNK));
    const c1 = Math.min(this.ncz - 1, Math.floor((max[2] + 1) / CHUNK));
    for (let c = c0; c <= c1; c++) for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) this.dirty.add(this.ci(a, b, c));
  }

  get pending() {
    return this.dirty.size;
  }

  /** Remesh dirty chunks until the time budget (ms) is spent. */
  update(budgetMs = 6) {
    if (!this.dirty.size) return;
    const t0 = performance.now();
    for (const id of this.dirty) {
      this.dirty.delete(id);
      this.rebuild(id);
      if (performance.now() - t0 > budgetMs) break;
    }
  }

  flush() {
    for (const id of this.dirty) this.rebuild(id);
    this.dirty.clear();
  }

  private rebuild(id: number) {
    const a = id % this.ncx;
    const b = Math.floor(id / this.ncx) % this.ncy;
    const c = Math.floor(id / (this.ncx * this.ncy));
    const m = meshChunk(this.field, a * CHUNK, b * CHUNK, c * CHUNK, CHUNK, this.palette);
    const old = this.meshes[id];
    if (m.triCount === 0) {
      if (old) {
        this.group.remove(old);
        old.geometry.dispose();
        this.meshes[id] = null;
      }
      return;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(m.colors, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    if (old) {
      old.geometry.dispose();
      old.geometry = geo;
    } else {
      const mesh = new THREE.Mesh(geo, this.material);
      mesh.matrixAutoUpdate = false;
      mesh.receiveShadow = false;
      this.meshes[id] = mesh;
      this.group.add(mesh);
    }
  }

  get triangleCount() {
    let n = 0;
    for (const m of this.meshes) if (m) n += m.geometry.getAttribute('position').count / 3;
    return n;
  }
}
