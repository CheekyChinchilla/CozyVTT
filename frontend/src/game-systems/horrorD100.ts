/** The registry's entry for Horror d100 (registry.ts). */

import { GameSystem } from '@/types/gameSystem';
import { HORROR_D100_NOTICE } from '@/constants/gameContentNotices';
import { HORROR_D100_CONDITION_LABELS } from './conditionLists';
import type { BuiltInSystemEntry } from './entry';

/**
 * A template's sheet without the record of its own conversion. A template an
 * older version stored carries one: those are the template's old values, so
 * a character made from it does not take them.
 */
function withoutConversionRecord(sheet: unknown): unknown {
  if (typeof sheet !== 'object' || sheet === null || !('converted' in sheet)) return sheet;
  const { converted: _templates, ...rest } = sheet;
  return rest;
}

export const horrorD100: BuiltInSystemEntry = {
  id: GameSystem.HORROR_D100,
  label: 'Horror d100',
  shortLabel: 'd100',
  description: 'Investigative horror on percentile dice, with Sanity and Luck.',
  tint: { bg: 'bg-success/10', text: 'text-success-ink', border: 'border-success/30' },
  notice: HORROR_D100_NOTICE,
  starterPresets: [
    {
      value: 'blank',
      label: 'Blank Character Sheet',
      description: 'Start with an empty character',
    },
    {
      value: 'privateinvestigator',
      label: 'Private Detective (Example)',
      description: 'A gritty private eye ready for mysteries',
    },
  ],
  // A roll is always one d100, so no roll mode is offered.
  rollModes: null,
  abilitiesTitle: 'Characteristics',
  conditions: HORROR_D100_CONDITION_LABELS,
  effects: [],
  coneRule: 'width-equals-distance',
  sheetForNewCharacter: withoutConversionRecord,
};
