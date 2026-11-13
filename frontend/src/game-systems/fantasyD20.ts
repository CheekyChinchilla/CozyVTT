// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/** The registry's entry for Fantasy d20 (registry.ts). */

import { GameSystem } from '@/types/gameSystem';
import { FANTASY_D20_NOTICE } from '@/constants/gameContentNotices';
import type { BuiltInSystemEntry } from './entry';

export const fantasyD20: BuiltInSystemEntry = {
  id: GameSystem.FANTASY_D20,
  label: 'Fantasy d20 (ORC)',
  shortLabel: 'ORC d20',
  description: 'Tactical fantasy with three actions a turn, proficiency ranks and four degrees of success.',
  tint: { bg: 'bg-info/10', text: 'text-info-ink', border: 'border-info/30' },
  notice: FANTASY_D20_NOTICE,
  starterPresets: [
    {
      value: 'blank',
      label: 'Blank Character Sheet',
      description: 'Start with an empty Level 1 character',
    },
    {
      value: 'fighter',
      label: 'Level 1 Fighter (Example)',
      description: 'A pre-built Dwarf Fighter',
    },
  ],
  rollModes: { normal: 'Normal', advantage: 'Fortune', disadvantage: 'Misfortune' },
  abilitiesTitle: 'Abilities',
  // The GM types a token's conditions: none are listed.
  conditions: [],
  effects: [],
  coneRule: 'quarter-circle',
  diagonalRule: 'alternating',
  creatureModel: 'fantasyD20',
  creatureScoreNames: {},
  creatureRollsModelled: true,
  sheetForNewCharacter: (sheet) => sheet,
};
