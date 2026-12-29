// ============================================
// Changes that wait for a row someone else has
//
// The deletion of a campaign has the campaign's row, its maps' and its files'
// until it is made, and an update of a game system the maps it changes. A
// change that waited for one of them in the database kept a connection until
// then, and the server has ten: ten such requests, and nobody else was
// answered. So a change asks for what it needs for a moment only. Where
// someone has it the change is undone and gives its connection back, and it is
// made again from its start after a pause, up to one limit for all of it.
//
// What waits is in this process's memory, and one member can send many changes
// a second. So one sender may have so many waiting, and all of them together so
// many (WAITING_AT_ONCE); one past that is refused, having changed nothing.
// Where all the places are taken whoever has the most waiting gives up their
// latest for one who has fewer, so a few accounts keep nobody else out.
// They ask again by turns, sender after sender (utils/waitingRoom.ts). A change
// that waits keeps all that its caller has a name for, so a caller has ids and
// what is to be changed there, as its schema made it: no row it has read, and
// nothing of the body or the message as it came. How much memory that takes is
// counted (utils/keptMeanwhile.ts), and has limits of its own. One that is made
// in one of the places maps are read in (inPlaceToRead) gives that back while it
// waits, and has one again each time it asks: there are three, and a few
// changes that wait would keep every table from its maps.
//
// A change is given its limit here and nowhere else, so none can be without
// one: the client gives up on a transaction that has run out of time, but the
// database would go on waiting for the lock in it.
//
// A restore replaces the whole database, and a change asked of the one before
// is not made on it: each attempt asks whether it still is the one that the
// change's request or event came to (services/restoreState.ts), as it begins
// and once its work is done. A statement that waits for a table while that is
// replaced goes on in the restored one, and nothing is replaced under a change
// that has a lock already.
// ============================================

import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { errorMessage, lockWaitRanOut, noConnectionInTime } from '../utils/errors';
import { databaseCameTo, keptWhileItWaits } from '../utils/keptMeanwhile';
import logger from '../utils/logger';
import { inSerializableTransaction, isSerializationFailure } from '../utils/serializable';
import { isForWantOfPlace, placeInHand } from '../utils/longWork';
import type { TurnQueue } from '../utils/turnQueue';
import { UNDER_WAY } from '../utils/underWay';
import { by, createWaitingRoom, TooManyWaiting, type WaitingRoom } from '../utils/waitingRoom';
import { databaseReplacedSince, RESTORING_MESSAGE } from './restoreState';

/**
 * What a change does. From `waitForTheRest` on it waits in the database, on its
 * connection, for each lock as long as it says there, or as long as the change
 * has left, and is not begun again where that runs out. That is for a change
 * that has the rows others keep for long by then: one that somebody has for a
 * moment does not send it back to its start.
 */
type Change<T> = (tx: Prisma.TransactionClient, waitForTheRest: (ms?: number) => Promise<void>) => Promise<T>;

/**
 * How long a change of a request's may take. `timeout`: how long it goes on
 * asking for what someone else has. `maxWait`: how long it waits for a
 * connection each time it asks. `workMs`: what it is given at least once it
 * asks, however little of its time is left.
 *
 * Its sender is answered inside the 30 seconds the page waits for an answer,
 * and the 60 the bundled proxy does (longestChange, keepInStep.test.ts), so
 * nothing is changed after they were told that the server did not answer.
 */
export const WAITING_TRANSACTION = { maxWait: 5_000, timeout: 18_000, workMs: 5_000 };

/**
 * How a change asks for a row someone has. `askMs`: how long it waits in the
 * database for each lock, which covers the changes that take a moment.
 * `firstPauseMs`: before it asks again, twice as long each time up to
 * `longestPauseMs`. `turnMs`: how long one that asks again may keep the others
 * that wait from asking, which is longer than it asks for its locks. A test
 * makes the first long, to have each change keep its connection while it waits.
 */
export const ASKING = { askMs: 20, firstPauseMs: 25, longestPauseMs: 1_000, turnMs: 100 };

/** Thrown in a change that found, without waiting, that someone has a row it needs. It is made again like one that waited for it. */
export class RowHeld extends Error {
  constructor() {
    super('Someone else has a row this change needs');
  }
}

/** A change that gave up: someone had what it needs for all the time it may take. Nothing of it was made. */
export class WaitedTooLong extends Error {
  constructor(message = 'A change waited as long as it may for what someone else has') {
    super(message);
  }
}

/** A change that a restore overtook: the database it was asked of has been replaced, or is just now. Nothing of it was made. */
export class DatabaseReplaced extends WaitedTooLong {
  constructor() {
    super('A restore replaced the database this change was asked of');
  }
}

/** A change that had no connection to the database in the time it could wait for one. Nothing of it was made. */
export class NoConnectionForIt extends WaitedTooLong {
  constructor() {
    super('A change had no connection to the database in the time it could wait for one');
  }
}

/** Whether a restore has replaced the database that the request or the event this is asked in came to, or is doing so now. For what goes on once its change is made. */
export const aRestoreOvertook = (): boolean => databaseReplacedSince(databaseCameTo());

const refuseWhereReplacedSince = (came: number): void => {
  if (databaseReplacedSince(came)) throw new DatabaseReplaced();
};
/** For a change made another way than changeThatWaits. Asked last in its transaction, once it has waited for all it waits for; before anything that the restored database would answer otherwise, such as who is an administrator. */
export const refuseWhereARestoreOvertook = (): void => { refuseWhereReplacedSince(databaseCameTo()); };

/** What is thrown for a change that gave up, once it is in the server's log. */
export const gaveUp = (why: string): WaitedTooLong => {
  logger.warn('A change gave up on what someone else has', { why });
  return new WaitedTooLong();
};

/**
 * How much memory the changes that wait may keep, in bytes: one sender's, and
 * everyone's. As much as all that is under way may (utils/underWay.ts), which
 * most of them count in as well: these limits are for what does not, a change
 * that goes on waiting once its request is answered and what one reads out of
 * a file it sent (keepsToo).
 */
export const KEPT_AT_ONCE = { eachBytes: UNDER_WAY.ofOne, allBytes: UNDER_WAY.inAll };

/**
 * How many changes may wait at once: of one sender, and of all of them, shared
 * out evenly where more would. One who changes things by hand has a few
 * waiting at most.
 */
export const WAITING_AT_ONCE = { each: 20, all: 100, ...KEPT_AT_ONCE };

const waitingRoom = createWaitingRoom(WAITING_AT_ONCE);
/** How many changes in this process wait for someone to let a row go. A test reads it to know a change has met one that is held. */
export const changesWaiting = (): number => waitingRoom.waiting();
/** How many bytes those changes keep. A test reads it to know that what a request brought is counted. */
export const bytesWaiting = (): number => waitingRoom.bytes();

/** What is counted for a change that names no sender. */
const NOBODY = 'nobody';
/**
 * The sender of what the server does by itself for a campaign or an account, so
 * that it neither uses up a member's places nor is refused for them. For
 * neither a map nor a file: one member has any number of those, and as many
 * senders would keep out everyone else. What the server does there once a
 * member has changed something is counted as that member's.
 */
export const theServerFor = (id: string): string => `server:${id}`;

/**
 * Run `attempt` until it does not fail as `isHeld` says, or until there is no
 * time for another before `until`: then its last failure is thrown. It holds
 * nothing in between, and is one of `sender`'s changes that wait, of which
 * there may be so many (WAITING_AT_ONCE). `pauseMs` is how long each pause is.
 * Throws DatabaseReplaced where a restore overtook it.
 */
export async function untilFree<T>(
  sender: string | undefined,
  attempt: () => Promise<T>,
  { until, isHeld, pauseMs }: { until: number; isHeld: (error: unknown) => boolean; pauseMs: number },
): Promise<T> {
  const came = databaseCameTo();
  const place = waitingRoom.enter(sender ?? NOBODY, undefined, false, keptWhileItWaits());
  try {
    for (;;) {
      try {
        refuseWhereReplacedSince(came);
        return await attempt();
      } catch (error) {
        if (!isHeld(error) || Date.now() + pauseMs > until) throw error;
        place.waits();
        await place.pause(pauseMs);
      }
    }
  } finally {
    place.leave();
  }
}

/** Wait `ms` at most for each lock the transaction takes from here on. */
export const waitAtMost = async (tx: Prisma.TransactionClient, ms: number): Promise<void> => {
  await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${Math.max(1, Math.ceil(ms))}ms'`);
};

/** Ask for each lock the transaction takes from here on for a moment only, as a change does from its start. */
export const askBriefly = (tx: Prisma.TransactionClient): Promise<void> => waitAtMost(tx, ASKING.askMs);

/** Make an attempt in a turn of its own: those that ask again do it one after another, so that however many wait, they have one connection between them. */
async function inTurn<T>(release: () => void, attempt: () => Promise<T>): Promise<T> {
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
  workMs?: number;
  /** Changes of one sender that name the same line are made in the order they came. Any others are made in the order their rows come free. */
  line?: string;
  /** Never refused for how many wait: for what puts right something already done, of which there is one at a time for each thing done. */
  neverRefused?: true;
  /** When it gives up, for one of several changes with one limit between them. One whose time is over before it begins is not tried. */
  until?: number;
  /** It ends with something that no transaction undoes, such as beginning a restore or putting a file in place, so it is not asked once that is done whether a restore overtook it. */
  notUndone?: true;
  /** Each attempt is a serializable transaction (utils/serializable.ts), which has its own way with one refused for overlapping another. */
  serializable?: true;
}

/** The longest that a change takes: one that asks as its time runs out is still given a connection, and time for its work. */
export const longestChange = ({ maxWait, timeout, workMs }: { maxWait: number; timeout: number; workMs: number } = WAITING_TRANSACTION): number => timeout + maxWait + workMs;

/**
 * What a change that an event of the live table asks for is given: whoever
 * sent it watches for what it does, and one made long after would surprise the
 * table. The page gives up on an answer after ten seconds.
 */
export const LIVE_CHANGE = { maxWait: 2_000, timeout: 5_000, workMs: 2_000 };

/** What a change of a request is given that one with LIVE_CHANGE's time follows, such as the stamp of a sign-in after its backup code is spent: the page waits as long for the two as for one. */
export const beforeALiveChange = (): typeof WAITING_TRANSACTION => ({ ...WAITING_TRANSACTION, timeout: WAITING_TRANSACTION.timeout - longestChange(LIVE_CHANGE) });

/**
 * Make a change of `sender`'s that may need a row someone else has for long.
 * It holds no connection while it waits, and no place to read in, and is run
 * again from its start, so it does nothing but what its transaction undoes. Throws WaitedTooLong where
 * it is not made in the time it has, DatabaseReplaced where a restore overtook
 * it, NoConnectionForIt where it had no connection, and TooManyWaiting where too
 * many wait already.
 */
export async function changeThatWaits<T>(sender: string | undefined, change: Change<T>, time: TimeToWait = {}): Promise<T> {
  const { maxWait = WAITING_TRANSACTION.maxWait, timeout = WAITING_TRANSACTION.timeout, workMs = WAITING_TRANSACTION.workMs } = time;
  const until = time.until ?? Date.now() + timeout;
  const left = () => until - Date.now();
  const came = databaseCameTo();
  let begun = false;
  const attempt = (): Promise<T> => {
    const asked = async (tx: Prisma.TransactionClient): Promise<T> => {
      await waitAtMost(tx, Math.min(ASKING.askMs, left()));
      // Once it has its connection: a load that begins after this meets the locks of the change, or the change those of the load.
      refuseWhereReplacedSince(came);
      const made = await change(tx, (ms = left()) => { begun = true; return waitAtMost(tx, ms); });
      if (!time.notUndone) refuseWhereReplacedSince(came);
      return made;
    };
    const limits = { maxWait, timeout: Math.max(workMs, left()) };
    return time.serializable ? inSerializableTransaction(asked, limits) : prisma.$transaction(asked, limits);
  };
  const isHeld = (error: unknown) => error instanceof RowHeld || (lockWaitRanOut(error) && !(time.serializable && isSerializationFailure(error)));

  const place = waitingRoom.enter(sender ?? NOBODY, time.line, time.neverRefused, keptWhileItWaits());
  const toRead = placeInHand();
  const inPlace = async (work: () => Promise<T>): Promise<T> => {
    await toRead.takeAgain(left()).catch((error: unknown) => {
      throw isForWantOfPlace(error) ? gaveUp('There was no place to read in for it') : error;
    });
    return work();
  };
  try {
    if (time.line !== undefined) toRead.giveBack();
    if (!(await place.first(until))) throw gaveUp('Those before it had not been made');
    if (left() <= 0 && time.until !== undefined && !time.neverRefused) throw gaveUp('What came before it took all its time');
    for (let nth = 0; ; nth += 1) {
      try {
        if (nth === 0) return await inPlace(attempt);
        const release = await place.turn(until);
        if (release === null) throw gaveUp('It was not its turn in time');
        return await inTurn(release, () => inPlace(attempt));
      } catch (error) {
        if (noConnectionInTime(error)) {
          logger.warn('A change gave up on a connection to the database', { why: errorMessage(error) });
          throw new NoConnectionForIt();
        }
        if (!isHeld(error)) throw error;
        if (begun) throw gaveUp(errorMessage(error) ?? 'Someone else has a row it came to');
        // Not all at once, where many wait for one row.
        const pause = Math.min(ASKING.longestPauseMs, ASKING.firstPauseMs * 2 ** nth) * (0.75 + Math.random() / 4);
        if (Date.now() + pause > until) throw gaveUp(errorMessage(error) ?? 'Someone else has a row it needs');
        place.waits();
        toRead.giveBack();
        await place.pause(pause);
      }
    }
  } finally {
    place.leave();
  }
}

/**
 * A turn at what one change has at a time, such as a file, as one of
 * `sender`'s changes that wait and no longer than `until`. Those who wait for
 * it have it in the order they came, but for one with many there and the GM,
 * who `goesAhead` (utils/turnQueue.ts). Returns what gives the turn back.
 * Throws WaitedTooLong where it had none by then, and TooManyWaiting where too
 * many wait already, in `room` where they are counted apart from the rest.
 */
export async function turnThatIsWaitedFor(
  sender: string | undefined, turns: TurnQueue, key: string, until: number, { room = waitingRoom, goesAhead = false }: { room?: WaitingRoom; goesAhead?: boolean } = {},
): Promise<() => void> {
  const place = room.enter(sender ?? NOBODY, undefined, false, keptWhileItWaits());
  try {
    if (turns.isTaken(key)) place.waits();
    const asked = turns.askFor(key, sender, goesAhead);
    const release = await place.unlessItGivesWay(by(until, asked.turn, null)).catch((error: unknown) => { asked.giveUp(); throw error; });
    if (release !== null) return release;
    asked.giveUp();
    throw gaveUp('It was not its turn in time');
  } finally {
    place.leave();
  }
}

/** How long a change may keep its turn beyond what it is given, for its transaction to be undone and say so. */
export const IN_TURN = { endMs: 5_000 };

/**
 * Make a change of `sender`'s in its turn at what one change has at a time,
 * such as a campaign's row: many sent together ask for it one after another,
 * in the order they came, and those in the line hold no connection. The turn
 * and what the change needs have one limit between them. The turn goes on
 * once that is over, whatever became of the change, so a query that never
 * comes back holds up the others for a while and not until the server
 * restarts. `change` makes no other change of the same key: it would wait for
 * its own turn.
 */
export async function changeInTurn<T>(
  sender: string | undefined, turns: TurnQueue, key: string, change: Change<T>, { maxWait, timeout, workMs }: Required<Pick<TimeToWait, 'maxWait' | 'timeout' | 'workMs'>> = WAITING_TRANSACTION,
): Promise<T> {
  const until = Date.now() + timeout;
  const release = await turnThatIsWaitedFor(sender, turns, key, until);
  try {
    const making = changeThatWaits(sender, change, { maxWait, workMs, until }).then((what) => ({ what }));
    const made = await by(until + maxWait + workMs + IN_TURN.endMs, making, null);
    if (made === null) throw new Error('A change was still being made when its turn was over');
    return made.what;
  } finally {
    release();
  }
}

/** What the one who sent a change is told where it was not made for what it had to wait for. Each says that nothing was changed, which is so: the change was undone, or never begun. */
export const NOT_MADE = {
  yours: 'You have too many changes waiting already. This one was not made: try again in a moment.',
  everyones: 'The server has too many changes waiting already. This one was not made: try again in a moment.',
  tooLarge: 'This change is too large to wait for others just now, so it was not made. Try again in a moment.',
  tooLong: 'Someone else is changing this, so your change was not made. Try again in a moment.',
  noConnection: 'The server is busy with other requests, so your change was not made. Try again in a moment.',
} as const;

/** What an event answers whose change could not wait, or waited too long; null for any other error. */
export function notMade(error: unknown): string | null {
  if (error instanceof TooManyWaiting) return NOT_MADE[error.limit];
  if (error instanceof DatabaseReplaced) return RESTORING_MESSAGE;
  if (error instanceof NoConnectionForIt) return NOT_MADE.noConnection;
  return error instanceof WaitedTooLong ? NOT_MADE.tooLong : null;
}

/** What a route answers whose change could not wait, or waited too long; null for any other error. */
export function notMadeAnswer(error: unknown): { status: number; error: string; message: string } | null {
  const message = notMade(error);
  if (message === null) return null;
  return message === NOT_MADE.yours
    ? { status: 429, error: 'Too Many Requests', message }
    : { status: 503, error: 'Service Unavailable', message };
}
