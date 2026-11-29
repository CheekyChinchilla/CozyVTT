/**
 * A creature is edited as the game system its stat block names, and keeps
 * that name when it is saved. A stat block that names none is edited as the
 * campaign's, and named for it.
 * A 5E creature from the SRD import, edited in a Horror d100 campaign,
 * keeps its 5E rolls, view and score bounds.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreatureTemplate, NpcStatBlock } from '@/types';

const campaign = vi.hoisted(() => ({ id: 'campaign-1', gameSystem: 'HORROR_D100' as string | null }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign, currentMap: null, viewedMap: null }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));

const api = vi.hoisted(() => ({
  listCreatures: vi.fn(),
  getSeedStatus: vi.fn(),
  listCreatureFavorites: vi.fn(),
  listCampaigns: vi.fn(),
  updateCreature: vi.fn(),
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

import CreatureLibrary from '../CreatureLibrary';
import StatBlockEditor from '../npc-stat-blocks/StatBlockEditor';

const wolf: NpcStatBlock = {
  gameSystem: 'FIFTH_EDITION', ac: 13, hpMax: 11, speed: '40 ft.', challengeRating: '1/4',
  abilities: { str: 12, dex: 15, con: 12, int: 3, wis: 12, cha: 6 },
};

const creature = (statBlock: NpcStatBlock, gameSystem: string | null): CreatureTemplate => ({
  id: 'c1', name: 'Grey Wolf', source: 'custom', challengeRating: '1/4', creatureType: null, alignment: null, imageUrl: null,
  gameSystem, statBlock, size: { width: 1, height: 1 }, disposition: 'hostile', displayMode: 'pog', campaignId: 'campaign-1',
} as unknown as CreatureTemplate);

beforeEach(() => {
  vi.clearAllMocks();
  campaign.gameSystem = 'HORROR_D100';
  api.getSeedStatus.mockResolvedValue({ srdCount: 0 });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: [], creatures: [] });
  api.listCampaigns.mockResolvedValue({ campaigns: [] });
  api.updateCreature.mockImplementation((_c: string, id: string, payload: object) => Promise.resolve({ ...creature(wolf, null), id, ...payload }));
});

async function editAndSave(stored: CreatureTemplate, change?: () => void) {
  api.listCreatures.mockResolvedValue({ creatures: [stored], total: 1 });
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText(stored.name));
  await userEvent.click(screen.getByRole('button', { name: /Edit/ }));
  change?.();
  await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(api.updateCreature).toHaveBeenCalled());
  return api.updateCreature.mock.calls[0][2] as { gameSystem?: string | null; statBlock: NpcStatBlock };
}

describe('a 5E creature in a Horror d100 campaign', () => {
  it('opens in the token editor as 5E and stays 5E', () => {
    const onChange = vi.fn();
    render(<StatBlockEditor statBlock={wolf} onChange={onChange} gameSystem="HORROR_D100" />);
    expect(screen.getByLabelText('CR')).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: 'WIS' })).toBeTruthy();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'STR' }), { target: { value: '14' } });
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ gameSystem: 'FIFTH_EDITION', abilities: { str: 14 } });
  });

  it('opens in the Creature Library\'s form as 5E and is saved as 5E', async () => {
    const payload = await editAndSave(creature(wolf, 'FIFTH_EDITION'), () => {
      expect(screen.getByLabelText('CR')).toBeTruthy();
    });
    expect(payload.statBlock.gameSystem).toBe('FIFTH_EDITION');
    expect(payload.gameSystem).toBe('FIFTH_EDITION');
  });
});

describe('a stat block that names no game system', () => {
  it('is edited as the campaign\'s and named for it', async () => {
    const { gameSystem: _label, challengeRating: _cr, ...unnamed } = wolf;
    const payload = await editAndSave(creature(unnamed, null), () => {
      expect(screen.queryByLabelText('CR')).toBeNull();
      expect(screen.getByText('POW')).toBeTruthy();
    });
    expect(payload.statBlock.gameSystem).toBe('HORROR_D100');
    expect(payload.gameSystem).toBe('HORROR_D100');
  });
});
