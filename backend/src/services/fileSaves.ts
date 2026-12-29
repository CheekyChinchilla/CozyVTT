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
import { THUMBNAILS } from '../utils/thumbnails';
import { within } from '../utils/within';
import { createTurnQueue } from '../utils/turnQueue';
import { longestChange, turnThatIsWaitedFor } from './changeThatWaits';

/**
 * How long a save may take, which is answered inside the 60 seconds the
 * bundled proxy waits (longestSave, keepInStep.test.ts).
 *
 * `timeout`: for everything it waits for together: its turn, the disk, which
 * writes the new file and a picture's thumbnail, and whoever has a row.
 * `maxWait` and `workMs`: what each of its changes is given even so, as
 * WAITING_TRANSACTION says. `tidyMs`: what the answer waits for each removal of
 * what was not wanted.
 */
export const FILE_SAVE_LIMITS = { timeout: 38_000, maxWait: 2_500, workMs: 4_000, tidyMs: 2_000 };

/**
 * The longest a save takes past its `timeout`. A change that asks as the time
 * runs out is still made, and one more where it is lost once the new file is
 * in place, which then says what is there (keepWhatIsThere). Any other whose
 * time is over is not begun.
 */
const pastItsTime = (): number => 2 * longestChange({ ...FILE_SAVE_LIMITS, timeout: 0 });

/** How long a save that has until `until` lets the thumbnail of its picture wait to be made: with none in time the picture is saved without one. */
export const thumbnailMayWait = (until: number): number => until - Date.now() - THUMBNAILS.makeSeconds * 1000 - FILE_SAVE_LIMITS.workMs;

/** The longest a save takes, with what was not wanted removed: what it wrote beside the file, and then a picture's upload. */
export const longestSave = (): number => FILE_SAVE_LIMITS.timeout + pastItsTime() + 2 * FILE_SAVE_LIMITS.tidyMs;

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
  /** What `work` of the disk comes to, or a failure once the save's time is over. */
  onDisk<T>(work: Promise<T>): Promise<T>;
  /** What `writing` writes beside the file, as onDisk. It is removed at the end of the turn where it was not put in place. */
  written(writing: Promise<WrittenBeside>): Promise<FileWritten>;
}

/**
 * Run `save` in the file's turn, which `sender` waits for as for a change
 * (turnThatIsWaitedFor). `until` is when all it waits for is over, `timeout`
 * after it was asked for. A save that goes on past what its changes are given
 * after that fails, and the next has its turn.
 */
export async function saveInTurn<T>(sender: string, assetId: string, until: number, save: (turn: FileTurn) => Promise<T>): Promise<T> {
  const release = await turnThatIsWaitedFor(sender, turns, assetId, until);
  const { tidyMs } = FILE_SAVE_LIMITS;
  const left = () => Math.max(0, until - Date.now());
  const writings: Promise<WrittenBeside>[] = [];
  let over = false;
  const turn: FileTurn = {
    onDisk: (work) => within(left(), 'Writing a file', work),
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
    return await within(left() + pastItsTime(), 'Saving a file', save(turn));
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
