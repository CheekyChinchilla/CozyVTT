// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * The conditions and effects each game system lists, written once.
 *
 * The entries of the registry (registry.ts) name these lists, and
 * utils/conditions.ts hands them on under the same names to the sheets and
 * the token editor. This file imports nothing that runs, so an entry can
 * take a list from it whichever file loads first.
 */

import type { HorrorD100SheetConditions } from '@/types/game-systems/horrorD100Sheet';

/**
 * The fifteen conditions of 5E, in the order the rules list them.
 *
 * This is the only place the set is written down. It used to be declared twice
 * — the character sheet offered all fifteen, the token editor a hand-picked
 * twelve — and the two drifted: a GM could not mark an NPC Deafened, Grappled
 * or Petrified, though a player character could be. Grappled in particular is
 * one of the most frequently applied conditions in play.
 *
 * Both editors import this list, so the two cannot disagree again. Anything
 * added here needs an entry in CONDITION_ABBREVIATIONS in utils/conditions.ts; a
 * test checks the two match exactly, in both directions.
 *
 * Rules reference: SRD 5.1, "Appendix PH-A: Conditions".
 */
export const FIFTH_EDITION_CONDITIONS: readonly string[] = [
  'Blinded',
  'Charmed',
  'Deafened',
  'Exhausted',
  'Frightened',
  'Grappled',
  'Incapacitated',
  'Invisible',
  'Paralyzed',
  'Petrified',
  'Poisoned',
  'Prone',
  'Restrained',
  'Stunned',
  'Unconscious',
];

/**
 * Effects a 5E table marks on a token beside its conditions: the state a
 * spell, a class feature or an action leaves a creature in, named as the
 * creature is (Blessed, from the Bless spell). None is a condition in the rules,
 * so they are a list of their own and FIFTH_EDITION_CONDITIONS stays the rules'
 * fifteen. The token editor offers them in a group under the conditions, and
 * a token carries them in its conditions as it carries a typed one. Each
 * needs an entry in CONDITION_ABBREVIATIONS, as a condition does.
 *
 * Rules reference: the spells Bane, Bless, Haste, Hunter's Mark and Slow;
 * the Barbarian's Rage; the Dodge action; concentration on a spell (all SRD
 * 5.1). The list follows the SRD 5.1: a token carrying any other effect,
 * such as one offered before 1.7.0, shows it as a typed one.
 */
export const FIFTH_EDITION_EFFECTS: readonly string[] = [
  'Baned',
  'Blessed',
  'Concentrating',
  'Dodging',
  'Hasted',
  "Hunter's Mark",
  'Raging',
  'Slowed',
];

/**
 * The four conditions a Horror d100 sheet tracks: the three that follow
 * from hit points (open d100 rules, p. 14, Hit Points and Major Wounds),
 * then the one from Sanity (p. 259, Sanity Mechanics). Major Wound,
 * Unconscious and Temporary Insanity are the rules' terms. Dying is
 * CozyVTT's label for a character at 0 hit points, who by that page dies at
 * the end of the following round; the rules name no such condition. The character sheet
 * ticks them by `key`; the token editor offers them by `label`. A token
 * carrying a condition offered before 1.7.0 and not listed here shows it as
 * a typed one.
 */
export const HORROR_D100_CONDITIONS: readonly { key: keyof HorrorD100SheetConditions; label: string }[] = [
  { key: 'majorWound', label: 'Major Wound' },
  { key: 'dying', label: 'Dying' },
  { key: 'unconscious', label: 'Unconscious' },
  { key: 'temporaryInsanity', label: 'Temporary Insanity' },
];

/** The labels of Horror d100's conditions, as the token editor lists them. */
export const HORROR_D100_CONDITION_LABELS: readonly string[] = HORROR_D100_CONDITIONS.map((condition) => condition.label);
