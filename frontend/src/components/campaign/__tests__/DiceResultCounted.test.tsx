/**
 * The dice log shows which dice of a counting roll counted.
 *
 * A roll such as `6d6>=5` counts its dice: each die showing 5 or more is a
 * success. The log drew it as a keep roll, so the dice that did not count
 * were struck through and read out as "dropped", a d20 that counted showing
 * 20 put up the critical banner, a 1 that counted under `<=` put up the
 * critical fail and "Fumble!", and a die that counted twice looked like any
 * other. Each die that counted now stands out, the others are dimmed with
 * no strike and read out as not counted, a die that counted twice is
 * marked "×2" and read out so, and the term says how many successes it made.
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
function fromJson(expression: string, result: number, groups: object[], formula = String(result)): DiceRolledEvent {
  return {
    id: 'r1', userId: 'u1', userName: 'Ilse Moorcroft', characterName: null, expression, result, purpose: null,
    timestamp: '2026-12-01T12:00:00.000Z', secret: false,
    breakdown: JSON.parse(JSON.stringify({ expression, formula, total: result, rolls: groups })),
  };
}

/** A term counting dice at or over `threshold`, as the dice parser stores one. */
function atLeast(notation: string, sides: number, results: number[], threshold: number, compare = '>=') {
  const counted = results.filter((face) => (compare === '>=' ? face >= threshold : face <= threshold));
  return { type: 'dice', notation, count: results.length, sides, results, kept: counted, total: counted.length, compare, threshold };
}

/** The card's chip for a group of dice, found by its notation. */
function chipOf(container: HTMLElement, notation: string): HTMLElement {
  const chip = within(container).getByText(`${notation}:`).parentElement;
  if (!chip) throw new Error(`no chip for ${notation}`);
  return chip;
}

/** The full card, and the dense layout with its working line. */
function card(roll: DiceRolledEvent) {
  const view = render(<DiceResult roll={roll} isCurrentUser={false} />);
  return { container: view.container, unmount: view.unmount };
}
function dense(roll: DiceRolledEvent) {
  const view = render(<DiceResult roll={roll} isCurrentUser={false} dense />);
  const second = view.container.firstElementChild?.firstElementChild?.children[1];
  if (!(second instanceof HTMLElement)) throw new Error('no second line');
  return { container: view.container, second, unmount: view.unmount };
}
/** Each die drawn in `el`: its face and its classes. */
const dice = (el: Element) => [...el.querySelectorAll('[data-die]')].map((die) => ({ face: die.firstChild?.textContent, className: die.className }));
const words = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ');

const SIX = fromJson('6d6>=5', 3, [atLeast('6d6>=5', 6, [6, 5, 2, 1, 5, 3], 5)]);

it('draws the dice that did not count dimmed, with no strike, and ends the term with its successes, in the card', () => {
  const { container } = card(SIX);
  const chip = chipOf(container, '6d6>=5');
  const drawn = dice(chip);
  expect(drawn.map((die) => die.face)).toEqual(['6', '5', '2', '1', '5', '3']);
  for (const die of drawn) expect(die.className).not.toContain('line-through');
  for (const die of drawn.filter((d) => ['2', '1', '3'].includes(d.face ?? ''))) {
    expect(die.className).toContain('text-ink-muted');
    expect(die.className).not.toContain('font-bold');
  }
  for (const die of drawn.filter((d) => ['6', '5'].includes(d.face ?? ''))) expect(die.className).toContain('font-bold');
  expect(words(chip)).toMatch(/= 3 successes$/);
  expect(words(chip)).toContain('2 not counted');
  expect(container.querySelectorAll('.line-through')).toHaveLength(0);
});

it('draws the same in the two-line layout, each die that did not count followed by words for a screen reader', () => {
  const { second } = dense(SIX);
  expect(words(second)).toContain('6d6>=5[6 5 2 not counted 1 not counted 5 3 not counted = 3 successes]');
  const notCounted = [...second.querySelectorAll('.sr-only')].map((el) => el.textContent);
  expect(notCounted).toEqual([' not counted', ' not counted', ' not counted']);
  for (const die of dice(second)) expect(die.className).not.toContain('line-through');
  expect(dice(second).filter((d) => d.className.includes('text-ink-muted')).map((d) => d.face)).toEqual(['2', '1', '3']);
  expect(dice(second).filter((d) => d.className.includes('font-bold')).map((d) => d.face)).toEqual(['6', '5', '5']);
});

it.each([
  [[6, 2, 3], '= 1 success'],
  [[1, 2, 3], '= 0 successes'],
])('says "%s" as one success or none', (results, said) => {
  const roll = fromJson('3d6>=6', results.filter((f) => f >= 6).length, [atLeast('3d6>=6', 6, results, 6)]);
  const { container, unmount } = card(roll);
  expect(words(chipOf(container, '3d6>=6'))).toMatch(new RegExp(`${said}$`));
  unmount();
  expect(words(dense(roll).second)).toContain(`${said}]`);
});

it('still says "dropped" of a die a keep roll dropped, in the same roll as a count', () => {
  const roll = fromJson('2d20kh1 + 3d6>=5', 15, [
    { type: 'dice', notation: '2d20kh1', count: 2, sides: 20, results: [9, 14], kept: [14], total: 14, modifier: 'kh', modifierCount: 1 },
    atLeast('3d6>=5', 6, [5, 2, 1], 5),
  ], '14 + 1');
  const text = words(dense(roll).second);
  expect(text).toContain('[9 dropped 14] + [5 2 not counted 1 not counted = 1 success]');
});

const TEN = fromJson('10d6=2,4,6x2', 7, [{
  type: 'dice', notation: '10d6=2,4,6x2', count: 10, sides: 6,
  results: [2, 4, 5, 6, 1, 1, 3, 5, 6, 2], kept: [2, 4, 6, 6, 2], total: 7,
  compare: '=', faces: [{ face: 2, counts: 1 }, { face: 4, counts: 1 }, { face: 6, counts: 2 }],
}]);

it('marks a die that counted twice with "×2", and says so to a screen reader, in both layouts', () => {
  const { container, unmount } = card(TEN);
  const chip = chipOf(container, '10d6=2,4,6x2');
  const twice = dice(chip).filter((d) => d.face === '6');
  expect(twice).toHaveLength(2);
  expect(words(chip)).toContain('6×2 counted twice');
  expect(words(chip)).toMatch(/= 7 successes$/);
  unmount();

  const { second } = dense(TEN);
  expect(words(second)).toContain('[2 4 5 not counted 6×2 counted twice 1 not counted 1 not counted 3 not counted 5 not counted 6×2 counted twice 2 = 7 successes]');
  // The mark is text a screen reader skips: the words say it.
  for (const mark of within(second).getAllByText('×2')) expect(mark).toHaveAttribute('aria-hidden', 'true');
});

it('works out which dice counted from the dice and the rule, and shows the stored count, when the stored kept says otherwise', () => {
  const roll = fromJson('4d6>=5', 2, [{ ...atLeast('4d6>=5', 6, [6, 1, 5, 2], 5), kept: [1, 2], total: 9 }]);
  const { second } = dense(roll);
  expect(words(second)).toContain('[6 1 not counted 5 2 not counted = 9 successes]');
  const { container } = card(roll);
  expect(words(chipOf(container, '4d6>=5'))).toMatch(/= 9 successes$/);
});

it.each([
  ['3d20>=15', atLeast('3d20>=15', 20, [20, 3, 7], 15)],
  ['1d20<=5', atLeast('1d20<=5', 20, [1], 5, '<=')],
  ['3d20<=10', atLeast('3d20<=10', 20, [1, 15, 18], 10, '<=')],
  ['2d20=1,2', { type: 'dice', notation: '2d20=1,2', count: 2, sides: 20, results: [1, 9], kept: [1], total: 1, compare: '=', faces: [{ face: 1, counts: 1 }, { face: 2, counts: 1 }] }],
])('puts up no critical, no critical colour and no "Fumble!" for %s, in either layout', (expression, group) => {
  const roll = fromJson(expression, group.total, [group]);
  for (const draw of [card, dense]) {
    const { container, unmount } = draw(roll);
    expect(container).not.toHaveTextContent(/critical|crit!|fumble/i);
    expect(container.innerHTML).not.toMatch(/success-ink|danger-ink|bg-success|bg-danger/);
    unmount();
  }
});

it.each([
  ['compare a word', { compare: 'junk', threshold: 5 }],
  ['compare a number', { compare: 7, threshold: 5 }],
  ['threshold a string', { compare: '>=', threshold: '5' }],
  ['threshold a fraction', { compare: '>=', threshold: 4.5 }],
  ['threshold missing', { compare: '<=' }],
  ['faces a string', { compare: '=', faces: 'x' }],
  ['a face a string, counting three', { compare: '=', faces: [{ face: '6', counts: 3 }] }],
  ['a face counting three', { compare: '=', faces: [{ face: 6, counts: 3 }] }],
  ['a face null', { compare: '=', faces: [null] }],
])('draws a term with %s as an ordinary term, and throws nothing', (_shape, rule) => {
  const roll = fromJson('3d6', 2, [{ type: 'dice', notation: '3d6', count: 3, sides: 6, results: [6, 1, 5], kept: [6, 5], total: 2, ...rule }]);
  for (const draw of [card, dense]) {
    const { container, unmount } = draw(roll);
    expect(container).not.toHaveTextContent(/success|not counted|×2/);
    expect(container.querySelectorAll('[data-die]')).toHaveLength(3);
    unmount();
  }
});

it.each([
  ['kept missing', { kept: undefined }],
  ['results missing', { results: undefined }],
])('draws a counting term with %s, and throws nothing', (_shape, over) => {
  const roll = fromJson('3d6>=5', 2, [{ ...atLeast('3d6>=5', 6, [6, 1, 5], 5), ...over }]);
  for (const draw of [card, dense]) {
    const { container, unmount } = draw(roll);
    expect(container).toHaveTextContent('3d6>=5');
    expect(container).toHaveTextContent('2');
    unmount();
  }
});

// The card's formula line under a lone count said only the count again,
// "Formula: 3" under a total of 3. It goes where it would only repeat the
// count, and stays for anything with arithmetic and for a lone sum of dice.
it('leaves out the formula line of a lone count, and keeps it for a count with arithmetic and for a sum', () => {
  const lone = card(SIX);
  expect(within(lone.container).queryByText(/^Formula:/)).toBeNull();
  expect(words(chipOf(lone.container, '6d6>=5'))).toMatch(/= 3 successes$/);
  lone.unmount();

  const plusOne = fromJson('6d6>=5 + 1', 4, [atLeast('6d6>=5', 6, [6, 5, 2, 1, 5, 3], 5), { type: 'modifier', value: 1 }], '3 + 1');
  const sum = card(plusOne);
  expect(within(sum.container).getByText(/^Formula:/).parentElement).toHaveTextContent('Formula: 3 + 1');
  sum.unmount();

  const plain = fromJson('1d20', 14, [{ type: 'dice', notation: '1d20', count: 1, sides: 20, results: [14], kept: [14], total: 14 }]);
  expect(within(card(plain).container).getByText(/^Formula:/).parentElement).toHaveTextContent('Formula: 14');
});
