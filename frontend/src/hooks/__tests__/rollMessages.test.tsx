/**
 * One roll's message shows at a time, the newest, wherever each was rolled.
 * Every other message stacks as it always did.
 */
import { it, expect, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import ToastContainer from '@/components/common/ToastContainer';
import { ToastProvider, useToast } from '@/contexts/ToastContext';
import { rolledEvent } from '@/test/diceLog';
import type { DiceRolledEvent } from '@/types';
import { useTableRoll } from '../useTableRoll';

const listeners = new Set<(roll: DiceRolledEvent) => void>();
let made = 0;
/** A table that makes each roll as the next number: 1, 2, 3. */
const table = {
  on: (_event: string, fn: (roll: DiceRolledEvent) => void) => { listeners.add(fn); },
  off: (_event: string, fn: (roll: DiceRolledEvent) => void) => { listeners.delete(fn); },
  rollDice: async () => {
    made += 1;
    [...listeners].forEach((fn) => fn(rolledEvent(`r-${made}`, made)));
    return { ok: true as const, id: `r-${made}` };
  },
};

let say: ReturnType<typeof useToast>['showToast'];
const roll: Record<string, (purpose: string) => Promise<boolean>> = {};
function Place({ name }: { name: string }) {
  const tableRoll = useTableRoll(table as never);
  roll[name] = (purpose) => tableRoll({ expression: '1d20', purpose });
  say = useToast().showToast;
  return null;
}

beforeEach(() => {
  listeners.clear();
  made = 0;
});

it("takes the last roll's message away for a new one, and no other message", async () => {
  render(<ToastProvider><Place name="roster" /><Place name="map" /><ToastContainer /></ToastProvider>);
  const shown = () => screen.getAllByRole('alert').map((message) => message.textContent);
  await act(async () => { await roll.roster('Stealth'); });
  act(() => { say('Not saved', 'error'); say('This door is locked.', 'info'); });
  expect(shown()).toEqual(['Stealth: 1', 'Not saved', 'This door is locked.']);

  await act(async () => { await roll.roster('Stealth'); });
  await act(async () => { await roll.map('Bite'); });
  act(() => { say('Saved', 'success'); });

  await waitFor(() => expect(shown()).toEqual(['Not saved', 'This door is locked.', 'Bite: 3', 'Saved']));
});
