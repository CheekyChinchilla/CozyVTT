/**
 * A roll made from a sheet, a roll picker or the map's menus says when it is
 * refused.
 *
 * These sent the roll and forgot it: refused (too many rolls, no connection),
 * nothing happened where it was made, and the Dice panel, which caught every
 * error on the socket, showed the reason in a tab that might not be open.
 *
 * One that is made says its result, unless the Dice log can be seen.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { DiceRollAck, DiceRolledEvent, DiceRollEvent } from '@/types';
import { rolledEvent, showDiceLog } from '@/test/diceLog';

const showToast = vi.fn();
const rollDice = vi.fn<(roll: DiceRollEvent) => Promise<DiceRollAck>>();
const listeners = new Set<(roll: DiceRolledEvent) => void>();
const table = {
  rollDice,
  on: (event: string, fn: (roll: DiceRolledEvent) => void) => { if (event === 'dice.rolled') listeners.add(fn); },
  off: (event: string, fn: (roll: DiceRolledEvent) => void) => { if (event === 'dice.rolled') listeners.delete(fn); },
};
let socket: typeof table | null = table;
/** The table is told of a roll. */
const hear = (roll: DiceRolledEvent) => act(() => { listeners.forEach((fn) => fn(roll)); });

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));

import { useTableRoll } from '../useTableRoll';

beforeEach(() => {
  showToast.mockReset();
  rollDice.mockReset();
  listeners.clear();
  socket = table;
});

it('makes the roll and says nothing before its result arrives', async () => {
  rollDice.mockResolvedValueOnce({ ok: true, id: 'r-1' });
  const { result } = renderHook(() => useTableRoll(socket as never));

  let made: boolean | undefined;
  await act(async () => { made = await result.current({ expression: '1d20+5', purpose: 'Athletics', characterName: 'Corvel' }); });

  expect(made).toBe(true);
  expect(rollDice).toHaveBeenCalledWith({ expression: '1d20+5', purpose: 'Athletics', characterName: 'Corvel' });
  expect(showToast).not.toHaveBeenCalled();
});

it('says why when the roll is refused', async () => {
  rollDice.mockResolvedValueOnce({ ok: false, error: 'Rate limit exceeded. Wait a moment.' });
  const { result } = renderHook(() => useTableRoll(socket as never));

  let made: boolean | undefined;
  await act(async () => { made = await result.current({ expression: '1d20' }); });

  expect(made).toBe(false);
  expect(showToast).toHaveBeenCalledWith('Roll not made: Rate limit exceeded. Wait a moment.', 'error');
});

it('says so when there is no table to roll on', async () => {
  socket = null;
  const { result } = renderHook(() => useTableRoll(socket as never));

  let made: boolean | undefined;
  await act(async () => { made = await result.current({ expression: '1d20' }); });

  expect(made).toBe(false);
  expect(showToast).toHaveBeenCalledWith('Roll not made: There is no table to roll at here.', 'error');
});

// The server rolls by the same parser and would refuse it with the same
// reason, so it is not sent: v1.5.4 sent it and showed the server's answer.
it('sends nothing the dice cannot roll, and says why as the server would', async () => {
  // What the server answers such a roll.
  rollDice.mockResolvedValueOnce({ ok: false, error: 'Invalid dice expression: Missing an operator between "1d8" and "slashing"' });
  const { result } = renderHook(() => useTableRoll(socket as never));

  let made: boolean | undefined;
  await act(async () => { made = await result.current({ expression: '1d8 slashing', purpose: 'Longsword Damage' }); });

  expect(made).toBe(false);
  expect(rollDice).not.toHaveBeenCalled();
  expect(showToast).toHaveBeenCalledWith('Roll not made: Invalid dice expression: Missing an operator between "1d8" and "slashing"', 'error');
});

describe('the result of a roll that was made', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    rollDice.mockResolvedValue({ ok: true, id: 'r-1' });
  });
  afterEach(() => { vi.useRealTimers(); });

  async function roll(sent: DiceRollEvent = { expression: '1d20+3', purpose: 'Stealth' }) {
    const { result } = renderHook(() => useTableRoll(socket as never));
    await act(async () => { await result.current(sent); });
  }

  it("is said under the roll's purpose", async () => {
    await roll();
    hear(rolledEvent('r-1', 17));
    expect(showToast.mock.calls).toEqual([['Stealth: 17', 'info', 4000]]);
  });

  it.each([undefined, ''])('is said under its dice where its purpose is %j', async (purpose) => {
    await roll({ expression: '2d6+1', purpose });
    hear(rolledEvent('r-1', 8));
    expect(showToast.mock.calls).toEqual([['2d6+1: 8', 'info', 4000]]);
  });

  it("is said once where it arrives before the server's answer", async () => {
    let answer!: (ack: DiceRollAck) => void;
    rollDice.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const { result } = renderHook(() => useTableRoll(socket as never));
    act(() => { void result.current({ expression: '1d20+3', purpose: 'Stealth' }); });
    hear(rolledEvent('r-1', 9));
    expect(showToast).not.toHaveBeenCalled();
    await act(async () => { answer({ ok: true, id: 'r-1' }); });
    hear(rolledEvent('r-1', 9));
    expect(showToast.mock.calls).toEqual([['Stealth: 9', 'info', 4000]]);
  });

  it('is said of each roll where two are on their way at once', async () => {
    rollDice.mockResolvedValueOnce({ ok: true, id: 'r-1' }).mockResolvedValueOnce({ ok: true, id: 'r-2' });
    const { result } = renderHook(() => useTableRoll(socket as never));
    await act(async () => {
      await Promise.all([result.current({ expression: '1d20', purpose: 'Stealth' }), result.current({ expression: '1d6', purpose: 'Damage' })]);
    });
    hear(rolledEvent('r-2', 4));
    hear(rolledEvent('r-1', 15));
    expect(showToast.mock.calls.map(([said]) => said)).toEqual(['Damage: 4', 'Stealth: 15']);
  });

  it("is never someone else's", async () => {
    await roll();
    hear(rolledEvent('r-other', 3, { userId: 'them', purpose: 'Stealth' }));
    expect(showToast).not.toHaveBeenCalled();
  });

  it('is left to the Secret Roll window, which opens for a secret roll nobody else heard', async () => {
    await roll();
    hear(rolledEvent('r-1', 17, { secret: true }));
    expect(showToast).not.toHaveBeenCalled();

    await roll();
    hear(rolledEvent('r-1', 17, { secret: true, heardBySome: true }));
    expect(showToast.mock.calls).toEqual([['Stealth: 17 (secret)', 'info', 4000]]);
  });

  it('is not said while the Dice log can be seen', async () => {
    showDiceLog();
    await roll();
    hear(rolledEvent('r-1', 17));
    expect(showToast).not.toHaveBeenCalled();
  });

  it('is listened for only until it is said, the roll is refused, or it has not come in ten seconds', async () => {
    await roll();
    expect(listeners.size).toBe(1);
    hear(rolledEvent('r-1', 17));
    expect(listeners.size).toBe(0);

    rollDice.mockResolvedValueOnce({ ok: false, error: 'Rate limit exceeded. Wait a moment.' });
    await roll();
    expect(listeners.size).toBe(0);

    await roll();
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(listeners.size).toBe(0);
  });
});
