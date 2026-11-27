// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * Condition abbreviations for token badges.
 *
 * The map used to draw the first letter of each condition in a small dot, which
 * cannot distinguish the ones that matter most in play: Paralyzed, Poisoned,
 * Petrified and Prone all render "P", and Incapacitated and Invisible both
 * render "I". A player looking at a token could tell that *something* was wrong
 * with it and nothing more.
 *
 * Two letters is enough to separate every condition in the game from every
 * other, which is why the pairs below are chosen rather than simply taking the
 * first two characters — "In" would collide for Incapacitated and Invisible, and
 * "Pa"/"Pe"/"Po"/"Pr" are easy to misread at a glance. The badge is still only a
 * reminder: hovering a token names its conditions in full.
 */

import type { SystemId } from '@/types';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import { systemEntry, type SystemEntry } from '@/game-systems/registry';

// The lists themselves are in game-systems/conditionLists.ts, which the
// registry's entries read; every sheet and editor takes them from here.
export { FIFTH_EDITION_CONDITIONS, FIFTH_EDITION_EFFECTS, HORROR_D100_CONDITIONS } from '@/game-systems/conditionLists';

/**
 * The conditions the token editor lists for a campaign's game system, as its
 * entry in the registry gives them: 5E's and Horror d100's lists, an
 * installed package's names once the page holds its definition, and none
 * for any other system or none. In every system the GM can also type a
 * condition of their own.
 */
export function conditionsOffered(gameSystem: SystemId | null | undefined): readonly string[] {
  return systemEntry(gameSystem).conditions;
}

/**
 * The effects the token editor lists, under the conditions, for a campaign's
 * game system: 5E's, and none in any other.
 */
export function effectsOffered(gameSystem: SystemId | null | undefined): readonly string[] {
  return systemEntry(gameSystem).effects;
}

/**
 * Two-letter codes, one per listed condition and effect (5E and Horror
 * d100, which share Unconscious). Every value here is unique; a test
 * enforces that, since a collision would quietly bring back the original bug.
 *
 * A Map, so a name finds only an entry of its own: a condition typed as
 * "constructor" found Object itself in a plain object's lookup, and the badge
 * drew a function's text.
 */
export const CONDITION_ABBREVIATIONS: ReadonlyMap<string, string> = new Map(Object.entries({
  blinded: 'BL',
  charmed: 'CH',
  deafened: 'DF',
  exhausted: 'EX',
  frightened: 'FR',
  grappled: 'GR',
  incapacitated: 'IN',
  invisible: 'IV',
  paralyzed: 'PA',
  petrified: 'PE',
  poisoned: 'PO',
  prone: 'PR',
  restrained: 'RE',
  stunned: 'ST',
  unconscious: 'UN',
  'major wound': 'MW',
  dying: 'DY',
  'temporary insanity': 'TI',
  baned: 'BA',
  blessed: 'BS',
  concentrating: 'CO',
  dodging: 'DO',
  hasted: 'HA',
  "hunter's mark": 'HM',
  raging: 'RG',
  slowed: 'SL',
}));

/**
 * The name a condition or an effect is known by, however it was typed or
 * stored: trimmed, in lower case, with a curly or a modifier-letter
 * apostrophe (’ ‘ ʼ, as iOS and iPadOS type one) made straight. The badge
 * table is keyed by it, and the token editor matches a typed or stored name
 * to its listed spelling with it, so "Hunter’s Mark" and "hunter's mark" are
 * the listed Hunter's Mark.
 */
export function conditionKey(name: string): string {
  return name.trim().toLowerCase().replace(/[\u2018\u2019\u02BC]/g, "'");
}

/** Each held package definition's badge codes, by condition key, worked out once. */
const packageCodes = new WeakMap<SystemPackage, ReadonlyMap<string, string>>();

/**
 * The codes of a package's conditions, keyed by conditionKey: the
 * abbreviation the package gives each, trimmed. Where two names share a key,
 * the first listed keeps it.
 */
function codesOfPackage(definition: SystemPackage): ReadonlyMap<string, string> {
  const held = packageCodes.get(definition);
  if (held) return held;
  const codes = new Map<string, string>();
  for (const { name, abbreviation } of definition.table?.conditions ?? []) {
    if (typeof name !== 'string' || typeof abbreviation !== 'string') continue;
    const key = conditionKey(name);
    const code = abbreviation.trim();
    if (code !== '' && !codes.has(key)) codes.set(key, code);
  }
  packageCodes.set(definition, codes);
  return codes;
}

/**
 * The codes a campaign's badges are drawn from: an installed package's own
 * once the page holds its definition, and the table above for every other
 * system and none, as for a package whose definition is not held. A
 * function such as Array.map passes may hand anything in the entry's place,
 * which is answered as no system.
 */
function badgeCodes(system: SystemEntry | undefined): ReadonlyMap<string, string> {
  if (typeof system !== 'object' || system === null) return CONDITION_ABBREVIATIONS;
  return system.kind === 'package' && system.definition !== null ? codesOfPackage(system.definition) : CONDITION_ABBREVIATIONS;
}

/**
 * The badge text for a condition, in a campaign of the system whose entry is
 * given (the built-in systems' codes where none is).
 *
 * Falls back to the first two letters for anything without a code: homebrew
 * conditions, and a condition an installed package does not list, whatever
 * another system calls it, so an unrecognised name still shows something
 * meaningful and is never dropped. A package's code is up to four
 * characters, drawn as text.
 */
export function conditionAbbreviation(condition: string): string;
export function conditionAbbreviation(condition: string, system: SystemEntry): string;
export function conditionAbbreviation(condition: string, system?: SystemEntry): string {
  if (!condition) return '?';
  const known = badgeCodes(system).get(conditionKey(condition));
  if (known) return known;
  return condition.trim().slice(0, 2).toUpperCase();
}

/**
 * How many badges to draw before collapsing the rest into a "+N" pill.
 *
 * A badge wide enough to read is wider than a fifteenth of a grid square, so a
 * row of them does overhang the token — four plus an overflow marker spans
 * roughly two squares. The cap is there to bound that overhang rather than
 * eliminate it: without one, a creature carrying eight conditions would trail a
 * banner across half the battlefield and hide whatever stands beside it.
 * Legibility is the point of the badges, so the trade is made in its favour and
 * the full list lives in the hover panel.
 */
export const MAX_CONDITION_BADGES = 4;
