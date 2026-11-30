/**
 * A character converted to a Flexible sheet when an administrator removed
 * the game system package it was on opens in the Flexible editor and saves:
 * every section as the server wrote it, and the record of the conversion
 * sent back as it was stored, which the server keeps whatever a save sends.
 *
 * The sheet is the server's conversion of the example package's character
 * (backend/src/game-systems/__tests__/packageConversion.test.ts holds the
 * server's output to this file).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Character, CharacterData } from '@/types';
import converted from '@/test/fixtures/convertedExampleSheet.json';
import { FlexibleCharacterSheetEdit } from '../flexible/FlexibleCharacterSheetEdit';
import { FlexibleCharacterSheetView } from '../flexible/FlexibleCharacterSheetView';

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));

function flexible(data: Record<string, unknown>): Character {
  return {
    id: 'converted-1', userId: 'user-1', name: 'Maren Tolk', gameSystem: null, campaignId: 'camp-1', tokenImageUrl: null,
    data, createdAt: '2026-11-29T12:00:00.000Z', updatedAt: '2026-11-29T12:00:00.000Z',
  } as unknown as Character;
}

const sheet = (): Record<string, unknown> => JSON.parse(JSON.stringify(converted)) as Record<string, unknown>;

describe('a sheet converted from a removed game system', () => {
  it('shows each section the server wrote', () => {
    render(<FlexibleCharacterSheetView character={flexible(sheet())} />);
    for (const title of ['Identity', 'Makings', 'Stamina', 'Trades', 'Tools', 'Cargo', 'Story so far']) expect(screen.getAllByText(title).length).toBeGreaterThan(0);
    expect(screen.getByText(/Owes the chandler/)).toBeInTheDocument();
    expect(screen.getByText('Strain, maximum')).toBeInTheDocument();
  });

  it('opens in the Flexible editor and saves every section and the record as they were stored', async () => {
    const onSave = vi.fn<(data: CharacterData) => Promise<void>>().mockResolvedValue(undefined);
    render(<FlexibleCharacterSheetEdit character={flexible(sheet())} onSave={onSave} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0]).toEqual(sheet());
  });
});
