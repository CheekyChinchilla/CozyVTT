/**
 * A character save refused because the character changed after it was loaded.
 *
 * The editors send the `updatedAt` their sheet was opened with, and the server
 * answers 409 when the character has changed since: the GM took hit points at
 * the table, say. Saving anyway would put the old values back, so the save is
 * refused, and the editor carries the user's changes onto the newest version
 * for them to confirm (components/character/StaleSaveDialog). A template save
 * is refused the same way when someone else saved the template meanwhile.
 *
 * A 409 with the code GAME_SYSTEM_CHANGED is another answer: an administrator
 * replaced the installed game system while a character or template was being
 * made on it, and nothing was saved. It is no stale save, and nothing is
 * carried over: the page shows the server's message and fetches the systems
 * again (`refetchGameSystemsAfterRefusal` in hooks/queries).
 *
 * A save of a sheet answered GAME_SYSTEM_CHANGED was drawn on a package
 * removed or updated since the editor opened it. The editors take it as
 * they take a stale save (`isOutdatedSave`): the newest version is fetched,
 * and the changes are carried onto it when it is still on the same game
 * system, or the editor says the system changed and saves nothing.
 */

import { apiErrorCode, apiErrorStatus } from './errors';

/** The code of the server's answer when a game system was updated under a save. */
export const GAME_SYSTEM_CHANGED = 'GAME_SYSTEM_CHANGED';

/** Whether the server refused a create, copy or template because its game system was updated meanwhile. */
export function isGameSystemChanged(err: unknown): boolean {
  return apiErrorStatus(err) === 409 && apiErrorCode(err) === GAME_SYSTEM_CHANGED;
}

export function isStaleCharacterSave(err: unknown): boolean {
  return apiErrorStatus(err) === 409 && !isGameSystemChanged(err);
}

/** Whether a save of a sheet was refused for being made from an older version of the sheet, or of its game system. */
export function isOutdatedSave(err: unknown): boolean {
  return isStaleCharacterSave(err) || isGameSystemChanged(err);
}
