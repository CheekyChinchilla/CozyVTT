/**
 * What the game system constants hold, value for value and in order: the
 * lists a system is chosen from, the badges and every label read them.
 */
import { describe, it, expect } from 'vitest';
import {
  GAME_SYSTEM_DESCRIPTIONS,
  GAME_SYSTEM_LABELS,
  GAME_SYSTEM_SHORT_LABELS,
  GAME_SYSTEM_TINTS,
  gameSystemName,
  getGameSystemLabel,
  isGameSystem,
  isSupportedOrNoSystem,
  newMapSettings,
  playedGameSystem,
} from '../game-systems';
import { GameSystem } from '@/types';
import { offeredSystems } from '@/game-systems/registry';

const IDS = ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100'];

describe('the game system constants', () => {
  it('label each system', () => {
    expect(Object.entries(GAME_SYSTEM_LABELS)).toEqual([
      ['FIFTH_EDITION', '5E (SRD 5.1)'],
      ['FANTASY_D20', 'Fantasy d20 (ORC)'],
      ['HORROR_D100', 'Horror d100'],
    ]);
    expect(Object.entries(GAME_SYSTEM_SHORT_LABELS)).toEqual([
      ['FIFTH_EDITION', '5E'],
      ['FANTASY_D20', 'ORC d20'],
      ['HORROR_D100', 'd100'],
    ]);
  });

  it('tint each system', () => {
    expect(Object.entries(GAME_SYSTEM_TINTS)).toEqual([
      ['FIFTH_EDITION', { bg: 'bg-danger/10', text: 'text-danger-ink', border: 'border-danger/30' }],
      ['FANTASY_D20', { bg: 'bg-info/10', text: 'text-info-ink', border: 'border-info/30' }],
      ['HORROR_D100', { bg: 'bg-success/10', text: 'text-success-ink', border: 'border-success/30' }],
    ]);
  });

  it('describe each system', () => {
    expect(Object.entries(GAME_SYSTEM_DESCRIPTIONS)).toEqual([
      ['FIFTH_EDITION', 'Heroic fantasy with classes, levels and a d20. Compatible with fifth edition.'],
      ['FANTASY_D20', 'Tactical fantasy with three actions a turn, proficiency ranks and four degrees of success.'],
      ['HORROR_D100', 'Investigative horror on percentile dice, with Sanity and Luck.'],
    ]);
  });

  // With no package installed, the pickers offer the three systems alone (registry.offeredSystems).
  it('list the systems to choose from, in order', () => {
    expect(offeredSystems().map((entry) => [entry.id, entry.label, entry.shortLabel, entry.description])).toEqual([
      ['FIFTH_EDITION', '5E (SRD 5.1)', '5E', 'Heroic fantasy with classes, levels and a d20. Compatible with fifth edition.'],
      ['FANTASY_D20', 'Fantasy d20 (ORC)', 'ORC d20', 'Tactical fantasy with three actions a turn, proficiency ranks and four degrees of success.'],
      ['HORROR_D100', 'Horror d100', 'd100', 'Investigative horror on percentile dice, with Sanity and Luck.'],
    ]);
  });

  it('give a system its label, long or short, and say so when none is selected', () => {
    expect(getGameSystemLabel(GameSystem.FIFTH_EDITION)).toBe('5E (SRD 5.1)');
    expect(getGameSystemLabel(GameSystem.FANTASY_D20, true)).toBe('ORC d20');
    expect(getGameSystemLabel(GameSystem.HORROR_D100, false)).toBe('Horror d100');
    expect(getGameSystemLabel(null)).toBe('No System Selected');
    expect(getGameSystemLabel(null, true)).toBe('No System Selected');
  });

  it('know the three systems and nothing else', () => {
    expect(IDS.map(isGameSystem)).toEqual([true, true, true]);
    expect([null, undefined, '', 'SOMETHING_ELSE', 'constructor', 'toString', 3, {}].map(isGameSystem))
      .toEqual([false, false, false, false, false, false, false, false]);
    expect([...IDS, null, undefined, ''].map(isSupportedOrNoSystem)).toEqual([true, true, true, true, true, true]);
    expect(['SOMETHING_ELSE', 'constructor'].map(isSupportedOrNoSystem)).toEqual([false, false]);
  });

  it('name a system, none and one this build does not know', () => {
    expect(IDS.map(gameSystemName)).toEqual(['5E (SRD 5.1)', 'Fantasy d20 (ORC)', 'Horror d100']);
    expect([null, undefined, ''].map(gameSystemName)).toEqual(['Flexible', 'Flexible', 'Flexible']);
    expect(['SOMETHING_ELSE', 'constructor'].map(gameSystemName)).toEqual(['Unsupported system', 'Unsupported system']);
  });

  it('play a system this build does not know as none', () => {
    expect(IDS.map(playedGameSystem)).toEqual(IDS);
    expect([null, undefined, 'SOMETHING_ELSE', 'constructor'].map(playedGameSystem)).toEqual([null, null, null, null]);
  });
});

describe('what a new map starts with', () => {
  it("is a map of squares under every system, on the system's diagonal rule and on Flat where it has none", () => {
    expect(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null, 'a-package-not-held'].map(newMapSettings)).toEqual([
      { gridType: 'square', diagonalRule: 'flat' },
      { gridType: 'square', diagonalRule: 'alternating' },
      { gridType: 'square', diagonalRule: 'flat' },
      { gridType: 'square', diagonalRule: 'flat' },
      { gridType: 'square', diagonalRule: 'flat' },
    ]);
  });
});
