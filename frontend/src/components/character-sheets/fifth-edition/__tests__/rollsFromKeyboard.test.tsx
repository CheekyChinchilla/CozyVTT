/**
 * Rolling from a 5E sheet with the keyboard. Every stat that rolls takes the
 * focus in the tab order and is named for what it rolls; Enter or Space rolls
 * it as a click does, in the sheet's Roll mode; Shift+F10 or the menu key
 * opens its roll menu, which Escape closes with the focus back on the stat. A
 * click still rolls once.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FifthEditionCharacterView } from '../FifthEditionCharacterView';
import { fifthEditionCharacter } from './fifthEditionFixture';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

type User = ReturnType<typeof userEvent.setup>;

const spear = { name: 'Spear', attackBonus: 4, damageRoll: '1d6+2', damageType: 'piercing', range: 20, properties: [], notes: '',
  additionalDamage: [{ label: 'Two-handed', damageRoll: '1d8+2' }] };

/** Presses Tab until `element` has the focus, as a keyboard user reaches it. */
async function tabTo(user: User, element: HTMLElement) {
  for (let presses = 0; presses < 300 && document.activeElement !== element; presses += 1) await user.tab();
  expect(element).toHaveFocus();
}

function sheet(props: Partial<Parameters<typeof FifthEditionCharacterView>[0]> = {}, overrides: Record<string, unknown> = {}) {
  const onRoll = vi.fn();
  render(<FifthEditionCharacterView character={fifthEditionCharacter(overrides)} onRoll={onRoll} {...props} />);
  return onRoll;
}

describe('the stats of a 5E sheet, from the keyboard', () => {
  it('are reached with Tab, each named for what it rolls', async () => {
    const user = userEvent.setup();
    sheet();
    for (const name of ['Roll Strength Check, +0', 'Roll Dexterity Save, +0', 'Roll Stealth Check, +0']) {
      const stat = screen.getByRole('button', { name });
      expect(stat).toHaveAttribute('tabindex', '0');
      await tabTo(user, stat);
    }
    await user.click(screen.getByRole('tab', { name: 'Combat' }));
    await tabTo(user, screen.getByRole('button', { name: 'Spend a Hit Die (Fighter): roll d10+0' }));
  });

  it('roll on Enter and on Space in the Roll mode set, and Space does not scroll the page', async () => {
    const user = userEvent.setup();
    const onRoll = sheet({ rollMode: 'advantage' });
    const strength = screen.getByRole('button', { name: 'Roll Strength Check, +0' });
    strength.focus();

    await user.keyboard('{Enter}');
    expect(onRoll).toHaveBeenCalledTimes(1);
    expect(onRoll).toHaveBeenLastCalledWith('2d20kh1+0', 'Strength Check (Advantage)');

    const stealth = screen.getByRole('button', { name: 'Roll Stealth Check, +0' });
    stealth.focus();
    await user.keyboard(' ');
    expect(onRoll).toHaveBeenCalledTimes(2);
    expect(onRoll).toHaveBeenLastCalledWith('2d20kh1+0', 'Stealth Check (Advantage)');

    // The browser scrolls on a Space it is left to handle.
    expect(fireEvent.keyDown(stealth, { key: ' ' })).toBe(false);
  });

  it('roll once for a key held down', () => {
    const onRoll = sheet();
    const save = screen.getByRole('button', { name: 'Roll Dexterity Save, +0' });
    fireEvent.keyDown(save, { key: 'Enter' });
    fireEvent.keyDown(save, { key: 'Enter', repeat: true });
    fireEvent.keyDown(save, { key: 'Enter', repeat: true });
    expect(onRoll).toHaveBeenCalledTimes(1);
  });

  it('roll once for a click', async () => {
    const user = userEvent.setup();
    const onRoll = sheet();
    await user.click(screen.getByRole('button', { name: 'Roll Strength Check, +0' }));
    await user.click(screen.getByRole('button', { name: 'Roll Dexterity Save, +0' }));
    await user.click(screen.getByRole('button', { name: 'Roll Stealth Check, +0' }));
    expect(onRoll.mock.calls).toEqual([
      ['1d20+0', 'Strength Check'],
      ['1d20+0', 'Dexterity Save'],
      ['1d20+0', 'Stealth Check'],
    ]);
  });

  it('spend a hit die from the keyboard, once', async () => {
    const user = userEvent.setup();
    const onSpendHitDie = vi.fn();
    const onRoll = sheet({ onSpendHitDie });
    await user.click(screen.getByRole('tab', { name: 'Combat' }));
    screen.getByRole('button', { name: 'Spend a Hit Die (Fighter): roll d10+0' }).focus();
    await user.keyboard('{Enter}');
    expect(onRoll).toHaveBeenCalledTimes(1);
    expect(onRoll).toHaveBeenCalledWith('d10+0', 'Spend a Hit Die (Fighter)');
    await waitFor(() => expect(onSpendHitDie).toHaveBeenCalledWith(0));
  });

  // The row stays where the keyboard left it, saying it has nothing to
  // spend, so the focus is not dropped to the top of the page.
  it('keep the focus on a hit die row once its last die is spent', async () => {
    const user = userEvent.setup();
    const onRoll = sheet({ onSpendHitDie: vi.fn() }, { hitDice: [{ class: 'Fighter', die: 'd10', maximum: 1, remaining: 0 }] });
    await user.click(screen.getByRole('tab', { name: 'Combat' }));
    const spent = screen.getByRole('button', { name: /Hit Die .*none left/ });
    expect(spent).toHaveAttribute('aria-disabled', 'true');
    expect(spent).toHaveAttribute('tabindex', '0');
    spent.focus();
    await user.keyboard('{Enter}');
    await user.click(spent);
    expect(onRoll).not.toHaveBeenCalled();
  });

  it('are not offered where the sheet cannot roll', () => {
    render(<FifthEditionCharacterView character={fifthEditionCharacter()} />);
    expect(screen.queryByRole('button', { name: /^Roll / })).toBeNull();
    expect(screen.getByText('dexterity').closest('[tabindex]')).toBeNull();
  });
});

describe('the roll menu of a 5E stat, from the keyboard', () => {
  it('opens on Shift+F10, and Escape closes it with the focus back on the stat', async () => {
    const user = userEvent.setup();
    sheet();
    const save = screen.getByRole('button', { name: 'Roll Dexterity Save, +0' });
    save.focus();

    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(screen.getByRole('menu', { name: 'Dexterity Save' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Normal' })).toHaveFocus());

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(save).toHaveFocus();
  });

  it('opens on the menu key, rolls the choice made with the arrows and Enter, once, and gives the focus back', async () => {
    const user = userEvent.setup();
    const onRoll = sheet();
    const skill = screen.getByRole('button', { name: 'Roll Stealth Check, +0' });
    skill.focus();

    await user.keyboard('{ContextMenu}');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Normal' })).toHaveFocus());
    await user.keyboard('{ArrowDown}{Enter}');

    expect(onRoll.mock.calls).toEqual([['2d20kh1+0', 'Stealth Check (Advantage)']]);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(skill).toHaveFocus();
  });

  it('opens once for the menu key, though the browser follows the key with a contextmenu of its own', async () => {
    const user = userEvent.setup();
    sheet();
    const save = screen.getByRole('button', { name: 'Roll Dexterity Save, +0' });
    save.focus();

    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(fireEvent.contextMenu(save, { clientX: 0, clientY: 0 })).toBe(false);
    expect(screen.getAllByRole('menu')).toHaveLength(1);
  });

  it('keeps the browser\'s own menu from opening over it', async () => {
    const user = userEvent.setup();
    sheet();
    screen.getByRole('button', { name: 'Roll Dexterity Save, +0' }).focus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    const normal = await screen.findByRole('menuitem', { name: 'Normal' });
    expect(fireEvent.contextMenu(normal)).toBe(false);
  });
});

describe('an attack on a 5E sheet, from the keyboard', () => {
  async function combat(props: Partial<Parameters<typeof FifthEditionCharacterView>[0]> = {}) {
    const user = userEvent.setup();
    const onRoll = sheet(props, { attacks: [spear] });
    await user.click(screen.getByRole('tab', { name: 'Combat' }));
    onRoll.mockClear();
    return { user, onRoll };
  }

  it('rolls the attack, its damage and its other damage apart, each once, by Enter, Space or a click', async () => {
    const { user, onRoll } = await combat({ rollMode: 'disadvantage' });
    const attack = screen.getByRole('button', { name: 'Roll Spear Attack, +4' });
    const damage = screen.getByRole('button', { name: 'Roll Spear Damage, 1d6+2' });
    const twoHanded = screen.getByRole('button', { name: 'Roll Spear Damage (Two-handed), 1d8+2' });

    await tabTo(user, attack);
    await user.keyboard('{Enter}');
    await tabTo(user, damage);
    await user.keyboard(' ');
    await tabTo(user, twoHanded);
    await user.keyboard('{Enter}');
    await user.click(attack);
    await user.click(damage);

    expect(onRoll.mock.calls).toEqual([
      ['2d20kl1+4', 'Spear Attack (Disadvantage)'],
      ['1d6+2', 'Spear Damage'],
      ['1d8+2', 'Spear Damage (Two-handed)'],
      ['2d20kl1+4', 'Spear Attack (Disadvantage)'],
      ['1d6+2', 'Spear Damage'],
    ]);
  });

  it('opens the attack\'s roll menu on Shift+F10, and Escape gives the focus back', async () => {
    const { user } = await combat();
    const attack = screen.getByRole('button', { name: 'Roll Spear Attack, +4' });
    attack.focus();

    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(screen.getByRole('menu', { name: 'Spear Attack' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Normal' })).toHaveFocus());
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('menu')).toBeNull();
    expect(attack).toHaveFocus();
  });

  // Damage is no d20 test: neither the menu key nor a right-click on it
  // opens the attack's menu, which would roll the attack.
  it('opens no menu from the attack\'s damage, by the menu key or a right-click', async () => {
    const { user } = await combat();
    for (const name of ['Roll Spear Damage, 1d6+2', 'Roll Spear Damage (Two-handed), 1d8+2']) {
      const damage = screen.getByRole('button', { name });
      damage.focus();
      await user.keyboard('{Shift>}{F10}{/Shift}');
      expect(screen.queryByRole('menu')).toBeNull();
      fireEvent.keyDown(damage, { key: 'ContextMenu' });
      expect(screen.queryByRole('menu')).toBeNull();
      fireEvent.contextMenu(damage);
      expect(screen.queryByRole('menu')).toBeNull();
    }
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Roll Spear Attack, +4' }));
    expect(screen.getByRole('menu', { name: 'Spear Attack' })).toBeInTheDocument();
  });

  it('puts no control that rolls inside another', async () => {
    await combat();
    for (const control of screen.getAllByRole('button', { name: /^Roll Spear/ })) {
      expect(control.querySelector('[role="button"], button')).toBeNull();
      expect(control.parentElement?.closest('[role="button"], button')).toBeNull();
    }
  });
});
