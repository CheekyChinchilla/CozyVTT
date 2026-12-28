/**
 * How many pieces of long work may wait their turn with a map in hand.
 *
 * What a player sees of a lit map is worked out from the map as it was read,
 * one long piece at a time in the whole process (givingWay). A piece that waits
 * keeps the map, and the cast of rays it is in the middle of: megabytes each.
 * Anybody can ask from as many campaigns, or as many members, as they make, so
 * there is room for so many to wait and no more. Any other lets go of all it has
 * read and done, waits for room with nothing in hand, and is begun again.
 */

import { ownerOf } from './campaignOwner';
import { givingWay, type InSteps } from './inSteps';
import { TURN_KEPT } from './turnQueue';
import { waitingByTurns } from './waitingByTurns';
import { within } from './within';

/** How many long pieces wait, or are under way, at once: of the campaigns one person owns, and in all. */
export const ROOMS = { ofOwner: 2, inAll: 8 };

/** The room each owner's pieces have taken. */
const taken = new Map<string, number>();
const takenBy = (owner: string): number => taken.get(owner) ?? 0;
const takenInAll = (): number => [...taken.values()].reduce((sum, theirs) => sum + theirs, 0);
const waiting = waitingByTurns();

/** Room for a piece of this owner's, if there is any: what gives it back. */
function takeRoom(owner: string): (() => void) | null {
  if (takenBy(owner) >= ROOMS.ofOwner || takenInAll() >= ROOMS.inAll) return null;
  taken.set(owner, takenBy(owner) + 1);
  return () => {
    const left = takenBy(owner) - 1;
    if (left > 0) taken.set(owner, left);
    else taken.delete(owner);
    // Of those with room left for one of theirs, whoever has least of it.
    while (takenInAll() < ROOMS.inAll && waiting.callNext((whose) => (takenBy(whose) < ROOMS.ofOwner ? takenBy(whose) : Infinity)));
  };
}

const roomFor = (owner: string): Promise<() => void> => new Promise((given) => {
  const now = takeRoom(owner);
  if (now) {
    given(now);
    return;
  }
  waiting.add(owner, () => {
    const room = takeRoom(owner);
    if (room) given(room);
  });
});

/** What a piece fails with that has to wait and has no room to: longWork begins it again. */
class NoRoom extends Error {
  constructor(readonly owner: string) { super('There is no room to wait with what has been read'); }
}

/** Does a piece of work with the thread given back now and then to everybody else (givingWay). `campaignId` is the campaign it is of. */
export type WorkOut = <T>(work: InSteps<T>, campaignId: string) => Promise<T>;

/** Work of some purpose, and how long has been spent at it and at waiting for its turn, in milliseconds: what is given a time by `within` is not given less for that. */
export interface LongWork {
  /**
   * Do `attempt`: read what is needed, work something out of it, with
   * `workOut` alone, and use what that came to. It is begun again, from its
   * reads, where there was no room for it to wait, so it does nothing before the
   * last of its work that may not be done twice, and keeps nothing of what it read
   * outside of itself. It may not begin another in the middle of it, which could
   * wait for room it has itself. One whose reads never come back fails after
   * TURN_KEPT, and has no room any more.
   */
  inRoom<T>(attempt: (workOut: WorkOut) => Promise<T>): Promise<T>;
  spentMs(): number;
}

/** `beforeLong` is waited for once there is room, before a long piece goes on: a place in a line (placeIn), for whoever keeps what several pieces come to. */
export function longWork(beforeLong?: () => Promise<void>): LongWork {
  let spent = 0;
  let since: number | null = null;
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
  return {
    spentMs,
    async inRoom<T>(attempt: (workOut: WorkOut) => Promise<T>): Promise<T> {
      const held: { room: (() => void) | null } = { room: null };
      let isOver = false;
      const workOut: WorkOut = (work, campaignId) => counted(async () => {
        if (isOver) throw new Error('It took too long to read what this is worked out from');
        // Asked first, so that nothing half done waits for the answer.
        const owner = await ownerOf(campaignId);
        return givingWay(work, campaignId, async () => {
          held.room ??= takeRoom(owner);
          if (!held.room) throw new NoRoom(owner);
          await beforeLong?.();
        });
      });
      // Over before room is waited for: what it fails with holds, by its stack, all that was in hand.
      const once = async (): Promise<{ made: T } | { noRoomOf: string }> => {
        try {
          return { made: await attempt(workOut) };
        } catch (error) {
          if (error instanceof NoRoom) return { noRoomOf: error.owner };
          throw error;
        }
      };
      const begun = async (): Promise<T> => {
        for (;;) {
          const outcome = await once();
          if ('made' in outcome) return outcome.made;
          held.room = await counted(() => roomFor(outcome.noRoomOf));
        }
      };
      const before = spentMs();
      try {
        return await within(TURN_KEPT.atMostMs, 'Reading what is worked out', begun(), () => spentMs() - before);
      } finally {
        isOver = true;
        held.room?.();
      }
    },
  };
}

/** Work of one purpose alone (LongWork's `inRoom`). */
export const inRoom = <T>(attempt: (workOut: WorkOut) => Promise<T>): Promise<T> => longWork().inRoom(attempt);
