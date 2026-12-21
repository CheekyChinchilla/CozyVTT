/**
 * The dice log shows the whole of what a roll is for.
 *
 * The first line of an entry cut the purpose short with an ellipsis, on a
 * desktop as on a phone: "Strike: Harbour hook - ..." hid what was rolled
 * and its target. The purpose now wraps onto further lines, breaking inside
 * a word too long for the line: up to three lines in the compact log, where
 * a phone shows two rolls at once, and all of it in the full card.
 * The name, the Secret mark and the time keep their place. The test cannot
 * measure a layout, so it holds the classes that decide one.
 */

import { describe, it, expect, vi } from 'vitest';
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

const PURPOSE = 'Strike: Harbour hook - target: 45';
/** The longest purpose the server stores, as one word. */
const UNBROKEN = 'Q'.repeat(300);

const roll = (over: Partial<DiceRolledEvent> = {}): DiceRolledEvent => ({
  id: 'r1',
  userId: 'u1',
  userName: 'Odile Marsh',
  characterName: 'Wren Tallow',
  expression: '1d100',
  result: 32,
  purpose: PURPOSE,
  // Long enough ago to be shown as a time of day.
  timestamp: '2026-01-05T08:23:00Z',
  secret: true,
  breakdown: {
    expression: '1d100',
    formula: '32',
    total: 32,
    rolls: [{ type: 'dice', notation: '1d100', count: 1, sides: 100, results: [32], kept: [32], total: 32 }],
  },
  ...over,
});

const classes = (el: Element) => el.className.split(/\s+/);

/** Classes that keep text on one line and cut it short. */
const CUTTING = ['truncate', 'overflow-hidden', 'text-ellipsis', 'whitespace-nowrap', 'line-clamp-1'];

/** The element that draws the purpose: the innermost one holding all its text. */
function purposeOf(root: HTMLElement, text: string): HTMLElement {
  return within(root).getByText((_, el) => el?.textContent?.includes(text) === true && ![...(el?.children ?? [])].some((child) => child.textContent?.includes(text)));
}

function expectWraps(purpose: HTMLElement) {
  for (const cut of CUTTING) expect(classes(purpose), cut).not.toContain(cut);
  expect(classes(purpose)).toEqual(expect.arrayContaining(['min-w-0', 'wrap-anywhere']));
}

describe('the compact log', () => {
  function renderDense(r: DiceRolledEvent) {
    const view = render(<DiceResult roll={r} isCurrentUser={false} dense />);
    const entry = view.container.firstElementChild as HTMLElement;
    const first = entry.children[0].children[0] as HTMLElement;
    return { entry, first };
  }

  it('wraps the purpose onto further lines', () => {
    const { first } = renderDense(roll());
    const purpose = purposeOf(first, PURPOSE);
    expectWraps(purpose);
    // The purpose may take the next line where the line has too little room left.
    expect(classes(purpose.parentElement as HTMLElement)).toEqual(expect.arrayContaining(['flex', 'flex-wrap', 'min-w-0']));
  });

  it('shows at most three lines of a purpose, so one long one cannot fill a phone\'s log, and gives the whole of it as a title', () => {
    const { first } = renderDense(roll({ purpose: UNBROKEN }));
    const purpose = purposeOf(first, UNBROKEN);
    expect(classes(purpose)).toContain('line-clamp-3');
    expect(purpose).toHaveAttribute('title', UNBROKEN);
  });

  it('keeps the name, the Secret mark and the time in their place', () => {
    const { first } = renderDense(roll());
    const purpose = purposeOf(first, PURPOSE);
    const wrapping = purpose.parentElement as HTMLElement;
    const name = within(first).getByText('Wren Tallow').parentElement as HTMLElement;
    const badge = within(first).getByText(/Secret/);
    const time = within(first).getByText(new Date('2026-01-05T08:23:00Z').toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    // Name, Secret mark and purpose in the order a screen reader reads them.
    expect([...wrapping.children]).toEqual([name, badge, purpose]);
    expect(classes(name)).toEqual(expect.arrayContaining(['shrink-0', 'max-w-full']));
    expect(classes(badge)).toContain('shrink-0');
    // The time stands outside the lines the purpose wraps on, at the top.
    expect(wrapping.contains(time)).toBe(false);
    expect(time.parentElement).toBe(first);
    expect(classes(time)).toContain('shrink-0');
    expect(classes(first)).toContain('items-start');
  });

  it('draws a 300 character purpose with no spaces whole', () => {
    const { first } = renderDense(roll({ purpose: UNBROKEN }));
    const purpose = purposeOf(first, UNBROKEN);
    expect(purpose.textContent).toContain(UNBROKEN);
    expectWraps(purpose);
  });
});

describe('the full card', () => {
  it('wraps the purpose onto further lines', () => {
    const { container } = render(<DiceResult roll={roll()} isCurrentUser={false} />);
    const purpose = purposeOf(container as HTMLElement, PURPOSE);
    expect(purpose.textContent).toBe(PURPOSE);
    expectWraps(purpose);
  });

  it('draws a 300 character purpose with no spaces whole', () => {
    const { container } = render(<DiceResult roll={roll({ purpose: UNBROKEN })} isCurrentUser={false} />);
    const purpose = purposeOf(container as HTMLElement, UNBROKEN);
    expect(purpose.textContent).toBe(UNBROKEN);
    expectWraps(purpose);
    // The card has the room: nothing of the purpose is held back.
    expect(classes(purpose).some((name) => name.startsWith('line-clamp'))).toBe(false);
  });
});
