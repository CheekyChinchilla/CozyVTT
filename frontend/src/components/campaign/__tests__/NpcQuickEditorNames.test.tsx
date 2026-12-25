/**
 * What Edit Token calls its rows of buttons and its boxes. Each stands under
 * a heading that was only text to a screen reader: the buttons were read
 * with no word of what they change, and two boxes by the example in them.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

function open(changes: Partial<Token> = {}) {
  const token = { ...goblin, hp: { current: 5, max: 7, temp: 0 }, ...changes };
  useGameStore.getState().setTokens([token]);
  render(<NpcQuickEditor token={token} campaignId="campaign-1" mapId="map-1" onClose={() => {}} onTokenUpdate={(t) => useGameStore.getState().replaceToken(t)} />);
}
const buttonsOf = (group: string) => within(screen.getByRole('group', { name: group })).getAllByRole('button').map((button) => button.textContent?.trim());

it('names each row of buttons by its heading', () => {
  open();
  expect(buttonsOf('Disposition')).toEqual(['Friendly', 'Neutral', 'Hostile']);
  expect(buttonsOf('Hit Points')).toEqual(['-10', '-5', '-1', '+1', '+5', '+10']);
  expect(buttonsOf('Size (grid cells)')).toHaveLength(3);
  expect(buttonsOf('Quick Actions')).toEqual(['Hide from Players', 'Obscure Identity', 'Remove']);
});

it('names the conditions the token has, each of which a press takes off', () => {
  open({ conditions: ['Prone', 'Soaked'] });
  expect(buttonsOf('Conditions on this token')).toEqual(['Prone', 'Soaked']);
});

it('has a name for every box', () => {
  open();
  expect(screen.getByRole('spinbutton', { name: 'Initiative (optional)' })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'GM Notes (not shown to players)' })).toBeInTheDocument();
});

it('names the box a creature is first given hit points in', async () => {
  open({ hp: null });
  await userEvent.click(screen.getByRole('button', { name: 'Enable HP tracking' }));
  // Its example alone would name it too, but goes once something is typed.
  expect(screen.getByLabelText('Max HP')).toBeInTheDocument();
});
