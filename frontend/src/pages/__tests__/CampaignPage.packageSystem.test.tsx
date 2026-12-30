/**
 * The campaign page holds its campaign's game system: on a campaign of an
 * installed package, the package's definition is fetched and held, so the
 * table (the roster, the map, the turn order, the roll picker, the NPC
 * editor) answers for the package by the registry. On a built-in system's
 * campaign nothing is fetched.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearInstalledSystems, heldDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { hitPointRules } from '@/game-systems/hitPointRules';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

// The page subscribes to many socket events; each method is a harmless stub.
const anySocket = vi.hoisted(() => new Proxy({}, { get: () => () => undefined }));
const h = vi.hoisted(() => ({ gameSystem: null as string | null, getGameSystemDefinition: vi.fn() }));

vi.mock('react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('react-resizable-panels', () => {
  const Box = ({ children }: { children?: unknown }) => <div>{children as never}</div>;
  return {
    Group: Box,
    Panel: Box,
    Separator: () => null,
    useDefaultLayout: () => ({ defaultLayout: undefined, onLayoutChanged: () => undefined }),
    usePanelRef: () => ({ current: null }),
  };
});
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'dm', displayName: 'GM' }, authenticated: true }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  CampaignProvider: ({ children }: { children?: unknown }) => <>{children as never}</>,
  useCampaign: () => ({
    campaign: { id: 'campaign-1', name: 'Tide Flats', status: 'ACTIVE', ownerId: 'dm', gameSystem: h.gameSystem, memberships: [], characters: [] },
    currentMap: { id: 'map-1', name: 'Quay', tokens: [] },
    viewedMap: { id: 'map-1', name: 'Quay', tokens: [] },
    loading: false,
    error: null,
    userRole: 'GM',
    updateCampaignStatus: vi.fn(),
    setActiveSession: vi.fn(),
    refreshCurrentMap: vi.fn(),
    catchUpAfterReconnect: vi.fn(),
  }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({
  WebSocketProvider: ({ children }: { children?: unknown }) => <>{children as never}</>,
  useWebSocket: () => ({ socket: anySocket, joinedEpoch: 1, status: 'connected' }),
}));
vi.mock('@/services/api', () => {
  const client = {
    getGameSystemDefinition: (id: string) => h.getGameSystemDefinition(id),
    listGameSystems: () => Promise.resolve([]),
  };
  return { api: client, default: client };
});
vi.mock('@/hooks/useInitiativeSync', () => ({ useInitiativeSync: () => undefined }));
vi.mock('@/hooks/useOnRejoin', () => ({ useOnRejoin: () => undefined }));
vi.mock('@/hooks/useAccessRevoked', () => ({ useAccessRevoked: () => undefined }));

const nothing = vi.hoisted(() => () => ({ default: () => null }));
vi.mock('@/components/campaign/PreparingBanner', nothing);
vi.mock('@/components/campaign/MapLoadNotice', nothing);
vi.mock('@/components/campaign/CampaignInfo', nothing);
vi.mock('@/components/campaign/CampaignRoster', nothing);
vi.mock('@/components/campaign/MapManager', nothing);
vi.mock('@/components/campaign/TokenManager', nothing);
vi.mock('@/components/campaign/SpiritLayerControls', nothing);
vi.mock('@/components/campaign/AtmospherePanel', nothing);
vi.mock('@/components/campaign/AtmospherePlayer', nothing);
vi.mock('@/components/campaign/TableRefusals', nothing);
vi.mock('@/components/campaign/CreatureLibrary', nothing);
vi.mock('@/components/campaign/TokenTemplateLibrary', nothing);
vi.mock('@/components/campaign/CampaignSettingsModal', nothing);
vi.mock('@/components/documents/CampaignDocumentsModal', nothing);
vi.mock('@/components/campaign/SessionSidebar', nothing);
vi.mock('@/components/campaign/SessionToolbar', nothing);
vi.mock('@/components/ConnectionStatus', nothing);
vi.mock('@/components/campaign/MapCanvas', nothing);
vi.mock('@/components/campaign/TokenRoster', nothing);
vi.mock('@/components/campaign/NpcQuickEditor', nothing);

import CampaignPage from '../CampaignPage';

function openPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CampaignPage />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  h.getGameSystemDefinition.mockReset();
  h.getGameSystemDefinition.mockResolvedValue({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
});

it("fetches and holds the definition of its campaign's package, which the table's rules then come from", async () => {
  h.gameSystem = EXAMPLE_ID;
  expect(hitPointRules(EXAMPLE_ID).hitPoints).toBeNull();
  openPage();
  await waitFor(() => expect(heldDefinition(EXAMPLE_ID)?.checksum).toBe(EXAMPLE_CHECKSUM));
  expect(h.getGameSystemDefinition).toHaveBeenCalledWith(EXAMPLE_ID);
  expect(hitPointRules(EXAMPLE_ID).hitPoints).toEqual({ field: 'stamina', temporary: false, stopsAtZero: true });
});

it("fetches nothing for a campaign of a system CozyVTT ships, or of none", async () => {
  for (const system of ['FIFTH_EDITION', null]) {
    h.gameSystem = system;
    openPage();
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(h.getGameSystemDefinition).not.toHaveBeenCalled();
  expect(heldDefinition(EXAMPLE_ID)).toBeUndefined();
});
