/**
 * A package roll's dice as they reach the dice roller: each placeholder
 * filled with the number it stands for on the sheet, and no expression at
 * all where one stands for none or the roller would refuse what results.
 */
import { describe, it, expect } from 'vitest';
import { MAX_ROLL_PURPOSE_LENGTH } from '@/constants/diceLimits';
import { ROLL_MODE_ROOM, filledDice, packageRollName, rollExpression, rollPurpose } from '../rolls';

const numbers: Record<string, number> = { grit: 41, haul: 2, low: -3, 'stamina.current': 4 };
const valueOf = (reference: string) => (Object.prototype.hasOwnProperty.call(numbers, reference) ? numbers[reference] : null);

describe('a package roll\'s dice', () => {
  it('have each placeholder filled with its number', () => {
    expect(filledDice('1d6 + {haul}', valueOf)).toBe('1d6 + 2');
    expect(filledDice('1d20 + {grit} - {stamina.current}', valueOf)).toBe('1d20 + 41 - 4');
    expect(filledDice('{haul}d6', valueOf)).toBe('2d6');
    expect(filledDice('1d100', valueOf)).toBe('1d100');
  });

  it('come to nothing where a placeholder stands for no number', () => {
    expect(filledDice('1d6 + {missing}', valueOf)).toBeNull();
    expect(filledDice('1d6 + {haul} + {missing}', valueOf)).toBeNull();
    expect(filledDice('1d6 + {constructor}', valueOf)).toBeNull();
  });

  it('roll only what the dice roller takes', () => {
    expect(rollExpression('1d6 + {haul}', valueOf)).toBe('1d6 + 2');
    // A number below zero reads as a subtraction, and rolls the same.
    expect(rollExpression('1d6 + {low}', valueOf)).toBe('1d6 - 3');
    expect(filledDice('1d20 - {low}', valueOf)).toBe('1d20 + 3');
    expect(rollExpression('1d6 + {missing}', valueOf)).toBeNull();
    expect(rollExpression('1d6 + {grit} * {grit} * {grit} * {grit} * {grit} * {grit}', valueOf)).toBeNull();
  });

  it('are named within what the dice log takes, cut at a whole character', () => {
    expect(rollPurpose('Haul')).toBe('Haul');
    const exactly = 'a'.repeat(MAX_ROLL_PURPOSE_LENGTH);
    expect(rollPurpose(exactly)).toBe(exactly);
    expect(rollPurpose(`${exactly}b`)).toBe(`${'a'.repeat(MAX_ROLL_PURPOSE_LENGTH - 1)}…`);
    // A symbol written as two code units is kept whole or left out, never halved.
    const cut = rollPurpose(`${'a'.repeat(MAX_ROLL_PURPOSE_LENGTH - 2)}\u{1F3B2}tail`);
    expect(cut).toBe(`${'a'.repeat(MAX_ROLL_PURPOSE_LENGTH - 2)}…`);
    expect(cut.length).toBeLessThanOrEqual(MAX_ROLL_PURPOSE_LENGTH);
  });
});

describe('a package roll\'s name in the dice log', () => {
  it('is the roll\'s name, then the number it is held against, written as the sheet writes a number', () => {
    expect(packageRollName('Climb', 45)).toBe('Climb — target: 45');
    expect(packageRollName('Climb', -2)).toBe('Climb — target: -2');
    expect(packageRollName('Climb', 13.666)).toBe('Climb — target: 13.67');
    expect(packageRollName('Climb', null)).toBe('Climb');
  });

  it('leaves room for the longest roll mode\'s name, and never cuts the target', () => {
    expect(ROLL_MODE_ROOM).toBe(' (Disadvantage)'.length);
    const long = packageRollName('a'.repeat(400), 999_999_999);
    expect(long).toHaveLength(MAX_ROLL_PURPOSE_LENGTH - ROLL_MODE_ROOM);
    expect(long.endsWith('… — target: 999999999')).toBe(true);
    expect(`${long} (Disadvantage)`.length).toBeLessThanOrEqual(MAX_ROLL_PURPOSE_LENGTH);
    const fits = 'a'.repeat(MAX_ROLL_PURPOSE_LENGTH - ROLL_MODE_ROOM);
    expect(packageRollName(fits, null)).toBe(fits);
  });
});
