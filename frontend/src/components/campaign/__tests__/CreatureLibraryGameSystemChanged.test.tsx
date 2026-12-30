/**
 * A creature of an installed game system package, edited in the Creature
 * Library: saved with the definition its stat block was drawn with, and,
 * where the server refuses the save because an update replaced that
 * definition, read again as stored now, with what the GM had changed listed
 * to copy back. A creature of a system CozyVTT ships sends no definition.
 * One placed from a list read before an update is refused the same way, and
 * the list is read again so it can be placed as the update left it. A new
 * creature's form drawn before an update is redrawn on the new version,
 * keeping what was typed where it has a place. One stored larger than a token
 * may be now is placed as large as one may.
 */

import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreatureTemplate, NpcStatBlock } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const campaign = vi.hoisted(() => ({ id: 'campaign-1', gameSystem: 'brine-and-bellows' as string | null }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign, currentMap: null, viewedMap: { id: 'map-1', width: 20, height: 20 } }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
const refetchGameSystems = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
  refetchGameSystems,
  // A definition the page does not hold yet is being fetched.
  useGameSystemDefinitionQuery: () => ({ data: undefined, isLoading: true, isError: false, error: null, refetch: () => undefined }),
}));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));

const api = vi.hoisted(() => ({
  listCreatures: vi.fn(),
  getSeedStatus: vi.fn(),
  listCreatureFavorites: vi.fn(),
  listCampaigns: vi.fn(),
  updateCreature: vi.fn(),
  getCreature: vi.fn(),
  addToken: vi.fn(),
  createCreature: vi.fn(),
  getGameSystemDefinition: vi.fn(),
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

import CreatureLibrary from '../CreatureLibrary';
import { LIST_REFRESHED, STAT_BLOCK_REDRAWN, STAT_BLOCK_RELOADED } from '../npc-stat-blocks/statBlockReload';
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
  // On the page before it says anything, which a screen reader needs to read it.
  const places = screen.getAllByRole('status');
  await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

  expect(await screen.findByText(STAT_BLOCK_RELOADED)).toBeTruthy();
  expect(places.filter((at) => at.textContent?.startsWith(STAT_BLOCK_RELOADED))).toHaveLength(1);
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

it('places a package creature naming the definition the list was read with, until the list is read again after an update the page was told of', async () => {
  api.addToken.mockResolvedValue({ message: 'ok', token: { id: 'token-1' } });
  let readAgain: (value: unknown) => void = () => {};
  api.listCreatures
    .mockResolvedValueOnce({ creatures: [creature(eelBlock, EXAMPLE_ID)], total: 1 })
    .mockImplementationOnce(() => new Promise((resolve) => { readAgain = resolve; }));
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText('Harbour Eel'));
  await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Harbour Eel' }));
  await waitFor(() => expect(api.addToken).toHaveBeenCalledTimes(1));
  expect(api.addToken.mock.calls[0][2]).toMatchObject({ statBlock: eelBlock, systemChecksum: EXAMPLE_CHECKSUM });

  // The page is told of an update: the list is read again, and what it shows meanwhile is still the old version's.
  act(() => updatedVersionListed());
  await waitFor(() => expect(api.listCreatures).toHaveBeenCalledTimes(2));
  await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Harbour Eel' }));
  await waitFor(() => expect(api.addToken).toHaveBeenCalledTimes(2));
  expect(api.addToken.mock.calls[1][2]).toMatchObject({ systemChecksum: EXAMPLE_CHECKSUM });

  const asUpdated: NpcStatBlock = { ...eelBlock, values: { grit: 60, knack: 40 }, notes: 'Nerve: 50' };
  await act(async () => readAgain({ creatures: [creature(asUpdated, EXAMPLE_ID)], total: 1 }));
  await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Harbour Eel' }));
  await waitFor(() => expect(api.addToken).toHaveBeenCalledTimes(3));
  expect(api.addToken.mock.calls[2][2]).toMatchObject({ statBlock: asUpdated, systemChecksum: UPDATED_CHECKSUM });
});

// Held since before there was a limit on a size, which the server takes for no new token.
it('places a creature larger than a token may be as large as one may, and says so', async () => {
  api.addToken.mockResolvedValue({ message: 'ok', token: { id: 'token-1' } });
  api.listCreatures.mockResolvedValue({ creatures: [{ ...creature(eelBlock, EXAMPLE_ID), size: { width: 14, height: 3 } }], total: 1 });
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText('Harbour Eel'));
  await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Harbour Eel' }));
  expect(await screen.findByText('The token is 10×3. Each side of a token is a whole number, 10 at most.')).toBeInTheDocument();
  expect(api.addToken.mock.calls[0][2]).toMatchObject({ size: { width: 10, height: 3 } });
});

it('places a favourite naming the definition the favourites were read with', async () => {
  api.addToken.mockResolvedValue({ message: 'ok', token: { id: 'token-1' } });
  api.listCreatures.mockResolvedValue({ creatures: [], total: 0 });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: ['c1'], creatures: [creature(eelBlock, EXAMPLE_ID)] });
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText('Harbour Eel'));
  await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Harbour Eel' }));

  await waitFor(() => expect(api.addToken).toHaveBeenCalledTimes(1));
  expect(api.addToken.mock.calls[0][2]).toMatchObject({ systemChecksum: EXAMPLE_CHECKSUM });
});

it('places a creature of a system CozyVTT ships naming no definition', async () => {
  campaign.gameSystem = 'FIFTH_EDITION';
  const wolf: NpcStatBlock = {
    gameSystem: 'FIFTH_EDITION', ac: 13, hpMax: 11, speed: '40 ft.', challengeRating: '1/4',
    abilities: { str: 12, dex: 15, con: 12, int: 3, wis: 12, cha: 6 },
  };
  api.addToken.mockResolvedValue({ message: 'ok', token: { id: 'token-1' } });
  api.listCreatures.mockResolvedValue({ creatures: [{ ...creature(wolf, 'FIFTH_EDITION'), name: 'Grey Wolf' }], total: 1 });
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText('Grey Wolf'));
  await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Grey Wolf' }));

  await waitFor(() => expect(api.addToken).toHaveBeenCalledTimes(1));
  expect(api.addToken.mock.calls[0][2]).not.toHaveProperty('systemChecksum');
});

it('placed from a list read before an update, reads the list and the game systems again, says so, and is placed as the update left it', async () => {
  const asUpdated: NpcStatBlock = { ...eelBlock, values: { grit: 60, knack: 40 }, notes: 'Nerve: 50' };
  api.addToken.mockRejectedValueOnce(CHANGED).mockResolvedValue({ message: 'ok', token: { id: 'token-1' } });
  api.listCreatures
    .mockResolvedValueOnce({ creatures: [creature(eelBlock, EXAMPLE_ID)], total: 1 })
    .mockResolvedValue({ creatures: [creature(asUpdated, EXAMPLE_ID)], total: 1 });
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText('Harbour Eel'));
  // On the page before it says anything, which a screen reader needs to read it.
  const places = screen.getAllByRole('status');
  await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Harbour Eel' }));

  expect(await screen.findByText(LIST_REFRESHED)).toBeTruthy();
  expect(places.filter((at) => at.textContent === LIST_REFRESHED)).toHaveLength(1);
  expect(api.addToken.mock.calls[0][2]).toMatchObject({ systemChecksum: EXAMPLE_CHECKSUM });
  expect(api.listCreatures).toHaveBeenCalledTimes(2);
  expect(refetchGameSystems).toHaveBeenCalledWith(expect.anything(), EXAMPLE_ID);
  expect(screen.queryByText('The game system was updated.')).toBeNull();

  await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Harbour Eel' }));
  await waitFor(() => expect(api.addToken).toHaveBeenCalledTimes(2));
  expect((api.addToken.mock.calls[1][2] as { statBlock: NpcStatBlock }).statBlock).toEqual(asUpdated);
});

it('redraws a new creature drawn before an update on the new version, keeping what was typed where it has a place, and creates it named by the new version', async () => {
  // The new version takes Nerve away, and works Stamina out from Grit alone.
  const updated = examplePackage();
  const makings = updated.creatures?.sections.find((section) => section.id === 'makings');
  if (makings?.type === 'group') makings.fields = makings.fields.filter((field) => field.id !== 'nerve');
  if (updated.creatures) updated.creatures.hitPoints = { label: 'Stamina', max: { formula: 'floor(grit / 10)' } };
  api.listCreatures.mockResolvedValue({ creatures: [], total: 0 });
  api.createCreature.mockRejectedValueOnce(CHANGED).mockImplementation((_c: string, payload: object) => Promise.resolve({ id: 'new', ...payload }));
  api.getGameSystemDefinition.mockResolvedValue({ id: EXAMPLE_ID, checksum: UPDATED_CHECKSUM, definition: updated });
  refetchGameSystems.mockImplementation(async () => { holdListedSystems([exampleRow({ checksum: UPDATED_CHECKSUM })]); });
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByRole('button', { name: /Create Custom/ }));
  await userEvent.type(screen.getByPlaceholderText('e.g. Hobgoblin'), 'Pier lurker');
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '70' } });
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Nerve' }), { target: { value: '55' } });
  await userEvent.click(screen.getByRole('button', { name: 'Create Creature' }));

  expect(await screen.findByText(STAT_BLOCK_REDRAWN)).toBeTruthy();
  expect(api.createCreature.mock.calls[0][2]).toEqual({ systemChecksum: EXAMPLE_CHECKSUM });
  expect(screen.getByRole('list', { name: 'Your unsaved changes' }).textContent).toBe('Nerve: 55');
  await waitFor(() => expect(screen.getByRole('spinbutton', { name: 'Grit' })).toHaveProperty('value', '70'));
  expect(screen.queryByRole('spinbutton', { name: 'Nerve' })).toBeNull();

  await userEvent.click(screen.getByRole('button', { name: 'Create Creature' }));
  await waitFor(() => expect(api.createCreature).toHaveBeenCalledTimes(2));
  const sent = api.createCreature.mock.calls[1][1] as { statBlock: NpcStatBlock };
  expect(sent.statBlock.values).toMatchObject({ grit: 70 });
  expect(sent.statBlock.values).not.toHaveProperty('nerve');
  expect(api.createCreature.mock.calls[1][2]).toEqual({ systemChecksum: UPDATED_CHECKSUM });
});
