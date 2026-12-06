/**
 * A stale save's dialog names each change by what the sheet calls it. A
 * package's sheet is keyed by its ids, so the host hands the dialog the
 * package's labels, and a field reads as its label, not as its id in words.
 */
import { it, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { CharacterData } from '@/types';
import { packagePathLabels } from '@/components/character-sheets/package/pathLabels';
import type { PathLabel } from '@/utils/reapplyEdits';
import { EXAMPLE_ID, examplePackage } from '@/test/examplePackage';
import { useStaleSaveReapply } from '../StaleSaveDialog';

function Host({ labels }: { labels?: PathLabel }) {
  const { reapply, dialog } = useStaleSaveReapply();
  const go = () => {
    void reapply({
      refused: null,
      opened: { veteran: false, motto: 'Steady' } as unknown as CharacterData,
      edited: { veteran: true, motto: 'Steady' } as unknown as CharacterData,
      withNewPicture: false,
      gameSystem: EXAMPLE_ID,
      labels,
      fetchLatest: async (): Promise<{ data: unknown; updatedAt: string; gameSystem: string }> => ({
        data: { veteran: false, motto: 'Read the water' }, updatedAt: '2026-01-01T00:00:05.000Z', gameSystem: EXAMPLE_ID,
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

it('names a package field by its label when the host hands the labels', async () => {
  render(<Host labels={packagePathLabels(examplePackage())} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const dialog = await screen.findByRole('dialog', { name: 'This character has changed' });
  expect(within(dialog).getByText('Sailed through a great storm:')).toBeInTheDocument();
  expect(within(dialog).queryByText('Veteran:')).toBeNull();
});

it('names it from its key without them, as for every other sheet', async () => {
  render(<Host />);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const dialog = await screen.findByRole('dialog', { name: 'This character has changed' });
  expect(within(dialog).getByText('Veteran:')).toBeInTheDocument();
});
