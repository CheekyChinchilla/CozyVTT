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

import { apiErrorMessage, apiErrorStatus, apiValidationIssues, type ApiValidationIssue } from '@/utils/errors';
import { findSkill } from '@/utils/rules/fifthEdition';

/** Parts of a stored path a player never sees: the ability or skill under them is named alone. */
const UNSAID_PARTS = new Set(['stats', 'attributes', 'skills']);

/** Words a sheet shows as capitals. */
const ACRONYMS = new Set(['ac', 'dc', 'hp', 'xp']);

/** One part of a stored path in words; a skill by the label the sheet shows for it. */
function partInWords(part: string, parent: string | undefined): string {
  if (/^\d+$/.test(part)) return String(Number(part) + 1);
  const skill = parent === 'skills' ? findSkill(part) : null;
  if (skill) return skill.label;
  return part
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(' ')
    .map((word) => (ACRONYMS.has(word) ? word.toUpperCase() : word))
    .join(' ');
}

/**
 * A field's stored path in a player's words: `stats.strength.modifier` reads
 * "Strength modifier", `hitDice.0.remaining` "Hit dice 1 remaining",
 * `spellcasting.spellAttackBonus.bonus` "Spellcasting spell attack bonus".
 */
export function fieldInWords(path: string): string {
  const parts = path.split('.').filter((part) => part !== '');
  const words = parts
    .map((part, i) => (UNSAID_PARTS.has(part) ? '' : partInWords(part, parts[i - 1])))
    .join(' ')
    .split(' ')
    .filter((word, i, all) => word !== '' && word.toLowerCase() !== all[i - 1]?.toLowerCase())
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

/** Said after the server's reason when the character is no longer this person's to edit, where another Save cannot help. */
export const EDIT_TAKEN_AWAY = 'Your role or permissions have changed since you opened this sheet, so it cannot be saved. Copy anything you want to keep before you close it.';

/** Whether a save was refused for who sent it: made a spectator, or no longer the GM, with the editor open. A refused picture is another matter. */
const isEditTakenAway = (error: unknown): boolean =>
  apiErrorStatus(error) === 403 && /\bedit\b/.test(apiErrorMessage(error) ?? '');

/** The one message for a sheet that was not saved, said by the window or page the sheet is in. */
export function sheetNotSaved(error: unknown, fallback: string): string {
  const reason = refusedSaveMessage(apiValidationIssues(error) ?? [], apiErrorMessage(error), fallback);
  return isEditTakenAway(error) ? `${reason.replace(/\.$/, '')}. ${EDIT_TAKEN_AWAY}` : reason;
}
