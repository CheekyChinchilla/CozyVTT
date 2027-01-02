/**
 * How many pieces of long work may have a map in hand.
 *
 * What a player sees of a lit map is worked out from the map as it was read,
 * one long piece at a time in the whole process (givingWay). A piece keeps the
 * map, and the cast of rays it is in the middle of: megabytes each. Anybody can
 * ask from as many campaigns, or as many members, as they make. So nothing is
 * read before there is a place to read it in, and one that turns out to be long
 * goes on where there is room for it to wait its turn. Any other lets go of all
 * it has read and done, waits for room with nothing in hand, and is begun again.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { ownerOf } from './campaignOwner';
import { givingWay, type InSteps } from './inSteps';
import { NoPlaceInTime, placesFor, type HowMany, type Places } from './places';
import { TURN_KEPT, WAITED_AT_MOST_MS } from './turnQueue';
import { NotInTime, within } from './within';

/** How many long pieces wait, or are under way, at once with a map in hand: of the campaigns one person owns, and in all. */
export const ROOMS: HowMany = { ofOwner: 2, inAll: 2 };
/** How many pieces are read, and done as far as a short one goes, at once besides those: more than are done at a time, as each waits for the database. */
export const READING: HowMany = { ofOwner: 2, inAll: 3 };

const rooms = placesFor(ROOMS);
const reading = placesFor(READING);

/** How many pieces wait with nothing in hand: for a place to be read in, and for room. A test reads it to know that they do. */
export const piecesWaiting = (): number => rooms.waiting() + reading.waiting();

/**
 * How long work of one purpose may take, in milliseconds. `waitMs`: for places,
 * all its waits together, after which it fails with NoPlaceInTime. `workMs`:
 * working it out, with the wait for its turn among other tables' work, before
 * what is not done yet of it is not done at all.
 */
export const LONG_WORK_LIMITS = { waitMs: WAITED_AT_MOST_MS, workMs: 5 * 60_000 };

/**
 * How long a piece keeps its room, in milliseconds, where somebody waits who
 * has less of it: what it has not begun of its work then waits behind them, as
 * one that had no room does. So often and no more: it reads the map again and
 * comes to the same place faster, as sight that was cast is kept for a while
 * (spirit-layer.ts), but not for ever.
 */
export const ROOM_KEPT = { ms: 5_000, givenBackAtMost: 3 };

/** What a piece fails with that has to wait and has no room to: longWork begins it again. */
class NoRoom extends Error {
  constructor() { super('There is no room to wait with what has been read'); }
}

/** What work fails with that is over before it is done: it took too long, or nobody waits for it any more. */
class WorkOver extends NotInTime {
  constructor() { super('It took too long to work this out, so it was left off'); }
}

/** `work`, failing at its next step once it is over. */
function* untilOver<T>(work: InSteps<T>, isOver: () => boolean): InSteps<T> {
  while (!isOver()) {
    const step = work.next();
    if (step.done) return step.value;
    yield;
  }
  throw new WorkOver();
}

/** Does a piece of work with the thread given back now and then to everybody else (givingWay). */
export type WorkOut = <T>(work: InSteps<T>) => Promise<T>;

/** Work of some purpose, and how long has been spent at it and at waiting for its turn, in milliseconds: what is given a time by `within` is not given less for that. */
export interface LongWork {
  /**
   * Do `attempt`, of a campaign: read what is needed, work something out of it,
   * with `workOut` alone, and use what that came to. It is begun again, from its
   * reads, where there was no room for it to wait, so it does nothing before the
   * last of its work that may not be done twice, and keeps nothing of what it read
   * outside of itself; and whoever asks for it holds nothing as large as a map
   * meanwhile, as it may wait long before it begins. It may not begin another in
   * the middle of it, which could wait for a place it has itself. One whose reads
   * never come back fails after TURN_KEPT, and has no place any more. It fails
   * with NoPlaceInTime where none came free (LONG_WORK_LIMITS).
   */
  inRoom<T>(campaignId: string, attempt: (workOut: WorkOut) => Promise<T>): Promise<T>;
  spentMs(): number;
  /** Whoever asked for it waits for it no more: every piece of it has no place from now on, and goes no further than its next step. */
  leaveOff(): void;
}

/** What else decides how work is done. */
export interface LongWorkAsked {
  /** Waited for once there is room, before a long piece goes on: a place in a line (placeIn), for whoever keeps what several pieces come to. */
  beforeLong?: () => Promise<void>;
  /** Whether whoever asked for it has given up on it: it is left off at its next step then. */
  isOver?: () => boolean;
  /** How long it waits for places, where whoever asked can wait for less than LONG_WORK_LIMITS leaves it. */
  waitMs?: number;
}

export function longWork({ beforeLong, isOver: isGivenUp = () => false, waitMs = Infinity }: LongWorkAsked = {}): LongWork {
  let spent = 0;
  let since: number | null = null;
  let waited = 0;
  let isLeftOff = false;
  /** Lets go of what each piece has that is under way. */
  const pieces = new Set<() => void>();
  const spentMs = () => spent + (since === null ? 0 : performance.now() - since);
  const counted = async <T>(work: () => Promise<T>): Promise<T> => {
    since = performance.now();
    try {
      return await work();
    } finally {
      spent = spentMs();
      since = null;
    }
  };
  const placeIn = (places: Places, owner: string) => counted(async () => {
    const asked = performance.now();
    try {
      return await places.wait(owner, Math.min(waitMs, LONG_WORK_LIMITS.waitMs) - waited);
    } finally {
      waited += performance.now() - asked;
    }
  });
  return {
    spentMs,
    leaveOff() {
      isLeftOff = true;
      for (const letGo of pieces) letGo();
    },
    async inRoom<T>(campaignId: string, attempt: (workOut: WorkOut) => Promise<T>): Promise<T> {
      const owner = await ownerOf(campaignId);
      /** Its place to read in, until it has room, and its room, since when. */
      const has: { place: (() => void) | null; room: { giveBack: () => void; since: number } | null } = { place: null, room: null };
      let [isDone, givenBack] = [false, 0];
      const isOver = () => isDone || isLeftOff || isGivenUp();
      const letGo = () => {
        has.place?.();
        has.room?.giveBack();
        [has.place, has.room] = [null, null];
      };
      const take = (giveBack: () => void) => {
        has.room = { giveBack, since: performance.now() };
        has.place?.();
        has.place = null;
      };
      /** Whether it has had its room for long, and somebody who has less waits for one. */
      const isToGiveBack = () => has.room !== null && givenBack < ROOM_KEPT.givenBackAtMost
        && performance.now() - has.room.since >= ROOM_KEPT.ms && rooms.isWantedByOthers(owner);
      const workOut: WorkOut = (work) => counted(async () => {
        if (isToGiveBack()) {
          givenBack += 1;
          throw new NoRoom();
        }
        return givingWay(untilOver(work, isOver), campaignId, async () => {
          if (isOver()) throw new WorkOver();
          if (!has.room) {
            const room = rooms.take(owner);
            if (!room) throw new NoRoom();
            take(room);
          }
          await beforeLong?.();
        });
      });
      // Over before a place is waited for: what it fails with holds, by its stack, all that was in hand.
      const once = async (): Promise<{ made: T } | 'no room'> => {
        try {
          return { made: await attempt(workOut) };
        } catch (error) {
          if (error instanceof NoRoom) return 'no room';
          throw error;
        }
      };
      const begun = async (): Promise<T> => {
        try {
          for (;;) {
            if (!has.room) has.place = await placeIn(reading, owner);
            if (isOver()) throw new WorkOver();
            const outcome = await once();
            if (outcome !== 'no room') return outcome.made;
            letGo();
            take(await placeIn(rooms, owner));
          }
        } finally {
          letGo();
        }
      };
      const before = spentMs();
      pieces.add(letGo);
      try {
        return await within(TURN_KEPT.atMostMs, 'Reading what is worked out', begun(), () => Math.min(spentMs() - before, LONG_WORK_LIMITS.workMs));
      } finally {
        // One that hangs has no place any more either.
        isDone = true;
        pieces.delete(letGo);
        letGo();
      }
    },
  };
}

/** Work of one purpose alone (LongWork's `inRoom`). */
export const inRoom = <T>(campaignId: string, attempt: (workOut: WorkOut) => Promise<T>, waitMs?: number): Promise<T> => longWork({ waitMs }).inRoom(campaignId, attempt);

/** The place that the work this is asked in has (inPlaceToRead). */
export interface PlaceInHand {
  /** Give it back for as long as the work waits for something else, with nothing as large in hand. */
  giveBack(): void;
  /** Take one again, before the work reads on: nothing where it was not given back. Fails with NoPlaceInTime where none came free. */
  takeAgain(waitMs: number): Promise<void>;
}

const inHand = new AsyncLocalStorage<PlaceInHand>();
const NO_PLACE: PlaceInHand = { giveBack: () => undefined, takeAgain: async () => undefined };

/** The place of the work that this is asked in; of anything else, one that is nobody's. */
export const placeInHand = (): PlaceInHand => inHand.getStore() ?? NO_PLACE;

/**
 * Do `work`, which has a character's sheet in hand, or another row that may be
 * as large as a map, in one of the places maps are read in: `owner` is who
 * asked for it. It is done with it in a moment, so it needs no room to wait in;
 * a change in it that waits for a row gives the place back meanwhile
 * (changeThatWaits). It reads nothing as large before, and does not ask for
 * another place in the middle of it. One whose reads never come back has no
 * place any more after TURN_KEPT. Fails with NoPlaceInTime, with nothing begun,
 * where none came free.
 */
export async function inPlaceToRead<T>(owner: string, work: () => Promise<T>, waitMs = LONG_WORK_LIMITS.waitMs): Promise<T> {
  let place: (() => void) | null = null;
  let isDone = false;
  const giveBack = () => { place?.(); place = null; };
  const take = async (ms: number) => {
    const free = await reading.wait(owner, ms);
    const overdue = setTimeout(free, TURN_KEPT.atMostMs);
    place = () => { clearTimeout(overdue); free(); };
    // What was begun in the work and goes on once that is done has no place to take.
    if (isDone) giveBack();
  };
  await take(waitMs);
  try {
    return await inHand.run({ giveBack, takeAgain: async (ms) => { if (place === null && !isDone) await take(ms); } }, work);
  } finally {
    isDone = true;
    giveBack();
  }
}

/**
 * Do `work`, which has as much in hand as all of those places may together, in
 * every one of them. Only imports of a Universal VTT file ask for that, and
 * they are made one at a time, so that no two wait for what the other has.
 * Fails with NoPlaceInTime, with nothing begun, where they did not all come free.
 */
export async function inEveryPlaceToRead<T>(work: () => T, waitMs = LONG_WORK_LIMITS.waitMs): Promise<T> {
  const until = performance.now() + waitMs;
  const has: Array<() => void> = [];
  try {
    // Each asked for as somebody else's, as one owner may not have them all.
    while (has.length < READING.inAll) has.push(await reading.wait(`every place, ${has.length}`, until - performance.now()));
    return work();
  } finally {
    for (const giveBack of has) giveBack();
  }
}

/** Whether work failed for want of a place, with nothing done: whoever asked is to ask again. */
export const isForWantOfPlace = (error: unknown): boolean => error instanceof NoPlaceInTime;
