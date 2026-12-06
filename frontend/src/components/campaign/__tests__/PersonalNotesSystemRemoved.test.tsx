/**
 * Removing an installed game system writes what only the GM saw on its
 * sheets into notes of the GM's. A table open on the campaign lists them
 * without a reload.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import PersonalNotes from '../PersonalNotes';
import { LayoutProvider } from '@/contexts/LayoutContext';
import type { GameSystemChangedBroadcast, PersonalNoteSummary } from '@/types';

vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ campaign: { id: 'camp-1' } }) }));

type Handler = (data: GameSystemChangedBroadcast) => void;
const handlers = new Set<Handler>();
vi.mock('@/services/socket', () => ({
  default: {
    on: (event: string, cb: Handler) => { if (event === 'gameSystem.changed') handlers.add(cb); },
    off: (event: string, cb: Handler) => { if (event === 'gameSystem.changed') handlers.delete(cb); },
  },
}));

const h = vi.hoisted(() => ({ listNotes: vi.fn<(campaignId: string) => Promise<{ notes: PersonalNoteSummary[] }>>() }));
vi.mock('@/services/api', () => {
  const client = { listNotes: h.listNotes, getNote: vi.fn(), createNote: vi.fn(), updateNote: vi.fn(), deleteNote: vi.fn() };
  return { api: client, default: client };
});

const note: PersonalNoteSummary = { id: 'n1', title: 'Wren Tallow (Lantern Roads)', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
const tell = (data: GameSystemChangedBroadcast) => act(() => { for (const handler of handlers) handler(data); });

beforeEach(() => {
  h.listNotes.mockReset();
  h.listNotes.mockResolvedValueOnce({ notes: [] }).mockResolvedValue({ notes: [note] });
});

it('lists the notes a removal wrote, with no reload', async () => {
  render(<LayoutProvider compact={false}><PersonalNotes /></LayoutProvider>);
  await screen.findByText('No notes yet');
  tell({ campaignId: 'camp-1', gameSystem: 'lantern-roads', change: 'removed' });
  await waitFor(() => expect(screen.getByRole('option', { name: 'Wren Tallow (Lantern Roads)' })).toBeInTheDocument());
});

it('reads nothing again for another campaign, or for an update', async () => {
  render(<LayoutProvider compact={false}><PersonalNotes /></LayoutProvider>);
  await screen.findByText('No notes yet');
  tell({ campaignId: 'camp-2', gameSystem: 'lantern-roads', change: 'removed' });
  tell({ campaignId: 'camp-1', gameSystem: 'lantern-roads', change: 'updated' });
  expect(h.listNotes).toHaveBeenCalledTimes(1);
});
