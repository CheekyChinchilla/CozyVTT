/**
 * What a creature's stat block offers to roll, for each game system: one
 * answer for every system. A campaign with no system, or with a value
 * CozyVTT does not know, is given the rolls of the system its entry names
 * (`creatureSystem`), and so is a campaign of an installed package, until
 * a package's creatures have rules of their own.
 *
 * Apart from registry.ts so that a page that only names a system does not
 * load the reading of every stat block.
 */

import type { NpcStatBlock } from '@/types';
import { GameSystem } from '@/types/gameSystem';
import type { CharacterRolls } from '@/utils/characterRolls';
import type { RollMode } from '@/utils/rollModes';
import { fantasyD20NpcRolls, fifthEditionNpcRolls, horrorD100NpcRolls } from '@/utils/npcRolls';
import { NO_SYSTEM, isBuiltInSystem, perSystem, systemEntry, type BuiltInSystemEntry } from './registry';

// Called through: utils/npcRolls.ts asks this file, so its functions may
// not be there yet when this one loads.
const CREATURE_ROLLS: Readonly<Record<GameSystem, (statBlock: NpcStatBlock) => CharacterRolls>> = {
  [GameSystem.FIFTH_EDITION]: (statBlock) => fifthEditionNpcRolls(statBlock),
  [GameSystem.FANTASY_D20]: (statBlock) => fantasyD20NpcRolls(statBlock),
  [GameSystem.HORROR_D100]: (statBlock) => horrorD100NpcRolls(statBlock, systemEntry(GameSystem.HORROR_D100).creatureScoreNames),
};

/**
 * The entry of the system whose rolls a creature's stat block offers in a
 * campaign of `system`: that system's where CozyVTT ships it, and the
 * `creatureSystem`'s otherwise. The Roll picker heads the first group of
 * rolls with its `abilitiesTitle`.
 */
export function creatureRollEntry(system: string | null | undefined): BuiltInSystemEntry {
  return perSystem((entry) => entry)[isBuiltInSystem(system) ? system : NO_SYSTEM.creatureSystem];
}

/** Every roll the stat block of a creature offers in a campaign of `system`. */
export function creatureRolls(system: string | null | undefined, statBlock: NpcStatBlock): CharacterRolls {
  return CREATURE_ROLLS[creatureRollEntry(system).id](statBlock);
}

/**
 * The roll modes a creature's roll is offered in, in a campaign of
 * `system`: those of the system its stat block belongs to, as that
 * system's entry names them. A built-in system's are its own (none in
 * Horror d100); an installed package's are its entry's, which are there
 * where its definition allows advantage, once the page holds it. A
 * campaign with no system, or with a value CozyVTT does not know, has
 * those of `creatureSystem`, the system its stat blocks are shaped for.
 * Null where there are none, so none is offered.
 *
 * Every Roll... for a creature asks this, whichever screen it is opened
 * from. A mode changes only a roll that begins with one d20.
 */
export function creatureRollModes(system: string | null | undefined): Record<RollMode, string> | null {
  const entry = systemEntry(system);
  return entry.kind === 'none' ? systemEntry(entry.creatureSystem).rollModes : entry.rollModes;
}
