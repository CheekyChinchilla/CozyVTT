/**
 * The registry's entry for no game system (registry.ts): a Flexible sheet,
 * and a campaign that plays by no system's rules.
 */

import { GameSystem } from '@/types/gameSystem';
import type { NoSystemEntry } from './entry';

export const noSystem: NoSystemEntry = {
  kind: 'none',
  id: null,
  label: 'Flexible',
  shortLabel: 'Flexible',
  description: null,
  tint: null,
  notice: null,
  // Create New Character lists starting sheets only once a system is chosen,
  // and asks for the blank one otherwise.
  starterPresets: [
    {
      value: 'blank',
      label: 'Blank Character',
      description: 'Start with an empty flexible character sheet',
    },
    {
      value: 'basic',
      label: 'Basic Template',
      description: 'Attributes, Skills, Inventory, and Background sections',
    },
  ],
  rollModes: null,
  abilitiesTitle: 'Abilities',
  conditions: [],
  effects: [],
  coneRule: 'width-equals-distance',
  diagonalRule: null,
  creatureModel: 'derived',
  creatureScoreNames: {},
  creatureRollsModelled: false,
  creatureSystem: GameSystem.FIFTH_EDITION,
  sheetForNewCharacter: (sheet) => sheet,
};
