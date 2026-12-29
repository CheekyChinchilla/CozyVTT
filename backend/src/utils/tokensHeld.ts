/**
 * How much the tokens of one map may hold together.
 *
 * They are one JSON column, which every write of a token, every drag and every
 * fetch of the map reads whole. So many tokens as a map may have, each with the
 * longest stat block one may have, would come to more than a hundred megabytes
 * each time.
 *
 * Asked where a token is added, changed or moved to another map
 * (routes/maps.ts) and of an imported map (services/campaignImportContent.ts).
 * The live table's own events are not asked it: a drop, a turn in the
 * initiative order and a token hidden or shown each put one number, true or
 * false in the place of another, which counts the same (bytesOnceStored).
 */

import { bytesOnceStored } from './bytesHeld';

/**
 * The most they may come to in the server's memory. A thousand tokens with
 * nothing written on them come to 1.4 million, and each character of a note or
 * a stat block to two: 500 creatures with stat blocks of 2,500 characters fit.
 */
export const MAX_TOKENS_BYTES = 4_000_000;

/** What a change that takes them past it answers. */
export const TOKENS_TOO_LARGE_MESSAGE =
  'This is more than the tokens of one map can hold together. Shorten the notes or stat blocks of some, remove some, or put them on another map.';

/** Whether a change that makes `next` of a map's `stored` tokens is refused: one that takes them past the limit, or further past it. */
export function growsTokensPastLimit(stored: unknown, next: unknown): boolean {
  const bytes = bytesOnceStored(next);
  return bytes > MAX_TOKENS_BYTES && bytes > bytesOnceStored(stored);
}

/** How many of these tokens, the first in the list, a map can hold. */
export function tokensThatFit(tokens: readonly unknown[]): number {
  if (bytesOnceStored(tokens) <= MAX_TOKENS_BYTES) return tokens.length;
  let fit = 0;
  let past = tokens.length;
  while (past - fit > 1) {
    const middle = Math.floor((fit + past) / 2);
    if (bytesOnceStored(tokens.slice(0, middle)) <= MAX_TOKENS_BYTES) fit = middle;
    else past = middle;
  }
  return fit;
}
