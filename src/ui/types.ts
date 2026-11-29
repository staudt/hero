/** Everything the HUD needs, produced by the game each frame. */
export interface HudState {
  hp: number;
  maxHp: number;
  lives: number;
  maxLives: number;
  /** Current depth in meters below surface (positive number, display as "-126 m"). */
  depth: number;
  /** 0 at layer top, 1 at layer bottom. */
  depthProgress: number;
  /** Equipped weapon display name. Ammo is unlimited (Risk of Rain style cadence). */
  weaponName: string;
  /** 0..1 shot cooldown remaining; only non-zero for slow, heavy weapons (shown as a ring). */
  weaponCooldown: number;
  /** Secondary ability (RMB), e.g. "Shockwave". */
  altName: string;
  /** 0..1 cooldown remaining (0 = ready). */
  altCooldown: number;
  dynamite: number;
  threat: number;
  /** Number of waves triggered so far. */
  threatLevel: number;
  /** 0..1 progress toward the next wave. */
  threatProgress: number;
  minersFreed: number;
  minersTotal: number;
  allFreed: boolean;
  /** Contextual hint, e.g. "Hold [Space] to Fly". null hides it. */
  hint: { key: string; text: string } | null;
  aimingThrow: boolean;
  /** Seconds remaining to show a hit marker on the crosshair. */
  hitMarker: number;
  /** 0..1 red damage vignette strength. */
  hurtFlash: number;
  /** 0..1 propeller spin. */
  propRpm: number;
  /** Seconds elapsed in the run. */
  time: number;
}

export type ScreenKind = 'title' | 'paused' | 'won' | 'lost' | 'none';

export interface ScreenStats {
  time: number;
  minersFreed: number;
  minersTotal: number;
  kills: number;
  blasts: number;
  depth: number;
  seed: number;
}
