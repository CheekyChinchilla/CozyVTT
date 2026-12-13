/**
 * Dice Parser Unit Tests
 * Tests for the dice expression parser
 */

import { rollDice, parseDiceExpression, DiceParserError } from './dice-parser';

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
    ['a comparison sign between terms', '1d2 ≥ 1', 'Missing an operator between "1d2" and "≥"'],
    ['a comparison sign inside a term', '1d2≥1', 'Invalid dice notation: 1d2≥1'],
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
 * Random text, from a fixed seed so that a failure repeats.
 *
 * Three in ten strings are built as rolls (terms, operators, spaces, keeps,
 * adv and dis) and half of those have a character or two changed; the rest
 * are noise, mostly short, since noise that rolls is short.
 * Either way only the grammar's characters and the words adv and dis appear.
 * Every string is refused with a DiceParserError or rolled, the validator
 * agrees, and an accepted roll totals a whole number the dice log can store
 * with its dice all low, all high, and in between.
 */
describe('random text', () => {
  const STRINGS = 20_000;
  const LONGEST = 220;
  const PIECES = [...'0123456789dDkhl%+-*/><= ', 'adv', 'dis'];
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
    return `${count}${pick(['d', 'D'])}${sides}${keep}`;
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
        for (let r = 0; r < 20; r++) {
          die = r === 0 ? () => 0 : r === 1 ? () => 1 - 2 ** -53 : dice;
          const result = rollDice(expression);
          if (!Number.isInteger(result.total) || result.total < -2147483648 || result.total > 2147483647) {
            failures.push(`${JSON.stringify(expression)} totalled ${result.total}`);
          }
          if (diceThrown(result) > 100) {
            failures.push(`${JSON.stringify(expression)} rolled ${diceThrown(result)} dice`);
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
  });
});
