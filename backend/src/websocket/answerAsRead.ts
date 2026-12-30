// ============================================
// The answer to a request for a map
//
// A map's pages are told of it in its turn, and a request for it takes none, so
// what the asker is told while their answer is made is newer than the answer
// and comes before it. Their page would have the older one put it back.
// ============================================

import { LEFT_OFF, unlessGone, type InSteps } from '../utils/inSteps';
import logger from '../utils/logger';
import { inRoom, isForWantOfPlace, type WorkOut } from '../utils/longWork';
import { inMapTurn } from '../utils/mapTokens';
import { NotInTime } from '../utils/within';
import { readOf, tableOf, turnOf, type ToldApart } from './readAgain';

/**
 * Whose request is to be answered, by their user id, for which map of which
 * campaign, and whether they have gone without waiting for it. `mayStill` is
 * whether they are signed in still, asked once the answer is worked out, which
 * can have waited long: it refuses them itself where they are not. A connection
 * is closed when its sign-in ends, and is gone then. `waitLeft` is how much
 * longer they can wait for their answer to be begun, in milliseconds, asked
 * before each wait: for ever, where nothing in front of them gives up.
 */
export interface MapReader { userId: string; campaignId: string; mapId: string; isGone: () => boolean; mayStill?: () => Promise<boolean>; waitLeft?: () => number }

/** Reads made for one answer, at most. The last is made in the map's turn. */
const READS_FOR_AN_ANSWER = 3;

/**
 * `answer` a request for a map with what `work` makes of what was read, done a
 * step at a time (givingWay). It is read again as soon as the asker is told
 * something of the map, and what was worked out of it so far is dropped; and
 * where what was read has no room to wait (longWork.ts), which is no read more.
 *
 * The last time it is read and answered in the map's turn, where nobody is told
 * anything of it meanwhile. Any player can send dozens of changes a second that
 * everybody at the table is told of, such as drawings and doors, and would
 * keep the others' pages from ever loading the map. It comes to that only for
 * one who was told of a change during each read before, so the wait for the turn
 * tells them no more than those did.
 *
 * Returns false where nothing was answered: a read, or the wait for a place to
 * make it in (longWork.ts), took too long, the last read failed, or the
 * campaign's table changed during it. They are to ask again. `read`
 * answers a refusal itself, and then returns null. Nothing is read, worked out
 * or gone on with for one who has gone.
 */
export async function answerAsRead<R, T>(
  { userId, campaignId, mapId, isGone, mayStill, waitLeft = () => Infinity }: MapReader, read: () => Promise<R | null>, work: (read: R) => InSteps<T>, answer: (made: T) => void
): Promise<boolean> {
  /** One read, answered unless something of `holds` was told the asker meanwhile, or the turn it is made in was over. Whether there is nothing left to do for them. */
  const isDoneWith = async (holds: readonly ToldApart[], workOut: WorkOut, isOver = () => false): Promise<boolean> => {
    if (isGone()) return true;
    const made = readOf(holds, userId);
    try {
      const value = await read();
      if (value === null) return true;
      const worked = await workOut(unlessGone(work(value), () => isGone() || made.isOutdated() || isOver()));
      if (worked === LEFT_OFF) return isGone();
      if (mayStill && !(await mayStill())) return true;
      if (made.isOutdated() || isOver()) return isGone();
      answer(worked);
      return true;
    } finally {
      made.over();
    }
  };
  let reads = 1;
  try {
    for (; reads < READS_FOR_AN_ANSWER; reads += 1) {
      if (await inRoom(campaignId, (workOut) => isDoneWith([tableOf(campaignId), turnOf(mapId)], workOut), waitLeft())) return true;
    }
    return await inMapTurn(campaignId, mapId, (turn) => isDoneWith([tableOf(campaignId)], turn.workOut, () => turn.over), waitLeft());
  } catch (err) {
    if (reads < READS_FOR_AN_ANSWER && !(err instanceof NotInTime || isForWantOfPlace(err))) throw err;
    logger.warn('A map that was asked for could not be read', { err, mapId });
    return false;
  }
}
