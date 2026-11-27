/**
 * The rolls a character's sheet offers, for each game system: one answer for
 * every system, an installed package's from its entry once the page holds
 * its definition, and none for a character with no system.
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
import { packageCharacterRolls } from '@/components/character-sheets/package/rolls';
import { isBuiltInSystem, systemEntry } from './registry';

// Called through: utils/characterRolls.ts asks this file, so its functions
// may not be there yet when this one loads.
const SHEET_ROLLS: Readonly<Record<GameSystem, (data: CharacterData) => CharacterRolls>> = {
  [GameSystem.FIFTH_EDITION]: (data) => fifthEditionCharacterRolls(data),
  [GameSystem.FANTASY_D20]: (data) => fantasyD20CharacterRolls(data),
  [GameSystem.HORROR_D100]: (data) => horrorD100CharacterRolls(data),
};

/**
 * Every roll the sheet of a character of `system` offers: a built-in
 * system's own, an installed package's sheet's once the page holds its
 * definition (packageCharacterRolls, which names each roll as the sheet's
 * button does), and none for no system, a package whose definition is not
 * held, or a value CozyVTT does not know. `readerIsGm`, from the campaign
 * role, lists a package's parts for the GM alone as its sheet draws them
 * for the GM; a built-in system's rolls do not depend on it.
 */
export function sheetRolls(system: string | null | undefined, data: CharacterData, readerIsGm = false): CharacterRolls {
  if (isBuiltInSystem(system)) return SHEET_ROLLS[system](data);
  const entry = systemEntry(system);
  return entry.kind === 'package' && entry.definition !== null && entry.sheet !== null
    ? packageCharacterRolls(entry.definition, entry.sheet, data, readerIsGm)
    : noCharacterRolls();
}
