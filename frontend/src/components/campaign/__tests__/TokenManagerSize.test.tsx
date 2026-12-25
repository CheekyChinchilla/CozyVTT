/**
 * The Token Manager places a token at the size and in the display mode
 * chosen, from the controls it shares: the size with Edit Token and the
 * creature form, the display mode with the creature form.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useGameStore } from '@/stores/gameStore';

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
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'campaign-1', memberships: [], maps: [{ id: 'map-1', name: 'Cave' }] },
    currentMap: { id: 'map-1', width: 20, height: 20 },
    viewedMap: { id: 'map-1', width: 20, height: 20 },
  }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/components/assets/AssetGrid', () => ({ default: () => null }));

const api = vi.hoisted(() => ({ addToken: vi.fn(), listAssets: vi.fn() }));
vi.mock('@/services/api', () => ({ api, default: api }));

import TokenManager from '../TokenManager';

beforeEach(() => {
  vi.clearAllMocks();
  useGameStore.getState().clearGameState();
  api.listAssets.mockResolvedValue({ assets: [], pagination: {} });
  api.addToken.mockResolvedValue({ token: { id: 'new', name: 'Bog Ogre', size: { width: 3, height: 3 }, position: { x: 0, y: 0 } } });
});

it('places a token at the size chosen, and is back at Small/Med for the next', async () => {
  render(<TokenManager isOpen onClose={() => {}} />);
  const sizes = within(screen.getByRole('group', { name: 'Size (grid cells)' }));
  const lit = () => sizes.getAllByRole('button', { pressed: true }).map((b) => b.textContent);
  expect(lit()).toEqual(['Small/Med 1×1']);

  await userEvent.click(sizes.getByRole('button', { name: 'Huge 3×3' }));
  expect(lit()).toEqual(['Huge 3×3']);
  await userEvent.type(screen.getByPlaceholderText(/Party Wizard/), 'Bog Ogre');
  await userEvent.click(screen.getByRole('button', { name: 'Place on Map' }));

  await waitFor(() => expect(api.addToken).toHaveBeenCalledWith('campaign-1', 'map-1', expect.objectContaining({ size: { width: 3, height: 3 } })));
  await waitFor(() => expect(lit()).toEqual(['Small/Med 1×1']));
});

it('places a token in the display mode chosen, and is back at Pog for the next', async () => {
  render(<TokenManager isOpen onClose={() => {}} />);
  const group = screen.getByRole('group', { name: 'Display Mode' });
  const lit = () => within(group).getAllByRole('button', { pressed: true }).map((b) => b.textContent);
  expect(lit()).toEqual(['Pog']);
  expect(group).toHaveAccessibleDescription('Classic round token with a colored disposition ring.');

  await userEvent.click(within(group).getByRole('button', { name: 'Top-Down' }));
  expect(lit()).toEqual(['Top-Down']);
  await userEvent.type(screen.getByPlaceholderText(/Party Wizard/), 'Bog Ogre');
  await userEvent.click(screen.getByRole('button', { name: 'Place on Map' }));

  await waitFor(() => expect(api.addToken).toHaveBeenCalledWith('campaign-1', 'map-1', expect.objectContaining({ displayMode: 'top-down' })));
  await waitFor(() => expect(lit()).toEqual(['Pog']));
});
