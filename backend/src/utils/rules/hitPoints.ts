// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * rules/hitPoints.ts
 * Damage and healing on hit points that may carry temporary hit points.
 *
 * ---------------------------------------------------------------------------
 * DUPLICATED FILE — these two copies must stay byte-for-byte identical:
 *   frontend/src/utils/rules/hitPoints.ts
 *   backend/src/utils/rules/hitPoints.ts
 * ---------------------------------------------------------------------------
 * Same arrangement as rules/fifthEdition.ts beside it: a parity test in the backend
 * suite compares the two files and fails on any difference. Edit one, copy it
 * to the other.
 *
 * The server applies it to a character's sheet (the roster's damage buttons),
 * the token editor to a creature's hit points, so a character and a creature
 * take damage the same way.
 *
 * Rules: in 5E and Fantasy d20 damage takes temporary hit points first,
 * and only what is left comes off current hit points; healing restores current
 * hit points only, never temporary ones. Temporary hit points never add
 * together: a creature that already has some and is granted more keeps the
 * ones it has or takes the new ones. A Horror d100 sheet has no temporary
 * hit points: the open d100 rules give a character none of their own, so
 * its sheet keeps no pool a grant could add to. An installed package's hit
 * points take damage and healing as 5E's do, and have temporary hit points
 * where the package gives its resource a temporary part.
 */

import type { SystemRules } from './systemRules';

export interface HitPoints {
  current: number;
  max: number;
  temp: number;
}

/**
 * Current hit points, or the current value of any resource of a package's
 * sheet: the number written, or where none is, the maximum, or 0 for a
 * resource of a package that starts empty (`starts: 'empty'`, one that
 * counts up, such as strain). A character made from a package's starting
 * sheet has nothing written there until its first change, and so may a sheet
 * stored before; each reads by this one rule, in the hit point handlers, on
 * the roster and the token's bar, and on the package's sheet, in its
 * formulas and in its rolls, and when the package is removed or updated.
 * Hit points always start full. Nothing is written for it, so no stored
 * sheet is rewritten.
 */
export function currentOrMaximum(written: unknown, maximum: number, starts?: 'full' | 'empty'): number;
export function currentOrMaximum(written: unknown, maximum: number | null, starts?: 'full' | 'empty'): number | null;
export function currentOrMaximum(written: unknown, maximum: number | null, starts: 'full' | 'empty' = 'full'): number | null {
  if (typeof written === 'number' && Number.isFinite(written)) return written;
  return starts === 'empty' ? 0 : maximum;
}

/**
 * `hp` after a change of `delta`: negative is damage, positive healing.
 * Current hit points stay between 0 and the maximum; temporary hit points
 * fall to 0 once spent.
 */
export function applyHitPointChange(hp: HitPoints, delta: number): HitPoints {
  const temp = Math.max(0, hp.temp);
  const absorbed = delta < 0 ? Math.min(temp, -delta) : 0;
  return {
    current: Math.max(0, Math.min(hp.max, hp.current + delta + absorbed)),
    max: hp.max,
    temp: temp - absorbed,
  };
}

/** The most temporary hit points a grant may give, as a token's hit points are bounded. */
export const MAX_TEMPORARY_HIT_POINTS = 99_999;

/** What a creature may end with when granted temporary hit points. */
export interface TemporaryHitPointGrant {
  /** The ones it has, when it has some and keeping them differs from taking the new ones; else null. */
  keep: number | null;
  /** The new ones, which replace any it has. */
  take: number;
}

/**
 * Temporary hit points `granted` to a creature that has `current`, by a
 * system's rules: never added together, so the creature ends with either
 * amount, whichever is chosen, and with the new one when it has none. Null
 * where the system's sheet keeps no temporary hit points, which its rules
 * say (rules/systemRules.ts for the systems CozyVTT ships; a package's entry
 * for an installed one).
 */
export function grantTemporaryHitPoints(current: number, granted: number, rules: Pick<SystemRules, 'hitPoints'>): TemporaryHitPointGrant | null {
  if (!rules.hitPoints?.temporary) return null;
  const held = Math.max(0, current);
  return { keep: held > 0 && held !== granted ? held : null, take: granted };
}
