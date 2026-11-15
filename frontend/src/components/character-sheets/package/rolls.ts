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
