/**
 * A term that rolled no dice says so.
 *
 * `0d6`, `0d6kh1` and `0d6>=5` roll no dice. The log drew such a term as
 * its total in brackets, "[0]", which reads as one die showing 0. It says
 * "no dice" now, in both layouts, and the card still gives its total.
 */

import { it, expect, vi } from 'vitest';
import { render, within } from '@testing-library/react';
import { createElement } from 'react';
import DiceResult from '../DiceResult';
import type { DiceRolledEvent } from '@/types';
import { rollDice } from '@/utils/dice-parser';

vi.mock('framer-motion', () => ({
  useReducedMotionConfig: () => false,
  motion: new Proxy({}, {
    get: () => ({ children, ...rest }: { children?: unknown }) => {
      const plain = Object.fromEntries(Object.entries(rest).filter(([k]) => !/^(initial|animate|exit|transition)$/.test(k)));
      return createElement('div', plain, children as never);
    },
  }),
}));

/** A roll of `expression` as the dice parser gives it. No die is rolled, so nothing is left to chance. */
function rolled(expression: string): DiceRolledEvent {
  const breakdown = rollDice(expression);
  return {
    id: 'r1', userId: 'u1', userName: 'Bryn Calloway', characterName: null, expression, result: breakdown.total, purpose: null,
    timestamp: '2026-12-01T12:00:00.000Z', secret: false, breakdown,
  };
}

const words = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

it.each([
  ['0d6', '[no dice]', 'no dice= 0'],
  ['0d6kh1', '[no dice]', 'no dice= 0'],
  ['0d6>=5', '[no dice = 0 successes]', 'no dice= 0 successes'],
])('draws %s as no dice, in both layouts', (expression, working, chip) => {
  const roll = rolled(expression);
  const dense = render(<DiceResult roll={roll} isCurrentUser={false} dense />);
  const second = dense.container.firstElementChild?.firstElementChild?.children[1];
  expect(words(second)).toBe(`${expression}${working}`);
  expect(words(second)).not.toContain('[0]');
  dense.unmount();

  const card = render(<DiceResult roll={roll} isCurrentUser={false} />).container;
  expect(words(within(card).getByText(`${expression}:`).parentElement)).toBe(`${expression}:${chip}`);
  expect(card.querySelectorAll('[data-die]')).toHaveLength(0);
});

it('draws no dice beside the rest of a roll, with the roll\'s total', () => {
  const roll = rolled('0d6 + 3');
  expect(roll.result).toBe(3);
  const dense = render(<DiceResult roll={roll} isCurrentUser={false} dense />);
  const [text, total] = [...(dense.container.firstElementChild?.children ?? [])];
  expect(words(text?.children[1])).toBe('0d6 + 3[no dice] + 3');
  expect(words(total)).toBe('= 3');
  dense.unmount();

  const card = render(<DiceResult roll={roll} isCurrentUser={false} />).container;
  expect(words(within(card).getByText('0d6:').parentElement)).toBe('0d6:no dice= 0');
  expect(words(card.querySelector('[data-modifier]'))).toBe('+3');
});
