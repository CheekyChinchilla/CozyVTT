/**
 * How much the tokens of one map may hold together.
 *
 * They are one JSON column, which every write of a token, every drag and every
 * fetch of the map reads whole. So many tokens as a map may have, each with the
 * longest stat block one may have, would come to more than a hundred megabytes
 * each time.
 *
 * Asked where a token is added, changed or moved to another map
 * (routes/maps.ts), of an imported map (services/campaignImportContent.ts) and
 * where a new version of a package, or its removal, writes values into the
 * notes of the creatures on a map (services/statBlockWalk.ts). The live table's
 * own events are not asked it: a drop, a turn in the initiative order and a
 * token hidden or shown each put one number, true or false in the place of
 * another, which counts the same (bytesOnceStored). Nor is a character's new
 * picture put on its tokens, for the reason in services/characterPictures.ts.
 */

import { bytesOnceStored } from './bytesHeld';

/**
 * The most they may come to in the server's memory. A thousand tokens with
 * nothing written on them come to 1.4 million, and each character of a note or
 * a stat block to two: 500 creatures with stat blocks of 2,500 characters fit.
 */
export const MAX_TOKENS_BYTES = 4_000_000;

/**
 * How much more than that, or than a map that held more already did, a change
 * of a package may write into the notes of a map's creatures. What it leaves
 * out is lost, and nobody at the table asked for the change: a line or two for
 * each of a thousand creatures comes to a few hundred thousand.
 */
export const WRITTEN_PAST_TOKENS_LIMIT = 1_000_000;

/** What a change that takes them past it answers. */
export const TOKENS_TOO_LARGE_MESSAGE =
  'This is more than the tokens of one map can hold together. Shorten the notes or stat blocks of some, remove some, or put them on another map.';

/** Whether a change that makes `next` of a map's `stored` tokens is refused: one that takes them past the limit, or further past it. */
export function growsTokensPastLimit(stored: unknown, next: unknown): boolean {
  const bytes = bytesOnceStored(next);
  return bytes > MAX_TOKENS_BYTES && bytes > bytesOnceStored(stored);
}

/** The most of `many` things whose tokens, as `tokensWith` makes them of the first so many, come to no more than `limit`. */
export function mostThatFit(many: number, tokensWith: (first: number) => readonly unknown[], limit: number = MAX_TOKENS_BYTES): number {
  if (bytesOnceStored(tokensWith(many)) <= limit) return many;
  let fit = 0;
  let past = many;
  while (past - fit > 1) {
    const middle = Math.floor((fit + past) / 2);
    if (bytesOnceStored(tokensWith(middle)) <= limit) fit = middle;
    else past = middle;
  }
  return fit;
}

/** How many of these tokens, the first in the list, a map can hold. */
export const tokensThatFit = (tokens: readonly unknown[]): number => mostThatFit(tokens.length, (first) => tokens.slice(0, first));
