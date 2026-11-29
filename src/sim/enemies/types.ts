import type { Vector3 } from 'three';
import type { GameEvent } from '../../core/events';
import type { Rng } from '../../core/rng';
import type { Field } from '../../terrain/field';
import type { EnemyKind } from '../../terrain/generator';

export type { EnemyKind };

/** What an enemy may see/do each sim tick. Provided by World. */
export interface EnemyCtx {
  dt: number;
  time: number;
  rng: Rng;
  field: Field;
  player: { pos: Vector3; vel: Vector3; alive: boolean; radius: number };
  /** Deal damage to the player (respects invulnerability / god mode). */
  damagePlayer(amount: number, from: Vector3): void;
  /** Carve a small hole in dirt/rock (used for burrowing out of walls). */
  carve(center: Vector3, radius: number): void;
  emit(ev: GameEvent): void;
}

/** Contract for every creature. Positions are the body center in meters. */
export interface Enemy {
  id: number;
  kind: EnemyKind;
  pos: Vector3;
  vel: Vector3;
  /** Facing angle around Y; 0 faces -Z (three.js forward). */
  yaw: number;
  hp: number;
  maxHp: number;
  /** Collision/hit sphere radius. */
  radius: number;
  alive: boolean;
  /** Animation-facing state name, e.g. 'idle' | 'chase' | 'windup' | 'leap' | 'swoop' | 'burrow' | 'dead'. */
  state: string;
  /** Seconds spent in the current state. */
  stateT: number;
  update(ctx: EnemyCtx): void;
  hurt(amount: number, from: Vector3, ctx: EnemyCtx): void;
  /**
   * Shove the creature: replace its velocity with `impulse` (m/s) and suppress its
   * AI steering/attacks for `stun` seconds (gravity/collision still apply). Ignored while dead
   * or still emerging from a burrow.
   */
  knockback(impulse: Vector3, stun: number): void;
}

export interface SpawnRequest {
  kind: EnemyKind;
  pos: Vector3;
  /** Emerges from a wall: plays a burrow-out state and carves a hole. */
  burrow: boolean;
}

/** Inputs the Threat Director sees each tick. */
export interface DirectorCtx {
  dt: number;
  rng: Rng;
  field: Field;
  playerPos: Vector3;
  /** Player look yaw; spawns should prefer points outside the view cone. */
  playerYaw: number;
  aliveEnemies: number;
  /** 0-based layer index; deeper = harder. */
  layerIndex: number;
}
