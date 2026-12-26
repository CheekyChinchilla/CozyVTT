/**
 * Edit Token changes a token's size.
 *
 * A token's size was set when it was placed and never again. Edit Token now
 * offers the sizes the Token Manager does. It sends the size alone: the
 * server keeps the token inside the map, and the page shows the place it
 * answers with.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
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
  id: 'ogre', name: 'Bog Ogre', characterId: null, imageUrl: '', position: { x: 28, y: 18 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, obscured: false,
};

const editor = (token: Token) => (
  <NpcQuickEditor token={token} campaignId="campaign-1" mapId="map-1" onClose={() => {}} onTokenUpdate={(t) => useGameStore.getState().replaceToken(t)} />
);

function open(token: Token = ogre, others: Token[] = []) {
  useGameStore.getState().setTokens([token, ...others]);
  return render(editor(token));
}

const sizes = () => screen.getByRole('group', { name: 'Size (grid cells)' });
const button = (name: string) => within(sizes()).getByRole('button', { name });
const lit = () => within(sizes()).getAllByRole('button', { pressed: true }).map((b) => b.textContent);

beforeEach(() => {
  showToast.mockReset();
  updateToken.mockReset();
  useGameStore.getState().clearGameState();
});

it.each([TokenType.NPC, TokenType.PLAYER, TokenType.OBJECT])('offers a %s token the Token Manager\'s sizes, and says where it grows', (type) => {
  open({ ...ogre, type });
  expect(within(sizes()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Small/Med 1×1', 'Large 2×2', 'Huge 3×3']);
  expect(lit()).toEqual(['Small/Med 1×1']);
  expect(sizes()).toHaveAccessibleDescription('The token grows up and to the right from its bottom left corner, and is kept inside the map.');
});

it('sends the size alone, and shows the token where the server put it', async () => {
  updateToken.mockResolvedValue({ token: { ...ogre, size: { width: 3, height: 3 }, position: { x: 27, y: 17 } } });
  open();
  await userEvent.click(button('Huge 3×3'));
  expect(updateToken.mock.calls).toEqual([['campaign-1', 'map-1', 'ogre', { size: { width: 3, height: 3 } }]]);
  await waitFor(() => expect(useGameStore.getState().tokens['ogre']).toMatchObject({ size: { width: 3, height: 3 }, position: { x: 27, y: 17 } }));
  expect(lit()).toEqual(['Huge 3×3']);
});

it('lights the choice at once, and goes back when the save is refused', async () => {
  let refuse: (reason: unknown) => void = () => {};
  updateToken.mockReturnValue(new Promise((_resolve, reject) => { refuse = reject; }));
  open();
  await userEvent.click(button('Large 2×2'));
  expect(lit()).toEqual(['Large 2×2']);
  await act(async () => { refuse(new Error('')); });
  expect(lit()).toEqual(['Small/Med 1×1']);
  expect(showToast).toHaveBeenCalledTimes(1);
});

it('shows a size of the token\'s own under Other, to go back to until the editor closes', async () => {
  updateToken.mockImplementation((_c: string, _m: string, _id: string, changes: Partial<Token>) =>
    Promise.resolve({ token: { ...useGameStore.getState().tokens['ogre'], ...changes } }));
  open({ ...ogre, size: { width: 2, height: 1 } });
  expect(lit()).toEqual(['Other 2×1']);
  await userEvent.click(button('Large 2×2'));
  await waitFor(() => expect(useGameStore.getState().tokens['ogre'].size).toEqual({ width: 2, height: 2 }));
  await userEvent.click(button('Other 2×1'));
  await waitFor(() => expect(useGameStore.getState().tokens['ogre'].size).toEqual({ width: 2, height: 1 }));
  expect(lit()).toEqual(['Other 2×1']);
});

it('does not go back to a size the server no longer takes', async () => {
  updateToken.mockImplementation((_c: string, _m: string, _id: string, changes: Partial<Token>) =>
    Promise.resolve({ token: { ...useGameStore.getState().tokens['ogre'], ...changes } }));
  open({ ...ogre, size: { width: 12, height: 12 } });
  expect(lit()).toEqual(['Other 12×12']);
  await userEvent.click(button('Large 2×2'));
  expect(lit()).toEqual(['Large 2×2']);
  expect(within(sizes()).queryByRole('button', { name: /Other/ })).not.toBeInTheDocument();
});

it('does not offer one token\'s own size to the next', () => {
  const next = { ...ogre, id: 'cart', name: 'Hay Cart' };
  const { rerender } = open({ ...ogre, size: { width: 4, height: 4 } }, [next]);
  expect(button('Other 4×4')).toBeInTheDocument();
  rerender(editor(next));
  expect(within(sizes()).queryByRole('button', { name: /Other/ })).not.toBeInTheDocument();
});

it('follows a size changed elsewhere', () => {
  open();
  act(() => { useGameStore.getState().patchToken('ogre', { size: { width: 2, height: 2 } }); });
  expect(lit()).toEqual(['Large 2×2']);
});
