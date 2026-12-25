/**
 * Edit Token open while an administrator changes the campaign's game
 * system. The table reads the token again as the change left it (an update
 * may write a creature's values into its notes), and the editor shows that.
 * A stat block change typed before and still waiting to be saved is dropped,
 * with a word to the GM, so it never writes the stat block from before the
 * update back over the notes; the next change is made on the stat block as
 * the update left it, and saves with the values the update moved left out.
 * A save names the definition it was drawn with; one already sent when the
 * update lands is refused by the server, and the editor reloads, says so,
 * and lists what the GM had typed. A change of another game system leaves
 * the waiting change alone. A save names the stat block it was drawn from
 * by its fingerprint, so one made from the table's copy from before an
 * update, after the page has the new definition and before the table has
 * read the map again, is refused by the server and reloaded the same way.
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
const refreshCurrentMap = vi.hoisted(() => vi.fn());
const refetchGameSystems = vi.hoisted(() => vi.fn());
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
  useCampaign: () => ({ campaign: { id: 'campaign-1', memberships: [], gameSystem: 'brine-and-bellows' }, currentMap: { id: 'map-1', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5 }, viewedMap: { id: 'map-1', distanceUnit: 'ft', distancePerCell: null, feetPerSquare: 5 }, refreshCurrentMap }),
}));
vi.mock('@/hooks/queries', async (original) => ({ ...(await original<typeof import('@/hooks/queries')>()), refetchGameSystems }));
vi.mock('@/services/api', () => {
  const client = { updateToken: (...args: unknown[]) => updateToken(...args), listAssets: vi.fn().mockResolvedValue({ assets: [], pagination: {} }) };
  return { api: client, default: client };
});
vi.mock('@/components/assets/AssetGrid', () => ({ default: () => null }));

import NpcQuickEditor, { STAT_BLOCK_CHANGE_DROPPED } from '../NpcQuickEditor';
import { STAT_BLOCK_RELOADED } from '../npc-stat-blocks/statBlockReload';
import { statBlockFingerprint } from '@/utils/rules/statBlockFingerprint';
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
  await user.click(screen.getByRole('button', { name: 'Edit' }));
  return screen.findByRole('spinbutton', { name: 'Grit' });
}

/** The update as the table hears it: the event, and the token read again as the update left it. */
function updateArrives(campaignId = 'campaign-1', gameSystem = EXAMPLE_ID) {
  act(() => {
    socket.emit('gameSystem.changed', { campaignId, gameSystem, change: 'updated' });
    useGameStore.getState().replaceToken({ ...eel, statBlock: AFTER });
  });
}

// The editor saves a stat block change STAT_BLOCK_SAVE_DELAY_MS (750 ms) after the last
// edit, on a timer of its own. A fake clock runs through it, so no test waits it out in
// real time or races it on a slow runner. The clock also moves with real time, which
// the test library's own waits need.
const pastTheSaveDelay = () => act(() => vi.advanceTimersByTimeAsync(900));
let user: ReturnType<typeof userEvent.setup>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  showToast.mockReset();
  refreshCurrentMap.mockReset();
  refetchGameSystems.mockReset();
  refetchGameSystems.mockResolvedValue(undefined);
  updateToken.mockReset();
  updateToken.mockImplementation((_c: string, _m: string, _id: string, changes: Partial<Token>) =>
    Promise.resolve({ token: { ...useGameStore.getState().tokens.eel, ...changes } }));
  useGameStore.getState().clearGameState();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  clearInstalledSystems();
  socket.listeners.clear();
});

it('drops a stat block change still waiting to be saved, says so, and shows the stat block as the update left it', async () => {
  const grit = await openEditing();
  await user.clear(grit);
  await user.type(grit, '61');
  updateArrives();
  await pastTheSaveDelay();
  expect(statBlocksSaved()).toEqual([]);
  expect(showToast).toHaveBeenCalledWith(STAT_BLOCK_CHANGE_DROPPED, 'warning');
  // What was dropped is listed, to copy back where it still belongs.
  expect(screen.getByRole('list', { name: 'Your unsaved changes' })).toHaveTextContent('Grit: 61');
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('Lurks.\n\nNerve: 50'));

  // The number still in its box is taken, on leaving it, into the stat block as the update left it.
  await user.click(screen.getByRole('textbox', { name: 'Notes' }));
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
  await user.clear(grit);
  await user.type(grit, '63');
  updateArrives('campaign-2');
  await pastTheSaveDelay();
  await waitFor(() => expect(statBlocksSaved()).toHaveLength(1));
  expect(showToast).not.toHaveBeenCalled();
  expect(statBlocksSaved()[0].values).toEqual({ grit: 63, knack: 40 });
});

it('leaves a waiting change alone when another game system of the campaign changes', async () => {
  const grit = await openEditing();
  await user.clear(grit);
  await user.type(grit, '62');
  updateArrives('campaign-1', 'another-package');
  await pastTheSaveDelay();
  await waitFor(() => expect(statBlocksSaved()).toHaveLength(1));
  expect(showToast).not.toHaveBeenCalled();
  expect(statBlocksSaved()[0].values).toEqual({ grit: 62, knack: 40, nerve: 50 });
});

const CHANGED = { response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message: 'The game system was updated or removed.' } } };

it('names the definition a save was drawn with, and when a save already sent is refused for the update, reloads and lists what was typed', async () => {
  const grit = await openEditing();
  let refuse: (reason: unknown) => void = () => {};
  updateToken.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
  await user.clear(grit);
  await user.type(grit, '61');
  await pastTheSaveDelay();
  await waitFor(() => expect(updateToken).toHaveBeenCalledTimes(1));
  expect(updateToken.mock.calls[0][3]).toEqual({
    statBlock: { ...BEFORE, values: { grit: 61, knack: 40, nerve: 50 } }, systemChecksum: EXAMPLE_CHECKSUM, drawnFrom: statBlockFingerprint(BEFORE),
  });

  // The update lands while the save is on its way; the server refuses it, having written nothing.
  updateArrives();
  // On the page before it says anything, which a screen reader needs to read it.
  const places = screen.getAllByRole('status');
  await act(async () => { refuse(CHANGED); });

  expect(await screen.findByText(STAT_BLOCK_RELOADED)).toBeInTheDocument();
  expect(places.filter((at) => at.textContent?.startsWith(STAT_BLOCK_RELOADED))).toHaveLength(1);
  expect(screen.getByRole('list', { name: 'Your unsaved changes' })).toHaveTextContent('Grit: 61');
  expect(showToast).not.toHaveBeenCalled();
  expect(refetchGameSystems).toHaveBeenCalledWith(expect.anything(), EXAMPLE_ID);
  expect(refreshCurrentMap).toHaveBeenCalled();
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('Lurks.\n\nNerve: 50'));
  // The number still in its box stays there, as when a waiting change is dropped, and nothing more is sent.
  expect(screen.getByRole('spinbutton', { name: 'Grit' })).toHaveValue(61);
  expect(statBlocksSaved()).toHaveLength(1);

  // The next change is made on the stat block as stored now; the list stays until the GM dismisses it.
  await user.clear(screen.getByRole('spinbutton', { name: 'Grit' }));
  await user.type(screen.getByRole('spinbutton', { name: 'Grit' }), '64');
  expect(screen.getByRole('list', { name: 'Your unsaved changes' })).toHaveTextContent('Grit: 61');
  await user.click(screen.getByRole('button', { name: 'Dismiss the list of unsaved changes' }));
  expect(screen.queryByRole('list', { name: 'Your unsaved changes' })).toBeNull();
  expect(screen.queryByText(STAT_BLOCK_RELOADED)).toBeNull();
  await pastTheSaveDelay();
  await waitFor(() => expect(statBlocksSaved()).toHaveLength(2));
  // Its most hit points are worked out again from the values, which no longer give them.
  const { hpMax: _hpMax, ...afterWithoutHp } = AFTER;
  expect(statBlocksSaved()[1]).toEqual({ ...afterWithoutHp, values: { grit: 64, knack: 40 } });
});

it('names the table\'s copy a save was drawn from, so one made after the new definition arrived and before the map was read again is reloaded', async () => {
  const grit = await openEditing();
  // The page holds the new version's definition; the table still holds the eel as it was before the update.
  const NEW_CHECKSUM = 'c'.repeat(64);
  act(() => {
    holdListedSystems([exampleRow({ checksum: NEW_CHECKSUM })]);
    holdDefinition(EXAMPLE_ID, NEW_CHECKSUM, examplePackage());
  });
  updateToken.mockRejectedValueOnce(CHANGED);
  await user.clear(grit);
  await user.type(grit, '61');
  await pastTheSaveDelay();
  await waitFor(() => expect(updateToken).toHaveBeenCalledTimes(1));
  expect(updateToken.mock.calls[0][3]).toMatchObject({ systemChecksum: NEW_CHECKSUM, drawnFrom: statBlockFingerprint(BEFORE) });
  expect(await screen.findByText(STAT_BLOCK_RELOADED)).toBeInTheDocument();
  expect(refreshCurrentMap).toHaveBeenCalled();

  // The table reads the map again; the next change is drawn from the eel as the update left it.
  act(() => { useGameStore.getState().replaceToken({ ...eel, statBlock: AFTER }); });
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('Lurks.\n\nNerve: 50'));
  await user.click(screen.getByRole('textbox', { name: 'Notes' }));
  await user.type(screen.getByRole('textbox', { name: 'Notes' }), ' Seen at dusk.');
  await pastTheSaveDelay();
  await waitFor(() => expect(updateToken).toHaveBeenCalledTimes(2));
  expect(updateToken.mock.calls[1][3]).toMatchObject({ systemChecksum: NEW_CHECKSUM, drawnFrom: statBlockFingerprint(AFTER) });
});
