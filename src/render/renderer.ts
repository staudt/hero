import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { GameEvent } from '../core/events';
import { T } from '../core/tuning';
import { cameraRig, type Rig } from '../sim/camera-rig';
import { handPos, throwVelocity } from '../sim/weapons';
import type { World } from '../sim/world';
import { Fx } from './fx';
import {
  createBanner,
  createBat,
  createCage,
  createCrystalCluster,
  createDynamite,
  createDynamitePickup,
  createHero,
  createLantern,
  createLift,
  createSpider,
} from './models';
import { TerrainView } from './terrain-view';
import { MAT } from '../terrain/field';

type HeroModel = ReturnType<typeof createHero>;
type EnemyModel = ReturnType<typeof createSpider> | ReturnType<typeof createBat>;
type CageModel = ReturnType<typeof createCage>;
type PickupModel = ReturnType<typeof createDynamitePickup>;
type LiftModel = ReturnType<typeof createLift>;

const LANTERN_LIGHTS = 8;
const tmpV = new THREE.Vector3();

/** Owns the three.js scene for one World and keeps it in sync each frame. */
export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.1, 400);
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;

  private world!: World;
  private terrain!: TerrainView;
  private fx!: Fx;
  private levelGroup = new THREE.Group();
  private hero!: HeroModel;
  private enemyModels = new Map<number, { model: EnemyModel; lastPos: THREE.Vector3 }>();
  private cageModels: CageModel[] = [];
  private pickupModels = new Map<number, PickupModel>();
  private dynModels = new Map<number, THREE.Group>();
  private lift!: LiftModel;
  private lanternPositions: THREE.Vector3[] = [];
  private lanternLights: THREE.PointLight[] = [];
  private headlamp: THREE.SpotLight;
  private depthGlow: THREE.PointLight;
  private hemi: THREE.HemisphereLight;
  private heroFill: THREE.PointLight;
  private arc: THREE.Line;
  private arcMarker: THREE.Mesh;
  private rig: Rig = { cam: new THREE.Vector3(), dir: new THREE.Vector3(), pivot: new THREE.Vector3() };
  private elapsed = 0;

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color(0x07040c);
    this.scene.fog = new THREE.FogExp2(0x0e0818, 0.026);

    const hemi = new THREE.HemisphereLight(0x7a5aa8, 0x1a0c10, 0.75);
    this.hemi = hemi;
    this.scene.add(hemi);
    const amb = new THREE.AmbientLight(0x2a1c40, 0.25);
    this.scene.add(amb);
    const key = new THREE.DirectionalLight(0xffc89a, 0.45);
    key.position.set(0.4, 1, 0.3);
    this.scene.add(key);

    for (let i = 0; i < LANTERN_LIGHTS; i++) {
      const l = new THREE.PointLight(0xffa64d, 0, 16, 1.6);
      this.lanternLights.push(l);
      this.scene.add(l);
    }
    this.headlamp = new THREE.SpotLight(0xfff0d8, 30, 32, 0.55, 0.6, 1.4);
    this.scene.add(this.headlamp, this.headlamp.target);
    // Short-range fill from behind the camera so the hero isn't a silhouette against the headlamp
    this.heroFill = new THREE.PointLight(0xffe2c4, 7, 7, 1.6);
    this.scene.add(this.heroFill);
    this.depthGlow = new THREE.PointLight(0x39e0d0, 22, 45, 1.4);
    this.scene.add(this.depthGlow);

    this.scene.add(this.levelGroup);
    this.scene.add(this.camera);

    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(64 * 3), 3));
    this.arc = new THREE.Line(arcGeo, new THREE.LineDashedMaterial({ color: 0xffd060, dashSize: 0.35, gapSize: 0.2, transparent: true, opacity: 0.9 }));
    this.arc.frustumCulled = false;
    this.arc.visible = false;
    this.scene.add(this.arc);
    this.arcMarker = new THREE.Mesh(
      new THREE.RingGeometry(T.dynamiteRadius * 0.85, T.dynamiteRadius, 32),
      new THREE.MeshBasicMaterial({ color: 0xff7a30, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.arcMarker.visible = false;
    this.scene.add(this.arcMarker);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.7, 0.5, 0.9);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Build all level visuals for a new World. */
  setWorld(world: World) {
    this.clearLevel();
    this.world = world;
    const b = world.biome;
    const pal = b.palette;
    this.terrain = new TerrainView(world.field, { [MAT.DIRT]: pal.dirt, [MAT.ROCK]: pal.rock, [MAT.BEDROCK]: pal.bedrock });
    (this.scene.fog as THREE.FogExp2).color.setHex(b.fog);
    (this.scene.fog as THREE.FogExp2).density = b.fogDensity;
    this.hemi.color.setHex(b.hemiSky);
    this.depthGlow.color.setHex(b.depthGlow);
    const ringScale = world.mods.blastRadius / T.dynamiteRadius;
    this.arcMarker.scale.setScalar(ringScale);
    this.levelGroup.add(this.terrain.group);
    this.fx = new Fx(this.scene, (x, y, z) => world.field.sample(x, y, z));

    this.hero = createHero();
    this.levelGroup.add(this.hero.root);

    const L = world.layout;
    this.lanternPositions = [];
    L.lanterns.forEach((l, i) => {
      const g = createLantern();
      g.position.copy(l.pos);
      g.lookAt(tmpV.copy(l.pos).add(l.normal));
      this.levelGroup.add(g);
      this.lanternPositions.push(l.pos.clone().addScaledVector(l.normal, 0.5));
      if (i % 2 === 0) {
        const b = createBanner();
        b.position.copy(l.pos).addScaledVector(l.normal, 0.15).add(new THREE.Vector3(0, -0.6, 0));
        b.lookAt(tmpV.copy(b.position).add(new THREE.Vector3(l.normal.x, 0, l.normal.z)));
        b.position.x += l.normal.z * 1.2;
        b.position.z -= l.normal.x * 1.2;
        this.levelGroup.add(b);
      }
    });
    L.crystals.forEach((c, i) => {
      const g = createCrystalCluster(world.seed * 131 + i, c.color, c.scale);
      g.position.copy(c.pos).addScaledVector(c.normal, -0.15);
      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), c.normal);
      this.levelGroup.add(g);
    });

    this.cageModels = world.cages.map((c) => {
      const m = createCage();
      m.root.position.copy(c.pos);
      m.root.rotation.y = c.index * 1.7;
      this.levelGroup.add(m.root);
      return m;
    });
    for (const k of world.pickups) {
      const m = createDynamitePickup();
      m.root.position.copy(k.pos);
      this.levelGroup.add(m.root);
      this.pickupModels.set(k.id, m);
    }
    this.lift = createLift();
    this.lift.root.position.copy(world.lift);
    this.levelGroup.add(this.lift.root);
    // Glow from deep below the lift so the shaft bottom reads as "deeper", without blowing out the lift itself
    this.depthGlow.position.copy(world.lift).add(new THREE.Vector3(0, 9, 0));
  }

  private clearLevel() {
    this.fx?.dispose();
    this.levelGroup.clear();
    this.enemyModels.clear();
    this.pickupModels.clear();
    this.dynModels.clear();
    this.dropModels?.clear();
    this.cageModels = [];
  }

  onEvents(events: GameEvent[]) {
    for (const ev of events) {
      if (ev.type === 'carve') this.terrain.markDirty(ev.min, ev.max);
      if (ev.type === 'rescue') this.cageModels[ev.index]?.open();
      this.fx.onEvent(ev);
    }
  }

  get fxShake() {
    return this.fx?.shake ?? 0;
  }

  /** Render one frame. playerPos is the interpolated body position. */
  render(frameDt: number, playerPos: THREE.Vector3, yaw: number, pitch: number) {
    const w = this.world;
    this.elapsed += frameDt;
    this.terrain.update(6);

    // Camera
    cameraRig(w.field, playerPos, yaw, pitch, this.rig);
    this.camera.position.copy(this.rig.cam);
    const shake = this.fx.shake;
    if (shake > 0.001) {
      const s = shake * 0.35;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.position.z += (Math.random() - 0.5) * s;
    }
    this.camera.lookAt(tmpV.copy(this.rig.cam).add(this.rig.dir));
    // Place the fill between camera and hero, slightly above
    this.heroFill.position.copy(this.rig.cam).lerp(playerPos, 0.35).y += 1.2;

    // Hero
    const p = w.player;
    this.hero.root.visible = p.alive || Math.floor(p.deadT * 10) % 2 === 0 && p.deadT < 0.6;
    if (p.alive && p.invuln > 0 && p.invuln < 1.9) this.hero.root.visible = Math.floor(this.elapsed * 14) % 2 === 0;
    this.hero.root.position.copy(playerPos).y -= T.playerHalfHeight + T.playerRadius;
    this.hero.root.rotation.y = yaw;
    this.hero.update(frameDt, {
      propRpm: p.rpm,
      speed: Math.hypot(p.vel.x, p.vel.z),
      airborne: !p.grounded,
      pitch,
      firing: p.firingFx,
      aimingThrow: p.aimingThrow,
    });

    // Headlamp follows aim
    this.headlamp.position.copy(playerPos).add(new THREE.Vector3(0, 0.9, 0));
    this.headlamp.target.position.copy(this.headlamp.position).addScaledVector(this.rig.dir, 10);

    this.syncEnemies(frameDt);
    this.syncObjects(frameDt);
    this.updateLanternLights(playerPos);
    this.updateArc();

    this.fx.update(frameDt, this.camera.position);
    this.composer.render(frameDt);
  }

  private syncEnemies(dt: number) {
    const seen = new Set<number>();
    for (const e of this.world.enemies) {
      seen.add(e.id);
      let rec = this.enemyModels.get(e.id);
      if (!rec) {
        const model = e.kind === 'spider' ? createSpider() : createBat();
        this.levelGroup.add(model.root);
        rec = { model, lastPos: e.pos.clone() };
        this.enemyModels.set(e.id, rec);
      }
      const speed = rec.lastPos.distanceTo(e.pos) / Math.max(dt, 1e-3);
      rec.lastPos.copy(e.pos);
      rec.model.root.position.lerp(e.pos, Math.min(1, dt * 20));
      if (rec.model.root.position.distanceToSquared(e.pos) > 9) rec.model.root.position.copy(e.pos);
      rec.model.root.rotation.y = e.yaw;
      (rec.model.update as (dt: number, s: { state: string; stateT: number; speed: number }) => void)(dt, {
        state: e.state,
        stateT: e.stateT,
        speed: Math.min(speed, 10),
      });
    }
    for (const [id, rec] of this.enemyModels) {
      if (!seen.has(id)) {
        this.levelGroup.remove(rec.model.root);
        this.enemyModels.delete(id);
      }
    }
  }

  private syncObjects(dt: number) {
    const w = this.world;
    w.cages.forEach((c, i) => {
      const m = this.cageModels[i];
      m.root.position.copy(c.pos);
      m.update(dt);
    });
    for (const k of w.pickups) {
      const m = this.pickupModels.get(k.id);
      if (!m) continue;
      if (k.taken) {
        this.levelGroup.remove(m.root);
        this.pickupModels.delete(k.id);
        continue;
      }
      m.root.position.copy(k.pos);
      m.update(dt);
    }
    this.lift.root.position.copy(w.lift);
    this.lift.update(dt, w.allFreed);

    const seen = new Set<number>();
    for (const d of w.dynamites) {
      seen.add(d.id);
      let g = this.dynModels.get(d.id);
      if (!g) {
        g = createDynamite();
        this.levelGroup.add(g);
        this.dynModels.set(d.id, g);
      }
      g.position.copy(d.pos);
      g.rotation.set(d.spin, d.spin * 0.7, 0);
      const spark = g.getObjectByName('spark');
      if (spark) spark.scale.setScalar(0.7 + Math.random() * 0.8 + (d.fuse < 0.6 ? 0.8 : 0));
    }
    for (const [id, g] of this.dynModels) {
      if (!seen.has(id)) {
        this.levelGroup.remove(g);
        this.dynModels.delete(id);
      }
    }
    this.syncDrops();
  }

  private dropModels = new Map<number, THREE.Object3D>();
  private dropGeo = {
    crystal: new THREE.OctahedronGeometry(0.15, 0).scale(0.8, 1.7, 0.8),
    health: new THREE.IcosahedronGeometry(0.2, 0),
  };
  private dropMat = {
    crystal: new THREE.MeshStandardMaterial({ color: 0xb46bff, emissive: 0xb46bff, emissiveIntensity: 1.8, flatShading: true, roughness: 0.3 }),
    health: new THREE.MeshStandardMaterial({ color: 0x4dff88, emissive: 0x2dff6a, emissiveIntensity: 1.5, flatShading: true, roughness: 0.4 }),
  };

  private syncDrops() {
    const seen = new Set<number>();
    const t = this.elapsed;
    for (const d of this.world.drops) {
      seen.add(d.id);
      let m = this.dropModels.get(d.id);
      if (!m) {
        if (d.kind === 'dynamite') {
          m = createDynamite();
          m.scale.setScalar(0.9);
        } else {
          m = new THREE.Mesh(this.dropGeo[d.kind], this.dropMat[d.kind]);
        }
        this.levelGroup.add(m);
        this.dropModels.set(d.id, m);
      }
      m.position.copy(d.pos);
      const phase = d.id * 1.7;
      if (d.resting) m.position.y += 0.12 + Math.sin(t * 3 + phase) * 0.06;
      m.rotation.y = t * 2.2 + phase;
      m.rotation.z = d.kind === 'dynamite' ? 0.5 : 0;
      // Blink during the last 5 seconds before despawning
      m.visible = d.age < 35 || Math.floor(t * 8) % 2 === 0;
    }
    for (const [id, m] of this.dropModels) {
      if (!seen.has(id)) {
        this.levelGroup.remove(m);
        this.dropModels.delete(id);
      }
    }
  }

  private updateLanternLights(playerPos: THREE.Vector3) {
    const sorted = this.lanternPositions
      .map((p) => ({ p, d: p.distanceToSquared(playerPos) }))
      .sort((a, b) => a.d - b.d);
    for (let i = 0; i < LANTERN_LIGHTS; i++) {
      const l = this.lanternLights[i];
      const s = sorted[i];
      if (!s) {
        l.intensity = 0;
        continue;
      }
      l.position.copy(s.p);
      l.intensity = 14 * (0.92 + Math.sin(this.elapsed * 9 + i * 3.1) * 0.05 + Math.sin(this.elapsed * 23 + i) * 0.03);
    }
  }

  private updateArc() {
    const w = this.world;
    const p = w.player;
    this.arc.visible = p.aimingThrow;
    this.arcMarker.visible = false;
    if (!p.aimingThrow) return;
    const pos = handPos(w);
    const vel = throwVelocity(w);
    const attr = this.arc.geometry.getAttribute('position') as THREE.BufferAttribute;
    const dt = 1 / 30;
    let n = 0;
    for (; n < 64; n++) {
      attr.setXYZ(n, pos.x, pos.y, pos.z);
      vel.y -= T.gravity * dt;
      pos.addScaledVector(vel, dt);
      if (w.field.sample(pos.x, pos.y, pos.z) > -0.15) {
        n++;
        attr.setXYZ(Math.min(n, 63), pos.x, pos.y, pos.z);
        const nrm = w.field.gradient(pos.x, pos.y, pos.z, new THREE.Vector3()).multiplyScalar(-1).normalize();
        this.arcMarker.visible = true;
        this.arcMarker.position.copy(pos).addScaledVector(nrm, 0.08);
        this.arcMarker.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), nrm);
        break;
      }
    }
    attr.needsUpdate = true;
    this.arc.geometry.setDrawRange(0, Math.min(n + 1, 64));
    this.arc.computeLineDistances();
  }

  get stats() {
    return {
      triangles: this.terrain?.triangleCount ?? 0,
      pendingChunks: this.terrain?.pending ?? 0,
      calls: this.renderer.info.render.calls,
    };
  }
}
