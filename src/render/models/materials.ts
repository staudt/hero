import * as THREE from 'three';

/**
 * Shared material cache for all procedural models.
 * `mat(name)` returns a SHARED instance (do not mutate it per-instance).
 * `unique(name)` returns a private copy that is safe to animate.
 */
export type MatName =
  | 'yellow' | 'gunmetal' | 'visor' | 'packGlow' | 'nozzle' | 'thrusterGlow' | 'lampGlow'
  | 'dynRed' | 'dynBand' | 'fuse' | 'spark' | 'skin' | 'jumpsuit' | 'hardHat' | 'dark' | 'boot'
  | 'wood' | 'woodDark' | 'metalBar' | 'chain' | 'carapace' | 'crystalPurple' | 'crystalAmber'
  | 'crystalTeal' | 'eye' | 'batWing' | 'batBody' | 'warn' | 'black' | 'lanternGlass'
  | 'lanternMetal' | 'rock' | 'bannerRed' | 'white' | 'liftMetal' | 'liftHazard' | 'grate'
  | 'greyShade' | 'propBlade' | 'propDisc' | 'bone'
  | 'glove' | 'armorGrey' | 'gunBlack' | 'trimOrange';

interface Def {
  color: number;
  roughness?: number;
  metalness?: number;
  emissive?: number;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  doubleSide?: boolean;
  depthWrite?: boolean;
}

const DEFS: Record<MatName, Def> = {
  yellow: { color: 0xf2a516, roughness: 0.5, metalness: 0.1 },
  gunmetal: { color: 0x3a3d45, roughness: 0.45, metalness: 0.5 },
  visor: { color: 0x0e1218, roughness: 0.2, metalness: 0.6, emissive: 0x1d4a6e, emissiveIntensity: 0.5 },
  packGlow: { color: 0xffb347, emissive: 0xffb347, emissiveIntensity: 1.8, roughness: 0.4 },
  nozzle: { color: 0x2a2c32, roughness: 0.4, metalness: 0.7 },
  thrusterGlow: { color: 0x4fc3ff, emissive: 0x4fc3ff, emissiveIntensity: 2.5, transparent: true, opacity: 0.85, depthWrite: false },
  lampGlow: { color: 0xfff2c0, emissive: 0xfff2c0, emissiveIntensity: 2.5 },
  dynRed: { color: 0xd62828, roughness: 0.6 },
  dynBand: { color: 0xe8d9b0, roughness: 0.8 },
  fuse: { color: 0x2a2118, roughness: 0.9 },
  spark: { color: 0xffd23f, emissive: 0xff9a30, emissiveIntensity: 3 },
  skin: { color: 0xe0a878, roughness: 0.8 },
  jumpsuit: { color: 0xe8661a, roughness: 0.75 },
  hardHat: { color: 0xffcc1a, roughness: 0.4, metalness: 0.1 },
  dark: { color: 0x25262b, roughness: 0.7, metalness: 0.2 },
  boot: { color: 0x2b2420, roughness: 0.8 },
  wood: { color: 0x8a5a3a, roughness: 0.9 },
  woodDark: { color: 0x6b4429, roughness: 0.95 },
  metalBar: { color: 0x9aa0a8, roughness: 0.4, metalness: 0.8 },
  chain: { color: 0x6c7078, roughness: 0.5, metalness: 0.8 },
  carapace: { color: 0x3b2747, roughness: 0.55, metalness: 0.2 },
  crystalPurple: { color: 0x7a3fc0, emissive: 0xb46bff, emissiveIntensity: 1.6, roughness: 0.25, metalness: 0.1 },
  crystalAmber: { color: 0xc77a10, emissive: 0xffb020, emissiveIntensity: 1.6, roughness: 0.25, metalness: 0.1 },
  crystalTeal: { color: 0x1a9a90, emissive: 0x39e0d0, emissiveIntensity: 1.6, roughness: 0.25, metalness: 0.1 },
  eye: { color: 0xffd23f, emissive: 0xffd23f, emissiveIntensity: 2.2 },
  batWing: { color: 0x4a2f5e, roughness: 0.7, doubleSide: true },
  batBody: { color: 0x2c1c38, roughness: 0.7 },
  warn: { color: 0xffcc00, emissive: 0xffcc00, emissiveIntensity: 1.1, roughness: 0.4 },
  black: { color: 0x0a0a0a, roughness: 0.6 },
  lanternGlass: { color: 0xffb35a, emissive: 0xffb35a, emissiveIntensity: 2.2, roughness: 0.3 },
  lanternMetal: { color: 0x2d2b2a, roughness: 0.5, metalness: 0.7 },
  rock: { color: 0x2a2233, roughness: 0.95 },
  bannerRed: { color: 0xb3202a, roughness: 0.9, doubleSide: true },
  white: { color: 0xf4efe6, roughness: 0.9, doubleSide: true },
  greyShade: { color: 0xb9b4c4, roughness: 0.9, doubleSide: true },
  liftMetal: { color: 0x6b7078, roughness: 0.5, metalness: 0.7 },
  liftHazard: { color: 0xd9a21b, roughness: 0.6, metalness: 0.3 },
  grate: { color: 0x4a4e56, roughness: 0.6, metalness: 0.6 },
  propBlade: { color: 0x3a3d45, roughness: 0.45, metalness: 0.5, transparent: true, opacity: 1 },
  propDisc: { color: 0xffa860, emissive: 0xff8a30, emissiveIntensity: 0.6, transparent: true, opacity: 0, doubleSide: true, depthWrite: false },
  bone: { color: 0x2a1a35, roughness: 0.6 },
  glove: { color: 0x2e2825, roughness: 0.85 },
  armorGrey: { color: 0x585d68, roughness: 0.5, metalness: 0.5 },
  gunBlack: { color: 0x17181c, roughness: 0.35, metalness: 0.7 },
  trimOrange: { color: 0xd9741a, roughness: 0.5, metalness: 0.15 },
};

const cache = new Map<MatName, THREE.MeshStandardMaterial>();

function build(d: Def): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: d.color,
    roughness: d.roughness ?? 0.7,
    metalness: d.metalness ?? 0,
    flatShading: true,
    side: d.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });
  if (d.emissive !== undefined) {
    m.emissive.setHex(d.emissive);
    m.emissiveIntensity = d.emissiveIntensity ?? 1;
  }
  if (d.transparent) {
    m.transparent = true;
    m.opacity = d.opacity ?? 1;
    m.depthWrite = d.depthWrite ?? true;
  }
  return m;
}

/** Shared, cached material. Do not mutate. */
export function mat(name: MatName): THREE.MeshStandardMaterial {
  let m = cache.get(name);
  if (!m) {
    m = build(DEFS[name]);
    m.name = name;
    cache.set(name, m);
  }
  return m;
}

/** Private copy of a named material for per-instance animation. */
export function unique(name: MatName): THREE.MeshStandardMaterial {
  return build(DEFS[name]);
}

/** Shared crystal material by colour key. */
export function crystalMat(color: 'purple' | 'amber' | 'teal'): THREE.MeshStandardMaterial {
  return mat(color === 'purple' ? 'crystalPurple' : color === 'amber' ? 'crystalAmber' : 'crystalTeal');
}
