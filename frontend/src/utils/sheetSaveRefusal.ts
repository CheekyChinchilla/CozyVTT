/**
 * What to tell a player whose character sheet the server refused to save.
 *
 * The server answers with one entry for each box it refused, naming the box
 * (`inventory`, `backstory`, `spellcasting.cantrips`) and the reason. Both
 * sheet editors, the full-page editor and the editor opened from a campaign,
 * say the same thing from it, so a player over a limit knows which
 * box to shorten whichever way they opened the sheet. Each box is named in
 * words, as "Spellcasting cantrips", and a number's bound as "Can be at most 10".
 */

import type { ApiValidationIssue } from '@/utils/errors';

/** Parts of a stored path a player never sees: the ability under them is named alone. */
const UNSAID_PARTS = new Set(['stats', 'attributes']);

/**
 * A field's stored path in a player's words: `stats.strength.modifier` reads
 * "Strength modifier", `hitDice.0.remaining` "Hit dice 1 remaining".
 */
export function fieldInWords(path: string): string {
  const words = path
    .split('.')
    .filter((part) => part !== '' && !UNSAID_PARTS.has(part))
    .map((part) => (/^\d+$/.test(part) ? String(Number(part) + 1) : part.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()))
    .join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The server's reason, with a bound on a number put in words. Any other reason is the server's own. */
function reasonInWords(message: string): string {
  const most = /^Too big: expected number to be <=(-?\d+)$/.exec(message);
  if (most) return `Can be at most ${most[1]}`;
  const least = /^Too small: expected number to be >=(-?\d+)$/.exec(message);
  if (least) return `Must be at least ${least[1]}`;
  return message;
}

/** Boxes named in full. A sheet with many boxes over a limit would otherwise fill the screen with the message. */
export const REFUSED_BOXES_NAMED = 5;

/**
 * The message for a refused save: "Not saved." and each box the server named
 * with its reason, the first few in full and a count of the rest. When the
 * server named none, its own message, or the fallback when it sent none.
 */
export function refusedSaveMessage(
  issues: readonly ApiValidationIssue[],
  serverMessage: string | undefined,
  fallback: string
): string {
  if (issues.length === 0) return serverMessage || fallback;
  const named = issues.slice(0, REFUSED_BOXES_NAMED).map((issue) => {
    const field = fieldInWords(issue.path);
    const reason = reasonInWords(issue.message);
    return field ? `${field}: ${reason}` : reason;
  });
  const more = issues.length - named.length;
  return `Not saved. ${named.join('; ')}${more > 0 ? ` and ${more} more.` : ''}`;
}
