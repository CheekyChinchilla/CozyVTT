/**
 * A save refused because an administrator replaced the sheet's game system
 * since the editor drew it (GAME_SYSTEM_CHANGED): an editor outside a
 * campaign is told by nothing else, so it reads the list of game systems
 * and the package's definition again, and its next save names the new
 * version. A save refused only for being stale reads nothing more.
 */
import { it, expect, vi, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CharacterData } from '@/types';
import { queryClient } from '@/lib/queryClient';
import { EXAMPLE_ID } from '@/test/examplePackage';
import { useStaleSaveReapply } from '../StaleSaveDialog';

const CHANGED = { response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message: 'This game system was updated.' } } };
const STALE = { response: { status: 409, data: { error: 'Conflict', message: 'This character has changed.' } } };

function Host({ refused }: { refused: unknown }) {
  const { reapply, dialog } = useStaleSaveReapply();
  const go = () => {
    void reapply({
      refused,
      opened: { motto: 'Steady' } as unknown as CharacterData,
      edited: { motto: 'Read the water' } as unknown as CharacterData,
      withNewPicture: false,
      gameSystem: EXAMPLE_ID,
      fetchLatest: async (): Promise<{ data: unknown; updatedAt: string; gameSystem: string }> => ({
        data: { motto: 'Steady' }, updatedAt: '2026-01-01T00:00:05.000Z', gameSystem: EXAMPLE_ID,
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

/** The page's query cache, watched: nothing is fetched. */
function watched() {
  return {
    fetchQuery: vi.spyOn(queryClient, 'fetchQuery').mockResolvedValue([]),
    invalidate: vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(),
  };
}

afterEach(() => vi.restoreAllMocks());

it('reads the game systems and the package again after a save refused for a replaced game system', async () => {
  const { fetchQuery, invalidate } = watched();
  render(<Host refused={CHANGED} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(fetchQuery).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['gameSystems'] })));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['gameSystemDefinition', EXAMPLE_ID] });
});

it('reads nothing more after a save refused only for being stale', async () => {
  const { fetchQuery, invalidate } = watched();
  render(<Host refused={STALE} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByRole('dialog');
  expect(fetchQuery).not.toHaveBeenCalled();
  expect(invalidate).not.toHaveBeenCalled();
});
