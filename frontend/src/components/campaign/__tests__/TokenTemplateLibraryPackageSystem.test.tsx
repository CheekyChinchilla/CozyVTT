/**
 * A token template's stat block editor is handed the campaign's own system,
 * an installed package's id among them. The editor plays a package as no
 * system until the creatures learn its rules, and never writes its id into
 * the stat block (creatureEditorSystems.test.tsx).
 */

import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { waitForDialogFocus } from '@/test/dialogFocus';
import { TokenType, TokenDisposition, type TokenTemplate } from '@/types';
import { clearInstalledSystems, holdListedSystems } from '@/game-systems/installedSystems';
import { exampleRow } from '@/test/examplePackage';
import TokenTemplateLibrary from '../TokenTemplateLibrary';

const campaign = vi.hoisted(() => ({ id: 'campaign-1', gameSystem: 'brine-and-bellows' as string | null }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign, currentMap: null, viewedMap: null }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));
// What the template's stat block editor is handed, and nothing else of it.
vi.mock('../npc-stat-blocks/StatBlockEditor', () => ({
  default: ({ gameSystem }: { gameSystem?: string | null }) => <p>{`stat block for ${String(gameSystem)}`}</p>,
}));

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

async function openStatBlock() {
  render(<TokenTemplateLibrary isOpen onClose={() => {}} />);
  await waitForDialogFocus();
  await userEvent.click(await screen.findByText('Goblin'));
  await userEvent.click(screen.getByTitle('Edit template'));
  await userEvent.click(screen.getByRole('button', { name: /Stat Block/ }));
}

it('hands the stat block editor the package in a campaign on an installed package the page holds', async () => {
  holdListedSystems([exampleRow()]);
  campaign.gameSystem = 'brine-and-bellows';
  await openStatBlock();
  expect(screen.getByText('stat block for brine-and-bellows')).toBeInTheDocument();
});

it('hands it no system in a campaign with none', async () => {
  campaign.gameSystem = null;
  await openStatBlock();
  expect(screen.getByText('stat block for null')).toBeInTheDocument();
});

it('hands it the campaign\'s system where that is a built-in one', async () => {
  campaign.gameSystem = 'HORROR_D100';
  await openStatBlock();
  expect(screen.getByText('stat block for HORROR_D100')).toBeInTheDocument();
});
