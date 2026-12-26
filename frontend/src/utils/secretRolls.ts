/**
 * Who may see a dice roll in the roll list.
 *
 * **This is not the security boundary.** The server is, in two places that
 * already agree: the socket handler sends a secret roll only to the person who
 * made it and to the campaign's GMs, and `GET /campaigns/:id/dice-rolls`
 * filters history with `isGM ? {} : { OR: [{ secret: false }, { secret: true,
 * userId }] }`. Nothing else is ever sent over the wire.
 *
 * This is the second line of defence, and the reason it exists is that a
 * display bug would be indistinguishable from a leak: if someone else's secret
 * roll ever did arrive — a future refactor, a mis-scoped broadcast — the panel
 * must not put it on screen. Cheap to check, and it fails closed.
 */

import type { DiceRollEvent } from '@/types';

/** The parts of a roll this decision depends on. */
export interface RollVisibility {
  /** Null once the roller's account is deleted: then a secret roll is the GM's alone. */
  userId: string | null;
  secret?: boolean;
}

/**
 * Whether the panel may display a roll at all.
 *
 * A public roll: everyone. A secret roll: the person who rolled it, and the GM,
 * who receives them deliberately for audit and dispute resolution.
 */
export function mayDisplayRoll(
  roll: RollVisibility,
  viewerId: string | undefined,
  isGM: boolean
): boolean {
  if (!roll.secret) return true;
  if (isGM) return true;
  return !!viewerId && roll.userId === viewerId;
}

/**
 * Apply the viewer's own "show secret rolls" preference on top.
 *
 * Purely a view filter over rolls this viewer is already entitled to — someone
 * who turns it off is tidying their own panel, not changing what anyone else
 * can see. Kept separate from `mayDisplayRoll` so the two cannot be confused:
 * one is a permission, the other is a preference.
 */
export function visibleRolls<T extends RollVisibility>(
  rolls: readonly T[],
  viewerId: string | undefined,
  isGM: boolean,
  showSecret: boolean
): T[] {
  return rolls.filter(
    (roll) => mayDisplayRoll(roll, viewerId, isGM) && (showSecret || !roll.secret)
  );
}

/** What a roll made from a token says of it (fromToken). */
export type RolledFrom = Pick<DiceRollEvent, 'tokenId' | 'mapId' | 'secret'>;

/**
 * The token a roll is made from, sent with it: the server lets only the
 * players who are sent that token hear the GM's roll, whatever else is asked
 * for here. It cannot decide without the map, so where that is not known the
 * roll is a secret one.
 */
export function fromToken(tokenId: string, mapId: string | null | undefined): RolledFrom {
  return mapId ? { tokenId, mapId } : { secret: true };
}

/**
 * Whether a roll from a sheet or a roll picker goes to the GM alone: where
 * the place it is made says so (a map being prepared, a token on a map the
 * table is not on), and always where the roll says so itself. A roll of a
 * part of a game system package's sheet for the GM alone does, since its
 * name carries that part's numbers and the dice log goes to the whole
 * table. The server sends a secret roll to its roller and the GM only.
 */
export function secretRoll(placeSecret: boolean, rollSecret: boolean | undefined): { secret?: true } {
  return placeSecret || rollSecret === true ? { secret: true } : {};
}
