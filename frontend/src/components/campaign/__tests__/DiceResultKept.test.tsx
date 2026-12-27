/**
 * A roll shows its critical and which dice it dropped, whatever the notation.
 *
 * The critical was looked for only on a group written `1d20`, so advantage
 * (`2d20kh1`), disadvantage (`2d20kl1`) and a bare `d20`, the most common d20
 * rolls, never showed one. Dropped dice were found by value, so with equal
 * values nothing was struck, as in [14, 14] keeping one, or [5, 5, 5, 5]
 * keeping three.
 */

import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createElement } from 'react';
import DiceResult from '../DiceResult';
import type { DiceRolledEvent } from '@/types';
import { rollDice, type DiceRoll } from '@/utils/dice-parser';

vi.mock('framer-motion', () => ({
  useReducedMotionConfig: () => false,
  motion: new Proxy({}, {
    get: () => ({ children, ...rest }: { children?: unknown }) => createElement('div', rest, children as never),
  }),
}));

const rolled = (expression: string, group: DiceRoll, total: number): DiceRolledEvent => ({
  id: 'r', userId: 'u1', userName: 'Mara', characterName: null, expression, result: total, purpose: null,
  timestamp: '2026-10-18T12:00:00.000Z', secret: false,
  breakdown: { expression, formula: String(total), total, rolls: [group] },
});

it.each([
  ['2d20kh1', [20, 7], [20], 'CRITICAL SUCCESS'],
  ['2d20kl1', [1, 15], [1], 'CRITICAL'],
  ['d20', [20], undefined, 'CRITICAL SUCCESS'],
])('shows the critical on %s', (notation, results, kept, banner) => {
  render(<DiceResult isCurrentUser={false} roll={rolled(notation, { type: 'dice', notation, count: results.length, sides: 20, results, kept, total: (kept ?? results)[0] }, (kept ?? results)[0])} />);
  expect(screen.getByText(new RegExp(banner))).toBeTruthy();
});

it('shows no critical when the 20 was the die dropped', () => {
  render(<DiceResult isCurrentUser={false} roll={rolled('2d20kl1', { type: 'dice', notation: '2d20kl1', count: 2, sides: 20, results: [20, 7], kept: [7], total: 7 }, 7)} />);
  expect(screen.queryByText(/CRITICAL/)).toBeNull();
});

it.each([
  ['2d20kh1', [14, 14], [14], 1],
  ['4d6kh3', [5, 5, 5, 5], [5, 5, 5], 1],
  ['4d6dl1', [3, 3, 6, 2], [3, 3, 6], 1],
])('strikes the dice %s dropped, equal values included', (notation, results, kept, dropped) => {
  const { container } = render(<DiceResult isCurrentUser={false} roll={rolled(notation, { type: 'dice', notation, count: results.length, sides: notation.includes('d20') ? 20 : 6, results, kept, total: kept.reduce((a, b) => a + b, 0) }, 0)} />);
  expect(container.querySelectorAll('.line-through')).toHaveLength(dropped);
});

// A die is struck through once dropped; its critical counted for nothing, and its number is still read.
it.each([
  ['2d20kl1', [20, 7], [7], '20', '7'],
  ['2d20kh1', [1, 15], [15], '1', '15'],
])('draws the die %s dropped muted and whole, with no critical colour, in the card and in the compact list', (notation, results, kept, struck, other) => {
  const roll = rolled(notation, { type: 'dice', notation, count: 2, sides: 20, results, kept, total: kept[0] }, kept[0]);
  for (const dense of [false, true]) {
    const { container, unmount } = render(<DiceResult isCurrentUser={false} roll={roll} dense={dense} />);
    const dice = [...container.querySelectorAll('[data-die]')];
    const dropped = dice.find((die) => die.textContent === struck);
    expect(dropped?.className.split(' ')).toEqual(expect.arrayContaining(['line-through', 'text-ink-muted']));
    expect(dropped?.className).not.toMatch(/opacity-|success|danger|font-bold/);
    expect(dice.find((die) => die.textContent === other)?.className).not.toContain('text-ink-muted');
    unmount();
  }
});

/** What the dice parser gives for `expression` with its dice showing `faces`, in the order rolled, on dice of `sides`. */
function counted(expression: string, sides: number, faces: number[]): DiceRolledEvent {
  const random = vi.spyOn(Math, 'random');
  try {
    for (const face of faces) random.mockReturnValueOnce((face - 0.5) / sides);
    const breakdown = rollDice(expression);
    return { ...rolled(expression, breakdown.rolls[0], breakdown.total), breakdown };
  } finally {
    random.mockRestore();
  }
}

// How a counted die is drawn is the dice log's to settle; here a roll that
// counts successes is drawn at all, in both layouts, with its count as the total.
it.each([
  ['6d6>=5', 6, [6, 5, 2, 1, 5, 3], 3],
  ['6d6<=2', 6, [6, 5, 2, 1, 5, 3], 2],
  ['10d6=2,4,6x2', 6, [2, 4, 5, 6, 1, 1, 3, 5, 6, 2], 7],
  ['0d6>=5', 6, [], 0],
])('draws a roll of %s, which counts successes, in the card and in the compact list', (expression, sides, faces, total) => {
  const roll = counted(expression, sides, faces);
  expect(roll.result).toBe(total);
  for (const dense of [false, true]) {
    const { container, unmount } = render(<DiceResult isCurrentUser={false} roll={roll} dense={dense} />);
    expect(container.textContent).toContain(expression);
    expect(container.textContent).toContain(String(total));
    unmount();
  }
});
