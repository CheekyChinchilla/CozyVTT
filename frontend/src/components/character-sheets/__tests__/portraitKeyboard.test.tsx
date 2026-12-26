/**
 * A character's portrait is chosen with the keyboard too.
 *
 * Each sheet editor drew it as a label over a hidden file box, so only a
 * pointer reached it: it took no focus and no key press.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Character, CharacterData } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { FifthEditionCharacterEditor } from '../fifth-edition/FifthEditionCharacterEditor';
import { FantasyD20CharacterEditor } from '../fantasy-d20/FantasyD20CharacterEditor';
import { HorrorD100CharacterEditor } from '../horror-d100/HorrorD100CharacterEditor';
import { FlexibleCharacterSheet } from '../FlexibleCharacterSheet';
import { PackageSheetEditor } from '../package/PackageSheetEditor';
import { fifthEditionCharacter } from '../fifth-edition/__tests__/fifthEditionFixture';
import { fantasyD20Character } from '../fantasy-d20/__tests__/fantasyD20Fixture';
import { horrorD100Character } from '../horror-d100/__tests__/sheetFixture';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

beforeEach(() => clearInstalledSystems());

/** A save that never answers, so the editor stays at "Saving...". */
const save = () => new Promise<void>(() => undefined);

const flexible = {
  id: 'flex-1', userId: 'u1', name: 'Wren Tallow', gameSystem: null, tokenImageUrl: null, data: { sections: [] },
  updatedAt: '2026-01-01T00:00:00.000Z',
} as unknown as Character;

const packaged: Character = {
  id: 'char-1', userId: 'u1', campaignId: 'camp-1', gameSystem: EXAMPLE_ID, name: 'Wren Tallow', tokenImageUrl: null,
  data: { name: 'Wren Tallow' } as unknown as CharacterData,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

function showPackaged() {
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  const entry = installedEntry(EXAMPLE_ID);
  if (entry === undefined) throw new Error('The definition was not held');
  render(<PackageSheetEditor character={packaged} entry={entry} onSave={save} onCancel={vi.fn()} />);
}

describe.each([
  ['5E', () => { render(<FifthEditionCharacterEditor character={fifthEditionCharacter()} onSave={save} onCancel={vi.fn()} />); }],
  ['Fantasy d20', () => { render(<FantasyD20CharacterEditor character={fantasyD20Character()} onSave={save} onCancel={vi.fn()} />); }],
  ['Horror d100', () => { render(<HorrorD100CharacterEditor character={horrorD100Character()} onSave={save} onCancel={vi.fn()} />); }],
  ['flexible', () => { render(<FlexibleCharacterSheet character={flexible} mode="edit" onSave={save} />); }],
  ['package', showPackaged],
])('the portrait in the %s editor', (_sheet, show) => {
  const picker = () => document.querySelector('input[type="file"][accept="image/*"]') as HTMLInputElement;

  it('is reached by Tab, and opens the picker with Enter and with Space', async () => {
    const user = userEvent.setup();
    show();
    const opened = vi.fn();
    picker().addEventListener('click', opened);
    const button = screen.getByRole('button', { name: 'Choose a portrait picture' });
    for (let presses = 0; presses < 20 && document.activeElement !== button; presses++) await user.tab();
    expect(button).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(opened).toHaveBeenCalledTimes(1);
    await user.keyboard(' ');
    expect(opened).toHaveBeenCalledTimes(2);

    // A click on the picture opens it once, as before.
    const label = picker().labels?.[0];
    if (!label) throw new Error('No label over the picture');
    await user.click(label);
    expect(opened).toHaveBeenCalledTimes(3);
  });

  it('is off while the sheet is being saved', async () => {
    show();
    const button = screen.getByRole('button', { name: 'Choose a portrait picture' });
    expect(button).toBeEnabled();

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(button).toBeDisabled();
  });
});
