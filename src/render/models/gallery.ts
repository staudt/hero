import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  createHero,
  createSpider,
  createBat,
  createMiner,
  createCage,
  createLantern,
  createCrystalCluster,
  createLift,
  createDynamite,
  createDynamitePickup,
  createBanner,
  createPlankPlatform,
  type CageModel,
  type HeroUpdate,
} from './index';

// ---------------------------------------------------------------- renderer / scene
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0710);
scene.fog = new THREE.FogExp2(0x0b0710, 0.006);

const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 300);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.495;

// lights
scene.add(new THREE.AmbientLight(0x8a7aaa, 1.8));
const sun = new THREE.DirectionalLight(0xfff0dd, 3.2);
sun.position.set(-8, 14, 12);
scene.add(sun);
const rim = new THREE.DirectionalLight(0x7a5cff, 1.0);
rim.position.set(10, 6, -12);
scene.add(rim);

// floor
const floor = new THREE.Mesh(
  new THREE.BoxGeometry(120, 0.2, 24),
  new THREE.MeshStandardMaterial({ color: 0x1c1526, roughness: 0.95, flatShading: true })
);
floor.position.y = -0.1;
scene.add(floor);

// ---------------------------------------------------------------- items
interface Item {
  name: string;
  pivot: THREE.Group; // turntable
  width: number;
  focusDist: number;
  focusY: number;
  tick?: (dt: number, time: number) => void;
  /** No turntable spin. */
  still?: boolean;
}
const items: Item[] = [];
let cursor = 0;

function add(name: string, obj: THREE.Object3D, width: number, opts: Partial<Item> & { y?: number } = {}): Item {
  const pivot = new THREE.Group();
  pivot.rotation.y = Math.PI; // models face -Z; turn them toward the camera
  obj.position.y += opts.y ?? 0;
  pivot.add(obj);
  const x = cursor + width / 2;
  pivot.position.x = x;
  cursor += width;
  scene.add(pivot);
  const item: Item = {
    name,
    pivot,
    width,
    focusDist: opts.focusDist ?? Math.max(5, width * 1.7),
    focusY: opts.focusY ?? 1.1,
    tick: opts.tick,
    still: opts.still,
  };
  items.push(item);
  return item;
}

// hero
// ?focus=hero  frames the hero large (others hidden, no turntable).
//   &view=back|front|side|left   camera (key V cycles); &zoom=0.6 &ty=1.3 &tz=-0.5 adjust framing
//   &pose=idle|walk|air|fire|throw   fixed pose (key P cycles; default cycles automatically)
const params = new URLSearchParams(location.search);
const heroFocus = params.get('focus') === 'hero';
const HERO_POSES = ['idle', 'walk', 'air', 'fire', 'throw'] as const;
const HERO_VIEWS = ['back', 'front', 'side', 'left'] as const;
let heroPose: string | null = HERO_POSES.includes(params.get('pose') as never) ? params.get('pose') : null;
let heroView: (typeof HERO_VIEWS)[number] = HERO_VIEWS.includes(params.get('view') as never)
  ? (params.get('view') as (typeof HERO_VIEWS)[number])
  : 'back';
let heroItem: Item | null = null;
{
  const hero = createHero();
  const s: HeroUpdate = { propRpm: 0, speed: 0, airborne: false, pitch: 0, firing: 0, aimingThrow: false };
  let nextShot = 0;
  heroItem = add('hero', hero.root, 2.6, {
    focusY: 1.2,
    still: heroFocus,
    tick(dt, time) {
      const pose = heroPose ?? HERO_POSES[Math.floor(time / 3) % HERO_POSES.length];
      s.propRpm = pose === 'air' ? 1 : pose === 'walk' ? 0.2 : 0.05;
      s.speed = pose === 'walk' ? 4 : 0;
      s.airborne = pose === 'air';
      s.aimingThrow = pose === 'throw';
      s.pitch = heroPose ? 0.08 : Math.sin(time * 0.9) * 0.4;
      if (time > nextShot && (pose === 'fire' || pose === 'air')) {
        s.firing = 1;
        nextShot = time + 0.5;
      }
      s.firing = Math.max(0, s.firing - dt * 6);
      hero.update(dt, s);
    },
  });
  if (heroFocus) heroItem.pivot.rotation.y = 0; // face -Z, camera orbits instead
}

// spider
{
  const spider = createSpider();
  const states = ['idle', 'chase', 'windup', 'leap', 'bite', 'burrow', 'dead'];
  let idx = 0;
  let stateT = 0;
  add('spider', spider.root, 3.2, {
    y: 0.6,
    focusY: 0.8,
    tick(dt) {
      stateT += dt;
      if (stateT > 2) {
        stateT = 0;
        idx = (idx + 1) % states.length;
      }
      const st = states[idx];
      spider.update(dt, { state: st, stateT, speed: st === 'chase' ? 3 : 0 });
    },
  });
}

// bat
{
  const bat = createBat();
  const states = ['idle', 'chase', 'swoop', 'retreat', 'burrow', 'dead'];
  let idx = 0;
  let stateT = 0;
  add('bat', bat.root, 2.6, {
    y: 1.4,
    focusY: 1.4,
    tick(dt) {
      stateT += dt;
      if (stateT > 2) {
        stateT = 0;
        idx = (idx + 1) % states.length;
      }
      bat.update(dt, { state: states[idx], stateT });
    },
  });
}

// miner
{
  const miner = createMiner();
  let cheering = false;
  add('miner', miner.root, 2, {
    tick(dt, time) {
      cheering = Math.floor(time / 3) % 2 === 1;
      miner.update(dt, cheering);
    },
  });
}

// cage (opens / resets every 4s)
{
  let cage: CageModel = createCage();
  const holder = new THREE.Group();
  holder.add(cage.root);
  let timer = 0;
  add('cage', holder, 3.4, {
    focusDist: 8,
    focusY: 1.6,
    tick(dt) {
      timer += dt;
      if (timer > 4) {
        timer = 0;
        if (cage.isOpen) {
          holder.remove(cage.root);
          cage.root.traverse((o) => {
            if (o instanceof THREE.Mesh) o.geometry.dispose();
          });
          cage = createCage();
          holder.add(cage.root);
        } else {
          cage.open();
        }
      }
      cage.update(dt);
    },
  });
}

// lantern on a wall block
{
  const g = new THREE.Group();
  const wall = new THREE.Mesh(
    new THREE.BoxGeometry(1.2, 2.2, 0.3),
    new THREE.MeshStandardMaterial({ color: 0x3a3045, roughness: 1, flatShading: true })
  );
  wall.position.set(0, 1.1, -0.15);
  g.add(wall);
  const lantern = createLantern();
  lantern.position.set(0, 1.6, 0);
  g.add(lantern);
  const glow = new THREE.PointLight(0xffb35a, 1.2, 6, 2);
  glow.position.set(0, 1.35, 0.5);
  g.add(glow);
  add('lantern', g, 2, { focusDist: 3.5, focusY: 1.4 });
}

// crystals
for (const [seed, color] of [
  [3, 'purple'],
  [11, 'amber'],
  [27, 'teal'],
] as const) {
  add(`crystal-${color}`, createCrystalCluster(seed, color), 2.0, { focusDist: 4.5, focusY: 0.8 });
}

// lift
{
  const lift = createLift();
  let active = false;
  add('lift', lift.root, 4.8, {
    focusDist: 13,
    focusY: 2.8,
    tick(dt, time) {
      active = Math.floor(time / 3) % 2 === 1;
      lift.update(dt, active);
    },
  });
}

// dynamite
{
  const d = createDynamite();
  d.rotation.z = 0.4;
  const spark = d.getObjectByName('spark');
  add('dynamite', d, 1.6, {
    y: 0.5,
    focusDist: 2.5,
    focusY: 0.6,
    tick(_dt, time) {
      d.rotation.y = time * 0.5;
      if (spark) spark.scale.setScalar(1 + 0.4 * Math.sin(time * 30));
    },
  });
}
{
  const p = createDynamitePickup();
  add('dynamite-pickup', p.root, 1.9, {
    y: 1.0,
    focusDist: 3,
    focusY: 1.0,
    tick: (dt) => p.update(dt),
  });
}

// banner + plank platform
{
  const banner = createBanner();
  banner.position.y = 0;
  add('banner', banner, 2.2, { y: 3.0, focusDist: 6, focusY: 2 });
}
{
  const plank = createPlankPlatform(3.6, 2.4);
  add('plank-platform', plank, 4.2, { y: 2.2, focusDist: 9, focusY: 1.2 });
}

// accent point lights spread along the row
const total = cursor;
for (let i = 0; i < 6; i++) {
  const colors = [0xb46bff, 0xffb347, 0x39e0d0, 0xffd23f, 0xb46bff, 0xff7a4a];
  const l = new THREE.PointLight(colors[i], 60, 22, 2);
  l.position.set(((i + 0.5) / 6) * total, 4.5, 4);
  scene.add(l);
}
floor.position.x = total / 2;

// ---------------------------------------------------------------- camera framing
const center = new THREE.Vector3(total / 2, 1.5, 0);
function frameAll(): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const dist = (total / 2 / Math.tan(hfov / 2)) * 1.08;
  return { pos: new THREE.Vector3(center.x, 6 + dist * 0.12, dist), target: center.clone() };
}
let tween: { t: number; p0: THREE.Vector3; p1: THREE.Vector3; t0: THREE.Vector3; t1: THREE.Vector3 } | null = null;
function goTo(pos: THREE.Vector3, target: THREE.Vector3): void {
  tween = { t: 0, p0: camera.position.clone(), p1: pos, t0: controls.target.clone(), t1: target };
}
const all = frameAll();
camera.position.copy(all.pos);
controls.target.copy(all.target);
controls.update();

/** Hero close-ups: behind-right over the shoulder (gameplay camera), front, side. */
function heroCamera(view: (typeof HERO_VIEWS)[number]): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const hx = heroItem ? heroItem.pivot.position.x : 0;
  const ty = params.get('ty') ? Number(params.get('ty')) : 1.25;
  const target = new THREE.Vector3(hx, ty, params.get('tz') ? Number(params.get('tz')) : -0.2);
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  // fit ~2.5m of height and ~1.8m of width
  const zoom = Number(params.get('zoom')) || 1;
  const dist = Math.max(1.3 / Math.tan(vfov / 2), 0.95 / Math.tan(hfov / 2)) * zoom;
  const dir = view === 'front' ? new THREE.Vector3(-0.3, 0.12, -0.95) : view === 'side' ? new THREE.Vector3(1, 0.08, 0.05) : view === 'left' ? new THREE.Vector3(-1, 0.08, -0.1) : new THREE.Vector3(0.38, 0.2, 0.9);
  return { pos: target.clone().addScaledVector(dir.normalize(), dist), target };
}
const heroFillOffset = new THREE.Vector3(-1.5, 2, 0);
const heroFill = new THREE.DirectionalLight(0xffffff, 2.2); // camera-side key light for close-ups
if (heroFocus) {
  scene.add(heroFill, heroFill.target);
  for (const it of items) it.pivot.visible = it === heroItem;
  const v = heroCamera(heroView);
  camera.position.copy(v.pos);
  controls.target.copy(v.target);
  controls.update();
  window.addEventListener('keydown', (e) => {
    if (e.key === 'v' || e.key === 'V') {
      heroView = HERO_VIEWS[(HERO_VIEWS.indexOf(heroView) + 1) % HERO_VIEWS.length];
      const c = heroCamera(heroView);
      goTo(c.pos, c.target);
    } else if (e.key === 'p' || e.key === 'P') {
      const i = heroPose ? HERO_POSES.indexOf(heroPose as never) : -1;
      heroPose = HERO_POSES[(i + 1) % HERO_POSES.length];
    }
  });
}

let focus = -1;
function setFocus(i: number): void {
  if (i < 0) {
    focus = -1;
    const f = frameAll();
    goTo(f.pos, f.target);
    return;
  }
  focus = (i + items.length) % items.length;
  const it = items[focus];
  goTo(
    new THREE.Vector3(it.pivot.position.x, it.focusY + 1.2, it.focusDist),
    new THREE.Vector3(it.pivot.position.x, it.focusY, 0)
  );
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight') setFocus(focus < 0 ? 0 : focus + 1);
  else if (e.key === 'ArrowLeft') setFocus(focus < 0 ? items.length - 1 : focus - 1);
  else if (e.key === '0' || e.key === 'Escape') setFocus(-1);
});

// ---------------------------------------------------------------- post-processing
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.7, 0.6, 0.85);
composer.addPass(bloom);
composer.addPass(new OutputPass());

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

// ---------------------------------------------------------------- loop
const clock = new THREE.Clock();
let time = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  time += dt;
  for (const it of items) {
    if (!it.still) it.pivot.rotation.y += dt * 0.35;
    it.tick?.(dt, time);
  }
  if (tween) {
    tween.t = Math.min(1, tween.t + dt / 0.9);
    const e = tween.t * tween.t * (3 - 2 * tween.t);
    camera.position.lerpVectors(tween.p0, tween.p1, e);
    controls.target.lerpVectors(tween.t0, tween.t1, e);
    if (tween.t >= 1) tween = null;
  }
  controls.update();
  if (heroFocus) {
    heroFill.position.copy(camera.position).add(heroFillOffset);
    heroFill.target.position.copy(controls.target);
  }
  composer.render();
});

(window as unknown as { __gallery: unknown }).__gallery = {
  items,
  setFocus,
  camera,
  controls,
  setHeroPose: (p: string | null) => (heroPose = p),
};
