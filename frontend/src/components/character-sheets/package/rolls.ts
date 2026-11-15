/**
 * A roll of an installed game system's sheet as the dice roller is asked
 * it: the package's dice text, with the number each placeholder stands for
 * on the sheet written in its place.
 *
 * A placeholder that stands for no whole number on the sheet leaves the
 * roll with nothing to roll, and so does a text the dice roller would
 * refuse once filled; the sheet then offers no roll there, never a broken
 * expression. The placeholders are found, and the number each stands for
 * is read, by the shared rules (utils/rules/packageSheet.ts), as the
 * server's package reader and initiative find and read them.
 */

import { MAX_ROLL_PURPOSE_LENGTH } from '@/constants/diceLimits';
import { diceExpressionProblem } from '@/utils/diceExpression';
import { dicePlaceholders, diceWithValues } from '@/utils/rules/packageSheet';

/** The dice text with each placeholder's number in its place; null when one stands for none. */
export function filledDice(source: string, valueOf: (reference: string) => number | null): string | null {
  const numbers = new Map<string, number>();
  for (const reference of dicePlaceholders(source)) {
    const value = valueOf(reference);
    if (value === null) return null;
    numbers.set(reference, value);
  }
  return diceWithValues(source, (reference) => numbers.get(reference) ?? 0);
}

/** What a roll button rolls: the dice text filled, when the dice roller takes it; null otherwise. */
export function rollExpression(source: string, valueOf: (reference: string) => number | null): string | null {
  const filled = filledDice(source, valueOf);
  return filled !== null && diceExpressionProblem(filled) === null ? filled : null;
}

/**
 * A roll's name as the server takes it: the name itself up to the longest
 * purpose a roll carries, and cut there otherwise, at a whole character,
 * with "…" in what is cut. A name the package and the sheet make up, such
 * as a row's roll and the row, can be longer than the server stores.
 */
export function rollPurpose(name: string): string {
  if (name.length <= MAX_ROLL_PURPOSE_LENGTH) return name;
  let kept = '';
  for (const character of name) {
    if (kept.length + character.length > MAX_ROLL_PURPOSE_LENGTH - 1) break;
    kept += character;
  }
  return `${kept}…`;
}
