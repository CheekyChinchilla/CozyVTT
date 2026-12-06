/**
 * Character HP extraction utility
 * Extracts { current, max, temp } from character sheet data
 * in a game-system-aware way, since each system stores HP differently.
 *
 * Duplicated verbatim in `frontend/src/utils/` and `backend/src/utils/`, and
 * pinned byte-for-byte by a parity test. Both ends have to agree: the server
 * computes the campaign roster's HP and the live `character.hp.updated`
 * broadcast, while the client renders the roster cards and the HP bars drawn on
 * map tokens. A difference between the two would show one number on the sheet
 * and a different one on the map.
 *
 * Where a system's sheet keeps its hit points, whether it has temporary
 * ones and the most it has are in that system's rules (rules/systemRules.ts
 * for the systems CozyVTT ships; a package's entry for an installed one),
 * which the caller passes.
 */

import type { SystemRules } from './rules/systemRules';
import { currentOrMaximum } from './rules/hitPoints';

/** The part of a system's rules hit points are read by. */
export type HitPointRules = Pick<SystemRules, 'hitPoints' | 'hitPointMaximum'>;

export interface CharacterHpInfo {
  current: number;
  max: number;
  temp: number;
}

export function extractCharacterHp(
  rules: HitPointRules,
  data: Record<string, unknown> | null | undefined
): CharacterHpInfo | null {
  if (!data) return null;

  const rule = rules.hitPoints;
  if (!rule) return null;
  return readHp(record(data[rule.field]), rules.hitPointMaximum(data), !rule.temporary);
}

/**
 * Whether two readings describe the same hit points.
 *
 * Used to decide whether a sheet save is worth broadcasting: the roster and
 * every token HP bar re-render on that event, and most saves do not touch HP.
 */
export function sameCharacterHp(
  a: CharacterHpInfo | null,
  b: CharacterHpInfo | null
): boolean {
  if (a === null || b === null) return a === b;
  return a.current === b.current && a.max === b.max && a.temp === b.temp;
}

/** Narrow an unknown value to an indexable record, or null. */
function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

/**
 * Read `{ current, temporary }` off an HP block, against the maximum the
 * system's rules give: the one written in the block for each system CozyVTT
 * ships, and for a package its number, its formula's or the stored one.
 *
 * Returns null unless the maximum is a positive number, which is what tells a
 * sheet that has HP from one that simply has the field present: an unfilled
 * sheet stores zero, and a bar drawn against a maximum of zero is meaningless.
 * `current` not written reads as full (currentOrMaximum, the rule the
 * package sheet reads it by too), and temporary hit points as none, as they
 * do when there is no block at all.
 */
function readHp(hp: Record<string, unknown> | null, max: number | null, ignoreTemporary: boolean): CharacterHpInfo | null {
  // `!(max > 0)` and not `max <= 0`: the two differ on NaN, which fails
  // every comparison. Inverting the guard to `<= 0` would let NaN through and
  // return a bar with a NaN maximum.
  if (typeof max !== 'number' || !(max > 0)) return null;
  return {
    current: currentOrMaximum(hp?.current, max),
    max,
    temp: !ignoreTemporary && typeof hp?.temporary === 'number' ? hp.temporary : 0,
  };
}
