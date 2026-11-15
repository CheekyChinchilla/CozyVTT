/**
 * The rolls a creature's stat block offers, for each game system: one answer
 * for every system. A campaign with no system, or with a value CozyVTT does
 * not know, is given those of the system its entry names (`creatureSystem`).
 *
 * Apart from registry.ts so that a page that only names a system does not
 * load the reading of every stat block.
 */

import type { NpcStatBlock } from '@/types';
import { GameSystem } from '@/types/gameSystem';
import type { CharacterRolls } from '@/utils/characterRolls';
import { fantasyD20NpcRolls, fifthEditionNpcRolls, noNpcRolls } from '@/utils/npcRolls';
import { NO_SYSTEM, isBuiltInSystem } from './registry';

// Called through: utils/npcRolls.ts asks this file, so its functions may
// not be there yet when this one loads.
const CREATURE_ROLLS: Readonly<Record<GameSystem, (statBlock: NpcStatBlock) => CharacterRolls>> = {
  [GameSystem.FIFTH_EDITION]: (statBlock) => fifthEditionNpcRolls(statBlock),
  [GameSystem.FANTASY_D20]: (statBlock) => fantasyD20NpcRolls(statBlock),
  // d100 skills, with no modifier a d20 is added to: nothing a stat block holds gives a roll.
  [GameSystem.HORROR_D100]: () => noNpcRolls(),
};

/** Every roll the stat block of a creature offers in a campaign of `system`. */
export function creatureRolls(system: string | null | undefined, statBlock: NpcStatBlock): CharacterRolls {
  return CREATURE_ROLLS[isBuiltInSystem(system) ? system : NO_SYSTEM.creatureSystem](statBlock);
}
