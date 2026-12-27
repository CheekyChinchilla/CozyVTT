/**
 * Work done a step at a time.
 *
 * The server has one thread, and what a player is sent of a lit map is worked
 * out on it, from each token of theirs and each light: seconds of it on a map
 * of thousands of walls. Written as a generator that yields where it may be
 * left for a moment, it can be done with the thread given back in between, so
 * the rest of the server goes on meanwhile, or all at once by whoever cannot
 * wait. Either way it comes to the same.
 */

import { setImmediate as nextTurn } from 'timers/promises';

/** Work that may be left for a moment at each `yield`, and what it comes to. */
export type InSteps<T> = Generator<void, T, void>;

/** All of it, or all that is left of it, in one go. */
export function atOnce<T>(work: InSteps<T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

/** The same work, with how long its own steps held the thread, in milliseconds. */
export function* timed<T>(work: InSteps<T>): InSteps<{ value: T; heldMs: number }> {
  for (let heldMs = 0; ;) {
    const since = performance.now();
    const step = work.next();
    heldMs += performance.now() - since;
    if (step.done) return { value: step.value, heldMs };
    yield;
  }
}

/** How long the steps of one piece of work may hold the thread between them, in milliseconds, before it is given back. A step is never cut short, so one that takes longer holds it for as long as it takes. */
export const THREAD_HELD = { atMostMs: 50 };

/** All of it, with the thread given back to whatever else is waiting for it once it has been held for THREAD_HELD. */
export async function givingWay<T>(work: InSteps<T>): Promise<T> {
  for (let since = performance.now();;) {
    const step = work.next();
    if (step.done) return step.value;
    if (performance.now() - since < THREAD_HELD.atMostMs) continue;
    await nextTurn();
    since = performance.now();
  }
}
