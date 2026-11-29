import { Vector3 } from 'three';
import { v } from '../../core/events';
import { collideSphere, segmentClear, type Contact } from '../../terrain/query';
import type { Enemy, EnemyCtx } from './types';

const BURROW_TIME = 0.6;
const AGGRO_RANGE = 20;
const LEASH = 45;
const CHASE_SPEED = 6.5;
const SWOOP_SPEED = 11;
const SWOOP_TIME = 1.2;
const RETREAT_TIME = 1.0;
const MAX_SPEED = 14;

const finite = (n: number) => Number.isFinite(n);
const tmpG = new Vector3();
const tmpD = new Vector3();
const tmpT = new Vector3();

/** Flying bat: hovers, circles the player, swoops, retreats. */
export class BatEnemy implements Enemy {
  readonly kind = 'bat' as const;
  pos: Vector3;
  vel = new Vector3();
  yaw = 0;
  hp = 30;
  maxHp = 30;
  radius = 0.45;
  alive = true;
  state: string;
  stateT = 0;

  private home: Vector3;
  private burrowAggro: boolean;
  private provoked = false;
  private carved = false;
  private swoopAt = 2;
  private swoopHit = false;
  private phase: number;
  private orbitDir: number;
  private contact: Contact = { hit: false, normal: new Vector3() };
  private lastGood = new Vector3();

  constructor(readonly id: number, pos: Vector3, burrow: boolean) {
    this.pos = pos.clone();
    this.home = pos.clone();
    this.lastGood.copy(pos);
    this.burrowAggro = burrow;
    this.state = burrow ? 'burrow' : 'idle';
    this.phase = (id * 2.399963) % (Math.PI * 2);
    this.orbitDir = id % 2 === 0 ? 1 : -1;
  }

  private setState(s: string, ctx?: EnemyCtx): void {
    this.state = s;
    this.stateT = 0;
    if (s === 'chase' && ctx) this.swoopAt = ctx.rng.range(1.5, 3);
    if (s === 'swoop') this.swoopHit = false;
  }

  /** Accelerate velocity toward a desired velocity (limited delta per step). */
  private steer(dvx: number, dvy: number, dvz: number, accel: number, dt: number): void {
    const ex = dvx - this.vel.x;
    const ey = dvy - this.vel.y;
    const ez = dvz - this.vel.z;
    const len = Math.hypot(ex, ey, ez);
    const maxD = accel * dt;
    if (len <= maxD || len < 1e-9) {
      this.vel.set(dvx, dvy, dvz);
    } else {
      const k = maxD / len;
      this.vel.x += ex * k;
      this.vel.y += ey * k;
      this.vel.z += ez * k;
    }
  }

  /** Steer toward a world point at up to `speed`, easing in near the target. */
  private seek(tx: number, ty: number, tz: number, speed: number, accel: number, dt: number): void {
    tmpD.set(tx - this.pos.x, ty - this.pos.y, tz - this.pos.z);
    const d = tmpD.length();
    if (d < 1e-6) { this.steer(0, 0, 0, accel, dt); return; }
    const s = Math.min(speed, d * 1.8 + 0.5);
    tmpD.multiplyScalar(s / d);
    this.steer(tmpD.x, tmpD.y, tmpD.z, accel, dt);
  }

  update(ctx: EnemyCtx): void {
    const dt = ctx.dt;
    this.stateT += dt;
    if (!this.alive) return;

    if (this.state === 'burrow') {
      if (!this.carved) {
        this.carved = true;
        ctx.carve(this.pos, 1.3);
      }
      this.vel.set(0, 0, 0);
      if (this.stateT >= BURROW_TIME) this.setState('chase', ctx);
      return;
    }

    const p = ctx.player;
    const pos = this.pos;
    const dx = p.pos.x - pos.x;
    const dy = p.pos.y - pos.y;
    const dz = p.pos.z - pos.z;
    const dist3 = Math.hypot(dx, dy, dz);

    if (!p.alive && this.state !== 'idle') this.setState('idle');

    let avoid = true;
    let maxSpeed = CHASE_SPEED;

    switch (this.state) {
      case 'idle': {
        const t = ctx.time;
        const ph = this.phase;
        this.seek(
          this.home.x + Math.sin(t * 0.6 + ph) * 2.5,
          this.home.y + Math.sin(t * 1.7 + ph * 2) * 0.5,
          this.home.z + Math.cos(t * 0.45 + ph) * 2.5,
          2.5, 12, dt,
        );
        maxSpeed = 3;
        if (p.alive) {
          const see = this.burrowAggro || this.provoked ||
            (dist3 < AGGRO_RANGE && segmentClear(ctx.field, pos, p.pos));
          if (see) this.setState('chase', ctx);
        }
        break;
      }
      case 'chase': {
        if (!this.burrowAggro && dist3 > LEASH) { this.setState('idle'); break; }
        // Circle at ~5m, 2-3m above the player.
        let bx = pos.x - p.pos.x;
        let bz = pos.z - p.pos.z;
        let ang = Math.atan2(bz, bx);
        if (Math.hypot(bx, bz) < 1e-4) ang = this.phase;
        ang += this.orbitDir * 0.5;
        const ty = p.pos.y + 2.5 + Math.sin(ctx.time * 2 + this.phase) * 0.5;
        this.seek(p.pos.x + Math.cos(ang) * 5, ty, p.pos.z + Math.sin(ang) * 5, CHASE_SPEED, 22, dt);
        if (this.stateT >= this.swoopAt) {
          if (dist3 < 25 && segmentClear(ctx.field, pos, p.pos)) this.setState('swoop');
          else this.swoopAt = this.stateT + 0.3;
        }
        break;
      }
      case 'swoop': {
        avoid = false;
        maxSpeed = SWOOP_SPEED;
        if (dist3 > 1e-4) {
          const k = SWOOP_SPEED / dist3;
          this.steer(dx * k, dy * k, dz * k, 70, dt);
        }
        if (!this.swoopHit && dist3 < this.radius + p.radius + 0.15) {
          this.swoopHit = true;
          ctx.damagePlayer(8, pos);
        }
        if (this.swoopHit || this.stateT >= SWOOP_TIME) this.setState('retreat');
        break;
      }
      case 'retreat': {
        maxSpeed = 7;
        let ax = pos.x - p.pos.x;
        let az = pos.z - p.pos.z;
        const al = Math.hypot(ax, az);
        if (al > 1e-4) { ax /= al; az /= al; } else { ax = Math.cos(this.phase); az = Math.sin(this.phase); }
        this.steer(ax * 6, 3.5, az * 6, 40, dt);
        if (this.stateT >= RETREAT_TIME) this.setState('chase', ctx);
        break;
      }
    }

    // Obstacle avoidance: look ahead along velocity, push away from rock.
    if (avoid) {
      tmpT.copy(this.vel).multiplyScalar(0.4).add(pos);
      if (ctx.field.sample(tmpT.x, tmpT.y, tmpT.z) > -1.2) {
        ctx.field.gradient(tmpT.x, tmpT.y, tmpT.z, tmpG);
        const gl = tmpG.length();
        if (gl > 1e-6) this.vel.addScaledVector(tmpG, -35 * dt / gl);
      }
    }

    const sp = this.vel.length();
    const cap = Math.min(maxSpeed, MAX_SPEED);
    if (sp > cap) this.vel.multiplyScalar(cap / sp);

    pos.addScaledVector(this.vel, dt);
    const c = collideSphere(ctx.field, pos, this.radius, this.contact);
    if (c.hit) {
      const vn = this.vel.dot(c.normal);
      if (vn < 0) this.vel.addScaledVector(c.normal, -vn);
      if (this.state === 'swoop') this.setState('retreat');
    }

    // Face movement (or the player when nearly still).
    const hs = Math.hypot(this.vel.x, this.vel.z);
    if (hs > 0.3) this.yaw = Math.atan2(-this.vel.x, -this.vel.z);
    else if (this.state !== 'idle' && Math.hypot(dx, dz) > 1e-4) this.yaw = Math.atan2(-dx, -dz);

    if (!finite(pos.x) || !finite(pos.y) || !finite(pos.z) || !finite(this.vel.x) || !finite(this.vel.y) || !finite(this.vel.z)) {
      pos.copy(this.lastGood);
      this.vel.set(0, 0, 0);
    } else {
      this.lastGood.copy(pos);
    }
  }

  hurt(amount: number, from: Vector3, ctx: EnemyCtx): void {
    if (!this.alive) return;
    if (this.state === 'burrow' && this.stateT < BURROW_TIME) return;
    this.hp -= amount;
    this.provoked = true;

    tmpD.set(this.pos.x - from.x, this.pos.y - from.y, this.pos.z - from.z);
    const l = tmpD.length();
    if (l > 1e-4) this.vel.addScaledVector(tmpD, 4 / l);

    ctx.emit({ type: 'enemyHurt', id: this.id, pos: v(this.pos) });

    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.state = 'dead';
      this.stateT = 0;
      this.vel.set(0, 0, 0);
      ctx.emit({ type: 'enemyDie', id: this.id, kind: 'bat', pos: v(this.pos) });
    } else if (this.state === 'idle') {
      this.setState('chase', ctx);
    }
  }
}
