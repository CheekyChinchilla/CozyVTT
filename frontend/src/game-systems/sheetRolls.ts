/**
 * The rolls a character's sheet offers, for each game system: one answer for
 * every system, and none for a character with no system.
 *
 * Apart from registry.ts so that a page that only names a system does not
 * load the arithmetic of every sheet.
 */

import type { CharacterData } from '@/types';
import { GameSystem } from '@/types/gameSystem';
import {
  fantasyD20CharacterRolls, fifthEditionCharacterRolls, horrorD100CharacterRolls, noCharacterRolls,
  type CharacterRolls,
} from '@/utils/characterRolls';
import { isBuiltInSystem } from './registry';

// Called through: utils/characterRolls.ts asks this file, so its functions
// may not be there yet when this one loads.
const SHEET_ROLLS: Readonly<Record<GameSystem, (data: CharacterData) => CharacterRolls>> = {
  [GameSystem.FIFTH_EDITION]: (data) => fifthEditionCharacterRolls(data),
  [GameSystem.FANTASY_D20]: (data) => fantasyD20CharacterRolls(data),
  [GameSystem.HORROR_D100]: (data) => horrorD100CharacterRolls(data),
};

/** Every roll the sheet of a character of `system` offers; none for no system or a value CozyVTT does not know. */
export function sheetRolls(system: string | null | undefined, data: CharacterData): CharacterRolls {
  return isBuiltInSystem(system) ? SHEET_ROLLS[system](data) : noCharacterRolls();
}
