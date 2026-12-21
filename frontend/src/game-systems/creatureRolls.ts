/**
 * What a creature's stat block offers to roll, and in which roll modes, as
 * it is read (statBlockReading in statBlockSystem.ts): one answer for
 * every system CozyVTT ships; a package's creature's rolls, as its
 * characters' sheets give theirs (packageCharacterRolls), from the values
 * the stat block keeps; and nothing for a package the page does not hold.
 *
 * Apart from registry.ts so that a page that only names a system does not
 * load the reading of every stat block.
 */

import type { NpcStatBlock } from '@/types';
import { GameSystem } from '@/types/gameSystem';
import type { CharacterRolls, RollOption } from '@/utils/characterRolls';
import type { RollMode } from '@/utils/rollModes';
import { fantasyD20NpcRolls, fifthEditionNpcRolls, horrorD100NpcRolls, noNpcRolls } from '@/utils/npcRolls';
import { creatureSheetDefinition } from '@/utils/rules/packageCreatures';
import { packageCharacterRolls } from '@/components/character-sheets/package/rolls';
import { NO_SYSTEM, perSystem, type BuiltInSystemEntry } from './registry';
import type { StatBlockReading } from './statBlockSystem';

// Called through: utils/npcRolls.ts asks this file, so its functions may
// not be there yet when this one loads.
const CREATURE_ROLLS: Readonly<Record<GameSystem, (statBlock: NpcStatBlock) => CharacterRolls>> = {
  [GameSystem.FIFTH_EDITION]: (statBlock) => fifthEditionNpcRolls(statBlock),
  [GameSystem.FANTASY_D20]: (statBlock) => fantasyD20NpcRolls(statBlock),
  [GameSystem.HORROR_D100]: (statBlock) => horrorD100NpcRolls(statBlock, GameSystem.HORROR_D100),
};

/**
 * The entry of the system whose rolls a stat block read so offers, which
 * the Roll picker heads the first group of rolls with (its
 * `abilitiesTitle`): the system's own, and the `creatureSystem`'s for a
 * package's creature, whose rolls are in groups of their own.
 */
export function creatureRollEntry(reading: StatBlockReading): BuiltInSystemEntry {
  return perSystem((entry) => entry)[reading.kind === 'builtIn' ? reading.system : NO_SYSTEM.creatureSystem];
}

/**
 * Every roll a stat block read so offers. A package creature's values are
 * a stranger's, and may be from before the package was last updated: one
 * out of its part's bounds reads as none, as on a sheet, and a roll that
 * needs it is left out. Every part is shown: a stat block is the GM's.
 */
export function creatureRolls(reading: StatBlockReading, statBlock: NpcStatBlock): CharacterRolls {
  if (reading.kind === 'builtIn') return CREATURE_ROLLS[reading.system](statBlock);
  if (reading.kind === 'notHeld') return noNpcRolls();
  const creature = creatureSheetDefinition(reading.entry.definition);
  return creature === null ? noNpcRolls() : packageCharacterRolls(creature, reading.entry.creatureSheet, statBlock.values, true);
}

/** A heading of the Roll list and the rolls under it. */
export interface CreatureRollSection {
  title: string;
  rolls: RollOption[];
  /** As RollGroup's: an installed package's section, which a list drawn again keeps the heading on. */
  key?: string;
}

/**
 * The sections of a creature's Roll list in the order it shows them: the
 * attacks and actions first, as they are what a GM in a fight reaches for,
 * then the saves, the skills and the rest (the system's own name for its
 * abilities, the hit dice, and a package's groups in its sheet's order).
 * A section with no rolls is left out; the rolls are those of
 * `creatureRolls`, none added or taken away.
 */
export function creatureRollSections(reading: StatBlockReading, rolls: CharacterRolls): CreatureRollSection[] {
  const sections: CreatureRollSection[] = [
    { title: 'Combat', rolls: rolls.combat },
    { title: 'Saving Throws', rolls: rolls.savingThrows },
    { title: 'Skills', rolls: rolls.skills },
    { title: creatureRollEntry(reading).abilitiesTitle, rolls: rolls.abilities },
    // Always empty for a creature, as a stat block has no pool to spend, but
    // listed so a creature's list and a character's name the same categories.
    { title: 'Hit Dice', rolls: rolls.hitDice },
    // An installed package's creature rolls, under its sections' titles.
    ...(rolls.groups ?? []),
  ];
  return sections.filter((section) => section.rolls.length > 0);
}

/**
 * The roll modes a creature's roll is offered in: those of the system its
 * stat block is read as, as that system's entry names them (none in
 * Horror d100), a package creature's where its definition allows
 * advantage, and none for a package the page does not hold. Null where
 * there are none, so none is offered.
 *
 * Every Roll... for a creature asks this, whichever screen it is opened
 * from. A mode changes only a roll that begins with one d20.
 */
export function creatureRollModes(reading: StatBlockReading): Record<RollMode, string> | null {
  if (reading.kind === 'builtIn') return creatureRollEntry(reading).rollModes;
  return reading.kind === 'package' ? reading.entry.rollModes : null;
}
