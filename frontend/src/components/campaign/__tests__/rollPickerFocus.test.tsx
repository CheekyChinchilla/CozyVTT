/**
 * The roll pickers and the keyboard on a computer.
 *
 * Each picker is a dialog named for whom it rolls. As it opens it takes the
 * focus, on its first control, as a dialog's focus trap does
 * (hooks/useFocusTrap.ts); Tab and Shift+Tab stay inside it while it is
 * open; Escape closes it. However it closes, by Escape, by a roll or by its
 * Close, the focus goes back to the control that opened it.
 */

import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import CharacterRollPicker from '../CharacterRollPicker';
import NpcRollPicker from '../NpcRollPicker';
import userEvent from '@testing-library/user-event';
import { waitForDialogFocus } from '@/test/dialogFocus';
import type { Character, NpcStatBlock, Token } from '@/types';
import type { FantasyD20CharacterData } from '@/types/game-systems';
import { GameSystem, TokenLayer, TokenType } from '@/types';

const maren: Character = {
  id: 'char-1',
  userId: 'alice',
  campaignId: 'camp-1',
  gameSystem: GameSystem.FANTASY_D20,
  name: 'Maren',
  data: {
    characterName: 'Maren',
    class: 'Warden',
    level: 3,
    ancestry: 'Human',
    heritage: 'Versatile',
    attributes: {
      strength: { score: 18, modifier: 4 },
      dexterity: { score: 12, modifier: 1 },
      constitution: { score: 14, modifier: 2 },
      intelligence: { score: 10, modifier: 0 },
      wisdom: { score: 12, modifier: 1 },
      charisma: { score: 16, modifier: 3 },
    },
  } satisfies FantasyD20CharacterData,
  tokenImageUrl: null,
  createdAt: '',
  updatedAt: '',
};

const statBlock: NpcStatBlock = {
  ac: 15,
  hpMax: 7,
  speed: '30 ft.',
  abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 },
  actions: [{ name: 'Handaxe', description: 'Melee Weapon Attack: +3 to hit, reach 5 ft. Hit: 4 (1d6 + 1) slashing damage.' }],
};

const goblin: Token = {
  id: 'g', name: 'Goblin', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, statBlock,
};

type Which = 'character' | 'creature';

/** A page with a button that opens the picker, as the roster's, the map's and the tracker's menus do. */
function Host({ which }: { which: Which }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open picker</button>
      {open && which === 'character' && (
        <CharacterRollPicker character={maren} onRoll={() => undefined} onClose={close} anchorX={0} anchorY={0} />
      )}
      {open && which === 'creature' && (
        <NpcRollPicker token={goblin} gameSystem="FIFTH_EDITION" onRoll={() => undefined} onClose={close} anchorX={0} anchorY={0} />
      )}
    </>
  );
}

const cases: [Which, string, RegExp][] = [
  ['character', 'Roll for Maren', /^STR /],
  ['creature', 'Roll for Goblin', /^Handaxe \(Attack/],
];

/** Opens the picker from its button, with the focus on the button, and waits for the trap's frame. */
async function openPicker(which: Which): Promise<{ opener: HTMLElement; dialog: HTMLElement }> {
  render(<Host which={which} />);
  const opener = screen.getByRole('button', { name: 'Open picker' });
  opener.focus();
  fireEvent.click(opener);
  const dialog = await waitForDialogFocus(screen.getByRole('dialog'));
  return { opener, dialog };
}

describe.each(cases)('the %s roll picker', (which, title, roll) => {
  it(`is a dialog named ${title}`, async () => {
    const { dialog } = await openPicker(which);
    expect(dialog).toHaveAccessibleName(title);
    expect(dialog).toHaveAttribute('aria-modal', 'true');
  });

  it('takes the focus on its first control as it opens', async () => {
    const { dialog } = await openPicker(which);
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Close' }));
  });

  it('closes on Escape and gives the focus back to the control that opened it', async () => {
    const { opener } = await openPicker(which);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(opener);
  });

  it('gives the focus back once a roll is chosen', async () => {
    const { opener, dialog } = await openPicker(which);
    fireEvent.click(within(dialog).getByRole('button', { name: roll }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(opener);
  });

  // It went to the dialog's own box, with no ring, and Tab began again at Close.
  it.each(['{Enter}', ' '])('has the focus on the Roll mode button after a mode is chosen with %j', async (key) => {
    const { dialog } = await openPicker(which);
    const mode = within(dialog).getByRole('button', { name: 'Roll mode: Normal' });
    mode.focus();
    await userEvent.keyboard(key);
    await userEvent.keyboard(`{ArrowDown}{ArrowDown}${key}`);
    expect(mode).toHaveAccessibleName(/^Roll mode: (Advantage|Fortune)$/);
    expect(mode).toHaveAttribute('aria-expanded', 'false');
    expect(mode).toHaveFocus();
  });

  it('gives the focus back when its Close is pressed', async () => {
    const { opener, dialog } = await openPicker(which);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(opener);
  });

  it('keeps Tab and Shift+Tab inside it', async () => {
    const { dialog } = await openPicker(which);
    // The custom roll's label box is its last control.
    const controls = [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')];
    expect(controls[controls.length - 1]).toBe(within(dialog).getByPlaceholderText(/^Label/));
    const first = controls[0];
    const last = controls[controls.length - 1];

    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);

    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
  });
});
