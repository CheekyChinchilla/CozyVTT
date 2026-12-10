/**
 * Rolling from a Fantasy d20 sheet with the keyboard. Every test that rolls
 * takes the focus in the tab order and is named for what it rolls; Enter or
 * Space rolls it as a click does, in the sheet's Roll mode (Fortune and
 * Misfortune); Shift+F10 opens its roll menu, which Escape closes with the
 * focus back on it. A click still rolls once.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FantasyD20CharacterView } from '../FantasyD20CharacterView';
import { fantasyD20Character } from './fantasyD20Fixture';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

type User = ReturnType<typeof userEvent.setup>;

const longsword = { name: 'Longsword', type: 'melee', attackBonus: 7, damageRoll: '1d8+4', damageType: 'slashing' };
const lore = { name: 'Sailing Lore', attribute: 'intelligence', proficiencyRank: 'untrained', itemBonus: 0, bonus: 0 };

/** Presses Tab until `element` has the focus, as a keyboard user reaches it. */
async function tabTo(user: User, element: HTMLElement) {
  for (let presses = 0; presses < 300 && document.activeElement !== element; presses += 1) await user.tab();
  expect(element).toHaveFocus();
}

function sheet(props: Partial<Parameters<typeof FantasyD20CharacterView>[0]> = {}) {
  const onRoll = vi.fn();
  const character = fantasyD20Character({
    strikes: [longsword],
    loreSkills: [lore],
    perception: { proficiencyRank: 'untrained', itemBonus: 0, bonus: 0, senses: ['Low-light vision'] },
  });
  render(<FantasyD20CharacterView character={character} onRoll={onRoll} {...props} />);
  return onRoll;
}

const NAMES = [
  'Roll Strength Check, +0',
  'Roll Reflex Save, +0',
  'Roll Perception, +0',
  'Roll Stealth Check, +0',
  'Roll Sailing Lore Check, +0',
  'Roll Longsword Strike, +7',
  'Roll Longsword Damage, 1d8+4',
];

describe('the tests of a Fantasy d20 sheet, from the keyboard', () => {
  it('are reached with Tab, each named for what it rolls', async () => {
    const user = userEvent.setup();
    sheet();
    for (const name of NAMES) await tabTo(user, screen.getByRole('button', { name }));
  });

  it('describe Perception with the senses written under it', () => {
    sheet();
    expect(screen.getByRole('button', { name: 'Roll Perception, +0' })).toHaveAccessibleDescription('Low-light vision');
  });

  it('roll on Enter and on Space in the Roll mode set, and Space does not scroll the page', async () => {
    const user = userEvent.setup();
    const onRoll = sheet({ rollMode: 'advantage' });

    screen.getByRole('button', { name: 'Roll Strength Check, +0' }).focus();
    await user.keyboard('{Enter}');
    screen.getByRole('button', { name: 'Roll Reflex Save, +0' }).focus();
    await user.keyboard(' ');
    screen.getByRole('button', { name: 'Roll Perception, +0' }).focus();
    await user.keyboard('{Enter}');
    screen.getByRole('button', { name: 'Roll Sailing Lore Check, +0' }).focus();
    await user.keyboard(' ');
    screen.getByRole('button', { name: 'Roll Longsword Strike, +7' }).focus();
    await user.keyboard('{Enter}');
    screen.getByRole('button', { name: 'Roll Longsword Damage, 1d8+4' }).focus();
    await user.keyboard('{Enter}');

    expect(onRoll.mock.calls).toEqual([
      ['2d20kh1+0', 'Strength Check (Fortune)'],
      ['2d20kh1+0', 'Reflex Save (Fortune)'],
      ['2d20kh1+0', 'Perception (Fortune)'],
      ['2d20kh1+0', 'Sailing Lore Check (Fortune)'],
      ['2d20kh1+7', 'Longsword Strike (Fortune)'],
      // Damage is no test, and rolls as written.
      ['1d8+4', 'Longsword Damage'],
    ]);
    expect(fireEvent.keyDown(screen.getByRole('button', { name: 'Roll Stealth Check, +0' }), { key: ' ' })).toBe(false);
  });

  it('roll once for a click', async () => {
    const user = userEvent.setup();
    const onRoll = sheet();
    for (const name of NAMES) await user.click(screen.getByRole('button', { name }));
    expect(onRoll).toHaveBeenCalledTimes(NAMES.length);
  });

  it('put no control that rolls inside another', () => {
    sheet();
    for (const name of NAMES) {
      const control = screen.getByRole('button', { name });
      expect(control.querySelector('[role="button"], button')).toBeNull();
      expect(control.parentElement?.closest('[role="button"], button')).toBeNull();
    }
  });
});

describe('the roll menu of a Fantasy d20 test, from the keyboard', () => {
  it('opens on Shift+F10 with Fortune and Misfortune, and Escape closes it with the focus back on the test', async () => {
    const user = userEvent.setup();
    sheet();
    const strike = screen.getByRole('button', { name: 'Roll Longsword Strike, +7' });
    strike.focus();

    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(screen.getByRole('menu', { name: 'Longsword Strike' })).toBeInTheDocument();
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Normal', 'Fortune', 'Misfortune']);
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Normal' })).toHaveFocus());

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(strike).toHaveFocus();
  });

  it('rolls the choice made from the keyboard once, and gives the focus back', async () => {
    const user = userEvent.setup();
    const onRoll = sheet();
    const perception = screen.getByRole('button', { name: 'Roll Perception, +0' });
    perception.focus();

    await user.keyboard('{Shift>}{F10}{/Shift}');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Normal' })).toHaveFocus());
    await user.keyboard('{End}{Enter}');

    expect(onRoll.mock.calls).toEqual([['2d20kl1+0', 'Perception (Misfortune)']]);
    expect(perception).toHaveFocus();
  });
});
