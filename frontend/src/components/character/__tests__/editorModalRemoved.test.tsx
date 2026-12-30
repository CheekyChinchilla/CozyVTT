/**
 * A player removed from the campaign with the character's editor open over
 * the table. The page keeps the changes until they are stored, and only then
 * goes to the dashboard: it used to stay on a table that no longer answered.
 */
import { useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AppRouter from '@/AppRouter';
import { useAccessRevoked } from '@/hooks/useAccessRevoked';
import { fantasyD20Character } from '@/components/character-sheets/fantasy-d20/__tests__/fantasyD20Fixture';
import { goBack, historySettles, onAPageWithOneBefore } from '@/test/leavingAPage';
import { waitForDialogFocus } from '@/test/dialogFocus';
import type { AccessRevoked, Character } from '@/types';
import CharacterSheetEditorModal from '../CharacterSheetEditorModal';

const layout = vi.hoisted(() => ({ compact: false }));
vi.mock('@/contexts/LayoutContext', () => ({ useCompactLayout: () => layout.compact }));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }), refreshAfterLeavingCampaign: vi.fn() }));
const showToast = vi.hoisted(() => vi.fn());
// The same function at every draw, as the context's is.
const dismissToast = vi.hoisted(() => vi.fn());
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast, dismissToast }) }));
vi.mock('@/services/socket', () => ({ default: { on: vi.fn(), off: vi.fn() } }));
vi.mock('@/services/sessionKeepAlive', () => ({ keepSessionAlive: vi.fn(async () => undefined), SESSION_KEEPALIVE_MS: 60_000 }));
const updateCharacter = vi.hoisted(() => vi.fn());
const getCharacter = vi.hoisted(() => vi.fn());
vi.mock('@/services/api', () => ({ api: { updateCharacter, getCharacter } }));

let endTable: (revoked: AccessRevoked) => void;
function Table() {
  endTable = useAccessRevoked();
  const [editing, setEditing] = useState(true);
  return <><p>The table</p>{editing && <CharacterSheetEditorModal character={fantasyD20Character()} onClose={() => setEditing(false)} />}</>;
}

/** The editor open at the table with something typed, and the player removed meanwhile. */
async function removedWhileEditing() {
  onAPageWithOneBefore('/campaigns/c1');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AppRouter><Routes><Route path="/campaigns/c1" element={<Table />} /><Route path="*" element={<p>Elsewhere</p>} /></Routes></AppRouter>
    </QueryClientProvider>
  );
  await waitForDialogFocus();
  fireEvent.change(screen.getByPlaceholderText('Deity'), { target: { value: 'The Quiet Forge' } });
  act(() => endTable({ campaignId: 'c1', reason: 'removed', message: 'You were removed from this campaign.' }));
  showToast.mockReset();
}
const press = (name: string) => act(async () => { fireEvent.click(screen.getAllByRole('button', { name })[0]); });
const settled = () => act(() => new Promise((resolve) => { setTimeout(resolve, 100); }));
const deitySent = (call: number) => (updateCharacter.mock.calls[call][1] as { data: { deity?: string } }).data.deity;

beforeEach(() => {
  updateCharacter.mockReset();
  getCharacter.mockReset();
  showToast.mockReset();
});
afterEach(async () => {
  cleanup();
  await act(historySettles);
});

describe.each([['a desktop', false], ['a phone', true]])('removed from the campaign while editing, on %s', (_name, compact) => {
  beforeEach(() => { layout.compact = compact; });

  it('goes to the dashboard once the save is stored, and not before', async () => {
    let store!: (reply: { character: Character }) => void;
    updateCharacter.mockReturnValue(new Promise((resolve) => { store = resolve; }));
    await removedWhileEditing();

    await press('Save');
    await settled();
    expect(deitySent(0)).toBe('The Quiet Forge');
    expect(screen.getByText('The table')).toBeInTheDocument();

    await act(async () => { store({ character: { ...fantasyD20Character(), updatedAt: '2026-02-01T00:00:00.000Z' } }); });
    await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
    expect(showToast).toHaveBeenCalledWith('You were removed from this campaign.', 'warning', 10_000);

    // The table's entry was replaced: one Back is the page before it.
    await act(historySettles);
    await act(goBack);
    expect(window.location.pathname).toBe('/before');
  });

  // Leaving the campaign changes the character, so the first save after it is refused as one from an older version.
  it('goes to the dashboard once the changes are stored over the newer version, and not while that is asked', async () => {
    const newer = { ...fantasyD20Character(), campaignId: null, updatedAt: '2026-02-01T00:00:00.000Z' };
    updateCharacter.mockRejectedValueOnce({ response: { status: 409, data: { error: 'Conflict', code: 'CHARACTER_CHANGED', message: 'changed' } } });
    updateCharacter.mockResolvedValueOnce({ character: newer });
    getCharacter.mockResolvedValue({ character: newer });
    await removedWhileEditing();

    await press('Save');
    await screen.findByRole('button', { name: 'Save my changes' });
    await settled();
    expect(screen.getByText('The table')).toBeInTheDocument();

    await press('Save my changes');
    await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
    expect(updateCharacter).toHaveBeenCalledTimes(2);
    expect(deitySent(1)).toBe('The Quiet Forge');
  });

  it('stays with the changes where the save is refused', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    updateCharacter.mockRejectedValue(new Error('no answer'));
    await removedWhileEditing();

    await press('Save');
    await settled();

    expect(screen.getByPlaceholderText('Deity')).toHaveValue('The Quiet Forge');
    expect(window.location.pathname).toBe('/campaigns/c1');
  });

  it('goes to the dashboard once the changes are discarded', async () => {
    await removedWhileEditing();
    await press('Close dialog');
    await press('Discard');
    await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
  });
});
