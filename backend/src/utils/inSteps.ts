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
import { serialQueue } from './serialQueue';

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

/**
 * How long the steps of one piece of work may hold the thread between them, in
 * milliseconds, before it is given back, and how much of a piece is done
 * without a place in the line for it (givingWay). A step is never cut short, so
 * one that takes longer holds the thread for as long as it takes.
 */
export const THREAD_HELD = { atMostMs: 50, outOfLineMs: 25 };

/** The steps of `work` until they have taken this long, one at least: what it comes to where that is all of it. */
function goOn<T>(work: InSteps<T>, forMs: number): IteratorResult<void, T> {
  const since = performance.now();
  for (;;) {
    const step = work.next();
    if (step.done || performance.now() - since >= forMs) return step;
  }
}

/**
 * The one long piece of work in this process that is under way, and those
 * waiting for it. A piece keeps in memory all it has worked out so far, tens of
 * megabytes on the largest map, so the next goes on once it is done, however
 * many there are.
 */
const inLine = serialQueue();

/**
 * All of it, with the thread given back to everybody else once it has been
 * held for THREAD_HELD. What a map of ordinary size takes is done within
 * `outOfLineMs`, and waits for nobody: or whoever has a few accounts and a map
 * made for it could keep every other table waiting. More than that goes on in
 * the line, one piece after another. It waits for nothing but the thread, as
 * all behind it would wait for that too.
 *
 * Whoever asks has one piece here at a time, or one of them could keep the
 * rest of the line waiting for a hundred: a map's pages are told in its turn,
 * and a member's requests are answered one after another
 * (middleware/oneAfterAnother.ts).
 */
export async function givingWay<T>(work: InSteps<T>): Promise<T> {
  const outOfLineMs = Math.min(THREAD_HELD.outOfLineMs, THREAD_HELD.atMostMs);
  if (outOfLineMs > 0) {
    const begun = goOn(work, outOfLineMs);
    if (begun.done) return begun.value;
    await nextTurn();
  }
  return inLine(async () => {
    for (;;) {
      const step = goOn(work, THREAD_HELD.atMostMs);
      if (step.done) return step.value;
      await nextTurn();
    }
  });
}

/** What work left off comes to (unlessGone). */
export const LEFT_OFF = Symbol('left off');

/** `work` for someone who may go before it is done: left off at the next step once they have, or never begun. */
export function* unlessGone<T>(work: InSteps<T>, isGone: () => boolean): InSteps<T | typeof LEFT_OFF> {
  while (!isGone()) {
    const step = work.next();
    if (step.done) return step.value;
    yield;
  }
  return LEFT_OFF;
}
