/**
 * The stale-save dialog's choices for a field changed in both places, on a
 * phone: each radio is 20 px, and its row a finger's 44 px on a touch screen
 * (the shared box classes), where it was a 13 px radio in a 24 px row; and
 * Keep editing returns focus to the Save that opened the dialog. jsdom
 * evaluates no media query, so the classes are what is checked.
 */
import { it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { CharacterData } from '@/types';
import { EXAMPLE_ID } from '@/test/examplePackage';
import { waitForDialogFocus } from '@/test/dialogFocus';
import { useStaleSaveReapply } from '../StaleSaveDialog';

function Host() {
  const { reapply, dialog } = useStaleSaveReapply();
  const go = () => {
    void reapply({
      refused: null,
      opened: { motto: 'Steady' } as unknown as CharacterData,
      edited: { motto: 'Hold fast' } as unknown as CharacterData,
      withNewPicture: false,
      gameSystem: EXAMPLE_ID,
      fetchLatest: async (): Promise<{ data: unknown; updatedAt: string; gameSystem: string }> => ({
        data: { motto: 'Read the water' }, updatedAt: '2026-01-01T00:00:05.000Z', gameSystem: EXAMPLE_ID,
      }),
      save: async (data, updatedAt) => ({ data, updatedAt, gameSystem: EXAMPLE_ID }),
    });
  };
  return (
    <>
      <button type="button" onClick={go}>Save</button>
      {dialog}
    </>
  );
}

it('draws each choice\'s radio at a size a finger hits on a touch screen', async () => {
  render(<Host />);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const dialog = await screen.findByRole('dialog', { name: 'This character has changed' });
  const radios = within(dialog).getAllByRole('radio');
  expect(radios).toHaveLength(2);
  for (const radio of radios) expect([...radio.classList]).toEqual(expect.arrayContaining(['touch-target', 'w-5', 'h-5']));
});

it('returns focus to Save when Keep editing closes the dialog', async () => {
  render(<Host />);
  const save = screen.getByRole('button', { name: 'Save' });
  save.focus();
  fireEvent.click(save);
  const dialog = await screen.findByRole('dialog', { name: 'This character has changed' });
  await waitForDialogFocus(dialog);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
  expect(save).toHaveFocus();
});
