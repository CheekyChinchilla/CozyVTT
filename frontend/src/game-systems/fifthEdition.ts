/** The registry's entry for 5E (registry.ts). */

import { GameSystem } from '@/types/gameSystem';
import { FIFTH_EDITION_NOTICE } from '@/constants/gameContentNotices';
import { FIFTH_EDITION_CONDITIONS, FIFTH_EDITION_EFFECTS } from '@/utils/conditions';
import { STANDARD_ROLL_MODE_LABELS, type BuiltInSystemEntry } from './entry';

// utils/conditions.ts asks the registry, so what this entry takes from it is
// read when it is asked for, here and in the Horror d100 entry: that file may
// not have loaded yet when this one does.
export const fifthEdition: BuiltInSystemEntry = {
  id: GameSystem.FIFTH_EDITION,
  label: '5E (SRD 5.1)',
  shortLabel: '5E',
  description: 'Heroic fantasy with classes, levels and a d20. Compatible with fifth edition.',
  // The tints use the semantic tokens purely as a set of distinguishable,
  // themed hues: a 5E badge is not "danger", it just needs to look different
  // from a Fantasy d20 one and stay readable on every theme.
  tint: { bg: 'bg-danger/10', text: 'text-danger-ink', border: 'border-danger/30' },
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
  get conditions() {
    return FIFTH_EDITION_CONDITIONS;
  },
  get effects() {
    return FIFTH_EDITION_EFFECTS;
  },
  coneRule: 'width-equals-distance',
  sheetForNewCharacter: (sheet) => sheet,
};
