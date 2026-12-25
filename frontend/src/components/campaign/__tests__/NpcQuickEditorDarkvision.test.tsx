/**
 * The darkvision a creature's quick editor shows: the number the server reads
 * from what is stored, which nothing checks as it is read.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { useGameStore } from '@/stores/gameStore';

const updateToken = vi.fn();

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
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: { emitMapChange: vi.fn(), on: vi.fn(), off: vi.fn() } }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign: { id: 'campaign-1', memberships: [] }, currentMap: { id: 'map-1', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5 }, viewedMap: { id: 'map-1', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5 } }),
}));
vi.mock('@/services/api', () => {
  const client = { updateToken: (...args: unknown[]) => updateToken(...args), listAssets: vi.fn().mockResolvedValue({ assets: [], pagination: {} }) };
  return { api: client, default: client };
});
vi.mock('@/components/assets/AssetGrid', () => ({ default: () => null }));

import NpcQuickEditor from '../NpcQuickEditor';

const goblin: Token = {
  id: 'goblin', name: 'Goblin', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, obscured: false,
};

beforeEach(() => {
  updateToken.mockReset().mockImplementation((_c: string, _m: string, _id: string, changes: Partial<Token>) => Promise.resolve({ token: { ...goblin, ...changes } }));
  useGameStore.getState().clearGameState();
});

const open = (sightRadius: Token['sightRadius']) => {
  const token = { ...goblin, sightRadius };
  useGameStore.getState().setTokens([token]);
  render(<NpcQuickEditor token={token} campaignId="campaign-1" mapId="map-1" onClose={() => {}} onTokenUpdate={(t) => useGameStore.getState().replaceToken(t)} />);
  return screen.getByRole('spinbutton', { name: 'Darkvision in grid squares' });
};

it.each([['12', 12], ['"12"', 12], ['"far"', 0], ['-3', 0], ['{}', 0], ['null', 0]])('shows a radius stored as %s as %d, and saves nothing for being looked at', (held, shown) => {
  const box = open(JSON.parse(held));
  expect(box).toHaveValue(shown);
  fireEvent.blur(box);
  expect(updateToken).not.toHaveBeenCalled();
});

it('saves a radius typed over one that gives no number', async () => {
  const box = open(JSON.parse('"far"'));
  fireEvent.change(box, { target: { value: '6' } });
  fireEvent.blur(box);
  await waitFor(() => expect(updateToken.mock.calls.map((call) => call[3])).toEqual([{ sightRadius: 6 }]));
});
