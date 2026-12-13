/**
 * Reading a stored roll for the dice log.
 *
 * `countingTerm` reads how a stored group counts successes and checks every
 * field it reads; a group whose rule cannot be read is an ordinary group.
 * Which dice counted is worked out again from the dice and the rule, so the
 * reader's count is held here to the dice parser's, roll for roll.
 */

import { describe, it, expect } from 'vitest';
import { rollDice } from '@/utils/dice-parser';
import { countingTerm, readBreakdown } from '../storedRoll';

describe('countingTerm', () => {
  it.each([
    [{ compare: '>=', threshold: 5 }, { compare: '>=', threshold: 5 }],
    [{ compare: '<=', threshold: 2 }, { compare: '<=', threshold: 2 }],
    [{ compare: '=', faces: [{ face: 6, counts: 2 }, { face: 1, counts: 1 }] }, { compare: '=', faces: [{ face: 6, counts: 2 }, { face: 1, counts: 1 }] }],
  ])('reads %j', (group, read) => {
    expect(countingTerm({ type: 'dice', ...group })).toEqual(read);
  });

  it.each([
    ['no compare', {}],
    ['compare a word', { compare: 'junk', threshold: 5 }],
    ['compare a number', { compare: 7, threshold: 5 }],
    ['threshold a string', { compare: '>=', threshold: '5' }],
    ['threshold a fraction', { compare: '<=', threshold: 2.5 }],
    ['threshold infinite', { compare: '<=', threshold: Infinity }],
    ['faces a string', { compare: '=', faces: 'x' }],
    ['a face a string', { compare: '=', faces: [{ face: '6', counts: 1 }] }],
    ['a face counting three', { compare: '=', faces: [{ face: 6, counts: 3 }] }],
    ['a face not an object', { compare: '=', faces: [6] }],
  ])('reads a group with %s as one that does not count', (_shape, group) => {
    expect(countingTerm({ type: 'dice', ...group })).toBeNull();
  });

  it.each([null, undefined, 7, 'x', []])('reads %j as no group that counts', (group) => {
    expect(countingTerm(group)).toBeNull();
  });
});

describe('which dice counted', () => {
  it.each(['12d6>=4', '12d6<=2', '12d6=1,3x2,6', '12d10=10x2', '12d100>=50', '12d100<=5', '12d100=1,100x2', '12d6>=1', '12d6<=1', '12d6>=6', '12d6<=6'])('agrees with the dice parser for %s, roll after roll', (expression) => {
    for (let i = 0; i < 200; i++) {
      const roll = rollDice(expression);
      const [group] = readBreakdown(roll).groups;
      if (group.type !== 'dice' || !group.results) throw new Error('not read as dice');
      const counted = group.results.filter((_face, at) => group.marks[at] !== 'not counted');
      expect(counted).toEqual(roll.rolls[0].kept);
      const count = group.marks.reduce((sum, mark) => sum + (mark === 'counted twice' ? 2 : mark === 'counted' ? 1 : 0), 0);
      expect(count).toBe(roll.total);
    }
  });
});
