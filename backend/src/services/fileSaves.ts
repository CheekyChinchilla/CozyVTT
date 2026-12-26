// ============================================
// Saves over a stored file, one at a time for each file
//
// A save of a document or a drawn picture replaces the file and changes its
// row, and the two go together: of two saves at once, one's file could stand
// beside the other's size. So they take turns, each file's by the asset's id.
// The disk may never answer, as a network folder that is gone does not, so a
// save that takes too long gives its turn back, and puts nothing in the
// file's place after that.
// ============================================

import type { WrittenBeside } from '../utils/fileUtils';
import logger from '../utils/logger';
import { within } from '../utils/mapTokens';
import { createTurnQueue } from '../utils/turnQueue';
import { WAITING_TRANSACTION } from './gmNow';

/**
 * How long a save may keep its file's turn, under four minutes in all: less
 * than the proxy waits for an answer.
 *
 * `writeMs`: to write the new file, whose size the upload limits hold down.
 * `changeMs`: for everything else, which is the change's transaction at its
 * longest and a little more, for it to be undone and say so. `tidyMs`: what
 * the answer then waits for the removal of what was written and not wanted.
 */
export const FILE_SAVE_LIMITS = {
  writeMs: 60_000,
  changeMs: WAITING_TRANSACTION.maxWait + WAITING_TRANSACTION.timeout + 5_000,
  tidyMs: 2_000,
};

const turns = createTurnQueue();

/** How many saves of a file are waiting their turn, not counting the one under way. A test reads it to know a save has arrived. */
export const fileSavesWaitingFor = (assetId: string): number => turns.waitingFor(assetId);

/** A save's turn at its file. */
export interface FileTurn {
  /** What `writing` writes beside the file, or a failure once that takes too long. It is removed at the end of the turn where it was not put in place. */
  written(writing: Promise<WrittenBeside>): Promise<Pick<WrittenBeside, 'size' | 'place'>>;
}

/** Run `save` in the file's turn. A save that takes longer than FILE_SAVE_LIMITS fails, and the next has its turn. */
export async function saveInTurn<T>(assetId: string, save: (turn: FileTurn) => Promise<T>): Promise<T> {
  const release = await turns.turnFor(assetId);
  const { writeMs, changeMs, tidyMs } = FILE_SAVE_LIMITS;
  const writings: Promise<WrittenBeside>[] = [];
  let over = false;
  const turn: FileTurn = {
    async written(writing) {
      writings.push(writing);
      const { size, place } = await within(writeMs, 'Writing a file', writing);
      return {
        size,
        place: async () => {
          // A newer save may have the file by now.
          if (over) throw new Error('The save took too long, and gave its turn back');
          await place();
        },
      };
    },
  };
  try {
    return await within(writeMs + changeMs, 'Saving a file', save(turn));
  } finally {
    over = true;
    release();
    // One the disk is still writing is removed when it is written, whenever that is.
    const removed = Promise.all(writings.map((writing) => writing.then((file) => file.discard(), () => undefined)));
    await within(tidyMs, 'Removing what a save wrote', removed).catch((error: unknown) => {
      logger.warn('What a save wrote beside a file is not removed yet', { err: error });
    });
  }
}
