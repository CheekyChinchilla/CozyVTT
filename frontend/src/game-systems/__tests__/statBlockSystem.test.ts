/**
 * The game system a creature's stat block is read as: its label's, where
 * the page holds that system; the campaign's otherwise; and 5E's for an
 * unlabelled block in a campaign with no system or one CozyVTT does not know.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { statBlockSystem } from '../statBlockSystem';
import { clearInstalledSystems, holdListedSystems } from '../installedSystems';
import { EXAMPLE_ID, exampleRow } from '@/test/examplePackage';
import { LEGACY_GAME_SYSTEMS } from '@/legacy/gameSystemAliases';

afterEach(() => clearInstalledSystems());

describe('the system a stat block is read as', () => {
  it.each([
    ['FIFTH_EDITION', 'FIFTH_EDITION'],
    ['FANTASY_D20', 'FANTASY_D20'],
    ['HORROR_D100', 'HORROR_D100'],
    [null, 'FIFTH_EDITION'],
    ['', 'FIFTH_EDITION'],
    ['SOMETHING_ELSE', 'FIFTH_EDITION'],
  ])('is the campaign\'s for an unlabelled block in a campaign of %s', (campaign, read) => {
    expect(statBlockSystem(campaign, {})).toBe(read);
    expect(statBlockSystem(campaign, null)).toBe(read);
    expect(statBlockSystem(campaign, { gameSystem: '' })).toBe(read);
  });

  it('is the label\'s, whatever the campaign\'s', () => {
    expect(statBlockSystem('HORROR_D100', { gameSystem: 'FIFTH_EDITION' })).toBe('FIFTH_EDITION');
    expect(statBlockSystem('FANTASY_D20', { gameSystem: 'FIFTH_EDITION' })).toBe('FIFTH_EDITION');
    expect(statBlockSystem(null, { gameSystem: 'FANTASY_D20' })).toBe('FANTASY_D20');
    expect(statBlockSystem('FIFTH_EDITION', { gameSystem: 'HORROR_D100' })).toBe('HORROR_D100');
  });

  it('reads a label an older version wrote as the system it names now', () => {
    const old = Object.keys(LEGACY_GAME_SYSTEMS);
    expect(old.length).toBeGreaterThan(0);
    for (const label of old) {
      for (const campaign of ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null]) {
        expect(statBlockSystem(campaign, { gameSystem: label })).toBe(LEGACY_GAME_SYSTEMS[label]);
      }
    }
  });

  it('is the campaign\'s where the label names a system the page does not hold', () => {
    expect(statBlockSystem('FANTASY_D20', { gameSystem: 'SOMETHING_ELSE' })).toBe('FANTASY_D20');
    expect(statBlockSystem(null, { gameSystem: 'SOMETHING_ELSE' })).toBe('FIFTH_EDITION');
    expect(statBlockSystem('HORROR_D100', { gameSystem: EXAMPLE_ID })).toBe('HORROR_D100');
  });

  it('answers an installed package the page holds as that package, label or campaign', () => {
    holdListedSystems([exampleRow()]);
    expect(statBlockSystem(EXAMPLE_ID, {})).toBe(EXAMPLE_ID);
    expect(statBlockSystem('HORROR_D100', { gameSystem: EXAMPLE_ID })).toBe(EXAMPLE_ID);
    expect(statBlockSystem(EXAMPLE_ID, { gameSystem: 'FIFTH_EDITION' })).toBe('FIFTH_EDITION');
  });
});
