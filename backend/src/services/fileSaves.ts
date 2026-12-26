// ============================================
// Saves over a stored file, one at a time for each file
//
// A save of a document or a drawn picture replaces the file and changes its
// row, and the two go together: of two saves at once, one's file could stand
// beside the other's size. So they take turns, each file's by the asset's id.
// The disk may never answer, as a network folder that is gone does not, so a
// save that takes too long gives its turn back, and puts nothing in the
// file's place after that. Only a rename already asked for cannot be taken
// back: on a folder that returns it can still land.
// ============================================

import type { WrittenBeside } from '../utils/fileUtils';
import logger from '../utils/logger';
import { within } from '../utils/mapTokens';
import { createTurnQueue } from '../utils/turnQueue';
import { longestFor } from './changeThatWaits';

/**
 * How long a save may keep its file's turn.
 *
 * `writeMs`: for all the disk does before the change: the new file, whose
 * size the upload limits hold down, and a picture's thumbnail. A save the
 * disk stops is answered inside the 60 seconds the bundled proxy waits for an
 * answer (keepInStep.test.ts), unless it waited for its turn as well.
 * `changeMs`: for everything else, and a little more, for it to be undone and
 * say so: long past what the proxy waits, as every change that waits for a row
 * may be. A document's save makes two changes (savingText), and a third where
 * the second is lost once its text is in place (keepWhatIsThere). They have one
 * limit between them, so a save never outlives its turn. `tidyMs`: what the
 * answer waits for each removal of what was not wanted.
 */
export const FILE_SAVE_LIMITS = {
  writeMs: 45_000,
  changeMs: longestFor(3) + 5_000,
  tidyMs: 2_000,
};

const turns = createTurnQueue();

/** How many saves of a file are waiting their turn, not counting the one under way. A test reads it to know a save has arrived. */
export const fileSavesWaitingFor = (assetId: string): number => turns.waitingFor(assetId);

/** What a save wrote beside its file. */
export interface FileWritten extends Pick<WrittenBeside, 'size' | 'place'> {
  /** Whether it is in the file's place. */
  readonly placed: boolean;
}

/** A save's turn at its file. */
export interface FileTurn {
  /** What `work` of the disk comes to, or a failure once the turn's work of the disk takes too long together. */
  onDisk<T>(work: Promise<T>): Promise<T>;
  /** What `writing` writes beside the file, as onDisk. It is removed at the end of the turn where it was not put in place. */
  written(writing: Promise<WrittenBeside>): Promise<FileWritten>;
}

/** Run `save` in the file's turn. A save that takes longer than FILE_SAVE_LIMITS fails, and the next has its turn. */
export async function saveInTurn<T>(assetId: string, save: (turn: FileTurn) => Promise<T>): Promise<T> {
  const release = await turns.turnFor(assetId);
  const { writeMs, changeMs, tidyMs } = FILE_SAVE_LIMITS;
  const writings: Promise<WrittenBeside>[] = [];
  let over = false;
  let diskUntil: number | undefined;
  const turn: FileTurn = {
    onDisk(work) {
      diskUntil ??= Date.now() + writeMs;
      return within(Math.max(0, diskUntil - Date.now()), 'Writing a file', work);
    },
    async written(writing) {
      writings.push(writing);
      const { size, place } = await turn.onDisk(writing);
      let placed = false;
      return {
        size,
        get placed() { return placed; },
        place: async () => {
          // A newer save may have the file by now.
          if (over) throw new Error('The save took too long, and gave its turn back');
          await place();
          placed = true;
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
