/**
 * A stored roll is drawn whatever its breakdown holds.
 *
 * A roll's breakdown is a JSON column: a row from an older version, from
 * another instance's backup or written by hand can hold anything. A group
 * whose `kept` was a number, whose `results` was a string or a list of
 * objects, whose `total` was an object, or a group that was `null`, threw
 * while the log was drawn. Each is drawn now as plainly as it can be, and a
 * roll from 1.8 is drawn as it always was.
 */

import { it, expect, vi } from 'vitest';
import { render, within } from '@testing-library/react';
import { createElement } from 'react';
import DiceResult from '../DiceResult';
import type { DiceRolledEvent } from '@/types';

vi.mock('framer-motion', () => ({
  useReducedMotionConfig: () => false,
  motion: new Proxy({}, {
    get: () => ({ children, ...rest }: { children?: unknown }) => {
      const plain = Object.fromEntries(Object.entries(rest).filter(([k]) => !/^(initial|animate|exit|transition)$/.test(k)));
      return createElement('div', plain, children as never);
    },
  }),
}));

/** A roll as the database gives it back: its breakdown is JSON, whatever shape it holds. */
function fromJson(expression: string, result: number, breakdown: object): DiceRolledEvent {
  return {
    id: 'r1', userId: 'u1', userName: 'Tamsin Reed', characterName: null, expression, result, purpose: null,
    timestamp: '2026-12-01T12:00:00.000Z', secret: false,
    breakdown: JSON.parse(JSON.stringify(breakdown)),
  };
}

/** Both layouts of a roll, drawn one after the other; what each drew as text. */
function drawBoth(roll: DiceRolledEvent): { card: string; dense: string } {
  const out = { card: '', dense: '' };
  for (const dense of [false, true]) {
    const { container, unmount } = render(<DiceResult roll={roll} isCurrentUser={false} dense={dense} />);
    out[dense ? 'dense' : 'card'] = container.textContent ?? '';
    unmount();
  }
  return out;
}

const d6 = { type: 'dice', notation: '3d6', count: 3, sides: 6 };

it.each([
  ['kept a number', { ...d6, results: [4, 2, 6], kept: 5, total: 12 }],
  ['kept an object', { ...d6, results: [4, 2, 6], kept: {}, total: 12 }],
  ['results a string', { ...d6, results: 'abc', kept: [4, 2, 6], total: 12 }],
  ['results a list of objects', { ...d6, results: [{}], kept: [4], total: 12 }],
  ['total an object', { ...d6, results: [4, 2, 6], kept: [4, 2, 6], total: {} }],
  ['notation a number', { ...d6, notation: 36, results: [4, 2, 6], kept: [4, 2, 6], total: 12 }],
  ['sides a string', { ...d6, sides: '6', results: [4, 2, 6], kept: [4, 2, 6], total: 12 }],
  ['type unknown', { ...d6, type: 'pool', results: [4, 2, 6], total: 12 }],
  ['kept missing', { ...d6, results: [4, 2, 6], total: 12 }],
  ['results missing', { ...d6, kept: [4, 2, 6], total: 12 }],
])('draws a group with %s, in both layouts, without throwing', (_shape, group) => {
  const { card, dense } = drawBoth(fromJson('3d6', 12, { expression: '3d6', formula: '12', total: 12, rolls: [group] }));
  for (const text of [card, dense]) {
    expect(text).toContain('3d6');
    expect(text).toContain('12');
  }
});

it('draws the dice it can read of a group whose kept is not a list, all of them kept', () => {
  const { card, dense } = drawBoth(fromJson('3d6', 12, { expression: '3d6', formula: '12', total: 12, rolls: [{ ...d6, results: [4, 2, 6], kept: 5, total: 12 }] }));
  expect(dense).toContain('[4 2 6]');
  expect(card).not.toContain('dropped');
});

it('draws a group whose dice cannot be read by its total, as a group with no list of dice always was', () => {
  const { dense } = drawBoth(fromJson('3d6', 12, { expression: '3d6', formula: '12', total: 12, rolls: [{ ...d6, results: [{}], total: 12 }] }));
  expect(dense).toContain('[12]');
});

it('draws the rest of a roll around a group that is null, or not an object', () => {
  for (const bad of [null, 7, 'x', []]) {
    const { card, dense } = drawBoth(fromJson('1d8+2', 9, { expression: '1d8+2', formula: '7 + 2', total: 9, rolls: [bad, { type: 'modifier', value: 2 }] }));
    expect(card).toContain('+2');
    expect(dense).toContain('+ 2');
    expect(dense).toContain('9');
  }
});

it('draws a roll whose formula, or whose list of groups, is not what it should be', () => {
  for (const breakdown of [
    { expression: '1d8', formula: 7, total: 7, rolls: [{ type: 'dice', notation: '1d8', count: 1, sides: 8, results: [7], total: 7 }] },
    { expression: '1d8', formula: { a: 1 }, total: 7, rolls: 'none' },
    { expression: '1d8', formula: '7', total: 7, rolls: { 0: 'x' } },
  ]) {
    const { card, dense } = drawBoth(fromJson('1d8', 7, breakdown));
    expect(card).toContain('1d8');
    expect(dense).toContain('7');
  }
});

it('draws a modifier whose value is not a number as no number, as it always drew one with none', () => {
  const roll = fromJson('1d8+2', 9, { expression: '1d8+2', formula: '7 + 2', total: 9, rolls: [{ type: 'dice', notation: '1d8', count: 1, sides: 8, results: [7], total: 7 }, { type: 'modifier', value: { n: 2 } }] });
  const card = render(<DiceResult roll={roll} isCurrentUser={false} />).container;
  expect(card.querySelector('[data-modifier]')).toBeNull();
  expect(drawBoth(roll).dense).toContain('[7]');
});

/*
 * Rolls shaped as 1.8 stored them (every field a 1.8 roll has, in the order
 * its rows hold them), with invented names and dice. Their drawing is held
 * here as it was before this version's dice log changed.
 */
const OLD_ROWS = {
  disadvantage: fromJson('2d20kl1+2', 13, { rolls: [{ kept: [11], type: 'dice', count: 2, sides: 20, total: 11, results: [16, 11], modifier: 'kl', notation: '2d20kl1', modifierCount: 1 }, { type: 'modifier', value: 2 }], total: 13, formula: '11 + 2', expression: '2d20kl1+2' }),
  plain: fromJson('1d20', 9, { rolls: [{ kept: [9], type: 'dice', count: 1, sides: 20, total: 9, results: [9], notation: '1d20' }], total: 9, formula: '9', expression: '1d20' }),
  critical: fromJson('1d20+0', 20, { rolls: [{ kept: [20], type: 'dice', count: 1, sides: 20, total: 20, results: [20], notation: '1d20' }, { type: 'modifier', value: 0 }], total: 20, formula: '20 + 0', expression: '1d20+0' }),
  advantage: fromJson('2d20kh1+3', 20, { rolls: [{ kept: [17], type: 'dice', count: 2, sides: 20, total: 17, results: [12, 17], modifier: 'kh', notation: '2d20kh1', modifierCount: 1 }, { type: 'modifier', value: 3 }], total: 20, formula: '17 + 3', expression: '2d20kh1+3' }),
  ability: fromJson('4d6kh3', 13, { rolls: [{ kept: [6, 5, 2], type: 'dice', count: 4, sides: 6, total: 13, results: [2, 6, 1, 5], modifier: 'kh', notation: '4d6kh3', modifierCount: 3 }], total: 13, formula: '13', expression: '4d6kh3' }),
};

it.each([
  ['disadvantage', OLD_ROWS.disadvantage, '2d20kl1+2[16 dropped 11] + 2', ['16'], '2d20kl1:1611= 11+2', null],
  ['plain', OLD_ROWS.plain, '1d20[9]', [], '1d20:9= 9', null],
  ['critical', OLD_ROWS.critical, '1d20+0[20] + 0', [], '1d20:20= 20+0', 'CRITICAL SUCCESS'],
  ['advantage', OLD_ROWS.advantage, '2d20kh1+3[12 dropped 17] + 3', ['12'], '2d20kh1:1217= 17+3', null],
  ['ability', OLD_ROWS.ability, '4d6kh3[2 6 1 dropped 5]', ['1'], '4d6kh3:2615= 13', null],
])('draws a %s roll stored by 1.8 as it always did', (_name, roll, working, struck, chips, banner) => {
  const denseView = render(<DiceResult roll={roll} isCurrentUser={false} dense />);
  const second = denseView.container.firstElementChild?.firstElementChild?.children[1];
  expect(second).toHaveTextContent(working, { normalizeWhitespace: true });
  expect([...(second?.querySelectorAll('.line-through') ?? [])].map((el) => el.textContent)).toEqual(struck);
  denseView.unmount();

  const card = render(<DiceResult roll={roll} isCurrentUser={false} />).container;
  expect(within(card).getByText(/^Formula:/).parentElement).toHaveTextContent(`Formula: ${roll.breakdown.formula}`);
  const breakdownRow = within(card).getByText(/^Formula:/).parentElement?.nextElementSibling;
  expect(breakdownRow?.textContent?.replace(/\s+/g, '')).toBe(chips.replace(/\s+/g, ''));
  expect([...card.querySelectorAll('.line-through')].map((el) => el.textContent)).toEqual(struck);
  if (banner) expect(card).toHaveTextContent(banner);
  else expect(card).not.toHaveTextContent(/CRITICAL/);
});
