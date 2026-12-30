/**
 * A typed amount of damage or healing in a creature's quick editor: the
 * number box with Damage and Heal saves what the ±1, 5 and 10 buttons would
 * (temporary hit points take damage first, current stays from 0 to the
 * maximum).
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
  type: TokenType.NPC, disposition: null, hp: { current: 20, max: 30, temp: 8 }, showHpBar: false, notes: '', initiative: null, obscured: false,
};

const sent = () => updateToken.mock.calls.map((call) => (call[3] as { hp?: unknown }).hp);

beforeEach(() => {
  updateToken.mockReset().mockImplementation((_c: string, _m: string, _id: string, changes: Partial<Token>) => Promise.resolve({ token: { ...goblin, ...changes } }));
  useGameStore.getState().clearGameState();
  useGameStore.getState().setTokens([goblin]);
  render(<NpcQuickEditor token={goblin} campaignId="campaign-1" mapId="map-1" onClose={() => {}} onTokenUpdate={(t) => useGameStore.getState().replaceToken(t)} />);
});

const amount = () => screen.getByRole('textbox', { name: 'Hit points to change, Goblin' });

it('saves typed damage as the buttons do, temporary hit points first', async () => {
  fireEvent.change(amount(), { target: { value: '12' } });
  fireEvent.click(screen.getByRole('button', { name: 'Damage Goblin' }));
  await waitFor(() => expect(sent()).toEqual([{ current: 16, max: 30, temp: 0 }]));
});

it('saves typed healing, up to the maximum', async () => {
  fireEvent.change(amount(), { target: { value: '50' } });
  fireEvent.click(screen.getByRole('button', { name: 'Heal Goblin' }));
  await waitFor(() => expect(sent()).toEqual([{ current: 30, max: 30, temp: 8 }]));
});
