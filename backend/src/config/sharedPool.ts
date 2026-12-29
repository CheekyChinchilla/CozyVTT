/**
 * The connections to the database, shared out between the people using them.
 *
 * A query that waits for a locked row keeps its connection while it waits, and
 * the pool has few: whoever sent enough changes at once that all waited for the
 * same thing had every one of them, and nobody else could load a page or sign
 * in until it was over. So one person's work (utils/whoseWork.ts) has at most
 * half of them at a time, and all people's together leave some for what is
 * nobody's, a sign-in first of all.
 *
 * Several people's changes can wait like that too, where a query that only
 * reads waits for nobody's rows and is soon over. So changes have a share of
 * their own within that one: however many accounts send them, some are left
 * that only reading uses. Whoever has theirs in use waits, by turns with the
 * others who wait, as long as a query waits for the pool. What had none by then
 * fails with NoConnectionInTime, and that is kept with the work it is of, which
 * the answer of a request is judged by (middleware/itsSenders.ts).
 */

import { Pool, type PoolClient, type PoolConfig } from 'pg';
import { NoPlaceInTime, placesFor, type HowMany, type Places } from '../utils/places';
import { errorMessage, NoConnectionInTime, noConnectionInTime } from '../utils/errors';
import { connectionsAsked, whoseWork, type ConnectionsAsked } from '../utils/whoseWork';

/** Of `max` connections, how many one person's work may have and everybody's together, and of those how many for what may change something. */
export function connectionShares(max: number): { all: HowMany; changes: HowMany } {
  const kept = Math.ceil(max / 5);
  const inAll = Math.max(1, max - kept);
  // Two at least where there are two: a change may ask for a second within its first.
  const forChanges = Math.max(Math.min(2, inAll), inAll - kept);
  return {
    all: { ofOwner: Math.ceil(max / 2), inAll },
    changes: { ofOwner: Math.max(Math.min(2, forChanges), Math.ceil(forChanges / 2)), inAll: forChanges, forOthers: Math.floor(forChanges / 3) },
  };
}

/** Whether a statement only reads, and so waits for no row that somebody else is changing. One it cannot tell of may not. */
export const onlyReads = (sql: string): boolean =>
  /^\s*SELECT\b/i.test(sql) && !/\bFOR\s+(?:NO\s+KEY\s+UPDATE|UPDATE|KEY\s+SHARE|SHARE)\b|\bpg_advisory_/i.test(sql);

/** The SQL a query is asked with: by itself, or in what the driver is told of the query. */
function sqlOf(asked: unknown): string {
  if (typeof asked === 'string') return asked;
  return typeof asked === 'object' && asked !== null && 'text' in asked && typeof asked.text === 'string' ? asked.text : '';
}

type Connected = (error: Error | undefined, client: PoolClient | undefined, done: (release?: unknown) => void) => void;

export class SharedPool extends Pool {
  private readonly all: Places;
  private readonly changes: Places;
  /** What gives back the places of each connection that somebody's work has. */
  private readonly placesOf = new WeakMap<PoolClient, () => void>();
  /** Whether the connection asked for in this step is for a query that only reads. */
  private isForReading = false;

  constructor(settings: PoolConfig, private readonly waitMs: number) {
    super(settings);
    const shares = connectionShares(this.options.max);
    [this.all, this.changes] = [placesFor(shares.all), placesFor(shares.changes)];
    this.on('release', (_error, client) => {
      this.placesOf.get(client)?.();
      this.placesOf.delete(client);
    });
    // A query of the pool itself asks for its connection before it returns. A
    // transaction asks for one with no query, and may change something.
    this.query = new Proxy(this.query, {
      apply: (query, pool, asked: unknown[]): unknown => {
        this.isForReading = onlyReads(sqlOf(asked[0]));
        try {
          return Reflect.apply(query, pool, asked) as unknown;
        } finally {
          this.isForReading = false;
        }
      },
    });
  }

  /** Every query the pool is given asks for its connection here too. */
  override connect(): Promise<PoolClient>;
  override connect(connected: Connected): void;
  override connect(connected?: Connected): Promise<PoolClient> | void {
    const [person, asked] = [whoseWork(), connectionsAsked()];
    // What the server does by itself.
    if (!asked) return connected ? super.connect(connected) : super.connect();
    const connecting = this.connectAsked(person, asked, this.isForReading);
    if (!connected) return connecting;
    connecting.then(
      (client) => { connected(undefined, client, (error) => { client.release(error instanceof Error ? error : Boolean(error)); }); },
      (error: Error) => { connected(error, undefined, () => undefined); },
    );
  }

  /** A connection for somebody's work, or for a request of nobody's yet, with what became of it kept with that. */
  private async connectAsked(person: string | undefined, asked: ConnectionsAsked, isForReading: boolean): Promise<PoolClient> {
    const ended = asked.ask(!isForReading);
    try {
      const client = await (person === undefined ? super.connect() : this.connectFor(person, isForReading));
      ended('had');
      return client;
    } catch (error) {
      const isLate = noConnectionInTime(error);
      ended(isLate ? 'notInTime' : 'failed');
      throw isLate && !(error instanceof NoConnectionInTime) ? new NoConnectionInTime(errorMessage(error), { cause: error }) : error;
    }
  }

  private async connectFor(person: string, isForReading: boolean): Promise<PoolClient> {
    const until = performance.now() + this.waitMs;
    const taken: Array<() => void> = [];
    const giveBack = () => { for (const place of taken.splice(0)) place(); };
    try {
      if (!isForReading) taken.push(await this.changes.wait(person, this.waitMs));
      taken.push(await this.all.wait(person, until - performance.now()));
      const client = await super.connect();
      this.placesOf.set(client, giveBack);
      return client;
    } catch (error) {
      giveBack();
      // Another error than a place's for other work, which a route answers "nothing was done" for: this work may have begun.
      throw error instanceof NoPlaceInTime ? new NoConnectionInTime('timeout exceeded when waiting for a share of the database connections') : error;
    }
  }
}
