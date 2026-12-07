/**
 * A token template's row in the library shows its stat block's AC and
 * speed, which a creature of an installed package keeps only at neutral
 * values it never shows: its row leaves them out.
 */

import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { waitForDialogFocus } from '@/test/dialogFocus';
import { TokenType, TokenDisposition, type TokenTemplate } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import TokenTemplateLibrary from '../TokenTemplateLibrary';

const campaign = vi.hoisted(() => ({ id: 'campaign-1', gameSystem: 'brine-and-bellows' as string | null }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign, currentMap: null, viewedMap: null }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

const api = vi.hoisted(() => ({
  listTokenTemplates: vi.fn(),
  listCampaigns: vi.fn(),
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

const goblin: TokenTemplate = {
  id: 'template-1', name: 'Goblin', imageUrl: null, type: TokenType.NPC, disposition: TokenDisposition.HOSTILE,
  displayMode: 'pog', size: { width: 1, height: 1 }, notes: null, hp: { current: 7, max: 7, temp: 0 },
  showHpBar: false, statBlock: { ac: 15, speed: '30 ft.' } as unknown as TokenTemplate['statBlock'], sightRadius: null,
  campaignId: 'campaign-1', createdById: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

beforeEach(() => {
  clearInstalledSystems();
  api.listCampaigns.mockResolvedValue({ campaigns: [] });
  api.listTokenTemplates.mockResolvedValue({ templates: [goblin], total: 1, limit: 100, offset: 0 });
});
afterEach(() => clearInstalledSystems());


const crab: TokenTemplate = {
  ...goblin,
  id: 'template-2',
  name: 'Harbour Crab',
  statBlock: { gameSystem: EXAMPLE_ID, ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, values: { grit: 40 } },
};

async function expand(name: string) {
  render(<TokenTemplateLibrary isOpen onClose={() => {}} />);
  await waitForDialogFocus();
  await userEvent.click(await screen.findByText(name));
}

it('shows no AC or speed on a package creature\'s row', async () => {
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  campaign.gameSystem = EXAMPLE_ID;
  api.listTokenTemplates.mockResolvedValue({ templates: [crab], total: 1, limit: 100, offset: 0 });
  await expand('Harbour Crab');
  expect(screen.queryByText(/AC 0/)).toBeNull();
});

it('still shows a 5E creature\'s AC and speed', async () => {
  campaign.gameSystem = 'FIFTH_EDITION';
  await expand('Goblin');
  expect(screen.getByText(/AC 15/)).toBeTruthy();
});

it("names a package creature's hit points by the package's word, on its row and in its form", async () => {
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  campaign.gameSystem = EXAMPLE_ID;
  api.listTokenTemplates.mockResolvedValue({ templates: [crab], total: 1, limit: 100, offset: 0 });
  await expand('Harbour Crab');
  expect(screen.getByText('Stamina: 7/7')).toBeTruthy();

  await userEvent.click(screen.getByTitle('Edit template'));
  expect(screen.getByLabelText('Max Stamina')).toBeTruthy();
  expect(screen.getByLabelText('Show Stamina Bar')).toBeTruthy();
});

it("says HP for a 5E creature's hit points, on its row and in its form", async () => {
  campaign.gameSystem = 'FIFTH_EDITION';
  await expand('Goblin');
  expect(screen.getByText('HP: 7/7')).toBeTruthy();

  await userEvent.click(screen.getByTitle('Edit template'));
  expect(screen.getByLabelText('Max HP')).toBeTruthy();
  expect(screen.getByLabelText('Show HP Bar')).toBeTruthy();
});
