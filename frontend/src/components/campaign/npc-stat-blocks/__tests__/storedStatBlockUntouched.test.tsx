/**
 * What the Creature Library's form saves for a stored creature of an
 * installed package, held to committed copies.
 *
 * The stored stat block in storedStatBlocks/ holds a value for every part
 * of the example package's creatures, the lists it names and one it does
 * not, notes, and a detail line of the envelope the package's editor does
 * not show. Opened and saved with nothing changed, it is saved exactly as
 * stored. Saved with one value changed, and created new, what is saved is
 * compared with the copies in storedStatBlocks/saved/, which a backend test
 * (packageStatBlockFixtures.test.ts) holds to the server's stat block
 * schema, so what the editor writes is what the server keeps.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { render as renderBare, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import type { CreatureTemplate } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import stored from './storedStatBlocks/brine-and-bellows.json';

const campaign = vi.hoisted(() => ({ id: 'campaign-1', gameSystem: 'brine-and-bellows' as string | null }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign, currentMap: null, viewedMap: null }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' }, authenticated: true }) }));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));

const api = vi.hoisted(() => ({
  listCreatures: vi.fn(),
  getSeedStatus: vi.fn(),
  listCreatureFavorites: vi.fn(),
  listCampaigns: vi.fn(),
  createCreature: vi.fn(),
  updateCreature: vi.fn(),
  // No definition for this user: the package is not available here.
  getGameSystemDefinition: () => Promise.reject({ response: { status: 404 } }),
  listGameSystems: () => Promise.resolve([]),
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

import CreatureLibrary from '../../CreatureLibrary';

let queries = new QueryClient();
function render(node: ReactNode) {
  return renderBare(<QueryClientProvider client={queries}>{node}</QueryClientProvider>);
}

const creature = (): CreatureTemplate => ({
  id: 'c1', name: 'Pier Lurker', source: 'custom', challengeRating: null, creatureType: null, alignment: null, imageUrl: null,
  gameSystem: EXAMPLE_ID, statBlock: JSON.parse(JSON.stringify(stored)),
  size: { width: 1, height: 1 }, disposition: 'hostile', displayMode: 'pog', campaignId: 'campaign-1',
} as unknown as CreatureTemplate);

beforeEach(() => {
  vi.clearAllMocks();
  queries = new QueryClient();
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  campaign.gameSystem = EXAMPLE_ID;
  api.getSeedStatus.mockResolvedValue({ srdCount: 0 });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: [], creatures: [] });
  api.listCampaigns.mockResolvedValue({ campaigns: [] });
  api.listCreatures.mockResolvedValue({ creatures: [creature()], total: 1 });
  api.updateCreature.mockImplementation((_c: string, id: string, payload: object) => Promise.resolve({ ...creature(), id, ...payload }));
  api.createCreature.mockImplementation((_c: string, payload: object) => Promise.resolve({ ...creature(), id: 'new', ...payload }));
});
afterEach(() => clearInstalledSystems());

async function openStored() {
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText('Pier Lurker'));
  await userEvent.click(screen.getByRole('button', { name: /Edit/ }));
}

async function savedEdit(): Promise<Record<string, unknown>> {
  await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(api.updateCreature).toHaveBeenCalledTimes(1));
  return api.updateCreature.mock.calls[0][2] as Record<string, unknown>;
}

const asText = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

describe('the Creature Library\'s form, given a stored package creature', () => {
  it('saves it opened and saved with nothing changed exactly as stored, under the package', async () => {
    await openStored();
    const payload = await savedEdit();
    expect(payload.statBlock).toEqual(stored);
    expect(payload.gameSystem).toBe(EXAMPLE_ID);
    await expect(asText(payload.statBlock)).toMatchFileSnapshot('./storedStatBlocks/saved/brine-and-bellows-unchanged.json');
  });

  it('saves it with one value changed as it always has', async () => {
    await openStored();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '70' } });
    const payload = await savedEdit();
    await expect(asText(payload.statBlock)).toMatchFileSnapshot('./storedStatBlocks/saved/brine-and-bellows-edited.json');
  });

  it('offers none of the 5E envelope', async () => {
    await openStored();
    for (const gone of ['STR', 'AC', 'CR', 'HP Max', 'Speed']) expect(screen.queryByLabelText(gone)).toBeNull();
    expect(screen.queryByText('Advanced Stats')).toBeNull();
  });
});

describe('a new creature in a campaign on the package', () => {
  it('is created with the package\'s defaults, under the package', async () => {
    api.listCreatures.mockResolvedValue({ creatures: [], total: 0 });
    render(<CreatureLibrary isOpen onClose={() => {}} />);
    await userEvent.click(await screen.findByRole('button', { name: /Create Custom/ }));
    await userEvent.type(screen.getByPlaceholderText('e.g. Hobgoblin'), 'Dock Gull');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '60' } });
    await userEvent.click(screen.getByRole('button', { name: 'Create Creature' }));
    await waitFor(() => expect(api.createCreature).toHaveBeenCalledTimes(1));
    const payload = api.createCreature.mock.calls[0][1] as Record<string, unknown>;
    expect(payload.gameSystem).toBe(EXAMPLE_ID);
    await expect(asText(payload.statBlock)).toMatchFileSnapshot('./storedStatBlocks/saved/brine-and-bellows-new.json');
  });
});

describe('a stored package creature whose package the page does not hold', () => {
  it('shows its stat block read-only, and saves the creature\'s own fields with the stat block exactly as stored', async () => {
    clearInstalledSystems();
    campaign.gameSystem = 'FIFTH_EDITION';
    await openStored();
    expect(await screen.findByText(/stat block can.t be edited here/)).toBeTruthy();
    expect(screen.queryByRole('spinbutton', { name: 'STR' })).toBeNull();
    const name = screen.getByDisplayValue('Pier Lurker');
    fireEvent.change(name, { target: { value: 'Pier Lurker, renamed' } });
    const payload = await savedEdit();
    expect(payload.name).toBe('Pier Lurker, renamed');
    expect(payload.statBlock).toEqual(stored);
    expect(payload).not.toHaveProperty('gameSystem');
  });
});

describe('a stored creature of another installed package', () => {
  it('is edited by that package\'s editor and saved with no game system on its row, which only the campaign\'s own package may be', async () => {
    campaign.gameSystem = 'FIFTH_EDITION';
    await openStored();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '70' } });
    const payload = await savedEdit();
    expect(payload.gameSystem).toBeNull();
    expect((payload.statBlock as { gameSystem?: string }).gameSystem).toBe(EXAMPLE_ID);
  });
});
