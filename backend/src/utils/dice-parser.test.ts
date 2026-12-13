/**
 * Dice Parser Unit Tests
 * Tests for the dice expression parser
 */

import { rollDice, parseDiceExpression, countsSuccesses, DiceParserError, type DiceRoll, type RollResult } from './dice-parser';
import { timeBudget } from '../__tests__/helpers/timeBudget';

describe('Dice Parser', () => {
  describe('Basic Rolls', () => {
    test('1d20 - single die roll', () => {
      const result = rollDice('1d20');

      expect(result.expression).toBe('1d20');
      expect(result.rolls).toHaveLength(1);
      expect(result.rolls[0].type).toBe('dice');
      expect(result.rolls[0].count).toBe(1);
      expect(result.rolls[0].sides).toBe(20);
      expect(result.rolls[0].results).toHaveLength(1);
      expect(result.rolls[0].results![0]).toBeGreaterThanOrEqual(1);
      expect(result.rolls[0].results![0]).toBeLessThanOrEqual(20);
      expect(result.total).toBeGreaterThanOrEqual(1);
      expect(result.total).toBeLessThanOrEqual(20);
    });

    test('2d6 - multiple dice', () => {
      const result = rollDice('2d6');

      expect(result.rolls).toHaveLength(1);
      expect(result.rolls[0].count).toBe(2);
      expect(result.rolls[0].sides).toBe(6);
      expect(result.rolls[0].results).toHaveLength(2);
      expect(result.total).toBeGreaterThanOrEqual(2);
      expect(result.total).toBeLessThanOrEqual(12);
    });

    test('d6 - implicit 1d6', () => {
      const result = rollDice('d6');

      expect(result.rolls[0].count).toBe(1);
      expect(result.rolls[0].sides).toBe(6);
      expect(result.total).toBeGreaterThanOrEqual(1);
      expect(result.total).toBeLessThanOrEqual(6);
    });

    test('3d10 - three dice', () => {
      const result = rollDice('3d10');

      expect(result.rolls[0].count).toBe(3);
      expect(result.rolls[0].sides).toBe(10);
      expect(result.rolls[0].results).toHaveLength(3);
      expect(result.total).toBeGreaterThanOrEqual(3);
      expect(result.total).toBeLessThanOrEqual(30);
    });
  });

  describe('Rolls with Modifiers', () => {
    test('1d20+5 - roll with addition', () => {
      const result = rollDice('1d20+5');

      expect(result.rolls).toHaveLength(2);
      expect(result.rolls[0].type).toBe('dice');
      expect(result.rolls[1].type).toBe('modifier');
      expect(result.rolls[1].value).toBe(5);
      expect(result.total).toBeGreaterThanOrEqual(6);
      expect(result.total).toBeLessThanOrEqual(25);
    });

    test('2d6-2 - roll with subtraction', () => {
      const result = rollDice('2d6-2');

      expect(result.rolls).toHaveLength(2);
      expect(result.rolls[1].value).toBe(2);
      expect(result.total).toBeGreaterThanOrEqual(0);
      expect(result.total).toBeLessThanOrEqual(10);
    });

    test('1d8+3 - roll with modifier', () => {
      const result = rollDice('1d8+3');

      expect(result.total).toBeGreaterThanOrEqual(4);
      expect(result.total).toBeLessThanOrEqual(11);
    });

    test('3d10*2 - roll with multiplication', () => {
      const result = rollDice('3d10*2');

      expect(result.total).toBeGreaterThanOrEqual(6);
      expect(result.total).toBeLessThanOrEqual(60);
      expect(result.formula).toContain('*');
    });

    test('4d6/2 - roll with division', () => {
      const result = rollDice('4d6/2');

      expect(result.total).toBeGreaterThanOrEqual(2);
      expect(result.total).toBeLessThanOrEqual(12);
      expect(result.formula).toContain('/');
    });
  });

  describe('Multiple Dice Types', () => {
    test('2d6+1d4+3 - multiple dice and modifier', () => {
      const result = rollDice('2d6+1d4+3');

      expect(result.rolls).toHaveLength(3);
      expect(result.rolls[0].notation).toBe('2d6');
      expect(result.rolls[1].notation).toBe('1d4');
      expect(result.rolls[2].type).toBe('modifier');
      expect(result.total).toBeGreaterThanOrEqual(6); // 2+1+3 minimum
      expect(result.total).toBeLessThanOrEqual(19); // 12+4+3 maximum
    });

    test('1d20+2d6 - attack roll with damage', () => {
      const result = rollDice('1d20+2d6');

      expect(result.rolls).toHaveLength(2);
      expect(result.total).toBeGreaterThanOrEqual(3);
      expect(result.total).toBeLessThanOrEqual(32);
    });

    test('1d8+1d6+1d4+2 - complex multi-dice', () => {
      const result = rollDice('1d8+1d6+1d4+2');

      expect(result.rolls).toHaveLength(4);
      expect(result.total).toBeGreaterThanOrEqual(5); // 1+1+1+2
      expect(result.total).toBeLessThanOrEqual(20); // 8+6+4+2
    });
  });

  describe('Keep/Drop Modifiers', () => {
    test('4d6kh3 - keep highest 3', () => {
      const result = rollDice('4d6kh3');

      expect(result.rolls[0].count).toBe(4);
      expect(result.rolls[0].results).toHaveLength(4);
      expect(result.rolls[0].kept).toHaveLength(3);
      expect(result.rolls[0].modifier).toBe('kh');
      expect(result.rolls[0].modifierCount).toBe(3);

      // Verify kept are the highest 3
      const sortedResults = [...result.rolls[0].results!].sort((a, b) => b - a);
      const expectedKept = sortedResults.slice(0, 3);
      expect(result.rolls[0].kept!.sort((a, b) => b - a)).toEqual(expectedKept);
    });

    test('2d20kh1 - advantage roll', () => {
      const result = rollDice('2d20kh1');

      expect(result.rolls[0].count).toBe(2);
      expect(result.rolls[0].kept).toHaveLength(1);
      expect(result.rolls[0].modifier).toBe('kh');

      // Verify kept is the highest
      const highest = Math.max(...result.rolls[0].results!);
      expect(result.rolls[0].kept![0]).toBe(highest);
    });

    test('2d20kl1 - disadvantage roll', () => {
      const result = rollDice('2d20kl1');

      expect(result.rolls[0].count).toBe(2);
      expect(result.rolls[0].kept).toHaveLength(1);
      expect(result.rolls[0].modifier).toBe('kl');

      // Verify kept is the lowest
      const lowest = Math.min(...result.rolls[0].results!);
      expect(result.rolls[0].kept![0]).toBe(lowest);
    });

    test('4d6dl1 - drop lowest', () => {
      const result = rollDice('4d6dl1');

      expect(result.rolls[0].count).toBe(4);
      expect(result.rolls[0].results).toHaveLength(4);
      expect(result.rolls[0].kept).toHaveLength(3);
      expect(result.rolls[0].modifier).toBe('dl');

      // Verify lowest is dropped (kept has 3 highest values)
      const sortedResults = [...result.rolls[0].results!].sort((a, b) => a - b);
      const expectedKept = sortedResults.slice(1); // Drop first (lowest)

      expect(result.rolls[0].kept!.sort((a, b) => a - b)).toEqual(expectedKept);
    });

    test('2d20kh1+5 - advantage with modifier', () => {
      const result = rollDice('2d20kh1+5');

      expect(result.rolls).toHaveLength(2);
      expect(result.rolls[0].modifier).toBe('kh');
      expect(result.rolls[1].value).toBe(5);
      expect(result.total).toBeGreaterThanOrEqual(6);
      expect(result.total).toBeLessThanOrEqual(25);
    });
  });

  describe('Shorthand Notation', () => {
    test('adv - advantage shorthand', () => {
      const result = rollDice('adv');

      expect(result.rolls[0].count).toBe(2);
      expect(result.rolls[0].sides).toBe(20);
      expect(result.rolls[0].kept).toHaveLength(1);
      expect(result.rolls[0].modifier).toBe('kh');
    });

    test('dis - disadvantage shorthand', () => {
      const result = rollDice('dis');

      expect(result.rolls[0].count).toBe(2);
      expect(result.rolls[0].sides).toBe(20);
      expect(result.rolls[0].kept).toHaveLength(1);
      expect(result.rolls[0].modifier).toBe('kl');
    });

    test('adv+5 - advantage with modifier', () => {
      const result = rollDice('adv+5');

      expect(result.rolls).toHaveLength(2);
      expect(result.rolls[0].modifier).toBe('kh');
      expect(result.rolls[1].value).toBe(5);
    });
  });

  describe('Whitespace Handling', () => {
    test('1d20 + 5 - with spaces', () => {
      const result = rollDice('1d20 + 5');

      expect(result.rolls).toHaveLength(2);
      expect(result.total).toBeGreaterThanOrEqual(6);
      expect(result.total).toBeLessThanOrEqual(25);
    });

    test('  2d6  +  3  - extra spaces', () => {
      const result = rollDice('  2d6  +  3  ');

      expect(result.rolls).toHaveLength(2);
      expect(result.total).toBeGreaterThanOrEqual(5);
      expect(result.total).toBeLessThanOrEqual(15);
    });
  });

  describe('Edge Cases', () => {
    test('1d1 - minimum die size', () => {
      const result = rollDice('1d1');

      expect(result.total).toBe(1);
      expect(result.rolls[0].results![0]).toBe(1);
    });

    test('d1000 - maximum die size', () => {
      const result = rollDice('d1000');

      expect(result.rolls[0].sides).toBe(1000);
      expect(result.total).toBeGreaterThanOrEqual(1);
      expect(result.total).toBeLessThanOrEqual(1000);
    });

    test('100d1 - maximum dice count', () => {
      const result = rollDice('100d1');

      expect(result.rolls[0].count).toBe(100);
      expect(result.total).toBe(100);
    });

    test('1d20+9999 - maximum modifier', () => {
      const result = rollDice('1d20+9999');

      expect(result.rolls[1].value).toBe(9999);
      expect(result.total).toBeGreaterThanOrEqual(10000);
      expect(result.total).toBeLessThanOrEqual(10019);
    });
  });

  describe('Limit Enforcement', () => {
    test('101d20 - too many dice', () => {
      expect(() => rollDice('101d20')).toThrow(DiceParserError);
      expect(() => rollDice('101d20')).toThrow('Too many dice');
    });

    test('50d6+51d6 - total dice exceeds limit', () => {
      expect(() => rollDice('50d6+51d6')).toThrow(DiceParserError);
      expect(() => rollDice('50d6+51d6')).toThrow('Too many dice');
    });

    test('1d1001 - die size too large', () => {
      expect(() => rollDice('1d1001')).toThrow(DiceParserError);
      expect(() => rollDice('1d1001')).toThrow('Die size too large');
    });

    test('1d20+10000 - modifier too large', () => {
      expect(() => rollDice('1d20+10000')).toThrow(DiceParserError);
      expect(() => rollDice('1d20+10000')).toThrow('Modifier too large');
    });

    test('very long expression - exceeds character limit', () => {
      const longExpression = '1d20+'.repeat(100) + '1';
      expect(() => rollDice(longExpression)).toThrow(DiceParserError);
      expect(() => rollDice(longExpression)).toThrow('Expression too long');
    });
  });

  describe('Invalid Syntax', () => {
    test('empty expression', () => {
      expect(() => rollDice('')).toThrow(DiceParserError);
      expect(() => rollDice('')).toThrow('Empty expression');
    });

    test('whitespace only', () => {
      expect(() => rollDice('   ')).toThrow(DiceParserError);
      expect(() => rollDice('   ')).toThrow('Empty expression');
    });

    test('invalid dice notation - d0', () => {
      expect(() => rollDice('d0')).toThrow(DiceParserError);
      expect(() => rollDice('d0')).toThrow('Invalid die size');
    });

    test('invalid dice notation - 2x6', () => {
      expect(() => rollDice('2x6')).toThrow(DiceParserError);
    });

    test('invalid dice notation - 2d', () => {
      expect(() => rollDice('2d')).toThrow(DiceParserError);
    });

    test('invalid modifier - kh', () => {
      expect(() => rollDice('2d6kh')).toThrow(DiceParserError);
    });

    test('random text', () => {
      expect(() => rollDice('hello world')).toThrow(DiceParserError);
    });

    test('incomplete expression - 1d20+', () => {
      expect(() => rollDice('1d20+')).toThrow(DiceParserError);
    });

    test('double operators - 1d20**5', () => {
      // Note: 1d20++5 is valid (equivalent to 1d20 + (+5))
      // Testing ** which is not a supported operator
      expect(() => rollDice('1d20**5')).toThrow(DiceParserError);
    });
  });

  describe('parseDiceExpression (Validation Only)', () => {
    test('valid expression - 1d20+5', () => {
      expect(parseDiceExpression('1d20+5')).toBe(true);
    });

    test('valid expression - 4d6kh3', () => {
      expect(parseDiceExpression('4d6kh3')).toBe(true);
    });

    test('valid expression - adv', () => {
      expect(parseDiceExpression('adv')).toBe(true);
    });

    test('invalid expression - 101d20', () => {
      expect(() => parseDiceExpression('101d20')).toThrow(DiceParserError);
    });

    test('invalid expression - empty', () => {
      expect(() => parseDiceExpression('')).toThrow(DiceParserError);
    });

    test('invalid expression - random text', () => {
      expect(() => parseDiceExpression('invalid')).toThrow(DiceParserError);
    });
  });

  describe('Formula Generation', () => {
    test('formula shows dice totals', () => {
      const result = rollDice('2d6+3');

      expect(result.formula).toMatch(/^\d+ \+ 3$/);
    });

    test('formula shows multiple dice', () => {
      const result = rollDice('2d6+1d4');

      expect(result.formula).toMatch(/^\d+ \+ \d+$/);
    });

    test('formula shows operations', () => {
      const result = rollDice('2d6*2');

      expect(result.formula).toContain('*');
    });
  });

  describe('Arithmetic totals', () => {
    // Dice of one side always roll 1, so these totals are exact. They pin the
    // order of operations, left to right evaluation, unary signs and rounding
    // down of a fractional total.
    const cases: [string, number][] = [
      ['2+3*4', 14],
      ['10-3-2', 5],
      ['6/4*2', 3],
      ['7/2', 3],
      ['100/3', 33],
      ['1-5', -4],
      ['1-7/2', -3],
      ['-7/2', -4],
      ['2++3', 5],
      ['1d1--1', 2],
      ['9999*9999', 99980001],
      ['4d1kh3+2', 5],
      ['2d1*3/2', 3],
      ['1d1*3/2', 1],
      ['1d1-1', 0],
    ];

    it.each(cases)('%s totals %d', (expression, expected) => {
      expect(rollDice(expression).total).toBe(expected);
    });
  });

  describe('Deterministic Tests (Results Validation)', () => {
    test('all results are within valid range', () => {
      for (let i = 0; i < 100; i++) {
        const result = rollDice('5d10');
        expect(result.total).toBeGreaterThanOrEqual(5);
        expect(result.total).toBeLessThanOrEqual(50);

        result.rolls[0].results!.forEach((r) => {
          expect(r).toBeGreaterThanOrEqual(1);
          expect(r).toBeLessThanOrEqual(10);
        });
      }
    });

    test('kept values are correctly filtered', () => {
      for (let i = 0; i < 50; i++) {
        const result = rollDice('4d6kh3');
        const roll = result.rolls[0];

        // Kept should have 3 values
        expect(roll.kept).toHaveLength(3);

        // Kept should be the 3 highest
        const sortedResults = [...roll.results!].sort((a, b) => b - a);
        const expectedKept = sortedResults.slice(0, 3);
        expect(roll.kept!.sort((a, b) => b - a)).toEqual(expectedKept);

        // Total should equal sum of kept
        const keptSum = roll.kept!.reduce((sum, val) => sum + val, 0);
        expect(roll.total).toBe(keptSum);
      }
    });
  });
});

/**
 * The validator and the roller must answer the same question.
 *
 * `parseDiceExpression` exists so callers can ask "would this roll?" without
 * rolling. That is only useful if its answer matches what `rollDice` actually
 * does — and it did not. The validator checked each token in isolation and
 * never checked that the tokens formed a usable expression, so `2d6+` passed
 * validation and then threw when rolled.
 *
 * Every caller validates and then rolls, so the gap meant an expression could
 * clear the gate and fail immediately afterwards. Worse for anything that
 * *stores* a validated expression — a saved dice macro, an initiative
 * fallback — where the failure arrives long after the mistake.
 *
 * This pins the two together. It is a property, not a list: whatever either one
 * decides, the other must decide the same.
 */
describe('parseDiceExpression agrees with rollDice', () => {
  const expressions = [
    // Ordinary things people roll
    '1d20', '2d6+3', '4d6kh3', '1d20+5', '2d20kh1', '2d20kl1', '1d100', '3d8-1',
    '1d12*2', '10d6', '1d6+1d8', '5', '1d20 + 5',
    'd20 adv', '1d20 dis', 'd20+5 adv', 'd%', '2d%+1',
    // Malformed in various ways
    '2d6+', '+2d6', '2d6++3', 'dddd', 'invalid', '', '   ', 'd', '2d', 'd6',
    '2d6+-', '()', '2d6*', '/2d6', '2d6 adv', 'd20+d20 dis', 'adv 5', 'd20adv',
    // Past the limits
    '101d20', '50d6+51d6', '1d1001', '1d0', '1d20+10000',
  ];

  it.each(expressions)('gives the same verdict for %j', (expression) => {
    const validatorAccepts = (() => {
      try { parseDiceExpression(expression); return true; } catch { return false; }
    })();

    const rollerAccepts = (() => {
      try { rollDice(expression); return true; } catch { return false; }
    })();

    expect(validatorAccepts).toBe(rollerAccepts);
  });
});

/**
 * Two numbers with only a space between them are refused.
 *
 * Whitespace was removed before anything else, so `1d20 5` became `1d205`
 * and rolled a 205-sided die, and `2d6 3` rolled 2d63, with nothing to say
 * the space had been read as nothing.
 */
describe('a space is not an operator', () => {
  it.each(['1d20 5', '2d6 3', '4d6 kh3', '1 2'])('refuses %j', (expression) => {
    expect(() => rollDice(expression)).toThrow(/Missing an operator/);
  });

  it.each([['1d1 + 5', 6], ['  2d1  *  3  ', 6], ['adv + 1', null]] as const)('still reads %j', (expression, total) => {
    const result = rollDice(expression);
    if (total !== null) expect(result.total).toBe(total);
  });
});

/**
 * An expression that could divide by zero, or total more than the dice log
 * stores, is refused before it is rolled or saved.
 *
 * `1d20/0` totalled Infinity and `9999*9999*9999` a number past 32 bits; both
 * passed validation, so a macro could be saved that answered "Failed to roll
 * dice" every time it was used, and an initiative fallback put Infinity in
 * the tracker. Validation rolls once, so the limit is worked out from the
 * lowest and highest each die can roll, not from one roll: `1d1000*9999*999`
 * fits on a low roll and not on a high one.
 */
describe('totals the dice log can store', () => {
  it.each(['1d20/0', '0/0', '5/0', '1-0/0', '5/0d6', '1d20/2d1kh0'])('refuses %j, which divides by zero', (expression) => {
    expect(() => rollDice(expression)).toThrow(/divide by zero/);
    expect(() => parseDiceExpression(expression)).toThrow(DiceParserError);
  });

  it.each(['9999*9999*9999', '1d1000*9999*999', '-9999*9999*99', '100d1000*9999*3'])('refuses %j, whose total could be too large', (expression) => {
    expect(() => rollDice(expression)).toThrow(/too large/);
  });

  it.each([['9999*9999', 99980001], ['1d1/1d1', 1], ['1d1000*2000', null], ['-9999*999', -9989001]] as const)('accepts %j', (expression, total) => {
    const result = rollDice(expression);
    if (total !== null) expect(result.total).toBe(total);
  });
});

/**
 * "adv" or "dis" after a roll with one d20, and "d%" for a d100.
 *
 * "adv" and "dis" were rewritten as 2d20kh1 and 2d20kl1 before anything was
 * read, so "d20 adv" was refused with a message about "2d20kh1", which the
 * user never typed, and "d%" was refused outright.
 */
describe('advantage after a roll, and d%', () => {
  it.each([
    ['d20 adv', 'kh'], ['1d20 adv', 'kh'], ['D20 ADV', 'kh'], ['d20 dis', 'kl'], ['1d20  dis ', 'kl'],
  ] as const)('reads %j as one d20 rolled twice', (expression, keep) => {
    const result = rollDice(expression);
    expect(result.expression).toBe(expression);
    expect(result.rolls).toHaveLength(1);
    expect(result.rolls[0]).toMatchObject({ notation: `2d20${keep}1`, count: 2, sides: 20, modifier: keep, modifierCount: 1 });
    expect(result.rolls[0].kept).toHaveLength(1);
  });

  it('keeps the higher die for adv and the lower for dis', () => {
    const random = jest.spyOn(Math, 'random');
    try {
      random.mockReturnValueOnce(0.1).mockReturnValueOnce(0.9);
      expect(rollDice('d20 adv').total).toBe(19);
      random.mockReturnValueOnce(0.1).mockReturnValueOnce(0.9);
      expect(rollDice('d20 dis').total).toBe(3);
    } finally {
      random.mockRestore();
    }
  });

  it.each(['d20+5 adv', '1d20 + 5 adv', '5+d20 dis', '1d20+1d4 adv'])('reads %j with the rest of the roll as written', (expression) => {
    const result = rollDice(expression);
    const d20 = result.rolls.find((r) => r.sides === 20);
    expect(d20).toMatchObject({ count: 2, modifierCount: 1 });
    expect(result.rolls.filter((r) => r.sides === 20)).toHaveLength(1);
  });

  it('adds the modifier to the kept die', () => {
    const random = jest.spyOn(Math, 'random');
    try {
      random.mockReturnValueOnce(0.1).mockReturnValueOnce(0.9);
      const result = rollDice('d20+5 adv');
      expect(result.total).toBe(24);
      expect(result.formula).toBe('19 + 5');
    } finally {
      random.mockRestore();
    }
  });

  it.each([
    ['2d6 adv', 'adv'], ['d20+d20 adv', 'adv'], ['2d20 dis', 'dis'], ['2d20kh1 adv', 'adv'], ['d% adv', 'adv'], ['5 ADV', 'ADV'],
  ])('refuses %j, quoting only what was typed', (expression, word) => {
    expect(() => rollDice(expression)).toThrow(new DiceParserError(`"${word}" rolls one d20 twice, so the roll before it needs exactly one d20`));
  });

  it.each([['adv 5', '"adv" and "5"'], ['1d20 5', '"1d20" and "5"']])('quotes %j as typed when an operator is missing', (expression, quoted) => {
    expect(() => rollDice(expression)).toThrow(`Missing an operator between ${quoted}`);
  });

  // An operator put where the refusal pointed would make another roll:
  // "d20 + adv + 5" is a d20 and a second d20 rolled twice.
  it.each([['d20 adv 5', 'adv'], ['d20 adv q', 'adv'], ['d20 dis  2d6+1', 'dis'], ['d20 adv +5', 'adv'], ['d20 adv+5', 'adv'], ['d20 ADV 5', 'ADV'], ['d20 adv adv', 'adv']])(
    'says of %j that the word goes at the end of the roll',
    (expression, word) => {
      expect(() => rollDice(expression)).toThrow(new DiceParserError(`"${word}" goes once, at the end of the roll, as in "d20+5 ${word}"`));
    },
  );

  it.each([['d%', 'd100', 1], ['D%', 'd100', 1], ['2d%', '2d100', 2], ['d%+5', 'd100', 1]] as const)('reads %j as %j', (expression, notation, count) => {
    const result = rollDice(expression);
    expect(result.rolls[0]).toMatchObject({ notation, count, sides: 100 });
  });
});

/** Sum of the dice a roll threw, whether kept or not. */
const diceThrown = (result: { rolls: { results?: number[] }[] }): number =>
  result.rolls.reduce((sum, roll) => sum + (roll.results?.length ?? 0), 0);

/**
 * Every limit at its edge and one past it.
 *
 * 2,147,483,647 is prime, so the totals at the edge of the dice log's 32-bit
 * range are written as sums of products of modifiers: 9999 * 9999 * 21 +
 * 9999 * 4790 + 8416. A die at the end of such a sum shows the limit is
 * checked against the highest and lowest the die can roll.
 */
describe('limits at their edges', () => {
  const maxTotal = '9999*9999*21+9999*4790+8416';
  const minTotal = '-9999*9999*21-9999*4790-8417';

  it.each([
    ['200 characters', '1+'.repeat(99) + '12', 111, 0],
    ['200 characters, mostly spaces', ' '.repeat(199) + '7', 7, 0],
    ['100 dice in one term', '100d1', 100, 100],
    ['100 dice across terms', '50d1+50d1', 100, 100],
    ['100 dice with a keep', '98d1+2d1kh1', 99, 100],
    ['100 dice with adv after the roll', '98d1+d20 adv', null, 100],
    ['100 dice with adv as a term', '98d1+adv', null, 100],
    ['d1000', 'd1000', null, 1],
    ['a modifier of 9999', '9999', 9999, 0],
    ['a modifier of -9999', '-9999', -9999, 0],
    ['a modifier of 9999 written with leading zeros', '00009999', 9999, 0],
    ['a modifier of 9999 after a die', '1d1+9999', 10000, 1],
    ['a total of exactly 2,147,483,647', maxTotal, 2147483647, 0],
    ['a total of exactly -2,147,483,648', minTotal, -2147483648, 0],
    ['a die whose highest roll reaches 2,147,483,647', '9999*9999*21+9999*4790+8414+1d2', null, 1],
    ['a die whose lowest roll reaches -2,147,483,648', '-9999*9999*21-9999*4790-8415-1d2', null, 1],
  ] as const)('accepts %s', (_name, expression, total, thrown) => {
    const result = rollDice(expression);
    if (total !== null) expect(result.total).toBe(total);
    expect(diceThrown(result)).toBe(thrown);
    expect(parseDiceExpression(expression)).toBe(true);
  });

  it.each([
    ['201 characters', '1+'.repeat(99) + '123', 'Expression too long. Maximum 200 characters.'],
    ['201 characters, mostly spaces', ' '.repeat(200) + '7', 'Expression too long. Maximum 200 characters.'],
    ['101 dice in one term', '101d1', 'Too many dice. Maximum 100 per roll.'],
    ['101 dice across terms', '50d1+51d1', 'Too many dice. Maximum 100 per expression.'],
    ['101 dice with a keep', '99d1+2d1kh1', 'Too many dice. Maximum 100 per expression.'],
    ['101 dice with adv after the roll', '99d1+d20 adv', 'Too many dice. Maximum 100 per expression.'],
    ['101 dice with adv as a term', '99d1+adv', 'Too many dice. Maximum 100 per expression.'],
    ['d1001', 'd1001', 'Die size too large. Maximum d1000.'],
    ['d0', 'd0', 'Invalid die size: d0. Must be at least 1.'],
    ['1d0', '1d0', 'Invalid die size: d0. Must be at least 1.'],
    ['a modifier of 10000', '10000', 'Modifier too large. Maximum ±9999.'],
    ['a modifier of -10000', '-10000', 'Modifier too large. Maximum ±9999.'],
    ['a modifier of 10000 after a die', '1d1+10000', 'Modifier too large. Maximum ±9999.'],
    ['a total of 2,147,483,648', '9999*9999*21+9999*4790+8417', 'The total could be too large'],
    ['a total of -2,147,483,649', '-9999*9999*21-9999*4790-8418', 'The total could be too large'],
    ['a die whose highest roll passes 2,147,483,647', '9999*9999*21+9999*4790+8415+1d2', 'The total could be too large'],
    ['a die whose lowest roll passes -2,147,483,648', '-9999*9999*21-9999*4790-8416-1d2', 'The total could be too large'],
    ['a division by zero after a die', '1d6 / 0', 'It could divide by zero'],
    ['a division by no dice', '1 / 0d6', 'It could divide by zero'],
    ['a division by a die keeping none', '1 / 1d6kh0', 'It could divide by zero'],
    ['a division by dice all dropped', '1 / 3d6dl3', 'It could divide by zero'],
    ['a division by dice dropping more than they roll', '1 / 2d6dl5', 'It could divide by zero'],
    ['a division by minus zero', '1 / -0', 'It could divide by zero'],
  ])('refuses %s', (_name, expression, message) => {
    expect(() => rollDice(expression)).toThrow(new DiceParserError(message));
    expect(() => parseDiceExpression(expression)).toThrow(new DiceParserError(message));
  });
});

describe('no dice', () => {
  it.each([['0d6', 0], ['0d6kh1', 0], ['0d6 + 3', 3]] as const)('%s rolls no dice and totals %d', (expression, total) => {
    const random = jest.spyOn(Math, 'random');
    try {
      const result = rollDice(expression);
      expect(result.total).toBe(total);
      expect(diceThrown(result)).toBe(0);
      expect(random).not.toHaveBeenCalled();
    } finally {
      random.mockRestore();
    }
  });
});

/**
 * Characters outside the grammar are refused, and quoted as typed.
 *
 * JavaScript's whitespace class separates tokens, so every character it
 * holds reads as a space, an invisible one included.
 */
describe('characters outside the grammar', () => {
  it.each([
    ['a comparison sign between terms', '1d2 ≥ 1', 'Write >= or <= with two characters, as in "6d6>=5"'],
    ['a comparison sign inside a term', '1d2≥1', 'Write >= or <= with two characters, as in "6d6>=5"'],
    ['a full-width count', '１d6', 'Invalid dice notation: １d6'],
    ['full-width sides', '1d６', 'Invalid token: 1d６'],
    ['a full-width number', '１２', 'Invalid token: １２'],
    ['a full-width d', 'ｄ6', 'Invalid token: ｄ6'],
    ['a full-width plus', '1d6 ＋ 2', 'Missing an operator between "1d6" and "＋"'],
    ['a minus sign', '1d6 \u2212 2', 'Missing an operator between "1d6" and "\u2212"'],
    ['a null byte after a die', '1d6\u0000+2', 'Invalid dice notation: 1d6\u0000'],
    ['a null byte after a number', '1d6+2\u0000', 'Invalid token: 2\u0000'],
    ['a null byte alone', '\u0000', 'Invalid token: \u0000'],
    ['a zero-width space', '1d6\u200b+2', 'Invalid dice notation: 1d6\u200b'],
    ['a tab between two numbers', '1\t2', 'Missing an operator between "1" and "2"'],
    ['a newline between two numbers', '1\n2', 'Missing an operator between "1" and "2"'],
  ])('refuses %s', (_name, expression, message) => {
    expect(() => rollDice(expression)).toThrow(new DiceParserError(message));
  });

  it.each([
    ['a tab', '1d1\t+\t2'],
    ['a newline', '1d1\n+2'],
    ['a non-breaking space', '1d1\u00a0+\u00a02'],
    ['an ideographic space', '1d1\u3000+2'],
    ['a line separator', '1d1\u2028+2'],
    ['a zero-width no-break space', '1d1\ufeff+2'],
  ])('reads %s between terms as a space', (_name, expression) => {
    const result = rollDice(expression);
    expect(result.total).toBe(3);
    expect(result.expression).toBe(expression);
  });

  it.each(['d20\tadv', 'd20\nadv', 'd20\u00a0adv'])('reads %j as one d20 rolled twice', (expression) => {
    expect(rollDice(expression).rolls[0]).toMatchObject({ notation: '2d20kh1', count: 2, sides: 20 });
  });
});

/**
 * `expression` rolled with its dice showing the faces given, in the order
 * rolled: each group is the size of the dice it is read on and their faces.
 * Fails if the roll throws more dice or fewer.
 */
function showing(expression: string, ...groups: [sides: number, faces: number[]][]): RollResult {
  const random = jest.spyOn(Math, 'random');
  try {
    let thrown = 0;
    for (const [sides, faces] of groups) {
      for (const face of faces) {
        random.mockReturnValueOnce((face - 0.5) / sides);
        thrown += 1;
      }
    }
    const result = rollDice(expression);
    expect(random).toHaveBeenCalledTimes(thrown);
    return result;
  } finally {
    random.mockRestore();
  }
}

const SUCCESS_FORM = 'A success count is written with >=, <= or = and no spaces, as in "6d6>=5" or "6d6=2,4,6"';
const KEEP_OR_COUNT = 'A term either keeps or drops dice or counts successes, one of the two';
const THRESHOLD_RANGE = 'The number after >= or <= is from 1 to the size of the die';
const FACE_RANGE = 'A face after = is from 1 to the size of the die';
const FACE_ONCE = 'A face after = is written once; x2 after it counts it twice';
const ONLY_X2 = 'Only x2 may follow a face, to count it twice';
const TWENTY_FACES = 'At most 20 faces may follow =';

/**
 * A dice term followed by >=, <= or = rolls its dice once and stands in the
 * roll as how many of them counted: `results` every die in the order
 * rolled, `kept` each die that counted, once each, in the order rolled,
 * `total` the count, a face with x2 counting two.
 */
describe('counting successes', () => {
  const faces = [6, 5, 2, 1, 5, 3];

  it('counts the dice at or above a number', () => {
    const result = showing('6d6>=5', [6, faces]);
    expect(result.rolls).toEqual([{
      type: 'dice', notation: '6d6>=5', count: 6, sides: 6, results: faces, kept: [6, 5, 5], total: 3, compare: '>=', threshold: 5,
    }]);
    expect(result.total).toBe(3);
    expect(result.formula).toBe('3');
    expect(result.expression).toBe('6d6>=5');
  });

  it('carries no keep and no listed faces on a threshold term, and no threshold on a listed one', () => {
    const threshold = showing('6d6>=5', [6, faces]).rolls[0];
    expect(threshold).not.toHaveProperty('modifier');
    expect(threshold).not.toHaveProperty('modifierCount');
    expect(threshold).not.toHaveProperty('faces');
    const listed = showing('6d6=6', [6, faces]).rolls[0];
    expect(listed).not.toHaveProperty('modifier');
    expect(listed).not.toHaveProperty('modifierCount');
    expect(listed).not.toHaveProperty('threshold');
  });

  it('counts the dice at or below a number', () => {
    const roll = showing('6d6<=2', [6, faces]).rolls[0];
    expect(roll).toMatchObject({ notation: '6d6<=2', results: faces, kept: [2, 1], total: 2, compare: '<=', threshold: 2 });
  });

  it.each([['6D6>=5', '6d6>=5'], ['6d6>=05', '6d6>=05']])('reads %j as the same roll, written %j', (expression, notation) => {
    expect(showing(expression, [6, faces]).rolls[0]).toMatchObject({ notation, total: 3, kept: [6, 5, 5], compare: '>=', threshold: 5 });
  });

  it('reads d% as a d100 before a count', () => {
    expect(showing('d%>=96', [100, [97]]).rolls[0]).toMatchObject({ notation: 'd100>=96', count: 1, sides: 100, results: [97], kept: [97], total: 1, threshold: 96 });
    expect(showing('d%>=96', [100, [95]]).rolls[0]).toMatchObject({ results: [95], kept: [], total: 0 });
  });

  it('stands in the roll as its count, wherever a dice term may stand', () => {
    expect(showing('6d6>=5 + 1', [6, faces])).toMatchObject({ total: 4, formula: '3 + 1' });
    const two = showing('6d6>=5 + 4d6>=5', [6, faces], [6, [5, 6, 1, 4]]);
    expect(two).toMatchObject({ total: 5, formula: '3 + 2' });
    expect(two.rolls.map((roll) => roll.kept)).toEqual([[6, 5, 5], [5, 6]]);
    expect(showing('1d20 + 6d6>=5', [20, [13]], [6, faces])).toMatchObject({ total: 16, formula: '13 + 3' });
    expect(showing('-6d6>=5', [6, faces])).toMatchObject({ total: -3, formula: '- 3' });
    expect(showing('6d6>=5*2', [6, faces]).total).toBe(6);
    expect(showing('adv + 6d6>=5', [20, [4, 17]], [6, faces])).toMatchObject({ total: 20, formula: '17 + 3' });
  });

  it.each(['0d6>=5', '0d6<=2', '0d6=6', '0d6=1,2x2'])('%s rolls no dice and counts 0', (expression) => {
    const result = showing(expression);
    expect(result.total).toBe(0);
    expect(result.rolls[0]).toMatchObject({ count: 0, results: [], kept: [], total: 0 });
  });

  it('counts every die at or above 1, and every die when each face is listed', () => {
    for (let i = 0; i < 20; i++) {
      expect(rollDice('6d6>=1').total).toBe(6);
      expect(rollDice('6d6=1,2,3,4,5,6').total).toBe(6);
      expect(rollDice('6d6<=6').total).toBe(6);
    }
  });

  it('counts the listed faces, a face with x2 twice: ten dice showing 2, 4, 5, 6, 1, 1, 3, 5, 6, 2 come to 7', () => {
    const shown = [2, 4, 5, 6, 1, 1, 3, 5, 6, 2];
    const result = showing('10d6=2,4,6x2', [6, shown]);
    expect(result.rolls).toEqual([{
      type: 'dice', notation: '10d6=2,4,6x2', count: 10, sides: 6, results: shown, kept: [2, 4, 6, 6, 2], total: 7, compare: '=',
      faces: [{ face: 2, counts: 1 }, { face: 4, counts: 1 }, { face: 6, counts: 2 }],
    }]);
    expect(result.total).toBe(7);
    expect(result.formula).toBe('7');
  });

  it('counts one listed face', () => {
    expect(showing('6d6=6', [6, [6, 2, 6, 1, 5, 6]]).rolls[0]).toMatchObject({
      compare: '=', faces: [{ face: 6, counts: 1 }], kept: [6, 6, 6], total: 3,
    });
  });

  it('reads the letters in either case, and writes them in lower case', () => {
    expect(showing('6D6=6X2', [6, [6, 2, 6, 1, 5, 3]]).rolls[0]).toMatchObject({
      notation: '6d6=6x2', faces: [{ face: 6, counts: 2 }], kept: [6, 6], total: 4,
    });
  });

  it('counts the top face twice beside the faces that count once, in any order', () => {
    expect(showing('8d10=7,8,9,10x2', [10, [10, 7, 3, 9, 10, 1, 8, 6]]).rolls[0]).toMatchObject({ kept: [10, 7, 9, 10, 8], total: 7 });
    expect(showing('6d6=6x2,2,4', [6, [2, 4, 5, 6, 1, 1]]).rolls[0]).toMatchObject({
      faces: [{ face: 6, counts: 2 }, { face: 2, counts: 1 }, { face: 4, counts: 1 }], total: 4,
    });
  });

  it('reads d% as a d100 before listed faces', () => {
    expect(showing('d%=100', [100, [100]]).rolls[0]).toMatchObject({ notation: 'd100=100', sides: 100, kept: [100], total: 1 });
  });

  it('adds to a count with doubles', () => {
    expect(showing('6d6=6x2 + 1', [6, [6, 6, 1, 2, 3, 4]])).toMatchObject({ total: 5, formula: '4 + 1' });
  });

  it('takes 20 listed faces', () => {
    const twenty = Array.from({ length: 20 }, (_, index) => index + 1);
    const roll = showing(`d100=${twenty.join(',')}`, [100, [20]]).rolls[0];
    expect(roll.faces).toHaveLength(20);
    expect(roll.total).toBe(1);
  });

  it.each([
    ['6d6>5'], ['6d6<5'], ['6d6 >= 5'], ['6d6>= 5'], ['6d6>='], ['6d6='], ['6d6=2,'], ['6d6=,2'], ['6d6=2 ,4'], ['6d6>=5>=3'], ['6d6>=5=6'],
    ['6d6=6=5'], ['6d6==6'], ['6d6 >=5'], ['6d6 = 6'], ['6d6=2, 4'], ['6d6>=5.5'], ['6d6>=-1'], ['6d6=-1'], ['6d6=x2'], ['6d6=2,,4'],
    ['6d6>=5x2'], ['6d6>=5,6'], ['6d6>=five'], ['6d6=2.5'], ['6d6>>=5'], ['6d6=>5'], ['6d6=<5'], ['1d20 + 6d6 >= 5'],
  ])('refuses %j for how a count is written', (expression) => {
    expect(() => rollDice(expression)).toThrow(new DiceParserError(SUCCESS_FORM));
    expect(() => parseDiceExpression(expression)).toThrow(new DiceParserError(SUCCESS_FORM));
  });

  it.each([['4d6kh3>=5'], ['4d6>=5kh3'], ['4d6kh3=6'], ['4d6=6kh1'], ['4d6dl1<=2'], ['4d6KL1>=2'], ['4d6<=2dl1'], ['4d6kh>=5']])(
    'refuses %j, which both keeps and counts',
    (expression) => {
      expect(() => rollDice(expression)).toThrow(new DiceParserError(KEEP_OR_COUNT));
      expect(() => parseDiceExpression(expression)).toThrow(new DiceParserError(KEEP_OR_COUNT));
    },
  );

  it.each([
    ['6d6>=0', THRESHOLD_RANGE], ['6d6>=7', THRESHOLD_RANGE], ['6d6<=7', THRESHOLD_RANGE], ['6d6>=99999999999999999999', THRESHOLD_RANGE],
    [`6d6>=${'9'.repeat(195)}`, THRESHOLD_RANGE], ['d%>=101', THRESHOLD_RANGE], ['1d1000>=1001', THRESHOLD_RANGE],
    ['6d6=0', FACE_RANGE], ['6d6=7', FACE_RANGE], ['6d6=2,99999999999999999999', FACE_RANGE], [`6d6=${'0'.repeat(190)}7`, FACE_RANGE],
    ['6d6=6,6', FACE_ONCE], ['6d6=6,6x2', FACE_ONCE], ['6d6=6,06', FACE_ONCE],
    ['6d6=6x1', ONLY_X2], ['6d6=6x3', ONLY_X2], ['6d6=6x0', ONLY_X2], ['6d6=6x', ONLY_X2], ['6d6=6x22', ONLY_X2], ['6d6=6x02', ONLY_X2],
    ['6d6=6x2x2', ONLY_X2], ['6d6=6xx2', ONLY_X2], ['6d6=6X', ONLY_X2],
    [`d100=${Array.from({ length: 21 }, (_, index) => index + 1).join(',')}`, TWENTY_FACES],
  ])('refuses %j: %s', (expression, message) => {
    expect(() => rollDice(expression)).toThrow(new DiceParserError(message));
    expect(() => parseDiceExpression(expression)).toThrow(new DiceParserError(message));
  });

  it.each([['6d6>=5 adv', 'adv'], ['d20>=15 adv', 'adv'], ['6d6=6 dis', 'dis'], ['1d20 + 6d6>=5 adv', 'adv'], ['1d20 + 6d6=6x2 DIS', 'DIS']])(
    'refuses %j: adv and dis do not follow a roll that counts',
    (expression, word) => {
      expect(() => rollDice(expression)).toThrow(new DiceParserError(`"${word}" cannot follow a roll that counts successes`));
      expect(() => parseDiceExpression(expression)).toThrow(new DiceParserError(`"${word}" cannot follow a roll that counts successes`));
    },
  );

  it.each([['d20+5 adv', 25], ['d20 dis', 20]])('still rolls %j twice when nothing counts', (expression, highest) => {
    const result = rollDice(expression);
    expect(result.rolls[0].notation).toMatch(/^2d20k[hl]1$/);
    expect(result.total).toBeLessThanOrEqual(highest);
  });

  it.each([['2d20 adv', 'adv'], ['2d6 adv', 'adv'], ['2d20 dis', 'dis']])('still refuses %j, which counts nothing, with the one-d20 reason', (expression, word) => {
    expect(() => rollDice(expression)).toThrow(new DiceParserError(`"${word}" rolls one d20 twice, so the roll before it needs exactly one d20`));
  });

  // A font that joins >= into one sign leads a player to type that sign.
  it.each([
    ['6d6\u22655', 'the sign for at least'],
    ['6d6\u22642', 'the sign for at most'],
    ['6d6\uff1e=5', 'a full-width >'],
    ['6d6\uff1c=2', 'a full-width <'],
    ['6d6\uff1d6', 'a full-width ='],
    ['6d6>\uff1d5', 'a full-width = after >'],
    ['1d20 + 6d6\u22655', 'the sign in a later term'],
    ['6d6 \u2265 5', 'the sign between spaces'],
    ['6d6\u22655 adv', 'the sign before adv'],
  ])('refuses %j, %s, and says how to write it', (expression) => {
    const refusal = new DiceParserError('Write >= or <= with two characters, as in "6d6>=5"');
    expect(() => rollDice(expression)).toThrow(refusal);
    expect(() => parseDiceExpression(expression)).toThrow(refusal);
  });

  it.each([
    ['101 dice in one counting term', '101d6>=5', 'Too many dice. Maximum 100 per roll.'],
    ['101 dice in a term with listed faces', '101d6=6', 'Too many dice. Maximum 100 per roll.'],
    ['120 dice across two counting terms', '60d6>=5 + 60d6>=5', 'Too many dice. Maximum 100 per expression.'],
    ['a counting term on a d1001', '1d1001>=5', 'Die size too large. Maximum d1000.'],
    ['a counting term on a d0', '1d0>=1', 'Invalid die size: d0. Must be at least 1.'],
    ['a division by a count', '1d20 / 6d6>=5', 'It could divide by zero'],
    ['a division by a count that always counts every die', '1d20 / 6d6>=1', 'It could divide by zero'],
    ['a division by a count of listed faces', '1d20 / 6d6=1,2,3,4,5,6', 'It could divide by zero'],
    ['a count of faces counting twice times three numbers', '100d6=6x2 * 9999 * 9999 * 9999', 'The total could be too large'],
    ['a count that could pass 2,147,483,647 only because a face counts twice', '100d6=6x2 * 9999 * 1074', 'The total could be too large'],
    ['the same with a second face listed', '100d6=5,6x2 * 9999 * 1074', 'The total could be too large'],
    ['the same taken away', '-100d6=6x2 * 9999 * 1074', 'The total could be too large'],
    ['a count that takes the total one past 2,147,483,647', '9999*9999*21+9999*4790+8411+6d6>=5', 'The total could be too large'],
    ['a count with a face twice that takes the total one past 2,147,483,647', '9999*9999*21+9999*4790+8405+6d6=6x2', 'The total could be too large'],
  ])('refuses %s', (_name, expression, message) => {
    expect(() => rollDice(expression)).toThrow(new DiceParserError(message));
    expect(() => parseDiceExpression(expression)).toThrow(new DiceParserError(message));
  });

  it.each([
    ['100 dice counting', '100d1>=1', 100],
    ['100 dice across a count and a sum', '50d1>=1 + 50d1', 100],
    ['a count of a face that would pass 2,147,483,647 if it counted twice', '100d6=6 * 9999 * 1074', null],
    ['a count whose top stays within 2,147,483,647 when no face counts twice', '100d1=1 * 9999 * 1074', 1073892600],
    ['the same with a threshold', '100d1>=1 * 9999 * 1074', 1073892600],
    ['the same taken away', '-100d1=1 * 9999 * 1074', -1073892600],
    ['a count that takes the total to exactly 2,147,483,647', '9999*9999*21+9999*4790+8410+6d1>=1', 2147483647],
    ['a count with a face twice that takes the total to exactly 2,147,483,647', '9999*9999*21+9999*4790+8404+6d1=1x2', 2147483647],
    ['the same face counting once, one more added', '9999*9999*21+9999*4790+8405+6d6=6', null],
  ] as const)('accepts %s', (_name, expression, total) => {
    const result = rollDice(expression);
    if (total !== null) expect(result.total).toBe(total);
    expect(parseDiceExpression(expression)).toBe(true);
  });

  it('refuses a 200-character run of the counting characters at once, with a DiceParserError', () => {
    const runs = [
      '>'.repeat(200), '='.repeat(200), ','.repeat(200), 'x2'.repeat(100), '<='.repeat(100), `6d6${'>'.repeat(197)}`, `6d6${'='.repeat(197)}`,
      `6d6=${','.repeat(196)}`, `6d6=6${'x2'.repeat(97)}`, `6d6>=${'5'.repeat(195)}`, `d1000=${'1,'.repeat(96)}1`, `6d6=${'6x2,'.repeat(49)}`,
      `6d6${'>=5'.repeat(65)}`, `${'6d6>=5+'.repeat(28)}6d6`, `6d6=${'1'.repeat(196)}`, `6d6=6${'X'.repeat(195)}`,
    ];
    const started = performance.now();
    for (const run of runs) {
      expect(run.length).toBeLessThanOrEqual(200);
      expect([run, (() => { try { rollDice(run); return 'accepted'; } catch (error) { return error instanceof DiceParserError ? 'refused' : String(error); } })()])
        .toEqual([run, 'refused']);
    }
    expect(performance.now() - started).toBeLessThan(timeBudget(50));
  });
});

/** Whether an expression counts successes: only a counting term writes >, < or =. */
describe('countsSuccesses', () => {
  it.each(['6d6>=5', '6d6<=2', '10d6=2,4,6x2', '1d20 + 6d6>=5', '{pool}d6>=5', '6d6>5'])('says %j may count', (expression) => {
    expect(countsSuccesses(expression)).toBe(true);
  });

  it.each(['1d20+5', '4d6kh3', 'd20 adv', '2d6 + {grit}', ''])('says %j does not', (expression) => {
    expect(countsSuccesses(expression)).toBe(false);
  });
});

/**
 * Random text, from a fixed seed so that a failure repeats.
 *
 * Three in ten strings are built as rolls (terms, operators, spaces, keeps,
 * counts, adv and dis) and half of those have a character or two changed;
 * the rest are noise, mostly short, since noise that rolls is short.
 * Either way only the grammar's characters and the words adv and dis appear.
 * Every string is refused with a DiceParserError or rolled, the validator
 * agrees, and an accepted roll totals a whole number the dice log can store
 * with its dice all low, all high, and in between. Each term that counts
 * comes to a whole number from 0 to its dice, or twice its dice where a face
 * counts twice, and keeps no more dice than it rolled.
 */
describe('random text', () => {
  const STRINGS = 20_000;
  const LONGEST = 220;
  const PIECES = [...'0123456789dDkhl%+-*/><= ,xX', 'adv', 'dis'];
  const SIGNS = ['+', '-', '*', '/'];
  const KEEPS = ['kh', 'kl', 'dl', 'KH'];
  // A property of Math takes about a hundred times as long to look up in a
  // Jest test as in Node, so the generator holds its own references.
  const { floor, imul } = Math;

  /** Numbers in [0, 1) from a 32-bit seed, the same sequence every run. */
  const seeded = (seed: number): (() => number) => {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = imul(t ^ (t >>> 15), t | 1);
      t ^= t + imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  const text = seeded(0x5eed);
  const below = (n: number): number => floor(text() * n);
  const pick = <T,>(items: readonly T[]): T => items[below(items.length)];

  const noise = (): string => {
    const length = 1 + below(1 + below(LONGEST));
    let built = '';
    for (;;) {
      const piece = pick(PIECES);
      if (built.length + piece.length > length) return built;
      built += piece;
    }
  };

  const term = (): string => {
    const kind = text();
    if (kind < 0.3) return String(text() < 0.95 ? below(30) : below(12000));
    if (kind < 0.35) return pick(['adv', 'dis', 'ADV']);
    const count = text() < 0.2 ? '' : String(text() < 0.85 ? below(12) : below(130));
    const sides = text() < 0.1 ? '%' : String(text() < 0.9 ? pick([2, 4, 6, 8, 10, 12, 20, 100]) : below(1100));
    const keep = text() < 0.2 ? pick(KEEPS) + String(below(6)) : '';
    return `${count}${pick(['d', 'D'])}${sides}${keep}${text() < 0.2 ? success() : ''}`;
  };

  /** A count after a dice term: >= or <= and a number, or = and faces, some counting twice. */
  const success = (): string => {
    const face = (): string => String(text() < 0.9 ? 1 + below(12) : below(1100));
    if (text() < 0.5) return pick(['>=', '<=']) + face();
    const faces: string[] = [];
    const listed = 1 + (text() < 0.9 ? below(4) : below(25));
    for (let i = 0; i < listed; i++) faces.push(face() + (text() < 0.25 ? pick(['x2', 'X2', 'x3']) : ''));
    return '=' + faces.join(',');
  };

  const space = (): string => (text() < 0.3 ? ' '.repeat(1 + below(2)) : '');

  const roll = (): string => {
    const terms = 1 + (text() < 0.95 ? below(4) : below(40));
    let built = text() < 0.1 ? pick(['-', '+']) : '';
    for (let i = 0; i < terms; i++) {
      if (i > 0) built += space() + pick(SIGNS) + space();
      built += term();
    }
    if (text() < 0.15) built += ' ' + pick(['adv', 'dis']);
    const changes = text() < 0.5 ? 0 : 1 + below(2);
    for (let i = 0; i < changes && built.length > 0; i++) {
      const at = below(built.length);
      const change = text();
      if (change < 0.33) built = built.slice(0, at) + built.slice(at + 1);
      else if (change < 0.66) built = built.slice(0, at) + pick(PIECES) + built.slice(at);
      else built = built.slice(0, at) + pick(PIECES) + built.slice(at + 1);
    }
    return built.length > LONGEST ? built.slice(0, LONGEST) : built;
  };

  /** A counting term's total is a whole number within its range, and it keeps no more dice than it rolled. */
  const countWithinRange = (term: DiceRoll): boolean => {
    const thrown = term.results?.length ?? 0;
    const top = thrown * (term.faces?.some((face) => face.counts === 2) ? 2 : 1);
    const total = term.total ?? -1;
    return Number.isInteger(total) && total >= 0 && total <= top && (term.kept?.length ?? 0) <= thrown && thrown === term.count;
  };

  const verdict = (attempt: () => unknown): 'accepted' | 'refused' | Error => {
    try {
      attempt();
      return 'accepted';
    } catch (error) {
      if (error instanceof DiceParserError) return 'refused';
      return error instanceof Error ? error : new Error(String(error));
    }
  };

  it('refuses or rolls 20,000 strings within every limit', () => {
    const dice = seeded(0xd1ce);
    let die: () => number = dice;
    const random = jest.spyOn(Math, 'random').mockImplementation(() => die());
    const failures: string[] = [];
    let accepted = 0;
    let acceptedCounting = 0;
    const started = performance.now();

    try {
      for (let n = 0; n < STRINGS; n++) {
        const expression = text() < 0.3 ? roll() : noise();
        const byRoller = verdict(() => rollDice(expression));
        const byValidator = verdict(() => parseDiceExpression(expression));
        const thrown = [byRoller, byValidator].find((outcome): outcome is Error => outcome instanceof Error);
        if (thrown !== undefined) {
          failures.push(`${JSON.stringify(expression)} threw ${thrown.name}: ${thrown.message}`);
          continue;
        }
        if (byRoller !== byValidator) {
          failures.push(`${JSON.stringify(expression)} roller ${byRoller}, validator ${byValidator}`);
          continue;
        }
        if (byRoller === 'refused') continue;

        accepted += 1;
        if (countsSuccesses(expression)) acceptedCounting += 1;
        for (let r = 0; r < 20; r++) {
          die = r === 0 ? () => 0 : r === 1 ? () => 1 - 2 ** -53 : dice;
          const result = rollDice(expression);
          if (!Number.isInteger(result.total) || result.total < -2147483648 || result.total > 2147483647) {
            failures.push(`${JSON.stringify(expression)} totalled ${result.total}`);
          }
          if (diceThrown(result) > 100) {
            failures.push(`${JSON.stringify(expression)} rolled ${diceThrown(result)} dice`);
          }
          const counts = result.rolls.filter((term) => term.compare !== undefined);
          if (countsSuccesses(expression) !== counts.length > 0) {
            failures.push(`${JSON.stringify(expression)} counts ${counts.length} terms, countsSuccesses says ${countsSuccesses(expression)}`);
          }
          for (const term of counts) {
            if (!countWithinRange(term)) failures.push(`${JSON.stringify(expression)} counted ${JSON.stringify(term)}`);
          }
        }
        die = dice;
        random.mockClear(); // the spy would otherwise keep every call it has seen
      }
    } finally {
      random.mockRestore();
    }

    expect(failures.slice(0, 10)).toEqual([]);
    expect(accepted).toBeGreaterThanOrEqual(300);
    expect(acceptedCounting).toBeGreaterThanOrEqual(150);
    expect(performance.now() - started).toBeLessThan(timeBudget(2000));
  });
});

describe('a list of faces is not a range', () => {
  const ONE_BY_ONE = 'Faces after = are listed one by one, as in "6d6=4,5,6"';

  it.each(['6d6=4-6', '6d6=2,4-6', '6d6=1-3', '5d10=8-10', '1d20 + 6d6=4-6', '6D6=2,4-06'])('refuses %s', (expression) => {
    expect(() => rollDice(expression)).toThrow(new DiceParserError(ONE_BY_ONE));
    expect(() => parseDiceExpression(expression)).toThrow(DiceParserError);
  });

  it.each(['6d6=2,4 - 6', '6d6=2,4 -6', '6d6=6x2-1', '6d6>=5-1', '6d6=4-d6', '6d6=4+6', '2d6-1'])('still rolls %s', (expression) => {
    expect(parseDiceExpression(expression)).toBe(true);
  });
});

describe('letters that only look like the grammar\'s', () => {
  it.each(['4d6\u212ah3', '2d20\u212aH1', '2d20\u212al1'])('refuses %j, a Kelvin sign for k', (expression) => {
    expect(() => rollDice(expression)).toThrow(DiceParserError);
    expect(() => parseDiceExpression(expression)).toThrow(DiceParserError);
  });
});

describe('white space inside a count', () => {
  const SPACES = ['\t', '\n', '\u00a0', '\u3000', '\u2028', '\ufeff'];
  const SPLIT = SPACES.flatMap((space) => [`6d6${space}>=5`, `6d6>=${space}5`, `6d6=2,${space}4`, `6d6=6${space}x2`]);

  it.each(SPLIT)('refuses %j', (expression) => {
    expect(() => rollDice(expression)).toThrow(DiceParserError);
    expect(() => parseDiceExpression(expression)).toThrow(DiceParserError);
  });
});
