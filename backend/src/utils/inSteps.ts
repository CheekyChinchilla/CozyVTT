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

const isHeldLongEnough = () => threadHeldMs > 0 && threadHeldMs >= THREAD_HELD.atMostMs;

/** Pieces that wait until work here may hold the thread again, in the order they came: a long one that goes on and on would be ahead of a short one each time. */
const waitingForThread: Array<() => void> = [];
let isCalledNext = false;

/** Lets the first of them go on: at once where there is any of a hold left, or else after everything else that waits. */
function callNext(): void {
  if (!isHeldLongEnough()) {
    waitingForThread.shift()?.();
  } else if (waitingForThread.length > 0 && !isCalledNext) {
    isCalledNext = true;
    void nextTurn().then(() => {
      isCalledNext = false;
      callNext();
    });
  }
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
 * after those that wait already: until they have taken `forMs`, or as long as
 * it may still be held for, and one at least. Answers the last of them, and
 * how long they held it.
 */
async function goOn<T>(work: InSteps<T>, forMs = Infinity): Promise<{ step: IteratorResult<void, T>; heldMs: number }> {
  if (waitingForThread.length > 0 || isHeldLongEnough()) {
    await new Promise<void>((called) => {
      waitingForThread.push(called);
      if (isHeldLongEnough()) callNext();
    });
  }
  const mayMs = Math.min(forMs, THREAD_HELD.atMostMs - threadHeldMs);
  const since = performance.now();
  try {
    for (;;) {
      const step = work.next();
      const heldMs = performance.now() - since;
      if (step.done || heldMs >= mayMs) return { step, heldMs };
    }
  } finally {
    noteHeldSince(since);
    callNext();
  }
}

/**
 * The one long piece of work in this process that is under way, and those
 * waiting for it, by whose campaign they are of. A piece keeps in memory all it has worked out so
 * far, tens of megabytes on the largest map, so the next goes on once it is
 * done. One that waits keeps the map it was read from, and what the
 * `outOfLineMs` it was given came to.
 */
const inLine = campaignLine();

/**
 * All of it, with the thread given back to everybody else once work here has
 * held it for THREAD_HELD. What a map of ordinary size takes is done within
 * `outOfLineMs`, and waits for no other piece to be done: or whoever has a few
 * accounts and a map made for it could keep every other table waiting. More
 * than that goes on in the line, one piece after another and the owners of the
 * campaigns by turns; `campaignId` is the campaign it is a piece of. In the
 * line it waits for nothing but the thread, as all behind it would wait for
 * that too.
 *
 * Whoever asks has one piece here at a time, or as many maps as they asked for
 * would be held at once: a map's pages are told in its turn, and a member's
 * requests are answered one after another (middleware/oneAfterAnother.ts).
 *
 * `beforeLong` is waited for before a long one goes on in the line: a place in
 * another (placeIn), for whoever keeps what several pieces come to.
 */
export async function givingWay<T>(work: InSteps<T>, campaignId: string, beforeLong?: () => Promise<void>): Promise<T> {
  // Counted by its own steps: it may begin when others have had most of a hold.
  for (let leftMs = Math.min(THREAD_HELD.outOfLineMs, THREAD_HELD.atMostMs); leftMs > 0;) {
    const { step, heldMs } = await goOn(work, leftMs);
    if (step.done) return step.value;
    leftMs -= heldMs;
  }
  await beforeLong?.();
  return inLine(campaignId, async () => {
    for (;;) {
      const { step } = await goOn(work);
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
