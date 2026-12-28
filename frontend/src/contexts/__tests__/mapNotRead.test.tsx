/**
 * A map the page gives up reading is never only a line in the console: the
 * page notes it (the game store's isMapNotRead), which MapLoadNotice says over
 * the map, until the map is read again or the server sends it.
 */

import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router';

const getCampaign = vi.fn();
const getMap = vi.fn();
vi.mock('@/services/campaign.service', () => ({ default: { getCampaign: (...a: unknown[]) => getCampaign(...a) } }));
vi.mock('@/services/api', () => ({
  default: { getMap: (...a: unknown[]) => getMap(...a), pingSession: vi.fn() },
  api: { getMap: (...a: unknown[]) => getMap(...a), pingSession: vi.fn() },
}));
vi.mock('@/services/socket', () => ({
  default: {
    onCharacterHpUpdated: vi.fn(), onGmTransferred: vi.fn(), onMemberRoleChanged: vi.fn(),
    on: vi.fn(), off: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), getSocket: vi.fn().mockReturnValue(null),
  },
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));

import { CampaignProvider, preparingMapKey, useCampaign } from '../CampaignContext';
import { useGameStore } from '@/stores/gameStore';

const MAPS = [{ id: 'village', name: 'Village' }, { id: 'crypt', name: 'Crypt' }];
const campaign = (maps = MAPS) => ({ id: 'c1', name: 'Test', status: 'ACTIVE', currentMapId: 'village', maps, memberships: [{ userId: 'me', role: 'GM' }] });
const served = (mapId: string) => Promise.resolve({
  map: { ...MAPS.find((m) => m.id === mapId), tokens: [{ id: `${mapId}-token`, name: mapId, position: { x: 1, y: 1 }, size: { width: 1, height: 1 } }] }, spiritVisible: false,
});
const NOT_READ = Object.assign(new Error('Status 503'), { response: { status: 503 } });
/** Answers for each map but those named, whose read is given up on. */
const failing = (...ids: string[]) => (_campaign: string, mapId: string) => (ids.includes(mapId) ? Promise.reject(NOT_READ) : served(mapId));

let page: ReturnType<typeof useCampaign> | null = null;
function Probe() {
  page = useCampaign();
  return null;
}
async function openPage() {
  render(
    <MemoryRouter initialEntries={['/campaigns/c1']}>
      <Routes><Route path="/campaigns/:id" element={<CampaignProvider><Probe /></CampaignProvider>} /></Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(page?.loading).toBe(false));
}
const does = (what: () => Promise<unknown> | undefined) => act(async () => { await what(); });
const isNotRead = () => useGameStore.getState().isMapNotRead;
const shown = () => useGameStore.getState().tokenOrder;

beforeEach(() => {
  page = null;
  getCampaign.mockReset().mockResolvedValue(campaign());
  getMap.mockReset().mockImplementation(failing());
  window.sessionStorage.clear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('a map given up on as the page loads', () => {
  it('is said to be, and is whole once it is read again', async () => {
    getMap.mockImplementation(failing('village'));
    await openPage();
    expect(page?.currentMap?.id).toBe('village');
    expect([isNotRead(), shown()]).toEqual([true, []]);
    await does(() => page?.readMapAgain());
    expect(isNotRead()).toBe(true);
    getMap.mockImplementation(failing());
    await does(() => page?.readMapAgain());
    expect([isNotRead(), shown()]).toEqual([false, ['village-token']]);
  });

  it('is said to be where the campaign came with no such map, and the campaign is loaded again', async () => {
    getCampaign.mockResolvedValue(campaign([]));
    getMap.mockImplementation(failing('village'));
    await openPage();
    expect([page?.currentMap, isNotRead()]).toEqual([null, true]);
    getMap.mockImplementation(failing());
    await does(() => page?.readMapAgain());
    expect([page?.currentMap?.id, isNotRead(), shown()]).toEqual(['village', false, ['village-token']]);
  });

  it('leaves the GM on the table’s map where it was the one they were preparing, and says why', async () => {
    window.sessionStorage.setItem(preparingMapKey('c1'), 'crypt');
    getMap.mockImplementation(failing('crypt'));
    await openPage();
    expect([page?.isPreparing, isNotRead(), shown()]).toEqual([false, false, ['village-token']]);
    expect(page?.preparingEnded).toEqual({ mapName: 'Crypt', reason: 'not-read' });
  });
});

describe('a map given up on after the connection came back', () => {
  it('is said to be, and what was on screen stays until it is read', async () => {
    await openPage();
    getMap.mockImplementation(failing('village'));
    await does(() => page?.catchUpAfterReconnect());
    expect([isNotRead(), shown()]).toEqual([true, ['village-token']]);
    getMap.mockImplementation(failing());
    await does(() => page?.readMapAgain());
    expect(isNotRead()).toBe(false);
  });

  it('is said to be where it is the map being prepared, and not where only the table’s behind it was', async () => {
    await openPage();
    await does(() => page?.openToPrepare('crypt'));
    getMap.mockImplementation(failing('crypt'));
    await does(() => page?.catchUpAfterReconnect());
    expect([page?.viewedMap?.id, isNotRead()]).toEqual(['crypt', true]);
    getMap.mockImplementation(failing('village'));
    await does(() => page?.readMapAgain());
    expect([page?.viewedMap?.id, isNotRead(), shown()]).toEqual(['crypt', false, ['crypt-token']]);
  });

  it('is no longer said to be once the server sends it', async () => {
    await openPage();
    getMap.mockImplementation(failing('village'));
    await does(() => page?.refreshCurrentMap());
    expect(isNotRead()).toBe(true);
    act(() => { if (page?.currentMap) page.receiveTableMap(page.currentMap); });
    expect(isNotRead()).toBe(false);
  });
});
