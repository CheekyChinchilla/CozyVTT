/**
 * The page keeps what the GM is told of sight the server gave up on, and lets
 * it go with the connection it came by: the server tells a new one anew.
 */

import { act, render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router';

const h = vi.hoisted(() => ({ listeners: new Map<string, Set<(data: unknown) => void>>() }));
vi.mock('@/services/campaign.service', () => ({
  default: { getCampaign: () => Promise.resolve({ id: 'c1', name: 'Test', status: 'ACTIVE', currentMapId: null, maps: [], memberships: [{ userId: 'me', role: 'GM' }] }) },
}));
vi.mock('@/services/api', () => ({ default: { getMap: vi.fn(), pingSession: vi.fn() }, api: { getMap: vi.fn(), pingSession: vi.fn() } }));
vi.mock('@/services/socket', () => ({
  default: {
    onCharacterHpUpdated: vi.fn(), onGmTransferred: vi.fn(), onMemberRoleChanged: vi.fn(),
    on: (event: string, listener: (data: unknown) => void) => { h.listeners.set(event, (h.listeners.get(event) ?? new Set()).add(listener)); },
    off: (event: string, listener: (data: unknown) => void) => { h.listeners.get(event)?.delete(listener); },
    connect: vi.fn(), disconnect: vi.fn(), getSocket: vi.fn().mockReturnValue(null),
  },
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));

import { CampaignProvider, useCampaign } from '../CampaignContext';
import { useGameStore } from '@/stores/gameStore';

const hears = (event: string, data: unknown) => act(() => { for (const listener of h.listeners.get(event) ?? []) listener(data); });
const kept = () => useGameStore.getState().sightLimited;

it('is kept as it is told, and goes with a new connection and with the page', async () => {
  let loading = true;
  const Probe = () => { loading = useCampaign().loading; return null; };
  const page = render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes><Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} /></Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(loading).toBe(false));
  const told = { mapId: 'crypt', tokens: [{ id: 't1', name: 'Mira' }], lights: [] };
  hears('sight:limited', told);
  expect(kept()).toEqual(told);
  hears('authenticated', { campaignId: 'c1', userId: 'me', role: 'GM' });
  expect(kept()).toBeNull();
  page.unmount();
  expect(h.listeners.get('sight:limited')?.size).toBe(0);
});
