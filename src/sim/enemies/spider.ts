import { Vector3 } from 'three';
import { v } from '../../core/events';
import { T } from '../../core/tuning';
import { collideSphere, segmentClear, type Contact } from '../../terrain/query';
import type { Enemy, EnemyCtx } from './types';

const BURROW_TIME = 0.8;
const WALK_SPEED = 4.2;
const IDLE_SPEED = 1.3;
const AGGRO_RANGE = 18;
const LEASH = 40;
const LEAP_SPEED = 9;
const WINDUP_TIME = 0.35;
const ATTACK_COOLDOWN = 1.2;
const CLIMB_SPEED = 3;
const MAX_SPEED = 25;
const MAX_FALL = 30;
const MAX_KNOCK = 20;
/** Ground friction (1/s) while staggering on the floor, so shoves slide a few meters, not forever. */
const STAGGER_FRICTION = 2;

const finite = (n: number) => Number.isFinite(n);

/** Ground-walking spider: chases, winds up and leaps, bites, climbs steep walls. */
export class SpiderEnemy implements Enemy {
  readonly kind = 'spider' as const;
  pos: Vector3;
  vel = new Vector3();
  yaw = 0;
  hp = 60;
  maxHp = 60;
  radius = 0.6;
  alive = true;
  state: string;
  stateT = 0;

  private home: Vector3;
  private burrowAggro: boolean;
  private provoked = false;
  private carved = false;
  private grounded = false;
  private touchingWall = false;
  private wallN = new Vector3();
  private attackCd = 0;
  private biteCd = 0;
  private stun = 0;
  private leapHit = false;
  private wanderT = 0;
  private wanderX = 0;
  private wanderZ = 0;
  private contact: Contact = { hit: false, normal: new Vector3() };
  private lastGood = new Vector3();

  constructor(readonly id: number, pos: Vector3, burrow: boolean) {
    this.pos = pos.clone();
    this.home = pos.clone();
    this.lastGood.copy(pos);
    this.burrowAggro = burrow;
    this.state = burrow ? 'burrow' : 'idle';
  }

  private setState(s: string): void {
    this.state = s;
    this.stateT = 0;
  }

  /** True while the AI is suppressed (shockwave stagger or hurt flinch). */
  get stunned(): boolean { return this.stun > 0; }

  knockback(impulse: Vector3, stun: number): void {
    if (!this.alive || this.state === 'burrow') return;
    if (!finite(impulse.x) || !finite(impulse.y) || !finite(impulse.z)) return;
    this.vel.copy(impulse);
    const sp = this.vel.length();
    if (sp > MAX_KNOCK) this.vel.multiplyScalar(MAX_KNOCK / sp);
    this.grounded = false;
    this.provoked = true;
    if (stun > 0) {
      this.stun = Math.max(this.stun, stun);
      this.leapHit = true; // an interrupted leap must not land its hit
      if (this.state !== 'stagger') this.setState('stagger');
    }
  }

  update(ctx: EnemyCtx): void {
    const dt = ctx.dt;
    this.stateT += dt;
    if (!this.alive) return;
    if (this.attackCd > 0) this.attackCd -= dt;
    if (this.stun > 0) this.stun -= dt;

    if (this.state === 'burrow') {
      if (!this.carved) {
        this.carved = true;
        ctx.carve(this.pos, 1.3);
      }
      this.vel.set(0, 0, 0);
      if (this.stateT >= BURROW_TIME) this.setState('chase');
      return;
    }

    const p = ctx.player;
    const pos = this.pos;
    const dx = p.pos.x - pos.x;
    const dy = p.pos.y - pos.y;
    const dz = p.pos.z - pos.z;
    const distH = Math.hypot(dx, dz);
    const dist3 = Math.hypot(dx, dy, dz);

    if (!p.alive && this.state !== 'idle' && this.state !== 'stagger') this.setState('idle');

    let wantX = 0;
    let wantZ = 0;
    let control = true;
    let climbing = false;

    switch (this.state) {
      case 'idle': {
        this.wanderT -= dt;
        if (this.wanderT <= 0) {
          this.wanderT = ctx.rng.range(1.5, 3.5);
          const hx = this.home.x - pos.x;
          const hz = this.home.z - pos.z;
          if (Math.hypot(hx, hz) > 5) {
            const l = Math.hypot(hx, hz);
            this.wanderX = hx / l;
            this.wanderZ = hz / l;
          } else if (ctx.rng.chance(0.4)) {
            this.wanderX = 0;
            this.wanderZ = 0;
          } else {
            const a = ctx.rng.range(0, Math.PI * 2);
            this.wanderX = Math.cos(a);
            this.wanderZ = Math.sin(a);
          }
        }
        wantX = this.wanderX * IDLE_SPEED;
        wantZ = this.wanderZ * IDLE_SPEED;
        if (wantX !== 0 || wantZ !== 0) this.yaw = Math.atan2(-wantX, -wantZ);
        if (p.alive) {
          const see = this.burrowAggro || this.provoked ||
            (dist3 < AGGRO_RANGE && segmentClear(ctx.field, pos, p.pos));
          if (see) this.setState('chase');
        }
        break;
      }
      case 'chase': {
        if (!this.burrowAggro && dist3 > LEASH) { this.setState('idle'); break; }
        if (distH > 1e-4) {
          wantX = (dx / distH) * WALK_SPEED;
          wantZ = (dz / distH) * WALK_SPEED;
          this.yaw = Math.atan2(-dx, -dz);
        }
        // Wall climbing: pressed against a steep wall with the player above.
        if (this.touchingWall && dy > 0.3) {
          climbing = true;
          wantX -= this.wallN.x * 1.5;
          wantZ -= this.wallN.z * 1.5;
        } else if (this.grounded) {
          if (dist3 < this.radius + p.radius + 0.35) {
            this.setState('bite');
            this.biteCd = 0.25;
          } else if (distH < 5 && dist3 < 7 && this.attackCd <= 0) {
            this.setState('windup');
          }
        }
        break;
      }
      case 'stagger': {
        // Shoved: no steering, no attacks; physics (gravity + collision) carries on.
        control = false;
        if (this.stun <= 0) {
          this.attackCd = Math.max(this.attackCd, 0.5);
          this.setState(p.alive ? 'chase' : 'idle');
        }
        break;
      }
      case 'windup': {
        if (distH > 1e-4) this.yaw = Math.atan2(-dx, -dz);
        if (this.stateT >= WINDUP_TIME) this.startLeap(dx, dy, dz, distH);
        break;
      }
      case 'leap': {
        control = false;
        if (!this.leapHit && dist3 < this.radius + p.radius + 0.2) {
          this.leapHit = true;
          ctx.damagePlayer(14, pos);
        }
        if ((this.stateT > 0.12 && this.grounded) || this.stateT > 1.5) {
          this.attackCd = ATTACK_COOLDOWN;
          this.setState('chase');
        }
        break;
      }
      case 'bite': {
        if (distH > 1e-4) this.yaw = Math.atan2(-dx, -dz);
        this.biteCd -= dt;
        if (dist3 > this.radius + p.radius + 0.8 || !this.grounded) {
          this.setState('chase');
        } else if (this.biteCd <= 0) {
          this.biteCd = 0.9;
          ctx.damagePlayer(10, pos);
        }
        break;
      }
    }

    // --- Physics ---
    const vel = this.vel;
    if (control && this.stun <= 0) {
      const accel = (this.grounded || climbing ? 40 : 6) * dt;
      vel.x += clampAbs(wantX - vel.x, accel);
      vel.z += clampAbs(wantZ - vel.z, accel);
    }
    if (this.state === 'stagger' && this.grounded) {
      const f = Math.exp(-STAGGER_FRICTION * dt);
      vel.x *= f;
      vel.z *= f;
    }
    if (climbing) vel.y = CLIMB_SPEED;
    else vel.y = Math.max(vel.y - T.gravity * dt, -MAX_FALL);

    const sp = vel.length();
    if (sp > MAX_SPEED) vel.multiplyScalar(MAX_SPEED / sp);

    pos.addScaledVector(vel, dt);
    const c = collideSphere(ctx.field, pos, this.radius, this.contact);
    this.grounded = false;
    this.touchingWall = false;
    if (c.hit) {
      const n = c.normal;
      const vn = vel.dot(n);
      if (vn < 0) vel.addScaledVector(n, -vn);
      this.grounded = n.y > 0.5;
      const nh = Math.hypot(n.x, n.z);
      if (nh > 0.5 || n.y < 0.3) {
        if (nh > 1e-4) {
          this.touchingWall = true;
          this.wallN.set(n.x / nh, 0, n.z / nh);
        }
      }
    }

    // NaN guard.
    if (!finite(pos.x) || !finite(pos.y) || !finite(pos.z) || !finite(vel.x) || !finite(vel.y) || !finite(vel.z)) {
      pos.copy(this.lastGood);
      vel.set(0, 0, 0);
    } else {
      this.lastGood.copy(pos);
    }
  }

  private startLeap(dx: number, dy: number, dz: number, distH: number): void {
    const hd = Math.max(distH, 0.1);
    const t = Math.min(Math.max(hd / LEAP_SPEED, 0.15), 1.0);
    const vy = Math.min(Math.max(dy / t + 0.5 * T.gravity * t, 3.5), 13);
    if (distH > 1e-4) {
      this.vel.x = (dx / distH) * LEAP_SPEED;
      this.vel.z = (dz / distH) * LEAP_SPEED;
    } else {
      this.vel.x = 0;
      this.vel.z = 0;
    }
    this.vel.y = vy;
    this.grounded = false;
    this.leapHit = false;
    this.setState('leap');
  }

  hurt(amount: number, from: Vector3, ctx: EnemyCtx): void {
    if (!this.alive) return;
    if (this.state === 'burrow' && this.stateT < BURROW_TIME) return;
    this.hp -= amount;
    this.provoked = true;

    let kx = this.pos.x - from.x;
    let kz = this.pos.z - from.z;
    const kl = Math.hypot(kx, kz);
    if (kl > 1e-4) { kx /= kl; kz /= kl; } else { kx = 0; kz = 0; }
    this.vel.x += kx * 3;
    this.vel.z += kz * 3;
    this.vel.y += 1.5;
    this.stun = Math.max(this.stun, 0.12);
    this.grounded = false;

    ctx.emit({ type: 'enemyHurt', id: this.id, pos: v(this.pos) });

    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.state = 'dead';
      this.stateT = 0;
      this.vel.set(0, 0, 0);
      ctx.emit({ type: 'enemyDie', id: this.id, kind: 'spider', pos: v(this.pos) });
    } else if (this.state === 'idle') {
      this.setState('chase');
    }
  }
}

function clampAbs(x: number, m: number): number {
  return x > m ? m : x < -m ? -m : x;
}
