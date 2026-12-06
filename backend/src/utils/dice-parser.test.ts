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
