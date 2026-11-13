import { describe, it, expect } from 'vitest';
import { FORMULA_LIMITS, formulaReferences, parseFormula } from '../formula';
import type { Formula } from '../formula';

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

const EMPTY = 'The formula is empty';
const TOO_LONG = 'A formula is at most 500 characters';
const TOO_MANY = 'A formula is at most 100 numbers, names and signs';
const TOO_DEEP = 'Brackets, functions and leading signs nest at most 20 deep';
const STRAY = 'This character is not part of a formula';
const TEXT = 'Text cannot be written in a formula';
const DOT = 'A dot belongs inside a number or a name; a value has no parts to read';
const NAME = 'A name is lower-case letters, digits and underscores, and starts with a letter';
const PARTS = 'A name has at most two dotted parts';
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
      ['a no-break space', 'a + 1', 1, STRAY],
      ['a brace', '{brawn}', 0, STRAY],
      ['a square bracket', 'a[0]', 1, STRAY],
      ['a letter outside ASCII', 'café', 3, STRAY],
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
      ['a third dotted part', 'a.b.c.d', 5, PARTS],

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
