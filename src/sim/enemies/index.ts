import type { Vector3 } from 'three';
import { BatEnemy } from './bat';
import { SpiderEnemy } from './spider';
import type { Enemy, EnemyKind } from './types';

export { SpiderEnemy } from './spider';
export { BatEnemy } from './bat';
export { ThreatDirector } from './director';
export type { Enemy, EnemyCtx, EnemyKind, SpawnRequest, DirectorCtx } from './types';

export function createEnemy(kind: EnemyKind, id: number, pos: Vector3, burrow: boolean): Enemy {
  return kind === 'bat' ? new BatEnemy(id, pos, burrow) : new SpiderEnemy(id, pos, burrow);
}
