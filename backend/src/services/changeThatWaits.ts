// ============================================
// Changes that wait for a row someone else has
//
// The deletion of a campaign has the campaign's row and its files' for as
// long as it takes. A change that waited for one of them in the database kept
// a connection until then, and the server has ten: ten such requests, and
// nobody else was answered. So a change asks for what it needs for a moment
// only. Where someone has it the change is undone and gives its connection
// back, and it is made again from its start after a pause, up to one limit
// for all of it.
//
// A change is given its limit here and nowhere else, so none can be without
// one: the client gives up on a transaction that has run out of time, but the
// database would go on waiting for the lock in it.
// ============================================

import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { errorMessage, lockWaitRanOut } from '../utils/errors';
import logger from '../utils/logger';
import { inSerializableTransaction, isSerializationFailure } from '../utils/serializable';
import { createTurnQueue } from '../utils/turnQueue';

/**
 * What a change does. From `waitForTheRest` on it waits in the database, on its
 * connection, for as long as it has left. That is for a deletion, whose work is
 * long: once it has the rows that others keep for long, one that somebody has
 * for a moment does not send it back to its start.
 */
type Change<T> = (tx: Prisma.TransactionClient, waitForTheRest: () => Promise<void>) => Promise<T>;

/** How long the deletion of a campaign may take: a large one's cascade is a long write. */
export const CAMPAIGN_DELETION_TIMEOUT_MS = 120_000;

/**
 * How long a change here may wait for a connection, and how long it may take
 * in all. These were single statements once, which waited as long as they had
 * to, so a change is given longer than anything it may wait for is held: the
 * deletion of a campaign holds its rows the longest.
 */
export const WAITING_TRANSACTION = { maxWait: 10_000, timeout: CAMPAIGN_DELETION_TIMEOUT_MS + 30_000 };

/**
 * How a change asks for a row someone has. `askMs`: how long it waits in the
 * database for each lock, which covers the changes that take a moment.
 * `firstPauseMs`: before it asks again, twice as long each time up to
 * `longestPauseMs`. `turnMs`: how long one that asks again may keep the others
 * that wait from asking, which is longer than it asks for its locks. `workMs`:
 * what it is given at least once it asks, however little of its time is left.
 */
const ASKING = { askMs: 20, firstPauseMs: 25, longestPauseMs: 1_000, turnMs: 100, workMs: 5_000 };

/** Thrown in a change that found, without waiting, that someone has a row it needs. It is made again like one that waited for it. */
export class RowHeld extends Error {
  constructor() {
    super('Someone else has a row this change needs');
  }
}

/** A change that gave up: someone had what it needs for all the time it may take. Nothing of it was made. */
export class WaitedTooLong extends Error {
  constructor(ms: number) {
    super(`A change waited ${ms / 1000} seconds for what someone else has`);
  }
}

/** Counts what waits outside the database, holding nothing. */
export interface Waiting {
  count: number;
}

/**
 * Run `attempt` until it does not fail as `isHeld` says, or until there is no
 * time for another before `until`: then its last failure is thrown. It holds
 * nothing in between. `pauseMs` is how long each pause is, by its number.
 */
export async function untilFree<T>(
  attempt: (nth: number) => Promise<T>,
  { until, isHeld, pauseMs, waiting }: { until: number; isHeld: (error: unknown) => boolean; pauseMs: (nth: number) => number; waiting: Waiting },
): Promise<T> {
  let waits = false;
  try {
    for (let nth = 0; ; nth += 1) {
      try {
        return await attempt(nth);
      } catch (error) {
        const pause = pauseMs(nth);
        if (!isHeld(error) || Date.now() + pause > until) throw error;
        if (!waits) {
          waits = true;
          waiting.count += 1;
        }
        await new Promise((resolve) => { setTimeout(resolve, pause); });
      }
    }
  } finally {
    if (waits) waiting.count -= 1;
  }
}

const waiting: Waiting = { count: 0 };
/** How many changes in this process wait for someone to let a row go. A test reads it to know a change has met one that is held. */
export const changesWaiting = (): number => waiting.count;

/** Wait `ms` at most for each lock the transaction takes from here on. */
const waitAtMost = async (tx: Prisma.TransactionClient, ms: number): Promise<void> => {
  await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${Math.max(1, Math.ceil(ms))}ms'`);
};

/** Those that ask again do it one after another, so that however many wait, they have one connection between them. */
const askingAgain = createTurnQueue();
async function inTurn<T>(attempt: () => Promise<T>): Promise<T> {
  const release = await askingAgain.turnFor('');
  // One that has what it needs by then keeps nobody from asking.
  const timer = setTimeout(release, ASKING.turnMs);
  try {
    return await attempt();
  } finally {
    clearTimeout(timer);
    release();
  }
}

/** What a change that waits is given, where that is not WAITING_TRANSACTION. */
export interface TimeToWait {
  maxWait?: number;
  timeout?: number;
  /** When it gives up, for one of several changes with one limit between them. */
  until?: number;
  /** Each attempt is a serializable transaction (utils/serializable.ts), which has its own way with one refused for overlapping another. */
  serializable?: true;
}

/** The longest that `changes` changes take one after another with one `until` between them: each is made once more after it, where nobody has what it needs. */
export const longestFor = (changes: number): number => WAITING_TRANSACTION.timeout + changes * (WAITING_TRANSACTION.maxWait + ASKING.workMs);

/**
 * Make a change that may need a row someone else has for long. It holds no
 * connection while it waits, and is run again from its start, so it does
 * nothing but what its transaction undoes. Throws WaitedTooLong where it is
 * not made in the time it has.
 */
export async function changeThatWaits<T>(change: Change<T>, time: TimeToWait = {}): Promise<T> {
  const { maxWait = WAITING_TRANSACTION.maxWait, timeout = WAITING_TRANSACTION.timeout } = time;
  const until = time.until ?? Date.now() + timeout;
  const left = () => until - Date.now();
  const attempt = (): Promise<T> => {
    const asked = async (tx: Prisma.TransactionClient): Promise<T> => {
      await waitAtMost(tx, Math.min(ASKING.askMs, left()));
      return change(tx, () => waitAtMost(tx, left()));
    };
    const limits = { maxWait, timeout: Math.max(ASKING.workMs, left()) };
    return time.serializable ? inSerializableTransaction(asked, limits) : prisma.$transaction(asked, limits);
  };
  const isHeld = (error: unknown) => error instanceof RowHeld || (lockWaitRanOut(error) && !(time.serializable && isSerializationFailure(error)));
  try {
    return await untilFree((nth) => (nth === 0 ? attempt() : inTurn(attempt)), {
      until,
      isHeld,
      // Not all at once, where many wait for one row.
      pauseMs: (nth) => Math.min(ASKING.longestPauseMs, ASKING.firstPauseMs * 2 ** nth) * (0.75 + Math.random() / 4),
      waiting,
    });
  } catch (error) {
    if (!isHeld(error)) throw error;
    logger.warn('A change gave up on a row someone else has', { why: errorMessage(error) });
    throw new WaitedTooLong(timeout);
  }
}

/** Make a change that waits in the database, on its connection, for each lock as long as WAITING_TRANSACTION says and no longer. For one of which few can wait at once. */
export function changeWaitingInside<T>(change: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await waitAtMost(tx, WAITING_TRANSACTION.timeout);
    return change(tx);
  }, WAITING_TRANSACTION);
}
