/**
 * A roll of an installed game system's sheet as the dice roller is asked
 * it: the package's dice text, with the number each placeholder stands for
 * on the sheet written in its place.
 *
 * A placeholder that stands for no whole number on the sheet leaves the
 * roll with nothing to roll, and so does a text the dice roller would
 * refuse once filled; the sheet then offers no roll there, never a broken
 * expression. The number a placeholder stands for is the shared rules'
 * reading of the sheet (PackageSheetValues.placeholder), as the server's.
 */

import { diceExpressionProblem } from '@/utils/diceExpression';

/**
 * A placeholder in a dice text: braces around what it names, with nothing
 * inside them that is a brace. The server's package reader finds them by
 * the same pattern (backend/src/validators/systemPackage/parts.ts), and a
 * test holds the two together.
 */
const PLACEHOLDER = /\{([^{}]*)\}/g;

/** The dice text with each placeholder's number in its place; null when one stands for none. */
export function filledDice(source: string, valueOf: (reference: string) => number | null): string | null {
  let missing = false;
  const filled = source.replace(PLACEHOLDER, (_whole, reference: string) => {
    const value = valueOf(reference);
    if (value === null) missing = true;
    return String(value ?? 0);
  });
  return missing ? null : filled;
}

/** What a roll button rolls: the dice text filled, when the dice roller takes it; null otherwise. */
export function rollExpression(source: string, valueOf: (reference: string) => number | null): string | null {
  const filled = filledDice(source, valueOf);
  return filled !== null && diceExpressionProblem(filled) === null ? filled : null;
}
