/**
 * A long roll shows every die and its count.
 *
 * The dice log's second line held the expression and the dice on one line
 * and cut the rest short with an ellipsis. A roll of ten dice that count
 * successes lost some of its dice and its "= N successes" on a tablet and a
 * desktop, and the count on a phone; a sum of twenty dice lost its last
 * dice the same way. The dice now wrap onto further lines: no die and no
 * count is hidden. A die keeps its "×2" and its words for a screen reader
 * with it, and the count stays in one piece. The test cannot measure a
 * layout, so it holds the classes that decide one.
 */

import { it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement } from 'react';
import DiceResult from '../DiceResult';
import type { DiceRolledEvent } from '@/types';
import { rollDice } from '@/utils/dice-parser';
import { successesWord } from '@/utils/storedRoll';

vi.mock('framer-motion', () => ({
  useReducedMotionConfig: () => false,
  motion: new Proxy({}, {
    get: () => ({ children, ...rest }: { children?: unknown }) => {
      const plain = Object.fromEntries(Object.entries(rest).filter(([k]) => !/^(initial|animate|exit|transition)$/.test(k)));
      return createElement('div', plain, children as never);
    },
  }),
}));

/** A roll of `expression` as the dice parser gives it. */
function rolled(expression: string): DiceRolledEvent {
  const breakdown = rollDice(expression);
  return {
    id: 'r1', userId: 'u1', userName: 'Bryn Calloway', characterName: null, expression, result: breakdown.total, purpose: null,
    timestamp: '2026-12-01T12:00:00.000Z', secret: false, breakdown,
  };
}

const classes = (el: Element) => el.className.split(/\s+/);
const words = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ');

/** Classes that keep text on one line and cut it short. */
const CUTTING = ['truncate', 'overflow-hidden', 'text-ellipsis', 'whitespace-nowrap', 'line-clamp-1'];

function dense(roll: DiceRolledEvent) {
  const view = render(<DiceResult roll={roll} isCurrentUser={false} dense />);
  const entry = view.container.firstElementChild;
  const text = entry?.children[0];
  const total = entry?.children[1];
  const second = text?.children[1];
  const working = second?.children[1];
  if (!(entry instanceof HTMLElement) || !(second instanceof HTMLElement) || !(working instanceof HTMLElement) || !(total instanceof HTMLElement)) {
    throw new Error('the entry is not drawn in two lines');
  }
  return { entry, second, working, total, unmount: view.unmount };
}

function card(roll: DiceRolledEvent) {
  const view = render(<DiceResult roll={roll} isCurrentUser={false} />);
  return { container: view.container, unmount: view.unmount };
}

/**
 * Each die drawn in `root` sits in a unit that does not break across lines,
 * and holds every word said of that die.
 */
function expectUnbreakableDice(root: Element, count: number) {
  const dice = [...root.querySelectorAll('[data-die]')];
  expect(dice).toHaveLength(count);
  for (const die of dice) {
    const unit = die.closest('.whitespace-nowrap');
    expect(unit, `die ${die.textContent}`).not.toBeNull();
    // The unit is the die's own: no other die shares it.
    if (!unit) continue;
    expect((unit.matches('[data-die]') ? 1 : 0) + unit.querySelectorAll('[data-die]').length).toBe(1);
    // A word said of this die, " dropped" or " not counted", is in its unit.
    const next = (die.nextSibling instanceof Element && die.nextSibling.classList.contains('sr-only')) ? die.nextSibling : null;
    if (next) expect(unit?.contains(next)).toBe(true);
    for (const said of die.querySelectorAll('.sr-only')) expect(unit?.contains(said)).toBe(true);
  }
}

it.each([
  ['10d6=2,4,6x2', 10],
  ['100d6>=5', 100],
])('lets the dice of %s wrap in the two-line layout, and says its whole count', (expression, count) => {
  const roll = rolled(expression);
  const { second, working, total } = dense(roll);
  for (const cut of CUTTING) expect(classes(working), cut).not.toContain(cut);
  expect(classes(working)).toEqual(expect.arrayContaining(['whitespace-normal', 'wrap-break-word', 'min-w-0']));
  // A tall line keeps the expression, and the total beside the entry, at the top.
  expect(classes(second)).toContain('items-start');
  expect(classes(second)).not.toContain('items-center');
  expect(classes(total)).toContain('self-start');
  expectUnbreakableDice(working, count);
  const said = `= ${successesWord(roll.result)}]`;
  expect(words(working).endsWith(said)).toBe(true);
  // The count is one piece that does not break.
  const countUnit = [...working.querySelectorAll('.whitespace-nowrap')].find((el) => el.textContent === said);
  expect(countUnit).toBeDefined();
});

it.each([
  ['20d6', 20],
  ['100d6', 100],
  ['4d20kh1', 4],
])('lets the dice of %s wrap in the two-line layout too', (expression, count) => {
  const { working } = dense(rolled(expression));
  for (const cut of CUTTING) expect(classes(working), cut).not.toContain(cut);
  expectUnbreakableDice(working, count);
  expect(words(working).endsWith(']')).toBe(true);
});

it.each([
  ['10d6=2,4,6x2', 10],
  ['100d6>=5', 100],
])('draws every die of %s in the card, each one piece, and its whole count', (expression, count) => {
  const roll = rolled(expression);
  const { container } = card(roll);
  const dice = container.querySelectorAll('[data-die]');
  const chip = dice[0]?.closest('.flex-wrap')?.parentElement;
  if (!chip) throw new Error('no chip');
  for (const cut of CUTTING.filter((c) => c !== 'whitespace-nowrap')) expect(container.querySelector(`.${cut}[data-die], [data-die] .${cut}`)).toBeNull();
  expect(classes(chip)).toContain('flex-wrap');
  expectUnbreakableDice(chip, count);
  const said = `= ${successesWord(roll.result)}`;
  const countText = [...chip.children].find((el) => el.textContent === said);
  expect(countText, said).toBeDefined();
  if (countText) expect(classes(countText)).toContain('whitespace-nowrap');
});
