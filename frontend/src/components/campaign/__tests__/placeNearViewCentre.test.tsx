/**
 * Placing from a library, with no drop position, asks the server for a free
 * square near the middle of the map's view: the position sent is that
 * square, and `autoPlace` tells the server to find the nearest free one and
 * to number a name the map already has.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreatureTemplate, Token, TokenTemplate } from '@/types';
import { TokenType, TokenDisposition } from '@/types';
import CreatureLibrary from '../CreatureLibrary';
import TokenTemplateLibrary from '../TokenTemplateLibrary';
import { useGameStore } from '@/stores/gameStore';
import { publishViewCentre, forgetViewCentre } from '../map/viewCentre';

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'campaign-1', gameSystem: null },
    currentMap: { id: 'map-a', width: 20, height: 20 },
    viewedMap: { id: 'map-a', width: 20, height: 20 },
    isPreparing: false,
  }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

const api = vi.hoisted(() => ({
  listCreatures: vi.fn(),
  getSeedStatus: vi.fn(),
  listCreatureFavorites: vi.fn(),
  listTokenTemplates: vi.fn(),
  listCampaigns: vi.fn(),
  addToken: vi.fn(),
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

const statBlock = { ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };
const goblin = {
  id: 'c1', name: 'Goblin', source: 'custom', challengeRating: '1', imageUrl: null, statBlock,
  size: { width: 1, height: 1 }, disposition: 'hostile', displayMode: 'pog', campaignId: 'campaign-1',
} as unknown as CreatureTemplate;
const torch: TokenTemplate = {
  id: 'template-1', name: 'Torch Prop', imageUrl: null, type: TokenType.OBJECT, disposition: TokenDisposition.NEUTRAL,
  displayMode: 'pog', size: { width: 1, height: 1 }, notes: null, hp: null, showHpBar: false, statBlock: null,
  sightRadius: null, campaignId: 'campaign-1', createdById: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
const placed = { token: { id: 'placed', name: 'Goblin 2', position: { x: 4, y: 5 }, size: { width: 1, height: 1 } } as unknown as Token };

const sent = () => api.addToken.mock.calls[0][2] as { position: { x: number; y: number }; autoPlace?: boolean; name: string };

beforeEach(() => {
  vi.clearAllMocks();
  forgetViewCentre('map-a');
  api.addToken.mockResolvedValue(placed);
  api.listCreatures.mockResolvedValue({ creatures: [goblin], total: 1 });
  api.getSeedStatus.mockResolvedValue({ srdCount: 0 });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: [], creatures: [] });
  api.listTokenTemplates.mockResolvedValue({ templates: [torch], total: 1, limit: 100, offset: 0 });
  api.listCampaigns.mockResolvedValue({ campaigns: [] });
  act(() => { useGameStore.getState().setTokens([], 'map-a'); });
});

describe('a creature from the library', () => {
  async function place() {
    render(<CreatureLibrary isOpen onClose={() => {}} />);
    await userEvent.click(await screen.findByText('Goblin'));
    await userEvent.click(screen.getByText('Place on Map'));
    await waitFor(() => expect(api.addToken).toHaveBeenCalled());
  }

  it('starts from the middle of the view, under its own name, and asks for a free square', async () => {
    publishViewCentre('map-a', { x: 4, y: 5 });
    await place();
    expect(sent()).toMatchObject({ position: { x: 4, y: 5 }, autoPlace: true, name: 'Goblin' });
  });

  it('starts from the middle of the map where no view is known', async () => {
    await place();
    expect(sent()).toMatchObject({ position: { x: 10, y: 10 }, autoPlace: true });
  });

  it('is drawn where the server put it, under the name the server gave it', async () => {
    await place();
    await waitFor(() => expect(useGameStore.getState().tokens.placed?.name).toBe('Goblin 2'));
    expect(useGameStore.getState().tokens.placed?.position).toEqual({ x: 4, y: 5 });
  });
});

describe('a token template', () => {
  it('starts from the middle of the view and asks for a free square', async () => {
    publishViewCentre('map-a', { x: 7, y: 2 });
    render(<TokenTemplateLibrary isOpen onClose={() => {}} />);
    await userEvent.click(await screen.findByText('Torch Prop'));
    await userEvent.click(screen.getByText('Place on Map'));
    await waitFor(() => expect(api.addToken).toHaveBeenCalled());
    expect(sent()).toMatchObject({ position: { x: 7, y: 2 }, autoPlace: true });
  });
});
