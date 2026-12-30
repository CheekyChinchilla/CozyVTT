/**
 * A write the database refused because it names a game system that has no
 * row.
 *
 * A campaign, a character, a character template and a creature each name
 * their system by the id of an InstalledGameSystem row, held by a foreign
 * key. The request checks let through only a system this instance knows,
 * and the row may still be gone by the time of the write: removed in
 * between, or never laid down. That is the caller's to put right by naming
 * another system, so every route that writes a system a request names
 * answers it with 400. The SRD creature import writes a built-in system the
 * caller did not choose, and is left to answer 500.
 */

import { foreignKeyConstraint } from '../utils/errors';
import { Refused } from '../utils/refused';

export const GAME_SYSTEM_NOT_INSTALLED_MESSAGE = 'That game system is not installed on this server.';

/** The keys that hold a row's game system to an installed one, as the database names them. */
const SYSTEM_KEYS: ReadonlySet<string> = new Set([
  'Campaign_gameSystem_fkey',
  'Character_gameSystem_fkey',
  'CharacterTemplate_gameSystem_fkey',
  'CreatureTemplate_gameSystem_fkey',
]);

/** Whether `err` is the database refusing a write for one of those keys. */
export function namesUnknownGameSystem(err: unknown): boolean {
  const constraint = foreignKeyConstraint(err);
  return constraint !== undefined && SYSTEM_KEYS.has(constraint);
}

/** Refuse such a write with 400, and throw any other error on: for a write's `catch`. */
export function refuseUnknownSystem(err: unknown): never {
  throw namesUnknownGameSystem(err) ? new Refused({ status: 400, error: 'Validation Error', message: GAME_SYSTEM_NOT_INSTALLED_MESSAGE }) : err;
}
