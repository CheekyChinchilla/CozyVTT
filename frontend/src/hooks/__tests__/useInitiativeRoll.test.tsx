/**
 * An initiative roll says what its token got, where neither the initiative
 * order nor the Dice log shows it. The server answers it with no
 * acknowledgement: the roller hears the dice, if any were thrown, then the new
 * order, or an error.
 */
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { rolledEvent, showDiceLog } from '@/test/diceLog';
import { useGameStore } from '@/stores/gameStore';
import type { CombatantEntry, CombatState, DiceRolledEvent } from '@/types';
import { useInitiativeRoll } from '../useInitiativeRoll';

const showToast = vi.fn();
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast, dismissToast: () => undefined }) }));

const listeners = new Map<string, Set<(data: unknown) => void>>();
const of = (event: string) => listeners.get(event) ?? new Set();
const socket = {
  on: (event: string, fn: (data: unknown) => void) => { listeners.set(event, of(event).add(fn)); },
  off: (event: string, fn: (data: unknown) => void) => { of(event).delete(fn); },
  emitInitiativeRoll: vi.fn(),
};
const hear = (event: string, data: unknown) => act(() => { [...of(event)].forEach((fn) => fn(data)); });
const listening = () => [...listeners.values()].reduce((sum, fns) => sum + fns.size, 0);

const entry = (tokenId: string, name: string, initiative: number | null): CombatantEntry => ({
  tokenId, mapId: 'map-1', name, imageUrl: '', initiative, hp: null, type: 'npc', disposition: null, characterId: null,
});
const order = (...combatants: CombatantEntry[]): CombatState => ({ active: false, round: 0, currentTokenId: null, combatants });
const dice = (result: number, extra: Partial<DiceRolledEvent> = {}) => rolledEvent(`r-${result}`, result, { purpose: 'Goblin Initiative', ...extra });
const said = () => showToast.mock.calls.map(([message]) => message);

function roll(tokenId = 'goblin') {
  const { result } = renderHook(() => useInitiativeRoll(socket as never, 'me'));
  act(() => { result.current({ tokenId, mapId: 'map-1' }); });
}
/** Time for the order to be drawn. */
const drawn = () => act(() => { vi.advanceTimersByTime(200); });

beforeEach(() => {
  vi.useFakeTimers();
  showToast.mockReset();
  listeners.clear();
  socket.emitInitiativeRoll.mockReset().mockReturnValue(true);
  useGameStore.getState().clearGameState();
  useGameStore.getState().setSessionTab('chat');
  useGameStore.getState().setCombatState(order(entry('goblin', 'Goblin', null), entry('ash', 'Ash', 12)));
});
afterEach(() => { vi.useRealTimers(); });

it("says the token's name and its number once the new order arrives", () => {
  roll();
  hear('dice.rolled', dice(14));
  expect(said()).toEqual([]);
  hear('initiative.state', order(entry('goblin', 'Goblin', 14), entry('ash', 'Ash', 12)));
  drawn();
  expect(showToast.mock.calls).toEqual([['Goblin Initiative: 14', 'info', 4000]]);
  expect(listening()).toBe(0);
});

it('says a number that was set with no dice thrown, with the Dice log on the screen too, which does not list it', () => {
  showDiceLog();
  roll();
  hear('initiative.state', order(entry('goblin', 'Goblin', 65)));
  drawn();
  expect(said()).toEqual(['Goblin Initiative: 65']);
});

it('says nothing of dice the Dice log on the screen shows', () => {
  showDiceLog();
  roll();
  hear('dice.rolled', dice(14));
  hear('initiative.state', order(entry('goblin', 'Goblin', 14)));
  drawn();
  expect(said()).toEqual([]);
});

it('leaves a secret roll to the Secret Roll window, and marks one that some players heard', () => {
  roll();
  hear('dice.rolled', dice(14, { secret: true }));
  hear('initiative.state', order(entry('goblin', 'Goblin', 14)));
  drawn();
  expect(said()).toEqual([]);

  roll();
  hear('dice.rolled', dice(9, { secret: true, heardBySome: true }));
  hear('initiative.state', order(entry('goblin', 'Goblin', 9)));
  drawn();
  expect(said()).toEqual(['Goblin Initiative: 9 (secret)']);
});

it("takes no other change of the order, and no one else's roll, for its own", () => {
  roll('ash');
  hear('dice.rolled', dice(3, { userId: 'them', purpose: 'Ash Initiative' }));
  hear('initiative.state', order(entry('goblin', 'Goblin', 3), entry('ash', 'Ash', 12)));
  drawn();
  expect(said()).toEqual([]);
  hear('dice.rolled', dice(18, { purpose: 'Ash Initiative' }));
  hear('initiative.state', order(entry('ash', 'Ash', 18), entry('goblin', 'Goblin', 3)));
  drawn();
  expect(said()).toEqual(['Ash Initiative: 18']);
});

it('says a number that came out the same again: at once by its dice, or after a second where none were thrown', () => {
  roll('ash');
  hear('dice.rolled', dice(12, { purpose: 'Ash Initiative' }));
  hear('initiative.state', order(entry('ash', 'Ash', 12)));
  drawn();
  expect(said()).toEqual(['Ash Initiative: 12']);

  roll('ash');
  hear('initiative.state', order(entry('ash', 'Ash', 12)));
  drawn();
  expect(said()).toHaveLength(1);
  act(() => { vi.advanceTimersByTime(1000); });
  expect(said()).toHaveLength(2);
});

it('says nothing of a roll the server refused, or one that was not sent', () => {
  roll();
  hear('error', { message: 'You can only roll initiative for your own token' });
  hear('initiative.state', order(entry('goblin', 'Goblin', 14)));
  drawn();
  expect(said()).toEqual([]);

  socket.emitInitiativeRoll.mockReturnValue(false);
  roll();
  expect(listening()).toBe(0);
});

it('stops listening after ten seconds with no answer', () => {
  roll();
  expect(listening()).toBeGreaterThan(0);
  act(() => { vi.advanceTimersByTime(10_000); });
  expect(listening()).toBe(0);
});
