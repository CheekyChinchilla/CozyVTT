/**
 * The pace of a walk over every sheet and creature on a package: an update,
 * a restore, a removal and the previews of each (services/installedGameSystems.ts,
 * services/retiredSheetValues.ts, services/gameSystemRemoval.ts).
 *
 * Each row's work is done in the server's one thread, and a row can be a
 * sheet of 1 MB. After each row the walk gives the thread back for a moment
 * (`setImmediate`), so players' requests are answered while it runs, and
 * checks its deadline: a walk past it stops at once (WalkTimedOut), and
 * its transaction is rolled back and answered as one that ran out of time.
 * The deadline is the end of the walk's transaction, so a walk never runs
 * on after the database has stopped waiting for it.
 */

import { setImmediate as nextTurn } from 'timers/promises';

/** Thrown inside a walk's transaction once its deadline has passed; nothing the transaction wrote is kept. */
export class WalkTimedOut extends Error {
  constructor() {
    super('The walk over what is on the game system ran past its time');
  }
}

/** What a walk calls after each row. */
export interface Pace {
  row(): Promise<void>;
}

/** The deadline of a walk whose transaction, given `timeout` milliseconds, starts now. */
export function walkDeadline(timeout: number): number {
  return Date.now() + timeout;
}

/** A pace that gives the thread back after each row, and stops the walk once `deadline` (a time in milliseconds) has passed. */
export function paceUntil(deadline: number): Pace {
  return {
    async row() {
      if (Date.now() > deadline) throw new WalkTimedOut();
      await nextTurn();
    },
  };
}
