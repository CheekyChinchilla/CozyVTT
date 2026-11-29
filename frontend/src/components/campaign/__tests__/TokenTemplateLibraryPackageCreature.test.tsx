/**
 * A token template of a creature of an installed game system package, in a
 * campaign on that package: placed with its values on the token, and its
 * stat block edited in the package's own editor and saved with them.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { waitForDialogFocus } from '@/test/dialogFocus';
import { TokenType, TokenDisposition, type NpcStatBlock, type TokenTemplate } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const campaign = vi.hoisted(() => ({ id: 'campaign-1', gameSystem: 'brine-and-bellows' as string | null }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign, currentMap: null, viewedMap: { id: 'map-1', width: 20, height: 20 } }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

const api = vi.hoisted(() => ({
  listTokenTemplates: vi.fn(),
  listCampaigns: vi.fn(),
  addToken: vi.fn(),
  updateTokenTemplate: vi.fn(),
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

import TokenTemplateLibrary from '../TokenTemplateLibrary';

const eelBlock: NpcStatBlock = {
  gameSystem: EXAMPLE_ID, ac: 0, speed: '', hpMax: 11,
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  values: { grit: 60, knack: 40, nerve: 50 },
};

const eel: TokenTemplate = {
  id: 'template-1', name: 'Harbour Eel', imageUrl: null, type: TokenType.NPC, disposition: TokenDisposition.HOSTILE,
  displayMode: 'pog', size: { width: 1, height: 1 }, notes: null, hp: { current: 11, max: 11, temp: 0 },
  showHpBar: true, statBlock: eelBlock, sightRadius: null, campaignId: 'campaign-1', createdById: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  api.listCampaigns.mockResolvedValue({ campaigns: [] });
  api.listTokenTemplates.mockResolvedValue({ templates: [eel], total: 1, limit: 100, offset: 0 });
  api.addToken.mockImplementation(async (_c: string, _m: string, data: object) => ({ message: 'ok', token: { id: 'token-1', ...data } }));
  api.updateTokenTemplate.mockImplementation(async (_c: string, id: string, data: object) => ({ ...eel, id, ...data }));
});
afterEach(() => clearInstalledSystems());

async function expand() {
  render(<TokenTemplateLibrary isOpen onClose={() => {}} />);
  await waitForDialogFocus();
  await userEvent.click(await screen.findByText('Harbour Eel'));
}

describe('a package creature\'s token template', () => {
  it('is placed with its stat block\'s label and values on the token', async () => {
    await expand();
    await userEvent.click(screen.getByRole('button', { name: 'Place on Map' }));
    await waitFor(() => expect(api.addToken).toHaveBeenCalled());
    const sent = api.addToken.mock.calls[0][2] as { statBlock: NpcStatBlock };
    expect(sent.statBlock).toEqual(eelBlock);
  });

  it('is edited in the package\'s own editor and saved with the values changed', async () => {
    await expand();
    await userEvent.click(screen.getByTitle('Edit template'));
    await userEvent.click(screen.getByRole('button', { name: /Stat Block/ }));
    expect(screen.getByRole('region', { name: 'Makings' })).toBeTruthy();
    expect(screen.queryByRole('spinbutton', { name: 'STR' })).toBeNull();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '70' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(api.updateTokenTemplate).toHaveBeenCalled());
    const sent = api.updateTokenTemplate.mock.calls[0][2] as { statBlock: NpcStatBlock };
    expect(sent.statBlock).toMatchObject({ gameSystem: EXAMPLE_ID, values: { grit: 70, knack: 40, nerve: 50 } });
  });
});
