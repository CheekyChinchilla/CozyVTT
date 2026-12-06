/**
 * The campaign page takes the Campaign Settings the GM saved.
 *
 * Every page kept the settings it loaded, so a chat cooldown the GM turned
 * on during play reached a player only as a refusal of their second message,
 * and their chat box never counted down until they reloaded. A save now sends
 * everyone `campaign.settings.updated`, and the page takes the name,
 * description, game system and chat cooldown from it.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';

const getCampaign = vi.fn();
vi.mock('@/services/campaign.service', () => ({ default: { getCampaign: (...a: unknown[]) => getCampaign(...a) } }));
const getMap = vi.fn();
vi.mock('@/services/api', () => ({
  default: { getMap: (...a: unknown[]) => getMap(...a), pingSession: vi.fn() },
  api: { getMap: (...a: unknown[]) => getMap(...a), pingSession: vi.fn() },
}));
const socketOn = vi.fn();
vi.mock('@/services/socket', () => ({
  default: {
    onCharacterHpUpdated: vi.fn(), onGmTransferred: vi.fn(), onMemberRoleChanged: vi.fn(),
    on: (...a: unknown[]) => socketOn(...a), off: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), getSocket: vi.fn().mockReturnValue(null),
  },
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));

import { CampaignProvider, useCampaign } from '../CampaignContext';

let latest: ReturnType<typeof useCampaign> | null = null;
function Probe() {
  latest = useCampaign();
  return null;
}

async function open(change: Record<string, unknown> = {}) {
  getCampaign.mockResolvedValueOnce({
    id: 'c1', name: 'The Sunken Crown', description: 'A crown', gameSystem: 'FIFTH_EDITION', status: 'ACTIVE', currentMapId: null, maps: [],
    memberships: [{ userId: 'me', role: 'PLAYER' }], chatCooldownEnabled: false, chatCooldownSeconds: 5, ...change,
  });
  render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes><Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} /></Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(latest?.campaign?.id).toBe('c1'));
}

const saved = (data: unknown) => {
  const handler = socketOn.mock.calls.filter(([event]) => event === 'campaign.settings.updated').pop()?.[1] as ((d: unknown) => void) | undefined;
  expect(handler).toBeDefined();
  act(() => handler!(data));
};

const settings = { campaignId: 'c1', name: 'The Drowned Bell', description: '', gameSystem: 'FIFTH_EDITION', chatCooldownEnabled: true, chatCooldownSeconds: 7 };

beforeEach(() => {
  latest = null;
  getCampaign.mockReset();
  socketOn.mockReset();
  getMap.mockReset();
  getMap.mockResolvedValue({ map: { id: 'm1', tokens: [] }, spiritVisible: false });
});

it('takes the chat cooldown, name and description the GM saved', async () => {
  await open();
  saved(settings);

  expect(latest!.campaign).toMatchObject({ name: 'The Drowned Bell', description: '', chatCooldownEnabled: true, chatCooldownSeconds: 7 });
  expect(latest!.campaign?.memberships).toEqual([{ userId: 'me', role: 'PLAYER' }]);
});

it("ignores another campaign's settings", async () => {
  await open();
  saved({ ...settings, campaignId: 'c2' });

  expect(latest!.campaign).toMatchObject({ name: 'The Sunken Crown', chatCooldownEnabled: false });
});

// A player's Draw button follows the setting, so it goes the moment the GM
// turns Players may draw off, and comes back when they turn it on.
it('takes whether players may draw', async () => {
  await open();
  saved({ ...settings, playersMayDraw: false });
  expect(latest!.campaign?.playersMayDraw).toBe(false);

  saved({ ...settings, playersMayDraw: true });
  expect(latest!.campaign?.playersMayDraw).toBe(true);
});

// An administrator changed the game system package the campaign is on (or
// was on, for a removal): the page reads again what the package decides,
// the campaign with its characters and the map on screen, so no token or
// character keeps what the page loaded.
const changed = (data: unknown) => {
  const handler = socketOn.mock.calls.filter(([event]) => event === 'gameSystem.changed').pop()?.[1] as ((d: unknown) => void) | undefined;
  expect(handler).toBeDefined();
  act(() => handler!(data));
};

it('reads the campaign and the map on screen again when its game system package changes, and not for another campaign', async () => {
  await open({ gameSystem: 'brine-and-bellows', currentMapId: 'm1', maps: [{ id: 'm1', name: 'Quay' }] });
  await waitFor(() => expect(getMap).toHaveBeenCalled());
  const maps = getMap.mock.calls.length;
  const campaigns = getCampaign.mock.calls.length;

  changed({ campaignId: 'c2', gameSystem: 'brine-and-bellows', change: 'removed' });
  await act(async () => { await Promise.resolve(); });
  expect(getMap.mock.calls.length).toBe(maps);
  expect(getCampaign.mock.calls.length).toBe(campaigns);

  getCampaign.mockResolvedValueOnce({
    id: 'c1', name: 'The Sunken Crown', description: 'A crown', gameSystem: null, status: 'ACTIVE', currentMapId: 'm1', maps: [{ id: 'm1', name: 'Quay' }],
    memberships: [{ userId: 'me', role: 'PLAYER' }], characters: [{ id: 'ch1', name: 'Maren', gameSystem: null }], chatCooldownEnabled: false, chatCooldownSeconds: 5,
  });
  changed({ campaignId: 'c1', gameSystem: 'brine-and-bellows', change: 'removed' });
  await waitFor(() => expect(getMap.mock.calls.length).toBe(maps + 1));
  expect(getMap).toHaveBeenLastCalledWith('c1', 'm1');
  await waitFor(() => expect(latest!.campaign?.gameSystem).toBeNull());
  expect(latest!.campaign?.characters).toEqual([{ id: 'ch1', name: 'Maren', gameSystem: null }]);
});
