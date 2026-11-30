/**
 * Edit Token open while an administrator changes the campaign's game
 * system. The table reads the token again as the change left it (an update
 * may write a creature's values into its notes), and the editor shows that.
 * A stat block change typed before and still waiting to be saved is dropped,
 * with a word to the GM, so it never writes the stat block from before the
 * update back over the notes; the next change is made on the stat block as
 * the update left it, and saves with the values the update moved left out.
 */

import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { waitForDialogFocus } from '@/test/dialogFocus';
import type { NpcStatBlock, Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { useGameStore } from '@/stores/gameStore';

const updateToken = vi.fn();
const showToast = vi.hoisted(() => vi.fn());
const socket = vi.hoisted(() => {
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  return {
    listeners,
    on: (event: string, handler: (data: unknown) => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)?.add(handler);
    },
    off: (event: string, handler: (data: unknown) => void) => { listeners.get(event)?.delete(handler); },
    emit: (event: string, data: unknown) => { for (const handler of listeners.get(event) ?? []) handler(data); },
  };
});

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
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign: { id: 'campaign-1', memberships: [], gameSystem: 'brine-and-bellows' }, currentMap: { id: 'map-1', feetPerSquare: 5 }, viewedMap: { id: 'map-1', feetPerSquare: 5 } }),
}));
vi.mock('@/services/api', () => {
  const client = { updateToken: (...args: unknown[]) => updateToken(...args), listAssets: vi.fn().mockResolvedValue({ assets: [], pagination: {} }) };
  return { api: client, default: client };
});
vi.mock('@/components/assets/AssetGrid', () => ({ default: () => null }));

import NpcQuickEditor, { STAT_BLOCK_CHANGE_DROPPED } from '../NpcQuickEditor';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const statBlock = (values: Record<string, unknown>, notes: string): NpcStatBlock => ({
  gameSystem: EXAMPLE_ID, ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, hpMax: 11, notes, values,
});

/** The eel before the update, and as the update left it: its nerve written into its notes. */
const BEFORE = statBlock({ grit: 60, knack: 40, nerve: 50 }, 'Lurks.');
const AFTER = statBlock({ grit: 60, knack: 40 }, 'Lurks.\n\nNerve: 50');

const eel: Token = {
  id: 'eel', name: 'Harbour eel', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: { current: 11, max: 11, temp: 0 }, showHpBar: false, notes: '', initiative: null, obscured: false,
  statBlock: BEFORE,
};

const statBlocksSaved = (): NpcStatBlock[] => updateToken.mock.calls.flatMap((call) => {
  const changes = call[3] as { statBlock?: NpcStatBlock } | undefined;
  return changes?.statBlock ? [changes.statBlock] : [];
});

async function openEditing() {
  useGameStore.getState().setTokens([eel]);
  render(<NpcQuickEditor token={eel} campaignId="campaign-1" mapId="map-1" onClose={() => {}} onTokenUpdate={(t) => useGameStore.getState().replaceToken(t)} />);
  await waitForDialogFocus();
  await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
  return screen.findByRole('spinbutton', { name: 'Grit' });
}

/** The update as the table hears it: the event, and the token read again as the update left it. */
function updateArrives(campaignId = 'campaign-1') {
  act(() => {
    socket.emit('gameSystem.changed', { campaignId, gameSystem: EXAMPLE_ID, change: 'updated' });
    useGameStore.getState().replaceToken({ ...eel, statBlock: AFTER });
  });
}

const pastTheSaveDelay = () => act(() => new Promise((resolve) => { setTimeout(resolve, 900); }));

beforeEach(() => {
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  showToast.mockReset();
  updateToken.mockReset();
  updateToken.mockImplementation((_c: string, _m: string, _id: string, changes: Partial<Token>) =>
    Promise.resolve({ token: { ...useGameStore.getState().tokens.eel, ...changes } }));
  useGameStore.getState().clearGameState();
});

afterEach(() => {
  cleanup();
  clearInstalledSystems();
  socket.listeners.clear();
});

it('drops a stat block change still waiting to be saved, says so, and shows the stat block as the update left it', async () => {
  const grit = await openEditing();
  await userEvent.clear(grit);
  await userEvent.type(grit, '61');
  updateArrives();
  await pastTheSaveDelay();
  expect(statBlocksSaved()).toEqual([]);
  expect(showToast).toHaveBeenCalledWith(STAT_BLOCK_CHANGE_DROPPED, 'warning');
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('Lurks.\n\nNerve: 50'));

  // The number still in its box is taken, on leaving it, into the stat block as the update left it.
  await userEvent.click(screen.getByRole('textbox', { name: 'Notes' }));
  await pastTheSaveDelay();
  await waitFor(() => expect(statBlocksSaved()).toHaveLength(1));
  const [saved] = statBlocksSaved();
  expect(saved.values).toEqual({ grit: 61, knack: 40 });
  expect(saved.notes).toBe('Lurks.\n\nNerve: 50');
});

it('says nothing and drops nothing when no change is waiting, or the change is another campaign\'s', async () => {
  await openEditing();
  updateArrives();
  expect(showToast).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('Lurks.\n\nNerve: 50'));

  const grit = screen.getByRole('spinbutton', { name: 'Grit' });
  await userEvent.clear(grit);
  await userEvent.type(grit, '63');
  updateArrives('campaign-2');
  await pastTheSaveDelay();
  await waitFor(() => expect(statBlocksSaved()).toHaveLength(1));
  expect(showToast).not.toHaveBeenCalled();
  expect(statBlocksSaved()[0].values).toEqual({ grit: 63, knack: 40 });
});
