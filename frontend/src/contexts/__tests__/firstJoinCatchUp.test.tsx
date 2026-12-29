/**
 * What changed at the table between the page's first read of it and its
 * connection joining the campaign.
 *
 * The page reads the campaign and its map while it connects. An event sent
 * before it has joined does not reach it, so a token the GM hid, moved, added
 * or deleted then, fog or lighting switched on, or the table taken to another
 * map stayed as it had been read until the page was loaded again.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';

const h = vi.hoisted(() => ({ on: new Map<string, Set<(data: unknown) => void>>(), getCampaign: vi.fn(), getMap: vi.fn() }));
vi.mock('@/services/campaign.service', () => ({ default: { getCampaign: h.getCampaign } }));
vi.mock('@/services/api', () => {
  const api = { getMap: h.getMap, pingSession: vi.fn() };
  return { api, default: api };
});
vi.mock('@/services/socket', () => {
  const socket = {
    on: (event: string, heard: (data: unknown) => void) => { h.on.set(event, (h.on.get(event) ?? new Set()).add(heard)); },
    off: (event: string, heard: (data: unknown) => void) => { h.on.get(event)?.delete(heard); },
    onCharacterHpUpdated: vi.fn(), onGmTransferred: vi.fn(), onMemberRoleChanged: vi.fn(), onCreated: () => () => undefined, onRebuilt: () => () => undefined,
    connect: vi.fn().mockResolvedValue(undefined), disconnect: vi.fn(), getSocket: vi.fn().mockReturnValue(null), isConnectInProgress: () => true,
  };
  return { socketClient: socket, default: socket };
});
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));

import { useOnRejoin } from '@/hooks/useOnRejoin';
import { useGameStore } from '@/stores/gameStore';
import { CampaignProvider, useCampaign } from '../CampaignContext';
import { WebSocketProvider, useWebSocket } from '../WebSocketContext';

const campaign = (over: object = {}) => ({
  id: 'c1', name: 'Harbour', status: 'ACTIVE', currentMapId: 'm1', maps: [], memberships: [{ userId: 'me', role: 'PLAYER' }], ...over,
});
const token = (id: string, x: number, y: number) => ({ id, name: id, position: { x, y } });
const answer = (id: string, tokens: object[], over: object = {}) => ({ map: { id, tokens, fogEnabled: false, lightingEnabled: false, ...over }, spiritVisible: false });

let latest: ReturnType<typeof useCampaign> | null = null;
/** What the campaign page does with them (CampaignPage.tsx). */
function Page() {
  const table = useCampaign();
  latest = table;
  const { joinedEpoch } = useWebSocket();
  useOnRejoin(joinedEpoch, table.catchUpAfterReconnect, !table.loading && table.campaign !== null);
  return null;
}
const open = () => render(
  <MemoryRouter initialEntries={['/campaigns/c1']}>
    <Routes>
      <Route path="/campaigns/:id" element={<CampaignProvider><WebSocketProvider><Page /></WebSocketProvider></CampaignProvider>} />
    </Routes>
  </MemoryRouter>
);
/** The server lets the connection into the campaign. */
const join = () => act(async () => { for (const heard of [...(h.on.get('authenticated') ?? [])]) heard({ campaignId: 'c1' }); });
const places = () => Object.fromEntries(Object.values(useGameStore.getState().tokens).map(({ id, position }) => [id, `${position.x},${position.y}`]));
/** An answer that comes once it is let go. */
function held<T>(value: T) {
  let come = () => { /* set below */ };
  const promise = new Promise<T>((resolve) => { come = () => { resolve(value); }; });
  return { promise, come: () => act(async () => { come(); await promise; }) };
}

beforeEach(() => {
  latest = null;
  h.on.clear();
  h.getCampaign.mockReset().mockResolvedValue(campaign());
  h.getMap.mockReset();
});

it('shows the tokens, the fog and the lighting as they are by the time it has joined', async () => {
  h.getMap.mockResolvedValueOnce(answer('m1', [token('wren', 12, 9), token('ambusher', 3, 3), token('crate', 1, 1)]));
  open();
  await waitFor(() => expect(places()).toEqual({ wren: '12,9', ambusher: '3,3', crate: '1,1' }));
  expect(h.getMap).toHaveBeenCalledTimes(1);

  // Before it has joined: Wren was moved, the ambusher hidden, the crate deleted and a wolf placed, and both switches turned on.
  h.getMap.mockResolvedValueOnce(answer('m1', [token('wren', 14, 9), token('wolf', 5, 5)], { fogEnabled: true, lightingEnabled: true, fogData: { cells: 'shown' } }));
  await join();
  await waitFor(() => expect(places()).toEqual({ wren: '14,9', wolf: '5,5' }));
  expect(latest?.currentMap).toMatchObject({ fogEnabled: true, lightingEnabled: true, fogData: { cells: 'shown' } });
  expect(h.getMap).toHaveBeenCalledTimes(2);
});

it('shows the map the table was taken to before it had joined', async () => {
  h.getMap.mockResolvedValueOnce(answer('m1', [token('wren', 12, 9)]));
  open();
  await waitFor(() => expect(latest?.currentMap?.id).toBe('m1'));
  h.getCampaign.mockResolvedValue(campaign({ currentMapId: 'm2', status: 'PAUSED' }));
  h.getMap.mockResolvedValueOnce(answer('m2', [token('wren', 1, 2)]));
  await join();
  await waitFor(() => expect(latest?.currentMap?.id).toBe('m2'));
  expect(latest?.campaign?.status).toBe('PAUSED');
  expect(places()).toEqual({ wren: '1,2' });
});

it('reads the map again once it is in, where it joined while the map was read', async () => {
  const first = held(answer('m1', [token('wren', 12, 9)]));
  h.getMap.mockReturnValueOnce(first.promise);
  open();
  await waitFor(() => expect(h.getMap).toHaveBeenCalledTimes(1));
  await join();
  expect(h.getCampaign).toHaveBeenCalledTimes(1);
  h.getMap.mockResolvedValueOnce(answer('m1', []));
  await first.come();
  await waitFor(() => expect(h.getMap).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(places()).toEqual({}));
});

it('reads the campaign again and not the map, where the map was read once it had joined', async () => {
  const first = held(campaign());
  h.getCampaign.mockReturnValueOnce(first.promise);
  h.getMap.mockResolvedValue(answer('m1', [token('wren', 12, 9)]));
  open();
  await waitFor(() => expect(h.getCampaign).toHaveBeenCalledTimes(1));
  await join();
  h.getCampaign.mockResolvedValue(campaign({ status: 'PAUSED' }));
  await first.come();
  await waitFor(() => expect(latest?.campaign?.status).toBe('PAUSED'));
  expect(places()).toEqual({ wren: '12,9' });
  expect(h.getMap).toHaveBeenCalledTimes(1);

  // And all of it on the next join.
  await join();
  await waitFor(() => expect(h.getMap).toHaveBeenCalledTimes(2));
  expect(h.getCampaign).toHaveBeenCalledTimes(3);
});
