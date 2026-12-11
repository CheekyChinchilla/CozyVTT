/**
 * Rolling from a Horror d100 sheet with the keyboard. Every characteristic,
 * skill and weapon that rolls takes the focus in the tab order and is named
 * for what it rolls, with its target; Enter or Space rolls it as a click
 * does. A click still rolls once. A Horror d100 roll has no roll menu: it is
 * always one d100.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HorrorD100CharacterView } from '../HorrorD100CharacterView';
import { WeaponsList } from '../components/WeaponsList';
import { blankSkills, horrorD100Character } from './sheetFixture';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

type User = ReturnType<typeof userEvent.setup>;

/** Presses Tab until `element` has the focus, as a keyboard user reaches it. */
async function tabTo(user: User, element: HTMLElement) {
  for (let presses = 0; presses < 300 && document.activeElement !== element; presses += 1) await user.tab();
  expect(element).toHaveFocus();
}

const fist = { name: 'Fist', skill: 'Brawl', skillValue: 25, damage: '1D3+dm', range: 'Short', attacks: 1 };

function sheet() {
  const onRoll = vi.fn();
  const skills = blankSkills({ languageOwn: { language: 'Portuguese', value: 70, experienceCheck: true } });
  render(<HorrorD100CharacterView character={horrorD100Character({ skills })} onRoll={onRoll} />);
  return onRoll;
}

function weapons() {
  const onRoll = vi.fn();
  render(<WeaponsList weapons={[fist]} damageModifier="+1D4" skills={{ brawl: { value: 55, experienceCheck: false } }} onRoll={onRoll} />);
  return onRoll;
}

describe('the characteristics and skills of a Horror d100 sheet, from the keyboard', () => {
  it('are reached with Tab, each named for what it rolls', async () => {
    const user = userEvent.setup();
    sheet();
    await tabTo(user, screen.getByRole('button', { name: 'Roll Effort (STR×5, target: 50%)' }));
    await user.click(screen.getByRole('tab', { name: 'Skills' }));
    await tabTo(user, screen.getByRole('button', { name: 'Roll Spot, target 25%' }));
    await tabTo(user, screen.getByRole('button', { name: 'Roll Language (Own) (Portuguese), target 70%' }));
  });

  it('roll on Enter and on Space, and Space does not scroll the page', async () => {
    const user = userEvent.setup();
    const onRoll = sheet();
    screen.getByRole('button', { name: 'Roll Luck (POW×5, target: 50%)' }).focus();
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('tab', { name: 'Skills' }));
    const spot = screen.getByRole('button', { name: 'Roll Spot, target 25%' });
    spot.focus();
    await user.keyboard(' ');

    expect(onRoll.mock.calls).toEqual([
      ['1d100', 'Luck (POW×5) — target: 50%'],
      ['1d100', 'Spot — target: 25%'],
    ]);
    expect(fireEvent.keyDown(spot, { key: ' ' })).toBe(false);
  });

  it('roll once for a click', async () => {
    const user = userEvent.setup();
    const onRoll = sheet();
    await user.click(screen.getByRole('button', { name: 'Roll Effort (STR×5, target: 50%)' }));
    expect(onRoll).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('tab', { name: 'Skills' }));
    await user.click(screen.getByRole('button', { name: 'Roll Spot, target 25%' }));
    expect(onRoll).toHaveBeenCalledTimes(2);
  });

  it('leave the experience check, the base and the value readable beside the skill', async () => {
    const user = userEvent.setup();
    sheet();
    await user.click(screen.getByRole('tab', { name: 'Skills' }));
    const own = screen.getByRole('button', { name: 'Roll Language (Own) (Portuguese), target 70%' });
    expect(own.querySelector('[role="img"]')).toBeNull();
    expect(own.parentElement?.querySelector('[role="img"]')).toHaveAccessibleName('Experience check ticked');
  });

  it('are not offered where the sheet cannot roll', () => {
    render(<HorrorD100CharacterView character={horrorD100Character()} />);
    expect(screen.queryByRole('button', { name: /^Roll / })).toBeNull();
  });
});

describe('a Horror d100 weapon, from the keyboard', () => {
  it('rolls its skill and its damage apart, each once, by Enter, Space or a click', async () => {
    const user = userEvent.setup();
    const onRoll = weapons();
    const skill = screen.getByRole('button', { name: 'Roll Fist (Brawl), target 55%' });
    const damage = screen.getByRole('button', { name: 'Roll Fist Damage, 1D3+1D4' });

    await tabTo(user, skill);
    await user.keyboard('{Enter}');
    await tabTo(user, damage);
    await user.keyboard(' ');
    await user.click(skill);
    await user.click(damage);

    expect(onRoll.mock.calls).toEqual([
      ['1d100', 'Fist (Brawl) — target: 55%'],
      ['1D3+1D4', 'Fist Damage'],
      ['1d100', 'Fist (Brawl) — target: 55%'],
      ['1D3+1D4', 'Fist Damage'],
    ]);
  });

  it('puts no control that rolls inside another, and leaves the table its cells', () => {
    weapons();
    for (const control of screen.getAllByRole('button', { name: /^Roll Fist/ })) {
      expect(control.tagName).not.toBe('TD');
      expect(control.tagName).not.toBe('TR');
      expect(control.querySelector('[role="button"], button')).toBeNull();
      expect(control.parentElement?.closest('[role="button"], button')).toBeNull();
    }
  });
});
