/**
 * Weapons fire at a fixed cadence with unlimited ammo (Risk of Rain 2 style).
 * Heavier weapons trade cadence for damage; the HUD shows a cooldown ring
 * for anything with interval >= COOLDOWN_RING_MIN.
 */
export interface WeaponDef {
  id: string;
  name: string;
  damage: number;
  /** Seconds between shots while the trigger is held. */
  interval: number;
  range: number;
  /** Radius carved out of dirt on terrain hits (0 = none). */
  chipRadius: number;
}

export const COOLDOWN_RING_MIN = 0.5;

export const WEAPONS = {
  pistol: { id: 'pistol', name: 'Pistol', damage: 20, interval: 0.15, range: 60, chipRadius: 0.9 },
} satisfies Record<string, WeaponDef>;

export type WeaponId = keyof typeof WEAPONS;
