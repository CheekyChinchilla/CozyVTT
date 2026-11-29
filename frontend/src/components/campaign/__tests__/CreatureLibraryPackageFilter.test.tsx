/**
 * The Creature Library's "this campaign's system" filter in a campaign on
 * an installed game system package: offered under the package's short
 * label, sent as the package's id, and named in the empty list's hint, as
 * for a system CozyVTT ships.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const campaign = vi.hoisted(() => ({ id: 'campaign-1', gameSystem: 'brine-and-bellows' as string | null }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign, currentMap: null, viewedMap: null }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));

const api = vi.hoisted(() => ({
  listCreatures: vi.fn(),
  getSeedStatus: vi.fn(),
  listCreatureFavorites: vi.fn(),
}));
vi.mock('@/services/api', () => ({ api, default: api }));

import CreatureLibrary from '../CreatureLibrary';

/** The `gameSystem` each list load sent. */
const sentSystems = () => api.listCreatures.mock.calls.map((call) => (call[1] as { gameSystem?: string }).gameSystem);

beforeEach(() => {
  vi.clearAllMocks();
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  campaign.gameSystem = EXAMPLE_ID;
  api.listCreatures.mockResolvedValue({ creatures: [], total: 0 });
  api.getSeedStatus.mockResolvedValue({ srdCount: 322, canSeed: false });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: [], creatures: [] });
});
afterEach(() => clearInstalledSystems());

describe('the Creature Library in a package campaign', () => {
  it('lists the package\'s creatures by its id at first, and every system once All game systems is chosen', async () => {
    render(<CreatureLibrary isOpen onClose={() => {}} />);
    await waitFor(() => expect(api.listCreatures).toHaveBeenCalled());
    expect(sentSystems()).toEqual([EXAMPLE_ID]);

    await userEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const filter = screen.getByRole('combobox', { name: 'Game system filter' });
    expect(screen.getByRole('option', { name: 'B&B only (this campaign)' })).toBeInTheDocument();
    await userEvent.selectOptions(filter, 'all');
    await waitFor(() => expect(sentSystems()).toEqual([EXAMPLE_ID, undefined]));
  });

  it('names the package in the empty list\'s hint', async () => {
    render(<CreatureLibrary isOpen onClose={() => {}} />);
    expect(await screen.findByText(/Showing B&B creatures only\./)).toBeInTheDocument();
  });

  it('sends no system, and offers no filter, while the page does not hold the package', async () => {
    clearInstalledSystems();
    render(<CreatureLibrary isOpen onClose={() => {}} />);
    await waitFor(() => expect(api.listCreatures).toHaveBeenCalled());
    expect(sentSystems()).toEqual([undefined]);
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }));
    expect(screen.queryByRole('combobox', { name: 'Game system filter' })).toBeNull();
  });
});
