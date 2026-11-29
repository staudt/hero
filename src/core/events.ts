import type { Vector3 } from 'three';

type V = { x: number; y: number; z: number };

export type PickupKind = 'dynamite' | 'health' | 'crystal';

/** Events emitted by the simulation for render/FX/audio/HUD. Drained each frame. */
export type GameEvent =
  | { type: 'shot'; from: V; to: V; hit: 'terrain' | 'enemy' | 'none' }
  | { type: 'impact'; pos: V; normal: V; kind: 'terrain' | 'flesh' }
  | { type: 'carve'; min: [number, number, number]; max: [number, number, number] }
  | { type: 'blast'; pos: V; radius: number; dirt: number; rock: number }
  | { type: 'throw'; id: number }
  | { type: 'enemySpawn'; id: number; kind: string; pos: V; burrow: boolean }
  | { type: 'enemyHurt'; id: number; pos: V }
  | { type: 'enemyDie'; id: number; kind: string; pos: V }
  | { type: 'playerHurt'; amount: number; from: V }
  | { type: 'playerDie'; livesLeft: number }
  | { type: 'rescue'; index: number; pos: V }
  /** Collected a pickup. amount: dynamite sticks, HP healed, or crystal shards. */
  | { type: 'pickup'; kind: PickupKind; pos: V; amount: number }
  /** An enemy dropped loot. */
  | { type: 'drop'; id: number; kind: PickupKind; pos: V }
  | { type: 'wave'; level: number; count: number }
  /** Secondary attack: a forward repulse burst from the hero. dir is the aim direction (unit). */
  | { type: 'shockwave'; pos: V; dir: V; radius: number; hits: number }
  | { type: 'status'; status: 'playing' | 'won' | 'lost' };

export function v(p: Vector3 | V): V {
  return { x: p.x, y: p.y, z: p.z };
}
