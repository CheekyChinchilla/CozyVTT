/**
 * The connections to the database, shared out between the people using them.
 *
 * A query that waits for a locked row keeps its connection while it waits, and
 * the pool has few: whoever sent enough changes at once that all waited for the
 * same thing had every one of them, and nobody else could load a page or sign
 * in until it was over. So one person's work (utils/whoseWork.ts) has at most
 * half of them at a time, and all people's together leave some for what is
 * nobody's, a sign-in first of all. Whoever has theirs in use waits, by turns
 * with the others who wait, as long as a query waits for the pool.
 */

import { Pool, type PoolClient, type PoolConfig } from 'pg';
import { NoPlaceInTime, placesFor, type HowMany, type Places } from '../utils/places';
import { whoseWork } from '../utils/whoseWork';

/** Of `max` connections, how many one person's work may have, and everybody's together. */
export function connectionShares(max: number): HowMany {
  return { ofOwner: Math.ceil(max / 2), inAll: Math.max(1, max - Math.ceil(max / 5)) };
}

type Connected = (error: Error | undefined, client: PoolClient | undefined, done: (release?: unknown) => void) => void;

export class SharedPool extends Pool {
  private readonly shares: Places;
  /** What gives back the place of each connection that somebody's work has. */
  private readonly placeOf = new WeakMap<PoolClient, () => void>();

  constructor(settings: PoolConfig, private readonly waitMs: number) {
    super(settings);
    this.shares = placesFor(connectionShares(this.options.max));
    this.on('release', (_error, client) => {
      this.placeOf.get(client)?.();
      this.placeOf.delete(client);
    });
  }

  /** Every query the pool is given asks for its connection here too. */
  override connect(): Promise<PoolClient>;
  override connect(connected: Connected): void;
  override connect(connected?: Connected): Promise<PoolClient> | void {
    const person = whoseWork();
    if (person === undefined) return connected ? super.connect(connected) : super.connect();
    const connecting = this.connectFor(person);
    if (!connected) return connecting;
    connecting.then(
      (client) => { connected(undefined, client, (error) => { client.release(error instanceof Error ? error : Boolean(error)); }); },
      (error: Error) => { connected(error, undefined, () => undefined); },
    );
  }

  private async connectFor(person: string): Promise<PoolClient> {
    const giveBack = await this.shares.wait(person, this.waitMs).catch((error: unknown) => {
      // Not what a route answers "nothing was done" for: its work may have begun.
      throw error instanceof NoPlaceInTime ? new Error('timeout exceeded when waiting for another of the same person\'s queries') : error;
    });
    try {
      const client = await super.connect();
      this.placeOf.set(client, giveBack);
      return client;
    } catch (error) {
      giveBack();
      throw error;
    }
  }
}
