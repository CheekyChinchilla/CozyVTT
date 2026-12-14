import { afterEach, describe, expect, it } from 'vitest';
import { applyRollMode, applyRollModeWith, getModeLabels, systemSupportsAdvantage } from '../rollModes';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

describe('the roll-mode selector both roll pickers show', () => {
  it('names Fantasy d20 modes Fortune and Misfortune', () => {
    expect(getModeLabels('FANTASY_D20')).toEqual({ normal: 'Normal', advantage: 'Fortune', disadvantage: 'Misfortune' });
  });

  it.each(['FIFTH_EDITION', 'HORROR_D100', null, 'SOMETHING_ELSE'])('names Advantage and Disadvantage for %s', (system) => {
    expect(getModeLabels(system)).toEqual({ normal: 'Normal', advantage: 'Advantage', disadvantage: 'Disadvantage' });
  });

  it('is shown for the d20 systems only, so a Horror d100 roll is always Normal', () => {
    expect(systemSupportsAdvantage('FIFTH_EDITION')).toBe(true);
    expect(systemSupportsAdvantage('FANTASY_D20')).toBe(true);
    expect(systemSupportsAdvantage('HORROR_D100')).toBe(false);
    expect(systemSupportsAdvantage(null)).toBe(false);
    expect(getModeLabels('HORROR_D100').normal).toBe('Normal');
  });
});

/**
 * A d20 test rolled in a mode. 5E gives advantage or disadvantage on an
 * ability check, a saving throw or an attack roll: a second d20, the higher
 * or the lower kept. Fantasy d20's fortune and misfortune effects include
 * rolling twice and using the higher or the lower result. The dice log says
 * which, through the purpose.
 */
describe('applyRollMode', () => {
  it('rolls a 5E test twice keeping the higher for advantage, and says so', () => {
    expect(applyRollMode('1d20+5', 'Stealth Check', 'advantage', 'FIFTH_EDITION'))
      .toEqual({ expression: '2d20kh1+5', purpose: 'Stealth Check (Advantage)' });
  });

  it('keeps the lower for disadvantage, a negative modifier and a bare d20 included', () => {
    expect(applyRollMode('1d20-1', 'Dexterity Save', 'disadvantage', 'FIFTH_EDITION'))
      .toEqual({ expression: '2d20kl1-1', purpose: 'Dexterity Save (Disadvantage)' });
    expect(applyRollMode('1d20', 'Luck', 'advantage', 'FIFTH_EDITION'))
      .toEqual({ expression: '2d20kh1', purpose: 'Luck (Advantage)' });
  });

  it('names Fantasy d20\'s Fortune and Misfortune', () => {
    expect(applyRollMode('1d20+7', 'Longsword Strike', 'advantage', 'FANTASY_D20'))
      .toEqual({ expression: '2d20kh1+7', purpose: 'Longsword Strike (Fortune)' });
    expect(applyRollMode('1d20+3', 'Will Save', 'disadvantage', 'FANTASY_D20'))
      .toEqual({ expression: '2d20kl1+3', purpose: 'Will Save (Misfortune)' });
  });

  it('leaves a Normal roll as it is', () => {
    expect(applyRollMode('1d20+5', 'Stealth Check', 'normal', 'FIFTH_EDITION'))
      .toEqual({ expression: '1d20+5', purpose: 'Stealth Check' });
  });

  it('leaves alone a system with no such rule: a Horror d100 roll is never a second d100', () => {
    expect(applyRollMode('1d100', 'Spot', 'advantage', 'HORROR_D100'))
      .toEqual({ expression: '1d100', purpose: 'Spot' });
    expect(applyRollMode('1d20+2', 'Check', 'advantage', null))
      .toEqual({ expression: '1d20+2', purpose: 'Check' });
  });

  it('rewrites one d20 standing alone: at the end, or before a sign or a space', () => {
    const rolled = (expression: string, mode: 'advantage' | 'disadvantage') => applyRollMode(expression, 'Test', mode, 'FIFTH_EDITION').expression;
    expect(rolled('1d20+5', 'advantage')).toBe('2d20kh1+5');
    expect(rolled('1d20-1', 'advantage')).toBe('2d20kh1-1');
    expect(rolled('1d20', 'advantage')).toBe('2d20kh1');
    expect(rolled('1d20 + 2', 'advantage')).toBe('2d20kh1 + 2');
    expect(rolled('1d20+5', 'disadvantage')).toBe('2d20kl1+5');
    expect(rolled('1d20-1', 'disadvantage')).toBe('2d20kl1-1');
    expect(rolled('1d20', 'disadvantage')).toBe('2d20kl1');
    expect(rolled('1D20+3', 'advantage')).toBe('2d20kh1+3');
  });

  it('leaves alone, unlabelled, a bigger die that starts the same and a d20 with a keep of its own', () => {
    for (const mode of ['advantage', 'disadvantage'] as const) {
      expect(applyRollMode('1d200+5', 'Big Die', mode, 'FIFTH_EDITION')).toEqual({ expression: '1d200+5', purpose: 'Big Die' });
      expect(applyRollMode('1d20kh1+3', 'Kept', mode, 'FIFTH_EDITION')).toEqual({ expression: '1d20kh1+3', purpose: 'Kept' });
      expect(applyRollMode('1d20dl1', 'Dropped', mode, 'FANTASY_D20')).toEqual({ expression: '1d20dl1', purpose: 'Dropped' });
    }
  });

  it('rolls in the modes it is handed, as a creature\'s roll is, and leaves a roll handed none as it is', () => {
    const fortune = { normal: 'Normal', advantage: 'Fortune', disadvantage: 'Misfortune' };
    expect(applyRollModeWith('1d20+3', 'Reed Dart Attack', 'advantage', fortune))
      .toEqual({ expression: '2d20kh1+3', purpose: 'Reed Dart Attack (Fortune)' });
    expect(applyRollModeWith('1d20+3', 'Reed Dart Attack', 'disadvantage', null))
      .toEqual({ expression: '1d20+3', purpose: 'Reed Dart Attack' });
    expect(applyRollModeWith('1d6+1', 'Reed Dart Damage', 'advantage', fortune))
      .toEqual({ expression: '1d6+1', purpose: 'Reed Dart Damage' });
  });

  it('leaves alone, unlabelled, a roll that does not begin with one d20', () => {
    expect(applyRollMode('1d8+3', 'Longsword Damage', 'advantage', 'FIFTH_EDITION'))
      .toEqual({ expression: '1d8+3', purpose: 'Longsword Damage' });
    expect(applyRollMode('2d20kh1+5', 'Stealth Check', 'disadvantage', 'FIFTH_EDITION'))
      .toEqual({ expression: '2d20kh1+5', purpose: 'Stealth Check' });
  });

  // A count is a number of dice that showed a face; a d20 rolled twice
  // beside it would change a roll nobody asked to change.
  it('leaves alone, unlabelled, a roll that counts successes, even one that starts with one d20', () => {
    const fortune = { normal: 'Normal', advantage: 'Fortune', disadvantage: 'Misfortune' };
    for (const mode of ['advantage', 'disadvantage'] as const) {
      for (const expression of ['1d20 + 6d6>=5', '1d20+6d6<=2', '1D20 - 10d6=2,4,6x2', '1d20>=15']) {
        expect(applyRollMode(expression, 'Mend', mode, 'FIFTH_EDITION')).toEqual({ expression, purpose: 'Mend' });
        expect(applyRollModeWith(expression, 'Mend', mode, fortune)).toEqual({ expression, purpose: 'Mend' });
      }
    }
  });
});

/**
 * An installed package's roll modes are its definition's: offered where it
 * says the game rolls twice for advantage, with the standard names, and a
 * roll changes only where it starts with one d20, so a d100 roll keeps its
 * dice. None until the page holds the definition.
 */
describe('the roll modes of an installed package', () => {
  afterEach(() => clearInstalledSystems());

  function hold(advantage: boolean | undefined): void {
    const definition = examplePackage();
    definition.dice = { ...definition.dice, advantage };
    holdListedSystems([exampleRow()]);
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
  }

  it('are offered, by the standard names, where the package rolls twice for advantage', () => {
    hold(true);
    expect(systemSupportsAdvantage(EXAMPLE_ID)).toBe(true);
    expect(getModeLabels(EXAMPLE_ID)).toEqual({ normal: 'Normal', advantage: 'Advantage', disadvantage: 'Disadvantage' });
    expect(applyRollMode('1d20 + 3', 'Strike: Adze - target: 12', 'advantage', EXAMPLE_ID))
      .toEqual({ expression: '2d20kh1 + 3', purpose: 'Strike: Adze - target: 12 (Advantage)' });
    expect(applyRollMode('1d20 - 1', 'Climb', 'disadvantage', EXAMPLE_ID)).toEqual({ expression: '2d20kl1 - 1', purpose: 'Climb (Disadvantage)' });
  });

  it('leave a roll that does not start with one d20 as written, a d100 roll among them', () => {
    hold(true);
    for (const mode of ['advantage', 'disadvantage'] as const) {
      expect(applyRollMode('1d100', 'Grit - target: 41', mode, EXAMPLE_ID)).toEqual({ expression: '1d100', purpose: 'Grit - target: 41' });
      expect(applyRollMode('1d6 + 2', 'Haul', mode, EXAMPLE_ID)).toEqual({ expression: '1d6 + 2', purpose: 'Haul' });
    }
  });

  it('are not offered where the package does not roll twice, nor before its definition is held', () => {
    holdListedSystems([exampleRow()]);
    expect(systemSupportsAdvantage(EXAMPLE_ID)).toBe(false);
    for (const advantage of [false, undefined]) {
      hold(advantage);
      expect(systemSupportsAdvantage(EXAMPLE_ID)).toBe(false);
      expect(applyRollMode('1d20 + 3', 'Strike', 'advantage', EXAMPLE_ID)).toEqual({ expression: '1d20 + 3', purpose: 'Strike' });
    }
  });
});
