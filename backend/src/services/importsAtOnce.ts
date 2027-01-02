/**
 * How many campaign archives may be read.
 *
 * Reading one has each of its data files in memory in turn, tens of megabytes
 * for the largest there may be, and anybody signed in may send one. So one is
 * read at a time in the whole process, and the others wait on the disk, by
 * turns, for so long and no longer.
 */

import { placesFor } from '../utils/places';

export const IMPORTS = {
  ofOwner: 1,
  inAll: 1,
  /** How long one waits for its turn, in milliseconds, before it is refused. The proxy in front gives an import five minutes to answer. */
  waitMs: 120_000,
};

const places = placesFor(IMPORTS);

/** `read` once it is this person's turn, or NoPlaceInTime, with nothing read. */
export async function inTurnToRead<T>(userId: string, read: () => Promise<T>): Promise<T> {
  const leave = await places.wait(userId, IMPORTS.waitMs);
  try {
    return await read();
  } finally {
    leave();
  }
}
