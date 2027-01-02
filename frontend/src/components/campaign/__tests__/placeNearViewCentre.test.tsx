/**
 * Placing from a library, with no drop position, asks the server for a free
 * square near the middle of the map's view: the position sent is that
 * square, and `autoPlace` tells the server to find the nearest free one and
 * to number a name the map already has. On a map of hexes the position sent is
 * the nearest hex with room for what is placed, clear of its layer's tokens.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreatureTemplate, Token, TokenTemplate } from '@/types';
import { TokenLayer, TokenType, TokenDisposition } from '@/types';
import CreatureLibrary from '../CreatureLibrary';
import TokenManager from '../TokenManager';
import TokenTemplateLibrary from '../TokenTemplateLibrary';
import { droppedPosition, footprintsOverlap, mapCells } from '../map/coords';
import { useGameStore } from '@/stores/gameStore';
import { publishViewCentre, forgetViewCentre } from '../map/viewCentre';

const shown = vi.hoisted(() => ({ map: { id: 'map-a', width: 20, height: 20, gridType: 'square' } }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'campaign-1', gameSystem: null },
    currentMap: shown.map,
    viewedMap: shown.map,
    isPreparing: false,
  }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));
vi.mock('@/components/assets/AssetGrid', () => ({ default: () => null }));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

const api = vi.hoisted(() => ({
  listCreatures: vi.fn(),
  getSeedStatus: vi.fn(),
  listCreatureFavorites: vi.fn(),
  listTokenTemplates: vi.fn(),
  listCampaigns: vi.fn(),
  listAssets: vi.fn(),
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
  shown.map = { ...shown.map, gridType: 'square' };
  forgetViewCentre('map-a');
  api.listAssets.mockResolvedValue({ assets: [], pagination: {} });
  api.addToken.mockResolvedValue(placed);
  api.listCreatures.mockResolvedValue({ creatures: [goblin], total: 1 });
  api.getSeedStatus.mockResolvedValue({ srdCount: 0 });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: [], creatures: [] });
  api.listTokenTemplates.mockResolvedValue({ templates: [torch], total: 1, limit: 100, offset: 0 });
  api.listCampaigns.mockResolvedValue({ campaigns: [] });
  act(() => { useGameStore.getState().setTokens([], 'map-a'); });
});

async function placeCreature() {
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText('Goblin'));
  await userEvent.click(screen.getByText('Place on Map'));
  await waitFor(() => expect(api.addToken).toHaveBeenCalled());
}
async function placeTemplate() {
  render(<TokenTemplateLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText('Torch Prop'));
  await userEvent.click(screen.getByText('Place on Map'));
  await waitFor(() => expect(api.addToken).toHaveBeenCalled());
}

describe('a creature from the library', () => {
  const place = placeCreature;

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
    await placeTemplate();
    expect(sent()).toMatchObject({ position: { x: 7, y: 2 }, autoPlace: true });
  });
});

describe('on a map of hexes', () => {
  const cells = mapCells({ width: 20, height: 20, gridType: 'hex-rows' });
  const seen = { x: 6.3, y: 9.2 };
  const sized = (side: number) => ({ width: side, height: side });
  const under = droppedPosition(cells, seen, sized(1));
  const there = (layer: TokenLayer) => ({ id: 'heron', name: 'Heron', position: under, size: sized(1), layer }) as Token;
  /** The place sent for a token of `side`: on a hex, or a corner, clear of the token there. */
  const expectClear = (side: number) => {
    const { position, autoPlace } = sent();
    expect(autoPlace).toBe(true);
    expect(position).toEqual(droppedPosition(cells, { x: position.x + side / 2, y: position.y + side / 2 }, sized(side)));
    expect(footprintsOverlap(cells, { position, size: sized(side) }, { position: under, size: sized(1) })).toBe(false);
  };

  beforeEach(() => {
    shown.map = { ...shown.map, gridType: 'hex-rows' };
    publishViewCentre('map-a', seen);
    act(() => { useGameStore.getState().setTokens([there(TokenLayer.TOKEN)], 'map-a'); });
  });

  it('a creature two hexes wide is sent to the nearest corner clear of the token there', async () => {
    api.listCreatures.mockResolvedValue({ creatures: [{ ...goblin, size: sized(2) }], total: 1 });
    await placeCreature();
    expectClear(2);
  });

  it('a token template is sent to the nearest free hex', async () => {
    await placeTemplate();
    expectClear(1);
  });

  it.each([
    ['clear of the tokens of its own layer', TokenLayer.SPIRIT, false],
    ['under a token of the other layer', TokenLayer.TOKEN, true],
  ])('a token made in the Token Manager for the spirit layer goes %s', async (_where, layer, sameHex) => {
    act(() => { useGameStore.getState().setTokens([there(layer)], 'map-a'); });
    render(<TokenManager isOpen onClose={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'NPC / Creature' }));
    await userEvent.click(screen.getByRole('button', { name: 'Spirit Realm' }));
    await userEvent.type(screen.getByPlaceholderText(/Party Wizard/), 'Bog Wisp');
    await userEvent.click(screen.getByRole('button', { name: 'Place on Map' }));
    await waitFor(() => expect(api.addToken).toHaveBeenCalled());
    if (sameHex) expect(sent()).toMatchObject({ position: under, autoPlace: true });
    else expectClear(1);
  });
});
