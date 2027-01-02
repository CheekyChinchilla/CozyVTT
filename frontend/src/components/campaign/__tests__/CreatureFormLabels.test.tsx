/**
 * The Creature Library's form names its boxes by the labels over them.
 *
 * The labels were only text, so a screen reader read a box with no name, or
 * the example in it, and a click on a label did nothing.
 */

import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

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
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

import CreatureLibrary from '../CreatureLibrary';
import { labelsWithNoBox } from '@/test/labels';

beforeEach(() => {
  campaign.gameSystem = 'FIFTH_EDITION';
  api.listCreatures.mockResolvedValue({ creatures: [], total: 0 });
  api.getSeedStatus.mockResolvedValue({ srdCount: 0 });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: [], creatures: [] });
});
afterEach(cleanup);

async function openForm() {
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByRole('button', { name: /Create Custom/ }));
}

it('names its boxes by their labels', async () => {
  await openForm();
  for (const name of ['Name *', 'Creature Type', 'Alignment', 'Speed']) {
    expect(screen.getByRole('textbox', { name })).toBeInTheDocument();
  }
  for (const name of ['AC', 'HP Max']) expect(screen.getByRole('spinbutton', { name })).toBeInTheDocument();
  expect(within(screen.getByRole('group', { name: 'Ability Scores' })).getAllByRole('spinbutton')).toHaveLength(6);
  expect(screen.getByRole('group', { name: 'Saving Throws & Skills' })).toBeInTheDocument();
});

it('names the boxes of its advanced stats, and each list its entries are in', async () => {
  await openForm();
  await userEvent.click(screen.getByRole('button', { name: 'Advanced Stats' }));
  for (const name of ['Damage Vulnerabilities', 'Damage Resistances', 'Damage Immunities', 'Condition Immunities', 'Senses', 'Languages']) {
    expect(screen.getByRole('textbox', { name })).toBeInTheDocument();
  }
  for (const name of ['Traits', 'Actions', 'Bonus Actions', 'Reactions', 'Legendary Actions']) {
    const list = within(screen.getByRole('group', { name }));
    await userEvent.click(list.getByRole('button', { name: /^Add entry: / }));
    // A box for the entry's name and one for its description.
    expect(list.getAllByRole('textbox')).toHaveLength(2);
  }
});

it("names each of a Fantasy d20 creature's modifiers", async () => {
  campaign.gameSystem = 'FANTASY_D20';
  await openForm();
  const modifiers = within(screen.getByRole('group', { name: 'Attribute Modifiers' }));
  for (const name of ['Str', 'Dex', 'Con', 'Int', 'Wis', 'Cha']) {
    expect(modifiers.getByRole('spinbutton', { name })).toBeInTheDocument();
  }
});

it.each([
  ['FIFTH_EDITION', 'STR', 'CHA'],
  ['HORROR_D100', 'STR', 'CHA'],
  ['FANTASY_D20', 'Str', 'Cha'],
])('goes to the box of a label that is clicked in %s', async (gameSystem, first, last) => {
  campaign.gameSystem = gameSystem;
  await openForm();
  for (const name of [first, last]) {
    await userEvent.click(screen.getByText(name));
    expect(screen.getByRole('spinbutton', { name })).toHaveFocus();
  }
  await userEvent.click(screen.getByRole('button', { name: 'Advanced Stats' }));
  expect(labelsWithNoBox()).toEqual([]);
});

it('names the lists that filter the creatures', async () => {
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Filters' }));
  expect(screen.getByRole('combobox', { name: 'Source filter' })).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'CR filter' })).toBeInTheDocument();
});

// A fixed 80 pixels, less its padding and arrow, read "All C". A select whose
// width is its own is as wide as its longest option. Neither gives way, so on
// a phone too narrow for both the second goes under the first.
it('makes the source and CR filters as wide as their longest options, on two rows where they do not fit one', async () => {
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Filters' }));
  const classes = (name: string) => screen.getByRole('combobox', { name }).className.split(' ');
  expect(classes('CR filter')).toEqual(expect.arrayContaining(['w-auto', 'shrink-0']));
  expect(classes('CR filter').filter((c) => /^(max-)?w-\d/.test(c))).toEqual([]);
  expect(classes('Source filter')).toEqual(expect.arrayContaining(['w-auto', 'shrink-0', 'grow']));
  expect(screen.getByRole('combobox', { name: 'CR filter' }).parentElement!.className.split(' ')).toContain('flex-wrap');
});
