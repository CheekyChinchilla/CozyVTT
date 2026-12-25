/**
 * The Creature Library's form sets the size and display mode of the tokens
 * placed from a creature.
 *
 * It had no control for either: a new creature was always saved as 1×1 and
 * Pog, whatever it was. They belong to the token and to no stat block, so
 * every creature has them, one of an installed game system among them. A
 * stored size the server would refuse today is left as it is stored.
 */

import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreatureTemplate, NpcStatBlock } from '@/types';
import { TokenDisposition } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const campaign = vi.hoisted(() => ({ id: 'campaign-1', gameSystem: 'FIFTH_EDITION' as string | null }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign, currentMap: null, viewedMap: { id: 'map-1', width: 20, height: 20 } }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
  refetchGameSystems: vi.fn(),
  useGameSystemDefinitionQuery: () => ({ data: undefined, isLoading: false, isError: true, error: null, refetch: () => undefined }),
}));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));

const api = vi.hoisted(() => ({
  listCreatures: vi.fn(),
  getSeedStatus: vi.fn(),
  listCreatureFavorites: vi.fn(),
  createCreature: vi.fn(),
  updateCreature: vi.fn(),
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

import CreatureLibrary from '../CreatureLibrary';
import { NOT_HELD_NOTICE } from '../npc-stat-blocks/StatBlockNotHeld';

const statBlock: NpcStatBlock = { ac: 13, hpMax: 22, speed: '30 ft.', abilities: { str: 14, dex: 12, con: 13, int: 6, wis: 10, cha: 6 } };

const lurker: CreatureTemplate = {
  id: 'c1', name: 'Marsh Lurker', gameSystem: 'FIFTH_EDITION', source: 'custom', challengeRating: '1', creatureType: null, alignment: null,
  imageUrl: null, statBlock, size: { width: 1, height: 1 }, disposition: TokenDisposition.HOSTILE, displayMode: 'pog', createdById: null,
  campaignId: 'campaign-1', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  clearInstalledSystems();
  campaign.gameSystem = 'FIFTH_EDITION';
  api.listCreatures.mockResolvedValue({ creatures: [], total: 0 });
  api.getSeedStatus.mockResolvedValue({ srdCount: 0 });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: [], creatures: [] });
  api.createCreature.mockImplementation((_c: string, payload: object) => Promise.resolve({ ...lurker, id: 'new', ...payload }));
  api.updateCreature.mockImplementation((_c: string, _id: string, payload: object) => Promise.resolve({ ...lurker, ...payload }));
});
afterEach(() => {
  cleanup();
  clearInstalledSystems();
});

async function create(name = 'Marsh Lurker') {
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByRole('button', { name: /Create Custom/ }));
  await userEvent.type(screen.getByPlaceholderText('e.g. Hobgoblin'), name);
}

async function edit(stored: CreatureTemplate) {
  api.listCreatures.mockResolvedValue({ creatures: [stored], total: 1 });
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText(stored.name));
  await userEvent.click(screen.getByRole('button', { name: /Edit/ }));
}

const sizes = () => within(screen.getByRole('group', { name: 'Size (grid cells)' }));
const modes = () => within(screen.getByRole('group', { name: 'Display Mode' }));
const lit = (group: ReturnType<typeof sizes>) => group.getAllByRole('button', { pressed: true }).map((b) => b.textContent);

async function saved(button: 'Create Creature' | 'Save Changes') {
  await userEvent.click(screen.getByRole('button', { name: button }));
  const [call, at] = button === 'Create Creature' ? [api.createCreature, 1] : [api.updateCreature, 2];
  await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
  return call.mock.calls[0][at] as Partial<CreatureTemplate>;
}

it('starts a new creature at Small/Med and Pog', async () => {
  await create();
  expect(sizes().getAllByRole('button').map((b) => b.textContent)).toEqual(['Small/Med 1×1', 'Large 2×2', 'Huge 3×3']);
  expect(lit(sizes())).toEqual(['Small/Med 1×1']);
  expect(modes().getAllByRole('button').map((b) => b.textContent)).toEqual(['Pog', 'Top-Down', 'Full Art']);
  expect(lit(modes())).toEqual(['Pog']);
  expect(await saved('Create Creature')).toMatchObject({ size: { width: 1, height: 1 }, displayMode: 'pog' });
});

it('creates a creature at the size and display mode chosen', async () => {
  await create();
  await userEvent.click(sizes().getByRole('button', { name: 'Huge 3×3' }));
  await userEvent.click(modes().getByRole('button', { name: 'Full Art' }));
  expect(screen.getByRole('group', { name: 'Display Mode' })).toHaveAccessibleDescription(/^Shows full image including transparency/);
  expect(await saved('Create Creature')).toMatchObject({ size: { width: 3, height: 3 }, displayMode: 'full-art' });
});

it('says which disposition is picked, as its colour does', async () => {
  await create();
  const dispositions = () => within(screen.getByRole('group', { name: 'Disposition' }));
  expect(lit(dispositions())).toEqual(['Hostile']);
  await userEvent.click(dispositions().getByRole('button', { name: 'Friendly' }));
  expect(lit(dispositions())).toEqual(['Friendly']);
});

it('shows a creature as stored, and saves what is changed', async () => {
  await edit({ ...lurker, size: { width: 2, height: 2 }, displayMode: 'top-down' });
  expect(lit(sizes())).toEqual(['Large 2×2']);
  expect(lit(modes())).toEqual(['Top-Down']);
  await userEvent.click(sizes().getByRole('button', { name: 'Small/Med 1×1' }));
  await userEvent.click(modes().getByRole('button', { name: 'Pog' }));
  expect(await saved('Save Changes')).toMatchObject({ size: { width: 1, height: 1 }, displayMode: 'pog' });
});

it.each([
  ['the server takes', { width: 4, height: 4 }, 'Other 4×4'],
  ['the server would refuse', { width: 12, height: 1 }, 'Other 12×1'],
])('shows a size that is none of the three under Other, and leaves one %s as stored', async (_which, size, name) => {
  await edit({ ...lurker, size });
  expect(lit(sizes())).toEqual([name]);
  // Changed, and gone back to: still what is stored.
  await userEvent.click(sizes().getByRole('button', { name: 'Large 2×2' }));
  await userEvent.click(sizes().getByRole('button', { name }));
  expect(await saved('Save Changes')).not.toHaveProperty('size');
});

it('reads a damaged size as one square, as everywhere, and saves it as that', async () => {
  await edit({ ...lurker, size: {} as CreatureTemplate['size'] });
  expect(lit(sizes())).toEqual(['Small/Med 1×1']);
  expect(await saved('Save Changes')).toMatchObject({ size: { width: 1, height: 1 } });
});

it('offers both on a creature of an installed game system', async () => {
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  campaign.gameSystem = EXAMPLE_ID;
  await create('Harbour Eel');
  expect(screen.getByRole('spinbutton', { name: 'Grit' })).toBeInTheDocument();
  await userEvent.click(sizes().getByRole('button', { name: 'Large 2×2' }));
  await userEvent.click(modes().getByRole('button', { name: 'Top-Down' }));
  expect(await saved('Create Creature')).toMatchObject({ gameSystem: EXAMPLE_ID, size: { width: 2, height: 2 }, displayMode: 'top-down' });
});

it('offers both on a creature whose stat block cannot be edited here', async () => {
  const stored = { ...lurker, gameSystem: null, statBlock: { ...statBlock, gameSystem: 'tide-and-timber' } };
  await edit(stored);
  expect(screen.getByText(NOT_HELD_NOTICE)).toBeInTheDocument();
  await userEvent.click(sizes().getByRole('button', { name: 'Large 2×2' }));
  expect(await saved('Save Changes')).toMatchObject({ size: { width: 2, height: 2 }, statBlock: stored.statBlock });
});
