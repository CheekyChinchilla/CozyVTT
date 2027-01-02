/**
 * The Dice panel's log for a test of what a roll says: on the screen with its
 * tab the one open, and the event a roll comes back as.
 */
import { useRef } from 'react';
import { render } from '@testing-library/react';
import { vi } from 'vitest';
import { useGameStore } from '@/stores/gameStore';
import type { DiceRolledEvent } from '@/types';
import { useDiceLogOnScreen } from '@/utils/diceLogOnScreen';

function DiceLog() {
  const ref = useRef<HTMLDivElement>(null);
  useDiceLogOnScreen(ref);
  return <div ref={ref} />;
}

/** Everything `draw` puts on the page that asks whether it is on the screen is told it is, as jsdom lays nothing out. */
export function drawnOnScreen(draw: () => void) {
  type Report = (entries: Array<Pick<IntersectionObserverEntry, 'isIntersecting' | 'target'>>) => void;
  const before = Reflect.get(globalThis, 'IntersectionObserver') as unknown;
  vi.stubGlobal('IntersectionObserver', class {
    private readonly report: Report;
    constructor(report: Report) { this.report = report; }
    observe(target: Element) { this.report([{ isIntersecting: true, target }]); }
    disconnect() {}
  });
  draw();
  vi.stubGlobal('IntersectionObserver', before);
}

/** Puts a Dice log on the screen until the test ends. */
export function showDiceLog() {
  useGameStore.getState().setSessionTab('dice');
  useGameStore.getState().setSessionShown(true);
  drawnOnScreen(() => { render(<DiceLog />); });
}

/** A roll as the table is told of it. */
export function rolledEvent(id: string, result: number, extra: Partial<DiceRolledEvent> = {}): DiceRolledEvent {
  return {
    id, userId: 'me', userName: 'Me', characterName: 'Aria', expression: '1d20+3', result,
    breakdown: { expression: '1d20+3', rolls: [], total: result, formula: '' }, purpose: null, timestamp: '2026-11-07T20:00:00Z',
    ...extra,
  };
}
