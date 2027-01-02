/**
 * A note being written as its campaign ends for the person: they are removed,
 * or it is deleted. The note is the campaign's and can be saved no more, so
 * the page goes at once, with nothing asked and nothing of the campaign left
 * on the screen. A character's changes can be saved still, and keep it.
 */
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AppRouter from '@/AppRouter';
import { useAccessRevoked } from '@/hooks/useAccessRevoked';
import { holdUnsavedWork } from '@/services/unsavedWork';
import { goBack, historySettles, onAPageWithOneBefore } from '@/test/leavingAPage';
import type { AccessRevoked, PersonalNote } from '@/types';
import PersonalNotes from '../PersonalNotes';

const campaign = { id: 'c1' };
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ campaign }) }));
vi.mock('@/contexts/LayoutContext', () => ({ useCompactLayout: () => false }));
const toasts = vi.hoisted(() => ({ showToast: vi.fn(), dismissToast: vi.fn() }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => toasts }));
vi.mock('@/hooks/queries', () => ({ refreshAfterLeavingCampaign: vi.fn() }));
vi.mock('@/services/socket', () => ({ default: { on: vi.fn(), off: vi.fn() } }));
vi.mock('@/services/sessionKeepAlive', () => ({ keepSessionAlive: vi.fn(async () => undefined), SESSION_KEEPALIVE_MS: 60_000 }));
const updateNote = vi.hoisted(() => vi.fn());
const NOTE: PersonalNote = { id: 'n-1', title: 'The weir', content: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
vi.mock('@/services/api', () => {
  const client = { listNotes: vi.fn(async () => ({ notes: [NOTE] })), getNote: vi.fn(async () => ({ note: NOTE })), updateNote };
  return { api: client, default: client };
});

let endTable: (revoked: AccessRevoked) => void;
function Table() {
  endTable = useAccessRevoked();
  return <><p>The table</p><PersonalNotes /></>;
}

/** The note open at the table, with something typed that is not saved yet. */
async function writing() {
  onAPageWithOneBefore('/campaigns/c1');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AppRouter><Routes><Route path="/campaigns/c1" element={<Table />} /><Route path="*" element={<p>Elsewhere</p>} /></Routes></AppRouter>
    </QueryClientProvider>
  );
  await screen.findByRole('option', { name: 'The weir' });
  fireEvent.change(screen.getByLabelText('Choose a note'), { target: { value: 'n-1' } });
  const box = await screen.findByLabelText('Note content');
  await act(historySettles);
  fireEvent.change(box, { target: { value: 'The gate is rusted shut.' } });
}
const REMOVED: AccessRevoked = { campaignId: 'c1', reason: 'removed', message: 'You were removed from this campaign.' };
const DELETED: AccessRevoked = { campaignId: 'c1', reason: 'campaign-deleted', message: 'This campaign was deleted.' };
const unsaved = () => screen.findByText('Unsaved changes…');
const refused = () => Promise.reject({ response: { status: 404, data: { message: 'Not found' } } });

async function expectGone(revoked: AccessRevoked) {
  await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
  await act(historySettles);
  expect(screen.queryByText('The table')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(toasts.showToast).toHaveBeenCalledExactlyOnceWith(revoked.message, 'warning', 10_000);
  await act(goBack);
  expect(window.location.pathname).toBe('/before');
}

beforeEach(() => {
  updateNote.mockReset().mockImplementation(refused);
  toasts.showToast.mockReset();
});
afterEach(async () => {
  cleanup();
  await act(historySettles);
});

it.each([['the player is removed', REMOVED], ['the campaign is deleted', DELETED]])('goes to the dashboard as %s, with the note not sent yet', async (_what, revoked) => {
  await writing();
  await unsaved();
  act(() => endTable(revoked));
  await expectGone(revoked);
});

it('goes with the save of the note on its way', async () => {
  updateNote.mockImplementation(() => new Promise(() => undefined));
  await writing();
  await waitFor(() => expect(updateNote).toHaveBeenCalled(), { timeout: 3000 });
  act(() => endTable(REMOVED));
  await expectGone(REMOVED);
});

it("goes once a save was refused, which holds the browser's Back", async () => {
  await writing();
  await screen.findByText('Not found', undefined, { timeout: 3000 });
  await act(historySettles);
  act(() => endTable(REMOVED));
  await expectGone(REMOVED);
});

it("stays for a character's changes, and asks nothing of the note once they are saved", async () => {
  await writing();
  await unsaved();
  const saved = holdUnsavedWork();
  act(() => endTable(REMOVED));
  await act(historySettles);
  expect(screen.getByText('The table')).toBeInTheDocument();
  toasts.showToast.mockReset();

  act(saved);
  await expectGone(REMOVED);
});
