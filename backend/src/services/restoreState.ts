/**
 * Whether a backup is being restored, for the parts of the backend that must
 * not act on the database while it is replaced.
 *
 * A restore runs one at a time: a second one, or a backup, asked for while
 * one runs is refused (routes/admin.ts). From the moment psql starts
 * replacing the schema until the restore ends, the database is not the one
 * anyone signed in to: live connections have been ended, a new one is
 * refused (websocket/events.ts), and so is every API request
 * (middleware/restoreGate.ts). A request that reached the database then would
 * wait behind the load and write its change over the restored rows.
 *
 * One that came before the load may still be sending a file, or wait for a row
 * someone has, and would write there too. So each keeps which database it came
 * to, and is refused as its file is here (middleware/restoreGate.ts) or its
 * change is made (services/changeThatWaits.ts) where that is another by then.
 * It is the one it was after a load that failed, so what came before goes on.
 *
 * Kept in memory: a backend stopped mid-restore starts with none running.
 * A shutdown lets a running restore end first (utils/shutdown.ts).
 */

import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import logger from '../utils/logger';

type RestorePhase = 'none' | 'preparing' | 'replacing';

let phase: RestorePhase = 'none';
let waiting: (() => void)[] = [];
/** How many times a restore has replaced the database, or may have: which database this is. */
let database = 0;
/** Which one each request came to, once the gate has let it through. */
const cameTo = new WeakMap<object, number>();

/** What a refused request or connection is told while the database is replaced. */
export const RESTORING_MESSAGE = 'The instance is being restored from a backup. Try again in a minute; everyone signs in again once it has finished.';

/** Claim the restore; false when one is running already. */
export function startRestore(): boolean {
  if (phase !== 'none') return false;
  phase = 'preparing';
  return true;
}

/** The restore is about to replace the database. */
export function startReplacingDatabase(): void {
  phase = 'replacing';
}

/** The restore has replaced it, or may have: what came to the one before is refused from here on, also once the restore has ended. */
export function databaseWasReplaced(): void {
  database += 1;
}

export const databaseNow = (): number => database;

/** Note which database `request` came to. */
export function cameToThisDatabase(request: object): void {
  cameTo.set(request, database);
}

export const databaseOf = (request: object): number => cameTo.get(request) ?? database;

/** Whether what came to the database `came` would find another now, or once the load is over. */
export const databaseReplacedSince = (came: number): boolean => phase === 'replacing' || came !== database;

/** The restore has ended, however it went. */
export function endRestore(): void {
  phase = 'none';
  const settled = waiting;
  waiting = [];
  for (const resolve of settled) resolve();
}

/** The running restore, in the shape a shutdown waits on, as backupsInProgress. */
export const restoresInProgress = {
  get count(): number {
    return phase === 'none' ? 0 : 1;
  },

  /** Settles once no restore is running: at once when none is. */
  finished(): Promise<void> {
    if (phase === 'none') return Promise.resolve();
    return new Promise((resolve) => {
      waiting.push(resolve);
    });
  },
};

export function restoreRunning(): boolean {
  return phase !== 'none';
}

export function databaseBeingReplaced(): boolean {
  return phase === 'replacing';
}

/** The uploaded backup, while it is restored. Older versions named it by the millisecond. */
const RESTORE_UPLOAD_RE = /^restore-temp-[0-9A-Za-z-]+\.zip$/;

/** A name of its own for a restore's upload in the backups folder. */
export function restoreUploadName(): string {
  return `restore-temp-${crypto.randomUUID()}.zip`;
}

/**
 * Remove uploaded backups a backend stopped mid-restore left in the backups
 * folder. Each is the size of a whole backup and nothing will ever finish
 * restoring it. Run when the backend starts (with no listing, read here) and
 * when the backup list is read with no restore running (with its listing). A
 * folder that cannot be read is left for the list to report.
 */
export async function removeLeftoverRestoreUploads(dir: string, listing?: string[]): Promise<void> {
  let files = listing;
  if (files === undefined) {
    try {
      files = await fs.readdir(dir);
    } catch {
      return;
    }
  }
  for (const f of files) {
    if (!RESTORE_UPLOAD_RE.test(f)) continue;
    // No noteDone: this follows a restore that never ended, and no request.
    await fs.unlink(path.join(dir, f))
      .then(() => logger.warn('Removed an uploaded backup a stopped restore left behind', { file: f }))
      .catch(() => {});
  }
}
