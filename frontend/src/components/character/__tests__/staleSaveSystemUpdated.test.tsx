/**
 * A save refused because an administrator updated the sheet's game system
 * after the editor opened it is carried onto the newest version like a
 * stale one, and the dialog says the game system was updated. A save that
 * is only stale says the character changed somewhere else.
 */
import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { CharacterData } from '@/types';
import { useStaleSaveReapply, type StaleSaveSubject } from '../StaleSaveDialog';

vi.mock('@/hooks/queries', () => ({ refetchGameSystems: vi.fn(async () => undefined) }));

const SYSTEM = 'lantern-roads';
const UPDATED = { response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message: 'The game system of this sheet was updated.' } } };
const STALE = { response: { status: 409, data: { error: 'Conflict', message: 'This character has changed.' } } };

function Host({ refused, subject }: { refused: unknown; subject?: StaleSaveSubject }) {
  const { reapply, dialog } = useStaleSaveReapply();
  const go = () => {
    void reapply({
      refused,
      opened: { name: 'Wren', oath: '' } as unknown as CharacterData,
      edited: { name: 'Wren', oath: 'Keep the lamps lit' } as unknown as CharacterData,
      withNewPicture: false,
      subject,
      gameSystem: SYSTEM,
      fetchLatest: async () => ({ data: { name: 'Wren', oath: '' }, updatedAt: '2026-01-01T00:00:05.000Z', gameSystem: SYSTEM }),
      save: async (data, updatedAt) => ({ data: data as unknown, updatedAt, gameSystem: SYSTEM }),
    });
  };
  return (
    <>
      <button type="button" onClick={go}>Save</button>
      {dialog}
    </>
  );
}

it('says the game system was updated when that is why the save was refused', async () => {
  render(<Host refused={UPDATED} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const dialog = await screen.findByRole('dialog', { name: 'This character has changed' });
  expect(dialog).toHaveTextContent('The game system of this character was updated after you opened it.');
  expect(dialog).not.toHaveTextContent('at the table or in another window');
  expect(dialog).toHaveTextContent('Keep the lamps lit');
});

it('says so of a template too', async () => {
  render(<Host refused={UPDATED} subject="template" />);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const dialog = await screen.findByRole('dialog', { name: 'This template has changed' });
  expect(dialog).toHaveTextContent('The game system of this template was updated after you opened it.');
});

it('says the character changed somewhere else when the save was only stale', async () => {
  render(<Host refused={STALE} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const dialog = await screen.findByRole('dialog', { name: 'This character has changed' });
  expect(dialog).toHaveTextContent('It was changed somewhere else after you opened it, at the table or in another window.');
  expect(dialog).not.toHaveTextContent('game system');
});
