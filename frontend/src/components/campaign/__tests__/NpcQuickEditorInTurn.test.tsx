/**
 * Edit Token sends one token's quick changes one after another.
 *
 * Every press sent a request of its own, at once. Two presses a moment apart
 * could reach the server the other way round, and the earlier choice was then
 * the one stored. A change made while another is on its way now waits for its
 * answer, and only the newest of each control waits.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import type { Token } from '@/types';
import { TokenDisposition, TokenLayer, TokenType } from '@/types';
import { useGameStore } from '@/stores/gameStore';

const showToast = vi.fn();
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
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/contexts/CampaignContext', () => {
  const map = { id: 'map-1', width: 30, height: 20, distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5 };
  return { useCampaign: () => ({ campaign: { id: 'campaign-1', memberships: [], gameSystem: null }, currentMap: map, viewedMap: map }) };
});
vi.mock('@/services/api', () => {
  const client = { updateToken: (...args: unknown[]) => updateToken(...args), listAssets: vi.fn().mockResolvedValue({ assets: [], pagination: {} }) };
  return { api: client, default: client };
});
vi.mock('@/components/assets/AssetGrid', () => ({ default: () => null }));

import NpcQuickEditor from '../NpcQuickEditor';

const ogre: Token = {
  id: 'ogre', name: 'Bog Ogre', characterId: null, imageUrl: '', position: { x: 4, y: 4 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: TokenDisposition.NEUTRAL, hp: { current: 9, max: 9, temp: 0 }, showHpBar: false, notes: '', initiative: null, obscured: false,
};
const cart: Token = { ...ogre, id: 'cart', name: 'Hay Cart' };

/** What was sent, each with the server's answer to it, given by the test. */
let sent: Array<{ tokenId: string; changes: Partial<Token>; store: () => Promise<void>; refuse: () => Promise<void> }> = [];

const editor = (token: Token) => (
  <NpcQuickEditor token={token} campaignId="campaign-1" mapId="map-1" onClose={() => {}} onTokenUpdate={(t) => useGameStore.getState().replaceToken(t)} />
);

function open(token: Token = ogre) {
  useGameStore.getState().setTokens([ogre, cart]);
  return render(editor(token));
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const litSize = () => within(screen.getByRole('group', { name: 'Size (grid cells)' })).getAllByRole('button', { pressed: true }).map((b) => b.textContent);
const changes = () => sent.map((s) => s.changes);
const stored = (id = 'ogre') => useGameStore.getState().tokens[id];

beforeEach(() => {
  sent = [];
  showToast.mockReset();
  updateToken.mockReset();
  // The server's copy of each token, changed only as each answer is given.
  const table: Record<string, Token> = { ogre, cart };
  updateToken.mockImplementation((_c: string, _m: string, tokenId: string, sentChanges: Partial<Token>) => new Promise((resolve, reject) => {
    sent.push({
      tokenId,
      changes: sentChanges,
      store: () => act(async () => { table[tokenId] = { ...table[tokenId], ...sentChanges }; resolve({ token: table[tokenId] }); }),
      refuse: () => act(async () => { reject({ response: { status: 429, data: { message: 'Too many requests, please slow down' } } }); }),
    });
  }));
  useGameStore.getState().clearGameState();
});

it('sends the newest size once the one before it is answered, and shows it throughout', async () => {
  open();
  press('Large 2×2');
  press('Huge 3×3');
  press('Large 2×2');
  press('Huge 3×3');
  expect(changes()).toEqual([{ size: { width: 2, height: 2 } }]);
  expect(litSize()).toEqual(['Huge 3×3']);

  await sent[0].store();
  expect(changes()).toEqual([{ size: { width: 2, height: 2 } }, { size: { width: 3, height: 3 } }]);
  expect(litSize()).toEqual(['Huge 3×3']);

  await sent[1].store();
  expect(sent).toHaveLength(2);
  expect(litSize()).toEqual(['Huge 3×3']);
  expect(stored().size).toEqual({ width: 3, height: 3 });
});

it('goes back to the size stored last when the newest is refused, and says so once', async () => {
  open();
  press('Large 2×2');
  press('Huge 3×3');
  await sent[0].store();
  await sent[1].refuse();
  expect(litSize()).toEqual(['Large 2×2']);
  expect(showToast.mock.calls).toEqual([['Too many requests, please slow down', 'error']]);
});

it('says nothing of a refused choice a newer one has taken the place of', async () => {
  open();
  press(/Hostile/);
  press(/Friendly/);
  await sent[0].refuse();
  expect(showToast).not.toHaveBeenCalled();
  expect(changes()).toEqual([{ disposition: TokenDisposition.HOSTILE }, { disposition: TokenDisposition.FRIENDLY }]);
  await sent[1].store();
  expect(screen.getByRole('button', { name: /Friendly/ })).toHaveAttribute('aria-pressed', 'true');
});

it('takes hit points off twice in the order of the presses', async () => {
  open();
  press('-1');
  press('-5');
  expect(screen.getByText('3 / 9')).toBeInTheDocument();
  expect(changes()).toEqual([{ hp: { current: 8, max: 9, temp: 0 } }]);
  await sent[0].store();
  expect(screen.getByText('3 / 9')).toBeInTheDocument();
  expect(changes()[1]).toEqual({ hp: { current: 3, max: 9, temp: 0 } });
});

it('keeps a change to another control when the one before it is refused', async () => {
  open();
  press('Large 2×2');
  press(/Hostile/);
  press('-1');
  await sent[0].refuse();
  expect(litSize()).toEqual(['Small/Med 1×1']);
  expect(showToast).toHaveBeenCalledTimes(1);
  // What waited goes together.
  expect(changes()[1]).toEqual({ disposition: TokenDisposition.HOSTILE, hp: { current: 8, max: 9, temp: 0 } });
  expect(screen.getByRole('button', { name: /Hostile/ })).toHaveAttribute('aria-pressed', 'true');
  await sent[1].store();
  expect(stored()).toMatchObject({ size: { width: 1, height: 1 }, disposition: TokenDisposition.HOSTILE, hp: { current: 8 } });
});

it('sends what waits after the editor closes', async () => {
  const { unmount } = open();
  press('Large 2×2');
  press('Huge 3×3');
  unmount();
  await sent[0].store();
  expect(changes()[1]).toEqual({ size: { width: 3, height: 3 } });
  await sent[1].store();
  expect(stored().size).toEqual({ width: 3, height: 3 });
});

it('sends another token\'s change without waiting, and shows neither on the other', async () => {
  const { rerender } = open();
  press('Large 2×2');
  rerender(editor(cart));
  expect(litSize()).toEqual(['Small/Med 1×1']);
  press('Huge 3×3');
  expect(sent.map((s) => [s.tokenId, s.changes.size?.width])).toEqual([['ogre', 2], ['cart', 3]]);
  await sent[1].store();
  await sent[0].refuse();
  expect(litSize()).toEqual(['Huge 3×3']);
  expect(stored('ogre').size).toEqual({ width: 1, height: 1 });
});
