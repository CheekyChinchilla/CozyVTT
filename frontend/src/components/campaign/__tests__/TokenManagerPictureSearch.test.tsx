/**
 * The Token Manager's picture picker searches and pages the whole library.
 *
 * It fetched the newest 100 token pictures when it opened and offered no
 * search, so an older picture could not be chosen. It now uses the picker
 * grid's own fetch: a search box the server answers, and Load more.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { waitForDialogFocus } from '@/test/dialogFocus';
import userEvent from '@testing-library/user-event';
import { useGameStore } from '@/stores/gameStore';
import { searchThePictures } from '@/test/pictureSearch';
import { watchRowDraws } from '@/test/rowDraws';
import type { Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';

vi.mock('framer-motion', () => {
  const MotionDiv = (props: Record<string, unknown>) => {
    const { children, ...rest } = props as { children?: unknown } & Record<string, unknown>;
    const plain = Object.fromEntries(Object.entries(rest).filter(([k]) => !/^(initial|animate|exit|transition|layout|whileHover|whileTap)$/.test(k)));
    return <div {...(plain as Record<string, unknown>)}>{children as never}</div>;
  };
  return {
    useReducedMotionConfig: () => false,
    useIsPresent: () => true,
    motion: new Proxy({}, { get: () => MotionDiv }),
    AnimatePresence: ({ children }: { children?: unknown }) => <>{children as never}</>,
  };
});
// The same objects at each draw, as the context gives them.
const table = vi.hoisted(() => ({
  campaign: { id: 'campaign-1', memberships: [], maps: [{ id: 'map-1', name: 'Cave' }] },
  currentMap: { id: 'map-1', width: 20, height: 20 },
  viewedMap: { id: 'map-1', width: 20, height: 20 },
}));
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => table }));
// Each token's row asks once a draw who controls it.
const controllersAsked = vi.hoisted(() => vi.fn());
vi.mock('@/utils/tokenCopy', async (original) => {
  const copy = await original<typeof import('@/utils/tokenCopy')>();
  return { ...copy, tokenControllerStanding: (...args: Parameters<typeof copy.tokenControllerStanding>) => { controllersAsked(); return copy.tokenControllerStanding(...args); } };
});
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));

const api = vi.hoisted(() => ({
  addToken: vi.fn(), updateToken: vi.fn(), deleteToken: vi.fn(), uploadAsset: vi.fn(), listAssets: vi.fn(),
  getAssetUrl: (id: string, dir: string) => `/api/assets/${dir}/${id}`,
  getAssetThumbnailUrl: (id: string, dir: string) => `/api/assets/${dir}/${id}/thumbnail`,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

import TokenManager from '../TokenManager';

const picture = (id: string, name: string) => ({ id, name, type: 'TOKEN', scope: 'USER', tags: [] });

beforeEach(() => {
  vi.clearAllMocks();
});

it('asks the server for what is typed in the search box', async () => {
  api.listAssets.mockImplementation(async (params: { search?: string }) => ({
    assets: params.search === 'ogre' ? [picture('o1', 'Ogre')] : [picture('g1', 'Goblin')],
    pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
  }));
  render(<TokenManager isOpen onClose={() => {}} />);
  await waitForDialogFocus();
  expect(await screen.findByAltText('Goblin')).toBeInTheDocument();

  await userEvent.type(screen.getByRole('searchbox', { name: 'Search token pictures' }), 'ogre');

  expect(await screen.findByAltText('Ogre')).toBeInTheDocument();
  expect(api.listAssets).toHaveBeenCalledWith(expect.objectContaining({ type: 'TOKEN', search: 'ogre', usable: true }));
});

it('offers Load more for pictures past the first lot', async () => {
  api.listAssets.mockImplementation(async (params: { page?: number }) => (params.page === 2
    ? { assets: [picture('o1', 'Old ogre')], pagination: { page: 2, limit: 50, total: 51, totalPages: 2 } }
    : { assets: [picture('g1', 'Goblin')], pagination: { page: 1, limit: 50, total: 51, totalPages: 2 } }));
  render(<TokenManager isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
  expect(await screen.findByAltText('Old ogre')).toBeInTheDocument();
});

it('searches, brings more of what it found, drops a late answer and shows everything again once emptied', async () => {
  await searchThePictures(api.listAssets, () => render(<TokenManager isOpen onClose={() => {}} />));
});

it('says when the pictures could not be loaded', async () => {
  api.listAssets.mockRejectedValue(new Error('network'));
  render(<TokenManager isOpen onClose={() => {}} />);
  expect(await screen.findByText('The pictures could not be loaded.')).toBeInTheDocument();
});

// A map can hold a thousand tokens and the grid hundreds of pictures, and all of both were drawn again at each letter.
it('draws no token and no picture again for a letter in the name box', async () => {
  const pictures = Array.from({ length: 50 }, (_, i) => picture(`p${i}`, `Picture ${i}`));
  const drawn = watchRowDraws(pictures, 'name');
  api.listAssets.mockResolvedValue({ assets: pictures, pagination: { page: 1, limit: 50, total: 50, totalPages: 1 } });
  const tokens = Array.from({ length: 30 }, (_, i): Token => ({
    id: `t${i}`, name: `Token ${i}`, characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
    layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
    type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, obscured: false,
  }));
  useGameStore.getState().setTokens(tokens, 'map-1');
  render(<TokenManager isOpen onClose={() => {}} onEditToken={() => {}} />);
  await screen.findByAltText('Picture 49');
  await waitFor(() => expect(controllersAsked).toHaveBeenCalled());
  drawn();
  controllersAsked.mockClear();

  fireEvent.change(screen.getByRole('textbox', { name: 'Token Name' }), { target: { value: 'O' } });
  expect(controllersAsked).toHaveBeenCalledTimes(0);
  expect(drawn()).toBe(0);

  fireEvent.click(screen.getByRole('button', { name: 'Picture 7' }));
  expect(screen.getByRole('button', { name: 'Picture 7' })).toHaveAttribute('aria-pressed', 'true');
  expect(drawn()).toBe(1);
});
