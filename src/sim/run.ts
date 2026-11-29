import { Rng } from '../core/rng';
import { T } from '../core/tuning';

/** Number of layers in one dive. The lift on the last layer ends the run. */
export const LAYERS = 3;

export type BiomeId = 'mines' | 'caverns';

export interface Biome {
  id: BiomeId;
  name: string;
  /** Material noise above this becomes dirt (lower = more dirt). */
  dirtThreshold: number;
  crystalCount: number;
  /** Weights for crystal colors [purple, amber, teal]. */
  crystalWeights: [number, number, number];
  /** Bats placed in the shaft. */
  bats: number;
  /** Extra spiders per cage chamber. */
  extraSpiders: number;
  /** Terrain colors per material id (dirt, rock, bedrock) in 0..1 RGB. */
  palette: { dirt: [number, number, number]; rock: [number, number, number]; bedrock: [number, number, number] };
  fog: number;
  fogDensity: number;
  hemiSky: number;
  depthGlow: number;
}

export const BIOMES: Record<BiomeId, Biome> = {
  mines: {
    id: 'mines',
    name: 'Dirt Mines',
    dirtThreshold: 0.08,
    crystalCount: 18,
    crystalWeights: [0.35, 0.55, 0.1],
    bats: 2,
    extraSpiders: 0,
    palette: { dirt: [0.62, 0.38, 0.22], rock: [0.5, 0.35, 0.3], bedrock: [0.26, 0.2, 0.24] },
    fog: 0x160c0a,
    fogDensity: 0.024,
    hemiSky: 0x9a7058,
    depthGlow: 0xffa040,
  },
  caverns: {
    id: 'caverns',
    name: 'Crystal Caverns',
    dirtThreshold: 0.34,
    crystalCount: 60,
    crystalWeights: [0.6, 0.1, 0.3],
    bats: 5,
    extraSpiders: 1,
    palette: { dirt: [0.5, 0.32, 0.34], rock: [0.44, 0.3, 0.46], bedrock: [0.22, 0.19, 0.34] },
    fog: 0x0e0818,
    fogDensity: 0.026,
    hemiSky: 0x7a5aa8,
    depthGlow: 0x39e0d0,
  },
};

export function biomeFor(layerIndex: number): Biome {
  return layerIndex === 0 ? BIOMES.mines : BIOMES.caverns;
}

export type ItemId =
  | 'blast'
  | 'satchel'
  | 'rotor'
  | 'thrust'
  | 'stride'
  | 'hollow'
  | 'trigger'
  | 'plate'
  | 'medic'
  | 'fuse';

export interface ItemDef {
  id: ItemId;
  name: string;
  desc: string;
  icon: string; // short glyph for the card
}

export const ITEMS: Record<ItemId, ItemDef> = {
  blast: { id: 'blast', name: 'Big Bang', desc: '+20% dynamite blast radius', icon: '💥' },
  satchel: { id: 'satchel', name: 'Satchel', desc: '+1 dynamite at the start of each layer', icon: '🧨' },
  rotor: { id: 'rotor', name: 'Turbo Rotor', desc: 'Propeller spins up 30% faster', icon: '🌀' },
  thrust: { id: 'thrust', name: 'Overcharged Pack', desc: '+20% propeller thrust', icon: '🚀' },
  stride: { id: 'stride', name: "Miner's Stride", desc: '+12% movement speed', icon: '👢' },
  hollow: { id: 'hollow', name: 'Hollow Points', desc: '+30% weapon damage', icon: '🎯' },
  trigger: { id: 'trigger', name: 'Hair Trigger', desc: '+15% fire rate', icon: '🔫' },
  plate: { id: 'plate', name: 'Armor Plating', desc: '+25 max health', icon: '🛡️' },
  medic: { id: 'medic', name: 'Field Medic', desc: 'Heal 25 HP for each miner rescued', icon: '➕' },
  fuse: { id: 'fuse', name: 'Quick Fuse', desc: 'Dynamite fuse 30% shorter', icon: '⏱️' },
};

export type Items = Partial<Record<ItemId, number>>;

/** Effective gameplay values after stacking items. Read these instead of T where items apply. */
export interface Mods {
  blastRadius: number;
  dynamitePerLayer: number;
  spinUp: number;
  thrust: number;
  moveMul: number;
  damageMul: number;
  fireRateMul: number;
  maxHp: number;
  healOnRescue: number;
  fuse: number;
}

export function computeMods(items: Items = {}): Mods {
  const n = (id: ItemId) => items[id] ?? 0;
  return {
    blastRadius: T.dynamiteRadius * (1 + 0.2 * n('blast')),
    dynamitePerLayer: T.dynamiteStart + n('satchel'),
    spinUp: Math.max(0.08, T.propSpinUp * Math.pow(0.7, n('rotor'))),
    thrust: T.propThrust * (1 + 0.2 * n('thrust')),
    moveMul: 1 + 0.12 * n('stride'),
    damageMul: 1 + 0.3 * n('hollow'),
    fireRateMul: 1 + 0.15 * n('trigger'),
    maxHp: T.playerMaxHp + 25 * n('plate'),
    healOnRescue: 25 * n('medic'),
    fuse: Math.max(0.6, T.dynamiteFuse * Math.pow(0.7, n('fuse'))),
  };
}

/** What the player brings from one layer to the next. */
export interface Carry {
  hp: number;
  lives: number;
  dynamite: number;
  crystals: number;
  threat: number;
  threatLevel: number;
}

export interface RunStats {
  time: number;
  kills: number;
  blasts: number;
  rescued: number;
}

/** A whole dive: layer index, items picked and accumulated stats. Pure and deterministic. */
export class Run {
  readonly seed: number;
  layerIndex = 0;
  items: Items = {};
  stats: RunStats = { time: 0, kills: 0, blasts: 0, rescued: 0 };
  private rng: Rng;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = new Rng(seed ^ 0xa11ce);
  }

  get mods(): Mods {
    return computeMods(this.items);
  }

  get biome(): Biome {
    return biomeFor(this.layerIndex);
  }

  get isFinal(): boolean {
    return this.layerIndex >= LAYERS - 1;
  }

  layerSeed(i = this.layerIndex): number {
    return (Math.imul(this.seed, 31) + i * 977 + 1) >>> 0;
  }

  /** Three distinct upgrade choices for the lift ride. */
  rollChoices(): ItemDef[] {
    const pool = Object.values(ITEMS);
    const out: ItemDef[] = [];
    while (out.length < 3) {
      const it = this.rng.pick(pool);
      if (!out.includes(it)) out.push(it);
    }
    return out;
  }

  pick(id: ItemId) {
    this.items[id] = (this.items[id] ?? 0) + 1;
  }

  addLayerStats(s: { time: number; kills: number; blasts: number; rescued: number }) {
    this.stats.time += s.time;
    this.stats.kills += s.kills;
    this.stats.blasts += s.blasts;
    this.stats.rescued += s.rescued;
  }

  get itemCount(): number {
    return Object.values(this.items).reduce((a, b) => a + (b ?? 0), 0);
  }
}
