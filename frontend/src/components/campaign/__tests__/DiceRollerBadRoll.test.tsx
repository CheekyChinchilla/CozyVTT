/**
 * One roll that cannot be drawn leaves the rest of the dice log.
 *
 * A roll that threw while it was drawn reached the page's own error
 * boundary, and the whole campaign page gave way to "Something went wrong"
 * for everyone who opened it. Each roll in the log has a boundary of its
 * own now: a roll that cannot be drawn is a short line, and the others are
 * drawn as usual.
 */

import { it, expect, vi, beforeAll } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { DiceRolledEvent } from '@/types';

vi.mock('framer-motion', () => ({
  useReducedMotionConfig: () => false,
  motion: new Proxy({}, { get: () => (props: Record<string, unknown>) => {
    const { children, ...rest } = props as { children?: unknown } & Record<string, unknown>;
    const plain = Object.fromEntries(Object.entries(rest).filter(([k]) => !/^(initial|animate|exit|transition|layout|whileHover|whileTap)$/.test(k)));
    return <div {...(plain as Record<string, unknown>)}>{children as never}</div>;
  } }),
  AnimatePresence: ({ children }: { children?: unknown }) => <>{children as never}</>,
}));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ userRole: 'GM', campaign: { id: 'campaign-1', status: 'ACTIVE', memberships: [], characters: [] } }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me', displayName: 'Me' } }) }));
vi.mock('@/contexts/WebSocketContext', () => ({
  useWebSocket: () => ({
    socket: { onDiceRolled: vi.fn(), onDiceRolledSecret: vi.fn(), onDiceHistoryCleared: vi.fn(), off: vi.fn(), isConnected: () => true },
    status: 'connected', reconnectCount: 0, joinedEpoch: 1,
  }),
}));
const history = vi.hoisted(() => ({ rolls: [] as DiceRolledEvent[] }));
vi.mock('@/services/dice.service', () => ({ getDiceRolls: vi.fn(() => Promise.resolve(history.rolls)) }));
vi.mock('@/services/api', () => {
  const client = { listDiceMacros: vi.fn().mockResolvedValue({ macros: [] }) };
  return { api: client, default: client };
});
vi.mock('../DiceMacroManager', () => ({ default: () => null }));
// Whatever a roll may hold, the drawing of one throwing stands for it here.
vi.mock('../DiceResult', async (importOriginal) => {
  const { default: Real } = await importOriginal<typeof import('../DiceResult')>();
  return {
    default: (props: ComponentProps<typeof Real>) => {
      if (props.roll.id === 'broken') throw new Error('cannot draw this roll');
      return <Real {...props} />;
    },
  };
});

import DiceRoller from '../DiceRoller';

const roll = (id: string, characterName: string, result: number): DiceRolledEvent => ({
  id, userId: 'p1', userName: 'Odile Marsh', characterName, expression: '1d8', result, purpose: null,
  timestamp: '2026-12-01T12:00:00Z', secret: false,
  breakdown: { expression: '1d8', formula: String(result), total: result, rolls: [{ type: 'dice', notation: '1d8', count: 1, sides: 8, results: [result], kept: [result], total: result }] },
});

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { value: () => undefined, configurable: true });
});

it('draws the other rolls, and a short line in place of the one that cannot be drawn', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    history.rolls = [roll('after', 'Wren Ashby', 6), roll('broken', 'Corvin Hale', 4), roll('before', 'Pell Varga', 3)];
    render(<DiceRoller />);
    const log = screen.getByRole('log', { name: 'Dice rolls' });
    expect(await within(log).findByText('Wren Ashby')).toBeTruthy();
    expect(within(log).getByText('Pell Varga')).toBeTruthy();
    expect(within(log).queryByText('Corvin Hale')).toBeNull();
    expect(within(log).getByText('This roll could not be shown.')).toBeTruthy();
    expect(screen.queryByText('Something went wrong')).toBeNull();
  } finally {
    quiet.mockRestore();
  }
});
