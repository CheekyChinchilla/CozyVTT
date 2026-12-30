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
import { campaignLine } from './campaignLine';

/** Work that may be left for a moment at each `yield`, and what it comes to. */
export type InSteps<T> = Generator<void, T, void>;

/** How long work done here has held the thread since the rest of the server last had it, in milliseconds, whoever's it was. */
let threadHeldMs = 0;
let isGivenBackNext = false;

/**
 * Work here has held the thread since `since`. It counts until everything else
 * that waits has had the thread: many short pieces one after another, none of
 * which gives it back, hold it as long as one that takes as long as all of
 * them.
 */
function noteHeldSince(since: number): void {
  threadHeldMs += performance.now() - since;
  if (!isGivenBackNext) {
    isGivenBackNext = true;
    void nextTurn().then(() => {
      isGivenBackNext = false;
      threadHeldMs = 0;
    });
  }
}

/** Whether work here may hold the thread for so long now, or for any time at all where that is not given: what is left of a hold, or a whole one. */
const mayHold = (forMs = 0): boolean => threadHeldMs === 0 || (threadHeldMs < THREAD_HELD.atMostMs && threadHeldMs + forMs <= THREAD_HELD.atMostMs);

/** Pieces that wait until work here may hold the thread again, and for how long they have to have it, in the order they came: a long one that goes on and on would be ahead of a short one each time. */
const waitingForThread: Array<{ forMs: number | undefined; call: () => void }> = [];
let isCalledNext = false;

/** Lets the first of them go on: at once where enough of a hold is left, or else after everything else that waits. */
function callNext(): void {
  const [first] = waitingForThread;
  if (!first || isCalledNext) return;
  if (mayHold(first.forMs)) {
    waitingForThread.shift();
    first.call();
    return;
  }
  isCalledNext = true;
  void nextTurn().then(() => {
    isCalledNext = false;
    callNext();
  });
}

/** All of it, or all that is left of it, in one go. */
export function atOnce<T>(work: InSteps<T>): T {
  const since = performance.now();
  try {
    for (;;) {
      const step = work.next();
      if (step.done) return step.value;
    }
  } finally {
    noteHeldSince(since);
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
 * How long work done here may hold the thread before it is given back, all of
 * it that is done in between together, in milliseconds, and how much of a piece
 * is done without a place in the line for it (givingWay). A step is never cut
 * short, so one that takes longer holds the thread for as long as it takes.
 */
export const THREAD_HELD = { atMostMs: 50, outOfLineMs: 25 };

/**
 * The steps of `work` that are done once work here may hold the thread again,
 * after those that wait already: one at least, until they have taken `forMs`
 * with nothing else done in between, or for as long as it may still be held
 * where that is not given. Answers the last of them.
 */
async function goOn<T>(work: InSteps<T>, forMs?: number): Promise<IteratorResult<void, T>> {
  if (waitingForThread.length > 0 || !mayHold(forMs)) {
    await new Promise<void>((call) => {
      waitingForThread.push({ forMs, call });
      if (!mayHold(waitingForThread[0].forMs)) callNext();
    });
  }
  const mayMs = forMs ?? THREAD_HELD.atMostMs - threadHeldMs;
  const since = performance.now();
  try {
    for (;;) {
      const step = work.next();
      if (step.done || performance.now() - since >= mayMs) return step;
    }
  } finally {
    noteHeldSince(since);
    callNext();
  }
}

/**
 * The one long piece of work in this process that is under way, and those
 * waiting for it, by whose campaign they are of. A piece keeps in memory all it
 * has worked out so far, tens of megabytes on the largest map, so the next goes
 * on once it is done, or while it lends the line to somebody who has had less of
 * it: two at most are part done (campaignLine). One that waits keeps the map it
 * was read from, and what the `outOfLineMs` it was given came to, such as half a
 * cast of rays with its grid: megabytes too, so how many may wait is limited
 * (ROOMS in longWork.ts).
 */
const inLine = campaignLine();

/**
 * All of it, with the thread given back to everybody else once work here has
 * held it for THREAD_HELD. What a map of ordinary size takes is done within
 * `outOfLineMs`, and waits for no other piece to be done: or whoever has a few
 * accounts and a map made for it could keep every other table waiting. More
 * than that goes on in the line, one piece after another and the owners of the
 * campaigns by how long it has been theirs; `campaignId` is the campaign it is a
 * piece of. In the line it waits for nothing but the thread and those it lends
 * the line to, as all behind it would wait for that too.
 *
 * That much is done in one go, with nobody else's in between: any number of
 * pieces may be asked for at once, and one that is part done keeps far more than
 * one that is not begun.
 *
 * `beforeLong` is waited for before a long one goes on in the line, and it goes no
 * further where that fails. The server's own work all comes here through longWork.ts, which
 * lets no more wait there than there is room for.
 */
export async function givingWay<T>(work: InSteps<T>, campaignId: string, beforeLong?: () => Promise<void>): Promise<T> {
  const outOfLineMs = Math.min(THREAD_HELD.outOfLineMs, THREAD_HELD.atMostMs);
  if (outOfLineMs > 0) {
    const step = await goOn(work, outOfLineMs);
    if (step.done) return step.value;
  }
  await beforeLong?.();
  return inLine(campaignId, async (lend) => {
    for (;;) {
      const step = await goOn(work);
      if (step.done) return step.value;
      await nextTurn();
      await lend();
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
