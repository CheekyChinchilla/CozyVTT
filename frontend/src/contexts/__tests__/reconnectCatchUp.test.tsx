/**
 * What a page catches up on after its connection comes back.
 *
 * Pausing or ending the session, a member's role and a map switch arrive as
 * events, and events sent while a page was offline are not replayed. The
 * page refetched only the map it was on, so a player who missed a pause was
 * still offered drags the server refused, and one who missed a map switch
 * asked for a map they may no longer read.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';

const getCampaign = vi.fn();
const getMap = vi.fn();
vi.mock('@/services/campaign.service', () => ({ default: { getCampaign: (...a: unknown[]) => getCampaign(...a) } }));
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
import { useGameStore } from '@/stores/gameStore';
import type { CampaignMap, Token } from '@/types';

const campaignAs = (status: string, currentMapId: string, role: string) => ({
  id: 'c1', name: 'Test', status, currentMapId, maps: [], memberships: [{ userId: 'me', role }],
});

let latest: ReturnType<typeof useCampaign> | null = null;
function Probe() {
  latest = useCampaign();
  return null;
}

beforeEach(() => {
  latest = null;
  getCampaign.mockReset();
  getMap.mockReset();
  socketOn.mockReset();
  getMap.mockImplementation((_c: string, mapId: string) => Promise.resolve({ map: { id: mapId, tokens: [] }, spiritVisible: false }));
});

it('picks up the session state, the role and the map the table is now on', async () => {
  getCampaign.mockResolvedValueOnce(campaignAs('ACTIVE', 'm1', 'PLAYER'));
  render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes>
        <Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} />
      </Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(latest?.currentMap?.id).toBe('m1'));

  // While the page was offline: the session was paused, the member made a
  // spectator, and the table moved to another map.
  getCampaign.mockResolvedValueOnce(campaignAs('PAUSED', 'm2', 'SPECTATOR'));
  await act(async () => { await latest!.catchUpAfterReconnect(); });

  expect(latest!.campaign?.status).toBe('PAUSED');
  expect(latest!.userRole).toBe('SPECTATOR');
  expect(latest!.currentMap?.id).toBe('m2');
  expect(getMap).toHaveBeenLastCalledWith('c1', 'm2');
});

// Someone joining the campaign is announced as roster.updated. The page's
// member list, which Duplicate and every role check read, followed only a
// full load, so a token duplicated after a player joined lost its controller.
it('refreshes the member list when the roster changes', async () => {
  getCampaign.mockResolvedValueOnce(campaignAs('ACTIVE', 'm1', 'GM'));
  render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes>
        <Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} />
      </Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(latest?.campaign?.id).toBe('c1'));
  const onRoster = socketOn.mock.calls.filter(([event]) => event === 'roster.updated').pop()?.[1] as ((d: unknown) => void) | undefined;
  expect(onRoster).toBeDefined();

  getCampaign.mockResolvedValueOnce({
    ...campaignAs('ACTIVE', 'm1', 'GM'),
    memberships: [{ userId: 'me', role: 'GM' }, { userId: 'newcomer', role: 'PLAYER' }],
  });
  await act(async () => { onRoster!({ action: 'member.joined', campaignId: 'c1', userId: 'newcomer' }); });
  await waitFor(() => expect(latest!.campaign?.memberships?.map((m) => m.userId)).toEqual(['me', 'newcomer']));
});

// A character brought into the campaign is announced the same way. The
// campaign's character list decides which tokens offer View Character Sheet
// and Roll..., so it follows too.
it('refreshes the character list when a character is brought in', async () => {
  getCampaign.mockResolvedValueOnce({ ...campaignAs('ACTIVE', 'm1', 'GM'), characters: [] });
  render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes>
        <Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} />
      </Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(latest?.campaign?.id).toBe('c1'));
  const onRoster = socketOn.mock.calls.filter(([event]) => event === 'roster.updated').pop()?.[1] as ((d: unknown) => void) | undefined;

  getCampaign.mockResolvedValueOnce({
    ...campaignAs('ACTIVE', 'm1', 'GM'),
    characters: [{ id: 'char-new', userId: 'newcomer', name: 'Aldra' }],
  });
  await act(async () => { onRoster!({ action: 'character.assigned', campaignId: 'c1', characterId: 'char-new', userId: 'newcomer' }); });
  await waitFor(() => expect(latest!.campaign?.characters?.map((c) => c.id)).toEqual(['char-new']));
});


// A catch-up still waiting on the server when the page moves to another
// campaign wrote the first campaign's map, tokens and session over the new
// one's when its answers arrived.
it('writes nothing once the page has moved to another campaign', async () => {
  getCampaign.mockResolvedValueOnce(campaignAs('ACTIVE', 'm1', 'PLAYER'));
  render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes>
        <Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} />
      </Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(latest?.currentMap?.id).toBe('m1'));

  // The catch-up for c1: its campaign read answers, its map read is held.
  getCampaign.mockResolvedValueOnce(campaignAs('ACTIVE', 'm1', 'PLAYER'));
  let releaseMap: () => void = () => {};
  getMap.mockImplementationOnce((_c: string, mapId: string) => new Promise((resolve) => {
    releaseMap = () => resolve({ map: { id: mapId, tokens: [] }, spiritVisible: false });
  }));
  let catching: Promise<void> = Promise.resolve();
  act(() => { catching = latest!.catchUpAfterReconnect(); });
  await waitFor(() => expect(getMap).toHaveBeenLastCalledWith('c1', 'm1'));

  // The page moves to c2 meanwhile.
  getCampaign.mockResolvedValueOnce({ ...campaignAs('ACTIVE', 'mB', 'PLAYER'), id: 'c2' });
  await act(async () => { await latest!.loadCampaign('c2'); });
  await waitFor(() => expect(latest?.currentMap?.id).toBe('mB'));

  await act(async () => { releaseMap(); await catching; });
  expect(latest!.campaign?.id).toBe('c2');
  expect(latest!.currentMap?.id).toBe('mB');
});

// The app reaches another campaign through the dashboard, which unmounts this
// provider; the next campaign's page reads the same token store. A catch-up
// still waiting when the page closed wrote its campaign's tokens into it.
it('writes nothing once the page has closed', async () => {
  getCampaign.mockResolvedValueOnce(campaignAs('ACTIVE', 'm1', 'PLAYER'));
  const view = render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes>
        <Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} />
      </Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(latest?.currentMap?.id).toBe('m1'));

  getCampaign.mockResolvedValueOnce(campaignAs('ACTIVE', 'm1', 'PLAYER'));
  let releaseMap: () => void = () => {};
  getMap.mockImplementationOnce((_c: string, mapId: string) => new Promise((resolve) => {
    releaseMap = () => resolve({ map: { id: mapId, tokens: [{ id: 'from-c1' }] }, spiritVisible: false });
  }));
  let catching: Promise<void> = Promise.resolve();
  act(() => { catching = latest!.catchUpAfterReconnect(); });
  await waitFor(() => expect(getMap).toHaveBeenLastCalledWith('c1', 'm1'));

  // Back to the dashboard, and into another campaign, whose page loads its own tokens.
  view.unmount();
  act(() => { useGameStore.getState().setTokens([{ id: 'from-c2' } as Token]); });

  await act(async () => { releaseMap(); await catching; });
  expect(Object.keys(useGameStore.getState().tokens)).toEqual(['from-c2']);
});

// The vibe, the weather, the ambient track and the spirit layer were left as
// they were before the drop: a player who missed the GM moving the vibe to
// night, stopping the rain and the music, kept the old tint, the rain and the
// track until they reloaded, while the chat said the time had changed.
it('picks up the vibe, the atmosphere and the spirit layer', async () => {
  const periods = [{ name: 'Day', hue: '#ffffff', filter: 'none' }, { name: 'Night', hue: '#112244', filter: 'brightness(0.5)' }];
  getCampaign.mockResolvedValueOnce({
    ...campaignAs('ACTIVE', 'm1', 'PLAYER'), currentVibe: 'Day', spiritLayerEnabled: false, spiritLayerStyle: 'wispy',
    vibeSettings: { periods, atmosphereEffect: 'rain', atmosphereAudio: { assetId: 'track-1', volume: 0.4, loop: true } },
  });
  render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes>
        <Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} />
      </Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(latest?.activeAtmosphereEffect).toBe('rain'));

  getCampaign.mockResolvedValueOnce({
    ...campaignAs('ACTIVE', 'm1', 'PLAYER'), currentVibe: 'Night', spiritLayerEnabled: true, spiritLayerStyle: 'shadow',
    vibeSettings: { periods },
  });
  await act(async () => { await latest!.catchUpAfterReconnect(); });

  expect(latest!.currentVibe).toBe('Night');
  expect(latest!.activeVibeEffect).toEqual({ hue: '#112244', filter: 'brightness(0.5)' });
  expect(latest!.activeAtmosphereEffect).toBeNull();
  expect(latest!.activeAtmosphereAudio).toBeNull();
  expect(latest!.campaign?.spiritLayerEnabled).toBe(true);
  expect(latest!.campaign?.spiritLayerStyle).toBe('shadow');
});

// The map read after a rejoin was put on screen, but its tokens were not:
// a token the GM moved, added or removed, or whose hit points or conditions
// changed, while the page was offline stayed as it was until a reload.
it('shows the tokens as the server holds them after a rejoin', async () => {
  const wren = { id: 'wren', name: 'Wren', position: { x: 12, y: 9 }, conditions: [] };
  const goblin = { id: 'goblin', name: 'Goblin', position: { x: 3, y: 3 }, hp: { current: 7, max: 7 } };
  getCampaign.mockResolvedValueOnce(campaignAs('ACTIVE', 'm1', 'PLAYER'));
  getMap.mockResolvedValueOnce({ map: { id: 'm1', tokens: [wren, goblin] }, spiritVisible: false });
  render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes>
        <Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} />
      </Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(useGameStore.getState().tokens.wren?.position).toEqual({ x: 12, y: 9 }));

  // While the page was offline: Wren moved two squares and fell prone, the
  // goblin was hurt, and a wolf was placed.
  const wolf = { id: 'wolf', name: 'Wolf', position: { x: 5, y: 5 } };
  getCampaign.mockResolvedValueOnce(campaignAs('ACTIVE', 'm1', 'PLAYER'));
  getMap.mockResolvedValueOnce({
    map: { id: 'm1', tokens: [{ ...wren, position: { x: 14, y: 9 }, conditions: ['prone'] }, { ...goblin, hp: { current: 2, max: 7 } }, wolf] },
    spiritVisible: false,
  });
  await act(async () => { await latest!.catchUpAfterReconnect(); });

  const { tokens, tokenOrder, tokensMapId, loadingTokensOf } = useGameStore.getState();
  expect(tokens.wren.position).toEqual({ x: 14, y: 9 });
  expect(tokens.wren.conditions).toEqual(['prone']);
  expect(tokens.goblin.hp).toEqual({ current: 2, max: 7 });
  expect(tokenOrder).toEqual(['wren', 'goblin', 'wolf']);
  expect(tokensMapId).toBe('m1');
  expect(loadingTokensOf).toBeNull();
});

// The table moved to another map while the page was away: the new map came
// on screen with the old map's tokens drawn over it.
it('shows the new map\'s tokens when the table moved while the page was away', async () => {
  getCampaign.mockResolvedValueOnce(campaignAs('ACTIVE', 'm1', 'PLAYER'));
  getMap.mockResolvedValueOnce({ map: { id: 'm1', tokens: [{ id: 'cellar-goblin', position: { x: 1, y: 1 } }] }, spiritVisible: false });
  render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes>
        <Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} />
      </Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(Object.keys(useGameStore.getState().tokens)).toEqual(['cellar-goblin']));

  getCampaign.mockResolvedValueOnce(campaignAs('ACTIVE', 'm2', 'PLAYER'));
  getMap.mockResolvedValueOnce({ map: { id: 'm2', tokens: [{ id: 'hall-wren', position: { x: 4, y: 4 } }] }, spiritVisible: false });
  await act(async () => { await latest!.catchUpAfterReconnect(); });

  expect(latest!.currentMap?.id).toBe('m2');
  expect(Object.keys(useGameStore.getState().tokens)).toEqual(['hall-wren']);
  expect(useGameStore.getState().tokensMapId).toBe('m2');
});

// A map.changed heard while the read was out is newer than its answer.
it('keeps a map.changed heard while the map was read over the read\'s answer', async () => {
  getCampaign.mockResolvedValueOnce(campaignAs('ACTIVE', 'm1', 'PLAYER'));
  getMap.mockResolvedValueOnce({ map: { id: 'm1', tokens: [{ id: 'wren', position: { x: 12, y: 9 } }] }, spiritVisible: false });
  render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes>
        <Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} />
      </Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(useGameStore.getState().tokens.wren?.position).toEqual({ x: 12, y: 9 }));

  getCampaign.mockResolvedValueOnce(campaignAs('ACTIVE', 'm1', 'PLAYER'));
  let releaseMap: () => void = () => {};
  getMap.mockImplementationOnce((_c: string, mapId: string) => new Promise((resolve) => {
    releaseMap = () => resolve({ map: { id: mapId, tokens: [{ id: 'wren', position: { x: 14, y: 9 } }] }, spiritVisible: false });
  }));
  let catching: Promise<void> = Promise.resolve();
  act(() => { catching = latest!.catchUpAfterReconnect(); });
  await waitFor(() => expect(getMap).toHaveBeenCalledTimes(2));

  act(() => { latest!.receiveTableMap({ id: 'm1', tokens: [{ id: 'wren', position: { x: 16, y: 9 } }] } as CampaignMap); });
  await act(async () => { releaseMap(); await catching; });

  expect(useGameStore.getState().tokens.wren.position).toEqual({ x: 16, y: 9 });
});

// A gameSystem.changed sent while the page was offline is not replayed: an
// administrator's update of the campaign's package, or its removal, was not
// seen until the window lost and regained focus.
it('reads the game systems and the campaign package again, and takes a game system changed meanwhile', async () => {
  const { queryClient } = await import('@/lib/queryClient');
  const fetchQuery = vi.spyOn(queryClient, 'fetchQuery').mockResolvedValue([]);
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
  getCampaign.mockResolvedValueOnce({ ...campaignAs('ACTIVE', 'm1', 'PLAYER'), gameSystem: 'harbour-game', characters: [{ id: 'ch1', name: 'Wren' }] });
  render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes>
        <Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} />
      </Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(latest?.currentMap?.id).toBe('m1'));
  fetchQuery.mockClear();
  invalidate.mockClear();

  // While the page was offline the package was removed: the campaign has no game system now.
  getCampaign.mockResolvedValueOnce({ ...campaignAs('ACTIVE', 'm1', 'PLAYER'), gameSystem: null, characters: [{ id: 'ch1', name: 'Wren', gameSystem: null }] });
  await act(async () => { await latest!.catchUpAfterReconnect(); });

  expect(fetchQuery).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['gameSystems'] }));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['gameSystemDefinition', 'harbour-game'] });
  expect(latest!.campaign?.gameSystem).toBeNull();
  expect(latest!.campaign?.characters).toEqual([{ id: 'ch1', name: 'Wren', gameSystem: null }]);
  fetchQuery.mockRestore();
  invalidate.mockRestore();
});

// An update of the campaign's package rewrites its characters' sheets while
// the campaign stays on it; a page offline then catches up on them too.
it('takes the characters as they are now, though the game system is the same', async () => {
  const { queryClient } = await import('@/lib/queryClient');
  const fetchQuery = vi.spyOn(queryClient, 'fetchQuery').mockResolvedValue([]);
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
  getCampaign.mockResolvedValueOnce({ ...campaignAs('ACTIVE', 'm1', 'PLAYER'), gameSystem: 'harbour-game', characters: [{ id: 'ch1', name: 'Wren', data: { motto: 'Old' } }] });
  render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes>
        <Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} />
      </Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(latest?.currentMap?.id).toBe('m1'));

  getCampaign.mockResolvedValueOnce({ ...campaignAs('ACTIVE', 'm1', 'PLAYER'), gameSystem: 'harbour-game', characters: [{ id: 'ch1', name: 'Wren', data: { retired: {} } }] });
  await act(async () => { await latest!.catchUpAfterReconnect(); });

  expect(latest!.campaign?.characters).toEqual([{ id: 'ch1', name: 'Wren', data: { retired: {} } }]);
  fetchQuery.mockRestore();
  invalidate.mockRestore();
});

// The page hears the live table while the campaign is being read, after a
// reconnect and after Campaign Settings saves: what it hears of a map
// meanwhile is later than the list in that answer, which took the map back.
describe.each<[string, () => Promise<void>]>([
  ['after a reconnect', () => latest!.catchUpAfterReconnect()],
  ['after a save of the settings', () => latest!.refreshCampaign()],
])('the list of maps read %s', (_when, readAgain) => {
  const listed = (id: string, name: string, second: number) => ({ id, name, width: 10, height: 10, updatedAt: `2026-12-25T10:00:0${second}.000Z` });
  const names = () => latest?.campaign?.maps?.map((m) => m.name);
  const hear = (event: string, data: unknown) => {
    for (const [, listener] of socketOn.mock.calls.filter(([name]) => name === event).slice(-1)) act(() => { (listener as (d: unknown) => void)(data); });
  };

  /** Read the campaign again, with `heard` while the answer, which has the first two maps, is on its way. */
  async function readWhile(heard: () => void) {
    const [cellar, attic] = [listed('m2', 'Cellar', 1), listed('m3', 'Attic', 1)];
    getCampaign.mockResolvedValueOnce({ ...campaignAs('ACTIVE', 'm1', 'GM'), maps: [cellar, attic] });
    render(
      <MemoryRouter initialEntries={['/campaigns/c1']}>
        <Routes>
          <Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} />
        </Routes>
      </MemoryRouter>
    );
    await waitFor(() => expect(names()).toEqual(['Cellar', 'Attic']));
    let answer: () => void = () => {};
    getCampaign.mockImplementationOnce(() => new Promise((resolve) => {
      answer = () => resolve({ ...campaignAs('ACTIVE', 'm1', 'GM'), maps: [listed('m2', 'Vault', 2), attic, listed('m4', 'Made while away', 2)] });
    }));
    let reading: Promise<void> = Promise.resolve();
    act(() => { reading = readAgain(); });
    heard();
    await act(async () => { answer(); await reading; });
  }

  it('keeps an edit heard of meanwhile', async () => {
    const { id: mapId, ...edited } = listed('m2', 'Crypt', 3);
    await readWhile(() => hear('map:settings:updated', { mapId, ...edited }));
    expect(names()).toEqual(['Crypt', 'Attic', 'Made while away']);
  });

  it('has no map deleted meanwhile', async () => {
    await readWhile(() => {
      hear('map.deleted', { mapId: 'm3' });
      getCampaign.mockResolvedValueOnce({ ...campaignAs('ACTIVE', 'm1', 'GM'), maps: [listed('m2', 'Vault', 2)] });
    });
    expect(names()).toEqual(['Vault']);
  });
});
