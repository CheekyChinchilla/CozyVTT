/**
 * A creature of an installed game system package, edited in the Creature
 * Library: saved with the definition its stat block was drawn with, and,
 * where the server refuses the save because an update replaced that
 * definition, read again as stored now, with what the GM had changed listed
 * to copy back. A creature of a system CozyVTT ships sends no definition.
 */

import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreatureTemplate, NpcStatBlock } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const campaign = vi.hoisted(() => ({ id: 'campaign-1', gameSystem: 'brine-and-bellows' as string | null }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign, currentMap: null, viewedMap: null }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
const refetchGameSystems = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }), refetchGameSystems }));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));

const api = vi.hoisted(() => ({
  listCreatures: vi.fn(),
  getSeedStatus: vi.fn(),
  listCreatureFavorites: vi.fn(),
  listCampaigns: vi.fn(),
  updateCreature: vi.fn(),
  getCreature: vi.fn(),
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

import CreatureLibrary from '../CreatureLibrary';
import { STAT_BLOCK_RELOADED } from '../npc-stat-blocks/statBlockReload';
import { statBlockFingerprint } from '@/utils/rules/statBlockFingerprint';

const eelBlock: NpcStatBlock = {
  gameSystem: EXAMPLE_ID, ac: 0, speed: '', hpMax: 11,
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  values: { grit: 60, knack: 40, nerve: 50 },
};

const creature = (statBlock: NpcStatBlock, gameSystem: string | null): CreatureTemplate => ({
  id: 'c1', name: 'Harbour Eel', source: 'custom', challengeRating: null, creatureType: null, alignment: null, imageUrl: null,
  gameSystem, statBlock, size: { width: 1, height: 1 }, disposition: 'hostile', displayMode: 'pog', campaignId: 'campaign-1',
} as unknown as CreatureTemplate);

/** The checksum the list names the example by once an update replaced it, and the list and definition the page then holds. */
const UPDATED_CHECKSUM = 'b'.repeat(64);
function updatedVersionListed(): void {
  holdListedSystems([exampleRow({ checksum: UPDATED_CHECKSUM })]);
  holdDefinition(EXAMPLE_ID, UPDATED_CHECKSUM, examplePackage());
}

const CHANGED = { response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message: 'The game system was updated.' } } };

beforeEach(() => {
  vi.clearAllMocks();
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  campaign.gameSystem = EXAMPLE_ID;
  refetchGameSystems.mockResolvedValue(undefined);
  api.getSeedStatus.mockResolvedValue({ srdCount: 0 });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: [], creatures: [] });
  api.listCampaigns.mockResolvedValue({ campaigns: [] });
  api.updateCreature.mockImplementation((_c: string, id: string, payload: object) => Promise.resolve({ ...creature(eelBlock, EXAMPLE_ID), id, ...payload }));
});
// Unmounted first: a stat block still drawn would ask for the definition the store no longer holds.
afterEach(() => {
  cleanup();
  clearInstalledSystems();
});

async function openForEditing(stored: CreatureTemplate) {
  api.listCreatures.mockResolvedValue({ creatures: [stored], total: 1 });
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText(stored.name));
  await userEvent.click(screen.getByRole('button', { name: /Edit/ }));
}

it('saves a package creature with the definition its stat block was drawn with', async () => {
  await openForEditing(creature(eelBlock, EXAMPLE_ID));
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '70' } });
  await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(api.updateCreature).toHaveBeenCalled());
  expect(api.updateCreature.mock.calls[0][2]).toMatchObject({ statBlock: { values: { grit: 70, knack: 40, nerve: 50 } } });
  // And the stat block it was drawn from, by its fingerprint.
  expect(api.updateCreature.mock.calls[0][3]).toEqual({ systemChecksum: EXAMPLE_CHECKSUM, drawnFrom: statBlockFingerprint(eelBlock) });
});

it('reads the creature again when an update replaced that definition, and lists what was changed', async () => {
  const asUpdated: NpcStatBlock = { ...eelBlock, values: { grit: 60, knack: 40 }, notes: 'Nerve: 50' };
  api.updateCreature.mockRejectedValueOnce(CHANGED);
  api.getCreature.mockResolvedValue(creature(asUpdated, EXAMPLE_ID));
  refetchGameSystems.mockImplementation(async () => { updatedVersionListed(); });
  await openForEditing(creature(eelBlock, EXAMPLE_ID));
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '70' } });
  await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

  expect(await screen.findByText(STAT_BLOCK_RELOADED)).toBeTruthy();
  expect(screen.getByRole('list', { name: 'Your unsaved changes' }).textContent).toBe('Grit: 70');
  expect(api.getCreature).toHaveBeenCalledWith('campaign-1', 'c1');
  expect(refetchGameSystems).toHaveBeenCalledWith(expect.anything(), EXAMPLE_ID);
  await waitFor(() => expect(screen.getByRole('spinbutton', { name: 'Grit' })).toHaveProperty('value', '60'));
  expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveProperty('value', 'Nerve: 50');
  // No word of a failure: the form is open on the creature as stored now.
  expect(screen.queryByText(/Failed to update creature/)).toBeNull();

  fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '71' } });
  await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(api.updateCreature).toHaveBeenCalledTimes(2));
  expect(api.updateCreature.mock.calls[1][2]).toMatchObject({ statBlock: { gameSystem: EXAMPLE_ID, notes: 'Nerve: 50', values: { grit: 71, knack: 40 } } });
  // Named by the version the list gave when the stat block was read again.
  expect(api.updateCreature.mock.calls[1][3]).toEqual({ systemChecksum: UPDATED_CHECKSUM, drawnFrom: statBlockFingerprint(asUpdated) });
});

it('sends no definition for a creature of a system CozyVTT ships', async () => {
  campaign.gameSystem = 'FIFTH_EDITION';
  const wolf: NpcStatBlock = {
    gameSystem: 'FIFTH_EDITION', ac: 13, hpMax: 11, speed: '40 ft.', challengeRating: '1/4',
    abilities: { str: 12, dex: 15, con: 12, int: 3, wis: 12, cha: 6 },
  };
  await openForEditing({ ...creature(wolf, 'FIFTH_EDITION'), name: 'Grey Wolf' });
  await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(api.updateCreature).toHaveBeenCalled());
  expect(api.updateCreature.mock.calls[0][3]).toEqual({});
});
