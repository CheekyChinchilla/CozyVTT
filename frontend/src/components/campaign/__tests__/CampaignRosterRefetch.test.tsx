/**
 * The roster keeps its list while it refetches, and shows the newest answer.
 *
 * Every refetch (a member joining, a character brought in, an edit saved
 * from the roster) blanked the list to "Loading roster..." until the answer
 * came, which dropped a drag or hover in progress, and two refetches that
 * answered out of order left the older roster on screen.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import { CampaignRole, type RosterMember } from '@/types';
import { useGameStore } from '@/stores/gameStore';

const getCampaignCharacters = vi.fn();
const handlers: Record<string, (data?: unknown) => void> = {};
const socket = {
  on: (event: string, fn: (data?: unknown) => void) => { handlers[event] = fn; },
  off: vi.fn(),
};

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign: { id: 'c1', memberships: [] }, currentMap: null, viewedMap: null, userRole: 'GM' }),
}));
const joined = { epoch: 1 };
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket, joinedEpoch: joined.epoch }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'dm' } }) }));
vi.mock('@/services/api', () => {
  const client = { getCampaignCharacters: (...a: unknown[]) => getCampaignCharacters(...a) };
  return { api: client, default: client };
});

import CampaignRoster from '../CampaignRoster';

const member = (userId: string, userName: string, hp: number | null = null): RosterMember => ({
  userId, userName, userAvatar: null, role: userId === 'dm' ? CampaignRole.GM : CampaignRole.PLAYER, joinedAt: '2026-10-01T00:00:00.000Z',
  characters: hp === null ? [] : [{ id: `${userId}-char`, name: `${userName}'s hero`, tokenImageUrl: null, gameSystem: null, userId, hp: { current: hp, max: 10, temp: 0 } }],
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

beforeEach(() => {
  joined.epoch = 1;
  getCampaignCharacters.mockReset();
  useGameStore.getState().clearGameState();
});

it('keeps the list on screen while it refetches, and keeps the newest answer', async () => {
  getCampaignCharacters.mockResolvedValueOnce({ roster: [member('dm', 'Mara'), member('p1', 'Ash', 7)] });
  render(<CampaignRoster />);
  await screen.findByText('Ash');
  expect(useGameStore.getState().characterHp['p1-char']).toMatchObject({ current: 7 });

  const older = deferred<{ roster: RosterMember[] }>();
  const newer = deferred<{ roster: RosterMember[] }>();
  getCampaignCharacters.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
  act(() => { handlers['roster.updated']?.(); });
  act(() => { handlers['roster.updated']?.(); });

  expect(screen.queryByText('Loading roster...')).toBeNull();
  expect(screen.getByText('Ash')).toBeTruthy();

  await act(async () => { newer.resolve({ roster: [member('dm', 'Mara'), member('p1', 'Ash', 7), member('p2', 'Bryn')] }); await newer.promise; });
  await waitFor(() => expect(screen.getByText('Bryn')).toBeTruthy());
  await act(async () => { older.resolve({ roster: [member('dm', 'Mara')] }); await older.promise; });

  expect(screen.getByText('Bryn')).toBeTruthy();
  expect(screen.getByText('Ash')).toBeTruthy();
});

// An administrator removed the campaign's game system package: its
// characters are Flexible sheets now, with no hit points to show.
it('reads the roster again when the campaign\'s game system package changes', async () => {
  getCampaignCharacters.mockResolvedValueOnce({ roster: [member('dm', 'Mara'), member('p1', 'Ash', 7)] });
  render(<CampaignRoster />);
  await screen.findByText('Ash');
  getCampaignCharacters.mockResolvedValueOnce({ roster: [member('dm', 'Mara'), member('p1', 'Ash'), member('p2', 'Bryn')] });
  act(() => { handlers['gameSystem.changed']?.({ campaignId: 'c1', gameSystem: 'brine-and-bellows', change: 'removed' }); });
  await waitFor(() => expect(screen.getByText('Bryn')).toBeTruthy());
  expect(getCampaignCharacters).toHaveBeenCalledTimes(2);
});

// Hit points changed while the page was offline are not sent again, so the
// roster, and the map's bars it feeds, are read again on each rejoin.
it('reads the roster again when the page rejoins the campaign', async () => {
  getCampaignCharacters.mockResolvedValueOnce({ roster: [member('dm', 'Mara'), member('p1', 'Ash', 7)] });
  const view = render(<CampaignRoster />);
  await screen.findByText('Ash');

  getCampaignCharacters.mockResolvedValueOnce({ roster: [member('dm', 'Mara'), member('p1', 'Ash', 2)] });
  joined.epoch = 2;
  view.rerender(<CampaignRoster />);

  await waitFor(() => expect(useGameStore.getState().characterHp['p1-char']).toMatchObject({ current: 2 }));
  expect(getCampaignCharacters).toHaveBeenCalledTimes(2);
});

// A hit point change heard while the roster was being read is newer than the
// answer, which was read before it.
it('keeps hit points heard while the roster was being read over the answer', async () => {
  getCampaignCharacters.mockResolvedValueOnce({ roster: [member('dm', 'Mara'), member('p1', 'Ash', 20), member('p2', 'Bryn', 9)] });
  render(<CampaignRoster />);
  await screen.findByText('Ash');

  const answer = deferred<{ roster: RosterMember[] }>();
  getCampaignCharacters.mockReturnValueOnce(answer.promise);
  act(() => { handlers['roster.updated']?.(); });
  act(() => { useGameStore.getState().setCharacterHp('p1-char', { current: 15, max: 10, temp: 0 }); });

  await act(async () => {
    answer.resolve({ roster: [member('dm', 'Mara'), member('p1', 'Ash', 20), member('p2', 'Bryn', 4)] });
    await answer.promise;
  });

  await waitFor(() => expect(useGameStore.getState().characterHp['p2-char']).toMatchObject({ current: 4 }));
  expect(useGameStore.getState().characterHp['p1-char']).toMatchObject({ current: 15 });
});
