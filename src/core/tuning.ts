/** Gameplay tuning constants. Tweak here, not in code. */
export const T = {
  simHz: 60,

  // World
  gravity: 22,

  // Player body (two stacked spheres approximate a capsule)
  // Collider covers the body only (never the propeller); kept slim so narrow gaps are passable
  playerRadius: 0.36,
  playerHalfHeight: 0.42, // offset of sphere centers from body center
  playerMaxHp: 100,
  playerLives: 3,
  playerInvuln: 0.6,

  // Movement
  groundSpeed: 6.5,
  airSpeed: 5.5,
  groundAccel: 45,
  airAccel: 16,
  jumpSpeed: 0, // no jump: the prop is your lift, like the original

  // Propeller
  propSpinUp: 0.4, // seconds of holding before ANY lift
  propSpinDown: 0.6, // seconds to wind down after release
  propThrust: 34, // upward accel at full rpm while held
  propCoastThrust: 0.75, // fraction of gravity countered by a winding-down prop (slow descent)
  maxRise: 7.5,
  maxFall: 20,

  // Gun: see sim/weapon-defs.ts (fixed cadence, unlimited ammo)

  // Shockwave (RMB): forward cone repulse to gain space
  shockCooldown: 2.0,
  shockRadius: 7,
  shockConeCos: 0.34, // ~70° half-angle; anything within shockCloseRadius is hit regardless
  shockCloseRadius: 2.5,
  shockDamage: 12,
  shockImpulse: 16, // m/s at point blank, falls to half at max range
  shockLift: 5,
  shockStun: 0.9,

  // Dynamite
  dynamiteStart: 3,
  dynamiteFuse: 2.0,
  dynamiteThrowSpeed: 13,
  dynamiteThrowUp: 4,
  dynamiteRadius: 3.4,
  dynamiteEnemyDamage: 160,
  dynamiteEnemyRadius: 5,
  dynamitePlayerDamage: 70,
  dynamitePlayerRadius: 4.2,
  dynamiteRestitution: 0.35,

  // Materials: fraction of carve radius applied
  carveFactor: { dirt: 1.0, rock: 0.6 },

  // Threat clock
  threatBaseRate: 0.55, // per second
  threatPerBlast: 15,
  threatPerRescue: -10,
  threatWaveEvery: 25,

  // Objectives
  rescueRadius: 1.8,
  liftRadius: 2.2,
  pickupRadius: 1.4,
} as const;
