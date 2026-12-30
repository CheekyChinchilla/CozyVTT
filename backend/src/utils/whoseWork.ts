/**
 * Whose work the code that is running does: the signed-in person whose request
 * or live event it is of. It goes with the work through whatever that awaits,
 * so that what everybody shares, the connections to the database above all,
 * can be shared out between people where it is taken (config/sharedPool.ts).
 * The reader of uploads keeps it too, for what is done once one has arrived.
 *
 * So does which database it came to, which a restore may have replaced by the
 * time a change of it is made (services/restoreState.ts).
 *
 * What became of the connections it asked for goes with it as well, for the
 * answer of a request that had none in time (middleware/route.ts).
 */

import { AsyncLocalStorage } from 'async_hooks';
import { databaseNow } from '../services/restoreState';

/** How long a connection is waited for before the work is taken to have given up on it, in milliseconds: the database client gives up on beginning a transaction in two seconds, and what it asked for is still waited for then. */
const GIVEN_UP_MS = 1_500;

/** What became of the connections one piece of work asked for. */
export class ConnectionsAsked {
  private readonly waited = new Set<{ readonly since: number }>();
  private hadNone = false;
  private isDone = false;

  /** One is asked for, and it `mayChange` something. Returns what says how it ended: that it was had, that it was not in time, or that none could be made. */
  ask(mayChange: boolean): (ended: 'had' | 'notInTime' | 'failed') => void {
    const one = { since: performance.now() };
    this.waited.add(one);
    return (ended) => {
      this.waited.delete(one);
      if (ended === 'notInTime') this.hadNone = true;
      if (ended === 'had' && mayChange) this.isDone = true;
    };
  }

  /** Something was done outside the database. */
  noteDone(): void { this.isDone = true; }

  /** Whether one was not had in time. */
  get wereShort(): boolean {
    const now = performance.now();
    return this.hadNone || [...this.waited].some(({ since }) => now - since >= GIVEN_UP_MS);
  }

  /** Whether the work may have changed something: it had a connection that is not for reading alone, or said so (noteDone). */
  get mayHaveChanged(): boolean { return this.isDone; }
}

interface Work { readonly person: string | undefined; readonly database: number; readonly asked: ConnectionsAsked }
const work = new AsyncLocalStorage<Work>();

/** Run `run`, and whatever it starts, as this person's work, or as nobody's, which came to this database. */
export const asWorkOf = <T>(person: string | undefined, run: () => T, database = databaseNow()): T => work.run({ person, database, asked: new ConnectionsAsked() }, run);

/** Whose work this is, or undefined for nobody's: a sign-in, or what the server does by itself. */
export const whoseWork = (): string | undefined => work.getStore()?.person;

/** Which database this work came to; for what the server does by itself, the one there is. */
export const databaseCameTo = (): number => work.getStore()?.database ?? databaseNow();

/** Whether a restore has replaced the database this work came to. What it would keep in memory is of no use then: it says nothing of the restored one. */
export const isOfADatabaseReplaced = (): boolean => databaseCameTo() !== databaseNow();

/** What became of the connections this work asked for, or undefined for what the server does by itself. */
export const connectionsAsked = (): ConnectionsAsked | undefined => work.getStore()?.asked;

/**
 * Say that this work has done something no transaction undoes: put a file in
 * place or deleted one, sent an email, stored or ended a sign-in. What fails
 * after it is not answered as if nothing had been done.
 */
export const noteDone = (): void => { connectionsAsked()?.noteDone(); };
