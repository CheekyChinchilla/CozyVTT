/**
 * A package roll's dice as they reach the dice roller: each placeholder
 * filled with the number it stands for on the sheet, and no expression at
 * all where one stands for none or the roller would refuse what results.
 */
import { describe, it, expect } from 'vitest';
import partsSource from '../../../../../../backend/src/validators/systemPackage/parts.ts?raw';
import rollsSource from '../rolls.ts?raw';
import { filledDice, rollExpression } from '../rolls';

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
    expect(rollExpression('1d6 + {low}', valueOf)).toBe('1d6 + -3');
    expect(rollExpression('1d6 + {missing}', valueOf)).toBeNull();
    expect(rollExpression('1d6 + {grit} * {grit} * {grit} * {grit} * {grit} * {grit}', valueOf)).toBeNull();
  });

  it('find a placeholder as the server\'s package reader does', () => {
    const pattern = 'const PLACEHOLDER = /\\{([^{}]*)\\}/g;';
    expect(partsSource).toContain(pattern);
    expect(rollsSource).toContain(pattern);
  });
});
