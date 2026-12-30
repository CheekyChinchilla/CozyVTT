/**
 * Whose work the code that is running does: the signed-in person whose request
 * or live event it is of. It goes with the work through whatever that awaits,
 * so that what everybody shares, the connections to the database above all,
 * can be shared out between people where it is taken (config/sharedPool.ts).
 * The reader of uploads keeps it too, for what is done once one has arrived.
 *
 * So does which database it came to, which a restore may have replaced by the
 * time a change of it is made (services/restoreState.ts), and whether anything
 * may have been changed by it yet, for the answer of a request that had no
 * connection in time (middleware/route.ts).
 */

import { AsyncLocalStorage } from 'async_hooks';
import { databaseNow } from '../services/restoreState';

interface Work { readonly person: string | undefined; readonly database: number; isDone: boolean }
const work = new AsyncLocalStorage<Work>();

/** Run `run`, and whatever it starts, as this person's work, or as nobody's, which came to this database. */
export const asWorkOf = <T>(person: string | undefined, run: () => T, database = databaseNow()): T => work.run({ person, database, isDone: false }, run);

/** Whose work this is, or undefined for nobody's: a sign-in, or what the server does by itself. */
export const whoseWork = (): string | undefined => work.getStore()?.person;

/** Which database this work came to; for what the server does by itself, the one there is. */
export const databaseCameTo = (): number => work.getStore()?.database ?? databaseNow();

/** Whether a restore has replaced the database this work came to. What it would keep in memory is of no use then: it says nothing of the restored one. */
export const isOfADatabaseReplaced = (): boolean => databaseCameTo() !== databaseNow();

/**
 * Say that this work has done something, or may have: begun a transaction,
 * which every change of the database is made in (config/prismaClient.ts), put a
 * file in place or deleted one, sent an email, stored or ended a sign-in. What
 * fails after it is not answered as if nothing had been done.
 */
export function noteDone(): void {
  const mine = work.getStore();
  if (mine) mine.isDone = true;
}

/** Whether this work may have changed something (noteDone). */
export const mayHaveChanged = (): boolean => work.getStore()?.isDone ?? false;
