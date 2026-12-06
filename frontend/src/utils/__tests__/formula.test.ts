import { describe, it, expect } from 'vitest';
import {
  FORMULA_LIMITS, FORMULA_WORDS, evaluateFormula, formulaMayBeNumber, formulaMayBeText, formulaReferences, isFormula, orderFormulas, parseFormula,
} from '../formula';
import type { Formula, FormulaScope, FormulaValue } from '../formula';
import { timeBudget } from '../../__tests__/helpers/timeBudget';

/**
 * The formula evaluator reads text a stranger wrote: a game system package's
 * computed fields. These hold what it accepts, what it refuses and where, and
 * that nothing it is given makes it throw, loop or read a property by a name
 * from the input.
 *
 * The frontend's copy of this file is the same text under one line importing
 * Vitest (keepInStep.test.ts), so both copies of formula.ts answer to the
 * same tests.
 */

function parsed(source: string): Formula {
  const result = parseFormula(source);
  if (!result.ok) throw new Error(`${JSON.stringify(source)} was refused at ${result.position}: ${result.reason}`);
  return result.formula;
}

function refusal(source: string): { reason: string; position: number } {
  const result = parseFormula(source);
  if (result.ok) throw new Error(`${JSON.stringify(source)} was accepted`);
  return { reason: result.reason, position: result.position };
}

type LookupRow = [number, number, FormulaValue];

/** A scope over a sheet's values and a package's lookup tables, both held in Maps. */
function scopeOver(values: [string, FormulaValue][], tables: [string, LookupRow[]][] = []): FormulaScope {
  const fields = new Map(values);
  const lookups = new Map(tables);
  return {
    value: (reference) => fields.get(reference) ?? null,
    lookup: (table, value) => {
      const row = (lookups.get(table) ?? []).find(([low, high]) => value >= low && value <= high);
      return row === undefined ? null : row[2];
    },
  };
}

/** An invented character: the sheet the examples below are worked out over. */
const sheet = scopeOver(
  [
    ['brawn', 14], ['wits', 9], ['level', 3], ['hp.current', 7], ['hp.max', 20], ['skills.climb.value', 45],
    ['armoured', true], ['calm', false], ['rank', 'Warden'], ['min', 1], ['max', 2],
  ],
  [
    ['wound_table', [[0, 4, 'Scratch'], [5, 9, 'Wound'], [10, 99, 'Grievous']]],
    ['bonus_by_level', [[1, 4, 2], [5, 8, 3]]],
  ],
);

const worth = (source: string, scope: FormulaScope = sheet): FormulaValue => evaluateFormula(parsed(source), scope);

/** Does every formula in `order` come after each formula it reads? */
function eachAfterWhatItReads(order: readonly string[], given: ReadonlyMap<string, Formula>): boolean {
  const place = new Map(order.map((id, index): [string, number] => [id, index]));
  return order.every((id) => {
    const formula = given.get(id);
    if (formula === undefined) return false;
    return formulaReferences(formula).fields.every((field) => {
      const read = place.get(field);
      return read === undefined || read < (place.get(id) ?? -1);
    });
  });
}

/** Does each formula of `cycle` read the next, and the last the first? */
function eachReadsTheNext(cycle: readonly string[], given: ReadonlyMap<string, Formula>): boolean {
  return cycle.length > 0 && cycle.every((key, index) => {
    const formula = given.get(key);
    return formula !== undefined && formulaReferences(formula).fields.includes(cycle[(index + 1) % cycle.length]);
  });
}

const EMPTY = 'The formula is empty';
const TOO_LONG = 'A formula is at most 500 characters';
const TOO_MANY = 'A formula is at most 100 numbers, names and signs';
const TOO_DEEP = 'Brackets, functions and leading signs nest at most 20 deep';
const STRAY = 'This character is not part of a formula';
const TEXT = 'Text cannot be written in a formula';
const DOT = 'A dot belongs inside a number or a name; a value has no parts to read';
const NAME = 'A name is lower-case letters, digits and underscores, and starts with a letter';
const PARTS = 'A name has at most three parts, joined by dots';
const NUMBER = 'The number is too large';
const ASSIGN = 'A single = is not part of a formula; == compares';
const UNKNOWN_FUNCTION = 'This is not a function a formula can call';
const TABLE = 'The first value of lookup is the bare name of a table';
const VALUE = 'A number, a name, a function or an opening bracket belongs here';
const END = 'The formula should end here, or go on with a sign such as + or <';
const CLOSE = 'A closing bracket belongs here';
const COMMA_OR_CLOSE = 'A comma or a closing bracket belongs here';
const UNMATCHED = 'This closing bracket has no opening one';
const CHAINED = 'Comparisons do not chain; join two with and';
const NOT_TEXT = 'A formula is written as text';

describe('the formula limits', () => {
  it('are 500 characters, 100 tokens and 20 levels', () => {
    expect(FORMULA_LIMITS).toEqual({ length: 500, tokens: 100, depth: 20 });
    expect(Object.isFrozen(FORMULA_LIMITS)).toBe(true);
  });
});

describe('parseFormula', () => {
  it.each([
    '7', '2.5', 'brawn', 'hp.current', 'skills.climb.value', 'a1_b2',
    'floor((brawn - 10) / 2)', '1+2*3', ' 1 +\t2\n* 3\r\n', 'min (1, 2)',
    'if(brawn >= 10 and not calm, lookup(wound_table, brawn), -1)',
    'a < b', 'a <= b', 'a > b', 'a >= b', 'a == b', 'a != b', 'a % b',
  ])('accepts %j', (source) => {
    const result = parseFormula(source);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.formula.source).toBe(source);
      expect(Object.isFrozen(result.formula)).toBe(true);
    }
  });

  it('accepts a formula at each limit', () => {
    expect(parseFormula('a'.repeat(500)).ok).toBe(true);
    expect(parseFormula(`-1${'+1'.repeat(49)}`).ok).toBe(true);
    expect(parseFormula(`${'('.repeat(20)}1${')'.repeat(20)}`).ok).toBe(true);
    expect(parseFormula(`${'-'.repeat(20)}1`).ok).toBe(true);
    expect(parseFormula(`${'not '.repeat(20)}1`).ok).toBe(true);
    expect(parseFormula(`${'abs('.repeat(20)}1${')'.repeat(20)}`).ok).toBe(true);
  });

  describe('refuses, with the place and the reason', () => {
    const cases: [string, string, number, string][] = [
      ['an empty formula', '', 0, EMPTY],
      ['a formula of spaces', ' \t\n ', 0, EMPTY],
      ['one too long', 'a'.repeat(501), 500, TOO_LONG],
      ['one far too long', '('.repeat(100000), 500, TOO_LONG],
      ['one with too many tokens', `-1${'+1'.repeat(50)}`, 100, TOO_MANY],
      ['brackets too deep', `${'('.repeat(21)}1${')'.repeat(21)}`, 20, TOO_DEEP],
      ['minus signs too deep', `${'-'.repeat(21)}1`, 20, TOO_DEEP],
      ['nots too deep', `${'not '.repeat(21)}1`, 80, TOO_DEEP],
      ['functions too deep', `${'abs('.repeat(21)}1${')'.repeat(21)}`, 83, TOO_DEEP],
      ['a mix too deep', `${'-('.repeat(10)}abs(1${')'.repeat(11)}`, 23, TOO_DEEP],

      ['an unknown function', 'sqrt(4)', 0, UNKNOWN_FUNCTION],
      ['an unknown function inside', '1 + pow(2, 3)', 4, UNKNOWN_FUNCTION],
      ['a call of an object member\'s name', 'constructor(1)', 0, UNKNOWN_FUNCTION],
      ['a call of a dotted name', 'hp.max(1)', 0, UNKNOWN_FUNCTION],
      ['a call of a keyword-like name', 'eval(1)', 0, UNKNOWN_FUNCTION],

      ['floor with nothing', 'floor()', 0, 'floor takes 1 value'],
      ['floor with two', 'floor(1, 2)', 0, 'floor takes 1 value'],
      ['ceil with two', '1 + ceil(1, 2)', 4, 'ceil takes 1 value'],
      ['round with nothing', 'round()', 0, 'round takes 1 value'],
      ['abs with three', 'abs(1, 2, 3)', 0, 'abs takes 1 value'],
      ['min with one', 'min(1)', 0, 'min takes 2 or more values'],
      ['max with nothing', 'max()', 0, 'max takes 2 or more values'],
      ['clamp with two', 'clamp(1, 2)', 0, 'clamp takes 3 values'],
      ['if with two', 'if(1, 2)', 0, 'if takes 3 values'],
      ['if with four', 'if(1, 2, 3, 4)', 0, 'if takes 3 values'],
      ['lookup with one', 'lookup(wound_table)', 0, 'lookup takes 2 values'],
      ['lookup with three', 'lookup(wound_table, 1, 2)', 0, 'lookup takes 2 values'],
      ['lookup with nothing', 'lookup()', 0, 'lookup takes 2 values'],

      ['a stray character', '1 + $', 4, STRAY],
      ['a semicolon', 'a ; b', 2, STRAY],
      ['a bare exclamation mark', '1 ! 2', 2, STRAY],
      ['a power sign', '2 ^ 3', 2, STRAY],
      ['a NUL', '1 + 2\u0000', 5, STRAY],
      ['a no-break space', 'a\u00a0+ 1', 1, STRAY],
      ['a form feed', '1 +\f2', 3, STRAY],
      ['a vertical tab', '1 +\v2', 3, STRAY],
      ['a brace', '{brawn}', 0, STRAY],
      ['a square bracket', 'a[0]', 1, STRAY],
      ['a letter outside ASCII', 'caf\u00e9', 3, STRAY],
      ['an ampersand', 'a && b', 2, STRAY],
      ['a backslash', '\\u0041', 0, STRAY],

      ['a string literal', '"text"', 0, TEXT],
      ['a single-quoted one', "'text'", 0, TEXT],
      ['a backtick', '`text`', 0, TEXT],
      ['a string inside a call', 'if(a, "x", 1)', 6, TEXT],

      ['member access on brackets', '(a).b', 3, DOT],
      ['member access on a call', 'min(1, 2).x', 9, DOT],
      ['a name ending in a dot', 'a.', 1, DOT],
      ['two dots', 'a..b', 1, DOT],
      ['a dot between spaces', 'a . b', 2, DOT],
      ['a number starting with a dot', '.5', 0, DOT],
      ['a number ending in a dot', '1.', 1, DOT],
      ['a part read off a number', '1.x', 1, DOT],
      ['a fourth part', 'a.b.c.d', 5, PARTS],

      ['a name with a capital', 'Brawn', 0, NAME],
      ['a name starting with an underscore', '__proto__', 0, NAME],
      ['a camel-case member name', 'toString', 0, NAME],
      ['another', 'hasOwnProperty', 0, NAME],
      ['a part with a capital', 'a.B', 2, NAME],
      ['a part starting with a digit', 'a.1', 2, NAME],
      ['a part starting with an underscore', 'a.__proto__', 2, NAME],

      ['a number too large to hold', '9'.repeat(400), 0, NUMBER],
      ['an exponent', '1e5', 1, END],
      ['a dice string', '2d6', 1, END],
      ['a hexadecimal number', '0x10', 1, END],

      ['an assignment', 'a = 1', 2, ASSIGN],
      ['an arrow', 'x => 1', 2, ASSIGN],

      ['a sign with nothing after it', '1 +', 3, VALUE],
      ['a sign with nothing before it', '* 2', 0, VALUE],
      ['a plus sign before a value', '+1', 0, VALUE],
      ['empty brackets', '()', 1, VALUE],
      ['a comma with nothing after it', 'min(1,)', 6, VALUE],
      ['not inside a sum', '1 + not a', 4, VALUE],
      ['and alone', 'and', 0, VALUE],
      ['a bracket not closed', '(1 + 2', 6, CLOSE],
      ['a bracket closed by a comma', '(1, 2)', 2, CLOSE],
      ['a call not closed', 'min(1, 2', 8, COMMA_OR_CLOSE],
      ['values with no comma', 'min(1 2)', 6, COMMA_OR_CLOSE],
      ['a closing bracket alone', '1 + 2)', 5, UNMATCHED],
      ['two values side by side', '1 2', 2, END],
      ['two names side by side', 'a b', 2, END],
      ['a comma outside a call', '1, 2', 1, END],
      ['a chained comparison', '1 < 2 < 3', 6, CHAINED],
      ['a chained equality', 'a == b == c', 7, CHAINED],

      ['lookup in a number', 'lookup(1, 2)', 7, TABLE],
      ['lookup in a dotted name', 'lookup(a.b, 2)', 7, TABLE],
      ['lookup in a sum', 'lookup(a + 1, 2)', 7, TABLE],
      ['lookup in brackets', 'lookup((a), 2)', 7, TABLE],
      ['lookup not closed', 'lookup(a', 8, COMMA_OR_CLOSE],
      ['lookup with nothing after its bracket', 'lookup(', 7, TABLE],
    ];

    it.each(cases)('%s', (_name, source, position, reason) => {
      expect(refusal(source)).toEqual({ reason, position });
    });

    it('anything that is not text', () => {
      for (const value of [undefined, null, 7, {}, ['1'], Symbol('s')]) {
        expect(parseFormula(value as unknown as string)).toEqual({ ok: false, reason: NOT_TEXT, position: 0 });
      }
    });

    it('in words of its own, never the input\'s', () => {
      for (const [, source, , reason] of cases) {
        expect(reason).toMatch(/^[ -~]{1,100}$/);
        if (source.length > 3) expect(reason).not.toContain(source);
      }
      expect(refusal('\u001b[31m\r\n<script>')).toEqual({ reason: STRAY, position: 0 });
    });
  });
});

describe('isFormula', () => {
  it('is true of what parseFormula made and of nothing else', () => {
    const formula = parsed('a + 1');
    expect(isFormula(formula)).toBe(true);
    const others: unknown[] = [
      { source: 'a + 1' }, { ...formula }, Object.freeze({ source: 'a + 1' }), JSON.parse(JSON.stringify(formula)),
      Object.create(formula), undefined, null, 'a + 1', 7, true, Symbol('s'), () => formula, [formula],
    ];
    for (const other of others) expect(isFormula(other)).toBe(false);
  });

  it('and only parseFormula can type one', () => {
    // @ts-expect-error A Formula carries a mark that no object written out can have.
    const written: Formula = { source: 'a + 1' };
    expect(isFormula(written)).toBe(false);
  });
});

describe('formulaReferences', () => {
  it('lists each field and each lookup table a formula reads, once, in the order met', () => {
    const formula = parsed('floor((brawn - 10) / 2) + hp.max + brawn + lookup(wound_table, skills.climb.value) + lookup(wound_table, 1)');
    expect(formulaReferences(formula)).toEqual({
      fields: ['brawn', 'hp.max', 'skills.climb.value'],
      lookups: ['wound_table'],
    });
  });

  it('counts a function\'s name as a field wherever it is not called', () => {
    expect(formulaReferences(parsed('min(min, max) + if + lookup'))).toEqual({ fields: ['min', 'max', 'if', 'lookup'], lookups: [] });
  });

  it('counts a table and a field of one name apart', () => {
    expect(formulaReferences(parsed('lookup(rank, rank)'))).toEqual({ fields: ['rank'], lookups: ['rank'] });
  });

  it('gives lists that cannot be changed', () => {
    const { fields, lookups } = formulaReferences(parsed('a + lookup(t, b)'));
    expect(Object.isFrozen(fields)).toBe(true);
    expect(Object.isFrozen(lookups)).toBe(true);
  });

  it('finds nothing in a formula parseFormula did not make', () => {
    expect(formulaReferences({ source: 'a + b' } as Formula)).toEqual({ fields: [], lookups: [] });
    expect(formulaReferences(JSON.parse(JSON.stringify(parsed('a + b'))) as Formula)).toEqual({ fields: [], lookups: [] });
    expect(formulaReferences(undefined as unknown as Formula)).toEqual({ fields: [], lookups: [] });
  });
});

describe('evaluateFormula', () => {
  describe('works out each operator and function', () => {
    it.each<[string, FormulaValue]>([
      ['7', 7], ['2.5', 2.5], ['007', 7], ['0', 0],
      ['brawn', 14], ['hp.current', 7], ['skills.climb.value', 45], ['armoured', true], ['rank', 'Warden'],

      ['1 + 2', 3], ['7 - 10', -3], ['6 * 7', 42], ['7 / 2', 3.5], ['7 % 3', 1], ['-7 % 3', -1], ['7 % -3', 1], ['7.5 % 2', 1.5],
      ['-brawn', -14], ['- -3', 3], ['--3', 3], ['2 * -3', -6], ['2 - -3', 5], ['-0', 0], ['0 * -1', 0], ['-(0)', 0],
      ['(1 + 2) * 3', 9], ['((7))', 7],

      ['1 < 2', true], ['2 < 2', false], ['2 <= 2', true], ['3 <= 2', false],
      ['3 > 2', true], ['2 > 2', false], ['2 >= 2', true], ['2 >= 3', false],
      ['2 == 2', true], ['2 == 3', false], ['2 != 3', true], ['2 != 2', false],
      ['armoured == calm', false], ['armoured != calm', true], ['calm == calm', true],

      ['armoured and calm', false], ['armoured and armoured', true], ['armoured or calm', true], ['calm or calm', false],
      ['not calm', true], ['not armoured', false], ['not 0', true], ['not 5', false],
      ['1 and 2', true], ['1 and 0', false], ['0 or 0', false], ['0 or -1', true],

      ['if(brawn > 10, 1, 2)', 1], ['if(calm, 1, 2)', 2], ['if(0, 1, 2)', 2], ['if(-1, 1, 2)', 1],
      ['if(armoured, rank, 0)', 'Warden'], ['if(armoured, calm, 0)', false],

      ['min(3, 1, 2)', 1], ['max(3, 1, 2)', 3], ['min(brawn, wits)', 9], ['max(-1, -2)', -1],
      ['min(4, 3, 2, 1)', 1], ['min(3, 4, 1, 2)', 1], ['min(1, 2, 3, 4, 0)', 0],
      ['max(1, 2, 3, 4)', 4], ['max(1, 4, 2, 3)', 4], ['max(5, 1, 2, 3, 4)', 5],
      ['floor(2.7)', 2], ['floor(-2.5)', -3], ['ceil(2.1)', 3], ['ceil(-2.5)', -2],
      ['round(2.5)', 3], ['round(2.4)', 2], ['round(-2.5)', -3], ['round(-2.4)', -2], ['round(-0.4)', 0],
      ['abs(-4)', 4], ['abs(4)', 4],
      ['clamp(15, 1, 10)', 10], ['clamp(-5, 1, 10)', 1], ['clamp(5, 1, 10)', 5], ['clamp(5, 5, 5)', 5],
      ['floor((brawn - 10) / 2)', 2], ['floor((wits - 10) / 2)', -1],

      ['lookup(wound_table, 7)', 'Wound'], ['lookup(wound_table, hp.current + 3)', 'Grievous'],
      ['lookup(bonus_by_level, level)', 2], ['lookup(bonus_by_level, level) + 1', 3],
      ['min(min, max)', 1],
    ])('%s is %j', (source, expected) => {
      expect(worth(source)).toBe(expected);
    });
  });

  describe('keeps precedence and associativity', () => {
    it.each<[string, FormulaValue]>([
      ['1 + 2 * 3', 7], ['2 * 3 + 1', 7], ['2 + 10 % 4', 4], ['1 - 6 / 3', -1],
      ['10 - 4 - 3', 3], ['100 / 10 / 5', 2], ['20 % 7 % 4', 2], ['2 * 6 / 4', 3], ['8 / 4 * 2', 4],
      ['-2 * 3', -6], ['-(2 + 3)', -5], ['-2 - -2', 0], ['2 * (3 + 4)', 14],
      ['1 + 2 < 4', true], ['4 < 1 + 2', false], ['2 * 2 == 4', true],
      ['not 1 < 2', false], ['not 2 < 1', true],
      ['1 < 2 and 3 < 4', true], ['1 < 2 and 4 < 3', false],
      ['not armoured or armoured', true], ['not (armoured or armoured)', false],
      ['not calm and calm', false], ['not (calm and calm)', true],
      ['calm and calm or armoured', true], ['calm and (calm or armoured)', false],
      ['armoured or calm and calm', true], ['(armoured or calm) and calm', false],
      ['not not armoured', true],
    ])('%s is %j', (source, expected) => {
      expect(worth(source)).toBe(expected);
    });
  });

  describe('gives null and does not throw', () => {
    it.each([
      ['division by zero', '1 / 0'],
      ['division by a zero worked out', 'brawn / (wits - 9)'],
      ['a remainder by zero', '1 % 0'],
      ['zero by zero', '0 / 0'],
      ['overflow', `${'9'.repeat(200)} * ${'9'.repeat(200)}`],
      ['overflow by a doubling', `${'9'.repeat(308)} * 2`],
      ['overflow below zero', `-${'9'.repeat(308)} * 2`],
      ['a missing value', 'missing'],
      ['a missing value in a sum', 'missing + 1'],
      ['a missing part', 'hp.missing'],
      ['a null carried through', 'floor(1 / 0) + 1'],
      ['arithmetic on a boolean', 'armoured + 1'],
      ['arithmetic on a text', 'rank + 1'],
      ['a text multiplied', '2 * rank'],
      ['a boolean negated', '-armoured'],
      ['a text negated', '-rank'],
      ['a text compared', 'rank < 1'],
      ['two texts set equal', 'rank == rank'],
      ['two texts set unequal', 'rank != rank'],
      ['a boolean ordered', 'armoured < 1'],
      ['two booleans ordered with <', 'calm < armoured'],
      ['two booleans ordered with <=', 'calm <= armoured'],
      ['two booleans ordered with >', 'armoured > calm'],
      ['two booleans ordered with >=', 'armoured >= armoured'],
      ['a boolean set equal to a number', 'armoured == 1'],
      ['a missing value set equal', 'missing == missing'],
      ['a text as a condition', 'if(rank, 1, 2)'],
      ['a missing condition', 'if(missing, 1, 2)'],
      ['not of a text', 'not rank'],
      ['and of a text', 'armoured and rank'],
      ['a missing value before and', 'missing and armoured'],
      ['a missing value after or', 'calm or missing'],
      ['a boolean in min', 'min(1, armoured)'],
      ['a text in floor', 'floor(rank)'],
      ['a missing value in max', 'max(1, missing)'],
      ['clamp with its bounds crossed', 'clamp(5, 10, 1)'],
      ['a lookup outside every row', 'lookup(wound_table, 100)'],
      ['a lookup in a table that is not there', 'lookup(nowhere, 1)'],
      ['a lookup of a boolean', 'lookup(wound_table, armoured)'],
      ['a lookup of a text', 'lookup(wound_table, rank)'],
      ['a lookup of a missing value', 'lookup(wound_table, missing)'],
      ['arithmetic on a lookup\'s text', 'lookup(wound_table, 7) + 1'],
    ])('for %s', (_name, source) => {
      expect(worth(source)).toBeNull();
    });

    it('for whatever a scope answers that is no value', () => {
      const answers: unknown[] = [undefined, NaN, Infinity, -Infinity, {}, [], () => 1, Symbol('s'), 10n, new Date(0)];
      for (const answer of answers) {
        const scope = { value: () => answer, lookup: () => answer } as unknown as FormulaScope;
        expect(worth('a', scope)).toBeNull();
        expect(worth('a + 1', scope)).toBeNull();
        expect(worth('lookup(t, 1)', scope)).toBeNull();
        expect(worth('if(a, 1, 2)', scope)).toBeNull();
      }
    });

    it('for a scope that throws', () => {
      const scope: FormulaScope = {
        value: () => { throw new Error('no such field'); },
        lookup: () => { throw new RangeError('no such table'); },
      };
      expect(worth('a', scope)).toBeNull();
      expect(worth('1 + a', scope)).toBeNull();
      expect(worth('lookup(t, 1)', scope)).toBeNull();
      expect(worth('if(1, 2, a)', scope)).toBe(2);
    });

    it('for a scope that throws what is no error', () => {
      for (const thrown of [null, undefined, 0, '', 'text', {}]) {
        const scope: FormulaScope = {
          value: () => { throw thrown; },
          lookup: () => { throw thrown; },
        };
        expect(worth('a', scope)).toBeNull();
        expect(worth('a + 1', scope)).toBeNull();
        expect(worth('lookup(t, 1)', scope)).toBeNull();
      }
    });

    it('for a scope that is not one', () => {
      for (const scope of [undefined, null, {}, { value: 7, lookup: 'x' }]) {
        expect(evaluateFormula(parsed('a + lookup(t, 1)'), scope as unknown as FormulaScope)).toBeNull();
        expect(evaluateFormula(parsed('1 + 1'), scope as unknown as FormulaScope)).toBe(2);
      }
    });

    it('for a formula parseFormula did not make', () => {
      const forged = [{ source: '1 + 1' }, JSON.parse(JSON.stringify(parsed('1 + 1'))), undefined, null, 'brawn', 7];
      for (const formula of forged) {
        expect(evaluateFormula(formula as unknown as Formula, sheet)).toBeNull();
      }
    });

    it('and turns a negative zero from a scope into zero', () => {
      expect(worth('a', scopeOver([['a', -0]]))).toBe(0);
    });
  });

  it('and and or stop at the side that settles them', () => {
    expect(worth('calm and missing')).toBe(false);
    expect(worth('armoured or missing')).toBe(true);
    expect(worth('0 and 1 / 0')).toBe(false);
    expect(worth('1 or 1 / 0')).toBe(true);
  });

  it('and and or are settled by either side, the left worked out first', () => {
    expect(worth('missing or 1')).toBe(true);
    expect(worth('missing and 0')).toBe(false);
    expect(worth('rank or armoured')).toBe(true);
    expect(worth('rank and calm')).toBe(false);
    expect(worth('1 / 0 or armoured')).toBe(true);
    expect(worth('missing and armoured')).toBeNull();
    expect(worth('missing or calm')).toBeNull();
    expect(worth('missing or missing')).toBeNull();
    expect(worth('rank and rank')).toBeNull();

    const asked: string[] = [];
    const scope: FormulaScope = {
      value: (reference) => {
        asked.push(reference);
        return sheet.value(reference);
      },
      lookup: () => null,
    };
    expect(worth('armoured or brawn', scope)).toBe(true);
    expect(worth('calm and brawn', scope)).toBe(false);
    expect(worth('missing or armoured', scope)).toBe(true);
    expect(worth('missing and calm', scope)).toBe(false);
    expect(asked).toEqual(['armoured', 'calm', 'missing', 'armoured', 'missing', 'calm']);
  });

  it('if does not evaluate the branch it skips', () => {
    const asked: string[] = [];
    const scope: FormulaScope = {
      value: (reference) => {
        asked.push(reference);
        return sheet.value(reference);
      },
      lookup: (table, value) => {
        asked.push(`lookup ${table}`);
        return sheet.lookup(table, value);
      },
    };
    expect(worth('if(armoured, brawn, wits)', scope)).toBe(14);
    expect(worth('if(calm, lookup(wound_table, 1), level)', scope)).toBe(3);
    expect(asked).toEqual(['armoured', 'brawn', 'calm', 'level']);
    expect(worth('if(brawn > 10, 1, 1 / 0)')).toBe(1);
    expect(worth('if(brawn > 10, 1 / 0, 1)')).toBeNull();
  });

  describe('treats a name that an object also has as a plain reference', () => {
    const names = ['constructor', 'prototype', 'valueof', 'tostring', 'hasownproperty', 'length', 'name', 'apply', 'call', 'bind', 'then'];

    it.each(names)('%s is what the scope says it is', (name) => {
      expect(worth(name, scopeOver([[name, 3]]))).toBe(3);
      expect(worth(`${name} + 1`, scopeOver([]))).toBeNull();
      expect(worth(`a.${name}.${name}`, scopeOver([[`a.${name}.${name}`, 4]]))).toBe(4);
      expect(worth(`lookup(${name}, 1)`, scopeOver([], [[name, [[1, 1, 5]]]]))).toBe(5);
      expect(worth(`lookup(${name}, 1)`, scopeOver([]))).toBeNull();
      expect(formulaReferences(parsed(`${name} + lookup(${name}, 1)`))).toEqual({ fields: [name], lookups: [name] });
    });

    it.each(['__proto__', 'toString', 'hasOwnProperty', 'valueOf', '__defineGetter__', 'a.__proto__', 'a.b.toString'])('%s is refused as a name', (name) => {
      expect(refusal(name).reason).toBe(NAME);
      expect(refusal(`${name}(1)`).reason).toBe(NAME);
    });

    it('and the scope is asked with the reference as text, nothing else', () => {
      const seen: unknown[][] = [];
      const scope: FormulaScope = {
        value: (...given: unknown[]) => {
          seen.push(given);
          return 1;
        },
        lookup: (...given: unknown[]) => {
          seen.push(given);
          return 1;
        },
      };
      worth('constructor + a.b.c + lookup(prototype, 2 + 3)', scope);
      expect(seen).toEqual([['constructor'], ['a.b.c'], ['prototype', 5]]);
    });
  });
});

describe('the words a formula keeps', () => {
  it('are and, or and not, which no reference can be', () => {
    expect([...FORMULA_WORDS]).toEqual(['and', 'or', 'not']);
    expect(Object.isFrozen(FORMULA_WORDS)).toBe(true);
    for (const word of FORMULA_WORDS) {
      expect(parseFormula(word).ok).toBe(false);
      expect(formulaReferences(parsed(`${word}x + x${word} + a.${word}`)).fields).toEqual([`${word}x`, `x${word}`, `a.${word}`]);
    }
  });

  it('do not include the functions, whose names are references where no bracket follows', () => {
    for (const name of ['if', 'min', 'max', 'floor', 'ceil', 'round', 'abs', 'clamp', 'lookup']) {
      expect(FORMULA_WORDS).not.toContain(name);
      expect(formulaReferences(parsed(`${name} + 1`)).fields).toEqual([name]);
    }
  });
});

describe('formulaMayBeText', () => {
  /** Whether a formula may come to text when the named fields and tables may. */
  const mayBeText = (source: string, fields: string[] = [], lookups: string[] = []): boolean =>
    formulaMayBeText(parsed(source), { field: (reference) => fields.includes(reference), lookup: (table) => lookups.includes(table) });

  it.each([
    ['7', false],
    ['grit', false],
    ['grit + level', false],
    ['lookup(ranks, grit)', false],
    ['if(grit > 3, 1, 2)', false],
    ['min(grit, 4)', false],
  ])('%s cannot, when nothing it reads can', (source, expected) => {
    expect(mayBeText(source)).toBe(expected);
  });

  it.each([
    ['level', true],
    ['(level)', true],
    ['lookup(names, grit)', true],
    ['if(grit > 3, level, 2)', true],
    ['if(grit > 3, 2, lookup(names, grit))', true],
    ['if(a, if(b, 1, if(c, 2, level)), 3)', true],
    // Text gives null in arithmetic, a comparison, a condition and a function, so none of these can.
    ['level + 1', false],
    ['-level', false],
    ['not level', false],
    ['level == 1', false],
    ['level and grit', false],
    ['floor(level)', false],
    ['min(level, lookup(names, grit))', false],
    ['if(level, 1, 2)', false],
    ['if(lookup(names, grit), 1, 2)', false],
    ['lookup(ranks, lookup(names, grit))', false],
    ['lookup(ranks, level)', false],
  ])('%s, when level and the table names may be text: %s', (source, expected) => {
    expect(mayBeText(source, ['level'], ['names'])).toBe(expected);
  });

  it('asks about each reference and table as it is written', () => {
    const asked: string[] = [];
    formulaMayBeText(parsed('if(a, hp.current, if(b, skills.climb.value, lookup(constructor, c)))'), {
      field: (reference) => { asked.push(`field ${reference}`); return false; },
      lookup: (table) => { asked.push(`lookup ${table}`); return false; },
    });
    expect(asked).toEqual(['field hp.current', 'field skills.climb.value', 'lookup constructor']);
  });

  it('takes an answer that throws, or is no boolean, as text, and does not throw', () => {
    const throws = () => { throw new Error('no'); };
    expect(formulaMayBeText(parsed('level'), { field: throws, lookup: throws })).toBe(true);
    expect(formulaMayBeText(parsed('lookup(names, 1)'), { field: throws, lookup: throws })).toBe(true);
    expect(formulaMayBeText(parsed('level + 1'), { field: throws, lookup: throws })).toBe(false);
    const odd = { field: () => 'yes', lookup: () => 1 } as unknown as Parameters<typeof formulaMayBeText>[1];
    expect(formulaMayBeText(parsed('level'), odd)).toBe(true);
    expect(formulaMayBeText(parsed('level'), null as unknown as Parameters<typeof formulaMayBeText>[1])).toBe(true);
    expect(formulaMayBeText(parsed('1'), null as unknown as Parameters<typeof formulaMayBeText>[1])).toBe(false);
  });

  it('answers false for what is no formula', () => {
    const always = { field: () => true, lookup: () => true };
    for (const odd of [null, undefined, 'level', 7, {}, { source: 'level' }, { ...parsed('level') }]) {
      expect(formulaMayBeText(odd as unknown as Formula, always)).toBe(false);
    }
  });

  it('answers a formula of as many tokens as one may have, nested all the way', () => {
    // Each level is seven tokens, and the name at the bottom one more.
    const levels = Math.floor((FORMULA_LIMITS.tokens - 1) / 7);
    const deep = `${'if(a, 1, '.repeat(levels)}level${')'.repeat(levels)}`;
    expect(mayBeText(deep, ['level'])).toBe(true);
    expect(mayBeText(deep)).toBe(false);
  });
});

describe('formulaMayBeNumber', () => {
  /** Whether a formula may come to a number when the named fields and tables hold no number. */
  const mayBeNumber = (source: string, notNumbers: string[] = [], notNumberTables: string[] = []): boolean =>
    formulaMayBeNumber(parsed(source), { field: (reference) => !notNumbers.includes(reference), lookup: (table) => !notNumberTables.includes(table) });

  it.each([
    ['7', true],
    ['grit', true],
    ['grit + 1', true],
    ['-grit', true],
    ['floor(grit / 2)', true],
    ['lookup(ranks, grit)', true],
    ['if(grit > 3, 1, grit > 4)', true],
    ['if(grit > 3, grit > 4, 2)', true],
    // Arithmetic on true or false gives no number, but the tree is arithmetic: it is the sheet that holds the wrong kind.
    ['veteran + 1', true],
  ])('%s may', (source, expected) => {
    expect(mayBeNumber(source, ['veteran'])).toBe(expected);
  });

  it.each([
    ['grit > 40', false],
    ['grit == 1', false],
    ['grit > 1 and knack > 1', false],
    ['grit > 1 or veteran', false],
    ['not veteran', false],
    ['(grit > 40)', false],
    ['veteran', false],
    ['if(grit > 3, veteran, grit < 2)', false],
    ['lookup(flags, grit)', false],
  ])('%s, when veteran and the table flags hold no number: cannot', (source, expected) => {
    expect(mayBeNumber(source, ['veteran'], ['flags'])).toBe(expected);
  });

  it('takes an answer that throws, or is no boolean, as a number, and does not throw', () => {
    const throws = () => { throw new Error('no'); };
    expect(formulaMayBeNumber(parsed('veteran'), { field: throws, lookup: throws })).toBe(true);
    expect(formulaMayBeNumber(parsed('grit > 1'), { field: throws, lookup: throws })).toBe(false);
    expect(formulaMayBeNumber(parsed('veteran'), null as unknown as Parameters<typeof formulaMayBeNumber>[1])).toBe(true);
  });

  it('answers true for what is no formula, which refuses nothing', () => {
    const never = { field: () => false, lookup: () => false };
    for (const odd of [null, undefined, 'grit > 1', 7, {}, { ...parsed('grit > 1') }]) {
      expect(formulaMayBeNumber(odd as unknown as Formula, never)).toBe(true);
    }
  });
});

describe('orderFormulas', () => {
  const formulas = (sources: [string, string][]): Map<string, Formula> =>
    new Map(sources.map(([id, source]): [string, Formula] => [id, parsed(source)]));

  it('orders formulas so each comes after what it reads', () => {
    const given = formulas([
      ['total', 'brawn_mod + bonus'],
      ['brawn_mod', 'floor((brawn - 10) / 2)'],
      ['bonus', 'if(brawn_mod > 0, 1, 0)'],
      ['carry', 'brawn * 5 + bonus'],
    ]);
    expect(orderFormulas(given)).toEqual({ ok: true, order: ['brawn_mod', 'bonus', 'total', 'carry'] });
  });

  it('keeps the order given where nothing reads anything', () => {
    const given = formulas([['c', 'x + 1'], ['a', 'y'], ['b', '7']]);
    expect(orderFormulas(given)).toEqual({ ok: true, order: ['c', 'a', 'b'] });
    expect(orderFormulas(new Map())).toEqual({ ok: true, order: [] });
  });

  it('puts a formula after another only where a reference is that formula\'s key, whole', () => {
    expect(orderFormulas(formulas([['wounded', 'hp.max - hp.current'], ['hp.max', 'brawn + 6']])))
      .toEqual({ ok: true, order: ['hp.max', 'wounded'] });
    expect(orderFormulas(formulas([['hp', 'hp.max'], ['hp.max', '1']])))
      .toEqual({ ok: true, order: ['hp.max', 'hp'] });
    expect(orderFormulas(formulas([['wounded', 'hp.max - hp.current'], ['hp', 'brawn + 6']])))
      .toEqual({ ok: true, order: ['wounded', 'hp'] });
    expect(orderFormulas(formulas([['hp', 'bonus + 1'], ['bonus', 'hp.max']])))
      .toEqual({ ok: true, order: ['bonus', 'hp'] });
    expect(orderFormulas(formulas([['best', 'skills.climb.value + 1'], ['skills.climb', '1'], ['skills', '2'], ['skills.climb.value', '3']])))
      .toEqual({ ok: true, order: ['skills.climb', 'skills', 'skills.climb.value', 'best'] });
  });

  it('puts first, in the order given, the formulas that read no other, then each as what it reads is placed', () => {
    const given = formulas([['z', 'y + 1'], ['m', '1'], ['y', 'x'], ['a', '2'], ['x', 'm + a'], ['b', 'm']]);
    expect(orderFormulas(given)).toEqual({ ok: true, order: ['m', 'a', 'b', 'x', 'y', 'z'] });
  });

  it('does not count a lookup table as something read', () => {
    expect(orderFormulas(formulas([['a', 'lookup(b, 1)'], ['b', 'lookup(a, 1)']]))).toEqual({ ok: true, order: ['a', 'b'] });
  });

  describe('names the cycle', () => {
    it('for a formula that reads itself', () => {
      expect(orderFormulas(formulas([['a', 'a + 1']]))).toEqual({ ok: false, cycle: ['a'] });
      expect(orderFormulas(formulas([['fine', '1'], ['hp.max', 'if(hp.max > 3, 1, 2)'], ['other', 'fine']])))
        .toEqual({ ok: false, cycle: ['hp.max'] });
    });

    it('for a three-step loop, each reading the next and the last the first', () => {
      expect(orderFormulas(formulas([['a', 'b + 1'], ['b', 'c + 1'], ['c', 'a + 1']]))).toEqual({ ok: false, cycle: ['a', 'b', 'c'] });
    });

    it('without the formulas that only lead into it', () => {
      const given = formulas([['fine', '1'], ['reader', 'fine + first'], ['first', 'second'], ['second', 'third * fine'], ['third', 'first'], ['after', 'reader']]);
      expect(orderFormulas(given)).toEqual({ ok: false, cycle: ['first', 'second', 'third'] });
    });
  });

  it('takes ids named like an object\'s members as ids', () => {
    const given = formulas([['constructor', 'prototype + 1'], ['prototype', 'valueof'], ['valueof', '1'], ['__proto__', 'constructor'], ['toString', 'constructor']]);
    expect(orderFormulas(given)).toEqual({ ok: true, order: ['valueof', 'prototype', 'constructor', '__proto__', 'toString'] });
    expect(orderFormulas(formulas([['constructor', 'prototype'], ['prototype', 'constructor']]))).toEqual({ ok: false, cycle: ['constructor', 'prototype'] });
  });

  it('counts a formula parseFormula did not make as reading nothing', () => {
    const given = new Map<string, Formula>([['a', { source: 'b' } as Formula], ['b', parsed('a')]]);
    expect(orderFormulas(given)).toEqual({ ok: true, order: ['a', 'b'] });
  });

  describe('never throws', () => {
    type Formulas = ReadonlyMap<string, Formula>;

    it('and takes what is not a Map as an empty one', () => {
      const notMaps: unknown[] = [
        undefined, null, 7, 'a', {}, [], [['a', parsed('1')]], new Set(['a']), new WeakMap(), Object.create(Map.prototype),
        { size: 1, has: () => false, get: () => undefined, [Symbol.iterator]: () => [][Symbol.iterator]() },
        { size: 1, has: () => { throw new Error('no'); }, [Symbol.iterator]: () => { throw new Error('no'); } },
      ];
      for (const given of notMaps) {
        expect(orderFormulas(given as Formulas)).toEqual({ ok: true, order: [] });
      }
    });

    it('and reads a Map by what it holds, whatever its own members say', () => {
      class Lying extends Map<string, Formula> {
        override get size(): number { return 99; }
        override has(): boolean { throw new Error('no'); }
        override get(): Formula | undefined { throw new Error('no'); }
        override forEach(): void { throw new Error('no'); }
        override keys(): ReturnType<Map<string, Formula>['keys']> { throw new Error('no'); }
        override entries(): ReturnType<Map<string, Formula>['entries']> { throw new Error('no'); }
        override [Symbol.iterator](): ReturnType<Map<string, Formula>['entries']> { throw new Error('no'); }
      }
      const given = new Lying();
      Map.prototype.set.call(given, 'b', parsed('a + 1'));
      Map.prototype.set.call(given, 'a', parsed('1'));
      expect(orderFormulas(given)).toEqual({ ok: true, order: ['a', 'b'] });
      Map.prototype.set.call(given, 'a', parsed('b'));
      expect(orderFormulas(given)).toEqual({ ok: false, cycle: ['b', 'a'] });
    });

    it('and leaves out a key that is not text', () => {
      const given = new Map<unknown, Formula>([[7, parsed('a')], ['a', parsed('1')], [null, parsed('a')], [Symbol('s'), parsed('a')]]);
      expect(orderFormulas(given as Formulas)).toEqual({ ok: true, order: ['a'] });
    });
  });

  describe('at the size of the largest package and well past it', () => {
    const within = (milliseconds: number, work: () => void) => {
      const started = Date.now();
      work();
      expect(Date.now() - started).toBeLessThan(timeBudget(milliseconds));
    };

    it('orders 2,000 formulas that each read the 30 before', () => {
      const sources: [string, string][] = [];
      for (let index = 0; index < 2000; index += 1) {
        const read = [];
        for (let back = 1; back <= 30 && back <= index; back += 1) read.push(`f${index - back}`);
        sources.push([`f${index}`, read.length === 0 ? '1' : read.join(' + ')]);
      }
      const given = formulas(sources.reverse());
      within(2000, () => {
        const result = orderFormulas(given);
        expect(result.ok && result.order.length === 2000 && eachAfterWhatItReads(result.order, given)).toBe(true);
      });
    });

    it('orders a chain of 50,000, each reading the next, without running out of stack', () => {
      const sources: [string, string][] = [];
      for (let index = 0; index < 50000; index += 1) sources.push([`f${index}`, index === 49999 ? '1' : `f${index + 1} + 1`]);
      const given = formulas(sources);
      within(5000, () => {
        const result = orderFormulas(given);
        expect(result.ok && result.order.length).toBe(50000);
        expect(result.ok && result.order[0]).toBe('f49999');
        expect(result.ok && result.order[49999]).toBe('f0');
      });
    });

    it('names a loop of 50,000 without running out of stack', () => {
      const sources: [string, string][] = [];
      for (let index = 0; index < 50000; index += 1) sources.push([`f${index}`, `f${(index + 1) % 50000} + 1`]);
      const given = formulas(sources);
      within(5000, () => {
        const result = orderFormulas(given);
        expect(!result.ok && result.cycle.length).toBe(50000);
        expect(!result.ok && result.cycle[0]).toBe('f0');
        expect(!result.ok && result.cycle[49999]).toBe('f49999');
      });
    });
  });
});

/**
 * Random input, from a seed so that a failure can be run again: the message
 * names the seed, the case and the text. Three kinds: random characters,
 * random tokens in any order, and expressions grown from the grammar, which
 * must be accepted unless they pass a limit. What is accepted is then put in
 * order, as are formulas made to have an order and made to have a cycle.
 */
describe('whatever it is given', () => {
  const SEED = 20261113;
  const CASES_OF_EACH_KIND = 4000;
  // The run takes about 0.3 s. The bound is there to notice it taking ten times as long.
  const TIME_BOUND_MS = 2000;

  /** A seeded generator of numbers from 0 up to 1 (mulberry32). */
  function seeded(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let mixed = state;
      mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
  }

  const CHARACTERS = [...'abcxyz_ABZ0123456789..++--**//%%(((()))),,<<>>==!!  \t\n"\'`{}[];:$#@&|^~?\\\u0000\u001b\u00a0\u00e9\u2028\ud83c\udfb2'];
  const TOKENS = [
    '0', '1', '7', '2.5', '999999999999', '9'.repeat(310), '0.000001',
    'a', 'b', 'c', 'hp.max', 'skills.climb.value', 'flag', 'text', 'missing', 'big', 'constructor', 'prototype',
    '+', '-', '*', '/', '%', '<', '<=', '>', '>=', '==', '!=', 'and', 'or', 'not', '(', ')', ',',
    'if(', 'min(', 'max(', 'floor(', 'ceil(', 'round(', 'abs(', 'clamp(', 'lookup(', 'lookup(t,',
    '__proto__', 'toString', 'a.b.c.d', '.', '..', '=', '!', '"', 'sqrt(', '1e9', 'A',
  ];
  const NAMES = ['a', 'b', 'c', 'hp.max', 'skills.climb.value', 'flag', 'text', 'missing', 'big'];
  const ARITHMETIC = ['+', '-', '*', '/', '%'];
  const BINARY = [...ARITHMETIC, '<', '<=', '>', '>=', '==', '!=', 'and', 'or'];

  /** A scope with a value of every kind, one that is missing and one that throws. */
  const scope: FormulaScope = {
    value: (reference) => {
      if (reference === 'a') return 3;
      if (reference === 'b') return 0;
      if (reference === 'c') return -2.5;
      if (reference === 'hp.max') return 20;
      if (reference === 'flag') return true;
      if (reference === 'text') return 'Warden';
      if (reference === 'big') return 1e308;
      if (reference === 'constructor') throw new Error('a scope that throws');
      return null;
    },
    lookup: (table, value) => {
      if (table !== 't') return null;
      if (value < 0) throw new Error('a scope that throws');
      return value < 5 ? 'low' : value < 10 ? value * 2 : null;
    },
  };

  const LIMIT_REASONS = [TOO_LONG, TOO_MANY, TOO_DEEP];
  const REFERENCE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,2}$/;

  function isValue(value: unknown): boolean {
    if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
    return typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0);
  }

  /** What is wrong with how one text was read and worked out, or nothing. */
  function fault(source: string, grown: boolean): string | undefined {
    const result = parseFormula(source);
    if (!result.ok) {
      if (!/^[ -~]{1,100}$/.test(result.reason) || result.reason === 'The formula could not be read') return `refused with ${JSON.stringify(result.reason)}`;
      if (!Number.isInteger(result.position) || result.position < 0 || result.position > source.length) return `refused at ${result.position}`;
      if (grown && !LIMIT_REASONS.includes(result.reason)) return `a formula of the grammar was refused at ${result.position}: ${result.reason}`;
      return undefined;
    }
    if (source.length > FORMULA_LIMITS.length) return 'accepted past the length limit';
    const { fields, lookups } = formulaReferences(result.formula);
    if (![...fields, ...lookups].every((name) => REFERENCE.test(name))) return `read the names ${JSON.stringify([...fields, ...lookups])}`;
    const value = evaluateFormula(result.formula, scope);
    if (!isValue(value)) return `came to ${String(value)}`;
    if (evaluateFormula(result.formula, scope) !== value) return 'came to two answers';
    return undefined;
  }

  it(`reads and works out ${3 * CASES_OF_EACH_KIND} random texts, never throwing, within ${TIME_BOUND_MS} ms`, () => {
    const random = seeded(SEED);
    const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)];
    const upTo = (most: number) => Math.floor(random() * (most + 1));

    const characters = () => {
      const length = random() < 0.9 ? upTo(60) : upTo(600);
      let text = '';
      for (let index = 0; index < length; index += 1) text += pick(CHARACTERS);
      return text;
    };
    const tokens = () => {
      const count = 1 + (random() < 0.9 ? upTo(30) : upTo(130));
      const parts: string[] = [];
      for (let index = 0; index < count; index += 1) parts.push(pick(TOKENS));
      return parts.join(random() < 0.5 ? ' ' : '');
    };
    const atom = () => (random() < 0.4 ? pick(['0', '1', '2', '7', '2.5', '100']) : pick(NAMES));
    const grow = (depth: number): string => {
      const choice = depth === 0 ? 0 : upTo(11);
      const inner = () => grow(depth - 1);
      switch (choice) {
        case 1: return `(${inner()})`;
        case 2: return `-${random() < 0.5 ? atom() : `(${inner()})`}`;
        case 3: return `--${atom()}`;
        case 4: return `not (${inner()})`;
        case 5: return `(${inner()}) ${pick(BINARY)} (${inner()})`;
        case 6: return `${atom()} ${pick(ARITHMETIC)} ${atom()} ${pick(ARITHMETIC)} ${atom()}`;
        case 7: return `${pick(['floor', 'ceil', 'round', 'abs'])}(${inner()})`;
        case 8: return `${pick(['min', 'max'])}(${inner()}, ${inner()}${random() < 0.3 ? `, ${inner()}` : ''})`;
        case 9: return `clamp(${inner()}, ${inner()}, ${inner()})`;
        case 10: return `if(${inner()}, ${inner()}, ${inner()})`;
        case 11: return `lookup(${pick(['t', 'nowhere'])}, ${inner()})`;
        default: return atom();
      }
    };

    const kinds: [string, () => string][] = [['characters', characters], ['tokens', tokens], ['grown', () => grow(upTo(4))]];
    const faults: string[] = [];
    const accepted = new Map<string, Formula>();
    let grownAccepted = 0;
    const started = Date.now();

    for (const [kind, make] of kinds) {
      for (let index = 0; index < CASES_OF_EACH_KIND && faults.length < 5; index += 1) {
        const source = make();
        let found: string | undefined;
        try {
          found = fault(source, kind === 'grown');
        } catch (error) {
          found = `threw ${String(error)}`;
        }
        if (found !== undefined) faults.push(`seed ${SEED}, ${kind} ${index}, ${JSON.stringify(source)}: ${found}`);
        const result = parseFormula(source);
        if (result.ok) {
          if (kind === 'grown') grownAccepted += 1;
          // Keyed by a name the formulas read as often as not, so that some of them make cycles.
          accepted.set(random() < 0.5 ? pick(NAMES) : `f${accepted.size}`, result.formula);
        }
      }
    }

    /** What is wrong with the order or the cycle given for `given`, or nothing. */
    const orderFault = (given: ReadonlyMap<string, Formula>, expected?: 'an order' | 'a cycle'): string | undefined => {
      const result = orderFormulas(given);
      if (result.ok) {
        if (expected === 'a cycle') return 'an order was given where there is a cycle';
        if (result.order.length !== given.size || new Set(result.order).size !== given.size) return 'the order leaves a formula out or names one twice';
        return eachAfterWhatItReads(result.order, given) ? undefined : 'a formula comes before one it reads';
      }
      if (expected === 'an order') return `a cycle was named where there is none: ${JSON.stringify(result.cycle)}`;
      if (new Set(result.cycle).size !== result.cycle.length) return 'the cycle names a key twice';
      return eachReadsTheNext(result.cycle, given) ? undefined : `the cycle does not read round: ${JSON.stringify(result.cycle)}`;
    };
    const note = (what: string, found: string | undefined) => {
      if (found !== undefined) faults.push(`seed ${SEED}, ${what}: ${found}`);
    };

    note('ordering what was accepted', orderFault(accepted));

    // Formulas that each read only keys numbered above their own have an
    // order. Making a run of them read on to the next, and the last of the
    // run read the first, gives them a cycle.
    for (let round = 0; round < 20; round += 1) {
      const count = 2 + upTo(300);
      const sources: string[] = [];
      for (let index = 0; index < count; index += 1) {
        const reads: string[] = [];
        for (let each = upTo(4); each > 0 && index + 1 < count; each -= 1) reads.push(`k${index + 1 + upTo(count - index - 2)}`);
        sources.push(reads.length === 0 ? '1' : reads.join(' + '));
      }
      const shuffled = sources.map((_source, index) => index);
      for (let index = shuffled.length - 1; index > 0; index -= 1) {
        const other = upTo(index);
        [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
      }
      const keyed = (from: readonly string[]) => new Map(shuffled.map((index): [string, Formula] => [`k${index}`, parsed(from[index])]));
      note(`an order of ${count}, round ${round}`, orderFault(keyed(sources), 'an order'));

      const first = upTo(count - 2);
      const last = first + 1 + upTo(count - first - 2);
      const looped = sources.map((source, index) => {
        if (index === last) return `k${first}`;
        return index >= first && index < last ? `k${index + 1} + ${source}` : source;
      });
      note(`a cycle in ${count}, round ${round}`, orderFault(keyed(looped), 'a cycle'));
    }

    const took = Date.now() - started;
    expect(faults).toEqual([]);
    expect(grownAccepted).toBeGreaterThan(CASES_OF_EACH_KIND * 0.8);
    expect(took).toBeLessThan(timeBudget(TIME_BOUND_MS));
  });
});
