/**
 * What the roll and condition helpers answer for each game system, for a
 * character or campaign with none, and for a value this build does not know.
 */
import { describe, it, expect } from 'vitest';
import type { CharacterData } from '@/types';
import { GameSystem } from '@/types';
import { getCharacterRolls } from '../characterRolls';
import { applyRollMode, getModeLabels, systemSupportsAdvantage } from '../rollModes';
import { conditionsOffered, effectsOffered, FIFTH_EDITION_CONDITIONS, FIFTH_EDITION_EFFECTS } from '../conditions';

const EMPTY = { abilities: [], skills: [], savingThrows: [], combat: [], hitDice: [] };
const sheet = (data: object) => data as CharacterData;
const unknownSystem = 'SOMETHING_ELSE' as GameSystem;

describe('a character\'s rolls', () => {
  it('are none without a sheet, whatever the system', () => {
    for (const system of ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null, 'SOMETHING_ELSE']) {
      expect(getCharacterRolls(system, null)).toEqual(EMPTY);
      expect(getCharacterRolls(system, undefined)).toEqual(EMPTY);
    }
  });

  it('are none for a character with no system, or one this build does not know', () => {
    const data = sheet({ stats: { strength: { modifier: 3 } }, attributes: { strength: { modifier: 4 } }, characteristics: { STR: 12 } });
    expect(getCharacterRolls(null, data)).toEqual(EMPTY);
    expect(getCharacterRolls('SOMETHING_ELSE', data)).toEqual(EMPTY);
    expect(getCharacterRolls('constructor', data)).toEqual(EMPTY);
  });

  it('are each system\'s own: a 5E check and a Fantasy d20 one on a d20 with the modifier, a Horror d100 one on a d100', () => {
    expect(getCharacterRolls('FIFTH_EDITION', sheet({ stats: { strength: { modifier: 3 } } })).abilities[0])
      .toEqual({ label: 'STR +3', expression: '1d20+3', purpose: 'Strength Check', supportsAdvantage: true });
    expect(getCharacterRolls('FANTASY_D20', sheet({ attributes: { strength: { modifier: 4 } } })).abilities[0])
      .toEqual({ label: 'STR +4', expression: '1d20+4', purpose: 'Strength Check', supportsAdvantage: true });
    expect(getCharacterRolls('HORROR_D100', sheet({ characteristics: { STR: 12 } })).abilities[0])
      .toMatchObject({ expression: '1d100', supportsAdvantage: false });
    expect(getCharacterRolls('HORROR_D100', sheet({ characteristics: { STR: 12 } })).abilities[0].label).toContain('STR×5, target: 60%');
  });

  it('are a new, empty set each time for no system', () => {
    expect(getCharacterRolls(null, sheet({}))).not.toBe(getCharacterRolls(null, sheet({})));
  });
});

describe('the roll modes', () => {
  it('are named by each system, and by the default names everywhere else', () => {
    const standard = { normal: 'Normal', advantage: 'Advantage', disadvantage: 'Disadvantage' };
    expect(getModeLabels('FIFTH_EDITION')).toEqual(standard);
    expect(getModeLabels('FANTASY_D20')).toEqual({ normal: 'Normal', advantage: 'Fortune', disadvantage: 'Misfortune' });
    expect(getModeLabels('HORROR_D100')).toEqual(standard);
    expect(getModeLabels(null)).toEqual(standard);
    expect(getModeLabels('SOMETHING_ELSE')).toEqual(standard);
  });

  it('are offered in 5E and Fantasy d20 alone', () => {
    expect(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null, 'SOMETHING_ELSE', ''].map(systemSupportsAdvantage))
      .toEqual([true, true, false, false, false, false]);
  });

  it('change a d20 test there alone', () => {
    expect(applyRollMode('1d20+2', 'Check', 'advantage', 'FIFTH_EDITION')).toEqual({ expression: '2d20kh1+2', purpose: 'Check (Advantage)' });
    expect(applyRollMode('1d20+2', 'Check', 'disadvantage', 'FANTASY_D20')).toEqual({ expression: '2d20kl1+2', purpose: 'Check (Misfortune)' });
    for (const system of ['HORROR_D100', null, 'SOMETHING_ELSE']) {
      expect(applyRollMode('1d20+2', 'Check', 'advantage', system)).toEqual({ expression: '1d20+2', purpose: 'Check' });
    }
  });
});

describe('the conditions and effects the token editor lists', () => {
  it('are each system\'s, and none for no system or one this build does not know', () => {
    expect(conditionsOffered(GameSystem.FIFTH_EDITION)).toBe(FIFTH_EDITION_CONDITIONS);
    expect(conditionsOffered(GameSystem.FANTASY_D20)).toEqual([]);
    expect(conditionsOffered(GameSystem.HORROR_D100)).toEqual(['Major Wound', 'Dying', 'Unconscious', 'Temporary Insanity']);
    expect(conditionsOffered(null)).toEqual([]);
    expect(conditionsOffered(unknownSystem)).toEqual([]);
  });

  it('list effects in 5E alone', () => {
    expect(effectsOffered(GameSystem.FIFTH_EDITION)).toBe(FIFTH_EDITION_EFFECTS);
    expect([GameSystem.FANTASY_D20, GameSystem.HORROR_D100, null, unknownSystem].map(effectsOffered)).toEqual([[], [], [], []]);
  });
});
