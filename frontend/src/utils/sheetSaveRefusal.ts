/**
 * What to tell a player whose character sheet the server refused to save.
 *
 * The server answers with one entry for each box it refused, naming the box
 * (`inventory`, `backstory`, `spellcasting.cantrips`) and the reason. Both
 * sheet editors, the full-page editor and the editor opened from a campaign,
 * say the same thing from it, so a player over a limit knows which
 * box to shorten whichever way they opened the sheet. Each is a sentence that
 * names the box in words: "Spellcasting cantrips can hold at most 500 entries".
 */

import { apiErrorMessage, apiErrorStatus, apiValidationIssues, noAnswerInTime, type ApiValidationIssue } from '@/utils/errors';
import { fieldSentence } from '@/utils/rules/fieldInWords';
import { SHEET_ISSUES_LISTED_MAX } from '@/constants/sheetLimits';

/** Boxes named in full. A sheet with many boxes over a limit would otherwise fill the screen with the message. */
export const REFUSED_BOXES_NAMED = 5;

/**
 * The message for a refused save: "Not saved." and each box the server named
 * with its reason, the first few in full and a count of the rest: "at least"
 * so many where the server sent as many as it ever lists, since it may have
 * left some out. When the
 * server named none, its own message, or the fallback when it sent none.
 */
export function refusedSaveMessage(
  issues: readonly ApiValidationIssue[],
  serverMessage: string | undefined,
  fallback: string
): string {
  if (issues.length === 0) return serverMessage || fallback;
  const named = issues.slice(0, REFUSED_BOXES_NAMED).map((issue) => fieldSentence(issue.path, issue.message));
  const more = issues.length - named.length;
  const atLeast = issues.length >= SHEET_ISSUES_LISTED_MAX ? 'at least ' : '';
  return `Not saved. ${named.join('; ')}${more > 0 ? ` and ${atLeast}${more} more.` : ''}`;
}

/** Said after the server's reason when the character is no longer this person's to edit, where another Save cannot help. */
export const EDIT_TAKEN_AWAY = 'Your role or permissions have changed since you opened this sheet, so it cannot be saved. Copy anything you want to keep before you close it.';

/** Whether a save was refused for who sent it: made a spectator, or no longer the GM, with the editor open. A refused picture is another matter. */
const isEditTakenAway = (error: unknown): boolean =>
  apiErrorStatus(error) === 403 && /\bedit\b/.test(apiErrorMessage(error) ?? '');

/** The one message for a sheet that was not saved, said by the window or page the sheet is in. */
export function sheetNotSaved(error: unknown, fallback: string): string {
  const reason = refusedSaveMessage(apiValidationIssues(error) ?? [], apiErrorMessage(error) ?? noAnswerInTime(error), fallback);
  return isEditTakenAway(error) ? `${reason.replace(/\.$/, '')}. ${EDIT_TAKEN_AWAY}` : reason;
}
