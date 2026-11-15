/** The registry's entry for 5E (registry.ts). */

import { GameSystem } from '@/types/gameSystem';
import { FIFTH_EDITION_NOTICE } from '@/constants/gameContentNotices';
import { FIFTH_EDITION_CONDITIONS, FIFTH_EDITION_EFFECTS } from './conditionLists';
import { STANDARD_ROLL_MODE_LABELS, THEME_TINTS, type BuiltInSystemEntry } from './entry';

export const fifthEdition: BuiltInSystemEntry = {
  kind: 'builtIn',
  id: GameSystem.FIFTH_EDITION,
  label: '5E (SRD 5.1)',
  shortLabel: '5E',
  description: 'Heroic fantasy with classes, levels and a d20. Compatible with fifth edition.',
  tint: THEME_TINTS.danger,
  notice: FIFTH_EDITION_NOTICE,
  starterPresets: [
    {
      value: 'blank',
      label: 'Blank Character Sheet',
      description: 'Start with an empty Level 1 character',
    },
    {
      value: 'fighter',
      label: 'Level 1 Fighter (Example)',
      description: 'A pre-built Fighter with standard array stats',
    },
  ],
  rollModes: STANDARD_ROLL_MODE_LABELS,
  abilitiesTitle: 'Abilities',
  conditions: FIFTH_EDITION_CONDITIONS,
  effects: FIFTH_EDITION_EFFECTS,
  coneRule: 'width-equals-distance',
  diagonalRule: 'flat',
  creatureModel: 'derived',
  creatureScoreNames: {},
  creatureRollsModelled: true,
  sheetForNewCharacter: (sheet) => sheet,
};
