/**
 * rules/systemRules.ts
 * What the server and the page must both know about each game system: where
 * its sheet keeps the character's name and hit points, the most hit points
 * a sheet says its character has, which of its fields are the GM's alone,
 * whether it has temporary hit points and hit dice, the scale of its stat
 * blocks, and how it settles initiative.
 *
 * ---------------------------------------------------------------------------
 * DUPLICATED FILE — these two copies must stay byte-for-byte identical:
 *   frontend/src/utils/rules/systemRules.ts
 *   backend/src/utils/rules/systemRules.ts
 * ---------------------------------------------------------------------------
 * Same arrangement as rules/fifthEdition.ts beside it: a parity test in the
 * backend suite compares the two files and fails on any difference. Edit one,
 * copy it to the other.
 *
 * One set of answers for each system, and one for a character or campaign
 * with no system. A value that is not a system CozyVTT knows, whatever it
 * is, gets the answers of no system, so asking never throws.
 */

import {
  fantasyD20CharacterInitiative,
  fifthEditionCharacterInitiative,
  horrorD100CharacterInitiative,
  scoredStatBlockInitiative,
  statBlockDexInitiative,
} from './initiative';
import type { InitiativeResolution } from './initiative';

/** The game systems CozyVTT ships, as stored and sent, in the order they are listed. */
export const BUILT_IN_SYSTEM_IDS = ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100'] as const;

export type BuiltInSystemId = (typeof BUILT_IN_SYSTEM_IDS)[number];

/** Where a sheet keeps hit points and how a change is applied. */
export interface HitPointRule {
  /**
   * Top-level sheet key holding `{ maximum, current, temporary? }`. Where a
   * sheet's maximum is not written there, `hitPointMaximum` gives it.
   */
  readonly field: string;
  /** Whether the system has temporary hit points. */
  readonly temporary: boolean;
  /** Whether current hit points stop at 0. */
  readonly stopsAtZero: boolean;
}

/**
 * The scale a system's numbers are on: its stat blocks' scores and skills
 * are bounded on it, and its creatures' initiative is on it. A creature read
 * by a system on another scale than its campaign's rolls a plain d20 there
 * (creatureInitiativeIn in the server's game-systems/registry.ts).
 */
export type StatBlockScale = 'standard' | 'percentile';

export interface SystemRules {
  /** Sheet key holding the character's own name; null when the sheet has none. */
  readonly nameField: string | null;
  /** Top-level sheet keys only the campaign's GM reads and writes. */
  readonly gmOnlyFields: readonly string[];
  /** Where hit points are kept; null when the sheet tracks none. */
  readonly hitPoints: HitPointRule | null;
  /**
   * The most hit points the sheet says its character has; null when it says
   * none. In each system CozyVTT ships it is the `maximum` written in the
   * hit point block; a system may work it out from the rest of the sheet.
   */
  hitPointMaximum(data: unknown): number | null;
  /** Whether the sheet tracks hit dice a player spends. */
  readonly hitDice: boolean;
  readonly statBlockScale: StatBlockScale;
  /** How initiative is settled for a character, from its sheet; null when nothing applies. */
  characterInitiative(data: unknown): InitiativeResolution | null;
  /** How initiative is settled for a creature, from its stat block; null when nothing applies. */
  statBlockInitiative(statBlock: unknown): InitiativeResolution | null;
}

/** The answers for a character or campaign with no game system. */
export const NO_SYSTEM_RULES: SystemRules = {
  nameField: null,
  gmOnlyFields: [],
  hitPoints: null,
  hitPointMaximum: () => null,
  hitDice: false,
  statBlockScale: 'standard',
  characterInitiative: () => null,
  statBlockInitiative: () => null,
};

/** What a value holds under a key of its own; undefined for what is no object or has no such key. */
function own(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || !Object.prototype.hasOwnProperty.call(value, key)) return undefined;
  return (value as Record<string, unknown>)[key];
}

/**
 * Hit points kept in a block under `field` with the maximum written in it:
 * the rule, and the maximum read from the block.
 */
function hitPointsIn(field: string, temporary: boolean, stopsAtZero: boolean): Pick<SystemRules, 'hitPoints' | 'hitPointMaximum'> {
  return {
    hitPoints: { field, temporary, stopsAtZero },
    hitPointMaximum: (data) => {
      const maximum = own(own(data, field), 'maximum');
      return typeof maximum === 'number' && Number.isFinite(maximum) ? maximum : null;
    },
  };
}

// rules/initiative.ts asks this file which system's rule applies, and this
// file asks it for each rule, so each calls the other's functions only from
// inside its own: neither may use the other while it loads.
const BUILT_IN_RULES: Readonly<Record<BuiltInSystemId, SystemRules>> = {
  FIFTH_EDITION: {
    nameField: 'characterName',
    gmOnlyFields: [],
    ...hitPointsIn('hp', true, true),
    hitDice: true,
    statBlockScale: 'standard',
    characterInitiative: (data) => fifthEditionCharacterInitiative(data),
    statBlockInitiative: (statBlock) => scoredStatBlockInitiative('FIFTH_EDITION', statBlock),
  },
  FANTASY_D20: {
    nameField: 'characterName',
    gmOnlyFields: [],
    ...hitPointsIn('hp', true, true),
    hitDice: false,
    statBlockScale: 'standard',
    characterInitiative: (data) => fantasyD20CharacterInitiative(data),
    // A creature rolls a plain d20: its stat block holds nothing to work initiative out from.
    statBlockInitiative: () => null,
  },
  HORROR_D100: {
    nameField: 'characterName',
    gmOnlyFields: ['notes'],
    // A character can lose more hit points than they have, and the sheet
    // keeps no temporary ones.
    ...hitPointsIn('hitPoints', false, false),
    hitDice: false,
    statBlockScale: 'percentile',
    characterInitiative: (data) => horrorD100CharacterInitiative(data),
    // A creature is placed at its DEX, as a character is.
    statBlockInitiative: (statBlock) => statBlockDexInitiative('HORROR_D100', statBlock),
  },
};

/** Whether `value` is one of the game systems CozyVTT ships. */
export function isBuiltInSystemId(value: unknown): value is BuiltInSystemId {
  return (BUILT_IN_SYSTEM_IDS as readonly unknown[]).includes(value);
}

/** The rules of a system; those of no system for null, undefined or an unknown value. */
export function systemRules(system: string | null | undefined): SystemRules {
  return isBuiltInSystemId(system) ? BUILT_IN_RULES[system] : NO_SYSTEM_RULES;
}
